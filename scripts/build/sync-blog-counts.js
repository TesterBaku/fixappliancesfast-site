#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..');
const CHECK = process.argv.includes('--check');

const blogPath = path.join(repoRoot, 'pages', 'blog.html');
const catDir = path.join(repoRoot, 'pages', 'blog');

const countCards = (html) => (html.match(/class="blog-card"/g) || []).length;

function countByCategory(html) {
  const tally = {};
  for (const m of html.matchAll(/data-category="([a-z-]+)"/g)) {
    tally[m[1]] = (tally[m[1]] || 0) + 1;
  }
  return tally;
}

// blog.html data-category value -> lander filename, where they differ.
const LANDER_FOR = { oven: 'oven-stove' };
// Deliberate curation: 'article-<slug>.html' -> reason. Empty means every card is listed.
const LANDER_EXCLUSIONS = {};

const drift = [];
const missing = [];
let applied = 0;

// --- pages/blog.html: search placeholder + category pills ---
{
  const orig = fs.readFileSync(blogPath, 'utf8');
  const total = countCards(orig);
  const byCat = countByCategory(orig);

  let next = orig
    .replace(/(placeholder="Search )\d+( articles)/, (_m, a, b) => a + total + b)
    // Category pills: "<Label> (N)" keyed by data-filter ("all" → total, else per category).
    .replace(/(data-filter="([a-z]+)"[^>]*>)([^<]*?)\(\d+\)/g, (_m, pre, filter, label) => {
      const n = filter === 'all' ? total : (byCat[filter] || 0);
      return pre + label + '(' + n + ')';
    });

  if (next !== orig) {
    if (CHECK) drift.push('pages/blog.html');
    else { fs.writeFileSync(blogPath, next, 'utf8'); applied++; }
  }
}

// --- pages/blog/<cat>.html: "<N> … Articles" section-label (leading number only) ---
for (const entry of fs.readdirSync(catDir)) {
  if (!entry.endsWith('.html')) continue;
  const p = path.join(catDir, entry);
  const orig = fs.readFileSync(p, 'utf8');
  const n = countCards(orig);
  // A page whose label no longer matches would otherwise pass as "in sync" forever.
  if (!/<h2 class="section-label">\d+/.test(orig)) {
    console.error(`sync-blog-counts: pages/blog/${entry} has no <h2 class="section-label">N … label to sync`);
    process.exit(1);
  }
  const next = orig.replace(/(<h2 class="section-label">)\d+/, (_m, pre) => pre + n);
  if (next !== orig) {
    if (CHECK) drift.push('pages/blog/' + entry);
    else { fs.writeFileSync(p, next, 'utf8'); applied++; }
  }
}

// --- membership: every categorised blog.html card is on its category lander ---
{
  const blog = fs.readFileSync(blogPath, 'utf8');
  const cardRe = /<div class="blog-card" data-category="([a-z-]+)">[\s\S]*?articles\/(article-[^"#]+\.html)/g;
  const matches = [...blog.matchAll(cardRe)];
  // Every card must be parsed, or a differently-written card would be skipped silently.
  if (matches.length !== countCards(blog)) {
    missing.push(`pages/blog.html: membership check parsed ${matches.length} of ${countCards(blog)} cards; ` +
      'each card must open as <div class="blog-card" data-category="..."> with an article link');
  }
  for (const m of matches) {
    const [, cat, article] = m;
    if (LANDER_EXCLUSIONS[article]) continue;
    const lander = path.join(catDir, (LANDER_FOR[cat] || cat) + '.html');
    if (!fs.existsSync(lander)) {
      missing.push(`${article}: no lander pages/blog/${path.basename(lander)} for category "${cat}"`);
      continue;
    }
    if (!fs.readFileSync(lander, 'utf8').includes('articles/' + article)) {
      missing.push(`${article}: on blog.html as "${cat}" but missing from pages/blog/${path.basename(lander)}`);
    }
  }
}

if (missing.length) {
  console.error(`sync-blog-counts: ${missing.length} blog card(s) missing from their category page:`);
  missing.forEach((f) => console.error('  - ' + f));
  console.error('Copy each card onto its category page (or list it in LANDER_EXCLUSIONS with a reason).');
}

if (CHECK) {
  if (drift.length) {
    console.error(`sync-blog-counts --check: stale article counts on ${drift.length} page(s):`);
    drift.forEach((f) => console.error('  - ' + f));
    console.error('Run `npm run build:blog-counts` and commit the result.');
  }
  if (drift.length || missing.length) process.exit(1);
  console.log('sync-blog-counts: all blog article counts match card counts; every categorised card is on its category page. OK');
} else {
  console.log(`sync-blog-counts: ${applied} file(s) updated to match live card counts.`);
  if (missing.length) process.exit(1);
}
