'use strict';

/*
 * The safety rules for the symptom guides. This file is the list: what each rule says, when it
 * applies, the shared wording for it and where it was read. test/guide-rules.js runs it on every guide.
 *
 * How a rule is checked. A guide is read in units: each section, and each FAQ answer on its own,
 * because a reader can land on either one. Within a unit, each sentence is compared with `step`.
 *   step    a sentence that has the reader do something, or that the rule is about
 *   skip    sentences that only look like one (a warning, a report of what a maker says)
 *   before  has to stand earlier in the unit, or earlier in the same sentence
 *   after   has to follow in the same paragraph, list item or table row
 *   near    has to stand in the same paragraph, list item or table row
 *   inUnit  has to stand somewhere in the unit
 *   row     true: a table row is read as one sentence, and has to carry its own rule
 *   notLinks  words inside a link don't count as a step, because the rule stands where the link goes
 *   onlyUnits, exceptUnits   the units that the rule is for, by their words
 *   onlyRows  the rule is for table rows alone
 *   notFor  appliances that the rule skips, as the guide line names them
 *   never   wording that is always wrong
 * `own: true` marks a rule of ours that is stricter than its source, or has no official source.
 */

const SOCALGAS = ['SoCalGas: report a gas leak', 'https://www.socalgas.com/report-gas-leak'];
const SOCALGAS_SIGNS = ['SoCalGas: signs of a leak', 'https://www.socalgas.com/safety/safety-and-prevention/natural-gas-leak'];
const FOODSAFETY = ['FoodSafety.gov: food in a power cut', 'https://www.foodsafety.gov/food-safety-charts/food-safety-during-power-outage'];
const USDA = ['USDA: keeping food safe in an emergency', 'https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/keeping-food-safe-during'];
const CDC = ['CDC: electrical hazards', 'https://www.cdc.gov/natural-disasters/response/what-to-do-protect-yourself-from-electrical-hazards.html'];
const ESFI = ['ESFI: electricity and water', 'https://www.esfi.org/flood-electrical-safety-high-water-high-stakes/'];
const CPSC_WIRING = ['CPSC: home wiring hazards (518)', 'https://www.cpsc.gov/s3fs-public/518.pdf'];
const USFA_COOKING = ['U.S. Fire Administration: cooking fires', 'https://www.usfa.fema.gov/downloads/pdf/publications/cooking_fire_safety_flyer.pdf'];
const EDISON = ['Southern California Edison: resetting breakers', 'https://www.sce.com/outages-safety/outage-preparedness/outage-tips/resetting-breakers'];
const ge = (id, what) => [`GE Appliances: ${what}`, `https://products.geappliances.com/appliance/gea-support-search-content?contentId=${id}`];

const ELECTRIC = ['cooling', 'dryer', 'washer', 'dishwasher', 'microwave'];
const GAS = ['cooktop', 'oven'];

// The signs a reader has to know before any hands-on step, each as its own test, so a stop line that leaves one out is named.
const SIGNS = {
  'smoke or flames: get out, call 911': /smoke[^.?!]*[.?!:]?[^.?!]*(?:get out|leave)[^.?!]*911/i,
  'burning smell': /burning smell/i,
  sparks: /\bsparks\b/i,
  'water near the plug': /near the plug/i,
  'hot or scorched plug': /scorched plug/i,
  'tripped breaker: don\'t reset it': /(?:tripped|trips)[^.]*[.?:][^.]*don't (?:touch or )?reset/i,
};
const LEAK = {
  'smell, hear or suspect gas': /(?:smell(?:ed)?|hear|heard)[^.?!]*(?:hissing|hear|suspect)[^.?!]*|suspect a gas leak|any sign of gas/i,
  'leave, and call from outside': /(?:leave|touch nothing)[\s\S]{0,260}(?:from outside|911)/i,
};

