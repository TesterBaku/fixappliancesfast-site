#!/usr/bin/env node
'use strict';

/*
 * Checks every symptom guide against partials/guides/rules.js:
 *   1. a step has its safety rule beside it, in the same section or the same FAQ answer
 *   2. no sentence repeats a shared part, or nearly repeats one, outside its part lines
 *   3. lists and tables keep their roles for a screen reader
 * scripts/build/sync-guide-parts.js --check compares the marked copies and the JSON-LD.
 *
 *   node test/guide-rules.js                 # this site
 *   node test/guide-rules.js --root <dir>    # another checkout, for example an older commit
 *   node test/guide-rules.js --list          # print the rules
 *
 * It reads words, not meaning. It can't tell whether a claim is true, whether a source says it,
 * or whether a step is missing that should be there. A reviewer still has to read each page.
 */
const fs = require('fs');
const path = require('path');
const { GROUPS, USE_RE, OWN_RE, loadParts, render, guideOf, guides, textOf } = require('../scripts/lib/guide-parts');
const RULES = require('../partials/guides/rules');

const home = path.resolve(__dirname, '..');

// Guides older than the "guide" line: the group is taken from the file name.
function groupFromName(rel) {
  if (/igniter|stove-burner|cooktop/.test(rel)) return 'cooktop';
  if (/oven/.test(rel)) return 'oven';
  if (/fridge|refrigerator|freezer|sub-zero|wine-cooler/.test(rel)) return 'cooling';
  return (rel.match(/dryer|dishwasher|washer|microwave/) || [])[0];
}

