
'use strict';

const fs   = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const SKIP = new Set(['node_modules', '.git', '.claude', '.agents', '.audits', '.playwright-mcp', 'partials', 'pagefind']);

function collectFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { results.push(...collectFiles(full, exts)); continue; }
    if (entry.isFile() && exts.some(e => entry.name.endsWith(e))) results.push(full);
  }
  return results;
}

const files = collectFiles(root, ['.css', '.html']);

const used    = new Set();
const defined = new Set();

const USE_RE       = /var\((--[a-z0-9-]+)\)/g;
const DEF_RE       = /(--[a-z0-9-]+)\s*:/g;
const BRAND_DEF_RE = /(--brand[a-z0-9-]*)\s*:/g;
// A page that pulls in shared.css as a stylesheet (either attribute order).
const LINKS_SHARED = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="[^"]*shared\.css"|<link\b[^>]*\bhref="[^"]*shared\.css"[^>]*\brel="stylesheet"/i;

const brandOffenders = [];
const paletteDrift   = [];

const CANON = collectVars(fs.readFileSync(path.join(root, 'shared.css'), 'utf8'), null, false);

// Tokens whose value carries an accessibility or brand guarantee. A page may add its own
// tokens freely; it may not hold a DIFFERENT value for one of these.
const GUARDED = /^--(text|brand|footer|bg|surface|border)/;

function liveCss(css, isHtml) {
  let text = css;
  if (isHtml) {
    text = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ');
  }
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

function collectVars(css, aliasBase, isHtml) {
  const clean = liveCss(css, isHtml);

  // Keep EVERY declared value per token, not just the last one. Last-wins reintroduced a
  // source-order assumption the cascade does not share: `body { --text-muted }` beats
  // `:root` for the whole body subtree no matter which appears first, so placing it BEFORE
  // :root evaded the guard while changing painted pixels. Any distinct value that differs
  // from canonical is drift, wherever it sits.
  const raw = {};
  for (const m of clean.matchAll(/(--[\w-]+)\s*:\s*([^;{}"]+)[;}"]/g)) {
    (raw[m[1]] = raw[m[1]] || []).push(m[2].trim());
  }
  // last-wins is fine for RESOLVING an alias, just not for deciding what is canonical
  const lastOf = {};
  for (const k of Object.keys(raw)) lastOf[k] = raw[k][raw[k].length - 1];

  const deref = (v, depth = 0) => {
    if (depth > 8) return v;
    const m = String(v).match(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
    if (!m) return v;
    const src = lastOf[m[1]] !== undefined ? lastOf[m[1]]
              : (aliasBase && aliasBase[m[1]] !== undefined ? canonScalar(aliasBase[m[1]]) : m[2]);
    return src === undefined ? v : deref(String(v).replace(m[0], String(src).trim()), depth + 1);
  };

  const out = {};
  for (const k of Object.keys(raw)) {
    out[k] = [...new Set(raw[k].map(v => normaliseColour(deref(v))))];
  }
  return out;
}

// CANON stores arrays; alias resolution wants a single value.
function canonScalar(v) { return Array.isArray(v) ? v[v.length - 1] : v; }

function normaliseColour(v) {
  const t = v.trim().toLowerCase();
  let m = t.match(/^#([0-9a-f]{3})$/);
  if (m) return '#' + m[1].split('').map(c => c + c).join('');
  m = t.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*1(?:\.0+)?\s*)?\)$/);
  if (m) return '#' + [1, 2, 3].map(i => (+m[i]).toString(16).padStart(2, '0')).join('');
  return t;
}

for (const f of files) {
  const content = fs.readFileSync(f, 'utf8');
  for (const [, v] of content.matchAll(USE_RE)) used.add(v);
  for (const [, v] of content.matchAll(DEF_RE)) defined.add(v);

  const relF = path.relative(root, f).split(path.sep).join('/');
  if (relF === 'shared.css') continue;

  // A page that LINKS shared.css must not re-declare --brand* at all (drift risk).
  if (LINKS_SHARED.test(content)) {
    for (const [, v] of liveCss(content, f.endsWith('.html')).matchAll(BRAND_DEF_RE)) {
      brandOffenders.push(`${relF} — re-declares ${v} while linking shared.css (drift risk; remove the override and use var(${v}))`);
    }
  }

  // And EVERY page — linked or self-contained — must not hold a different value for a
  // guarded token. The previous version applied this only to self-contained pages, which
  // meant exactly one page on the site was checked; a linked page overriding
  // --text-muted is if anything more clearly drift, and it exited 0.
  const own = collectVars(content, CANON, f.endsWith('.html'));
  for (const [name, vals] of Object.entries(own)) {
    if (!GUARDED.test(name) || CANON[name] === undefined) continue;
    for (const val of vals) {
      if (!CANON[name].includes(val)) {
        paletteDrift.push(`${relF} — ${name}: ${val} but shared.css says ${CANON[name].join(' / ')} (palette drift; a page must not hold its own value for a guarded token)`);
      }
    }
  }
}

const missing = [...used].filter(v => !defined.has(v)).sort();

let failed = false;

if (missing.length) {
  console.error(`css-vars: ${missing.length} CSS variable(s) used but never defined:`);
  missing.forEach(v => console.error('  ' + v));
  console.error('\nAdd each missing variable to the :root block in shared.css.');
  failed = true;
}

if (brandOffenders.length) {
  console.error(`css-vars: ${brandOffenders.length} brand-token override(s) on shared.css-linked page(s):`);
  brandOffenders.forEach(v => console.error('  ' + v));
  console.error('\nA page that links shared.css must inherit --brand*; remove the local override and use var(--brand*).');
  failed = true;
}

if (paletteDrift.length) {
  console.error(`css-vars: ${paletteDrift.length} palette drift(s):`);
  paletteDrift.forEach(v => console.error('  ' + v));
  console.error('\nA page must not hold its own value for a guarded token. Self-contained pages copy the palette and must be updated when shared.css changes; linked pages should drop the override and inherit.');
  failed = true;
}

if (failed) process.exit(1);

console.log(`css-vars: ${used.size} variables used, all defined; no --brand* overrides on shared.css-linked pages; no palette drift on any page. OK`);