const HANDS = /\b(?:unplug|plug it back in|switch(?:ing)? off (?:its|the) breaker|switch it (?:off|back on)|restore the power|vacuum|(?:clean|wash|wipe|brush|thaw|defrost|reset) (?:it|them|the)\b|clean coils|press (?:and hold |in )?(?:only )?the door switch|hold the door switch|held the door switch|lay towels|put towels|feel for air|clear the (?:vents|floor|space)|pull (?:it|a freestanding)|move (?:your best|the) bottles|leave the doors? open for)/i;
const NOT_A_STEP = /^we\b|\b(?:don't|never|we (?:replaced|clean|check|test)|a technician|you clean it|says?|only from a dry spot|only if that(?: is|'s) safe|if that's safe|instead|already|it cuts the power|why|should I|do your|does|can I|see (?:whether|how)|needs? cleaning|how to)\b/i;
const MOVE_FOOD = /\b(?:move|put|protect|pack)\b[^.?!]*\b(?:food|meat|milk|leftovers)\b/i;
const DISCARD = /above 40°F for more than 2 hours/i;

const KNOB = /\b(?:turn (?:the|that|every|each|its|all) knobs?|turn (?:it|them) to (?:off|hi|lite)|push (?:and turn )?(?:the|its) knob|try (?:the|one|a) burner|restore the power|unlock it|change the battery|lift off the grate|wipe the (?:tip|cap)|brush the|blot|clear a blocked|follow it once|cut the power|switch (?:the power|its breaker|off the breaker))/i;
const TRY_BURNER = /\btry (?:the|one|a|that) burner\b|\btry it once\b/i;
const TRY_OVEN = /\b(?:try bake|set bake again|then try (?:it|the oven)|switch the breaker off for|one restart|press CANCEL|hold (?:the lock|CANCEL)|start it again)\b/i;

