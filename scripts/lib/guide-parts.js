'use strict';

/*
 * Shared wording for the symptom guides (articles with the "art-start" layout).
 *
 * partials/guides/<file>.html holds the one copy of each part:
 *
 *   <!-- part stop -->...<!-- /part -->                     the copy, named <file>/stop
 *   {{appliance}}  {{where|}}                               a value the page gives, or its default after |
 *   {{> gas/stop}}                                          another part, used inside this one
 *
 * A guide says once which group it belongs to, then marks each place that uses a part:
 *
 *   <!-- guide cooling appliance="refrigerator" -->
 *   <!-- part cooling/stop where=" on this page" -->...<!-- /part -->
 *
 * A sentence that says a shared rule in its own words on purpose is wrapped in <!-- own -->...<!-- /own -->.
 */
const fs = require('fs');
const path = require('path');

const GROUPS = {
  cooling: ['cooling', 'power', 'any'],
  cooktop: ['cooktop', 'gas', 'any'],
  oven: ['oven', 'gas', 'any'],
  dryer: ['dryer', 'power', 'gas', 'any'],
  washer: ['water', 'power', 'any'],
  dishwasher: ['water', 'power', 'any'],
  microwave: ['microwave', 'power', 'any'],
};

const ATTRS = `((?: [a-z]+="[^"]*")*)`;
const GUIDE_RE = new RegExp(`<!-- guide ([a-z]+)${ATTRS} -->`);
const USE_RE = new RegExp(`([ \\t]*)<!-- part ([a-z-]+/[a-z-]+)${ATTRS} -->([\\s\\S]*?)<!-- /part -->`, 'g');
const DEF_RE = /<!-- part ([a-z-]+) -->\n([\s\S]*?)\n<!-- \/part -->/g;

