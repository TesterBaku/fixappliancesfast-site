#!/usr/bin/env node
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const outputDir = path.join(repoRoot, 'pagefind');

// Shared chrome to keep OUT of the index (CSS selectors, excluded at crawl time).
const EXCLUDE_SELECTORS = [
  'nav.nav',            // desktop nav + Service Areas dropdown (lists every OC city)
  '#mobile-nav-drawer', // mobile nav drawer (same links)
  'footer.footer',      // site footer (services list + NAP)
  '.sticky-mobile-bar', // sticky Call/Request bar
  '.related-grid',      // "Related Articles" cards (other articles' titles → cross-talk)
  '.v2-guides',         // the same list on v2 articles ("Related Guides")
];

// Build into a fresh temp directory (never ./pagefind directly) so a failed run can
// never leave the committed index half-deleted or half-written.
const tmpOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagefind-build-'));

const args = ['--site', '.', '--glob', 'articles/**/*.html', '--output-path', tmpOutputDir];
for (const sel of EXCLUDE_SELECTORS) args.push('--exclude-selectors', sel);

// Resolve the pagefind binary from node_modules/.bin (.cmd shim on Windows).
const bin = path.join(
  repoRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'pagefind.cmd' : 'pagefind'
);

const result = spawnSync(bin, args, {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: process.platform === 'win32', // .cmd needs a shell on Windows
});

if (result.error) {
  console.error('build-search-index: failed to run pagefind:', result.error.message);
  fs.rmSync(tmpOutputDir, { recursive: true, force: true });
  process.exit(1);
}

const exitCode = result.status === null ? 1 : result.status;
if (exitCode !== 0) {
  console.error(`build-search-index: pagefind exited with status ${exitCode}; leaving existing ./pagefind untouched.`);
  fs.rmSync(tmpOutputDir, { recursive: true, force: true });
  process.exit(exitCode);
}

// Synchronous sleep (no extra dependency): Atomics.wait blocks the current thread for
// `ms` milliseconds on a SharedArrayBuffer nobody else touches.
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function bestEffortRm(dir, what) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`build-search-index: could not remove ${what} at ${dir} (${err.code || err.message}); leaving it in place.`);
  }
}

function moveViaCopy(src, dest, { retries, delayMs }) {
  const stagingDir = path.join(path.dirname(dest), `${path.basename(dest)}.pf-swap-tmp-${process.pid}-${Date.now()}`);
  try {
    fs.cpSync(src, stagingDir, { recursive: true });
  } catch (err) {
    bestEffortRm(stagingDir, 'the staging copy');
    throw err;
  }
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      fs.renameSync(stagingDir, dest);
    } catch (err) {
      // EACCES alongside EPERM/EBUSY: Windows can surface a locked file as any of the
      // three depending on what is holding it (an AV scan tends to throw EBUSY/EPERM, a
      // permissions/ACL snag or another process read handle can surface as EACCES);
      // all three are the same "transiently locked, worth retrying" condition here.
      const retryable = err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES';
      if (!retryable || attempt === retries) {
        bestEffortRm(stagingDir, 'the staging copy');
        throw err;
      }
      console.warn(`build-search-index: staging rename attempt ${attempt}/${retries} failed (${err.code}), retrying...`);
      sleepSync(delayMs);
      continue;
    }
    // The move is complete and `dest` is live. Removing the now-redundant cross-device
    // source is cleanup only, kept OUTSIDE the try above so a lock on it cannot be
    // reported as a failed move.
    bestEffortRm(src, 'the cross-device source directory');
    return;
  }
}
// Move `src` into `dest` (which must not exist yet). Retries a locked-file failure
// (EPERM/EBUSY, typically an AV scan or an indexer holding a handle open on Windows) with
// a short backoff; falls back to moveViaCopy() (never a direct copy into `dest`) on a
// cross-device rename (EXDEV). Any other error propagates immediately. Used for BOTH the
// rename-aside step and the final swap, so both get identical retry/fallback behavior.
function moveDirWithRetry(src, dest, { retries = 5, delayMs = 300 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (err) {
      if (err.code === 'EXDEV') {
        return moveViaCopy(src, dest, { retries, delayMs });
      }
      // EACCES alongside EPERM/EBUSY: see the matching comment in moveViaCopy() above.
      const retryable = err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES';
      if (!retryable || attempt === retries) throw err;
      console.warn(`build-search-index: rename attempt ${attempt}/${retries} failed (${err.code}), retrying...`);
      sleepSync(delayMs);
    }
  }
}