module.exports = [
  // ── Gas ──────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'gas-leak',
    groups: GAS,
    says: 'Any sign of gas (a smell, hissing, or only a suspicion) means: touch nothing, leave, and call the gas company or 911 from outside.',
    when: 'Before every step at a gas appliance, in every section and every FAQ answer.',
    parts: ['gas/lead', 'gas/stop', 'gas/if-leak', 'gas/before-steps', 'gas/while-working', 'gas/any-point', 'gas/before-power'],
    sources: [SOCALGAS, SOCALGAS_SIGNS],
    step: new RegExp(`${KNOB.source}|${TRY_OVEN.source}|turn (?:it|the oven) off|allow a few hours`, 'i'),
    exceptUnits: /\bbake element (?:is|broken)\b|\bfailed element\b/i,
    skip: /\b(?:don't|never|says|a technician's|instead of|cuts the power|because (?:the|every))\b/i,
    before: LEAK,
  },
  {
    id: 'gas-leak-row',
    groups: ['cooktop'],
    says: 'A table row that has the reader try a burner, unlock the range or change its battery carries the gas rule itself.',
    when: 'Rows of a "what do you see" or "what happened" table. On a phone, the rule above the table is out of sight.',
    parts: ['gas/if-leak', 'gas/any-sign'],
    sources: [SOCALGAS, SOCALGAS_SIGNS],
    own: true,
    row: true,
    onlyRows: true,
    step: new RegExp(`${TRY_BURNER.source}|unlock it|battery[\\s\\S]*change (?:it|the battery)|follow (?:the|it)[^.]*(?:checklist|once)`, 'i'),
    before: { 'the gas rule in the same row': /\b(?:smell|sign of) gas\b/i },
  },
  {
    id: 'gas-not-only-smell',
    groups: GAS,
    says: 'Never send the reader to check for gas, and never let "no smell" count as safe.',
    when: 'Everywhere.',
    parts: ['gas/before-power'],
    sources: [SOCALGAS_SIGNS],
    never: /\bcheck for gas\b|\blook for a gas leak\b|\blisten for hissing\b|\b(?:if|when) (?:you )?(?:don't|do not|can't) smell gas\b|(?<!even with )\bno (?:gas )?smell\b/i,
  },
  {
    id: 'gas-both-outcomes',
    groups: ['cooktop'],
    says: 'A failed test has two outcomes, and gas comes first: with any sign of gas, don\'t touch the knob, leave. With none, knob to Off.',
    when: 'Every step that tries a burner.',
    parts: ['gas/did-not-light'],
    sources: [SOCALGAS],
    own: true,
    never: /(?:doesn't|hasn't|didn't)(?: light| lit| catch| caught)?(?: within a few seconds| after \d+ seconds)?,? (?:turn (?:it|the knob) (?:back )?to off)/i,
  },
  {
    id: 'gas-one-try',
    groups: ['cooktop'],
    says: 'One try, after the cause is fixed. Then the knob stays at Off and a technician comes.',
    when: 'Every step that tries a burner.',
    parts: ['gas/did-not-light'],
    sources: [ge(17827, 'slow, no or clicking ignition')],
    own: true,
    step: TRY_BURNER,
    skip: /\b(?:don't|never|unless a row below)\b/i,
    near: { 'once': /\bonce\b/i, 'what to do if it fails': /\b(?:doesn't|hasn't|don't try)\b/i },
  },
  {
    id: 'gas-lit-clicks',
    groups: ['cooktop'],
    says: 'A lit burner that keeps clicking goes to a technician, not to the checklist and a relight. A brand guide may give a check that its maker gives, as Wolf does.',
    when: 'The row or item for a burner that is lit and clicks.',
    parts: ['cooktop/lit-clicks'],
    sources: [ge(16920, 'how its igniters spark'), ['Thermador: troubleshooting', 'https://www.thermador.com/us/support/gas-cooktops/troubleshooting'], ['Wolf: burners that click', 'https://www.subzero-wolf.com/assistance/answers/wolf/common/gas-surface-burner-clicking']],
    row: true,
    never: /lit burner keeps clicking[^|]*\|.*\bchecklist\b/i,
  },
  {
    id: 'gas-lock',
    groups: ['cooktop'],
    says: 'A lock is checked against the maker\'s guide before it is blamed. On many GE gas ranges it covers only the oven, so the burner is silent for another reason.',
    when: 'Every step that unlocks a range because a burner is silent.',
    parts: ['cooktop/lock'],
    sources: [ge(18406, 'what its lock covers')],
    step: /\bunlock it\b/i,
    skip: /before you turn a knob/i,
    near: { 'what the lock covers': /\block covers\b/i },
  },
  {
    id: 'gas-cap',
    groups: ['cooktop'],
    says: 'A burner cap that doesn\'t lift off by hand stays on. Some caps screw in.',
    when: 'Every step that lifts off a cap.',
    parts: ['cooktop/cap-stuck'],
    sources: [['Wolf: burners that click', 'https://www.subzero-wolf.com/assistance/answers/wolf/common/gas-surface-burner-clicking']],
    step: /\blift off the grate and (?:the )?(?:burner )?cap\b/i,
    near: { 'what to do if it doesn\'t lift': /doesn't lift off by hand/i },
  },
  {
    id: 'gas-pilot',
    groups: GAS,
    says: 'A pilot that has gone out is treated as a gas leak, and that stands before any step that turns a knob.',
    when: 'A section that mentions a pilot light.',
    parts: ['gas/pilot-out', 'oven/pilot-out'],
    sources: [['GE: an older range guide, page 6', 'https://www.geappliances.com/content/older-pdfs/49-89553.PDF'], ge(18968, 'an oven pilot that goes out')],
    own: true,
    onlyUnits: /pilot[^.]*(?:gone|goes|went) out/i,
    step: /\b(?:turn (?:the|that|every|each|its|all) knobs?|turn (?:it|the gas oven) off|try (?:the|one|a) burner)\b/i,
    skip: /\b(?:don't|never|when you turn)\b/i,
    before: { 'the pilot rule': /pilot[\s\S]{0,40}(?:gone|goes|went) out[\s\S]{0,300}(?:gas leak|call your gas company)/i },
  },
  {
    id: 'gas-no-flame-by-hand',
    groups: GAS,
    says: 'Never light a burner or an oven by hand. Some makers allow a match on a top burner in a power cut. We suggest waiting for the power.',
    when: 'Wherever a match or lighter is mentioned.',
    parts: [],
    sources: [ge(19226, 'burners in a power cut'), SOCALGAS],
    own: true,
    step: /\ba (?:lighted )?match\b|\blighter\b/i,
    skip: /^(?:can|should|is) /i,
    inUnit: { 'don\'t light it by hand': /\b(?:don't|never|not|no\.)\b[^.]*\b(?:match|lighter|by hand|suggest waiting)\b|\bnot when it\b|^no\b|\? no\./i },
  },
  {
    id: 'gas-can-flow',
    groups: GAS,
    says: 'Say that gas "can" keep flowing from a burner that hasn\'t lit. It depends on the range.',
    when: 'Everywhere.',
    parts: ['cooktop/no-knob'],
    sources: [],
    own: true,
    never: /\bgas keeps flowing\b/i,
  },
  {
    id: 'gas-rule-in-words',
    groups: GAS,
    says: 'A table row repeats the gas rule in words. "Leave as above" points to something the reader can\'t see.',
    when: 'Tables.',
    parts: ['gas/any-sign'],
    sources: [],
    own: true,
    onlyRows: true,
    never: /\bleave as above\b/i,
  },
  {
    id: 'gas-yellow-flame',
    groups: ['cooktop'],
    says: 'A mostly yellow flame goes to a technician, not to the cleaning steps.',
    when: 'Wherever a yellow flame is mentioned.',
    parts: [],
    sources: [ge(22102, 'what needs service')],
    step: /\bmostly yellow\b/i,
    near: { 'off, and a technician': /\b(?:off|call)\b/i },
  },
  {
    id: 'gas-yellow-co',
    groups: ['cooktop'],
    says: 'A mostly yellow flame can be a sign of carbon monoxide. If anyone feels dizzy or sick, everyone gets out and calls 911.',
    when: 'Wherever a yellow flame is mentioned.',
    parts: ['cooktop/yellow-flame'],
    sources: [['SoCalGas: carbon monoxide', 'https://www.socalgas.com/CarbonMonoxide']],
    step: /\bmostly yellow\b/i,
    near: { 'carbon monoxide, and 911': /carbon monoxide[\s\S]*911/i },
  },
  {
    id: 'gas-yellow-first',
    groups: ['cooktop'],
    says: 'Where a section covers both, the yellow flame comes before the cleaning steps.',
    when: 'A section that sends the reader to the checklist and mentions a yellow flame.',
    parts: [],
    sources: [ge(22102, 'what needs service')],
    own: true,
    onlyUnits: /\bmostly yellow\b/i,
    exceptUnits: /\bdon't start if\b|\bcause\b/i,
    step: /\bfollow the\b[^.]*\bchecklist\b/i,
    before: { 'what to do about a mostly yellow flame': /\bmostly yellow\b/i },
  },
  {
    id: 'gas-finish',
    groups: ['cooktop'],
    says: 'A test that works ends with the knob at Off.',
    when: 'The "it works" row or line after a burner test.',
    parts: ['cooktop/done'],
    sources: [],
    own: true,
    step: /\byou're done\b/i,
    near: { 'turn it off when you finish': /\boff\b/i },
  },
  {
    id: 'gas-wet-controls',
    groups: ['cooktop'],
    says: 'Water behind the knobs or in the controls: breaker off and a technician. Drying at home isn\'t enough, because nobody can see inside.',
    when: 'Wherever water or cleaner behind a knob is mentioned.',
    parts: ['cooktop/dont-start', 'cooktop/dry'],
    sources: [CDC],
    step: /\b(?:water|cleaner)[^.]*\b(?:behind (?:the|a) knobs?|into the controls)/i,
    skip: /\bnothing ran\b|\bdon't spray\b/i,
    near: { 'power off': /\b(?:breaker|power)\b[^.]*\boff\b|\bswitch off\b|\bleave the (?:power|breaker) off\b/i, 'a technician': /\bcall\b/i },
  },
  {
    id: 'oven-before-try',
    groups: ['oven'],
    says: 'Before any setting, restart or try: a tripped breaker stays off, and smoke, sparks or a burning smell stop it.',
    when: 'Every step that sets, restarts or tries an oven.',
    parts: ['oven/stop', 'oven/breaker', 'oven/element'],
    sources: [USFA_COOKING, CPSC_WIRING, EDISON],
    step: TRY_OVEN,
    skip: /\b(?:don't|never)\b/i,
    before: {
      'smoke or flames: get out, call 911': SIGNS['smoke or flames: get out, call 911'],
      'burning smell': /burning smell/i,
      sparks: /\bsparks\b/i,
      'tripped breaker': /breaker(?: has|n't| hasn't)? (?:tripped|trips)|has the breaker tripped|not tripped/i,
    },
  },
  {
    id: 'oven-after-try',
    groups: ['oven'],
    says: 'Each "try bake" is done once, and says what ends it: any warning sign, or no heat after 10 minutes.',
    when: 'Every step that tries an oven.',
    parts: ['oven/trying', 'oven/not-warm'],
    sources: [],
    own: true,
    step: /\btry bake\b/i,
    skip: /\b(?:don't|never)\b/i,
    inUnit: { 'what to do on a warning sign': /while you try it/i, 'once': /\bonce\b/i },
  },

  // ── Smoke, power and water ───────────────────────────────────────────────────────────────────
  {
    id: 'power-stop',
    groups: ELECTRIC,
    says: 'Smoke or flames: get out, call 911. Burning smell, sparks, water near the plug, or a hot or scorched plug: don\'t touch it. Tripped breaker: don\'t reset it.',
    when: 'Before every hands-on step, in every section and every FAQ answer.',
    parts: ['power/strip', 'power/stop', 'power/before-start', 'cooling/signs'],
    sources: [USFA_COOKING, CDC, ESFI, CPSC_WIRING, EDISON],
    step: HANDS,
    skip: NOT_A_STEP,
    before: SIGNS,
  },
  {
    id: 'power-smoke',
    groups: [...ELECTRIC, ...GAS],
    says: 'Smoke or flames always means out of the house and 911. Never "don\'t touch it", and never a repair call.',
    when: 'Wherever smoke is named as a sign.',
    parts: ['power/stop', 'cooktop/stop', 'oven/stop'],
    sources: [USFA_COOKING],
    never: /\bwith smoke,[^.]*don't touch\b/i,
  },
  {
    id: 'power-built-in',
    groups: ['cooling'],
    says: 'Before work on a built-in: breaker off with the door open, and see the light go out. If you can\'t tell, stop.',
    when: 'Every step that switches off a breaker so that the reader can work on the appliance.',
    parts: ['cooling/built-in', 'cooling/hands-on'],
    sources: [ge(16266, 'cleaning condenser coils')],
    own: true,
    step: /\b(?:switch(?:ing)? off (?:its|the) breaker|switch it off with the door open|cut the power)\b/i,
    skip: /\b(?:only (?:if|from)|if that's safe|safely|don't|know how)\b/i,
    near: { 'see the light go out': /\b(?:lights?|display)(?: or display)? (?:goes?|go|has gone|is) (?:out|dark|off)\b|\bit go(?:es)? out\b/i, 'stop if you can\'t tell': /\bcan't tell\b|\bdon't know which breaker\b|\bsee the (?:inside )?light go out\b/i },
  },
  {
    id: 'power-restore',
    groups: ['cooling', 'washer', 'dishwasher'],
    says: 'Power goes back on only when the floor, plug and outlet are dry. If the breaker trips or the lights stay off, leave it off.',
    when: 'After cleaning or thawing.',
    parts: ['power/restore'],
    sources: [CDC, EDISON],
    step: /\brestore the power\b/i,
    skip: /\b(?:hours after you|until|don't)\b/i,
    inUnit: { 'dry first': /\b(?:floor, plug and outlet|plug and outlet|floor)\b[^.]*\bdry\b/i },
  },
  {
    id: 'power-gloves',
    groups: ['cooling'],
    says: 'Coils are cleaned with the power off and gloves on, because the fins are sharp.',
    when: 'Every mention of the reader cleaning the coils.',
    parts: [],
    sources: [ge(16266, 'cleaning condenser coils')],
    step: /\b(?:vacuum|brush|clean|wash)\b[^.]*\b(?:coils?|them|fins|condenser)\b|\bvacuum it\b/i,
    skip: /\b(?:don't|never|whether|need|needs|usually|says|we |isn't|models|how|hasn't|if (?:cleaning|it)|technician|you clean it|unlikely|every|cost|clean them safely)\b|[\"“]Vacuum/i,
    notLinks: true,
    inUnit: { 'power off': /\b(?:power off|unplug|cut(?:ting)? the power|breaker)\b/i, gloves: /\bgloves\b/i },
  },

  // ── Food ─────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'food-discard',
    groups: ['cooling'],
    says: 'Throw out perishable food that has been above 40°F for more than 2 hours, or if you can\'t tell how long.',
    when: 'Wherever the guide tells the reader to move food.',
    parts: ['cooling/food-fridge', 'cooling/food-freezer', 'cooling/discard', 'cooling/check-food'],
    sources: [FOODSAFETY, USDA],
    step: MOVE_FOOD,
    skip: /\b(?:don't|unless you are|somewhere cold and call us|a few items|away from|go to)\b/i,
    inUnit: { 'more than 2 hours above 40°F': /above 40°F for more than 2 hours|\(what to keep\)/i, 'or if you can\'t tell': /can't tell how long|\(what to keep\)/i },
  },
  {
    id: 'food-safe-to-touch',
    groups: ['cooling'],
    says: 'Food is moved only if the appliance is safe to touch.',
    when: 'Wherever the guide tells the reader to move food.',
    parts: ['cooling/food-fridge', 'cooling/food-freezer', 'cooling/leave-food'],
    sources: [CDC],
    own: true,
    step: MOVE_FOOD,
    skip: /\b(?:don't|unless you are|somewhere cold and call us|a few items|away from|go to)\b/i,
    before: { 'safe to touch, or the signs ruled out': /\bsafe to (?:touch|approach)\b|\bnone of (?:these|the) (?:signs|warning signs)\b|\bno warning sign\b|don't touch the/i },
  },
  {
    id: 'food-while-waiting',
    groups: ['cooling'],
    says: 'While the reader waits for it to cool, perishable food stays at 40°F or below.',
    when: 'Every wait of 12 hours or more.',
    parts: [],
    sources: [USDA],
    step: /\b(?:allow|give it|wait|within) (?:another |about |up to )?(?:12|24|28|48|a full day)\b/i,
    skip: /\b(?:don't|says|lay towels|never|one step warmer)\b/i,
    notFor: ['wine cooler'],
    inUnit: { 'food at 40°F or below meanwhile': /\b(?:food|milk|meat|cooler)\b[^.]*\b40°F\b|\b40°F or below\b/i },
  },
  {
    id: 'food-power-cut',
    groups: ['cooling'],
    says: 'Without power, a closed refrigerator keeps food safe for up to 4 hours. A full freezer keeps it for about 48, a half-full one for about 24.',
    when: 'Wherever a power cut is the reason that it is warm.',
    notFor: ['wine cooler'],
    parts: ['cooling/power-cut'],
    sources: [FOODSAFETY, USDA],
    step: /\bpower (?:cut|outage)\b|\bwhole house\b/i,
    skip: /\b(?:after a power cut|restarted|surge|may have left|often|flashing|settings?|more on food)\b|\?$/i,
    inUnit: { 'the 4-hour limit, or a link to it': /\b4 hours\b|when to throw it out|what to keep|which food|food times/i },
  },
  {
    id: 'food-by-thermometer',
    groups: ['cooling'],
    says: 'Food limits go by a thermometer, never by touch. Food at 45°F still feels cold.',
    when: 'Every test of whether food is warm.',
    parts: ['cooling/food-fridge-note', 'cooling/check-food'],
    sources: [USDA],
    step: /\bfood (?:already )?feels? warm\b/i,
    near: { 'above 40°F': /40°F/i },
  },
  {
    id: 'food-limits-in-stop',
    groups: ['cooling'],
    says: 'The "When to stop" section has the 2-hour rule, and a thermometer to go by.',
    when: 'Every cooling guide.',
    parts: ['cooling/check-food', 'cooling/power-cut'],
    sources: [FOODSAFETY, USDA],
    section: 'safety',
    inSection: { 'more than 2 hours above 40°F': DISCARD, 'a thermometer': /\bthermometer\b/i },
  },
  {
    id: 'cooling-fan-rest',
    groups: ['cooling'],
    says: 'A silent fan may be resting. Wait half an hour and listen again before you call it failed.',
    when: 'Every check that listens or feels for a fan.',
    parts: ['cooling/fan-rest'],
    sources: [['Whirlpool: normal sounds', 'https://producthelp.whirlpool.com/Refrigeration/Full-Size_Refrigerators/Product_Info/Product_Assistance/Refrigerator_Normal_Sounds_and_Noises']],
    own: true,
    step: /\b(?:listen|feel)\b[^.]*\b(?:fan|air)\b/i,
    skip: /\b(?:don't|without reaching|a few things are fine|rests|tell us)\b/i,
    inUnit: { 'wait half an hour': /\bhalf an hour\b|\b30 minutes\b/i },
  },

  // ── Washers, dishwashers, dryers and microwaves ──────────────────────────────────────────────
  {
    id: 'water-leak',
    groups: ['washer', 'dishwasher'],
    says: 'Water on the floor: stay out of it, breaker off from a dry spot, then close the valve. Never unplug while standing in water.',
    when: 'Every step about a leak, a hose, a filter or a pump.',
    parts: ['water/leak', 'water/hands-on', 'water/valve'],
    sources: [ge(17532, 'leaking front load washer'), ge(19675, 'washer shut-off valves'), ge(22259, 'dishwasher shut-off valve'), ['Whirlpool: leaking dishwasher', 'https://producthelp.whirlpool.com/Dishwashers/Product_Info/Dishwasher_Product_Assistance/Dishwasher_Leaking_Troubleshooting_Guide'], ESFI],
    step: /\b(?:hoses?|filter|pump|spray arm|drain)\b/i,
    skip: /\b(?:don't|never|a technician|we )\b|\?$/i,
    needsStep: /\b(?:clean|remove|take out|open|check|tighten|lift out|twist|unscrew|straighten)\b/i,
    before: { 'power off': /\b(?:unplug|breaker)\b/i, 'water off': /\bvalve\b/i },
  },
  {
    id: 'dryer-unplug',
    groups: ['dryer'],
    says: 'Unplug before work on the vent or behind the dryer, and don\'t move a gas dryer.',
    when: 'Every step at the back of a dryer.',
    parts: ['dryer/unplug'],
    sources: [['CPSC: gas connectors', 'https://www.cpsc.gov/Newsroom/News-Releases/1997/CPSC-Warns-About-Dangerous-Flexible-Gas-Connectors-Used-on-Home-Appliances']],
    step: /\b(?:clean|check|disconnect|vacuum|straighten|clear)\b[^.]*\b(?:vent|duct|behind)\b/i,
    skip: /\b(?:don't|never|a technician|we |flap|outside opens)\b|\?$/i,
    before: { 'unplugged': /\bunplug\b/i, 'gas dryer stays put': /\bgas dryer\b/i },
  },
  {
    id: 'dryer-gas-leak',
    groups: ['dryer'],
    says: 'A guide that a gas dryer owner may read has the gas rule.',
    when: 'Every dryer guide that mentions gas.',
    parts: ['gas/stop', 'gas/if-leak'],
    sources: [SOCALGAS, ['Whirlpool: gas dryer manual', 'https://www.whirlpool.com/content/dam/global/documents/202311/owners-manual-w11686635-revA.pdf']],
    onlyUnits: /\bgas dryers?\b/i,
    step: HANDS,
    skip: NOT_A_STEP,
    before: LEAK,
  },
  {
    id: 'dryer-lint',
    groups: ['dryer'],
    says: 'Lint filter cleaned before and after each load, never run without it, and the outdoor flap opens.',
    when: 'Every dryer guide, once.',
    parts: ['dryer/lint', 'dryer/vent'],
    sources: [['U.S. Fire Administration: clothes dryers', 'https://www.usfa.fema.gov/downloads/pdf/publications/clothes_dryer_fire_safety_flyer.pdf']],
    page: { 'the lint filter': /\blint (?:filter|screen)\b/i, 'the vent': /\bvent\b/i },
  },
  {
    id: 'microwave-cover',
    groups: ['microwave'],
    says: 'The cover stays on. A part inside holds a high-voltage charge even when unplugged.',
    when: 'Every microwave guide.',
    parts: ['microwave/cover'],
    sources: [ge(16774, 'microwave repairs')],
    page: { 'never take the cover off': /\b(?:never|don't)\b[^.]*\b(?:cover|case|cabinet)\b/i, 'high voltage': /\bhigh[- ]voltage\b/i },
  },
  {
    id: 'microwave-door',
    groups: ['microwave'],
    says: 'Don\'t use it with a door that is bent, damaged or doesn\'t close, or if it runs with the door open.',
    when: 'Every microwave guide.',
    parts: ['microwave/door'],
    sources: [['FDA: microwave ovens', 'https://www.fda.gov/radiation-emitting-products/resources-you-radiation-emitting-products/microwave-ovens']],
    page: { 'a damaged door': /\bdon't (?:use|run)\b[^.]*\bdoor\b/i },
  },
  {
    id: 'microwave-fire',
    groups: ['microwave'],
    says: 'Fire inside: turn it off and keep the door shut until it is out.',
    when: 'Every microwave guide.',
    parts: ['microwave/fire'],
    sources: [['U.S. Fire Administration: microwave fires', 'https://www.usfa.fema.gov/gallery/pictographs/pictograph36.html']],
    page: { 'door shut in a fire': /\bfire\b[\s\S]{0,120}\bdoor shut\b/i },
  },
];
