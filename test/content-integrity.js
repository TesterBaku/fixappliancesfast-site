
'use strict';

const fs   = require('fs');
const path = require('path');

const root       = path.resolve(__dirname, '..');
const mode       = process.argv[2] || 'all';
const SKIP_DIRS  = new Set(['node_modules', '.git', '.claude', '.agents', '.audits', '.playwright-mcp', '.staging', '.husky', 'test-results', 'partials']);

function collectHtmlFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { results.push(...collectHtmlFiles(full)); continue; }
    if (entry.isFile() && entry.name.endsWith('.html')) results.push(full);
  }
  return results;
}

const allHtml    = collectHtmlFiles(root);
const articleDir = path.join(root, 'articles');
const articles   = allHtml.filter(
  f => path.dirname(f) === articleDir && path.basename(f).startsWith('article-')
);

const pagesDir = path.join(root, 'pages');
// Every .html under pages/, recursively — this includes the 7 pages/blog/ category landers.
const pages    = allHtml.filter(f => f.startsWith(pagesDir + path.sep));

const descChecked = [...articles, ...pages];

const issues = [];
const checked = {};

function rel(p) { return path.relative(root, p).split(path.sep).join('/'); }
function run(check) { return mode === 'all' || mode === check; }

// ── Check 1: review-count ─────────────────────────────────────────────────────
if (run('review-count')) {
  const json = JSON.parse(fs.readFileSync(path.join(root, 'data', 'testimonials.json'), 'utf8'));
  const google = json._meta.sources.google;
  const publishedCount = google.publishedCount;
  const totalReviewsOnListing = google.totalReviewsOnListing;

  // Guard: publishedCount must be present and a positive integer. A missing field
  // must fail loudly: silently falling back to undefined/NaN would let every page
  // pass with "reviewCount": "NaN" style corruption unnoticed.
  if (!Number.isInteger(publishedCount) || publishedCount <= 0) {
    issues.push(`[REVIEW-COUNT] data/testimonials.json _meta.sources.google.publishedCount is missing or not a positive integer (got: ${JSON.stringify(publishedCount)}). This field drives every visible review-count surface site-wide and must be set explicitly.`);
  }

  if (!Number.isInteger(totalReviewsOnListing) || totalReviewsOnListing <= 0) {
    issues.push(`[REVIEW-COUNT] data/testimonials.json _meta.sources.google.totalReviewsOnListing is missing or not a positive integer (got: ${JSON.stringify(totalReviewsOnListing)}). This field is the ceiling the publishedCount <= totalReviewsOnListing guard depends on and must be set explicitly.`);
  }

  if (Number.isInteger(publishedCount) && Number.isInteger(totalReviewsOnListing) && publishedCount > totalReviewsOnListing) {
    issues.push(`[REVIEW-COUNT] data/testimonials.json publishedCount (${publishedCount}) exceeds totalReviewsOnListing (${totalReviewsOnListing}): the site would be claiming more reviews than the live GBP listing shows.`);
  }

  const expectedCount = String(publishedCount);
  checked['review-count'] = { expected: expectedCount, files: 0 };

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    // Match "reviewCount": "<value>" — accepts whitespace variations
    const matches = [...content.matchAll(/"reviewCount"\s*:\s*"(\d+)"/g)];
    if (!matches.length) continue;
    checked['review-count'].files++;
    for (const m of matches) {
      if (m[1] !== expectedCount) {
        issues.push(`[REVIEW-COUNT] ${rel(filePath)} — has "reviewCount": "${m[1]}" but data/testimonials.json publishedCount says ${expectedCount}`);
      }
    }
  }
}

if (run('testimonial-pill-count')) {
  const filePath = path.join(root, 'pages', 'testimonials.html');
  const content = fs.readFileSync(filePath, 'utf8');

  // Walk <div>/</div> from the grid's opening tag to its matching close.
  function gridInner(html) {
    const open = html.match(/<div\b[^>]*\bid="reviews-grid"[^>]*>/);
    if (!open) return null;
    const start = open.index + open[0].length;
    const tag = /<div\b[^>]*>|<\/div>/g;
    tag.lastIndex = start;
    let depth = 1, m;
    while ((m = tag.exec(html)) !== null) {
      depth += m[0] === '</div>' ? -1 : 1;
      if (depth === 0) return html.slice(start, m.index);
    }
    return null;
  }

  const inner = gridInner(content);
  const cards = inner
    ? [...inner.matchAll(/<div\b[^>]*\bclass="[^"]*\bt-card\b[^"]*"[^>]*>/g)].length
    : 0;
  const pill = content.match(/data-filter="all"[^>]*>\s*All\s*\((\d+)\)\s*</);
  const grid = inner !== null;

  checked['testimonial-pill-count'] = { cards, pill: pill ? Number(pill[1]) : null };

  if (!grid) {
    issues.push(`[PILL-COUNT] ${rel(filePath)} — could not locate #reviews-grid; update this check if the markup changed`);
  } else if (!pill) {
    issues.push(`[PILL-COUNT] ${rel(filePath)} — could not find the All (N) filter pill; update this check if the markup changed`);
  } else if (Number(pill[1]) !== cards) {
    issues.push(`[PILL-COUNT] ${rel(filePath)} — All pill says ${pill[1]} but #reviews-grid renders ${cards} .t-card elements`);
  }

  if (inner) {
    const decode = (s) => s
      .replace(/&amp;/g, '&').replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>');

    const CARD_OPEN = /<div\b[^>]*\bclass="[^"]*\bt-card\b[^"]*"[^>]*>/g;
    const opens = [...inner.matchAll(CARD_OPEN)];
    const quotedNames = [];
    opens.forEach((m, i) => {
      const block = inner.slice(m.index, opens[i + 1] ? opens[i + 1].index : inner.length);
      if (/\bt-card--no-quote\b/.test(m[0])) return; // rating-only card, no body to mirror
      // Attribute-order tolerant, same shape as CARD_OPEN. A literal
      // `<div class="t-name">` match would silently shrink quotedNames toward empty
      // if markup ever put another attribute first, and the check would then pass
      // vacuously — the exact failure mode this check exists to prevent.
      const name = block.match(/<div\b[^>]*\bclass="[^"]*\bt-name\b[^"]*"[^>]*>([^<]+)<\/div>/);
      if (name) quotedNames.push(decode(name[1].trim()));
    });

    // Belt and braces: a quoted card with no extractable name means the markup moved
    // and this check has gone blind. Fail loudly rather than report a false all-clear.
    const quotedCardCount = opens.filter((m) => !/\bt-card--no-quote\b/.test(m[0])).length;
    if (quotedNames.length !== quotedCardCount) {
      issues.push(`[REVIEW-SCHEMA] ${rel(filePath)} — found ${quotedCardCount} quoted cards but could only read ${quotedNames.length} reviewer names; the .t-name markup changed and this check needs updating`);
    }

    const ldNames = new Set();
    for (const blk of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed;
      try { parsed = JSON.parse(blk[1]); } catch { continue; }
      for (const r of parsed.review || []) {
        if (r && r.author && r.author.name) ldNames.add(r.author.name);
      }
    }

    const missing = quotedNames.filter((n) => !ldNames.has(n));
    checked['testimonial-review-schema'] = { quotedCards: quotedNames.length, reviewNodes: ldNames.size, missing: missing.length };
    if (missing.length) {
      issues.push(`[REVIEW-SCHEMA] ${rel(filePath)} — ${missing.length} quoted testimonial card(s) have no matching Review JSON-LD node: ${missing.join(', ')}`);
    }
  }
}

// ── Check 2: business-tenure ──────────────────────────────────────────────────
if (run('business-tenure')) {
  // Patterns that are business-tenure claims about US (the company).
  // The negative lookbehind avoids "appliance over 8 years old" / "if your X is 8 years old".
  // Strategy: match "over 8 years" or "8+ years" or "for 8 years" only when followed
  // by tokens like "of servicing", "servicing", "in business", or preceded by "for over".
  const tenurePatterns = [
    /\b(over|Over)\s+8\s+years\s+(of\s+servicing|servicing|in\s+business|of\s+experience)/g,
    /\b8\+\s+years\s+(servicing|of\s+experience|in\s+business)/g,
    /\bfor\s+(over\s+)?8\s+years\b(?!\s+old)/g,
  ];
  checked['business-tenure'] = { files: 0 };

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    checked['business-tenure'].files++;
    for (const re of tenurePatterns) {
      const matches = [...content.matchAll(re)];
      for (const m of matches) {
        // Quick sanity: don't report inside <code>/<pre> blocks (none exist here, but future-proof)
        const lineNo = content.slice(0, m.index).split('\n').length;
        issues.push(`[8-YEARS] ${rel(filePath)}:${lineNo} — "${m[0]}" — should be "9 years" / "9+ years" (business tenure)`);
      }
    }
  }
}

// ── Check 3: meta-desc-len ────────────────────────────────────────────────────
if (run('meta-desc-len')) {
  checked['meta-desc-len'] = { files: 0, limit: 160 };
  for (const filePath of descChecked) {
    const content = fs.readFileSync(filePath, 'utf8');
    checked['meta-desc-len'].files++;
    const m = content.match(/<meta\s+name="description"\s+content="([^"]*)"/);
    if (!m) {
      issues.push(`[META-LEN] ${rel(filePath)} — no <meta name="description"> found`);
      continue;
    }
    if (m[1].length > 160) {
      issues.push(`[META-LEN] ${rel(filePath)} — meta description is ${m[1].length} chars (>160 limit)`);
    }
  }
}

// ── Check 4: og-desc-sync ─────────────────────────────────────────────────────
if (run('og-desc-sync')) {
  checked['og-desc-sync'] = { files: 0 };
  for (const filePath of descChecked) {
    const content = fs.readFileSync(filePath, 'utf8');
    checked['og-desc-sync'].files++;
    const meta = content.match(/<meta\s+name="description"\s+content="([^"]*)"/);
    const og   = content.match(/<meta\s+property="og:description"\s+content="([^"]*)"/);
    const tw   = content.match(/<meta\s+name="twitter:description"\s+content="([^"]*)"/);
    if (!meta) continue;                            // separately covered by meta-desc-len
    if (og && meta[1] !== og[1]) {
      issues.push(`[OG-SYNC] ${rel(filePath)} — og:description differs from name="description"`);
    }
    if (tw && meta[1] !== tw[1]) {
      issues.push(`[OG-SYNC] ${rel(filePath)} — twitter:description differs from name="description"`);
    }
  }
}

// ── Check 5: schema-headline-sync ─────────────────────────────────────────────
if (run('schema-headline-sync')) {
  checked['schema-headline-sync'] = { files: 0 };
  for (const filePath of articles) {
    const content = fs.readFileSync(filePath, 'utf8');
    checked['schema-headline-sync'].files++;
    // JSON-LD Article headline (first match)
    const hl = content.match(/"headline"\s*:\s*"([^"]*)"/);
    // H1 text — strip tags + decode &amp; for comparison
    const h1m = content.match(/<h1[^>]*>(.*?)<\/h1>/s);
    if (!hl) continue;
    if (!h1m) {
      issues.push(`[HEADLINE] ${rel(filePath)} — JSON-LD headline present but no <h1> found on the page`);
      continue;
    }
    const h1Text = h1m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
    const hlText = hl[1].replace(/&amp;/g, '&').trim();
    if (h1Text !== hlText) {
      issues.push(`[HEADLINE] ${rel(filePath)} — JSON-LD headline ≠ H1`);
      issues.push(`           H1:       ${h1Text}`);
      issues.push(`           headline: ${hlText}`);
    }
  }
}

// ── Check 6: modified-time-sync ───────────────────────────────────────────────
if (run('modified-time-sync')) {
  checked['modified-time-sync'] = { files: 0 };
  for (const filePath of articles) {
    const content = fs.readFileSync(filePath, 'utf8');
    checked['modified-time-sync'].files++;
    const mt = content.match(/<meta\s+property="article:modified_time"\s+content="([^"T]+)/);
    const dm = content.match(/"dateModified"\s*:\s*"([^"T]+)/);
    if (!mt || !dm) continue;
    if (mt[1] !== dm[1]) {
      issues.push(`[DATE-SYNC] ${rel(filePath)} — article:modified_time (${mt[1]}) ≠ dateModified (${dm[1]})`);
    }
  }
}

// ── Check 7: analytics.js present on every nav-bearing page ───────────────────
if (run('analytics-present')) {
  checked['analytics-present'] = { files: 0 };
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes('<nav class="nav"')) continue;   // redirect stubs have no site nav — exempt
    checked['analytics-present'].files++;
    if (!/<script[^>]*\banalytics\.js\b/.test(content)) {
      issues.push(`[ANALYTICS] ${rel(filePath)} — renders the site nav but does not load analytics.js`);
    }
  }
}

if (run('ga-tag')) {
  checked['ga-tag'] = { files: 0 };
  const LOADER = /<script[^>]*\ssrc="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-TSFHKJ6ZEK"/;
  for (const filePath of allHtml) {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.includes('<nav class="nav"')) continue;   // redirect stubs exempt, as above
    checked['ga-tag'].files++;
    const rp = rel(filePath);
    // Comments are REMOVED, not blanked, so two things a comment separated can end up
    // adjacent: `<scr<!--x-->ipt src="...gtag/js?id=...">` collapses into a live loader
    // and passes. That matches how a browser reads it, and `raw` is never modified.
    const content = raw.replace(/<!--[\s\S]*?-->/g, '');

    if (!LOADER.test(content)) {
      issues.push(`[GA-TAG] ${rp} - renders the site nav but has no live gtag.js loader for G-TSFHKJ6ZEK`);
      continue;
    }
    // Both quote styles are valid GA; index.html's gtag block uses single quotes.
    if (!/gtag\(\s*['"]config['"]\s*,\s*['"]G-TSFHKJ6ZEK['"]\s*\)/.test(content)) {
      issues.push(`[GA-TAG] ${rp} - loads gtag.js but never calls gtag('config', 'G-TSFHKJ6ZEK')`);
    }
    // "first child of <head>": nothing but whitespace may precede it once comments
    // are gone. Guard both index lookups explicitly - a bare .slice(search(...))
    // reads from the END of the string when the pattern is absent, which would turn
    // a malformed page into a silent pass.
    const headOpen = content.search(/<head(?=[\s>])[^>]*>/i);
    if (headOpen === -1) {
      issues.push(`[GA-TAG] ${rp} - has a gtag.js loader but no <head> element`);
      continue;
    }
    const afterOpen = content.slice(headOpen + content.slice(headOpen).indexOf('>') + 1);
    const loaderAt  = afterOpen.search(LOADER);
    if (loaderAt === -1) {
      issues.push(`[GA-TAG] ${rp} - gtag.js loader appears before <head>`);
      continue;
    }
    const preamble = afterOpen.slice(0, loaderAt).trim();
    if (preamble) {
      issues.push(`[GA-TAG] ${rp} - gtag.js is not the first child of <head> (preceded by: ${preamble.slice(0, 60).replace(/\s+/g, ' ')})`);
    }
    // One Google tag per page.
    const loaders = (content.match(new RegExp(LOADER.source, 'g')) || []).length;
    if (loaders > 1) {
      issues.push(`[GA-TAG] ${rp} - ${loaders} live gtag.js loaders; exactly one is allowed`);
    }
  }
}

// ── Check 8: every JSON-LD block must be valid JSON ───────────────────────────
if (run('jsonld-valid')) {
  checked['jsonld-valid'] = { files: 0, blocks: 0 };
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const blocks = [...content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    if (!blocks.length) continue;
    checked['jsonld-valid'].files++;
    blocks.forEach((m, i) => {
      checked['jsonld-valid'].blocks++;
      try { JSON.parse(m[1]); }
      catch (e) { issues.push(`[JSONLD] ${rel(filePath)} block#${i} — invalid JSON: ${e.message.slice(0, 70)}`); }
    });
  }
}

// ── Check 9: title-length (INFORMATIONAL — never pushes to issues) ────────────
if (run('title-length')) {
  const LIMIT = 60; // Google SERP truncation threshold (~60 chars)
  const offenders = [];
  let scanned = 0;
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const m = content.match(/<title>([\s\S]*?)<\/title>/i);
    if (!m) continue;
    scanned++;
    const title = m[1].replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    if (title.length > LIMIT) offenders.push({ file: rel(filePath), len: title.length, title });
  }
  offenders.sort((a, b) => b.len - a.len);
  checked['title-length'] = { limit: LIMIT, scanned, offenders };
}

if (run('footer-self-contained')) {
  checked['footer-self-contained'] = { files: 0 };
  const VAR_RE = /var\(\s*--[a-z0-9-]+\s*\)/gi;

  // (a) the single-source partial itself
  const partialPath = path.join(root, 'partials', 'footer.html');
  if (fs.existsSync(partialPath)) {
    const partial = fs.readFileSync(partialPath, 'utf8');
    const m = partial.match(VAR_RE);
    if (m) issues.push(`[FOOTER-VAR] partials/footer.html — footer partial uses ${m.length} CSS var() (${[...new Set(m)].join(', ')}); the footer is injected into pages without shared.css, where these are undefined`);
  }

  // (b) every injected footer region in the served HTML
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const fm = content.match(/<footer class="footer"[^>]*>[\s\S]*?<\/footer>/i);
    if (!fm) continue;
    checked['footer-self-contained'].files++;
    const vars = fm[0].match(VAR_RE);
    if (vars) issues.push(`[FOOTER-VAR] ${rel(filePath)} — injected footer uses ${vars.length} CSS var() (${[...new Set(vars)].join(', ')}); will render invisible on pages without shared.css`);
  }
}

if (run('iso8601-timestamps')) {
  checked['iso8601-timestamps'] = { files: 0, stamps: 0 };
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  const CONTENT_TYPES = new Set(['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'VideoObject']);
  const DATE_FIELDS = ['datePublished', 'dateModified', 'uploadDate'];
  const typesOf = node => (Array.isArray(node['@type']) ? node['@type'] : [node['@type']]).filter(Boolean);
  function walk(node, filePath, c) {
    if (Array.isArray(node)) { node.forEach(n => walk(n, filePath, c)); return; }
    if (!node || typeof node !== 'object') return;
    if (typesOf(node).some(t => CONTENT_TYPES.has(t))) {
      for (const f of DATE_FIELDS) {
        if (typeof node[f] === 'string') {
          c.stamps++;
          if (!ISO.test(node[f])) issues.push(`[ISO8601] ${rel(filePath)} — ${typesOf(node).join('/')} ${f} "${node[f]}" is not full ISO 8601 with timezone offset (expected e.g. 2026-06-04T00:00:00+00:00)`);
        }
      }
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, filePath, c);
  }
  const OG_RE = /<meta\s+property="(article:(?:published|modified)_time)"\s+content="([^"]*)"/g;
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const c = checked['iso8601-timestamps'];
    const before = c.stamps;
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; }  // jsonld-valid reports parse errors
      walk(parsed, filePath, c);
    }
    let og;
    OG_RE.lastIndex = 0;
    while ((og = OG_RE.exec(content))) {
      c.stamps++;
      if (!ISO.test(og[2])) issues.push(`[ISO8601] ${rel(filePath)} — ${og[1]} "${og[2]}" is not full ISO 8601 with timezone offset`);
    }
    if (c.stamps > before) c.files++;
  }
}