const backupDir = `${outputDir}.pf-backup-${process.pid}-${Date.now()}`;
const hadExisting = fs.existsSync(outputDir);
if (hadExisting) {
  try {
    moveDirWithRetry(outputDir, backupDir);
  } catch (err) {
    // ./pagefind itself was never touched by a failed rename-aside (moveDirWithRetry only
    // ever writes to `dest`, i.e. backupDir, and only via an atomic same-filesystem
    // rename), so there is nothing to restore — the committed index is exactly as it was.
    // Safe to clean up the temp build and fail loudly.
    console.error(`build-search-index: failed to rename the current ./pagefind aside for backup (${err.code || err.message}); leaving ./pagefind untouched.`);
    bestEffortRm(tmpOutputDir, 'the temp build');
    process.exit(1);
  }
}

try {
  moveDirWithRetry(tmpOutputDir, outputDir);
} catch (err) {
  // The fresh build could not be swapped in after every retry/fallback. moveDirWithRetry
  // (both its plain-rename and moveViaCopy paths) never partially writes `outputDir`, so
  // it is still either missing (if hadExisting was false) or exactly the pre-swap state —
  // never half-written. Restore the backup so the committed index is intact, then fail
  // loudly. Deliberately do NOT delete tmpOutputDir until the restore has actually
  // succeeded: while the restore is outstanding, tmpOutputDir is the only remaining good
  // copy of the freshly built index, and deleting it first would turn a recoverable
  // failure into data loss if the restore then also failed.
  console.error(`build-search-index: failed to move the built index into place (${err.code || err.message}).`);
  // Only a successful restore makes the temp build redundant. With no prior ./pagefind
  // there is nothing to restore and tmpOutputDir is the only copy of the new index, so
  // it is kept for manual recovery rather than deleted.
  let safeToDeleteTmp = false;
  if (hadExisting) {
    try {
      moveDirWithRetry(backupDir, outputDir);
      console.error('build-search-index: restored the previous ./pagefind from backup — committed index is intact.');
      safeToDeleteTmp = true;
    } catch (restoreErr) {
      console.error(
        `build-search-index: CRITICAL — could not restore ./pagefind from backup either (${restoreErr.message}). ` +
        `./pagefind may be missing or incomplete. The pre-swap backup is preserved at ${backupDir} and the freshly ` +
        `built (unswapped) index is preserved at ${tmpOutputDir} — neither was deleted. Recover manually, e.g. ` +
        `\`git checkout pagefind\` (discards the backup and the new build) or by moving ${backupDir} back to ${outputDir} yourself.`
      );
    }
  }
  if (safeToDeleteTmp) {
    bestEffortRm(tmpOutputDir, 'the temp build');
  } else {
    console.error(`build-search-index: leaving ${tmpOutputDir} in place — it holds the only good copy of the newly built index.`);
  }
  process.exit(1);
}

// Swap succeeded — the backup of the old output is no longer needed. Best-effort
// cleanup: a failure here does not put the committed index at risk (the fresh build is
// already live at ./pagefind), so it is logged, not fatal.
if (hadExisting) {
  try {
    fs.rmSync(backupDir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`build-search-index: swap succeeded but could not remove backup ${backupDir}: ${err.message}`);
  }
}

process.exit(0);
