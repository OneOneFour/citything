# Stage 1: the round economy

Read `docs/plan-game-first.md` first (sections 3, 4 and 6 especially). This document is the task list for stage 1 and is meant to be enough, with the plan, to do the work with no other context.

**Goal.** Replace the minute-level, day-based economy with one that counts rounds: every household, business and home building is reviewed once per round from a queue. Cut the economy down to the "keep" and "simplify" columns of the plan's section 4. Give the outside world gateways with wide price bands.

**Not in this stage.** Moving people on the map (stage 2). Any new player tool (stage 3). Any tuning to make a town stay steady with nobody playing.

**Starting point.** Branch `game-first` from the tip of `phase2-people` (the code at tag `before-game-first-2026-12-18` plus the plan documents).

---

## Already decided by the owner (18 Dec 2026)

Don't ask these again; build them. The plan's appendix "Who decided what" has the full list.

- A round keeps the old day's amounts; prices, wages, hiring and openings adjust about 5× faster (the "Rates" list below).
- The town's pull on outside prices (`world.depth`, `tradePull`) is removed.
- Travel affects four things: choosing, contentment, lateness, freight. A jam may move costs and prices.
- Local haulage is a service bought per truckload at one flat price from the outside world; nobody owns a truck; it is not priced by distance.
- An outside landlord spends on a building only what that building has earned.
- Households can't buy at a gateway.
- Also removed: production through opening hours, the import lead time, the named "shopper" and "fits nowhere" choices.
- Scale: about 5,000 people in practice, able to reach about 100,000. A stage that misses its scale figure stops and goes to the owner.

## Questions to ask the owner before starting

1. **Gateway numbers.** Approve or change the starting numbers in "Gateways" below: haulage per unit at the gateway, truck loads, trucks per round, and the price of a truckload of local haulage ($2.40).
2. **Attitudes drifting over time** (`updateCulture` in `src/engine/town.js`, run about every 7 days today). Recommendation: keep it unchanged, every 7 rounds.
3. **The remaining design choices in the plan's appendix "Who decided what"** that this stage builds: the queue in its restrained form (one thread, no queue-jumping, wages collected at the household's own review, four parts in a fixed order), and the replacements for the removed rules (one wage rule, one price rule, a fixed stock target, one condition per building). Read them to the owner and confirm each, or note the change.

---

## Design

### The round and the queue (`src/engine/round.js`, new)
- `town.round` counts rounds from 0. It replaces `town.day` and `town.clock`.
- The agents to review are: every household, every open business, every home building, and the town itself.
- At the start of a round the queue is built in four parts, always in this order:
  1. open businesses, in supply-chain order: a business goes after every business that makes something it uses. The order comes from the recipes, worked out once (a good made from nothing local is step 0, a good made from it is step 1, and so on; two goods that need each other are ordered by name). Businesses on the same step are sorted by a hash of (id, round number, town seed);
  2. home buildings, by id;
  3. households, sorted by a hash of (id, round number, town seed), so none is always first at the shops;
  4. the town.
- Why parts and not one shuffle: a business's output is on sale from its review until its next one. In parts, every household shops exactly once in that time, and a business buying from another finds this round's output. In one shuffle a shop could meet no households in one round and all of them twice in the next.
- An agent that has gone by the time its turn comes (a household that left, a business that closed) is skipped.
- Headless, a new round starts as soon as the queue empties. On the page (stage 2) a round always lasts `economy.roundStreetMinutes`, however few agents there are.
- `runReviews(town, count)` runs the next `count` reviews, starting a new round when the queue is empty. `runRound(town)` runs to the end of the current round. Both must give the same town for the same total.
- An agent created mid-round (a newcomer, a new business) joins the queue from the next round.

### What each review does
Each is one function in its own file under `src/engine/economy/`. The steps are in order.

