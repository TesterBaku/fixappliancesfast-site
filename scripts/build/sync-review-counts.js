#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..');
const CHECK = process.argv.includes('--check');
const PUBLISH = process.argv.includes('--publish');

const SKIP_DIRS = new Set(['node_modules', 'test-results', '.staging', 'pagefind', '.git', '.claude']);

function collectHtmlFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      results.push(...collectHtmlFiles(path.join(dir, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      results.push(path.join(dir, entry.name));
    }
  }
  return results;
}

// Each surface's regex captures the target digits as group 1. Replacement is done by
// swapping that exact captured substring inside the full match, so every surface below
// shares one apply/detect code path.
const SURFACES = [
  {
    name: 'AggregateRating reviewCount',
    regex: /"reviewCount"\s*:\s*"(\d+)"/g,
  },
  {
    name: 'N Google reviews (rated-5.0 prose, meta descriptions, hero-rating copy + aria-label)',
    regex: /\b(\d+) Google reviews\b/g,
  },
  {
    name: 'testimonials-page "Google Reviews" stat number',
    regex: /id="google-review-total"[^>]*>(\d+)</g,
  },
];

const PILL_REGEX = /All \(\d+\)/g;

function extractPills(content) {
  return content.match(PILL_REGEX) || [];
}

function assertPillsUnchanged(filePath, before, after) {
  const beforePills = extractPills(before);
  const afterPills = extractPills(after);
  if (JSON.stringify(beforePills) !== JSON.stringify(afterPills)) {
    throw new Error(
      `sync-review-counts: REGRESSION - the "All (N)" filter pill in ${path.relative(repoRoot, filePath)} ` +
      `changed from ${JSON.stringify(beforePills)} to ${JSON.stringify(afterPills)}. That pill counts displayed ` +
      `cards, not the GBP total, and must never be touched by this script. Aborting without writing anything.`
    );
  }
}

