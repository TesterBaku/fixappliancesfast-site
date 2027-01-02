'use strict';

// Every rule in partials/guides/rules.js is tried on a sentence that breaks it and on one that keeps it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { checkRules, checkCopies, checkMarkup, RULES } = require('./guide-rules');
const { loadParts, render, stamp, stampFaq, isGuide } = require('../scripts/lib/guide-parts');

const parts = loadParts(path.resolve(__dirname, '..'));
const part = (name, values = {}) => render(parts, name, { appliance: 'refrigerator', call: 'us', ...values });
const page = (body, id = 'x') => `<main><div class="art-start"></div><article>
<section class="art-sec" id="${id}"><h2>Heading</h2>
${body}
</section></article></main>`;
const answer = (text) => page(`<div class="faq-item"><button type="button" class="faq-q">Question?<span>+</span></button><div class="faq-a">${text}</div></div>`, 'faq');
const row = (...cells) => `<table><tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr></table>`;
const hits = (group, html) => checkRules('guide', html, group, 'refrigerator').map((f) => f.rule);

const powerStop = part('power/stop');
const gasStop = part('cooktop/stop');
const leak = part('gas/if-leak');

// rule: [group, breaks it, keeps it]
const CASES = {
  'gas-leak': ['cooktop', page('<p>Turn the knob to Off.</p>'), page(`<p>${gasStop}</p><p>Turn the knob to Off.</p>`)],
  'gas-leak-row': ['cooktop', page(`<p>${gasStop}</p>${row('Locked', 'Unlock it as your guide shows.')}`), page(row('Locked', `${leak} If not, unlock it as your guide shows.`))],
  'gas-not-only-smell': ['cooktop', page('<p>If you don\'t smell gas, go on.</p>'), page(`<p>${part('gas/before-power')}</p>`)],
  'gas-both-outcomes': ['cooktop', page(`<p>${gasStop} Try the burner once. If it doesn't light, turn the knob to Off.</p>`), page(`<p>${gasStop} Try the burner once. ${part('gas/did-not-light')}</p>`)],
  'gas-unlit-knob': ['cooktop', page('<p>Smell gas? Touch nothing, leave, and call your gas company from outside. It clicks without lighting.</p>'), page(`<p>${part('cooktop/stop')} It clicks without lighting.</p>`)],
  'gas-unlit-oven': ['oven', page('<p>Smell gas? Touch nothing, leave, and call your gas company from outside. The gas oven preheats slowly.</p>'), page(`<p>${part('oven/stop')}</p><p>The gas oven preheats slowly.</p>`)],
  'gas-pilot-knob': ['oven', page('<p>Has the pilot flame gone out? Treat it as a gas leak: leave, and call your gas company from outside.</p>'), page(`<p>${part('oven/pilot-out')}</p>`)],
  'gas-touch-nothing': ['cooktop', page('<p>Smell gas? Leave and touch nothing: no knob, switch, phone or flame.</p>'), page(`<p>${part('cooktop/stop')}</p><p>${part('gas/while-working')}</p>${row('Burns unevenly', part('gas/any-sign'))}`)],
  'gas-off-before-breaker': ['cooktop', page(`<p>${part('cooktop/stop')}</p><p>If the griddle is on, or anything spilled, switch off the breaker if that's safe.</p>`), page(`<p>${part('cooktop/stop')}</p><p>${part('gas/griddle-recall')}</p>`)],
  'food-freezer-too': ['cooling', page(`<p>${part('cooling/food-fridge')}</p><p>Both sections are warm.</p>`), page(`<p>${part('cooling/food-fridge')} ${part('cooling/freezer-too')}</p><p>Both sections are warm.</p>`)],
  'gas-company-first': ['cooktop', page('<p>Leave, and call your gas company or 911.</p>'), page(`<p>${part('cooktop/stop')}</p>`)],
  'gas-co-outside': ['cooktop', page('<p>It can be a sign of carbon monoxide, so get everyone out. On your way, turn the knob to Off and open the windows.</p>'), page(`<p>${part('cooktop/yellow-flame')}</p>`)],
  'gas-alarm-first': ['cooktop', page('<p>A carbon monoxide alarm? Get everyone out and call 911.</p>'), page(part('cooktop/result-danger'))],
  'gas-danger-911': ['cooktop', page('<p>Leave, and call your gas company from outside, or 911 if you can\'t reach them.</p>'), page(`<p>${part('gas/if-leak')}</p>${part('gas/lead')}`)],
  'gas-just-tried': ['cooktop', page('<p>Any sign of gas while you try? Turn that knob to Off, then leave.</p>'), page(`<p>${part('gas/any-point')} ${part('gas/did-not-light')}</p>`)],
  'gas-tries-any-guide': ['cooktop', page('<p>Have you already tried a burner with the lock off? Call us.</p>'), page(part('cooktop/lock'))],
  'gas-knob-stays-off': ['cooktop', page('<p>Don\'t turn any knob while the power is off.</p>'), page(`<p>${part('cooktop/no-knob')}</p>`)],
  'gas-clicks-then-breaker': ['cooktop', answer('If it still clicks, or there was no spill, switch off the breaker, leave it off and call us.'), answer('If it still clicks, or there was no spill, check that every knob is at Off. Then switch off the breaker, leave it off and call us.')],
  'gas-touch-then-knob': ['cooktop', page(row('Water ran in', `${part('gas/any-sign')} If not: ${part('cooktop/water-first')}`)), page(row('Water ran in', `${part('gas/any-sign-unlit')} If not: ${part('cooktop/water-first')}`))],
  'gas-left-on': ['cooktop', page(`<p>${gasStop} Wait one full minute. Then try the burner once more. ${part('gas/did-not-light')}</p>`), page(`<p>${gasStop} ${part('cooktop/left-on')} If not, wait one full minute. Then try the burner once more. ${part('gas/did-not-light')}</p>`)],
  'gas-silent-water': ['cooktop', page(`<p>${gasStop} ${part('cooktop/left-on')}</p><p>Turn the knob to Off. ${part('cooktop/gas-flows')}</p>`), page(`<p>${gasStop} ${part('cooktop/left-on')}</p><p>${part('cooktop/water-ask')}</p><p>Turn the knob to Off. ${part('cooktop/gas-flows')}</p>`)],
  'gas-lit-yellow': ['cooktop', page(row('One lit burner keeps clicking', `${leak} If not, turn the knob to Off, leave it off and call us.`)), page(row('One lit burner keeps clicking', `${part('cooktop/yellow-short')} ${leak} If not, turn the knob to Off, leave it off and call us.`))],
  'gas-recall-order': ['cooktop', page(`<p>${gasStop}</p><p>${part('gas/griddle-recall')} Then check the recall before anything below.</p><p>${part('cooktop/left-on')}</p>`), page(`<p>${gasStop}</p><p>${part('cooktop/left-on')}</p><p>${part('gas/griddle-recall')} Then check the recall before anything below.</p>`)],
  'gas-yellow-row': ['cooktop', page(row('Lights, but keeps clicking', `${leak} If not, turn the knob to Off, leave it off and call us.`) + row('Burns mostly yellow', part('cooktop/yellow-flame'))), page(row('Burns mostly yellow', part('cooktop/yellow-flame')) + row('Lights, but keeps clicking', `${leak} If not, turn the knob to Off, leave it off and call us.`))],
  'gas-extralow-pause': ['cooktop', page(`<p>${gasStop}</p><p>${part('cooktop/left-on')}</p><p>On ExtraLow, a click about once a minute is normal.</p>`), page(`<p>${gasStop}</p><p>${part('cooktop/extralow-pause')} ${part('cooktop/left-on')}</p><p>On ExtraLow, a click about once a minute is normal.</p>`)],
  'gas-wait-again': ['cooktop', page(`<p>${gasStop} Try one burner, once only. ${part('gas/did-not-light')}</p>`), page(part('cooktop/new-battery'))],
  'gas-water-unsure': ['cooktop', page('<p>If water ran in behind a knob, call us.</p>'), page(`<p>${part('cooktop/water-if')}</p>`)],
  'gas-one-pilot': ['cooktop', page(row('A small pilot flame is burning', 'Call us.')), page(row('A small pilot flame is burning', part('cooktop/pilot-burning')))],
  'gas-own-guide': ['cooktop', page('<p>Where your guide differs, go by the guide.</p>'), page(`<p>${part('cooktop/own-guide')}</p>`)],
  'gas-one-try': ['cooktop', page(`<p>${gasStop} Try the burner.</p>`), page(`<p>${gasStop} Try the burner once. ${part('gas/did-not-light')}</p>`)],
  'gas-lit-clicks': ['cooktop', page(row('One lit burner keeps clicking', `${leak} If not, follow the checklist once.`)), page(row('One lit burner keeps clicking', `${leak} If not, turn the knob to Off, leave it off and call us.`))],
  'gas-lock': ['cooktop', page(row('Locked', `${leak} If not, unlock it as your guide shows.`)), page(row('Locked', `${leak} ${part('cooktop/lock')}`))],
  'gas-cap': ['cooktop', page(`<p>${gasStop} Lift off the grate and the burner cap.</p>`), page(`<p>${gasStop} Lift off the grate and the burner cap. ${part('cooktop/cap-stuck')}</p>`)],
  'gas-pilot': ['cooktop', page(`<p>${gasStop} Turn every knob to Off. Has the pilot gone out? ${leak}</p>`), page(`<p>${gasStop} Has the pilot gone out? Treat it as a gas leak. If not, turn every knob to Off.</p>`)],
  'gas-no-flame-by-hand': ['cooktop', page('<p>You can use a lighter.</p>'), page('<p>Don\'t use a match or lighter.</p>')],
  'gas-can-flow': ['cooktop', page('<p>Here gas keeps flowing.</p>'), page('<p>Here gas can keep flowing.</p>')],
  'gas-rule-in-words': ['cooktop', page(row('No click', 'Any sign of gas? Leave as above.')), page(row('No click', part('gas/any-sign')))],
  'gas-yellow-flame': ['cooktop', page(row('Mostly yellow', 'The checklist')), page(row('Mostly yellow', 'Turn it off and call us.'))],
  'gas-yellow-co': ['cooktop', page(row('Mostly yellow', 'Turn it off and call us.')), page(row('Mostly yellow', `${leak} If not: ${part('cooktop/yellow-flame')}`))],
  'gas-reseat': ['cooktop', answer('If not, dry and reseat it once.'), answer('If not, turn the knob to Off and cut the power. Then dry and reseat it once.')],
  'gas-leak-then-knob': ['cooktop', page(`<p>${gasStop}</p><p>Turn the knob to Off. No sign of gas? Wait 5 minutes.</p>`), page(`<p>${gasStop}</p><p>No sign of gas? Turn the knob to Off and wait 5 minutes.</p>`)],
  'gas-no-click-off': ['cooktop', page(`<p>${gasStop} Try the burner once. Any sign of gas? Leave. If it doesn't light, don't try again.</p>`), page(`<p>${gasStop} Try the burner once. ${part('gas/did-not-light')}</p>`)],
  'gas-water-first': ['cooktop', page(`<p>${gasStop}</p><ul><li>After wiping or a small spill: follow the checklist once.</li><li>Water ran in behind the knobs: switch off the breaker and call us.</li></ul>`), page(`<p>${gasStop}</p><ul><li>Water ran in behind the knobs? ${part('cooktop/water-first')}</li><li>After wiping or a small spill: follow the checklist once.</li></ul>`)],
  'gas-water-gas-off': ['cooktop', page(`<p>${gasStop}</p><p>Did water run in behind a knob? Switch off the breaker and call us.</p>`), page(`<p>${gasStop}</p><p>Did water run in behind a knob? ${part('cooktop/water-first')}</p>`)],
  'power-restore-after': ['cooling', page(`<p>${powerStop} Unplug it. ${part('power/dry-first')}</p>`), page(`<p>${powerStop} Unplug it. ${part('power/dry-first')} ${part('power/restore')}</p>`)],
  'food-switched-off': ['cooling', page('<p>If that section was off, switch it back on.</p>'), page(`<p>If that section was off: ${part('cooling/off-food')} Then switch it back on.</p>`)],
  'gas-dry-power-off': ['cooktop', page(`<p>${gasStop} Follow the checklist once, and leave the power off overnight.</p>`), page(`<p>${gasStop} Follow the checklist once. ${part('cooktop/whole-night')}</p>`)],
  'gas-cause-not-proven': ['cooktop', page('<p>The switch has likely failed.</p>'), page('<p>The switch may have failed. It is the most common cause we see.</p>')],
  'food-mode': ['cooling', page('<p>The lights work, but nothing is being cooled.</p>'), page(`<p>The lights work, but nothing is being cooled. ${part('cooling/mode-food')}</p>`)],
  'gas-yellow-first': ['cooktop', page('<p>Follow the burner checklist. Call us if the flame is mostly yellow.</p>'), page('<p>Is the flame mostly yellow? Turn it off and call us. Otherwise, follow the burner checklist.</p>')],
  'gas-finish': ['cooktop', page(row('Steady blue', 'You\'re done.')), page(row('Steady blue', part('cooktop/done')))],
  'gas-wet-controls': ['cooktop', page('<p>If water ran in behind a knob, let it dry.</p>'), page(`<p>${part('cooktop/dry')}</p>`)],
  'oven-before-try': ['oven', page('<p>Put it right and try bake once.</p>'), page(`<p>${part('oven/stop')}</p><p>${part('oven/breaker')}</p><p>Put it right and try bake once.</p>`)],
  'oven-after-try': ['oven', page(`<p>${part('oven/stop')}</p><p>Try bake.</p>`), page(`<p>${part('oven/stop')}</p><p>${part('oven/breaker')}</p><p>Try bake once. ${part('oven/trying')}</p>`)],
  'power-stop': ['cooling', answer('Unplug it for two minutes.'), answer(`${powerStop} Otherwise, unplug it for two minutes.`)],
  'power-smoke': ['cooling', answer('With smoke, a burning smell or sparks, don\'t touch it.'), answer(powerStop)],
  'power-built-in': ['cooling', page(`<p>${powerStop} Switch off its breaker.</p>`), page(`<p>${powerStop} ${part('cooling/built-in')}</p>`)],
  'power-restore': ['cooling', page('<p>Wash it, then restore the power.</p>'), page(`<p>Wash it. ${part('power/dry-first')}</p>`)],
  'power-gloves': ['cooling', page(`<p>${powerStop} Unplug it and vacuum the coils.</p>`), page(`<p>${powerStop} Unplug it, put on gloves and vacuum the coils.</p>`)],
  'food-discard': ['cooling', page('<p>If it is safe to touch, move the food to a cooler.</p>'), page(`<p>${part('cooling/food-fridge')}</p>`)],
  'food-safe-to-touch': ['cooling', page('<p>Move the food to a cooler.</p>'), page(`<p>${part('cooling/food-fridge')}</p>`)],
  'food-while-waiting': ['cooling', page('<p>Then wait 24 hours.</p>'), page('<p>Then wait 24 hours. Keep perishable food at 40°F or below meanwhile.</p>')],
  'food-power-cut': ['cooling', page('<p>It may be a power cut.</p>'), page(`<p>It may be a power cut. ${part('cooling/power-cut')}</p>`)],
  'food-by-thermometer': ['cooling', page('<p>Does any food feel warm? If the food feels warm, move it.</p>'), page('<p>If the fridge reads above 40°F or the food feels warm, move it.</p>')],
  'food-limits-in-stop': ['cooling', page(`<p>${powerStop}</p>`, 'safety'), page(`<p>${part('cooling/check-food')}</p>`, 'safety')],
  'cooling-fan-rest': ['cooling', page('<p>Listen for the fan.</p>'), page(`<p>Listen for the fan. ${part('cooling/fan-rest')}</p>`)],
  'water-leak': ['washer', page('<p>Clean the pump filter.</p>'), page(`<p>${part('water/hands-on', { appliance: 'washer' })} Then clean the pump filter.</p>`)],
  'dryer-unplug': ['dryer', page('<p>Clean the vent behind it.</p>'), page(`<p>${part('dryer/unplug')} Then clean the vent behind it.</p>`)],
  'dryer-gas-leak': ['dryer', page(`<p>${powerStop} A gas dryer too. Unplug it.</p>`), page(`<p>${part('gas/stop')} ${powerStop} A gas dryer too. Unplug it.</p>`)],
  'dryer-lint': ['dryer', page('<p>It runs cold.</p>'), page(`<p>${part('dryer/lint')} ${part('dryer/vent')}</p>`)],
  'microwave-cover': ['microwave', page('<p>It hums.</p>'), page(`<p>${part('microwave/cover')}</p>`)],
  'microwave-door': ['microwave', page('<p>It hums.</p>'), page(`<p>${part('microwave/door')}</p>`)],
  'microwave-fire': ['microwave', page('<p>It hums.</p>'), page(`<p>${part('microwave/fire')}</p>`)],
};

