#!/usr/bin/env node
'use strict';

/*
 * Writes the shared wording in partials/guides/ into every symptom guide, then copies each guide's
 * FAQ answers into its JSON-LD. Same model as inject-partials.js: run it, then commit the result.
 *
 *   npm run build:guides                                    # rewrite the guides
 *   node scripts/build/sync-guide-parts.js --check          # verify only (exit 1 on a difference), used by `npm test`
 *   node scripts/build/sync-guide-parts.js --mark <file...> # put part lines around the exact copies in a new guide
 */
const fs = require('fs');
const path = require('path');
const { GROUPS, USE_RE, VARIANTS, loadParts, render, place, stamp, stampFaq, guideOf, guides, waiting } = require('../lib/guide-parts');

const root = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const MARK = args.includes('--mark');
const named = args.filter((a) => !a.startsWith('--')).map((f) => path.resolve(f));
const parts = loadParts(root);

// Longest first, so that a part which contains another one is marked as a whole.
function mark(html) {
  const guide = guideOf(html);
  if (!guide) return html;
  const space = (s) => s.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const copies = [...parts.keys()]
    .filter((n) => GROUPS[guide.group].includes(n.split('/')[0]))
    .flatMap((name) => VARIANTS.map((extra) => {
      try { return { name, extra, copy: render(parts, name, { ...guide.values, ...extra }) }; } catch { return null; }
    }))
    .filter((c, i, all) => c && all.findIndex((x) => x && x.name === c.name && x.copy === c.copy) === i)
    .sort((a, b) => b.copy.length - a.copy.length);
  const start = html.indexOf('<main');
  let body = html.slice(start);
  for (const { name, extra, copy } of copies) {
    const held = [];
    body = body.replace(USE_RE, (m) => `\u0000${held.push(m) - 1}\u0000`);
    const given = Object.entries(extra).map(([k, v]) => ` ${k}="${v}"`).join('');
    body = body.replace(new RegExp(`(^[ \\t]*)?${space(copy)}`, 'gm'), (m, indent = '') =>
      `${indent}<!-- part ${name}${given} -->${place(indent, copy)}<!-- /part -->`);
    for (let again = true; again;) {
      again = false;
      body = body.replace(/\u0000(\d+)\u0000/g, (_, i) => { again = true; return held[i]; });
    }
  }
  return html.slice(0, start) + body;
}

const later = waiting(root);
const problems = [...later.errors];
let written = 0;
let copies = 0;
for (const g of guides(root).filter((x) => !named.length || named.includes(x.file))) {
  const crlf = g.html.includes('\r\n');
  const before = g.html.replace(/\r\n/g, '\n');
  const stamped = stamp(MARK ? mark(before) : before, parts);
  const faq = stampFaq(stamped.html);
  copies += stamped.used.length;
  faq.errors.forEach((e) => problems.push(`${g.rel}: ${e}`));
  stamped.errors.forEach((e) => problems.push(`${g.rel}: ${e}`));
  if (CHECK) {
    [...new Set(stamped.changed)].forEach((n) => problems.push(`${g.rel}: a copy of ${n} differs from partials/guides/`));
    if (faq.changed.length) problems.push(`${g.rel}: the JSON-LD copy of FAQ answer ${faq.changed.join(', ')} differs from the page`);
  } else if (faq.html !== before) {
    fs.writeFileSync(g.file, crlf ? faq.html.replace(/\n/g, '\r\n') : faq.html);
    written++;
  }
}

if (problems.length) {
  console.error(`sync-guide-parts: ${problems.length} problem(s):`);
  problems.forEach((p) => console.error('  - ' + p));
  if (CHECK) console.error('Change the wording in partials/guides/, run `npm run build:guides` and commit the result.');
  process.exit(1);
}
const left = later.names.length ? ` Not read: ${later.names.length} guide(s) in partials/guides/waiting.txt.` : '';
console.log((CHECK
  ? `sync-guide-parts: ${copies} copies of ${parts.size} shared parts match partials/guides/, and every JSON-LD answer matches its page. OK`
  : `sync-guide-parts: ${written} guide(s) written, ${copies} copies of ${parts.size} shared parts.`) + left);