const sentences = (s) => s.split(/(?<=[.?!:])\s+(?=["“A-Z0-9])/).map((x) => x.trim()).filter(Boolean);

// A unit is a section, one FAQ answer, or the block under the page title. Its blocks are its paragraphs, list items and rows.
function unitsOf(html) {
  const main = html.slice(html.indexOf('<main'), html.indexOf('</article>'));
  const lineOf = (i) => html.slice(0, html.indexOf('<main') + i).split('\n').length;
  const units = [];
  const add = (name, source, at) => {
    const blocks = [];
    // "Call us when:" belongs to each item of the list under it.
    let intro = '';
    const re = /<(p|li|tr|h3|div)(?=[ >])[^>]*>([\s\S]*?)<\/(?:p|li|tr|h3|div)>/g;
    for (const m of source.matchAll(re)) {
      if (/class="art-(?:src|links|by)/.test(m[0].slice(0, 60))) continue;
      const text = textOf(m[2].replace(/<\/(?:td|th)>/g, ' | ').replace(/<br>/g, ' '));
      if (m[1] !== 'li') intro = m[1] === 'p' && text.endsWith(':') ? text : '';
      const plain = textOf(m[2].replace(/<a href="#[^>]*>[\s\S]*?<\/a>/g, '').replace(/<\/(?:td|th)>/g, ' | ').replace(/<br>/g, ' '));
      if (text) blocks.push({ plain, row: m[1] === 'tr', text, intro, line: lineOf(at + m.index) });
    }
    units.push({ name, blocks });
  };
  const start = main.match(/<div class="art-start">[\s\S]*?<\/nav>/);
  if (start) add('top of the page', start[0].replace(/<li>[\s\S]*?<\/li>/g, (li) => li.replace(/[^\n]/g, ' ')), start.index);
  for (const m of main.matchAll(/<section class="art-sec" id="([^"]+)"[^>]*>[\s\S]*?<\/section>/g)) {
    if (m[1] !== 'faq') { add(`#${m[1]}`, m[0], m.index); continue; }
    for (const q of m[0].matchAll(/<button[^>]*class="faq-q"[^>]*>([\s\S]*?)<span[\s\S]*?(<div class="faq-a">[\s\S]*?<\/div>)/g)) {
      add(`FAQ "${textOf(q[1])}"`, q[2], m.index + q.index + q[0].indexOf(q[2]));
    }
  }
  return units;
}

const missing = (needs, text) => Object.keys(needs || {}).filter((k) => !needs[k].test(text));

function checkRules(rel, html, group, appliance) {
  const found = [];
  const units = unitsOf(html);
  const say = (rule, unit, line, what, quote) => found.push({ rel, rule: rule.id, unit: unit.name, line, what, quote });
  for (const rule of RULES.filter((r) => r.groups.includes(group) && !(r.notFor || []).includes(appliance))) {
    if (rule.page) {
      const lacks = missing(rule.page, units.flatMap((u) => u.blocks.map((b) => b.text)).join(' '));
      if (lacks.length) say(rule, { name: 'the whole page' }, 1, `no ${lacks.join(', no ')}`, rule.says);
      continue;
    }
    if (rule.section) {
      const unit = units.find((u) => u.name === `#${rule.section}`);
      const lacks = unit && missing(rule.inSection, unit.blocks.map((b) => b.text).join(' '));
      if (lacks && lacks.length) say(rule, unit, unit.blocks[0].line, `no ${lacks.join(', no ')}`, rule.says);
      continue;
    }
    for (const unit of units) {
      const whole = unit.blocks.map((b) => b.text).join('\n');
      if (rule.onlyUnits && !rule.onlyUnits.test(whole)) continue;
      if (rule.exceptUnits && rule.exceptUnits.test(whole)) continue;
      const told = new Set();
      let above = '';
      for (const block of unit.blocks) {
        if (rule.onlyRows && !block.row) { above += block.text + '\n'; continue; }
        if (rule.neverIn) {
          const bad = block.text.match(rule.neverIn);
          if (bad) say(rule, unit, block.line, 'an order that the rule bars', bad[0]);
          continue;
        }
        let inBlock = '';
        for (const sentence of rule.row && block.row ? [block.text] : sentences(rule.notLinks ? block.plain : block.text)) {
          if (rule.never) {
            if (rule.never.test(sentence)) say(rule, unit, block.line, 'wording that the rule bars', sentence);
            inBlock += sentence + ' ';
            continue;
          }
          const step = sentence.match(rule.step);
          const isStep = step && !(rule.skip && rule.skip.test(sentence)) && !(rule.needsStep && !rule.needsStep.test(sentence));
          if (isStep) {
            const earlier = rule.row && block.row ? sentence : above + inBlock + sentence.slice(0, step.index);
            const lacks = [
              ...missing(rule.before, earlier),
              ...missing(rule.near, `${block.intro} ${block.text}`),
              ...missing(rule.inUnit, whole),
            ];
            const key = lacks.join() + (rule.row || rule.near ? block.line : ''); // a rule missing above a section is said once
            if (lacks.length && !told.has(key)) { told.add(key); say(rule, unit, block.line, `no ${lacks.join(', no ')}`, sentence); }
          }
          inBlock += sentence + ' ';
        }
        above += block.text + '\n';
      }
    }
  }
  return found;
}

// 2. Copies outside the part lines. Same words: mark them. Nearly the same words: one of the two is out of date.
const wordsOf = (s) => s.toLowerCase().replace(/[^a-z0-9°' ]/g, ' ').split(/\s+/).filter(Boolean);
function alike(a, b) {
  const pairs = (w) => { const s = new Set(); for (let i = 0; i < w.length - 1; i++) s.add(`${w[i]} ${w[i + 1]}`); return s; };
  const x = pairs(a); const y = pairs(b);
  let both = 0;
  x.forEach((p) => { if (y.has(p)) both++; });
  return (2 * both) / (x.size + y.size || 1);
}
const NEAR = 0.72;
function checkCopies(rel, html, group, values, parts) {
  const found = [];
  const shared = new Map();
  for (const name of parts.keys()) {
    if (!GROUPS[group].includes(name.split('/')[0])) continue;
    let copy;
    try { copy = render(parts, name, { appliance: 'refrigerator', call: 'us', valve: '', ...values }); } catch { continue; }
    for (const s of sentences(textOf(copy.replace(/<br>|<\/(?:li|p|td)>/g, ' ')))) if (wordsOf(s).length >= 10 && !shared.has(s)) shared.set(s, name);
  }
  const own = html.replace(OWN_RE, (m) => m.replace(/[^\n]/g, '')).replace(USE_RE, (m) => m.replace(/[^\n]/g, ''));
  for (const unit of unitsOf(own)) {
    for (const block of unit.blocks) {
      for (const s of block.text.split(' | ').flatMap(sentences)) {
        if (shared.has(s)) { found.push({ rel, rule: 'shared-copy', unit: unit.name, line: block.line, what: `a copy of ${shared.get(s)} with no part lines around it`, quote: s }); continue; }
        const words = wordsOf(s);
        if (words.length < 16) continue; // shorter ones, like "turn the knob to Off, leave it off and call us", are everyday wording
        let best = [0, ''];
        for (const [copy, name] of shared) { const n = alike(words, wordsOf(copy)); if (n > best[0]) best = [n, name]; }
        if (best[0] >= NEAR) found.push({ rel, rule: 'shared-copy', unit: unit.name, line: block.line, what: `nearly the same as ${best[1]}, but not the same`, quote: s });
      }
    }
  }
  return found;
}

// 3. Safari drops the list role when a list has no bullets of its own, a first cell that isn't a header leaves the reader
// guessing which symptom an action belongs to, and a table that stacks on a phone stops being a table without its roles.
function checkMarkup(rel, html) {
  const found = [];
  const lineOf = (i) => html.slice(0, i).split('\n').length;
  const say = (m, what) => found.push({ rel, rule: 'markup', unit: 'the page', line: lineOf(m.index), what, quote: m[0].slice(0, 120) });
  for (const m of html.matchAll(/<(?:ul|ol)[^>]*class="art-(?:list|steps)"[^>]*>/g)) if (!/role="list"/.test(m[0])) say(m, 'no role="list"');
  for (const t of html.matchAll(/<table[^>]*class="v2-table[^>]*>[\s\S]*?<\/table>/g)) {
    if (/^<table[^>]*v2-table--3col/.test(t[0]) && !/^<table[^>]*role="table"/.test(t[0])) say(t, 'no role="table" on a table that stacks on a phone');
    for (const m of t[0].matchAll(/<tr[^>]*>\s*<td(?![^>]*role="rowheader")[^>]*>/g)) say({ 0: t[0].slice(m.index), index: t.index + m.index }, 'no role="rowheader" on the first cell');
  }
  return found;
}

function checkGuide(rel, html, parts) {
  const guide = guideOf(html) || { group: groupFromName(rel), values: /wine/.test(rel) ? { appliance: 'wine cooler' } : {} };
  if (!RULES.some((r) => r.groups.includes(guide.group))) return [{ rel, rule: 'group', unit: 'the whole page', line: 1, what: `no group of rules for it`, quote: '' }];
  return [...checkRules(rel, html, guide.group, guide.values.appliance), ...checkCopies(rel, html, guide.group, guide.values, parts), ...checkMarkup(rel, html)];
}

module.exports = { checkGuide, checkRules, checkCopies, checkMarkup, unitsOf, RULES };

function main(args) {
  if (args.includes('--list')) {
    for (const r of RULES) console.log(`${r.id}  [${r.groups.join(', ')}]${r.own ? '  (our own rule)' : ''}\n  ${r.says}\n  When: ${r.when}\n  Wording: ${r.parts.join(', ') || 'none'}\n  Read at: ${r.sources.map((s) => s[0]).join('; ') || 'no source'}\n`);
    return;
  }
  const root = args.includes('--root') ? path.resolve(args[args.indexOf('--root') + 1]) : home;
  const parts = loadParts(home);
  const list = guides(root);
  if (!list.length) { console.error('guide-rules: found no guide, so this check would check nothing'); process.exitCode = 1; return; }
  const found = list.flatMap((g) => checkGuide(g.rel, g.html.replace(/\r\n/g, '\n'), parts));
  if (found.length) process.exitCode = 1;
  if (args.includes('--json')) console.log(JSON.stringify(found, null, 1));
  else if (found.length) {
    console.error(`guide-rules: ${found.length} problem(s) on ${new Set(found.map((f) => f.rel)).size} of ${list.length} guides:`);
    found.forEach((f) => console.error(`  ${f.rel}:${f.line} ${f.unit}\n    [${f.rule}] ${f.what}\n    "${f.quote.slice(0, 180)}"`));
    console.error('The rules and their shared wording are in partials/guides/.');
  } else console.log(`guide-rules: ${list.length} guides, ${RULES.length} rules, every step has its rule and no stray copy of the shared wording. OK`);
}

if (require.main === module) main(process.argv.slice(2));