if (run('article-mobile-chrome')) {
  checked['article-mobile-chrome'] = { files: 0 };
  const NAV_CTA_HIDDEN = /\.nav-cta\s*\{\s*display:\s*none/;
  // v2 articles link shared.css instead of carrying the chrome rules inline, so the rule counts from there.
  const sharedHidesCta = NAV_CTA_HIDDEN.test(fs.readFileSync(path.join(root, 'shared.css'), 'utf8'));
  for (const filePath of articles) {
    const content = fs.readFileSync(filePath, 'utf8');
    checked['article-mobile-chrome'].files++;
    // Attribute order and quote style don't matter in HTML, so test each <link> tag for both attributes.
    const linksShared = (content.match(/<link\b[^>]*>/gi) || []).some(tag =>
      /\srel\s*=\s*["']?stylesheet["'\s/>]/i.test(tag) && /\shref\s*=\s*["']?\.\.\/shared\.css["'\s/>]/i.test(tag));
    if (!NAV_CTA_HIDDEN.test(content) && !(linksShared && sharedHidesCta)) {
      issues.push(`[MOBILE-CHROME] ${rel(filePath)} — missing ".nav-cta { display: none }" at ≤768px (header Request button not hidden on mobile; header crams).`);
    }
    if (!/class="sticky-mobile-bar"/.test(content)) {
      issues.push(`[MOBILE-CHROME] ${rel(filePath)} — missing the sticky-mobile-bar (mobile Call/Request CTA).`);
    }
  }
}

if (run('sticky-bar-a11y')) {
  checked['sticky-bar-a11y'] = { files: 0 };
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const bars = content.match(/<div class="sticky-mobile-bar"[^>]*>/g) || [];
    if (!bars.length) continue;
    checked['sticky-bar-a11y'].files++;
    for (const tag of bars) {
      if (!/role="region"/.test(tag) || !/aria-label="Quick contact"/.test(tag)) {
        issues.push(`[STICKY-A11Y] ${rel(filePath)} — sticky-mobile-bar must carry role="region" aria-label="Quick contact" (found: ${tag}).`);
      }
    }
    if (/class="sticky-call">\s*(📞|&#128222;)/.test(content)) {
      issues.push(`[STICKY-A11Y] ${rel(filePath)} — the sticky Call link's phone emoji must be wrapped in <span aria-hidden="true"> so it is not read aloud.`);
    }
  }
}

if (run('testimonial-label-format')) {
  checked['testimonial-label-format'] = { files: 0, labels: 0, v2Labels: 0 };
  const LABEL_RE = /<([a-z0-9]+)\b[^>]*class="testimonial-name"[^>]*>([\s\S]*?)<\/\1>/g;
  const EM_DASH_RE = /\u2014|&mdash;|&#8212;|&#x2014;/i;
  const LOC_RE = /([A-Z][A-Za-z.'-]*(?:(?: |&nbsp;)[A-Z][A-Za-z.'-]*)*),(?: |&nbsp;)CA\s*$/;
  // v2: a run of one or more whitespace / &nbsp; (not only U+0020) may sit between words or after the comma.
  const V2_LOC_RE = /([A-Z][A-Za-z.'-]*(?:(?:\s|&nbsp;)+[A-Z][A-Za-z.'-]*)*),(?:\s|&nbsp;)*CA\s*$/;
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    let touched = false;
    let m;
    LABEL_RE.lastIndex = 0;
    while ((m = LABEL_RE.exec(content)) !== null) {
      touched = true;
      checked['testimonial-label-format'].labels++;
      const inner = m[2];
      const line = content.slice(0, m.index).split('\n').length;
      const where = `${rel(filePath)}:${line}: ${inner.trim()}`;
      if (EM_DASH_RE.test(inner)) {
        issues.push(`[LABEL-FORMAT] ${where} — em dash in a reviewer label (banned in editorial copy); use a middle dot separator.`);
      }
      const loc = LOC_RE.exec(inner);
      if (loc && / /.test(loc[0].replace(/\s*$/, ''))) {
        issues.push(`[LABEL-FORMAT] ${where} — trailing location "${loc[0].trim()}" contains a plain space; join it with &nbsp; so it never breaks across lines.`);
      }
    }
    // v2 review cards (`figure.v2-review`) carry the label in `<footer>`: "<strong>Name</strong> · service ·
    // Orange&nbsp;County,&nbsp;CA". Same two rules. Each figure is bounded first, so a figure with no
    // footer can never borrow the next card's. A whitespace character of ANY kind inside the trailing
    // location fails, including the one after the comma ("County, &nbsp;CA" lets "CA" wrap alone).
    const FIGURE_RE = /<figure\b[^>]*\bclass="(?:[^"]*\s)?v2-review(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/figure>/g;
    FIGURE_RE.lastIndex = 0;
    while ((m = FIGURE_RE.exec(content)) !== null) {
      const foot = m[1].match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/);
      const line = content.slice(0, m.index).split('\n').length;
      if (!foot) {
        issues.push(`[LABEL-FORMAT] ${rel(filePath)}:${line}: a v2 review card has no <footer> reviewer label.`);
        continue;
      }
      touched = true;
      checked['testimonial-label-format'].labels++;
      checked['testimonial-label-format'].v2Labels++;
      const inner = foot[1];
      const where = `${rel(filePath)}:${line}: ${inner.trim()}`;
      if (EM_DASH_RE.test(inner)) {
        issues.push(`[LABEL-FORMAT] ${where}: em dash in a reviewer label (banned in editorial copy); use a middle dot separator.`);
      }
      const loc = V2_LOC_RE.exec(inner);
      if (loc && /\s/.test(loc[0].trim())) {
        issues.push(`[LABEL-FORMAT] ${where}: trailing location "${loc[0].trim()}" contains a breakable space; join every word, and the comma to "CA", with &nbsp; (Orange&nbsp;County,&nbsp;CA).`);
      }
    }
    if (touched) checked['testimonial-label-format'].files++;
  }
}

if (run('hamburger-cascade')) {
  checked['hamburger-cascade'] = { files: 0 };
  // Counted per FILE, not per <style> block: a page with two style blocks
  // carrying .nav-hamburger rules must not inflate the summary count.
  const hamburgerFiles = new Set();
  const STYLE_RE = /<style[^>]*>([\s\S]*?)<\/style>/g;
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    STYLE_RE.lastIndex = 0;
    let styleMatch;
    while ((styleMatch = STYLE_RE.exec(content))) {
      const css = styleMatch[1];
      const cssStart = styleMatch.index + styleMatch[0].indexOf(css);
      // Strip comments before brace-walking (same length, newlines kept) so a
      // comment sitting between two rules never glues onto the next
      // selector's text, and computed line numbers stay accurate.
      const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

      // Track a stack of open blocks so a plain rule can be told apart from
      // an @media wrapper, and so each rule knows which @media (if any)
      // contains it. Plain CSS has no nested rules, so brace-matching alone
      // recovers this structure, with no raw line-number comparison needed.
      const stack = [];
      const rules = [];
      let buf = '';
      for (let i = 0; i < cssNoComments.length; i++) {
        const ch = cssNoComments[i];
        if (ch === '{') {
          const prelude = buf.trim();
          buf = '';
          if (/^@media/i.test(prelude)) {
            stack.push({ type: 'media', condition: prelude });
          } else {
            let mediaCondition = null;
            for (let s = stack.length - 1; s >= 0; s--) {
              if (stack[s].type === 'media') { mediaCondition = stack[s].condition; break; }
            }
            stack.push({ type: 'rule', selector: prelude, bodyStart: i + 1, mediaCondition });
          }
        } else if (ch === '}') {
          const top = stack.pop();
          if (top && top.type === 'rule') {
            // Slice the body from the comment-blanked copy, not the original:
            // a commented-out "display: flex" inside a rule is not a
            // declaration, and reading it as one would flip the verdict.
            rules.push({ selector: top.selector, mediaCondition: top.mediaCondition, body: cssNoComments.slice(top.bodyStart, i), end: i });
          }
          buf = '';
        } else {
          buf += ch;
        }
      }

      // Match the selector per comma-separated part, not as a whole string: a
      // grouped selector like ".nav, .nav-hamburger" reproduces this bug exactly
      // and an equality test would walk straight past it.
      const targetsHamburger = (sel) => sel.split(',').some(part => part.trim() === '.nav-hamburger');
      const hamburgerRules = rules.filter(r => targetsHamburger(r.selector) && /display\s*:/i.test(r.body));
      if (!hamburgerRules.length) continue; // no inline .nav-hamburger rule here (shared.css page): skip cleanly
      hamburgerFiles.add(rel(filePath));

      // Any media-query rule that REVEALS the button counts as the override,
      // whatever display value it uses and however its condition is written.
      // Gating on the literal substring "max-width" and on "flex" would miss
      // the same bug behind `@media not (min-width: 769px)` or `display: block`.
      // Read the LAST display declaration in the body, not the first: within one
      // rule block CSS also resolves duplicates by source order, so a body of
      // "display: flex; display: none" is hidden, and testing the first match
      // would call it a reveal.
      const effectiveDisplay = (body) => {
        const decls = body.match(/display\s*:\s*[a-z-]+/gi) || [];
        return decls.length ? decls[decls.length - 1].split(':')[1].trim().toLowerCase() : null;
      };
      const mediaShowRules = hamburgerRules.filter(r => r.mediaCondition && effectiveDisplay(r.body) && effectiveDisplay(r.body) !== 'none');
      const unconditionalRules = hamburgerRules.filter(r => !r.mediaCondition);

      for (const flexRule of mediaShowRules) {
        for (const uncond of unconditionalRules) {
          if (uncond.end > flexRule.end) {
            const lineNo = content.slice(0, cssStart + uncond.end).split('\n').length;
            issues.push(`[HAMBURGER-CASCADE] ${rel(filePath)}:${lineNo}: unconditional ".nav-hamburger { display: ... }" appears AFTER the "${flexRule.mediaCondition} { ${flexRule.selector} { display: ... } }" override that reveals it. Equal specificity + later source position means the unconditional rule always wins, so the hamburger is display:none at every viewport. Move the unconditional ".nav-hamburger" block (and its span/aria-expanded/.nav-drawer siblings) BEFORE the @media block, as in articles/article-maintenance-skip-cost-los-angeles-county.html.`);
          }
        }
      }
    }
  }
  checked['hamburger-cascade'].files = hamburgerFiles.size;
}

if (run('nav-phone-mobile')) {
  checked['nav-phone-mobile'] = { files: 0 };
  const sharedCssPath = path.join(root, 'shared.css');
  const sharedCss = fs.existsSync(sharedCssPath) ? fs.readFileSync(sharedCssPath, 'utf8') : '';
  const HIDE_RULE_RE = /@media\s*\([^)]*max-width:\s*480px[^)]*\)\s*\{\s*\.nav-phone\s*\{\s*display:\s*none/;
  const sharedCssHasRule = HIDE_RULE_RE.test(sharedCss);

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes('<nav class="nav"')) continue;   // no site nav, nothing to check

    const navMatch = content.match(/<nav class="nav"[^>]*>([\s\S]*?)<\/nav>/);
    const navBlock = navMatch ? navMatch[1] : '';
    const telMatch = navBlock.match(/<a\s+href="tel:[^"]*"[^>]*>/);
    if (!telMatch) continue;   // this page's header carries no tel: link, nothing to guard

    checked['nav-phone-mobile'].files++;
    const rp = rel(filePath);

    if (!/class="[^"]*\bnav-phone\b[^"]*"/.test(telMatch[0])) {
      issues.push(`[NAV-PHONE] ${rp}: the header tel: link is missing class="nav-phone".`);
    }

    const linksSharedCss = /href="[^"]*shared\.css"/.test(content);
    const inlineHasRule = HIDE_RULE_RE.test(content);
    const covered = inlineHasRule || (linksSharedCss && sharedCssHasRule);
    if (!covered) {
      issues.push(`[NAV-PHONE] ${rp}: no stylesheet this page loads defines "@media (max-width: 480px) { .nav-phone { display: none; } }" (checked its own inline <style> and shared.css if linked).`);
    }

    if (covered) {
      const stickyMatch = content.match(/class="sticky-mobile-bar"[\s\S]*?<\/div>/);
      const stickyHasTel = stickyMatch && /href="tel:[^"]*"/.test(stickyMatch[0]);
      if (!stickyHasTel) {
        issues.push(`[NAV-PHONE] ${rp}: header phone is hidden below 480px but this page has no sticky-mobile-bar tel: link to replace it as the mobile call path.`);
      }
    }
  }
}

if (run('non-person-reviewers')) {
  checked['non-person-reviewers'] = { files: 0, blocked: 0 };
  const testimonialsJson = JSON.parse(fs.readFileSync(path.join(root, 'data', 'testimonials.json'), 'utf8'));
  const blockedNames = new Set(
    testimonialsJson.reviews
      .filter(r => r.nameFlag === 'non-person' || (typeof r._note === 'string' && /do not display/i.test(r._note)))
      .map(r => r.name.trim().toLowerCase())
  );
  checked['non-person-reviewers'].blocked = blockedNames.size;

  function walkReviewAuthors(node, filePath) {
    if (Array.isArray(node)) { node.forEach(n => walkReviewAuthors(n, filePath)); return; }
    if (!node || typeof node !== 'object') return;
    if (node['@type'] === 'Review' && node.author && typeof node.author.name === 'string') {
      const name = node.author.name.trim().toLowerCase();
      if (blockedNames.has(name)) {
        issues.push(`[NON-PERSON] ${rel(filePath)} — displays do-not-display reviewer "${node.author.name}"`);
      }
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') walkReviewAuthors(v, filePath);
  }

  for (const filePath of allHtml) {
    checked['non-person-reviewers'].files++;
    const content = fs.readFileSync(filePath, 'utf8');
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; }  // jsonld-valid reports parse errors
      walkReviewAuthors(parsed, filePath);
    }
  }
}

// A closed answer opens only through site.js. A page whose script never runs has to show its answers
// anyway: shared.css has that rule, and a page that doesn't load shared.css has to carry it inline.
if (run('faq-without-script')) {
  checked['faq-without-script'] = { files: 0, inline: 0 };
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!/<button\b[^>]*\bclass="[^"]*\bfaq-q\b/.test(content)) continue;
    checked['faq-without-script'].files++;
    if (/<link\b[^>]*\bhref="[^"]*shared\.css"/.test(content)) continue;
    checked['faq-without-script'].inline++;
    const shown = /\.faq-item:not\(\.open, \[data-ready\]\) > button\.faq-q \+ \.faq-a \{[^}]*animation: faq-without-script\b/.test(content)
      && /@keyframes faq-without-script \{ to \{[^}]*visibility: visible;/.test(content);
    if (!shown) issues.push(`[FAQ-WITHOUT-SCRIPT] ${rel(filePath)} — its FAQ answers stay hidden if site.js doesn't run. Copy the faq-without-script rules from shared.css into its style block`);
  }
}