test('every rule has a case here', () => {
  assert.deepEqual(RULES.map((r) => r.id).sort(), Object.keys(CASES).sort());
});

for (const [id, [group, breaks, keeps]] of Object.entries(CASES)) {
  test(`${id}: reports the page that breaks it, and not the one that keeps it`, () => {
    assert.ok(hits(group, breaks).includes(id), 'the page that breaks the rule has to be reported');
    assert.ok(!hits(group, keeps).includes(id), 'the page that keeps the rule must not be reported');
  });
}

test('every rule names parts that exist', () => {
  for (const r of RULES) for (const name of r.parts) assert.ok(parts.has(name), `${r.id} names ${name}`);
});

test('a copy outside its part lines, or nearly the same as a part, is reported', () => {
  const values = { appliance: 'refrigerator' };
  const marked = `<p><!-- part cooling/discard -->${part('cooling/discard')}<!-- /part --></p>`;
  const found = (body) => checkCopies('guide', page(body), 'cooling', values, parts).length;
  assert.equal(found(marked), 0);
  assert.equal(found(`<p>${part('cooling/discard')}</p>`), 1);
  assert.equal(found('<p>Throw out perishable food that has been above 40°F for more than 3 hours, or if you can\'t tell how long.</p>'), 1);
  assert.equal(found('<p><!-- own -->Throw out perishable food that was above 40°F for more than 2 hours, or if you can\'t tell.<!-- /own --></p>'), 0);
});