const lf = (s) => s.replace(/\r\n/g, '\n');
const attrs = (s) => Object.fromEntries([...s.matchAll(/ ([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

function loadParts(root) {
  const dir = path.join(root, 'partials', 'guides');
  const parts = new Map();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.html')).sort()) {
    const text = lf(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const m of text.matchAll(DEF_RE)) {
      const name = `${path.basename(file, '.html')}/${m[1]}`;
      if (parts.has(name)) throw new Error(`${name} is written twice`);
      parts.set(name, m[2]);
    }
  }
  return parts;
}

function render(parts, name, values, seen = []) {
  if (!parts.has(name)) throw new Error(`there is no part called ${name}`);
  if (seen.includes(name)) throw new Error(`${name} uses itself`);
  return parts.get(name)
    .replace(/\{\{> ([a-z-]+\/[a-z-]+)\}\}/g, (_, inner) => render(parts, inner, values, [...seen, name]))
    .replace(/\{\{([a-z]+)(\|[^}]*)?\}\}/g, (_, key, fallback) => {
      if (key in values) return values[key];
      if (fallback !== undefined) return fallback.slice(1);
      throw new Error(`${name} needs a value for "${key}"`);
    });
}

// One line stays on its line. A block gets lines of its own, at the marker's indent.
const place = (indent, copy) => (copy.includes('\n') ? '\n' + copy.split('\n').map((l) => indent + l).join('\n') + '\n' + indent : copy);

// A sentence that says a shared rule in its own words on purpose: <!-- own -->...<!-- /own -->.
const OWN_RE = /<!-- own -->([\s\S]*?)<!-- \/own -->/g;

// Values that a place may set for itself. --mark tries them.
const VARIANTS = [{}, { where: ' on this page' }, { sparks: 'sparks anywhere but the igniter' }];

function isGuide(html) { return /class="art-start"/.test(html); }

function guideOf(html) {
  const m = html.match(GUIDE_RE);
  return m ? { group: m[1], values: attrs(m[2]) } : null;
}

// Returns the page with every marked copy rewritten from its part, and what differed.
function stamp(html, parts) {
  const guide = guideOf(html);
  const changed = [];
  const errors = [];
  const used = [];
  if (!guide) return { html, changed, errors: ['has no <!-- guide ... --> line'], used };
  if (!GROUPS[guide.group]) return { html, changed, errors: [`"${guide.group}" is not a group`], used };
  const out = html.replace(USE_RE, (whole, indent, name, given, inner) => {
    used.push(name);
    if (!GROUPS[guide.group].includes(name.split('/')[0])) errors.push(`${name} is not for ${guide.group} guides`);
    let copy;
    try { copy = place(indent, render(parts, name, { ...guide.values, ...attrs(given) })); }
    catch (e) { errors.push(e.message); return whole; }
    if (copy !== inner) changed.push(name);
    return `${indent}<!-- part ${name}${given} -->${copy}<!-- /part -->`;
  });
  const opens = (out.match(/<!-- part /g) || []).length;
  const closes = (out.match(/<!-- \/part -->/g) || []).length;
  if (opens !== used.length || closes !== used.length) errors.push(`${opens} part lines, ${closes} closing lines and ${used.length} that read as a pair`);
  return { html: out, changed, errors, used };
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·', ndash: '–', mdash: '—', rarr: '→', hellip: '…' };
const textOf = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<[^>]+>/g, '')
  .replace(/&(#39|[a-z]+);/g, (m, e) => (e in ENTITIES ? ENTITIES[e] : m))
  .replace(/\s+/g, ' ')
  .trim();

// Google reads the FAQ from JSON-LD. Its answers are written from the ones on the page, never by hand.
// A page with more questions than its JSON-LD, or fewer, is an error, because its answers would be paired wrongly.
function stampFaq(html) {
  const answers = [...html.matchAll(/<div class="faq-a">([\s\S]*?)<\/div>/g)].map((m) => textOf(m[1]));
  const changed = [];
  let inData = 0;
  const out = html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (whole, json) => {
    let data;
    try { data = JSON.parse(json); } catch { return whole; }
    if (data['@type'] !== 'FAQPage') return whole;
    let i = 0;
    return whole.replace(/("@type":\s*"Answer",\s*"text":\s*)("(?:[^"\\]|\\.)*")/g, (m, lead, old) => {
      const answer = answers[i++];
      inData++;
      if (answer === undefined || JSON.parse(old) === answer) return m;
      changed.push(i);
      return lead + JSON.stringify(answer);
    });
  });
  const errors = inData === answers.length ? [] : [`${answers.length} FAQ answers on the page, but ${inData} in its JSON-LD`];
  return { html: errors.length ? html : out, changed: errors.length ? [] : changed, errors };
}

// Guides that still have their old wording are named in partials/guides/waiting.txt, and the checks skip them.
// The list is there so that a guide which loses its "guide" line by mistake is an error, not skipped.
function waiting(root) {
  const file = path.join(root, 'partials', 'guides', 'waiting.txt');
  if (!fs.existsSync(file)) return { names: [], errors: [] };
  const names = lf(fs.readFileSync(file, 'utf8')).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const errors = [];
  for (const name of names) {
    const at = path.join(root, 'articles', name);
    if (!fs.existsSync(at)) errors.push(`waiting.txt names ${name}, and there is no such article`);
    else if (guideOf(fs.readFileSync(at, 'utf8'))) errors.push(`articles/${name} has its guide line: take it off waiting.txt`);
  }
  return { names, errors };
}

function guides(root) {
  const dir = path.join(root, 'articles');
  const skip = waiting(root).names;
  return fs.readdirSync(dir).filter((f) => f.endsWith('.html') && !skip.includes(f)).sort()
    .map((f) => ({ rel: `articles/${f}`, file: path.join(dir, f) }))
    .map((g) => ({ ...g, html: fs.readFileSync(g.file, 'utf8') }))
    .filter((g) => isGuide(g.html));
}

module.exports = { GROUPS, USE_RE, OWN_RE, VARIANTS, loadParts, render, place, stamp, stampFaq, guideOf, guides, waiting, textOf, lf };