if (run('faq-jsonld-parity')) {
  checked['faq-jsonld-parity'] = { files: 0, pairs: 0, baselineFields: 0, baselineFiles: 0 };
  const BASELINE = JSON.parse(fs.readFileSync(path.join(root, 'test', 'faq-parity-baseline.json'), 'utf8'));
  const known = BASELINE.drift || {};
  const knownCount = BASELINE.countMismatch || {};
  const seenDrift = {};
  const seenCountMismatch = {};
  checked['faq-jsonld-parity'].baselineFields = BASELINE.totalFields;
  checked['faq-jsonld-parity'].baselineFiles = BASELINE.totalFiles;

  const decode = (s) => s
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘')
    .replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”')
    .replace(/&middot;/g, '·').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—')
    .replace(/&rarr;/g, '→').replace(/&hellip;/g, '…');
  // strip tags FIRST, then decode, so an encoded &lt;b&gt; in copy is not eaten as markup
  const norm = (s) => decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');

    // Collect FAQPage nodes (a page may hold more than one JSON-LD block)
    const ldPairs = [];
    let sawFaqPage = false;
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; }
      for (const node of (Array.isArray(parsed) ? parsed : [parsed])) {
        if (!node || node['@type'] !== 'FAQPage' || !Array.isArray(node.mainEntity)) continue;
        sawFaqPage = true;
        for (const q of node.mainEntity) {
          const a = q && q.acceptedAnswer;
          ldPairs.push({ q: typeof q.name === 'string' ? q.name : '', a: a && typeof a.text === 'string' ? a.text : '' });
        }
      }
    }
    if (!sawFaqPage) continue;
    checked['faq-jsonld-parity'].files++;

    // JSON-LD must be plain text: raw markup in a Question/Answer breaks the rich result
    for (const p of ldPairs) {
      for (const [field, val] of [['question', p.q], ['answer', p.a]]) {
        if (/<[a-z/][^>]*>/i.test(val)) {
          issues.push(`[FAQ-PARITY] ${rel(filePath)} — FAQPage ${field} contains raw HTML markup, which must be plain text: "${val.slice(0, 60)}..."`);
        }
      }
    }

    // Visible accordion: .faq-q is a <button> carrying a decorative +/- glyph, and
    // .faq-a is the answer div. Attribute-order tolerant. Two icon markups exist in
    // the wild — hubs use <span class="icon">, articles use
    // <span class="faq-icon" aria-hidden="true"> — so strip any span that is either
    // aria-hidden (decorative by definition, never announced) or icon-classed,
    // rather than matching one literal string.
    const stripDeco = (s) => s
      .replace(/<span\b[^>]*\baria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')
      .replace(/<span\b[^>]*\bclass="[^"]*\bicon\b[^"]*"[^>]*>[\s\S]*?<\/span>/g, '')
      .replace(/<span\b[^>]*\bclass="[^"]*\bfaq-icon\b[^"]*"[^>]*>[\s\S]*?<\/span>/g, '');
    // THREE accordion markup families exist site-wide; all three must be parsed or
    // the check silently skips whole page classes:
    //   1. hubs      — <button class="faq-q">…</button> + <div class="faq-a">
    //   2. articles  — <h3 class="faq-q">…</h3>         + <div class="faq-a">
    //   3. articles  — <div class="faq-item"><h3>Q</h3><p>A</p></div>  (no faq-q/faq-a)
    const vis = [];
    const Q = /<(button|div|h[2-4])\b[^>]*\bclass="[^"]*\bfaq-q\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g;
    const A = /<(div|p)\b[^>]*\bclass="[^"]*\bfaq-a\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g;
    let qs = [...content.matchAll(Q)].map(m => norm(stripDeco(m[2])));
    let as = [...content.matchAll(A)].map(m => norm(m[2]));

    if (qs.length === 0 && as.length === 0) {
      // family 3: heading + paragraph(s) inside .faq-item, no faq-q/faq-a classes.
      // CONSTRAINT: this non-greedy match stops at the FIRST </div>, so a .faq-item
      // containing a nested <div> would truncate. No page uses this family today.
      // It fails SAFE: truncated text surfaces as drift or a count mismatch, both
      // loud. If you ever need to wrap a FAQ answer in a <div>, switch this to a
      // depth-aware scan.
      const ITEM = /<div\b[^>]*\bclass="[^"]*\bfaq-item\b[^"]*"[^>]*>([\s\S]*?)<\/div>/g;
      for (const m of content.matchAll(ITEM)) {
        const h = m[1].match(/<(h[2-4])\b[^>]*>([\s\S]*?)<\/\1>/);
        const ps = [...m[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(x => norm(x[1]));
        if (!h || !ps.length) continue;
        qs.push(norm(stripDeco(h[2])));
        as.push(ps.join(' '));
      }
    }
    for (let i = 0; i < Math.max(qs.length, as.length); i++) vis.push({ q: qs[i] ?? '', a: as[i] ?? '' });

    // Vacuous-pass guard: a FAQPage node with no parseable visible items means the
    // accordion markup changed and this check silently stopped checking anything.
    if (vis.length === 0) {
      issues.push(`[FAQ-PARITY] ${rel(filePath)} — has a FAQPage JSON-LD with ${ldPairs.length} entries but no .faq-q/.faq-a items could be parsed; the accordion markup changed and this check needs updating`);
      continue;
    }
    const r = rel(filePath);
    if (vis.length !== ldPairs.length) {
      const kc = knownCount[r];
      if (!kc || kc.visible !== vis.length || kc.jsonld !== ldPairs.length) {
        issues.push(`[FAQ-PARITY] ${r} — ${vis.length} visible FAQ item(s) but ${ldPairs.length} FAQPage JSON-LD entr(ies); they must correspond 1:1`);
      } else {
        seenCountMismatch[r] = true;
      }
    }

    let drift = 0;
    const detail = [];
    for (let i = 0; i < Math.min(vis.length, ldPairs.length); i++) {
      checked['faq-jsonld-parity'].pairs++;
      if (norm(ldPairs[i].q) !== vis[i].q) {
        drift++;
        detail.push(`             FAQ #${i + 1} question — visible: ${vis[i].q.slice(0, 80)}`);
        detail.push(`                              JSON-LD: ${norm(ldPairs[i].q).slice(0, 80)}`);
      }
      if (norm(ldPairs[i].a) !== vis[i].a) {
        drift++;
        detail.push(`             FAQ #${i + 1} answer   — visible: ${vis[i].a.slice(0, 80)}`);
        detail.push(`                              JSON-LD: ${norm(ldPairs[i].a).slice(0, 80)}`);
      }
    }

    const allowed = known[r] || 0;
    if (drift > allowed) {
      seenDrift[r] = drift;
      if (allowed === 0) {
        issues.push(`[FAQ-PARITY] ${r} — ${drift} FAQ field(s) differ between the visible page and the FAQPage JSON-LD. Google reads the JSON-LD, the user reads the page; they must say the same thing.`);
      } else {
        issues.push(`[FAQ-PARITY] ${r} — FAQ drift got WORSE: ${drift} field(s) now differ, baseline allows ${allowed}. Fix the new one, do not raise the baseline.`);
      }
      issues.push(...detail.slice(0, 6));
    } else if (drift < allowed) {
      // ratchet: a fixed file must be paid down in the baseline, or the debt silently persists.
      // Still record the real drift — the measured-vs-declared summary line is a trust signal
      // and must be accurate even on a failing run.
      if (drift > 0) seenDrift[r] = drift;
      issues.push(`[FAQ-PARITY] ${r} — FAQ drift IMPROVED (${allowed} → ${drift}). Update test/faq-parity-baseline.json: ${drift === 0 ? 'remove this file' : `set it to ${drift}`}. The baseline may only shrink.`);
    } else if (drift > 0) {
      seenDrift[r] = drift;
    }
  }

  const namedInIssues = new Set(
    issues.map(i => (i.match(/^\[FAQ-PARITY\] (\S+)/) || [])[1]).filter(Boolean)
  );
  for (const f of Object.keys(known)) {
    if (f in seenDrift || namedInIssues.has(f)) continue;
    if (!fs.existsSync(path.join(root, f))) {
      issues.push(`[FAQ-PARITY] ${f} — listed in test/faq-parity-baseline.json but the file no longer exists. Remove it from the baseline.`);
    } else {
      issues.push(`[FAQ-PARITY] ${f} — listed in test/faq-parity-baseline.json but no drift was detected. Remove it from the baseline.`);
    }
  }
  for (const f of Object.keys(knownCount)) {
    if (f in seenCountMismatch || namedInIssues.has(f)) continue;
    issues.push(`[FAQ-PARITY] ${f} — listed under countMismatch in test/faq-parity-baseline.json but its visible and JSON-LD FAQ counts now agree. Remove it from the baseline.`);
  }

  // Report the MEASURED debt next to the declared one. Printing BASELINE.totalFields
  // alone is self-certifying: it echoes what the JSON claims, not what this run found.
  checked['faq-jsonld-parity'].measuredFields = Object.values(seenDrift).reduce((a, b) => a + b, 0);
  checked['faq-jsonld-parity'].measuredFiles = Object.keys(seenDrift).length;
}

if (run('contrast-aa')) {
  checked['contrast-aa'] = { pairs: 0, skippedVar: 0, files: 0 };
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const h2r = (h) => {
    h = h.replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16));
  };
  const lum = (r) => 0.2126 * lin(r[0]) + 0.7152 * lin(r[1]) + 0.0722 * lin(r[2]);
  const contrast = (a, b) => { const [x, y] = [lum(h2r(a)), lum(h2r(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const HEXRE = /#[0-9a-fA-F]{3,8}\b/;
  const seen = new Map();

  const TOKENS = {};
  {
    const css = fs.readFileSync(path.join(root, 'shared.css'), 'utf8');
    const rootBlock = (css.match(/:root\s*\{([\s\S]*?)\}/) || [, ''])[1];
    for (const d of rootBlock.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) TOKENS[d[1]] = d[2].trim();
  }
  // The v2 hub template declares its own tokens on `.v2 { ... }`, not :root, so
  // they resolve only for rules that render inside .v2: a selector that is `.v2`
  // or `.v2-…` (components that only ever sit inside <main class="v2">). Every
  // other rule keeps resolving against :root alone, so no non-v2 result moves.
  const V2_TOKENS = Object.assign({}, TOKENS);
  {
    const css = fs.readFileSync(path.join(root, 'shared.css'), 'utf8');
    const v2Block = (css.match(/(?:^|\n)\.v2\s*\{([\s\S]*?)\}/) || [, ''])[1];
    for (const d of v2Block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) V2_TOKENS[d[1]] = d[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
  }
  const isV2Selector = (sel) => sel.split(',').every(p => /^\.v2(?![\w])|^\.v2-/.test(p.trim()));
  const deref = (v, depth = 0, table = TOKENS) => {
    if (depth > 6) return v;                       // cycle guard
    const m = v.match(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
    if (!m) return v;
    const resolved = table[m[1]] !== undefined ? table[m[1]] : (m[2] || '');
    return resolved ? deref(v.replace(m[0], resolved.trim()), depth + 1, table) : v;
  };

  for (const filePath of allHtml.concat([path.join(root, 'shared.css')])) {
    if (!fs.existsSync(filePath)) continue;
    checked['contrast-aa'].files++;
    const src = fs.readFileSync(filePath, 'utf8');
    for (const m of src.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const body = m[2];
      const cm = body.match(/(?:^|[;{\s])color\s*:\s*([^;]+)/);
      const bm = body.match(/(?:^|[;{\s])background(?:-color)?\s*:\s*([^;]+)/);
      if (!cm || !bm) continue;
      // Naming the rule accurately matters: a CI failure that says
      // "@media (max-width:768px)" instead of ".zz-probe" is needlessly hard to find.
      // For the FIRST rule inside an at-rule, the flat regex captures the at-rule as
      // the prelude and swallows the real selector into the body, so recover it from
      // the last `… {` inside the body.
      const nested = body.match(/([^{};]+)\{[^{}]*$/);
      const preludeLines = m[1].trim().split('\n').map(x => x.trim()).filter(Boolean);
      let sel = preludeLines[preludeLines.length - 1] || '';
      if (/^@/.test(sel)) {
        const inner = body.match(/([^{};\n]+)\s*\{/);
        sel = inner ? `${inner[1].trim()}  [in ${sel}]` : `${sel} (first rule in block)`;
      }
      if (nested && !/^@/.test(sel)) sel = nested[1].trim() || sel;
      sel = sel.slice(0, 70);
      const table = isV2Selector(sel) ? V2_TOKENS : TOKENS;
      const cRaw = deref(cm[1].trim(), 0, table), bRaw = deref(bm[1].trim(), 0, table);
      if (!HEXRE.test(cRaw) || !HEXRE.test(bRaw)) {
        checked['contrast-aa'].skippedVar++;       // still unresolvable: rgba(), keywords, image
        continue;
      }
      const cHex = (cRaw.match(HEXRE) || [])[0];
      const bHexes = bRaw.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
      // 8-digit (#rrggbbaa) and 4-digit hex carry alpha, which this check cannot
      // composite. h2r() would silently read them as opaque and report a ratio that
      // is not what renders, so skip and count them instead of guessing.
      const hasAlpha = (h) => h.replace('#', '').length === 8 || h.replace('#', '').length === 4;
      if (hasAlpha(cHex) || bHexes.some(hasAlpha)) { checked['contrast-aa'].skippedVar++; continue; }
      if (!cHex || !bHexes.length) continue;
      const size = parseFloat((body.match(/font-size\s*:\s*([\d.]+)px/) || [, '16'])[1]);
      const weight = parseInt((body.match(/font-weight\s*:\s*(\d+)/) || [, '400'])[1], 10);
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : 4.5;
      for (const bHex of bHexes) {          // a gradient is checked at EVERY stop
        let r;
        try { r = contrast(cHex, bHex); } catch { continue; }
        checked['contrast-aa'].pairs++;
        if (r >= need) continue;
        const key = `${sel} :: ${cHex} on ${bHex}`;
        if (!seen.has(key)) seen.set(key, { r, need, size, weight, files: [] });
        seen.get(key).files.push(rel(filePath));
      }
    }
  }
  for (const [key, v] of seen) {
    const [sel, colors] = key.split(' :: ');
    issues.push(`[CONTRAST] ${sel} — ${colors} is ${v.r.toFixed(2)}:1, below the ${v.need}:1 AA floor for ${v.size}px/${v.weight} text (${v.files.length} file(s), e.g. ${v.files[0]})`);
  }
}

if (run('faq-schema-presence')) {
  checked['faq-schema-presence'] = { pages: 0 };
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const items = (content.match(/class="[^"]*\bfaq-item\b/g) || []).length;
    const qs = (content.match(/class="[^"]*\bfaq-q\b/g) || []).length;
    const n = Math.max(items, qs);
    if (n < 3) continue;
    checked['faq-schema-presence'].pages++;
    let hasFaqPage = false;
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; }
      const walk = (node) => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!node || typeof node !== 'object') return;
        const t = node['@type'];
        if (t === 'FAQPage' || (Array.isArray(t) && t.includes('FAQPage'))) hasFaqPage = true;
        for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
      };
      walk(parsed);
    }
    if (!hasFaqPage) {
      issues.push(`[FAQ-SCHEMA] ${rel(filePath)} — renders ${n} FAQ accordion items but has no FAQPage JSON-LD node, so the rich result is lost. Add one, matching the visible copy verbatim (see the faq-jsonld-parity check).`);
    }
  }
}

if (run('gallery-parity')) {
  checked['gallery-parity'] = { pages: 0, images: 0 };
  const base = 'https://fixappliancesfast.com/';
  const dirEntries = new Map();   // dir -> Set of real, case-exact filenames
  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes('ImageGallery')) continue;

    const listed = [];
    let declaresGallery = false;
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; }
      const fromImage = (node) => {
        if (Array.isArray(node)) return node.forEach(fromImage);
        if (typeof node === 'string') return listed.push(node);   // image: ["url", …] form
        if (node && typeof node === 'object' && typeof node.contentUrl === 'string') listed.push(node.contentUrl);
      };
      const walk = (node) => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!node || typeof node !== 'object') return;
        const t = node['@type'];
        if (t === 'ImageGallery' || (Array.isArray(t) && t.includes('ImageGallery'))) {
          declaresGallery = true;
          if (node.image) fromImage(node.image);
        }
        for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
      };
      walk(parsed);
    }
    if (!declaresGallery) continue;
    if (!listed.length) {
      issues.push(`[GALLERY] ${rel(filePath)} — declares an ImageGallery but the node lists no ImageObject contentUrl at all. Either populate image[] or drop the ImageGallery type.`);
      continue;
    }
    checked['gallery-parity'].pages++;
    checked['gallery-parity'].images += listed.length;

    // Directories the gallery itself points at, e.g. "images/real/business".
    const dirs = new Set(listed.map(u => u.replace(base, '').replace(/^\//, '')).map(p => path.posix.dirname(p)));
    const bn = u => u.split('/').pop();
    const listedNames = listed.map(bn);

    const dupes = listedNames.filter((n, i) => listedNames.indexOf(n) !== i);
    for (const d of new Set(dupes)) {
      issues.push(`[GALLERY] ${rel(filePath)} — ${d} appears ${listedNames.filter(n => n === d).length}× in the gallery's image[]. One ImageObject per photo.`);
    }

    const rendered = [...content.matchAll(/<img[^>]+src="([^"]+)"/g)]
      .map(m => m[1])
      .filter(src => [...dirs].some(d => src.includes(d + '/')))
      .map(bn);

    for (const name of new Set(rendered)) {
      if (!listedNames.includes(name)) {
        issues.push(`[GALLERY] ${rel(filePath)} — renders ${name} but no ImageObject lists it, so that repair is missing from the structured data. Add an entry with name/description/contentLocation matching the card.`);
      }
    }
    for (const name of new Set(listedNames)) {
      if (!rendered.includes(name)) {
        issues.push(`[GALLERY] ${rel(filePath)} — the gallery lists ${name} but the page does not render it. Schema must describe what is on the page.`);
      }
    }
    for (const url of listed) {
      if (!url.startsWith(base)) {
        issues.push(`[GALLERY] ${rel(filePath)} — contentUrl "${url}" is not an absolute ${base} URL.`);
        continue;
      }
      const relPath = url.slice(base.length);
      const onDisk = path.join(root, relPath);
      if (!fs.existsSync(onDisk)) {
        issues.push(`[GALLERY] ${rel(filePath)} — contentUrl points at ${relPath}, which does not exist in the repo.`);
        continue;
      }
      const dirOnDisk = path.dirname(onDisk);
      if (!dirEntries.has(dirOnDisk)) dirEntries.set(dirOnDisk, new Set(fs.readdirSync(dirOnDisk)));
      if (!dirEntries.get(dirOnDisk).has(path.basename(onDisk))) {
        issues.push(`[GALLERY] ${rel(filePath)} — contentUrl points at ${relPath}, which exists on disk only under different capitalisation. GitHub Pages is case-sensitive, so this 404s in production.`);
      }
    }
  }
}

if (run('brand-tier')) {
  // Standard-tier brands per the content rules ($75–$100 service-call range). These
  // may never appear inside a premium enumeration.
  const STANDARD = new Set(['Whirlpool', 'GE', 'Samsung', 'LG', 'KitchenAid', 'Maytag',
                            'Frigidaire', 'Kenmore', 'Bosch', 'Electrolux', 'Amana', 'Hotpoint',
                            'Speed Queen']);
  const FEES = new Set(['99', '49']);
  checked['brand-tier'] = { pages: 0, lists: 0, fees: 0, costTableFlatFees: 0, costTables: 0 };

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    let touched = false;

    const lists = [
      ...content.matchAll(/<div class="brand-tier premium">[\s\S]*?<\/div>\s*<h3>([^<]*)<\/h3>/g),
      ...content.matchAll(/[Pp]remium(?: brands)? \(([^)]{0,120})\)/g),
      ...content.matchAll(/class="brand-pill premium"[^>]*>([^<]+)</g),
    ];
    for (const m of lists) {
      const brands = m[1].split(/,|&amp;|&/).map(b => b.replace(/&amp;/g, '&').trim()).filter(Boolean);
      if (!brands.length) continue;
      checked['brand-tier'].lists++; touched = true;
      for (const b of brands) {
        if (!STANDARD.has(b)) continue;
        issues.push(`[BRAND-TIER] ${rel(filePath)} — "${b}" is a standard-tier brand ($75–$100 service call), but it is listed as premium in "${m[1].trim()}". Move it to the standard/mass-market group (visible copy AND the matching FAQ JSON-LD, or faq-jsonld-parity will fail), or change the rule. A premium PRODUCT LINE is a different claim and is written differently: "Bosch Premium", "Bosch 800 Series", "Benchmark".`);
      }
    }

    for (const m of content.matchAll(/\$(\d{2,4})\b[^.<]{0,30}?\b(?:flat )?(?:diagnostic|service[- ]call) fee|(?:diagnostic|service[- ]call) fee (?:is |of )?\$(\d{2,4})\b/g)) {
      const val = m[1] || m[2];
      checked['brand-tier'].fees++; touched = true;
      if (!FEES.has(val)) {
        issues.push(`[BRAND-TIER] ${rel(filePath)} — states a $${val} diagnostic fee. There is ONE company fee: $99, everywhere we serve, every city and every brand (the $120 Riverside tier was retired by). The only other allowed value is $49, the additional-unit price documented in llms.txt.`);
      }
    }

    const COST_TABLE_FEE_LABEL_RE = /\bdiagnostic\b|\bservice[- ]?call\b|\bflat fee\b/i;
    const ROW_HAS_RANGE_RE = /\$[\d,]+\s*(?:to|and|–|—|-)\s*\$[\d,]+/i;
    const ROW_DOLLAR_RE = /\$[\d,]+/g;
    for (const tblHtml of findCostTables(content)) {
      checked['brand-tier'].costTables++;
      for (const row of tblHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
        const rowText = row[1]
          .replace(/&ndash;|&#8211;|&#x2013;/gi, '-')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!COST_TABLE_FEE_LABEL_RE.test(rowText)) continue;
        if (ROW_HAS_RANGE_RE.test(rowText)) continue; // already a proper market-range row
        const dollars = rowText.match(ROW_DOLLAR_RE);
        if (!dollars || !dollars.length) continue; // label-only row, nothing to be a flat fee
        checked['brand-tier'].costTableFlatFees++;
        touched = true;
        issues.push(`[BRAND-TIER] ${rel(filePath)} — a .cost-table row ("${rowText.slice(0, 140)}") states a flat company fee (${dollars.join(', ')}) instead of the brand-tiered MARKET RANGE the content rules requires for a cost-table diagnostic/service-call row ($75-$100 standard brands, $95-$150 premium brands). The company's own flat fee belongs in prose only, never in a .cost-table row.`);
      }
    }

    if (touched) checked['brand-tier'].pages++;
  }
}