test('gas-pilot covers an oven too', () => {
  const pilot = part('oven/pilot-out');
  assert.ok(hits('oven', page(`<p>${part('oven/stop')}</p><p>Turn it off and call us.</p><p>${pilot}</p>`)).includes('gas-pilot'));
  assert.ok(!hits('oven', page(`<p>${part('oven/stop')}</p><p>${pilot}</p><p>Turn it off and call us.</p>`)).includes('gas-pilot'));
});

test('a list or a table that a screen reader would lose is reported', () => {
  const table = (attrs, cell) => `<table ${attrs}><tbody><tr><td${cell}>Smoke</td><td>Get out.</td></tr></tbody></table>`;
  assert.equal(checkMarkup('guide', '<ul class="art-list"><li>One</li></ul>').length, 1);
  assert.equal(checkMarkup('guide', table('class="v2-table art-read"', '')).length, 1);
  assert.equal(checkMarkup('guide', table('class="v2-table v2-table--3col"', ' role="rowheader"')).length, 1);
  assert.equal(checkMarkup('guide', `<ul class="art-list" role="list"><li>One</li></ul>${table('role="table" class="v2-table v2-table--3col"', ' role="rowheader"')}`).length, 0);
});

test('a marked copy is rewritten from its part, and the JSON-LD answer from the page', () => {
  const html = `<main>
  <!-- guide cooling appliance="freezer" -->
  <div class="faq-a"><!-- part power/stop where=" on this page" -->Old words.<!-- /part --> Otherwise, wait.</div></main>
<script type="application/ld+json">{"@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": "Q", "acceptedAnswer": {"@type": "Answer", "text": "Old words."}}]}</script>`;
  const first = stamp(html, parts);
  assert.deepEqual(first.changed, ['power/stop']);
  assert.match(first.html, /Don't touch the freezer or its plug/);
  assert.deepEqual(stamp(first.html, parts).changed, []);
  const second = stampFaq(first.html);
  assert.deepEqual(second.changed, [1]);
  assert.match(second.html, /"text": "Smoke or flames\? Get out and call 911\..* on this page\. Otherwise, wait\."/);
});

test('a page and its JSON-LD with a different number of FAQ answers is an error', () => {
  const data = (...texts) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'FAQPage', mainEntity: texts.map((text) => ({ '@type': 'Question', name: 'Q', acceptedAnswer: { '@type': 'Answer', text } })) })}</script>`;
  const shown = (...texts) => texts.map((t) => `<div class="faq-a">${t}</div>`).join('');
  assert.deepEqual(stampFaq(shown('One.', 'Two.') + data('One.', 'Two.')).errors, []);
  assert.equal(stampFaq(shown('One.', 'Two.') + data('One.')).errors.length, 1); // a new question that Google wouldn't see
  assert.equal(stampFaq(shown('One.') + data('One.', 'Two.')).errors.length, 1); // an old answer that the page no longer gives
});

test('a part line that is left open, unknown or from another group is an error', () => {
  const guide = '<!-- guide cooling appliance="freezer" -->';
  assert.ok(stamp(`${guide}<!-- part power/stop -->`, parts).errors.length);
  assert.ok(stamp(`${guide}<!-- part power/nothing -->x<!-- /part -->`, parts).errors.length);
  assert.ok(stamp(`${guide}<!-- part gas/stop -->x<!-- /part -->`, parts).errors.length);
  assert.ok(stamp('<p>no guide line</p>', parts).errors.length);
});

test('a guide that loses one of its two marks is still a guide', () => {
  assert.ok(isGuide('<main><!-- guide cooling appliance="freezer" --><h1>x</h1>'));
  assert.ok(isGuide('<main><div class="art-start"></div>'));
  assert.ok(!isGuide('<main><h1>x</h1>'));
});