**Household** (`household-review.js`):
1. Fold travel messages into the household's smoothed travel minutes (see "Travel").
2. Collect one round's wage for each working member from their employer. The employer's cash may go below zero.
3. Pay rent to the home's owner (whole rounds only; a household that can't pay moves or leaves, never owes).
4. Draw this round's wants in whole units (keep `drawPersonWants` in `needs.js`: a want of 0.5 is a 50% chance of 1).
5. Plan and buy: power and water, then the planner (must-meet needs the cheapest way, then upgrades), buying from sellers' units on sale in town. A gateway is not a shop: households can't buy there. A sold-out seller means the next option; count the turned-away customer on the seller.
6. Score needs, wellbeing and contentment for the round. Long trips lower contentment a little (keep today's travel part of contentment, fed by the smoothed travel minutes; waits are gone).
7. Decide: look for work or a better job; move home; leave town.

**Business** (`business-review.js`):
1. Close the books on the round just ended: units sold, customers turned away, profit; update the moving averages. Unsold services are lost; unsold goods stay in stock. Inputs bought and not yet used count as stock at cost, not as a cost of the round (without this a business that stocks up looks loss-making and lays off staff). A line that can export then sells what the town left unsold to a gateway at the export price, while that price covers a unit's inputs (today's rule, in `exportOutput`): as many truckloads as the gateway has left this round, the exporter paying local haulage. The rest stays in stock.
2. Set each line's price and wage (one rule each; see the plan's section 4).
3. Hire or lay off; pause or resume a line.
4. Buy inputs for the coming round: each line's planned use, plus a top-up to its `stockRounds` target, from the best-value source (a local seller's stock, or a gateway). What arrives = ordered × the delivery share from "Travel"; the buyer pays now for what arrives, plus local haulage (one flat price per truckload, bought from the outside world), and units that didn't get through stay with the seller.
5. Make the round's output from staff, inputs and caps: staff × their speed × the lateness factor from "Travel". Goods go into stock; services are on sale until the next review.
6. Pay dividends; while in debt, roll the chance of closing.

**Home building** (`home-review.js`):
1. The owner pays upkeep for the building if it has the cash. Unpaid upkeep lowers the building's one condition figure.
2. Condition below the thresholds drops the building's quality a level.
3. An owner with the cash repairs when condition is below a threshold. For an outside owner, "the cash" is what that building has earned: each outside-owned building keeps one balance (rent collected less upkeep and repairs paid), shown on its card, and its owner spends no more than that on it. So a full block is kept up and an empty one runs down.
4. Set the rent.

**Town** (`town-review.js`):
1. Drift outside prices; maybe start a world event.
2. Newcomers arrive for open jobs with a free home.
3. New businesses open by the existing entry rules.
4. Record history. Run the money check.

### Travel (`src/engine/economy/travel.js`, new)
- A **travel message** is `{kind, who, from, to, purpose, minutes, gotThrough}`, where `kind` is `'trip'` or `'delivery'`. Messages are appended to `town.travelInbox[agentId]`.
- A review folds its inbox into smoothed figures kept on the agent, then empties it. Each message moves its figure by `figure + share × (reading − figure)` (a new setting, `travel.smoothingShare`, start at 0.3). A reading equal to the figure therefore leaves it exactly unchanged; stage 2's fingerprint test relies on that.
- The economy reads travel only through this file: `tripMinutes(town, household, placeId)`, `commuteMinutes(town, person)`, `deliveryShare(town, sellerId, buyerId)`, `deliveryMinutes(town, sellerId, buyerId)`. The last is for cards only: haulage is a flat price, so no rule reads delivery minutes.
- With no messages yet, each falls back to a free-flow estimate. The estimate is a function handed to the economy by `town.js` (which may import `world/routes.js`, and hands over its `walkMinutes`); the economy must not import the world or traffic engines. The synthetic towns of the speed measure hand over a straight-line estimate instead, because the route code keeps a whole-map array per destination and that is too big for them until stage 2 replaces it (plan, section 3.6, rule 4).
- In this stage no messages are written, so every figure is the free-flow one and every delivery share is 1.
- **Unreachable.** If the free-flow estimate finds no route, the place is unreachable: it is not an option for shopping, a worker there adds nothing, and its delivery share is 0. This needs no messages, so it works headless; stage 3's cut-off buildings rely on it.

### The trip table (`src/engine/economy/trip-table.js`, new)
- `town.tripTable.people[personId] = {home, work: {place, line, hours}, visits: [{place, purpose, perRound}]}`.
- `town.tripTable.freight[businessId] = [{from, to, good, unitsPerRound}]`: that business's deliveries in and its exports out, averaged over its last few rounds.
- Each review writes its own rows: a household's review writes its members' rows after its decisions (step 7), and a business's review writes its freight rows after buying inputs (step 4). `leaveTown` and `closeBusiness` remove theirs. Nothing rebuilds the whole table, which keeps to the rule that no review scans every agent.
- Data only in this stage; stage 2 reads it.