if (run('tel-target')) {
  const E164_US = /^tel:\+1[0-9]{10}$/;
  // Gas guides link the gas company's emergency line (SoCalGas), which is not a number for the business.
  const EMERGENCY_TEL = new Set(['tel:+18004272200']);
  // Recall notices link the maker's recall line. Each number is allowed only on the page that lists that recall.
  const RECALL_TEL = new Map([
    ['tel:+18666436408', 'articles/article-wolf-oven-not-heating-orange-county.html'],
    ['tel:+18002007820', 'articles/article-wolf-oven-not-heating-orange-county.html'],
    ['tel:+18779292581', 'articles/article-viking-oven-not-heating-orange-county.html'],
    ['tel:+18885662512', 'articles/article-viking-oven-not-heating-orange-county.html'],
  ]);
  const isRecallLine = (target, files) =>
    RECALL_TEL.has(target) && files.every(f => f.replace(/\\/g, '/') === RECALL_TEL.get(target));
  const byTarget = new Map();   // target href -> [file, ...]
  let total = 0;

  // Scan the served pages PLUS partials/. collectHtmlFiles skips partials because
  // they are stamped into pages rather than served, but they are the *source* of 4
  // of these links (footer + nav). Catching a break in the partial beats catching it
  // after build:partials has copied it into every page on the site.
  const partialsDir = path.join(root, 'partials');
  const partialFiles = fs.existsSync(partialsDir)
    ? fs.readdirSync(partialsDir).filter(f => f.endsWith('.html')).map(f => path.join(partialsDir, f))
    : [];

  for (const filePath of [...allHtml, ...partialFiles]) {
    const content = fs.readFileSync(filePath, 'utf8');
    // Case-insensitive: URI schemes are case-insensitive per RFC 3966, so `TEL:`
    // dials exactly like `tel:`. Matching only lowercase would let a mixed-case
    // scheme carrying a broken number pass invisibly — not counted as malformed,
    // not grouped for the equality test, absent from the totals entirely.
    // The scheme is normalised so `TEL:+1…` and `tel:+1…` group as one target.
    for (const m of content.matchAll(/href\s*=\s*["'](tel:[^"']*)["']/gi)) {
      const target = m[1].replace(/^tel:/i, 'tel:');
      total++;
      if (!byTarget.has(target)) byTarget.set(target, []);
      byTarget.get(target).push(rel(filePath));
    }
  }

  // (a) Malformed targets — these cannot dial at all.
  for (const [target, files] of byTarget) {
    if (E164_US.test(target)) continue;
    const where = [...new Set(files)];
    issues.push(`[TEL-TARGET] "${target}" is not a dialable E.164 US number (expected tel:+1 then 10 digits) — ${files.length} link(s) across ${where.join(', ')}`);
  }

  // (b) More than one well-formed number means the site disagrees with itself.
  //     The most-used value is treated as canonical purely to make the message
  //     actionable; both sides are reported.
  const wellFormed = [...byTarget.entries()]
    .filter(([t, files]) => E164_US.test(t) && !EMERGENCY_TEL.has(t) && !isRecallLine(t, files))
    .sort((a, b) => b[1].length - a[1].length);

  if (wellFormed.length > 1) {
    const canonical = wellFormed[0][0];
    for (const [target, files] of wellFormed.slice(1)) {
      const where = [...new Set(files)];
      issues.push(`[TEL-TARGET] "${target}" disagrees with the site-wide number "${canonical}" — ${files.length} link(s) across ${where.join(', ')}. If the business genuinely has a second number, update this check.`);
    }
  }

  checked['tel-target'] = {
    links: total,
    distinct: wellFormed.length,
    canonical: wellFormed.length ? wellFormed[0][0] : null
  };
}

function findCostTables(content) {
  const tables = [];
  for (const t of content.matchAll(/<table\b[^>]*\bclass="([^"]*)"[^>]*>([\s\S]*?)<\/table>/g)) {
    const classes = t[1].split(/\s+/);
    if (classes.includes('cost-table')) { tables.push(t[2]); continue; }
    if (!classes.includes('v2-table')) continue;
    const thead = t[2].match(/<thead[^>]*>([\s\S]*?)<\/thead>/);
    if (!thead) continue;
    const ths = [...thead[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(x => x[1].replace(/<[^>]+>/g, ''));
    if (ths.some(h => /cost|range/i.test(h))) tables.push(t[2]);
  }
  return tables;
}

const num = (s) => parseInt(s.replace(/,/g, ''), 10);
// Decodes the handful of HTML entities this corpus actually uses in dollar-range
// prose and cost-table cells (en/em dash, nbsp, amp, and a numeric $ entity seen
// in one template). Hoisted here, rather than duplicated, so check 25's
// extractCostTableRows() can decode `.cost-table` price cells the same way check
// 20 already decodes FAQ/ai-block prose — see check 25's docblock (~line 456) for
// the &ndash; coverage gap this closes.
const decodeEntities = (s) => s
  .replace(/&ndash;/g, '–').replace(/&#8211;|&#x2013;/gi, '–')
  .replace(/&mdash;/g, '—').replace(/&#8212;|&#x2014;/gi, '—')
  .replace(/&nbsp;/g, ' ').replace(/&#36;/g, '$').replace(/&amp;/g, '&');
const CONNECT = '(?:to|and|–|-)';
// Any two-number dollar range, e.g. "$100 to $350", "$120-$450", "$230 to $490+".
const RANGE_SRC = `\\$([\\d,]+)\\s*${CONNECT}\\s*\\$([\\d,]+)\\+?`;
const RANGE_RE = new RegExp(RANGE_SRC, 'g');
const EXCEPTION_RE = new RegExp(`The one exception above that range is[^.]*?${RANGE_SRC}`, 'g');

// Extracts FAQPage JSON-LD answer text and `.ai-block p` and `.service-area p` prose from a page's raw
// HTML. FAQ answers are read from JSON-LD (already plain text, and kept in sync
// with the visible accordion by faq-jsonld-parity), so no tag-stripping is
// needed there.
function extractFaqAiBlocks(content) {
  const blocks = [];
  for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; } // jsonld-valid reports parse errors
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      if (node['@type'] === 'FAQPage' && Array.isArray(node.mainEntity)) {
        for (const q of node.mainEntity) {
          const a = q && q.acceptedAnswer;
          // `name` (the question) is carried alongside `text` (the answer) so
          // check 25 can test premium/brand scoping against the QUESTION only,
          // the block's own topic, rather than the whole answer body, which
          // may mention a premium brand only as a trailing disclaimer that
          // does not re-scope an earlier, unrelated sentence.
          if (a && typeof a.text === 'string') blocks.push({ label: 'FAQ answer', text: a.text, name: typeof q.name === 'string' ? q.name : '' });
        }
      }
      for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
    };
    walk(parsed);
  }
  for (const m of content.matchAll(/<div\b[^>]*\bclass="[^"]*\bai-block\b[^"]*"[^>]*>([\s\S]*?)<\/div>/g)) {
    for (const p of m[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) {
      const text = p[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
      blocks.push({ label: 'AI answer block', text });
    }
  }
  for (const m of content.matchAll(/<section\b[^>]*\bclass="[^"]*\bservice-area\b[^"]*"[^>]*>([\s\S]*?)<\/section>/g)) {
    for (const p of m[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) {
      const text = p[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
      blocks.push({ label: 'AI answer block', text });
    }
  }
  for (const m of content.matchAll(/<div\b[^>]*\bclass="[^"]*\bcallout-blue\b[^"]*"[^>]*>([\s\S]*?)<\/div>/g)) {
    const paras = [...m[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(p => p[1]);
    const rawTexts = paras.length ? paras : [m[1]];
    for (const raw of rawTexts) {
      const text = raw.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
      blocks.push({ label: 'AI answer block (callout-blue)', text });
    }
  }
  return blocks;
}

if (run('umbrella-range')) {
  checked['umbrella-range'] = { files: 0, blocks: 0, governingRanges: 0, rangesChecked: 0 };

  const ur_fileArgIdx = process.argv.indexOf('--file');
  const ur_fileArgVal = ur_fileArgIdx !== -1 ? process.argv[ur_fileArgIdx + 1] : null;
  if (ur_fileArgIdx !== -1 && (!ur_fileArgVal || ur_fileArgVal.startsWith('--') || !fs.existsSync(ur_fileArgVal))) {
    console.error('usage: node test/content-integrity.js umbrella-range --file <path-to-html>  (the path must exist)');
    process.exit(2);
  }
  const ur_debugFile = ur_fileArgVal;
  const ur_filesToScan = ur_debugFile ? [ur_debugFile] : allHtml;
  const ur_relOrPath = (p) => (ur_debugFile ? p : rel(p));

  // num, CONNECT, RANGE_SRC, RANGE_RE, EXCEPTION_RE and extractFaqAiBlocks() are
  // hoisted above (shared with check 25, faq-cost-table-parity), see the
  // "Shared dollar-range helpers" block just before this check.
  // Verb-anchored "governing" shape: the range must sit immediately after the verb
  // (an optional "between" is the only filler allowed).
  const GOVERN_RE = new RegExp(`\\b(?:run|runs|land|lands|fall|falls|cost|costs)\\s+(?:between\\s+)?${RANGE_SRC}`, 'gi');
  const SCOPE_RE = /\b(Sub-Zero|Wolf|Viking|Thermador|Miele|premium)\b/i;
  const REPAIR_WORD = /\brepairs?\b/i;
  const SUBJECT_WINDOW = 40; // "repair(s)" must appear this close to the sentence start to count as the true subject, not a trailing aside

  for (const filePath of ur_filesToScan) {
    const content = fs.readFileSync(filePath, 'utf8');
    const blocks = extractFaqAiBlocks(content);
    if (!blocks.length) continue;
    checked['umbrella-range'].files++;

    for (const { label, text } of blocks) {
      checked['umbrella-range'].blocks++;

      // Carve the sanctioned exception clause(s) out first, both so their range
      // is never picked up as the governing range and so they are never checked
      // against one.
      const clean = text.replace(EXCEPTION_RE, ' ');

      RANGE_RE.lastIndex = 0;
      const firstRange = RANGE_RE.exec(clean);
      if (!firstRange) continue; // no dollar range in this block at all

      GOVERN_RE.lastIndex = 0;
      const candidates = [];
      let gm;
      while ((gm = GOVERN_RE.exec(clean))) {
        const dollarIndex = gm.index + gm[0].indexOf('$');
        const sentenceStart = clean.lastIndexOf('.', dollarIndex) + 1;
        const periodAfter = clean.indexOf('.', dollarIndex);
        const sentenceEnd = periodAfter === -1 ? clean.length : periodAfter;
        const subject = clean.slice(sentenceStart, dollarIndex);
        const ownSentenceRangeCount = (clean.slice(sentenceStart, sentenceEnd).match(new RegExp(RANGE_SRC, 'g')) || []).length;
        candidates.push({
          dollarIndex,
          A: num(gm[1]), B: num(gm[2]),
          hasSubjectRepair: REPAIR_WORD.test(subject.slice(0, SUBJECT_WINDOW)),
          singleRangeSentence: ownSentenceRangeCount === 1,
        });
      }

      const gov = candidates.find(c => c.dollarIndex === firstRange.index && c.hasSubjectRepair && c.singleRangeSentence);
      if (!gov) continue; // no reliable umbrella in this block; see docblock

      const { B, dollarIndex: govDollarIndex } = gov; // only the ceiling (B) is enforced; see below
      checked['umbrella-range'].governingRanges++;

      // A later governing-shaped statement whose subject ALSO names "repair(s)"
      // marks a new topic (e.g. a combined washer+dryer FAQ answer, or an
      // AI-block that walks appliance after appliance). Stop checking there.
      const boundary = candidates.find(c => c.dollarIndex > govDollarIndex && c.hasSubjectRepair);
      const limit = boundary ? boundary.dollarIndex : clean.length;

      RANGE_RE.lastIndex = 0;
      let m;
      while ((m = RANGE_RE.exec(clean))) {
        if (m.index === govDollarIndex) continue; // the governing range itself
        if (m.index >= limit) break; // past the topic boundary, not this rule's to check
        // Looks both before AND after the range: a scoping cue sometimes trails
        // the figure ("$200 to $700, higher for premium brands") rather than
        // leading it, and a naive "before only" window misses that.
        const context = clean.slice(Math.max(0, m.index - 100), Math.min(clean.length, m.index + m[0].length + 80));
        if (SCOPE_RE.test(context)) continue; // premium/brand-scoped segmentation
        checked['umbrella-range'].rangesChecked++;
        // Only the UPPER bound matters: the defect this check exists for is a
        // reader being quoted a ceiling and then handed a bigger number later in
        // the same paragraph ("$490 exceeds the $450 umbrella"). A sub-item
        // priced BELOW the governing floor is not that contradiction, it is a
        // typical/median statement legitimately admitting a cheaper outlier
        // (found live on pages/washer-repair-cost-orange-county.html, a file
        // the change DID touch: "typically costs $120-$450 ... straightforward
        // fixes ... fall in the $100-$220 range": $100 undercuts the $120 floor
        // in both the pre-fix and current text, and was never part of what this
        // branch changed. Flagging lower-bound undershoots produced that false
        // positive on a file this check must be clean on).
        const y = num(m[2]);
        if (y > B) {
          const snippet = clean.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ').trim();
          issues.push(`[UMBRELLA-RANGE] ${ur_relOrPath(filePath)} (${label}): $${m[1]} to $${m[2]} exceeds the governing $${gov.A} to $${gov.B} ceiling stated in the same block ("...${snippet}...")`);
        }
      }
    }
  }
}

if (run('srcset-width')) {
  checked['srcset-width'] = {
    files: 0, entries: 0, checkedEntries: 0, mismatches: 0,
    skippedDensity: 0, skippedSvg: 0, skippedRemote: 0, skippedImplicit1x: 0,
  };

  // Pure-Node intrinsic-width decoder. Returns a pixel width, or null if the
  // header is not one of the three formats this site ships (WebP/PNG/JPEG) or
  // is too short/malformed to read.
  function decodeIntrinsicWidth(buf) {
    // WebP: "RIFF"....'WEBP' container, then one of three sub-formats.
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const fourcc = buf.toString('ascii', 12, 16);
      if (fourcc === 'VP8 ') {
        // Lossy: chunk payload starts at offset 20 (3-byte frame tag + 3-byte
        // start code 0x9d 0x01 0x2a), then a 14-bit little-endian width at 26.
        return buf.readUInt16LE(26) & 0x3fff;
      }
      if (fourcc === 'VP8L') {
        // Lossless: 1-byte signature (0x2f) at 20, then a bit-packed 14-bit
        // width across the low bits of bytes 21-22, stored as (real width - 1).
        return 1 + (((buf[22] & 0x3f) << 8) | buf[21]);
      }
      if (fourcc === 'VP8X') {
        // Extended: 1-byte flags + 3 reserved bytes at 20-23, then a 24-bit
        // little-endian canvas width at 24-26, stored as (real width - 1).
        return 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      }
      return null;
    }
    // PNG: 8-byte signature, then the IHDR chunk (4-byte length + 4-byte type
    // + 4-byte big-endian width, starting at offset 16).
    if (buf.length >= 24 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a') {
      return buf.readUInt32BE(16);
    }
    // JPEG: walk markers to the first Start-Of-Frame segment. SOF0/1/2/9/10/11
    // (baseline, extended/progressive, arithmetic-coded) all share the same
    // width offset; 0xC4 (DHT), 0xC8 (JPG reserved) and 0xCC (DAC) fall inside
    // the 0xC0-0xCF range but are NOT SOF markers and must be excluded.
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2;
      while (offset < buf.length - 1) {
        if (buf[offset] !== 0xff) { offset++; continue; }
        let m = offset + 1;
        while (m < buf.length && buf[m] === 0xff) m++;
        if (m >= buf.length) break;
        const marker = buf[m];
        if (marker === 0x00) { offset = m + 1; continue; }
        // Standalone markers: no length field follows.
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { offset = m + 1; continue; }
        if (m + 2 >= buf.length) break;
        const segLen = buf.readUInt16BE(m + 1);
        const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSOF) {
          if (m + 7 >= buf.length) return null;
          return buf.readUInt16BE(m + 6);
        }
        if (segLen < 2) return null;   // malformed: a length field counts itself
        offset = m + 1 + segLen;
      }
      return null;
    }
    return null; // not a recognized WebP/PNG/JPEG header
  }

  // resolved absolute path -> decoded width (or null) — decode each file once
  // even though the same image is referenced from many pages.
  const widthCache = new Map();
  const DENSITY_RE = /^\d*\.?\d+x$/i;
  const WIDTH_RE = /^(\d+)w$/;

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const fileDir = path.dirname(filePath);
    let fileHasAttr = false;

    // Both quote styles. The site writes double quotes throughout today, but a
    // double-quote-only pattern would skip a single-quoted srcset in SILENCE,
    // which is the one failure mode this check exists to rule out.
    for (const m of content.matchAll(/\b(?:srcset|imagesrcset)\s*=\s*(["'])([\s\S]*?)\1/g)) {
      fileHasAttr = true;
      const lineNo = content.slice(0, m.index).split('\n').length;
      const candidates = m[2].split(',').map(s => s.trim()).filter(Boolean);

      for (const cand of candidates) {
        checked['srcset-width'].entries++;
        const parts = cand.split(/\s+/);
        const url = parts[0];
        const descriptor = parts[1];

        if (parts.length > 2) {
          issues.push(`[SRCSET-WIDTH] ${rel(filePath)}:${lineNo} — "${cand}" has ${parts.length} whitespace-separated tokens; a candidate is "<url>" or "<url> <descriptor>". Check for a missing comma between candidates.`);
          continue;
        }

        if (/^(?:https?:)?\/\//.test(url) || url.startsWith('data:')) {
          checked['srcset-width'].skippedRemote++;
          continue;
        }
        // A bare URL with no descriptor at all is valid srcset syntax — an
        // implicit "1x" (HTML spec: a candidate with no descriptor is treated
        // as 1x). It carries no pixel-width claim to check, same as an
        // explicit x-descriptor, so it is skipped and counted, not treated as
        // malformed.
        if (parts.length === 1) {
          checked['srcset-width'].skippedImplicit1x++;
          continue;
        }
        if (descriptor && DENSITY_RE.test(descriptor)) {
          checked['srcset-width'].skippedDensity++;
          continue;
        }
        if (/\.svg$/i.test(url)) {
          checked['srcset-width'].skippedSvg++;
          continue;
        }
        const widthMatch = descriptor && descriptor.match(WIDTH_RE);
        if (!widthMatch) {
          issues.push(`[SRCSET-WIDTH] ${rel(filePath)}:${lineNo} — "${cand}" is not a recognized srcset candidate (expected "<url> <N>w" or "<url> <N>x"); failing loudly instead of silently skipping.`);
          continue;
        }
        const declared = parseInt(widthMatch[1], 10);

        // Site-absolute ("/images/…") resolves from the repo root; everything
        // else resolves relative to the HTML file's OWN directory, matching how
        // the browser resolves it.
        const resolved = url.startsWith('/') ? path.join(root, url.slice(1)) : path.resolve(fileDir, url);

        if (!fs.existsSync(resolved)) {
          issues.push(`[SRCSET-WIDTH] ${rel(filePath)}:${lineNo} — ${url} does not exist on disk (resolved to ${rel(resolved)}).`);
          continue;
        }

        let decoded = widthCache.get(resolved);
        if (decoded === undefined) {
          decoded = decodeIntrinsicWidth(fs.readFileSync(resolved));
          widthCache.set(resolved, decoded);
        }
        if (decoded === null) {
          issues.push(`[SRCSET-WIDTH] ${rel(filePath)}:${lineNo} — ${url} could not be decoded (unrecognized or malformed WebP/PNG/JPEG header at ${rel(resolved)}).`);
          continue;
        }

        checked['srcset-width'].checkedEntries++;
        if (decoded !== declared) {
          checked['srcset-width'].mismatches++;
          issues.push(`[SRCSET-WIDTH] ${rel(filePath)}:${lineNo} — ${url} declares ${declared}w but the file is actually ${decoded}px wide.`);
        }
      }
    }
    if (fileHasAttr) checked['srcset-width'].files++;
  }
}

if (run('area-served-parity')) {
  checked['area-served-parity'] = { pages: 0, cities: 0 };

  const CITY_NAME_RE = /<div class="city-name">([^<]+)<\/div>/g;

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');

    const cardNames = [...content.matchAll(CITY_NAME_RE)].map(m => m[1].trim());
    if (!cardNames.length) continue;

    const areaServed = [];
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; }
      const walk = (node) => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!node || typeof node !== 'object') return;
        const t = node['@type'];
        const isLocalBusiness = t === 'LocalBusiness' || (Array.isArray(t) && t.includes('LocalBusiness'));
        if (isLocalBusiness && node.areaServed) {
          const entries = Array.isArray(node.areaServed) ? node.areaServed : [node.areaServed];
          for (const e of entries) {
            if (typeof e === 'string') areaServed.push(e);
            else if (e && typeof e === 'object' && typeof e.name === 'string') areaServed.push(e.name);
          }
        }
        for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
      };
      walk(parsed);
    }

    checked['area-served-parity'].pages++;
    checked['area-served-parity'].cities += cardNames.length;

    // A qualifying page that renders city cards but declares no
    // LocalBusiness areaServed at all: report ONE clear failure instead of
    // one near-identical [AREA-SERVED] line per card (45 lines of noise for
    // service-areas.html). This is the failure path the widened
    // qualification above newly exposes — it must not pass silently either.
    if (areaServed.length === 0) {
      issues.push(`[AREA-SERVED] ${rel(filePath)} — renders ${cardNames.length} city card(s) but declares no LocalBusiness areaServed array.`);
      continue;
    }

    const norm = s => s.trim().toLowerCase();
    const areaServedNorm = areaServed.map(norm);

    for (const name of new Set(cardNames)) {
      const expected = norm(`${name}, CA`);
      if (!areaServedNorm.includes(expected)) {
        issues.push(`[AREA-SERVED] ${rel(filePath)} — renders a "${name}" city card but "${name}, CA" is missing from the LocalBusiness areaServed JSON-LD.`);
      }
    }

    const cardNamesNorm = new Set(cardNames.map(norm));
    for (const entry of new Set(areaServed)) {
      const trimmed = entry.trim();
      if (/county,\s*ca$/i.test(trimmed)) continue;   // region-level, card-less by design
      const cityPart = (trimmed.match(/^(.*),\s*CA$/i) || [null, trimmed])[1];
      if (!cardNamesNorm.has(norm(cityPart))) {
        issues.push(`[AREA-SERVED] ${rel(filePath)} — areaServed lists "${entry}" but no matching city card is rendered on the page.`);
      }
    }
  }
}

if (run('hero-preload')) {
  checked['hero-preload'] = { files: 0, v2: 0 };
  // `<section class="v2-hero">` as a class TOKEN (not v2-hero-grid / v2-hero-photo).
  const V2_HERO_SECTION_RE = /<section\b[^>]*\bclass="(?:[^"]*\s)?v2-hero(?:\s[^"]*)?"/;

  // Boundary-matched: the literal ".hub-hero-bg" substring is only ever
  // preceded by the class selector's own leading ".", and the lookahead
  // rejects a longer class name that merely starts with these characters
  // (".hub-hero-bg-overlay" must NOT count as ".hub-hero-bg").
  const HUB_HERO_SELECTOR_RE = /\.hub-hero-bg(?![\w-])/g;
  const URL_RE = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g;
  const PRELOAD_LINK_RE = /<link\b[^>]*>/g;

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');

    // Every distinct image URL across every .hub-hero-bg rule on this page.
    const imageUrls = new Set();
    for (const hit of content.matchAll(HUB_HERO_SELECTOR_RE)) {
      const openBrace = content.indexOf('{', hit.index);
      const closeBraceBeforeOpen = content.indexOf('}', hit.index);
      if (openBrace === -1) continue;
      // A `}` reached before any `{` means this occurrence of the text sat
      // inside some OTHER rule's declaration value, not in selector
      // position — skip it rather than mis-scanning the wrong rule's body.
      if (closeBraceBeforeOpen !== -1 && closeBraceBeforeOpen < openBrace) continue;
      const bodyClose = content.indexOf('}', openBrace + 1);
      if (bodyClose === -1) continue;
      const body = content.slice(openBrace + 1, bodyClose);
      for (const m of body.matchAll(URL_RE)) imageUrls.add(m[1]);
    }
    const isV2 = V2_HERO_SECTION_RE.test(content);
    if (!imageUrls.size && !isV2) continue;

    checked['hero-preload'].files++;
    const fileDir = path.dirname(filePath);

    // Only <head> counts — a preload hint elsewhere on the page (there isn't
    // one today) shouldn't satisfy this check.
    const headMatch = content.match(/<head\b[^>]*>([\s\S]*?)<\/head>/);
    const headContent = headMatch ? headMatch[1] : content;

    if (isV2) {
      checked['hero-preload'].v2++;
      const attr = (tag, name) => { const a = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return a ? a[1] : null; };
      const parseSet = (srcset) => srcset.split(',').map(s => s.trim()).filter(Boolean).map(s => {
        const [u, d] = s.split(/\s+/);
        return { abs: path.resolve(fileDir, u), w: parseInt(d, 10) || 0, u };
      });
      const fig = content.match(/<figure\b[^>]*\bclass="[^"]*\bv2-hero-photo\b[^"]*"[^>]*>([\s\S]*?)<\/figure>/);
      const pic = fig && fig[1].match(/<picture\b[^>]*>([\s\S]*?)<\/picture>/);
      const srcTag = pic && (pic[1].match(/<source\b[^>]*>/g) || []).find(t => attr(t, 'type') === 'image/webp' && attr(t, 'srcset'));
      const imgTag = pic && pic[1].match(/<img\b[^>]*>/);
      const plainHero = /<section\b[^>]*\bclass="(?:[^"]*\s)?v2-hero--plain(?:\s[^"]*)?"/.test(content);
      const hasPhoto = /\bclass="(?:[^"]*\s)?v2-hero-photo(?:\s[^"]*)?"/.test(content);
      // The plain hero's own content (it has no nested <section>, so the first </section> closes it): a bare
      // <img> or <picture> dropped straight into it carries no .v2-hero-photo class but is still a hero image.
      // Inline <svg> icons are not images here and stay allowed.
      const plainSec = plainHero ? content.match(/<section\b[^>]*\bclass="(?:[^"]*\s)?v2-hero--plain(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/section>/) : null;
      const plainHasImage = !!(plainSec && /<(?:img|picture)\b/i.test(plainSec[1]));
      if (plainHero && (hasPhoto || plainHasImage)) {
        issues.push(`[HERO-PRELOAD] ${rel(filePath)}: .v2-hero--plain is text-only but the page contains a ${hasPhoto ? '.v2-hero-photo' : 'hero <img>/<picture>'}; drop the modifier so the hero photo is preload-checked, or remove the image.`);
      } else if (plainHero) {
        checked['hero-preload'].v2plain = (checked['hero-preload'].v2plain || 0) + 1;
      } else if (!srcTag) {
        issues.push(`[HERO-PRELOAD] ${rel(filePath)}: .v2-hero has no <picture> with a webp <source srcset> inside .v2-hero-photo, so the hero preload cannot be verified.`);
      } else {
        if (imgTag && /\sloading="lazy"/.test(imgTag[0])) {
          issues.push(`[HERO-PRELOAD] ${rel(filePath)}: the .v2-hero <img> has loading="lazy"; the LCP hero must load eagerly.`);
        }
        const cands = parseSet(attr(srcTag, 'srcset'));
        const candSet = new Set(cands.map(c => c.abs));
        const largest = cands.reduce((a, b) => (b.w > a.w ? b : a), cands[0]);
        const sizes = attr(srcTag, 'sizes');
        let ok = false;
        for (const linkTag of headContent.matchAll(PRELOAD_LINK_RE)) {
          const tag = linkTag[0];
          if (!/\brel="preload"/.test(tag) || !/\bas="image"/.test(tag)) continue;
          const preSet = attr(tag, 'imagesrcset');
          const preHref = attr(tag, 'href');
          const urls = preSet ? parseSet(preSet).map(c => c.abs) : (preHref ? [path.resolve(fileDir, preHref)] : []);
          if (!urls.length || !urls.every(u => candSet.has(u))) continue;
          if (preHref && !candSet.has(path.resolve(fileDir, preHref))) continue;
          if (!urls.includes(largest.abs)) continue;
          if (preSet && attr(tag, 'imagesizes') !== sizes) continue;
          ok = true;
          break;
        }
        if (!ok) {
          issues.push(`[HERO-PRELOAD] ${rel(filePath)}: the .v2-hero <picture> webp <source> (${cands.map(c => c.u).join(', ')}; sizes="${sizes}") has no matching <link rel="preload" as="image"> in <head>: every imagesrcset/href URL must be one of the source's candidates, the largest (${largest.u}) must be present, and imagesizes must equal the source's sizes.`);
        }
      }
    }

    const preloadTargets = [];
    for (const linkTag of headContent.matchAll(PRELOAD_LINK_RE)) {
      const tag = linkTag[0];
      if (!/\brel="preload"/.test(tag) || !/\bas="image"/.test(tag)) continue;
      const hrefMatch = tag.match(/\bhref="([^"]+)"/);
      if (!hrefMatch) continue;
      preloadTargets.push(path.resolve(fileDir, hrefMatch[1]));
    }

    for (const imgUrl of imageUrls) {
      const heroResolved = path.resolve(fileDir, imgUrl);
      if (!preloadTargets.includes(heroResolved)) {
        issues.push(`[HERO-PRELOAD] ${rel(filePath)} — .hub-hero-bg loads ${imgUrl} but <head> has no <link rel="preload" as="image"> resolving to that same file.`);
      }
    }
  }
}

