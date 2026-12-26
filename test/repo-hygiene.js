
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB (see threshold reasoning above)

// Narrow, explicit allowlist for individual tracked files that legitimately exceed
// MAX_BYTES. Add an entry only for the exact path that needs it, with a comment
// explaining why it's legitimate. Never raise MAX_BYTES itself to fit one file.
const SIZE_ALLOWLIST = new Set();

const BANNED_EXTENSIONS = ['.pdf', '.zip', '.tar', '.tar.gz', '.tgz', '.rar', '.7z', '.exe', '.dmg', '.iso'];

const STAGED = process.argv.includes('--staged');

function trackedFiles() {
  const args = STAGED ? ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=ACM', '-z'] : ['ls-files', '-z'];
  const out = execFileSync('git', args, { cwd: root, maxBuffer: 1024 * 1024 * 64 });
  return out.toString('utf8').split('\0').filter(Boolean);
}

const files = trackedFiles();

const tooLarge = [];
const banned = [];

for (const rel of files) {
  const full = path.join(root, rel);
  let stat;
  try {
    stat = fs.statSync(full);
  } catch (e) {
    // Tracked in the index but absent on disk (e.g. a pending rename); not this
    // check's concern, other git plumbing already handles that state.
    continue;
  }
  if (!stat.isFile()) continue;

  if (stat.size > MAX_BYTES && !SIZE_ALLOWLIST.has(rel)) {
    tooLarge.push(`${rel}: ${(stat.size / (1024 * 1024)).toFixed(2)} MB (limit ${(MAX_BYTES / (1024 * 1024)).toFixed(0)} MB)`);
  }

  const lower = rel.toLowerCase();
  if (BANNED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    banned.push(rel);
  }
}

let failed = false;

if (tooLarge.length) {
  console.error(`repo-hygiene: ${tooLarge.length} tracked file(s) exceed the ${(MAX_BYTES / (1024 * 1024)).toFixed(0)} MB size limit:`);
  tooLarge.forEach((v) => console.error('  ' + v));
  console.error('\nDo not commit large binaries via `git add -A`. If a file is genuinely legitimate, add a narrow, commented entry to SIZE_ALLOWLIST in test/repo-hygiene.js for that exact path; never raise the threshold for everything.');
  failed = true;
}

if (banned.length) {
  console.error(`repo-hygiene: ${banned.length} tracked file(s) carry a banned extension:`);
  banned.forEach((v) => console.error('  ' + v));
  console.error(`\nThese extensions (${BANNED_EXTENSIONS.join(', ')}) have no legitimate place in this static-site repo.`);
  failed = true;
}

if (failed) process.exit(1);

console.log(`repo-hygiene: ${files.length} ${STAGED ? 'staged' : 'git-tracked'} files, all within the ${(MAX_BYTES / (1024 * 1024)).toFixed(0)} MB size limit (${SIZE_ALLOWLIST.size} allowlisted), no banned extensions. OK`);