### Gateways (`src/engine/economy/market.js`, rewritten)
- Each road that crosses the edge of the town's land is a gateway, one per road however wide (today the edge is the map's edge; plan, section 3.6). A town's gateways are listed in `config/town.jsonc`; defaults are in `config/economy.jsonc` under `world.gateways`.
- Starting numbers (first guesses, as plain numbers per good):

| Good | Outside price (Standard) | Haulage per unit | Import / export price | Truck load |
|---|---|---|---|---|
| Produce | $3.50 a basket | $1.20 | $4.70 / $2.30 | 100 |
| Groceries (import only) | $9 a bag | $2.50 | $11.50 | 60 |
| Timber | $13 a log | $4 | $17 / $9 | 30 |
| Furniture | $230 a piece | $45 | $275 / $185 | 8 |
| Oil | $30 a barrel | $7 | $37 / $23 | 20 |

- A gateway moves at most `trucksPerRound` truckloads a round, imports and exports together (start at 8). Orders past that are not filled this round.
- Power and water still come through the network from outside at the outside price plus a fixed premium; they don't use trucks.
- **Local haulage** is a new service good (unit: truckload; never stored), sold by the outside world at `world.localHaulagePrice` (start at $2.40). Every delivery between two businesses, or between a business and a gateway, buys `ceil(units ÷ truck load)` truckloads of it, whatever the distance. A truck load is a property of the good (the table above), the same inside town as through a gateway. A local business may sell it one day (plan, Later).
- Only businesses trade through a gateway.
- Remove `world.haulage` (the flat 10%), and `world.depth` with `tradePull`.

### Config changes
- **`config/settings.jsonc`:** delete the `clock`, `deliveries`, `events`, `stock.cover`, `homes.outsideOwner`, `migration.reservation` blocks, and the wage `raises` block. For each "REBALANCE PROTOTYPE" switch: if it is switched on and the plan doesn't remove its rule by name, keep the behaviour and delete only the switch; if it is off, delete its code. Switched on today and kept: first offers and the floor on pay cuts anchored to the median wage (`startAnchor: "median"`), and the leaving curve (`leaving.shape: "power"`). The owner chose both on 17 Dec. Rename keys ending in `Days` or starting with `daily` to rounds. Add `economy.roundStreetMinutes: 120`.
- **Rates.** Starting values, about five times faster than before: `pricing.step` 0.003 → 0.015; `pricing.averagingDays` 30 → 8 rounds; `hiring.dailyChance` 0.05 → 0.25; `layoffs.dailyChance` 0.04 → 0.2; `entry.dailyChance` 0.015 → 0.08; `wages.raiseAfterVacantDays` 5 → 2; `wages.cutEveryDays` 30 → 6; `migration.leaving.graceDays` 30 → 8. These are first guesses, not targets.
- **`config/behaviour.jsonc`:** keep only `activities` (each with `for`, `stayMinutes`, `window`) and `work.arriveEarlyMinutes`. Delete the rest.
- **`config/buildings/*.jsonc`:** homes lose `pantry`; each home type gets one `upkeep`, `buildCost` and `repairCost` per building quality. Each production line gets `stockRounds` (start at 2).
- **`config/needs.jsonc`:** `"per": "day"` becomes `"per": "round"`; `"week"` becomes 7 rounds.

---

## Tasks

Do them in order. Tasks 3–6 can't run a whole town until task 7 joins them, so test each with small hand-built towns.

1. **(lead) Branch and skeleton.** Read the plan's section 11 (what happens to each existing file). Create `game-first` from `phase2-people`. Run `npm test` and `npm run smoke` first and note the result, so the starting point is known. Add `src/engine/round.js` with the queue and four empty review functions. Add `tests/round.js`: the queue's order is repeatable; `runReviews` in chunks equals `runRound`.
2. **(lead) Travel and trip-table shapes.** Add `economy/travel.js` and `economy/trip-table.js` with the functions above and tests for folding messages and the free-flow fallback.
3. **Household review.** Build `household-review.js` from the reusable parts of `households.js`, `shopping.js` and `needs.js`.
   - Reuse: `drawPersonWants`, `personAmounts`, `scoreMetNeed`, `wellbeingParts` (`needs.js`); `shopOptions`, `shoppingBudget`, `planShopping`, `buyOption` (`shopping.js`); `lookForWork`, `takeJob`, `moveHome`, `leaveTown`, `reconsiderShops`, `reconsiderJob`, `reconsiderHome` (`households.js`); `choose`, `appeal` (`choice.js`).
   - Drop: everything about pantries, stockpiles, errands, re-plans, reservation wages and sleeping rough.
   - The commit `63c66b2` versions of `shopping.js` (853 lines) and `households.js` (328 lines) show the simple shape.