// ── Check 24: img-dimensions ──────────────────────────────────────────────────
// See the docblock above for the full rationale, threshold, and ratchet
// semantics. Reuses the srcset-width check's WebP/PNG/JPEG header decoder
// (same three formats, same "no dependency" discipline), extended here to
// also read each format's height field alongside width — a separate function
// scoped to this check, not a shared refactor of srcset-width's decoder, so
// that check is left untouched.
if (run('img-dimensions')) {
  checked['img-dimensions'] = {
    files: 0, entries: 0, checkedEntries: 0, flagged: 0, withinTolerance: 0,
  };

  const TOLERANCE = 0.15;
  const BASELINE_PATH = path.join(root, 'test', 'img-dimension-baseline.json');
  const WRITE_BASELINE = process.argv.includes('--write-img-baseline');

  // Pure-Node intrinsic width+height decoder — same header layouts as
  // decodeIntrinsicWidth() in the srcset-width check above, plus each
  // format's height field.
  function decodeIntrinsicSize(buf) {
    // WebP: "RIFF"....'WEBP' container, then one of three sub-formats.
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const fourcc = buf.toString('ascii', 12, 16);
      if (fourcc === 'VP8 ') {
        // Lossy: 14-bit LE width at 26, 14-bit LE height at 28.
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
      if (fourcc === 'VP8L') {
        // Lossless: signature byte at 20, then a packed little-endian 32-bit
        // value across bytes 21-24: bits 0-13 = width-1, bits 14-27 = height-1.
        const value = buf[21] | (buf[22] << 8) | (buf[23] << 16) | (buf[24] << 24);
        return { width: (value & 0x3fff) + 1, height: ((value >>> 14) & 0x3fff) + 1 };
      }
      if (fourcc === 'VP8X') {
        // Extended: 24-bit LE canvas width at 24-26, 24-bit LE canvas height
        // at 27-29, both stored as (real - 1).
        return {
          width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
          height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
        };
      }
      return null;
    }
    // PNG: 8-byte signature, then the IHDR chunk (4-byte length + 4-byte
    // type + 4-byte BE width at 16, 4-byte BE height at 20).
    if (buf.length >= 24 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // JPEG: walk markers to the first Start-Of-Frame segment, same marker
    // walk as decodeIntrinsicWidth() above (see its comments for the run-of-
    // 0xFF and non-SOF-0xCx exclusions). SOF layout: length(2) precision(1)
    // height(2) width(2) — height at m+4, width at m+6.
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2;
      while (offset < buf.length - 1) {
        if (buf[offset] !== 0xff) { offset++; continue; }
        let m = offset + 1;
        while (m < buf.length && buf[m] === 0xff) m++;
        if (m >= buf.length) break;
        const marker = buf[m];
        if (marker === 0x00) { offset = m + 1; continue; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { offset = m + 1; continue; }
        if (m + 2 >= buf.length) break;
        const segLen = buf.readUInt16BE(m + 1);
        const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSOF) {
          if (m + 7 >= buf.length) return null;
          return { height: buf.readUInt16BE(m + 4), width: buf.readUInt16BE(m + 6) };
        }
        if (segLen < 2) return null;
        offset = m + 1 + segLen;
      }
      return null;
    }
    // SVG: no pixel header; the viewBox is the intrinsic box, and the aspect
    // ratio is all this check compares.
    if (buf.length > 0 && buf.length < 200000) {
      const svgTag = buf.toString('utf8').match(/<svg\b[^>]*>/i);
      const vb = svgTag && svgTag[0].match(/\bviewBox\s*=\s*["']\s*(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)\s*["']/i);
      if (vb && +vb[3] > 0 && +vb[4] > 0) return { width: +vb[3], height: +vb[4] };
    }
    return null; // not a recognized WebP/PNG/JPEG/SVG header
  }

  const sizeCache = new Map(); // resolved absolute path -> {width,height} | null
  const IMG_RE = /<img\b[^>]*>/gi;
  const flaggedKeys = new Set();
  const flaggedDetails = [];

  for (const filePath of allHtml) {
    const content = fs.readFileSync(filePath, 'utf8');
    const fileDir = path.dirname(filePath);
    const p = rel(filePath);
    let fileHasImg = false;

    for (const m of content.matchAll(IMG_RE)) {
      const tag = m[0];
      const srcM = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/);
      const wM   = tag.match(/\bwidth\s*=\s*["']?(\d+)["']?/);
      const hM   = tag.match(/\bheight\s*=\s*["']?(\d+)["']?/);
      if (!srcM || !wM || !hM) continue; // both attributes required, see docblock

      const src = srcM[1];
      if (/^(?:https?:)?\/\//.test(src) || src.startsWith('data:')) continue; // nothing to decode locally

      fileHasImg = true;
      checked['img-dimensions'].entries++;
      const lineNo = content.slice(0, m.index).split('\n').length;

      // Site-absolute ("/images/…") resolves from the repo root; everything
      // else resolves relative to the HTML file's OWN directory, matching
      // srcset-width and every other file-resolving check in this file.
      // A browser drops ?query and #fragment and percent-decodes the path before fetching, so do
      // the same before touching the disk (no such src exists today; this keeps a future
      // `photo.jpg?v=2` or `my%20photo.jpg` from being reported as missing).
      let filePart = src.split(/[?#]/)[0];
      try { filePart = decodeURIComponent(filePart); } catch (e) { /* malformed escape: keep as written */ }
      const resolved = filePart.startsWith('/') ? path.join(root, filePart.slice(1)) : path.resolve(fileDir, filePart);

      if (!fs.existsSync(resolved)) {
        issues.push(`[IMG-DIMENSIONS] ${p}:${lineNo} — ${src} does not exist on disk (resolved to ${rel(resolved)}).`);
        continue;
      }

      let size = sizeCache.get(resolved);
      if (size === undefined) {
        size = decodeIntrinsicSize(fs.readFileSync(resolved));
        sizeCache.set(resolved, size);
      }
      if (!size || !size.width || !size.height) {
        issues.push(`[IMG-DIMENSIONS] ${p}:${lineNo}: ${src} could not be decoded (unrecognized or malformed WebP/PNG/JPEG/SVG header at ${rel(resolved)}).`);
        continue;
      }

      checked['img-dimensions'].checkedEntries++;
      const declaredW = parseInt(wM[1], 10);
      const declaredH = parseInt(hM[1], 10);
      if (!declaredW || !declaredH) continue; // width="0" etc. — not a real declared box

      if (declaredW === size.width && declaredH === size.height) continue; // exact match, nothing to report

      const diff = Math.abs((declaredW / declaredH) - (size.width / size.height));
      const key = `${p}|${src}`;

      if (diff > TOLERANCE) {
        checked['img-dimensions'].flagged++;
        flaggedKeys.add(key);
        flaggedDetails.push({ key, p, lineNo, src, declaredW, declaredH, realW: size.width, realH: size.height, diff });
      } else {
        checked['img-dimensions'].withinTolerance++;
      }
    }
    if (fileHasImg) checked['img-dimensions'].files++;
  }
  // Unique "page|src" keys among the flagged occurrences — the same unit the
  // baseline is keyed and sized in. Kept distinct from `flagged` (a COUNT of
  // <img> occurrences, since one page can repeat the same src on several
  // tags) so the summary line never mixes the two units.
  checked['img-dimensions'].flaggedKeys = flaggedKeys.size;

  if (WRITE_BASELINE) {
    flaggedDetails.sort((a, b) => a.key.localeCompare(b.key));
    const baseline = {
      _README: 'Known exceptions to this check. The list may only shrink.',
      recorded: new Date().toISOString().slice(0, 10),
      tolerance: TOLERANCE,
      entries: Object.fromEntries(flaggedDetails.map(d => [d.key, {
        declared: `${d.declaredW}x${d.declaredH}`,
        real: `${d.realW}x${d.realH}`,
        ratioDiff: Number(d.diff.toFixed(3)),
      }])),
    };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n');
    const writtenCount = Object.keys(baseline.entries).length;
    console.log(`[IMG-DIMENSIONS] wrote ${writtenCount} unique page|src entries to test/img-dimension-baseline.json (${flaggedDetails.length} flagged <img> occurrences, some pages repeat the same src)`);
  } else {
    const baselineRaw = fs.existsSync(BASELINE_PATH)
      ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
      : { entries: {} };
    const baselineEntries = baselineRaw.entries || {};
    const baselineKeySet = new Set(Object.keys(baselineEntries));
    checked['img-dimensions'].baselineCount = baselineKeySet.size; // baseline is keyed, so this is already a key count

    for (const d of flaggedDetails) {
      if (!baselineKeySet.has(d.key)) {
        issues.push(`[IMG-DIMENSIONS] ${d.p}:${d.lineNo} — ${d.src} declares ${d.declaredW}x${d.declaredH} but the file is actually ${d.realW}x${d.realH} (aspect ratio off by ${d.diff.toFixed(2)}, >${TOLERANCE}); not in test/img-dimension-baseline.json. Fix the width/height attributes, or run --write-img-baseline if this is pre-existing debt.`);
      }
    }
    // Retire stale baseline entries so the file cannot silently outlive the debt.
    for (const key of baselineKeySet) {
      if (flaggedKeys.has(key)) continue;
      const [pageRel] = key.split('|');
      const pageExists = fs.existsSync(path.join(root, pageRel));
      issues.push(`[IMG-DIMENSIONS] ${key} — listed in test/img-dimension-baseline.json but ${pageExists ? 'is no longer flagged (ratio now within tolerance, or the img was fixed/removed)' : 'the page no longer exists'}. Remove it from the baseline.`);
    }
  }
}

if (run('faq-cost-table-parity')) {
  checked['faq-cost-table-parity'] = { files: 0, blocks: 0, instancesChecked: 0 };

  const fileArgIdx = process.argv.indexOf('--file');
  const fileArgVal = fileArgIdx !== -1 ? process.argv[fileArgIdx + 1] : null;
  if (fileArgIdx !== -1 && (!fileArgVal || fileArgVal.startsWith('--') || !fs.existsSync(fileArgVal))) {
    console.error('usage: node test/content-integrity.js faq-cost-table-parity --file <path-to-html>  (the path must exist)');
    process.exit(2);
  }
  const debugFile = fileArgVal;
  const filesToScan = debugFile ? [debugFile] : allHtml;
  const relOrPath = (p) => (debugFile ? p : rel(p));

  const BASELINE_PATH = path.join(root, 'test', 'faq-cost-table-baseline.json');
  const WRITE_BASELINE = process.argv.includes('--write-faq-cost-baseline');

  // Words that never identify a specific part/job, so they are stripped before
  // matching a FAQ phrase against a table row's label. Deliberately does NOT
  // include ordinary part nouns (motor, board, valve, gasket, ...): those ARE
  // the identifying vocabulary this check relies on.
  const GENERIC_STOP = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'not', 'no', 'with', 'per',
    'is', 'are', 'be', 'it', 'its', 'that', 'this', 'these', 'those', 'most', 'some',
    'typical', 'typically', 'usual', 'usually', 'often', 'more', 'less', 'than', 'about',
    'around', 'over', 'under', 'up', 'down', 'out', 'if', 'you', 'your', 'at', 'as', 'all',
    'any', 'one', 'run', 'runs', 'cost', 'costs', 'costing', 'fall', 'falls', 'land', 'lands',
    'can', 'will', 'may', 'might', 'depending', 'depend', 'depends', 'vary', 'varies',
    'range', 'ranges', 'total', 'totals', 'flat', 'fee', 'fees', 'estimate', 'estimates',
    'quote', 'quotes', 'before', 'after', 'also', 'other', 'same', 'still', 'while', 'which',
    'what', 'how', 'much', 'does', 'do', 'job', 'jobs', 'work', 'works', 'higher', 'lower',
    'brand', 'brands', 'model', 'models', 'part', 'parts', 'orange', 'county',
    'housing', 'assembly', 'assemblies',
  ]);
  const JOB_WORDS = new Set([
    'repair', 'repairs', 'repaired', 'repairing', 'replacement', 'replacements', 'replacing',
    'replace', 'replaced', 'install', 'installed', 'installation', 'installing', 'installs',
    'service', 'services', 'servicing', 'fix', 'fixes', 'fixing', 'fixed',
  ]);
  const NEW_UNIT_RE = /\bnew\s+(?:[a-z-]+\s+){0,2}(?:unit|appliance|dishwasher|refrigerator|fridge|freezer|washer|dryer|oven|range|stove|cooktop|microwave|water\s+heater|garbage\s+disposal|disposal|wine\s+cooler|ice\s+maker)\b/i;
  const REPLACEMENT_UNIT_RE = /\breplacement\s+unit\b|\breplacement\s+cost\b|\bbuying\s+(?:a\s+)?new\b|\bbrand[- ]new\b/i;
  // Deliberate scope exclusion, same precedent as check 20's premium/brand-scoped
  // segmentation: a range whose FAQ answer names a premium brand (or "premium"/
  // "built-in" generally) is deliberate brand-tier segmentation, not a
  // contradiction with the standard-brand table. Tested against the FAQ
  // QUESTION text (the block's own topic), not the answer body: a brand named
  // only in a trailing disclaimer sentence must not re-scope an earlier,
  // unrelated priced range, and a genuinely brand-scoped block names the brand
  // in its question ("How much does Sub-Zero or built-in refrigerator repair cost?").
  const SCOPE_RE = /\b(Sub-Zero|Wolf|Viking|Thermador|Miele|premium|built-in)\b/i;
  const OWN_BRAND_RE = /\b(sub-zero|wolf|viking|thermador|miele)\b/gi;
  function pageOwnBrands(filePath, content) {
    const base = path.basename(filePath, '.html');
    const fromFilename = new Set((base.match(OWN_BRAND_RE) || []).map(b => b.toLowerCase()));
    if (fromFilename.size) return fromFilename;
    const titleMatch = content.match(/<title>([\s\S]*?)<\/title>/);
    const titleText = titleMatch ? titleMatch[1] : '';
    const fromTitle = new Set((titleText.match(OWN_BRAND_RE) || []).map(b => b.toLowerCase()));
    return fromTitle.size === 1 ? fromTitle : new Set();
  }
  const CATEGORY_BASED_RE = /\b[a-z-]+-based\b/gi;
  // Deliberate scope exclusion: a range with this cue right in its own window is
  // explicitly stated to fall OUTSIDE the adjacent range, not to equal it, the
  // umbrella-vs-itemized shape check 20 already owns
  // (articles/article-freezer-cost-rancho-santa-margarita.html: "Most repairs
  // fall between $150 and $450, with sealed-system work sitting above that
  // range").
  const EXCLUSION_CUE_RE = /\b(?:above|outside|beyond|higher than|more than)\s+(?:that|this|the)\s+range\b/i;
  const LABOR_INCLUSIVE_RE = /\ball[- ]in\b|\bparts?\s*(?:,\s*|and\s+|\+\s*)labor\b|\blabor\s*(?:and\s+|\+\s*)parts?\b/i;
  const PARTS_ONLY_RE = /\bparts?\b/i;

  function singularize(w) {
    if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length > 4 && /(?:ches|shes|xes|sses|zes)$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) return w.slice(0, -1);
    return w;
  }
  function normalizeWords(text) {
    return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).map(singularize);
  }
  function significantWords(text) {
    return normalizeWords(text).filter(w => w.length > 1 && !GENERIC_STOP.has(w) && !JOB_WORDS.has(w) && !/^\d+$/.test(w));
  }
  // Splits a table-row label into alternative part-name phrases ("Door gasket /
  // tub seal" -> ["door gasket", "tub seal"]) and keeps only phrases with
  // enough distinguishing vocabulary to match safely: at least two significant
  // words, or one that is long enough (>=4 chars) to not be a stray generic
  // noun. A phrase that reduces to nothing (a purely symptom-shaped label like
  // "Won't start") is dropped rather than matched loosely. Parenthetical
  // qualifiers ("Heating element (electric)", "Oven igniter (gas oven)") are
  // stripped BEFORE splitting: they are annotations, not part of the identifying
  // phrase, and requiring their words too caused false "no match" misses that
  // in turn narrowed the matched-rows envelope and produced false positives
  // (dryer-repair-cost-orange-county.html: "heating element" in the FAQ never
  // said "electric", so the row silently dropped out of the envelope).
  function labelSubphrases(label) {
    const stripped = label.replace(/\([^)]*\)/g, ' ');
    const alts = stripped.split(/\s*\/\s*|\bor\b/i).map(s => s.trim()).filter(Boolean);
    const phrases = [];
    for (const alt of alts) {
      const words = significantWords(alt);
      if (words.length >= 2 || (words.length === 1 && words[0].length >= 4)) phrases.push(words);
    }
    return phrases;
  }

  // Picks which column of a `.cost-table` is the label (part/job name) and
  // which is the price, from the header row. Most tables are the simple
  // 2-3 column "Repair | Typical Range | ..." shape, where the defaults
  // (label=0, price=1) are already right, this only matters for the handful
  // of wider or differently-ordered tables found live:
  //   - "Repair type | Parts cost | Labor | Total range" (the four *-cost
  //     articles): price must be the TOTAL column, not the parts-only one.
  //   - "Appliance | Typical Range | Most Common Repairs | Replacement Cost
  //     (new)" (the umbrella cost hub): two columns match /cost|range/i: the
  //     repair price and the brand-new-unit price. The new-unit one is
  //     excluded explicitly, comparing a FAQ repair figure against a
  //     replacement-unit price is the same false-positive class NEW_UNIT_RE
  //     guards against on the FAQ side.
  //   - Tables with NO column naming a cost/range at all (error-code decode
  //     tables sharing the `.cost-table` CSS class; a maintenance-vs-repair
  //     comparison table whose "Preventive task"/"Median major repair"
  //     columns never say cost/range) are skipped entirely, safer to see no
  //     rows than to guess which column is a price
  //     (articles/article-maintenance-skip-cost-statistics.html: guessing
  //     column 1 there paired an appliance NAME with its PREVENTIVE-task
  //     cost, not its repair cost, and produced three false positives).
  function pickColumns(theadHtml) {
    if (!theadHtml) return { labelIdx: 0, priceIdx: 1 }; // no header row at all, classic 2-3 col shape
    const ths = [...theadHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(x => x[1].replace(/<[^>]+>/g, '').trim());
    if (!ths.length) return { labelIdx: 0, priceIdx: 1 };
    let candidates = ths.map((h, i) => ({ i, h })).filter(({ h }) => /cost|range/i.test(h));
    if (!candidates.length) return null; // no discernible price column, skip the whole table
    const nonNew = candidates.filter(({ h }) => !/\bnew\b|replacement/i.test(h));
    if (nonNew.length) candidates = nonNew;
    const totalOnes = candidates.filter(({ h }) => /total/i.test(h));
    if (totalOnes.length) candidates = totalOnes;
    const priceIdx = candidates[0].i;
    const labelMatch = ths.findIndex((h, i) => i !== priceIdx && /\b(repair|fault|component|problem)\b/i.test(h));
    return { labelIdx: labelMatch === -1 ? 0 : labelMatch, priceIdx };
  }

  function extractCostTableRows(content) {
    const rows = [];
    for (const tableHtml of findCostTables(content)) {
      const theadMatch = tableHtml.match(/<thead[^>]*>([\s\S]*?)<\/thead>/);
      const cols = pickColumns(theadMatch ? theadMatch[1] : null);
      if (!cols) continue; // no discernible price column, skip this table
      const { labelIdx, priceIdx } = cols;
      const bodyMatch = tableHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
      const body = bodyMatch ? bodyMatch[1] : tableHtml;
      for (const tr of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
        const tds = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(d => d[1]);
        if (tds.length <= Math.max(labelIdx, priceIdx)) continue;
        const label = decodeEntities(tds[labelIdx].replace(/<[^>]+>/g, '')).trim();
        if (!label) continue;
        if (/\bdiagnostic\b|\bservice\s*call\b/i.test(label)) continue;
        RANGE_RE.lastIndex = 0;
        const ranges = [];
        let rm;
        const priceCell = decodeEntities(tds[priceIdx]);
        while ((rm = RANGE_RE.exec(priceCell))) ranges.push({ A: num(rm[1]), B: num(rm[2]) });
        if (!ranges.length) continue;
        const subphrases = labelSubphrases(label);
        if (!subphrases.length) continue;
        rows.push({ label, ranges, subphrases });
      }
    }
    return rows;
  }

  // A row subphrase matches if ALL its words are present in the window, OR if
  // some TAIL of it is (leading qualifier words dropped one at a time): "Oven
  // door hinge spring" still matches a FAQ mention of just "hinge springs",
  // the compound noun's head, without requiring "oven"/"door" too
  // (pages/viking-appliance-repair-orange-county.html). Order does not matter
  // within a candidate (a window's filtered word order does not reliably
  // reflect the source text's word order, and "door boot seal" must still
  // match the row "Door seal" even though "door" and "seal" are not adjacent
  // there). Tail-only, not arbitrary word-dropping: dropping from the front
  // models "qualifier prefix elided in shorthand", the shape actually observed
  // on this corpus; dropping from anywhere would make an unrelated shared word
  // (e.g. two rows both ending in "board") enough to match either one.
  //
  // A DROPPED tail must still be >=2 words, never fall all the way to one
  // bare word UNLESS that was the row's whole (undropped) phrase to begin
  // with. A single generic word is exactly the false-hit direction this check
  // must avoid: an earlier version allowed a length>=4 single-word tail and
  // matched "New disposal unit installed" against an unrelated "on a budget
  // unit" via the bare word "unit" alone
  // (pages/garbage-disposal-repair-orange-county.html), and separately failed
  // to notice that "Oven igniter" tail-dropped to bare "igniter" was ALSO too
  // permissive: it matched an "igniter and spark ignition" FAQ mention on its
  // own, producing an envelope too narrow to include the (unmatched) "Spark
  // module / ignition switch" row it was meant to combine with
  // (pages/oven-repair-cost-orange-county.html), the fix is not "no tail
  // matching," it is "no SINGLE-WORD tail matching."
  function matchedRowsFor(windowWords, rows) {
    return rows.filter(row => row.subphrases.some(ws => {
      for (let start = 0; start < ws.length; start++) {
        const tail = ws.slice(start);
        if (tail.length === 1 && (start > 0 || tail[0].length < 4)) continue;
        if (tail.every(w => windowWords.includes(w))) return true;
      }
      return false;
    }));
  }

  function findWindow(text, idx, len) {
    const before = text.slice(0, idx);
    const openParen = before.match(/\(\s*$/);
    if (openParen) {
      const parenStart = before.length - openParen[0].length;
      const priorText = before.slice(0, parenStart);
      const boundary = Math.max(priorText.lastIndexOf(','), priorText.lastIndexOf('.'), priorText.lastIndexOf(';'), priorText.lastIndexOf(':'));
      return priorText.slice(boundary + 1);
    }
    const after = text.slice(idx + len);
    const forMatch = after.match(/^[^a-zA-Z]{0,12}for\s+/i);
    if (forMatch) {
      const afterFor = after.slice(forMatch[0].length);
      const stopMatch = afterFor.match(/[,.;]/);
      return afterFor.slice(0, stopMatch ? stopMatch.index : afterFor.length);
    }
    const sentStart = Math.max(text.lastIndexOf('.', idx), text.lastIndexOf(';', idx)) + 1;
    const relEndOffset = after.search(/[.;]/);
    const sentEnd = relEndOffset === -1 ? text.length : idx + len + relEndOffset;
    const sentence = text.slice(sentStart, sentEnd);
    const relIdx = idx - sentStart;
    const andSplitIdx = sentence.indexOf(', and ');
    if (andSplitIdx !== -1) {
      return relIdx < andSplitIdx ? sentence.slice(0, andSplitIdx) : sentence.slice(andSplitIdx + ', and '.length);
    }
    return sentence;
  }

  const flaggedDetails = [];
  const flaggedKeys = new Set();

  for (const filePath of filesToScan) {
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');
    const rows = extractCostTableRows(content);
    if (!rows.length) continue; // no .cost-table, nothing to cross-check
    const faqBlocks = extractFaqAiBlocks(content).filter(b => b.label === 'FAQ answer');
    if (!faqBlocks.length) continue; // no FAQPage JSON-LD, nothing to cross-check

    checked['faq-cost-table-parity'].files++;
    const ownBrands = pageOwnBrands(filePath, content);

    for (const { text, name } of faqBlocks) {
      checked['faq-cost-table-parity'].blocks++;
      // Premium/brand-scoped segmentation, same precedent as check 20: skip
      // the block when its QUESTION names a premium brand OTHER than the
      // page's own (pageOwnBrands above), that is the block's actual topic
      // ("How much does Sub-Zero or built-in refrigerator repair cost?" on the
      // GENERIC refrigerator-cost hub, "How much does Miele or Bosch washer
      // repair cost?" on the generic washer-cost hub). Deliberately narrower
      // than testing the whole answer body: a generic hub's answer may also
      // mention "Premium brands (Miele) generally cost more" as a trailing
      // aside, and that aside must NOT re-scope an earlier, unrelated
      // mid-range sentence in the same answer. Do NOT skip when the named
      // brand IS one of the page's own (or a generic "premium"/"built-in"
      // mention on a brand hub, which is that hub describing itself): a brand
      // hub's own .cost-table is exactly the standard this check must hold
      // that hub's own FAQ copy to. A "premium"/"built-in" question is only
      // ever treated as own-scope on a page that already has at least one
      // real own brand (ownBrands.size > 0); on a generic page with no own
      // brand, such a question stays out of scope, same as before.
      const scopeMatch = name.match(SCOPE_RE);
      if (scopeMatch) {
        const namedBrand = scopeMatch[1].toLowerCase();
        const isOwnBrand = ownBrands.size > 0 && (ownBrands.has(namedBrand) || namedBrand === 'premium' || namedBrand === 'built-in');
        if (!isOwnBrand) continue;
      }

      const clean = text.replace(EXCEPTION_RE, ' ');

      RANGE_RE.lastIndex = 0;
      let m;
      while ((m = RANGE_RE.exec(clean))) {
        const window = findWindow(clean, m.index, m[0].length);
        if (NEW_UNIT_RE.test(window) || REPLACEMENT_UNIT_RE.test(window)) continue;
        if (EXCLUSION_CUE_RE.test(window)) continue; // "...sitting above that range", check 20's territory, not a table contradiction
        // Period-bounded sentence, wider than findWindow()'s semicolon-clipped
        // window on purpose, see PARTS_ONLY_RE above.
        const sentStartFull = clean.lastIndexOf('.', m.index) + 1;
        const relEndFull = clean.slice(m.index + m[0].length).search(/\./);
        const sentEndFull = relEndFull === -1 ? clean.length : m.index + m[0].length + relEndFull;
        const sentenceFull = clean.slice(sentStartFull, sentEndFull);
        if (PARTS_ONLY_RE.test(sentenceFull) && !LABOR_INCLUSIVE_RE.test(sentenceFull)) continue;

        const windowWords = significantWords(window.replace(CATEGORY_BASED_RE, ' '));
        const matched = matchedRowsFor(windowWords, rows);
        if (!matched.length) continue; // no table row named in this window, category bucket, generic prose, etc.

        checked['faq-cost-table-parity'].instancesChecked++;
        const allRanges = matched.flatMap(r => r.ranges);
        const envMin = Math.min(...allRanges.map(r => r.A));
        const envMax = Math.max(...allRanges.map(r => r.B));
        const x = num(m[1]), y = num(m[2]);

        if (x < envMin || y > envMax) {
          const phrase = window.replace(/\s+/g, ' ').trim();
          const key = `${relOrPath(filePath)}|${phrase}`;
          flaggedKeys.add(key);
          flaggedDetails.push({
            key, filePath, phrase,
            faqRange: `$${m[1]}-${m[2]}`,
            tableRows: matched.map(r => `${r.label} ($${r.ranges.map(rr => `${rr.A}-${rr.B}`).join(', $')})`).join('; '),
          });
        }
      }
    }
  }

  if (WRITE_BASELINE) {
    flaggedDetails.sort((a, b) => a.key.localeCompare(b.key));
    const baseline = {
      _README: 'Known exceptions to this check. The list may only shrink.',
      recorded: new Date().toISOString().slice(0, 10),
      entries: Object.fromEntries(flaggedDetails.map(d => [d.key, {
        faqRange: d.faqRange,
        tableRows: d.tableRows,
      }])),
    };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`[FAQ-COST-TABLE-PARITY] wrote ${flaggedDetails.length} page|phrase entries to test/faq-cost-table-baseline.json`);
  } else if (debugFile) {
    // Debug mode: report directly, do not consult or require the baseline -
    // the fixture lives outside the repo and was never meant to be baselined.
    for (const d of flaggedDetails) {
      issues.push(`[FAQ-COST-TABLE-PARITY] ${relOrPath(d.filePath)}, FAQ says ${d.faqRange} for "...${d.phrase}..." but the .cost-table row(s) say ${d.tableRows}`);
    }
  } else {
    const baselineRaw = fs.existsSync(BASELINE_PATH)
      ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
      : { entries: {} };
    const baselineEntries = baselineRaw.entries || {};
    const baselineKeySet = new Set(Object.keys(baselineEntries));
    checked['faq-cost-table-parity'].baselineCount = baselineKeySet.size;

    for (const d of flaggedDetails) {
      if (!baselineKeySet.has(d.key)) {
        issues.push(`[FAQ-COST-TABLE-PARITY] ${rel(d.filePath)}, FAQ says ${d.faqRange} for "...${d.phrase}..." but the .cost-table row(s) say ${d.tableRows}; not in test/faq-cost-table-baseline.json. Fix the contradiction, or run --write-faq-cost-baseline if this is pre-existing debt.`);
      }
    }
    for (const key of baselineKeySet) {
      if (flaggedKeys.has(key)) continue;
      const [pageRel] = key.split('|');
      const pageExists = fs.existsSync(path.join(root, pageRel));
      issues.push(`[FAQ-COST-TABLE-PARITY] ${key}, listed in test/faq-cost-table-baseline.json but ${pageExists ? 'is no longer flagged (fixed, or the phrase no longer appears)' : 'the page no longer exists'}. Remove it from the baseline.`);
    }
  }
}

if (run('mojibake')) {
  checked['mojibake'] = { files: 0 };

  const fileArgIdx = process.argv.indexOf('--file');
  const fileArgVal = fileArgIdx !== -1 ? process.argv[fileArgIdx + 1] : null;
  if (fileArgIdx !== -1 && (!fileArgVal || fileArgVal.startsWith('--') || !fs.existsSync(fileArgVal))) {
    console.error('usage: node test/content-integrity.js mojibake --file <path>  (the path must exist)');
    process.exit(2);
  }
  const debugFile = fileArgVal;
  const dataDir = path.join(root, 'data');
  const dataJson = fs.existsSync(dataDir)
    ? fs.readdirSync(dataDir).filter(f => f.endsWith('.json')).map(f => path.join(dataDir, f))
    : [];
  const filesToScan = debugFile ? [debugFile] : [...allHtml, ...dataJson];
  const relOrPath = (p) => (debugFile ? p : rel(p));

  const SIGNATURES = [
    { name: 'embedded-bom',  re: /\u00EF\u00BB\u00BF/,               label: 'embedded BOM misread as text (U+00EF U+00BB U+00BF)' },
    { name: 'a-tilde-cont',  re: /\u00C3[\u0080-\u00BF]/,            label: 'U+00C3 followed by a UTF-8 continuation byte (double-encoded accented letter)' },
    { name: 'a-circ-narrow', re: /\u00C2[\u00A0\u00A9\u00B0]/,      label: 'U+00C2 before nbsp/copyright/degree (double-encoded symbol)' },
    { name: 'curly-corrupt', re: /\u00E2\u20AC/,                     label: 'U+00E2 U+20AC sequence (double-encoded curly quote/dash/ellipsis)' },
    { name: 'emoji-lead',    re: /\u00F0\u0178/,                     label: 'U+00F0 U+0178 emoji lead-byte (double-encoded emoji)' },
  ];

  for (const filePath of filesToScan) {
    const buf = fs.readFileSync(filePath);
    checked['mojibake'].files++;

    if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
      issues.push(`[MOJIBAKE] ${relOrPath(filePath)} — file starts with a UTF-8 BOM (EF BB BF)`);
    }

    const content = buf.toString('utf8');
    for (const sig of SIGNATURES) {
      const m = content.match(sig.re);
      if (m) {
        issues.push(`[MOJIBAKE] ${relOrPath(filePath)} — ${sig.label}: "${m[0]}"`);
      }
    }
  }
}

if (run('testimonial-hub-cap')) {
  checked['testimonial-hub-cap'] = { hubFiles: 0, reviews: 0 };

  const fileArgIdx = process.argv.indexOf('--file');
  const fileArgVal = fileArgIdx !== -1 ? process.argv[fileArgIdx + 1] : null;
  if (fileArgIdx !== -1 && (!fileArgVal || fileArgVal.startsWith('--') || !fs.existsSync(fileArgVal))) {
    console.error('usage: node test/content-integrity.js testimonial-hub-cap --file <path-to-html>  (the path must exist)');
    process.exit(2);
  }
  // Resolved to absolute so a relative --file value (e.g. "pages/foo.html") can
  // never collide with the already-absolute hubFiles entries below and get
  // scanned twice, once under each spelling.
  const debugFile = fileArgVal ? path.resolve(fileArgVal) : null;

  const BASELINE_PATH = path.join(root, 'test', 'testimonial-hub-cap-baseline.json');
  const WRITE_BASELINE = process.argv.includes('--write-testimonial-baseline');
  if (WRITE_BASELINE && debugFile) {
    console.error('usage: --write-testimonial-baseline cannot be combined with --file: the baseline must be regenerated from the real tree only, never from a fixture.');
    process.exit(2);
  }

  const HUB_NAME_PATTERNS = [
    /^appliance-repair-.*-ca\.html$/,
    /^luxury-appliance-repair-.*-ca\.html$/,
    /-orange-county\.html$/,
    // Brand x city pages (`<brand>-appliance-repair-<city>-ca.html`, e.g.
    // viking-appliance-repair-pico-rivera-ca.html). They end in `-ca.html` but do not
    // start with `appliance-repair-` or `luxury-`, so none of the patterns above reach
    // them. The negative lookahead keeps this from re-matching those two families.
    /^(?!appliance-repair-|luxury-)[a-z0-9-]+-appliance-repair-[a-z0-9-]+-ca\.html$/,
  ];
  const hubFiles = pages.filter(f => HUB_NAME_PATTERNS.some(re => re.test(path.basename(f))));
  // debugFile is already resolved to an absolute path above, so this dedupe
  // catches the case where --file names a real hub page (e.g. a relative
  // spelling of one already in hubFiles) rather than an external fixture;
  // without it that hub would be scanned twice and its real 1-2 uses would
  // read as a false cap breach or a false verbatim mismatch.
  const scanFiles = debugFile && !hubFiles.includes(debugFile) ? [...hubFiles, debugFile] : hubFiles;
  const relOrPath = (p) => (debugFile && p === debugFile ? p : rel(p));

  const GRANDFATHERED = new Set(['molla islam', 'joellyn meadows', 'lilya raupova', 'katie anne salen']);

  const testimonialsJson = JSON.parse(fs.readFileSync(path.join(root, 'data', 'testimonials.json'), 'utf8'));
  const poolByName = new Map(); 
  for (const r of testimonialsJson.reviews) {
    if (typeof r.name === 'string') poolByName.set(r.name.trim().toLowerCase(), r);
  }

  const stripPunct = (s) => decodeEntities(s)
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  function walkHubReviews(node, out) {
    if (Array.isArray(node)) { node.forEach(n => walkHubReviews(n, out)); return; }
    if (!node || typeof node !== 'object') return;
    if (node['@type'] === 'Review' && node.author && typeof node.author.name === 'string') {
      out.push({ name: node.author.name, body: typeof node.reviewBody === 'string' ? node.reviewBody : '' });
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') walkHubReviews(v, out);
  }

  const hubsByName = new Map(); // normalized name -> Set of hub relPaths
  const verbatimFindings = []; // { key, filePath, name, body, poolBody }

  for (const filePath of scanFiles) {
    checked['testimonial-hub-cap'].hubFiles++;
    const content = fs.readFileSync(filePath, 'utf8');
    const relPath = relOrPath(filePath);
    const reviewsOnPage = [];
    for (const m of content.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed; try { parsed = JSON.parse(m[1]); } catch { continue; } // jsonld-valid reports parse errors
      walkHubReviews(parsed, reviewsOnPage);
    }
    for (const rv of reviewsOnPage) {
      checked['testimonial-hub-cap'].reviews++;
      const nameKey = rv.name.trim().toLowerCase();

      if (!hubsByName.has(nameKey)) hubsByName.set(nameKey, new Set());
      hubsByName.get(nameKey).add(relPath);

      const poolRec = poolByName.get(nameKey);
      if (!poolRec || typeof poolRec.body !== 'string') {
        verbatimFindings.push({ key: `${relPath}|${nameKey}`, filePath, relPath, name: rv.name, body: rv.body, poolBody: null });
        continue;
      }
      const cardWords = stripPunct(rv.body);
      const poolWords = stripPunct(poolRec.body);
      const isWordPrefix = cardWords.length > 0
        && (poolWords === cardWords || poolWords.startsWith(cardWords + ' '));
      const ok = cardWords === poolWords
        || poolRec.bodyHasTypos === true
        || isWordPrefix;
      if (!ok) {
        verbatimFindings.push({ key: `${relPath}|${nameKey}`, filePath, relPath, name: rv.name, body: rv.body, poolBody: poolRec.body });
      }
    }
  }

  const capFindings = [];
  for (const [nameKey, hubSet] of hubsByName) {
    const cap = GRANDFATHERED.has(nameKey) ? 3 : 2;
    if (hubSet.size > cap) {
      capFindings.push({ key: nameKey, count: hubSet.size, cap, hubs: [...hubSet].sort() });
    }
  }

  if (WRITE_BASELINE) {
    const baseline = {
      _README: 'Known exceptions to this check. The list may only shrink.',
      recorded: new Date().toISOString().slice(0, 10),
      capEntries: Object.fromEntries(capFindings.map(f => [f.key, { count: f.count, cap: f.cap, hubs: f.hubs }])),
      verbatimEntries: Object.fromEntries(verbatimFindings.map(f => [f.key, { name: f.name, body: f.body, poolBody: f.poolBody }])),
    };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`[TESTIMONIAL-HUB-CAP] wrote ${capFindings.length} capEntries + ${verbatimFindings.length} verbatimEntries to test/testimonial-hub-cap-baseline.json`);
  } else if (debugFile) {
    // Debug mode: report directly, do not consult or require the baseline. The
    // fixture lives outside the repo (or is a real page copied in) and was never
    // meant to be baselined.
    for (const f of capFindings) {
      issues.push(`[TESTIMONIAL-HUB-CAP] "${f.name || f.key}" appears on ${f.count} hubs (cap ${f.cap}): ${f.hubs.join(', ')}`);
    }
    for (const f of verbatimFindings) {
      issues.push(`[TESTIMONIAL-HUB-CAP] ${f.relPath}: "${f.name}"'s reviewBody does not match data/testimonials.json verbatim (nor bodyHasTypos, nor a punctuation-normalized prefix)`);
    }
  } else {
    const baselineRaw = fs.existsSync(BASELINE_PATH)
      ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
      : { capEntries: {}, verbatimEntries: {} };
    const capBaselineKeys = new Set(Object.keys(baselineRaw.capEntries || {}));
    const verbatimBaselineKeys = new Set(Object.keys(baselineRaw.verbatimEntries || {}));
    checked['testimonial-hub-cap'].capBaselineCount = capBaselineKeys.size;
    checked['testimonial-hub-cap'].verbatimBaselineCount = verbatimBaselineKeys.size;

    const capFoundKeys = new Set(capFindings.map(f => f.key));
    for (const f of capFindings) {
      if (!capBaselineKeys.has(f.key)) {
        issues.push(`[TESTIMONIAL-HUB-CAP] "${f.name || f.key}" appears on ${f.count} hubs (cap ${f.cap}): ${f.hubs.join(', ')}; not in test/testimonial-hub-cap-baseline.json capEntries. Move it off a hub, or run --write-testimonial-baseline if this is pre-existing debt.`);
      }
    }
    for (const key of capBaselineKeys) {
      if (capFoundKeys.has(key)) continue;
      issues.push(`[TESTIMONIAL-HUB-CAP] "${key}" listed in test/testimonial-hub-cap-baseline.json capEntries but is no longer over cap. Remove it from the baseline.`);
    }

    const verbatimFoundKeys = new Set(verbatimFindings.map(f => f.key));
    for (const f of verbatimFindings) {
      if (!verbatimBaselineKeys.has(f.key)) {
        issues.push(`[TESTIMONIAL-HUB-CAP] ${f.relPath}: "${f.name}"'s reviewBody does not match data/testimonials.json verbatim; not in test/testimonial-hub-cap-baseline.json verbatimEntries. Fix the body text, or run --write-testimonial-baseline if this is pre-existing debt.`);
      }
    }
    for (const key of verbatimBaselineKeys) {
      if (verbatimFoundKeys.has(key)) continue;
      const [pageRel] = key.split('|');
      const pageExists = fs.existsSync(path.join(root, pageRel));
      issues.push(`[TESTIMONIAL-HUB-CAP] "${key}" listed in test/testimonial-hub-cap-baseline.json verbatimEntries but ${pageExists ? 'is no longer flagged (fixed, or the review was removed)' : 'the page no longer exists'}. Remove it from the baseline.`);
    }
  }
}

// ── Check 28: hub-redesign ───────────────────────────────────────────────────
// See the docblock above. Every tracked page with a `hub-hero` must carry the
// `expect-strip`, or be listed (with a reason) in test/hub-redesign-baseline.json.
// The baseline only shrinks: it fails when a listed page has the strip, or does
// not exist.
if (run('hub-redesign')) {
  checked['hub-redesign'] = { hubs: 0, baselined: 0, v2: 0 };
  const V2_HERO_RE = /\bclass="(?:[^"]*\s)?v2-hero(?:\s[^"]*)?"/;

  let tracked;
  try {
    tracked = require('child_process')
      .execFileSync('git', ['ls-files', '*.html'], { cwd: root, encoding: 'utf8' })
      .split('\n').map(l => l.trim()).filter(Boolean);
  } catch (e) {
    tracked = allHtml.map(rel);
  }

  const BASELINE_PATH = path.join(root, 'test', 'hub-redesign-baseline.json');
  let baseline = {};
  try {
    baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  } catch (e) {
    issues.push(`[HUB-REDESIGN] cannot read test/hub-redesign-baseline.json: ${e.message}`);
  }
  checked['hub-redesign'].baselined = Object.keys(baseline).length;

  const trackedSet = new Set(tracked);
  for (const relPath of tracked) {
    const abs = path.join(root, relPath);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    const hasLegacy = content.includes('class="hub-hero"');
    const hasV2 = V2_HERO_RE.test(content);
    if (!hasLegacy && !hasV2) continue;
    checked['hub-redesign'].hubs++;
    const listed = Object.prototype.hasOwnProperty.call(baseline, relPath);
    if (hasV2) {
      checked['hub-redesign'].v2++;
      if (hasLegacy) {
        issues.push(`[HUB-REDESIGN] ${relPath} has BOTH class="hub-hero" and a v2-hero section (half-migrated). A v2 page carries the v2 hero only; remove the legacy hub-hero markup.`);
      }
      if (listed) {
        issues.push(`[HUB-REDESIGN] ${relPath} uses the v2 hub template (v2-hero) but is still listed in test/hub-redesign-baseline.json. Remove it from the baseline.`);
      }
      continue;
    }
    const hasStrip = content.includes('class="expect-strip"');
    if (!hasStrip && !listed) {
      issues.push(`[HUB-REDESIGN] ${relPath} has class="hub-hero" but no class="expect-strip" (legacy hub layout). Copy the new hub design from a redesigned hub, or, for a deliberate hold, add it to test/hub-redesign-baseline.json with a reason.`);
    }
    if (hasStrip && listed) {
      issues.push(`[HUB-REDESIGN] ${relPath} already has class="expect-strip" but is still listed in test/hub-redesign-baseline.json. Remove it from the baseline.`);
    }
  }
  for (const relPath of Object.keys(baseline)) {
    if (!trackedSet.has(relPath) && !fs.existsSync(path.join(root, relPath))) {
      issues.push(`[HUB-REDESIGN] ${relPath} is listed in test/hub-redesign-baseline.json but the file does not exist. Remove it from the baseline.`);
    }
  }
}

// ── Check 29: brand-tile-links ───────────────────────────────────────────────
// See the docblock above.
if (run('brand-tile-links')) {
  checked['brand-tile-links'] = { pages: 0, tiles: 0, linked: 0 };
  const rrSrc = fs.readFileSync(path.join(root, 'pages', 'recent-repairs.html'), 'utf8').replace(/\r\n/g, '\n');
  const stemOf = u => u.split('/').pop().replace(/\.(?:jpg|png|webp)$/, '').replace(/-(?:480w|800w|1024w)$/, '');
  const idByStem = {};
  for (const c of rrSrc.matchAll(/<div class="repair-card"([^>]*)>([\s\S]*?)(?=<div class="repair-card"|<\/section>|<\/main>)/g)) {
    const id = (c[1].match(/id="([^"]+)"/) || [])[1];
    if (!id) continue;
    for (const m of c[2].matchAll(/src="([^"]+\.(?:jpg|png|webp))"/g)) {
      const st = stemOf(m[1]);
      if (!idByStem[st]) idByStem[st] = id;
    }
  }
  for (const f of pages) {
    const src = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    if (!/class="v2-cross"/.test(src)) continue;
    checked['brand-tile-links'].pages++;
    for (const t of src.match(/<article class="v2-job[\s\S]*?<\/article>/g) || []) {
      const im = t.match(/<img[^>]*src="([^"]+)"/);
      if (!im) continue;
      checked['brand-tile-links'].tiles++;
      const id = idByStem[stemOf(im[1])];
      if (!id) continue;
      const a = t.match(/<a class="v2-link" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      const want = 'recent-repairs.html#' + id;
      if (!a || a[1] !== want || !/^See this repair\b/.test(a[2].replace(/<[^>]*>/g, '').trim())) {
        issues.push(`[BRAND-TILE-LINKS] ${rel(f)}: the tile for ${stemOf(im[1])} has an entry on pages/recent-repairs.html (#${id}) but links to ${a ? a[1] : 'nothing'}; it must link to ${want} with the label "See this repair".`);
      } else checked['brand-tile-links'].linked++;
    }
  }
}

// ── Check 30: picture-source-parity ─────────────────────────────────────────
// See the docblock above.
if (run('picture-source-parity')) {
  checked['picture-source-parity'] = { files: 0, pictures: 0 };
  const stemOf = u => u.split('/').pop().split('?')[0]
    .replace(/\.(?:jpe?g|png|webp|avif)$/i, '')
    .replace(/-(?:\d+w|card-\d+w)$/, '');
  for (const f of allHtml) {
    const src = fs.readFileSync(f, 'utf8');
    let any = false;
    for (const p of src.matchAll(/<picture[^>]*>([\s\S]*?)<\/picture>/g)) {
      const img = p[1].match(/<img[^>]*\ssrc="([^"]+)"/);
      if (!img) continue;
      any = true;
      checked['picture-source-parity'].pictures++;
      const want = stemOf(img[1]);
      const others = new Set();
      for (const s of p[1].matchAll(/<source[^>]*\ssrcset="([^"]+)"/g)) {
        for (const cand of s[1].split(',')) {
          const url = cand.trim().split(/\s+/)[0];
          if (url && stemOf(url) !== want) others.add(stemOf(url));
        }
      }
      if (others.size) {
        issues.push(`[PICTURE-SOURCE-PARITY] ${rel(f)}: a <picture> whose <img> is ${want} serves ${[...others].join(', ')} in its <source>; browsers show the <source>, so both must be the same image.`);
      }
    }
    if (any) checked['picture-source-parity'].files++;
  }
}

// ── Check 31: jobs-lead ─────────────────────────────────────────────────────
// See the docblock above. Rules (a) length and (b) wording are ratcheted via
// test/jobs-lead-baseline.json; (c) link count and (d) link resolution are not.
if (run('jobs-lead')) {
  checked['jobs-lead'] = { pages: 0, leads: 0, links: 0, baselined: 0 };
  const MAX_WORDS = 60;
  const MAX_LINKS = 3;
  const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december';
  const BANNED_RE = new RegExp('\\b(latest|newest|this week|this month|this year|this (?:' + MONTHS + '))\\b', 'i');

  let tracked;
  try {
    tracked = require('child_process')
      .execFileSync('git', ['ls-files', 'pages/*.html'], { cwd: root, encoding: 'utf8' })
      .split('\n').map(l => l.trim()).filter(Boolean);
  } catch (e) {
    tracked = allHtml.map(rel).filter(p => p.startsWith('pages/'));
  }
  tracked = tracked.filter(p => /^pages\/[^/]+\.html$/.test(p));

  const rrSrc = fs.readFileSync(path.join(root, 'pages', 'recent-repairs.html'), 'utf8');
  const rrIds = new Set([...rrSrc.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));

  const BASELINE_PATH = path.join(root, 'test', 'jobs-lead-baseline.json');
  let baseline = {};
  try {
    baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  } catch (e) {
    issues.push(`[JOBS-LEAD] cannot read test/jobs-lead-baseline.json: ${e.message}`);
  }
  checked['jobs-lead'].baselined = Object.keys(baseline).length;

  for (const relPath of tracked) {
    const abs = path.join(root, relPath);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    const h2 = content.indexOf('<h2 id="jobs-title"');
    if (h2 === -1) continue;
    checked['jobs-lead'].pages++;
    const headEnd = content.indexOf('</div>', h2);
    const head = content.slice(h2, headEnd === -1 ? content.length : headEnd);
    const lead = head.match(/<p\b[^>]*>([\s\S]*?)<\/p>/);
    const listed = Object.prototype.hasOwnProperty.call(baseline, relPath);
    let softFail = false;
    if (lead) {
      checked['jobs-lead'].leads++;
      const text = lead[1].replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
      const words = text ? text.split(' ').length : 0;
      if (words > MAX_WORDS) {
        softFail = true;
        if (!listed) issues.push(`[JOBS-LEAD] ${relPath}: rule a (length), lead is ${words} words, limit ${MAX_WORDS}. Shorten it to name at most a few highlighted jobs, or, for a deliberate hold, list the page in test/jobs-lead-baseline.json with a reason.`);
      }
      const banned = text.match(BANNED_RE);
      if (banned) {
        softFail = true;
        if (!listed) issues.push(`[JOBS-LEAD] ${relPath}: rule b (wording), lead contains "${banned[1]}"; a lead must never claim to be current. Reword it, or list the page in test/jobs-lead-baseline.json with a reason.`);
      }

      const leadLinks = [...lead[1].matchAll(/<a\b[^>]*\shref="recent-repairs\.html#([^"]*)"/g)].map(m => m[1]);
      checked['jobs-lead'].links += leadLinks.length;
      if (leadLinks.length > MAX_LINKS) {
        issues.push(`[JOBS-LEAD] ${relPath}: rule c (link count), lead links ${leadLinks.length} jobs, limit ${MAX_LINKS}.`);
      }
      if (leadLinks.length) {
        // The page's own tiles: a.v2-link hrefs inside article.v2-job elements.
        const tileIds = new Set();
        for (const art of content.matchAll(/<article class="v2-job[^"]*"[^>]*>([\s\S]*?)<\/article>/g)) {
          for (const m of art[1].matchAll(/<a\b[^>]*class="v2-link"[^>]*\shref="recent-repairs\.html#([^"]*)"|<a\b[^>]*\shref="recent-repairs\.html#([^"]*)"[^>]*class="v2-link"/g)) {
            tileIds.add(m[1] || m[2]);
          }
        }
        for (const id of leadLinks) {
          if (!rrIds.has(id)) {
            issues.push(`[JOBS-LEAD] ${relPath}: rule d (resolves), lead links recent-repairs.html#${id} but no id="${id}" exists on pages/recent-repairs.html.`);
          }
          if (!tileIds.has(id)) {
            issues.push(`[JOBS-LEAD] ${relPath}: rule d (is a tile), lead links recent-repairs.html#${id} but no v2-link tile on this page points to it; a highlighted job must be one of the page's own tiles.`);
          }
        }
      }
    }
    if (listed && !softFail) {
      issues.push(`[JOBS-LEAD] ${relPath} passes rules a and b but is still listed in test/jobs-lead-baseline.json. Remove it from the baseline.`);
    }
  }
  const trackedSet = new Set(tracked);
  for (const relPath of Object.keys(baseline)) {
    if (!trackedSet.has(relPath) && !fs.existsSync(path.join(root, relPath))) {
      issues.push(`[JOBS-LEAD] ${relPath} is listed in test/jobs-lead-baseline.json but the file does not exist. Remove it from the baseline.`);
    }
  }
}

