'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE_URL = 'https://fixappliancesfast.com';
const EXCLUDE_DIRS = new Set(['node_modules', 'scripts', 'test', 'tasks', 'progress', '.git', '.claude', 'logs', 'pagefind', 'partials']);
const EXCLUDE_FILES = new Set(['404.html']);

// A redirect stub (old WP URL / pretty-URL alias) is a meta-refresh page whose only
// job is to bounce to a canonical page. It is not itself indexable, so it must never
// appear in the sitemap. Detecting the meta-refresh keeps this list-free: any current
// or future stub (root faq/blog/services/testimonials.html, about/, contact/, etc.) is
// auto-excluded without a hardcoded path list to maintain.
function isRedirectStub(absPath) {
  const head = fs.readFileSync(absPath, 'utf8').slice(0, 1500);
  return /http-equiv=["']refresh["']/i.test(head);
}

function isNoIndex(absPath) {
  const head = fs.readFileSync(absPath, 'utf8').slice(0, 1500);
  const match = head.match(/<meta\s+name=["']robots["']\s+content=["']([^"']*)["']/i);
  return !!match && /noindex/i.test(match[1]);
}

function priority(urlPath) {
  if (urlPath === '/') return '1.0';
  if (urlPath.startsWith('/pages/services')) return '0.9';
  if (urlPath.startsWith('/pages/blog')) return '0.8';
  if (urlPath.startsWith('/pages/')) return '0.7';
  if (urlPath.startsWith('/articles/')) return '0.6';
  return '0.5';
}

function changefreq(urlPath) {
  if (urlPath === '/' || urlPath.startsWith('/pages/blog')) return 'weekly';
  return 'monthly';
}

// The repo's first commit is an import, not an edit: a page unchanged since then keeps
// the date it already has in sitemap.xml.
const IMPORT_COMMIT = (() => {
  try {
    return execSync('git rev-list --max-parents=0 HEAD', { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
  } catch (_) {
    return '';
  }
})();
const PREVIOUS_DATES = new Map(
  [...(fs.existsSync(path.join(ROOT, 'sitemap.xml')) ? fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8') : '')
    .matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1], m[2].slice(0, 10)])
);
function importedDate(absPath) {
  const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
  return PREVIOUS_DATES.get(`${BASE_URL}/${rel === 'index.html' ? '' : rel}`) || null;
}

function gitLastmod(absPath) {
  try {
    const last = execSync(`git log --follow -1 --format=%H -- "${absPath}"`, { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    if (last && last === IMPORT_COMMIT && importedDate(absPath)) return importedDate(absPath);
    const iso = execSync(
      `git log --follow -1 --format=%aI -- "${absPath}"`,
      { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }
    ).trim();
    return iso ? iso.slice(0, 10) : null;
  } catch (_) {
    return null;
  }
}

function toIsoWithOffset(date) {
  const pad = n => String(n).padStart(2, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const offH = pad(Math.floor(Math.abs(offsetMin) / 60));
  const offM = pad(Math.abs(offsetMin) % 60);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${offH}:${offM}`;
}

// git quotes a path in double quotes (with C-style backslash/octal escapes) whenever it
// contains a space, a quote, a backslash, or — by default (core.quotepath) — any
// non-ASCII byte. Undo that quoting so the path matches what fs/path produce. A no-op for
// the plain-ASCII paths this repo actually uses, but correct for the general case.
function unquoteGitPath(p) {
  if (!(p.startsWith('"') && p.endsWith('"'))) return p;
  return p.slice(1, -1).replace(/\\([0-7]{1,3}|.)/g, (_, esc) => {
    if (/^[0-7]{1,3}$/.test(esc)) return String.fromCharCode(parseInt(esc, 8));
    if (esc === 'n') return '\n';
    if (esc === 't') return '\t';
    return esc; // \\ -> \, \" -> ", etc.
  });
}

function collectDirtyPaths() {
  let out;
  try {
    out = execSync('git status --porcelain --untracked-files=all', { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (_) {
    return new Set(); // no git / not a repo — treat everything as clean, same as the old per-file catch
  }
  const dirty = new Set();
  for (const rawLine of out.split('\n')) {
    if (!rawLine) continue;
    // Columns 1-2 are the two status characters, column 3 is a space, the path starts at 4.
    let rest = rawLine.slice(3);
    const arrow = rest.indexOf(' -> ');
    if (arrow !== -1) rest = rest.slice(arrow + 4);
    dirty.add(path.resolve(ROOT, unquoteGitPath(rest)));
  }
  return dirty;
}

const DIRTY_PATHS = collectDirtyPaths();

function lastmod(absPath) {
  if (DIRTY_PATHS.has(path.resolve(absPath))) {
    return toIsoWithOffset(fs.statSync(absPath).mtime).slice(0, 10);
  }
  return gitLastmod(absPath);
}

function collectFiles(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!EXCLUDE_DIRS.has(entry.name)) collectFiles(path.join(dir, entry.name), files);
    } else if (entry.name.endsWith('.html') && !EXCLUDE_FILES.has(entry.name)) {
      const abs = path.join(dir, entry.name);
      if (!isRedirectStub(abs) && !isNoIndex(abs)) files.push(abs);
    }
  }
  return files;
}

function dropIgnored(absPaths) {
  if (!absPaths.length) return absPaths;
  const relPaths = absPaths.map(abs => path.relative(ROOT, abs).replace(/\\/g, '/'));
  let out = '';
  try {
    out = execSync('git check-ignore --stdin', { cwd: ROOT, input: relPaths.join('\n') + '\n', encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (err) {
    // Exit code 1 means "none of the paths is ignored": not an error.
    if (err && err.status === 1) return absPaths;
    if (err && typeof err.stdout === 'string') out = err.stdout; else return absPaths;
  }
  const ignored = new Set(out.split('\n').map(s => unquoteGitPath(s.trim())).filter(Boolean));
  return absPaths.filter((abs, i) => !ignored.has(relPaths[i]));
}

const today = toIsoWithOffset(new Date()).slice(0, 10);
const files = dropIgnored(collectFiles(ROOT));

const urls = files.map(abs => {
  const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
  // Strip index.html from any directory-index path (root or subdirectory)
  const urlPath = rel.endsWith('/index.html')
    ? '/' + rel.slice(0, -'index.html'.length)
    : rel === 'index.html' ? '/' : '/' + rel;
  const loc = BASE_URL + urlPath;
  const urlLastmod = lastmod(abs) || today;
  return { loc, lastmod: urlLastmod, urlPath };
});

urls.sort((a, b) => {
  const rank = u => u === '/' ? 0 : u.startsWith('/pages/') ? 1 : 2;
  return rank(a.urlPath) - rank(b.urlPath) || a.loc.localeCompare(b.loc);
});

const entries = urls.map(({ loc, lastmod, urlPath }) => `  <url>
    <loc>${loc}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${changefreq(urlPath)}</changefreq>
    <priority>${priority(urlPath)}</priority>
  </url>`).join('\n');

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;

if (process.argv.includes('--check')) {
  const committed = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  const have = new Set([...committed.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()));
  const want = new Set(urls.map(u => u.loc));
  const extra = [...have].filter(l => !want.has(l));
  const missing = [...want].filter(l => !have.has(l));
  if (extra.length || missing.length) {
    for (const l of extra) console.error(`  sitemap.xml lists a URL with no indexable page behind it: ${l}`);
    for (const l of missing) console.error(`  sitemap.xml is missing an indexable page: ${l}`);
    console.error(`FAIL sitemap: ${extra.length} extra, ${missing.length} missing. Run \`npm run build:sitemap\` and commit sitemap.xml.`);
    process.exit(1);
  }
  console.log(`PASS sitemap: ${want.size} URLs match sitemap.xml`);
} else {
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), xml, 'utf8');
  console.log(`sitemap.xml written — ${urls.length} URLs`);
}