4. **Business review.** Build `business-review.js` from `business.js`, `production.js` and `pricing.js`.
   - Reuse: `setPrice`, `unitCost`, `expectedProfit` (`pricing.js`); `considerHiring`, `considerLayoff`, `considerClosing`, `pauseLine`, `considerResuming`, `closeBusiness`, `openBusiness` (`business.js`); `fillIngredients`, `buyRecipe`, `settleUtilities`, `exportOutput` (`production.js`); all of `inventory.js`.
   - Drop: `considerRaise`, `staffHardToReplace`, `livingWageFloor`, poaching, `making.js` (production through hours), `deliveries.js`, `cover.js`.
   - Carry over before deleting: `deliveries.js` holds the rule that a starting town's lines begin part stocked with their inputs. Keep it, in rounds: each line of a starting town begins with its `stockRounds` of inputs and one round of output on sale, so round 0 isn't a famine.
5. **Home review.** Rewrite `homes.js` around one condition per building (about 200 lines). Drop per-unit condition, `drawOutsideLandlordMonth`, `repairValue`'s payback rule.
6. **Town review and gateways.** Build `town-review.js` from `arrivals` (`households.js`), `openNewBusinesses` (`business.js`), `updateWorld` (`market.js`) and `recordHistory`. Rewrite `market.js` for gateways.
7. **(lead) Switch over.** Point `createTown` and `src/engine/index.js` at the new files. Delete `clock.js`, `day.js`, `economy/people.js`, `errands.js`, `events.js`, `making.js`, `deliveries.js`, `cover.js`. Leave `traffic/movement.js` and `traffic/trips.js` in the tree but not exported; stage 2 reworks them. `world/routes.js` stays in use for the free-flow estimate, through `town.js` only: `choice.js` and `shopping.js` import its `walkMinutes` themselves today and must stop. Apply the config changes. Run Riverside and Millbrook for 500 rounds and fix what breaks. Make sure no review scans every agent in town: where today's helpers rescan all nodes (`households()`, `staffOf()`, `vacancies()`, `occupants()`, `freeHomes()` and the like), keep an index up to date instead.
8. **(parallel) Tests,** written as the plan's section 10 describes: each checks that a rule does what it says, never that a town stays steady.
   - Delete `tests/traffic.js`, `clock.js`, `people.js`, `events.js`, `vans.js`, `balance.js` and the `balance-*.txt` files, and remove the `balance` script from `package.json`. `tests/needs.js` and `tests/buildings.js` each compare today's code with a saved older version in `tests/reference/` (proof that a past refactor changed nothing); remove those comparisons, keep their other checks, then delete `tests/reference/`.
   - Adapt `scenarios.js` (it stays the money check under each scenario; shorten its 720-day runs to 200 rounds), `space.js`, `needs.js`, `units.js`, `inventory.js`, `buildings.js`. Adapt `big-town.js` to rounds and keep it as the speed measure. Move the part that builds its town into `src/engine/synthetic-town.js`, so stage 2 can load the same town on the page. It must build towns of 1,000, 5,000 and 20,000 people, each on a map of its own sized to fit (today it fills Riverside's 128×128 map, which can't hold 20,000 people).
   - Add `tests/gateways.js` (band prices, truck limit) and `tests/households.js` (one wage per member per round across a job change; rent never becomes debt).
   - Add `tests/rules.js`: one rule test for each rule in "What each review does" above, each in a small hand-built town. At least: the wage rule raises an offer while a job stays open and cuts it while the line loses money; the price rule goes up when sold out and down when under-used; a business in debt can close and one with cash can't; a sold-out seller sends the buyer to the next option and counts them as turned away; a home whose owner can't pay upkeep loses condition and one whose owner can doesn't; a newcomer arrives only when there is both an open job and a free home.
   - Add `tests/invariants.js`, run over 200 rounds of each starting town on one seed: money conserved every round, whole units, no `NaN` or negative stock, the same seed gives the same town.
   - Reset `tests/fingerprint-baseline.txt`.
   - Add `tests/report.js`: for one town and one seed, print households, people, businesses open, median wage, each good's local price next to its import and export price, and the money check, every 50 rounds.