// ── Check 32: v2-reviews-grid ───────────────────────────────────────────────
// See the docblock above.
if (run('v2-reviews-grid')) {
  checked['v2-reviews-grid'] = { files: 0, containers: 0 };
  const vg_idx = process.argv.indexOf('--file');
  const vg_val = vg_idx !== -1 ? process.argv[vg_idx + 1] : null;
  if (vg_idx !== -1 && (!vg_val || vg_val.startsWith('--') || !fs.existsSync(vg_val))) {
    console.error('usage: node test/content-integrity.js v2-reviews-grid --file <path-to-html>  (the path must exist)');
    process.exit(2);
  }
  for (const f of (vg_val ? [vg_val] : allHtml)) {
    const src = fs.readFileSync(f, 'utf8');
    let any = false;
    for (const m of src.matchAll(/<div class="(v2-reviews(?:\s[^"]*)?)">/g)) {
      const start = m.index + m[0].length;
      const divRe = /<(\/?)div\b[^>]*>/g;
      divRe.lastIndex = start;
      let depth = 1, end = src.length, d;
      while ((d = divRe.exec(src))) {
        depth += d[1] ? -1 : 1;
        if (!depth) { end = d.index; break; }
      }
      const cards = (src.slice(start, end).match(/<figure class="v2-review"/g) || []).length;
      const has3 = /(?:^|\s)v2-reviews--3(?:\s|$)/.test(m[1]);
      any = true;
      checked['v2-reviews-grid'].containers++;
      const where = vg_val ? f : rel(f);
      if (cards % 3 === 0 && !has3) {
        issues.push(`[V2-REVIEWS-GRID] ${where}: a .v2-reviews container holds ${cards} cards but lacks the v2-reviews--3 modifier, so it renders as 2 columns and leaves an orphan card. Add class "v2-reviews--3" (a multiple of 3 needs the 3-column grid).`);
      } else if (cards % 3 !== 0 && has3) {
        issues.push(`[V2-REVIEWS-GRID] ${where}: a .v2-reviews container holds ${cards} cards (not a multiple of 3) but carries v2-reviews--3, which leaves an orphan on a 3-column row. Remove "v2-reviews--3", or change the card count to a multiple of 3.`);
      }
    }
    if (any) checked['v2-reviews-grid'].files++;
  }
}