const RATING_SURFACES = [
  { name: 'AggregateRating ratingValue', regex: /\{[^{}]*"AggregateRating"[^{}]*\}/g, inner: /"ratingValue"\s*:\s*("[^"]*"|[^,}\s]+)/ },
  { name: 'hero "R &middot; N Google reviews" span', regex: /(\d\.\d) &middot; \d+ Google reviews/g },
  { name: 'hero "R, N Google reviews" aria-label', regex: /(\d\.\d), \d+ Google reviews/g },
  { name: '"N Google reviews, rated R" prose', regex: /\d+ Google reviews[^<."]{0,60}?, rated (\d\.\d)/g },
  { name: 'about-page "R ★★★★★ · N Google reviews" line', regex: /(\d\.\d) ★+ · \d+ Google reviews/g },
  // Meta tags only, so an article sentence such as "a 4.5-rated model" can never trip it.
  { name: '"R-rated" meta description', regex: /<meta\s[^>]*?content="[^"]*?\b(\d\.\d)-rated\b/g },
  { name: 'testimonials-page "Google Rating" stat', regex: /&#9733;(?:<\/span>)?\s*(\d\.\d)<\/div>\s*<div[^>]*>\s*Google Rating<\/div>/g },
];
const RETIRED_PHRASE = /verified 5-star Google reviews/gi;

// The two testimonials-page stats exist once each, so a markup change that stops a regex
// from matching must fail here. It happened: a redesign turned the "Google Reviews" label
// into a link, and the stat stayed at 171 while every other surface moved to 173.
function assertStatsReadable() {
  const page = fs.readFileSync(path.join(repoRoot, 'pages', 'testimonials.html'), 'utf8');
  for (const s of [...SURFACES, ...RATING_SURFACES].filter((x) => x.name.startsWith('testimonials-page'))) {
    const n = [...page.matchAll(s.regex)].length;
    if (n !== 1) throw new Error(`sync-review-counts: expected one ${s.name} on pages/testimonials.html, the regex matched ${n}`);
  }
}

function googleMeanRounded(pool) {
  const ratings = pool.reviews
    .filter((r) => r.source === 'google' && typeof r.rating === 'number')
    .map((r) => r.rating);
  if (!ratings.length) throw new Error('sync-review-counts: no Google ratings in data/testimonials.json');
  const mean = ratings.reduce((a, b) => a + b, 0) / ratings.length;
  return { mean, count: ratings.length, shown: mean.toFixed(1) };
}

function findRatingIssues(content, shown) {
  const issues = [];
  for (const s of RATING_SURFACES) {
    for (const m of content.matchAll(s.regex)) {
      if (s.inner) {
        // JSON-LD: read the value as written. A quoted string is compared without its
        // quotes; an unquoted number (5 or 5.0) or a missing key is reported as such,
        // never as "undefined" (it still fails: schema here always quotes the rating).
        const raw = (m[0].match(s.inner) || [])[1];
        if (raw === undefined) { issues.push(`AggregateRating block has no ratingValue, pool mean rounds to "${shown}"`); continue; }
        if (!raw.startsWith('"')) { issues.push(`${s.name} states unquoted ${raw}; write it as the string "${shown}" (pool mean)`); continue; }
        const value = raw.slice(1, -1);
        if (value !== shown) issues.push(`${s.name} states "${value}", pool mean rounds to "${shown}"`);
        continue;
      }
      const value = m[1];
      if (value !== shown) issues.push(`${s.name} states "${value}", pool mean rounds to "${shown}"`);
    }
  }
  // An AggregateRating the object regex cannot read (e.g. one holding a nested object)
  // must fail loudly rather than be skipped.
  const aggregateTotal = (content.match(/"AggregateRating"/g) || []).length;
  const aggregateRead = (content.match(RATING_SURFACES[0].regex) || []).length;
  if (aggregateRead !== aggregateTotal) {
    issues.push(`${aggregateTotal - aggregateRead} AggregateRating block(s) the guard cannot read; keep each one a flat object`);
  }
  const retired = content.match(RETIRED_PHRASE);
  if (retired) issues.push(`retired phrase "verified 5-star Google reviews" x${retired.length}`);
  return issues;
}

// Applies every surface's substitution to `content`, returning the new content plus the
// set of surface names that actually changed (for reporting).
function syncContent(content, N) {
  let next = content;
  const changedSurfaces = new Set();
  for (const surface of SURFACES) {
    next = next.replace(surface.regex, (fullMatch, digits) => {
      if (digits === N) return fullMatch;
      changedSurfaces.add(surface.name);
      return fullMatch.replace(digits, N);
    });
  }
  return { next, changedSurfaces };
}

// For --check: find drift without writing, reporting the actual (wrong) value found.
function findDrift(content, N) {
  const drift = [];
  for (const surface of SURFACES) {
    for (const m of content.matchAll(surface.regex)) {
      if (m[1] !== N) {
        drift.push({ surface: surface.name, found: m[1] });
      }
    }
  }
  return drift;
}

function main() {
  const dataPath = path.join(repoRoot, 'data', 'testimonials.json');
  const pool = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  const google = pool._meta.sources.google;

  assertStatsReadable();

  // Rating guard first, in every mode, so nothing is written while a stated rating is wrong.
  const rating = googleMeanRounded(pool);
  const ratingIssues = [];
  const trackedHtml = require('child_process')
    .execFileSync('git', ['ls-files', '-z', '--', '*.html'], { cwd: repoRoot })
    .toString().split('\0').filter(Boolean).map((f) => path.join(repoRoot, f));
  for (const filePath of trackedHtml) {
    for (const issue of findRatingIssues(fs.readFileSync(filePath, 'utf8'), rating.shown)) {
      ratingIssues.push(`  - ${path.relative(repoRoot, filePath).split(path.sep).join('/')}: ${issue}`);
    }
  }
  if (ratingIssues.length) {
    console.error(`sync-review-counts: stated Google rating does not match the pool (mean of ${rating.count} Google ratings = ${rating.mean.toFixed(3)}, rounds to ${rating.shown}):`);
    ratingIssues.forEach((line) => console.error(line));
    console.error('Ratings are never rewritten by this script. If the mean has moved, the "5.0" wording and schema need a decision.');
    process.exit(1);
  }

  if (PUBLISH) {
    const oldPublished = google.publishedCount;
    const newPublished = google.totalReviewsOnListing;
    if (typeof newPublished !== 'number' || !Number.isInteger(newPublished) || newPublished <= 0) {
      console.error(`sync-review-counts --publish: totalReviewsOnListing is missing or invalid (got: ${JSON.stringify(newPublished)}). Refusing to publish.`);
      process.exit(1);
    }
    if (newPublished !== oldPublished) {
      if (newPublished < oldPublished) {
        console.warn('');
        console.warn('*************************************************************************');
        console.warn(`*  WARNING: publishedCount is DECREASING (${oldPublished} -> ${newPublished}).`);
        console.warn('*  Google appears to have filtered one or more reviews from the live');
        console.warn('*  listing since the last publish. The site is following the listing');
        console.warn('*  down, per the weekly review-batch cadence plan. This is expected');
        console.warn('*  behavior, not an error, but confirm it against the supplied');
        console.warn('*  GBP screenshot before committing.');
        console.warn('*************************************************************************');
        console.warn('');
      } else {
        console.log(`sync-review-counts --publish: publishedCount increasing ${oldPublished} -> ${newPublished}.`);
      }
      google.publishedCount = newPublished;
      fs.writeFileSync(dataPath, JSON.stringify(pool, null, 2) + '\n', 'utf8');
    } else {
      console.log(`sync-review-counts --publish: publishedCount already matches totalReviewsOnListing (${newPublished}). No JSON change.`);
    }
  }

  const publishedCount = google.publishedCount;
  if (!Number.isInteger(publishedCount) || publishedCount <= 0) {
    console.error(`sync-review-counts: _meta.sources.google.publishedCount is missing or not a positive integer (got: ${JSON.stringify(publishedCount)}). Refusing to sync against an invalid value.`);
    process.exit(1);
  }
  const N = String(publishedCount);

  const htmlFiles = collectHtmlFiles(repoRoot);

  if (CHECK) {
    const driftByFile = [];
    for (const filePath of htmlFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      const drift = findDrift(content, N);
      if (drift.length) {
        driftByFile.push({ file: path.relative(repoRoot, filePath).split(path.sep).join('/'), drift });
      }
      // Run the pill guard in --check too: it should never fire (the regexes above
      // never touch the pill), but if a future surface regex ever does, --check must
      // catch it before anyone runs the apply mode.
      const { next } = syncContent(content, N);
      assertPillsUnchanged(filePath, content, next);
    }

    if (driftByFile.length) {
      console.error(`sync-review-counts --check: stale review counts on ${driftByFile.length} file(s) (expected publishedCount=${N}):`);
      for (const { file, drift } of driftByFile) {
        for (const d of drift) {
          console.error(`  - ${file}: ${d.surface} - found "${d.found}", expected "${N}"`);
        }
      }
      console.error('Run `npm run build:review-counts` and commit the result.');
      process.exit(1);
    }
    console.log(`sync-review-counts --check: all review-count surfaces match publishedCount (${N}). OK`);
    return;
  }

  // Apply mode.
  let filesChanged = 0;
  const changedSummary = [];
  for (const filePath of htmlFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    const { next, changedSurfaces } = syncContent(content, N);
    if (next === content) continue;
    assertPillsUnchanged(filePath, content, next);
    fs.writeFileSync(filePath, next, 'utf8');
    filesChanged++;
    changedSummary.push(`${path.relative(repoRoot, filePath).split(path.sep).join('/')} (${[...changedSurfaces].join(', ')})`);
  }

  if (filesChanged === 0) {
    console.log(`sync-review-counts: already in sync at ${N} reviews. No changes.`);
  } else {
    console.log(`sync-review-counts: synced ${filesChanged} file(s) to ${N} reviews:`);
    changedSummary.forEach((line) => console.log(`  - ${line}`));
  }
}

main();
