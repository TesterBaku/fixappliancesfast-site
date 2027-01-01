# Shared wording for the symptom guides

A symptom guide is an article in `articles/` with the "art-start" layout. Its stop lines, food rules and
power-off steps are written once, here, and copied into every guide by a script.

| File | For |
|---|---|
| `power.html` | Smoke, burning smell, water, plugs and breakers, for anything that isn't an oven or a cooktop |
| `gas.html` | Gas leaks and pilot lights |
| `cooktop.html`, `oven.html` | Gas burners, and gas and electric ovens |
| `cooling.html` | Food, and proving that a built-in is off |
| `water.html` | Washers and dishwashers |
| `dryer.html`, `microwave.html` | Those two |
| `any.html` | Estimates, warranty, opening hours |
| `waiting.txt` | Guides that still have their old wording. The checks skip them. The file goes when the last one has moved |
| `rules.js` | The rules: what each one says, when it applies, its wording and its source |

## Change the wording

1. Change the part in its file here. Never change a marked copy in an article, because the next run overwrites it.
2. Run `npm run build:guides`. It rewrites every copy, then copies each FAQ answer into the page's JSON-LD.
3. Run `node test/guide-rules.js`, look at the changed articles, and commit them with the part.

`npm test` fails when a copy differs from its part, when the FAQ and its JSON-LD differ, when a step has
no rule beside it, and when a shared sentence, or a long one that is nearly the same, stands outside its part lines.

## Build a new guide

1. Right after `<main ...>`, name the group and the words that the parts need:

   ```html
   <!-- guide dishwasher appliance="dishwasher" -->
   ```

   The groups are in `scripts/lib/guide-parts.js`: cooling, cooktop, oven, dryer, washer, dishwasher, microwave.

2. Put a part wherever the guide needs one. What stands between the lines is filled in by the script:

   ```html
   <p class="art-stopline"><!-- part power/stop --><!-- /part --></p>
   <div class="faq-a"><!-- part power/stop where=" on this page" --><!-- /part --> Otherwise, ...</div>
   ```

   - The top of the page: `power/strip`, or `gas/lead` for gas.
   - Under every heading that the picker jumps to: the group's `stop` part.
   - In every FAQ answer and table row with a step: the rule first, then the step. A reader can land on one answer
     and see nothing else, and Google shows an answer on its own.
   - On a page with text already in place, `node scripts/build/sync-guide-parts.js --mark articles/<file>.html`
     puts the part lines around the copies it finds.

3. Give every `art-list` and `art-steps` list `role="list"`, the first cell of every table row `role="rowheader"`, and a
   three-column table the full set of table roles, as in `article-dacor-oven-not-heating-orange-county.html`.
4. Run `npm run build:guides`, then `node test/guide-rules.js`, and fix what it reports. If one guide breaks a
   rule, look for the same step in the rest of its group.
5. If a sentence has to say a shared rule in its own words, wrap it in `<!-- own -->...<!-- /own -->`.

## The next group: dryers, dishwashers, washers and microwaves

Their parts and rules are ready, and no guide uses them yet. Before the first page of each:

- **Dryer.** Say early whether the guide covers gas dryers. If it does, every section and answer needs `gas/stop` or
  `gas/if-leak` as well as `power/stop`, and nobody is told to move the dryer.
- **Dishwasher and washer.** `water/leak` and `water/hands-on` come before any hose, filter or pump. A dishwasher is
  often wired in, so its breaker is the only switch. No source has been read yet on hot water left in a washer or on
  forcing a locked door: read the maker's page before writing either.
- **Microwave.** `microwave/cover`, `microwave/door` and `microwave/fire` are all required. There is no repair step
  for the reader beyond the settings, the turntable and wiping it clean.

Each needs a "When to stop" section with the id `safety`, because `power/stop` links to it. Write that list as a part
in the group's file with the first guide, and reuse it in the rest.

## Move a guide that is waiting

Take its name off `waiting.txt` in the same change that gives it its guide line and its parts. `npm test` fails when a
guide has neither its guide line nor a place on that list, and when it has both.

## Add a rule

Add it to `rules.js` with its source, and add two samples to `test/guide-rules.test.js`: one that breaks it and one that
keeps it. Read the source page first. If a rule is ours, or stricter than its source, set `own: true`.

Try it on an older version: `git worktree add ../old <commit>`, then `node test/guide-rules.js --root ../old`.

## What the check can't see

It reads words, not meaning. It can't tell whether a claim is true, whether a source says it, whether a step fits the
model in front of the reader, whether two sections contradict each other, or whether something is missing that no rule
names. It sees that lists and tables have their screen-reader roles, but not layout or the size of a button. Every changed guide still needs a reader.