// ── Report ────────────────────────────────────────────────────────────────────
// Informational title-length report — printed regardless of enforced-check
// outcome, and never affects the exit code.
if (checked['title-length'] && checked['title-length'].offenders.length) {
  const { limit, offenders } = checked['title-length'];
  console.log(`\nℹ️  title-length (informational, not enforced): ${offenders.length} <title> tag(s) exceed ${limit} chars (SERP truncation):`);
  offenders.slice(0, 80).forEach(o => console.log(`     ${o.len}  ${o.file}`));
  if (offenders.length > 80) console.log(`     ... and ${offenders.length - 80} more`);
  console.log('');
}

if (issues.length) {
  const groups = {};
  for (const i of issues) {
    const tag = i.match(/^\[([A-Z-]+)\]/);
    const key = tag ? tag[1] : 'OTHER';
    (groups[key] = groups[key] || []).push(i);
  }
  for (const [key, lines] of Object.entries(groups)) {
    console.error(`\n${key} failures (${lines.length}):`);
    lines.slice(0, 30).forEach(l => console.error('  ' + l));
    if (lines.length > 30) console.error(`  ... and ${lines.length - 30} more`);
  }
  console.error('');
  process.exit(1);
}

const parts = [];
if (checked['review-count'])         parts.push(`review-count matches JSON (${checked['review-count'].expected}) across ${checked['review-count'].files} pages`);
if (checked['testimonial-pill-count']) parts.push(`testimonials All pill (${checked['testimonial-pill-count'].pill}) matches ${checked['testimonial-pill-count'].cards} rendered cards`);
if (checked['testimonial-review-schema']) parts.push(`all ${checked['testimonial-review-schema'].quotedCards} quoted testimonial cards have a Review JSON-LD node`);
if (checked['business-tenure'])      parts.push(`no stale "8+ years" tenure claims in ${checked['business-tenure'].files} files`);
if (checked['meta-desc-len'])        parts.push(`meta descriptions ≤ ${checked['meta-desc-len'].limit} chars on ${checked['meta-desc-len'].files} articles + pages`);
if (checked['og-desc-sync'])         parts.push(`og:description + twitter:description = name="description" on ${checked['og-desc-sync'].files} articles + pages`);
if (checked['schema-headline-sync']) parts.push(`schema headline = H1 on ${checked['schema-headline-sync'].files} articles`);
if (checked['modified-time-sync'])   parts.push(`modified_time meta = dateModified JSON-LD on ${checked['modified-time-sync'].files} articles`);
if (checked['analytics-present'])    parts.push(`analytics.js present on all ${checked['analytics-present'].files} nav pages`);
if (checked['ga-tag'])               parts.push(`Google tag first in <head> on all ${checked['ga-tag'].files} nav pages`);
if (checked['jsonld-valid'])         parts.push(`${checked['jsonld-valid'].blocks} JSON-LD blocks valid across ${checked['jsonld-valid'].files} files`);
if (checked['footer-self-contained']) parts.push(`footer self-contained (no var()) across ${checked['footer-self-contained'].files} pages`);
if (checked['iso8601-timestamps'])   parts.push(`Google timestamps ISO 8601 w/ offset: ${checked['iso8601-timestamps'].stamps} stamps across ${checked['iso8601-timestamps'].files} files`);
if (checked['article-mobile-chrome']) parts.push(`article mobile chrome (.nav-cta hidden + sticky bar) on all ${checked['article-mobile-chrome'].files} articles`);
if (checked['sticky-bar-a11y']) parts.push(`sticky bar named region + aria-hidden emoji on all ${checked['sticky-bar-a11y'].files} pages with one`);
if (checked['testimonial-label-format']) parts.push(`${checked['testimonial-label-format'].labels} reviewer labels (${checked['testimonial-label-format'].v2Labels} on v2 cards) on ${checked['testimonial-label-format'].files} pages: no em dash, trailing city+state joined with &nbsp;`);
if (checked['hamburger-cascade'])    parts.push(`hamburger nav cascade order (unconditional rule before @media override) held on ${checked['hamburger-cascade'].files} files with an inline .nav-hamburger rule`);
if (checked['nav-phone-mobile'])     parts.push(`header .nav-phone class + hide-below-480px rule held on ${checked['nav-phone-mobile'].files} pages with a header tel: link`);
if (checked['non-person-reviewers']) parts.push(`no do-not-display reviewers on ${checked['non-person-reviewers'].files} pages`);
if (checked['contrast-aa'])          parts.push(`WCAG AA contrast on ${checked['contrast-aa'].pairs} same-rule colour pairs across ${checked['contrast-aa'].files} files, var() resolved (${checked['contrast-aa'].skippedVar} rgba()/keyword rules unresolvable; cross-rule + inline-style pairs NOT covered, see)`);
if (checked['faq-schema-presence']) parts.push(`FAQPage schema present on all ${checked['faq-schema-presence'].pages} pages with a real FAQ accordion`);
if (checked['faq-without-script']) parts.push(`FAQ answers show without site.js on all ${checked['faq-without-script'].files} pages with a collapsing FAQ (${checked['faq-without-script'].inline} carry the rule inline)`);
if (checked['faq-jsonld-parity']) {
  const c = checked['faq-jsonld-parity'];
  parts.push(`FAQ/JSON-LD parity ratchet held on ${c.pairs} Q&A pairs across ${c.files} pages (debt measured ${c.measuredFields} fields in ${c.measuredFiles} files, baseline declares ${c.baselineFields}/${c.baselineFiles}, see)`);
}
if (checked['gallery-parity'])       parts.push(`ImageGallery schema matches rendered photos exactly on ${checked['gallery-parity'].pages} page(s) (${checked['gallery-parity'].images} listed images)`);
if (checked['brand-tier'])           parts.push(`brand tiers + fee values match the content rules across ${checked['brand-tier'].pages} pages (${checked['brand-tier'].lists} premium lists, ${checked['brand-tier'].fees} fee statements, ${checked['brand-tier'].costTableFlatFees} cost-table rows flagged for stating a flat fee instead of a range, across ${checked['brand-tier'].costTables} cost tables incl. v2-table)`);
if (checked['tel-target'])           parts.push(`all ${checked['tel-target'].links} tel: links dial ${checked['tel-target'].canonical} (${checked['tel-target'].distinct} distinct target${checked['tel-target'].distinct === 1 ? '' : 's'})`);
if (checked['umbrella-range'])       parts.push(`umbrella price ranges hold on ${checked['umbrella-range'].rangesChecked} itemized range(s) against ${checked['umbrella-range'].governingRanges} governing range(s) across ${checked['umbrella-range'].blocks} FAQ/AI-answer blocks in ${checked['umbrella-range'].files} files`);
if (checked['srcset-width'])         parts.push(`srcset width descriptors match decoded pixel width on ${checked['srcset-width'].checkedEntries} entries across ${checked['srcset-width'].files} files (${checked['srcset-width'].skippedDensity} x-density + ${checked['srcset-width'].skippedImplicit1x} implicit-1x + ${checked['srcset-width'].skippedSvg} svg + ${checked['srcset-width'].skippedRemote} remote/data skipped)`);
if (checked['area-served-parity'])   parts.push(`areaServed JSON-LD matches ${checked['area-served-parity'].cities} rendered city cards across ${checked['area-served-parity'].pages} city-card grid page(s) (County, CA region entries exempt)`);
if (checked['hero-preload'])         parts.push(`hero preload <link> present + resolves to the hero image on all ${checked['hero-preload'].files} pages with a hero (${checked['hero-preload'].v2} v2 <picture> heroes matched on srcset + sizes, eager-loaded)`);
if (checked['img-dimensions']) {
  const c = checked['img-dimensions'];
  // Two distinct units, both stated explicitly so neither reads as the other:
  // `flagged` counts <img> OCCURRENCES (a page can repeat the same src on
  // several tags), while `flaggedKeys`/`baselineCount` count unique
  // "page|src" KEYS, the unit the baseline is sized in. In --write-img-baseline
  // mode there is no separate baselineCount (nothing was read back), so fall
  // back to flaggedKeys — the key count just written — never to `flagged`.
  const keyCount = c.baselineCount !== undefined ? c.baselineCount : c.flaggedKeys;
  parts.push(`img width/height ratchet held on ${c.checkedEntries} decoded <img> entries across ${c.files} files (${c.flagged} flagged occurrences = ${c.flaggedKeys} unique page|src keys; baseline covers ${keyCount} keys; ${c.withinTolerance} in-tolerance mismatches, informational)`);
}
if (checked['faq-cost-table-parity']) {
  const c = checked['faq-cost-table-parity'];
  parts.push(`FAQ/cost-table parity ratchet held on ${c.instancesChecked} matched FAQ figure(s) across ${c.blocks} FAQ answers in ${c.files} files with both FAQPage + cost table, old .cost-table or v2-table (baseline covers ${c.baselineCount ?? 0} page|phrase keys, see)`);
}
if (checked['mojibake'])             parts.push(`no BOM or cp1252-double-encoding signatures across ${checked['mojibake'].files} files`);
if (checked['testimonial-hub-cap']) {
  const c = checked['testimonial-hub-cap'];
  parts.push(`testimonial hub-cap + verbatim ratchet held on ${c.reviews} rendered reviews across ${c.hubFiles} hub pages (cap baseline covers ${c.capBaselineCount ?? 0}, verbatim baseline covers ${c.verbatimBaselineCount ?? 0}, see)`);
}
if (checked['hub-redesign'])         parts.push(`hub redesign ratchet held: ${checked['hub-redesign'].hubs} hub pages (${checked['hub-redesign'].v2} on the v2 template), ${checked['hub-redesign'].baselined} baselined as not yet redesigned`);
if (checked['brand-tile-links'])     parts.push(`brand-hub job tiles whose photo has a recent-repairs entry link to it: ${checked['brand-tile-links'].linked} of ${checked['brand-tile-links'].tiles} tiles on ${checked['brand-tile-links'].pages} brand hubs`);
if (checked['picture-source-parity']) parts.push(`<picture> source and img show the same image on ${checked['picture-source-parity'].pictures} pictures across ${checked['picture-source-parity'].files} files`);
if (checked['jobs-lead'])            parts.push(`jobs-lead: ${checked['jobs-lead'].leads} Recent Repairs leads checked on ${checked['jobs-lead'].pages} pages with a jobs section (${checked['jobs-lead'].links} highlighted-job links, each a tile with a recent-repairs card; ${checked['jobs-lead'].baselined} pages baselined for length/wording)`);
if (checked['v2-reviews-grid'])      parts.push(`v2-reviews grid modifier matches card count on ${checked['v2-reviews-grid'].containers} containers across ${checked['v2-reviews-grid'].files} files`);
if (checked['title-length'])         parts.push(`title-length: ${checked['title-length'].offenders.length}/${checked['title-length'].scanned} titles > ${checked['title-length'].limit} chars (informational)`);
console.log(`content-integrity: ${parts.join('; ')}.`);
