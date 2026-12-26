
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const testDir = path.join(root, 'test');

const TEST_CALL_RE = /\btest(?:\.only|\.skip)?\s*\(/g;

// Submit-candidate tokens, any one of which marks a test body as
// referencing the contact form's submit control (see the docblock above for
// the fixture each one exists to catch):
//   1. `#form-submit` or `#contact-form` as an entire, quote-anchored string
//      literal (backtick, single, or double quote on both ends). Anchoring
//      on the quotes, not just the substring, is what keeps this from
//      matching 'form#contact-form' (the plain existence-check locator in
//      the "contact form exists" test, which never submits and carries no
//      stub).
//   2. The word `formspree`, case-insensitive, inside any quoted string.
//      Catches an alternate CSS selector built off the form's action
//      attribute (`'form[action*="formspree"] button[type="submit"]'`) that
//      never spells out `#form-submit`. This also matches the
//      `page.route('**formspree.io/**', ...)` stub's own URL string, which
//      is harmless: a stub always precedes its own URL literal, so it can
//      never itself trigger a violation, only get (correctly) counted as a
//      checked test.
//   3. `getByRole('button', { name: 'Request a Repair' ... })`, which contains
//      neither `#form-submit`/`#contact-form` nor `formspree`. Role and name
//      must both match, so a link with the same label is not flagged. The name
//      may be a string or a regex.
//      The `role=button[name=...]` selector engine form counts too.
//   4. A button-scoped text locator for that label: `button` as a tag name (not
//      part of a class or id), then `hasText:`, `:has-text(`, `:text(` or
//      `text=` with the label, before the statement's `;`.
//   5. `getByText('Request a Repair')`: the element type is unknown, so it is
//      always counted. To pick a link, use getByRole('link', ...).
//   6. `type=submit` inside a quoted selector (`[type=submit]:has-text(...)`,
//      `button[type="submit"]`), or a partial match on its letters
//      (`[type^="sub"]`, `[type*=submit]`): reaches the button by attribute alone.
// Case-insensitive throughout ('i' flag) since none of the tokens
// needs case sensitivity to stay precise.
const SUBMIT_RE = new RegExp([
  /[`'"]#(?:form-submit|contact-form)[`'"]/,
  /[`'"][^`'"]*formspree[^`'"]*[`'"]/,
  /getByRole\(\s*[`'"]button[`'"]\s*,\s*\{[^{}]*?name\s*:\s*[`'"\/]\^?Request a Repair/,
  /role=button\s*\[\s*name\s*\*?=\s*\\?[`'"\/]\^?Request a Repair/,
  /getByText\(\s*[`'"\/]\^?Request a Repair\$?[`'"\/]/,
  /\[\s*type\s*(?:=\s*\\?[`'"]?submit\b|[*^$~|]=\s*\\?[`'"]?[submit]+\\?[`'"\s\]])/,
  /(?<![\w.#\-])button(?![\w\-])[^;]{0,200}?(?:hasText:\s*[`'"\/]|:(?:has-text|text|text-is)\(\s*\\?[`'"]|\btext=\\?["']?)\^?Request a Repair/
].map((r) => r.source).join('|'), 'gi');

// A Formspree route stub, matching the pattern every existing test already uses:
// page.route('**formspree.io/**', ...).
const ROUTE_STUB_RE = /\.route\(\s*[`'"][^`'"]*formspree[^`'"]*[`'"]/gi;

// Blanks out `//` line comments and `/* */` block comments, leaving every
// other character (including string-literal contents) untouched, so the
// SUBMIT_RE / ROUTE_STUB_RE matching below never treats commented-out code
// as real code. String literals are copied through verbatim, character for
// character (escape sequences included), specifically so a `//` or `/*`
// inside a string is never misread as the start of a comment. Output is the
// same length as the input with newlines in the same positions, so every
// index computed against the sanitized text is still a valid index (and
// line number, via lineOf) into the original source.
function stripComments(src) {
  let out = '';
  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = src[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += src[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function findSpecFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...findSpecFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.spec.js')) {
      out.push(full);
    }
  }
  return out;
}

// Optional CLI argument: a single file or a directory to scan instead of the
// default test/**/*.spec.js sweep. Fixture proof runs for this guard's own
// logic must live outside the repo tree (never a committed .spec.js), so an
// explicit target path is the only way to exercise them.
function resolveTargets(argPath) {
  if (!argPath) return findSpecFiles(testDir);
  const resolved = path.resolve(process.cwd(), argPath);
  const stat = fs.statSync(resolved);
  return stat.isDirectory() ? findSpecFiles(resolved) : [resolved];
}

// Slices a test() block's text down to just its callback body, dropping the
// title-string argument. This matters now that SUBMIT_RE's `formspree` token
// matches any quoted occurrence of the word: several test titles in this repo
// literally say "Formspree" (e.g. `test('form posts to Formspree', ...)`,
// `test('the rejection reason from Formspree is shown, not swallowed', ...)`),
// and without this slice those titles alone would (wrongly) count as a
// submit-candidate reference. `=>` reliably marks the end of the title/params
// and the start of the body for every test() call in this repo's spec files
// (`test('...', async ({ page }) => { ... })`); if a call has no `=>` at all
// (not expected here), the whole block text is used unchanged.
function bodySlice(blockText) {
  const arrowIndex = blockText.indexOf('=>');
  if (arrowIndex === -1) return { offset: 0, text: blockText };
  return { offset: arrowIndex + 2, text: blockText.slice(arrowIndex + 2) };
}

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (src[i] === '\n') line++;
  }
  return line;
}

function extractTestBlocks(src) {
  const blocks = [];
  let m;
  TEST_CALL_RE.lastIndex = 0;
  while ((m = TEST_CALL_RE.exec(src))) {
    const openParenIndex = TEST_CALL_RE.lastIndex - 1; // index of the '(' just matched
    let depth = 0;
    let end = -1;
    for (let i = openParenIndex; i < src.length; i++) {
      const ch = src[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) {
      // Unbalanced parens (malformed file); nothing this heuristic can do,
      // and `npx playwright test` will fail on it independently.
      continue;
    }
    blocks.push({ start: m.index, end, text: src.slice(m.index, end + 1) });
    TEST_CALL_RE.lastIndex = end + 1;
  }
  return blocks;
}

const violations = [];
let submitTestCount = 0;

for (const file of resolveTargets(process.argv[2])) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  const src = fs.readFileSync(file, 'utf8');
  // Match against the comment-stripped text (see stripComments above), not
  // the raw source, so a commented-out stub can never satisfy the guard.
  // Same length as src with newlines in the same positions, so indices into
  // it are still valid indices into src for line-number reporting.
  const sanitized = stripComments(src);

  for (const block of extractTestBlocks(sanitized)) {
    // Body only: excludes the test's own title-string argument, so a title
    // like "form posts to Formspree" can never itself satisfy the
    // `formspree` token (see bodySlice above).
    const { offset: bodyOffset, text: bodyText } = bodySlice(block.text);

    SUBMIT_RE.lastIndex = 0;
    const submitMatch = SUBMIT_RE.exec(bodyText);
    if (!submitMatch) continue; // this test's body never references a submit-candidate token

    submitTestCount++;

    ROUTE_STUB_RE.lastIndex = 0;
    const stubMatch = ROUTE_STUB_RE.exec(bodyText);
    const stubComesFirst = stubMatch && stubMatch.index < submitMatch.index;

    if (!stubComesFirst) {
      violations.push(
        `${rel}:${lineOf(src, block.start + bodyOffset + submitMatch.index)}: references #form-submit / ` +
          `#contact-form / formspree / the "Request a Repair" button without a preceding page.route('**formspree.io/**', ...) ` +
          `stub in the same test block`
      );
    }
  }
}

if (violations.length) {
  console.error(`formspree-guard: ${violations.length} unguarded contact-form submit(s) found:`);
  violations.forEach((v) => console.error('  ' + v));
  console.error(
    "\nEvery test whose body references '#form-submit', '#contact-form', the word formspree, " +
      "or a button locator by the \"Request a Repair\" label must register " +
      "page.route('**formspree.io/**', ...) earlier in the SAME test() body. Without it, a real " +
      'submission reaches the live Formspree endpoint and creates a fake lead in the inbox ' +
      ''
  );
  process.exit(1);
}

console.log(`formspree-guard: ${submitTestCount} contact-form submit test(s) checked, all route-stubbed. OK`);