9. **(parallel) Keep the page loading.** In `src/ui/main.js` drive `runReviews` from the frame loop (a fixed number per second at 1×). Remove the walker and van drawing from `src/ui/map.js`. Keep the Economy graph tab working (the owner is keeping it): it draws each round's flows of money and goods from the round's purchases; its moving dots may wait for stage 2. Keep the recipe book. In `src/ui/inspector.js` remove rows that read deleted state (pantry, flats' own condition, deliveries, "today so far", waits). Replace the clock in the top bar with the round number. Keep what the owner asked for on the page (plan appendix, "The page"): tabbed cards, the strong map mark for run-down homes, the Find tool and the colour key. Trim `tests/page-smoke.js` to: the page loads, a building's card opens, every tab renders without `undefined` or `NaN`, the round counter advances.
10. **(lead) Rename to `city-game-exp`.** The project is no longer called "Tiny town" (plan, section 1). Change `"name"` in `package.json`; make `build.js` write `city-game-exp.html` and delete `tiny-town.html`; update the path and the temp-folder name in `tests/page-smoke.js`; change the `<title>`, the `claude:search` description and the `<h1 class="brand">` in `src/shell.html`; update the titles and file names in `README.md` and `DESIGN.md`. Leave the starting town called "Tiny" in `config/town.jsonc` as it is. Don't rename the repository folder; tell the owner it still has the old name.
11. **(lead) Documents.** Rewrite `DESIGN.md` Part 2 to describe the round economy (it should be much shorter), delete its version history, and update `README.md`.

---

## Done when

- `npm test` and `npm run smoke` pass.
- `node tests/report.js riverside 5` runs 500 rounds in a few seconds, with the money check OK throughout.
- In that report, each tradable good's local price sits between its export and import price, and not always at an edge.
- Running Riverside in chunks of 7 reviews gives the same fingerprint as running it round by round.
- `src/engine/economy/` is under about 5,000 lines (`find src/engine/economy -name '*.js' | xargs wc -l`).
- A town is *allowed* to shrink or stall. Record what happens in the hand-off note; don't tune it away.
- **Scale figure (a gate).** With `tests/big-town.js`: the average review takes under 0.3 ms in a 5,000-person town, and no more than 1.5 times as long in a 20,000-person town as in a 1,000-person one. Report all three. If either is missed, stop and bring it to the owner: a design that won't scale past 5,000 is a non-starter.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

### Owner's answers (18 Dec 2026)

1. **Gateway numbers:** approved, with one change: trucks are standardised. Every truck holds 120 spaces and each good takes a whole number of them (`truckSpace` in `economy.jsonc` goods: a basket 1, a bag 2, a log 4, a barrel 6, a piece of furniture 15), so 120 / 60 / 30 / 20 / 8 a truck and a mixed load shares its trucks. Produce goes from 100 to 120 a truck; the rest are as proposed. 8 trucks a round per gateway; local haulage $2.40 a truckload.
2. **Attitudes drifting:** unchanged, every 7 rounds.
3. **The queue in its restrained form, and the four replacement rules:** confirmed as written.

### What was built

- **The round and the queue** (`src/engine/round.js`): four parts in a fixed order, supply-chain steps from the recipes (power 0, water 1, produce and timber 2, groceries, meals, coffee and furniture 3), repeatable shuffles; `runReviews` in chunks gives the same town as `runRound`.
- **The four reviews** (`economy/household-review.js`, `business-review.js`, `home-review.js`, `town-review.js`), built from the old `households.js`, `shopping.js`, `needs.js`, `business.js`, `production.js` and `pricing.js`, which were trimmed in place. `homes.js` and `market.js` were rewritten (one condition per building; gateways with wide bands, standard trucks and flat local haulage). Services are made to order (their inputs are used when sold); storable goods are made into stock.
- **Travel and the trip table** (`economy/travel.js`, `trip-table.js`), with the free-flow estimate handed over by `town.js`. No messages are written yet, so every figure is free-flow.
- **Indexes kept up to date** (`core/town-index.js`) in place of the cache that was dropped on every change: staff by line, residents by unit, occupants, open jobs, free rentals, people out of work. Figures for the whole town (median wage) are worked out once a round.
- **Deleted:** `clock.js`, `day.js`, `economy/people.js`, `errands.js`, `events.js`, `making.js`, `deliveries.js`, `cover.js`. `traffic/movement.js` and `traffic/trips.js` are left in the tree, not exported, for stage 2.
- **Config** moved to rounds as listed above. Also renamed or scaled beyond the list: `pricing.belowCostStep` 0.02 → 0.1 and `entry.newQualityChance` 0.0075 → 0.04 (both rates of change, so five times faster too); `closing` and `homes.decayPerRound` kept their numbers. The travel settings moved from `behaviour.jsonc` to `settings.jsonc` `travel`.
- **The page** (task 9, done by a subagent and reviewed): runs `runReviews` from the frame loop (a round's reviews over 120 real seconds at 1×), no walkers or vans, the top bar shows the round, the inspector rewritten on the new state (about 3,100 → 1,200 lines) with the same tabs, the Economy graph fed from each round's flows, the recipe book kept.
- **Tests** (task 8): `round`, `travel`, `rules`, `gateways`, `households`, `invariants`, `scenarios` (200 rounds), `space`, `needs`, `units`, `inventory`, `buildings`; `tests/report.js`; `tests/big-town.js` with `src/engine/synthetic-town.js`; the fingerprint tool runs rounds and its baseline is reset; the smoke test trimmed.
- **Renamed** to `city-game-exp` (task 10); `DESIGN.md` Part 2 and `README.md` rewritten (task 11).
- **Commits:** tasks 1 and 2 have their own commits. Tasks 3–6 were committed together with the switch-over (task 7), because the old files they reuse had to be trimmed in the same change.

### Done when: the figures

- `npm test` (12 suites, about 15 s) and `npm run smoke` pass.
- `node tests/report.js riverside 5`: 500 rounds in 1.5 s, money check OK throughout (worst error 6e-11).
- Prices sit in their bands and not always at an edge: Standard produce 67–96% up the band, Good produce 32–62%, Enhanced produce near the export edge, timber and furniture at the export edge (their makers' markup is 0, so they price at what exporting brings). Groceries are import-only, so their band has no bottom; they sit just under the import price and once went above it (households can't buy at the gateway, so the rule allows it). A few readings are 1–3% below the export price: outside prices drift in the town's review after a line has set its price.
- Riverside in chunks of 7 reviews gives the same fingerprint as round by round (`tests/invariants.js`, also Tiny and Millbrook).
- **`src/engine/economy/` is 7,190 lines, against "about 5,000": missed.** 4,230 of them are code; the rest are the doc comments the house style asks for on every function. The biggest files are `production.js` (1,037), `needs.js` (1,008, a quarter of it checking `needs.jsonc`), `shopping.js` (946, the planner) and `business.js` (894). `travel.js` and `trip-table.js` (460 together) are new. Getting to 5,000 would mean removing working rules or the doc comments; the owner may want to say which.
- **Scale gate: met.** At 1,000 people 0.076 ms a review, at 5,000 0.082 ms (under 0.3), at 20,000 0.096 ms: 1.27 times the 1,000-person figure (at most 1.5). The first attempt missed the second figure (3.15 times): a household compared every shop of a kind when its usual one sold out, every empty home and every open job. Each now looks at up to 12 of a kind (`sampleOf`, `OPTIONS_LOOKED_AT` in `queries.js`); in the starting towns that is usually all of them. The town's own review adds up the whole town once a round for the money check (20 ms a round at 20,000 people).
- **What happens to a town left alone:** Riverside settles at 23 households for 150 rounds, then drifts down to 19 by round 500 (from 26), with 3–8 people out of work and 11–12 businesses, new eateries opening and closing. Millbrook starts with 72 households, falls to 39 by round 100, then recovers to 46–50; its median wage slides from $72 to $13 over 500 rounds (see the first item below). Not tuned away.

### Found along the way (not built)

1. **Millbrook's road out is full.** Its farms' and logging camps' exports need more than 8 trucks a round, so exporters can't sell what they make, lose money and cut wages every 6 rounds; new lines then start at 25% under a falling median, and the median wage slides to about $13 by round 500. It is the truck limit doing its job (a full road out hurts exporters), but the wage rule has no floor besides the starting offer, which falls with the median. Options for the owner: more trucks or a second gateway for Millbrook; a floor on wages tied to the cost of living (the old switched-off living-wage prototype); or leave it as the first problem a player fixes.
2. The economy's line count (above).
3. **The normal commute** was set to 180 street minutes, not a lower guess: with movement 10 times slower than the clock, a 15-minute real walk is 150 street minutes, and Riverside's farm workers would have lost a fifth of their output to lateness at 60.
4. **Kitchens hold 10 baskets of produce overnight** (their storage caps) but use 20–40 a round, so they buy most of each round's produce that round and throw away what's left over 10.
5. **The town's random numbers are a closure,** not plain data, so saving a town (stage 3) will need the generator's state stored.
6. **Building a big town is slow** (4 s for 20,000 people): adding a node drops the cached list of people, and each new household's attitudes average over everyone. Arrivals at run time do the same, once a round at most.
7. `household.incomeEMA` was never updated in the old code; it now follows wages over 8 rounds, which changes budgets and unlocks.
8. Power and water can no longer run short: the network sells any amount, so the old shortage rules (utilities hiring faster, the town short of power) are gone.
9. A house whose owner leaves town passes to an outside owner and is let from then on.
10. `tests/reference/` (the old catalogue and the merged planner, used only by the comparisons that were removed) is still in the tree: deleting it needed your approval, which the session couldn't get. `git rm -r tests/reference` removes it.

### How to play-test

1. `npm run build`, then open `city-game-exp.html`. Riverside loads; the top bar shows the round and how far through its reviews the round is. At 1× a round takes about two minutes; try 16× or Fast.
2. Click a business: **Production** shows last round's figures (made or offered, sold, turned away, exported, the plan and its stock target); **Store** shows its stock; **Finances** the round's money. A farm's card should show exports going out through the road out; a grocery's, produce bought from the farms.
3. Click a home: one condition for the whole building, the upkeep paid or not, and for an outside-owned block the balance it has earned.
4. Click a household: its wage, rent, what it bought this round and who went without.
5. Use the debug world events (timber crash, oil spike) and watch logging and power prices respond within a few rounds.
6. Pick Millbrook and run Fast for a few hundred rounds: the median wage slides (Found along the way, 1). Is that the problem you want a player to meet, or should it be stopped?
7. For the numbers without the page: `node tests/report.js riverside 5` (or `millbrook`).

### Change after the hand-off (owner, 18 Dec 2026)

- **Stock fills to each building's storage cap; `stockRounds` is gone.** The owner preferred the building's own size cap to a target in rounds. A line now buys its inputs for the round and fills its store, so what's left of each input after the round is its storage cap (`storage` in its building file). Output is still planned from expected sales (plus `production.planMargin`), never past the cap, since making goods that don't sell would lose money. A starting town's lines begin with full stores. This replaces the "fixed target in rounds" of the plan's section 4; the fingerprint baseline was reset.
- **The business cards were restored, for rounds.** The page rewrite had dropped pieces that still apply. Back now: on **Workers + Visitors** the crew slots (filled, hiring, not hiring), "Now hiring" rows, each worker's speed and commute (with the share of the day a long one costs), and what each worker makes a round; on **Production** the recipe drawn for the last round (inputs, filled to the share of the plan they covered → the efficiency gauge → what was made or sold), the efficiency breakdown (staff speed × the quality of each ingredient used), this round's capacity bar with the chain from staff to what it could make (speed, time lost to commutes, input quality) and its plan, and last round's supply and demand (on sale, sold in town, exported, turned away, lost); on **Finances** the price with its trend, its reasons and cost, and the line's own ledger for the last round (bought in town and from outside, wages, haulage, sold in town and exported), with the business's ledger grouped by category; on **Store** a bar for each store against its building's cap, by quality, and last round's deliveries, making, sales and anything thrown away. Gone for good, because the mechanics are: "today so far", vans and stalls, the rounding loss and "in now" (back with stage 2's walkers).
- **Fixed: part-made units carry over again.** A line making a storable good keeps the part of a unit it worked on when it made all it could, so a workshop with one joiner (0.8 of a chair a round) finishes a chair every round or two; before the fix it never made one. Riverside keeps its workshop now (25 households and 15 businesses at round 300, against 21 and 12). A rule test checks it.

