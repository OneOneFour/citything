# Stage 3g: fields, forests and mealtimes

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3e and 3f, then `docs/proposals/2-zoning-that-works.md` (rule 5) and `docs/proposals/3-flows-and-decisions.md` (step 2). This document is the task list. Its two halves are independent and can be built in parallel. (Revised on 19 Dec 2026 after an independent review of the stage document itself.)

**Why.**
- The owner (19 Dec 2026): farms "can be kinda freeflowing shapes that can feel weird shaped regions (it claims a bunch)", and logging camps stand in forests.
- Services sell a day's allowance first come first served, so a café or works "runs out by the afternoon". Every meal out is a lunch visit, so a place open in the evening sells nothing then. The owner wants people to eat about 3 meals a day.

**Starting point.** Branch `stage-3g` from `stage-3f`.

**Not in this stage.** Hourly flows (stage 3h). Power and water's allowance (it stays until stage 3i). Meals out rising with household level (stage 7). Forest regrowth (stage 6).

## Decided by the owner (19 Dec 2026), with the reviewer's defaults the owner accepted
- Farms and camps claim land of any shape; camps work forest.
- About 3 meals a day.
- **Claims re-spread** at each of the business's reviews, up to the most: after a road cut or new zoning, fields grow back where land allows.
- **A closed logging camp or farm keeps its claim until it's gone** (sold or demolished); the outside company no longer reopens closed camps (`business.js:678-704` goes).
- **Meals out keep their eating times:** if nowhere is open for breakfast, the want shows as "breakfast out: nowhere open" on the wants panel, so opening a café is a choice worth making.

## Decided by the owner before the 3f–3i run (19 Dec 2026, after stage 3e)
1. Claims: at least 48 joined tiles to open, at most 144 (as recommended).
2. **Meals: equal thirds** (breakfast, lunch and dinner each 1/3 of the day's meals), not 0.3/0.35/0.35. And **breakfast leans towards eating at home**: groceries can satisfy any meal (that stays true), but at breakfast a household is more inclined to eat from groceries at home than to eat out. Put the lean in config (e.g. a per-meal `eatOutFactor`, breakfast well under 1, lunch and dinner 1), so cafés and diners see their rushes at lunch and dinner.

## Design: farms and logging camps claim land

- **A yard** is the building: a 3×3 lot placed by 3e's `fitFor`, like any other. Everything that reads lots today sees only the yard, so lots stay rectangles in all ~30 places that use them.
- **Claimed land:** a list of tiles kept by the business, by x and y. A farm claims free clear agricultural land; a logging camp claims forest under agricultural zone (3e's stopgap, camps on forest lots, goes).
- **How a claim spreads:** a breadth-first walk from the yard's edge through claimable tiles joined side by side (not corner to corner), nearest by walking distance first, ties by row then column (repeatable), up to `maxClaimTiles` (144). The yard isn't counted.
- **A claim layer** next to `buildingIds` on the map (rebuilt from the businesses' tile lists on load; copied into the draft view, `draft.js:54`). `fitFor`, `lotProblem` and the hatch count claimed tiles as taken. A version number goes up when claims change, so caches refresh.
- **Opens only with enough land:** at least `minClaimTiles` (48). Before opening, find the yard and the claim it would get, and pass the claim's share into `expectedProfit` (`pricing.js:319` takes no place today; add it), cached per building pass. "Considered" says: "A farm needs 48 joined tiles of clear agricultural land beside its yard; the largest patch has 25."
- **For agricultural land, `fitFor` answers in claims:** fits = a yard spot with at least 48 claimable tiles joined to it; largest = the largest such patch in tiles; the hatch marks agricultural tiles no such patch reaches.
- **Output and crew scale with the claim:** a field on the line (`line.claimShare`), not the shared catalogue entry (`town.js:462`): output cap × claimed ÷ `maxClaimTiles`; crew cap rounded up, at least 1. If the cap falls below the staff, the extra are let go at the next review.
- **A road across a claim** is allowed; the bill says "cuts 12 tiles from Hill Farm (output −8%)". Tiles cut off from the yard are released; the claim re-spreads at the next review. Painting the zone away releases those tiles. Demolishing the business releases its claim (`business.js:722`).
- **Drawn** as crop rows (farms) or a worked stand of trees (camps), with a thin outline; the card says "112 tiles: 78% of a full farm".
- **The starting towns:** Riverside, Millbrook and the synthetic town place farms and camps as 12×12 lots (`town.jsonc:81-84`, `synthetic-town.js` `RURAL_SIZE`). Give each a yard beside its road (Riverside's farm yard must touch the farm lane at x=48), zone the forest beside each camp agricultural, and seed the claims at creation.
- **Save:** a tile list per business; the save format goes up.

## Design: services by opening hours, and three meals a day

- **Services only** (meals, coffee): `planCapacity`'s service branch (`production.js:105-113`) splits on `isUtility`. Power and water keep `serviceDay` and `servedToday` until stage 3i; meals and coffee get a per-check-in plan.
- **A service's capacity in a check-in** = its day's capacity × (its open hours in that check-in ÷ its open hours a day), with a cumulative floor so the day's units add up exactly (units by the end of check-in s = floor(day × open hours up to s ÷ open hours a day)). A café of 20 a day open 7–15: 12 in 06–12, 8 in 12–18. What isn't sold by the end of the check-in is lost.
- **Three eating times,** in `needs.jsonc` (`eatingTimes`: breakfast about 7:00–9:00 share 0.3, lunch 11:30–14:00 share 0.35, dinner 18:00–21:00 share 0.35). `behaviour.jsonc` stays traffic's; the street reads the eating times from `needs.jsonc` too, and the plan's line saying `behaviour.jsonc` is read by traffic only stays true.
- **A weighted due rule** for meals: units due by the end of check-in s = floor(rate × (day + the eating times' share up to s) + offset), the same shape as today's `unitsDue` (`time.js:170`), which spreads evenly. With 0.3/0.35/0.35 the four check-ins get 0, 0.37, 0.28 and 0.35 of a day's meals. A person's portions (2–4 a day, 3 on average) split between home (groceries) and out (`mealsOut`) as now; this rule says *when* the meals out fall.
- **Coffee** keeps its window relative to each place's opening (`behaviour.jsonc:28`): its demand falls in the check-in holding the two hours after the earliest opening among cafés in town (7:00 today).
- Households still buy in their own review, with today's fallback to another place when one is full (`shopping.js:808-828`).
- **The street:** a purchase records the check-in it was bought in; `purposeOfGood` (`trip-table.js:89`) maps a meal to the eating time in that check-in, so breakfast, lunch and dinner trips appear.
- **Deletes**, for meals and coffee: `servedToday`, `soldOutCheckIn`, `soldOutDays`, `noteSoldOutDay` and the "sold out by 18:00" sentences (`planOutput`, `production.js:534`, and `inspector.js:1016` read them).
- **Amend the plan:** section 3.2 ("services ... are a day's allowance") and section 4 ("production worked out through the day" is removed): services now follow opening hours by check-in.

## Tasks
1. (lead) The claim layer; yards and claims: the spread, scaled output and crew, `expectedProfit` with the claim, re-spreading, releasing; `fitFor` for agricultural land. Tests: no tile in two claims; an 11×11 zone beside a road gives a 3×3 yard and a claim of 112 tiles (121 − 9) at 112/144 of the output; a 5×5 patch gives none and says why; a road cuts a claim, the output falls and the cut-off tiles are released; a closed farm keeps its claim, a demolished one frees it.
2. (lead) The starting towns' yards, zones and claims; they still run.
3. (parallel, after 1) Drawing claims; the bill line for a road across a claim; the card line.
4. (parallel) Capacity by opening hours (cumulative floor; lost at the end of the check-in); the eating times and the weighted due rule; coffee; the street's meal trips. Rule tests: a café of 20 open 7–15 offers 12 in 06–12 and 8 in 12–18; unsold capacity is gone at the next check-in; in each check-in a place sells min(its capacity, the demand for it); a place shut at breakfast sells nothing then; a lunch window straddling 12:00 is neither doubled nor lost; a diner turned away eats elsewhere or the miss is counted; power and water still sell from their day's allowance.
5. (lead) Save format up; amend the plan's sections 3.2 and 4; `DESIGN.md` Part 2; the bot on seeds 3, 5 and 9; hand-off.

## Done when
- On the empty map, an odd-shaped agricultural zone fills with a farm's fields; a forest under agricultural zone gets a logging camp working it.
- A café is busy at breakfast and lunch and a noodle bar at lunch and dinner, from their opening hours; nothing "runs out by the afternoon".
- `npm test` and `npm run smoke` pass; money is conserved.

## Hand-off
At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

## Hand-off (20 Dec 2026)

**Built**, on the stage's branch (from `stage-3f`; nothing pushed or merged):
1. **Farms and logging camps claim land** (`src/engine/world/claims.js`). The building is a 3×3 yard placed by the fit check; the claim is a list of tiles on the business (`business.claim`, `[[x, y], ...]`), spread breadth-first from the yard's edge (side by side, nearest first, ties by row then column) over free clear agricultural land (a farm) or agricultural forest (a camp), 48 to 144 tiles (`minClaimTiles`, `maxClaimTiles` in `farm.jsonc` and `logging.jsonc`). A claim layer `map.claims` sits beside `buildingIds` (not saved: rebuilt from the lists on load, `rebuildClaimLayer`; copied into the draft view), with `map.claimsVersion`. Output and crew caps scale with the claim (`line.claimShare`, `config.js scaledCaps`, `maxOutputOf`, `maxWorkersOf`); staff above a crew cap that fell are let go at that review. The claim re-spreads at every review (cut-off and unclaimable tiles released, grown back where land allows); laying a road on a claimed tile or repainting its zone releases it at once; `clearLot` releases the whole claim (a business gone or demolished). `fitFor` answers in claims for farms and camps (the yard spot with the most land, then the nearest; "A farm needs 48 joined tiles of clear agricultural land beside its yard; the largest patch has 16"), the hatch marks agricultural land no such patch reaches, and claimed tiles count as taken for everything else. `expectedProfit` takes the claim's share (`wouldClaimShare`; a whole claim where none fits, so the want and its land sentence still show); fit answers are kept through a building pass (`startFitCache`). The outside company's reopening of closed logging camps is gone (settings `world.loggingReopen`).
2. **The starting towns**: Riverside's farm yard touches the farm lane at x 48 ([45, 76]), the orchard's yard stays at [49, 90], and the camp's yard is at [97, 39] by the forest track, with the woods east and south of it zoned agricultural; Millbrook's five farm yards stand on the farm lane and its four camps' yards by their tracks, each beside woods now zoned agricultural; the tiny town's camp yard is by its street with the woods west of it zoned; the synthetic town's rural cells are zoned (a camp's is forest) with the yard in the corner by the road. Claims are seeded at creation (`seedStartingClaim`; a town file that gives too little land is an error).
3. **The page**: claimed land is drawn under the buildings (crop rows; a worked, thinned stand of trees), faded while closed, with a thin outline round each claim (the selection colour when selected); clicking claimed land selects its business; the bill says "Cuts 105 tiles from Hill Farm (output −73%)"; the Overview has a tile "144 tiles: 100% of a full farm"; Needs attention frames a farm with its land (`claimBox`).
4. **Services by opening hours, three meals a day.** Meals and coffee offer, in each check-in, the day's capacity × the share of their open hours in it (a cumulative floor, `time.js wholeUnitsInCheckIn`), all of it whatever the plan, lost at the end of the check-in; a place shut through a check-in isn't an option (when the usual place is shut, the most appealing open one of the kind stands in for that check-in). Power and water keep `serviceDay`/`servedToday`. `needs.jsonc` has `eatingTimes` (breakfast 7–9, lunch 11:30–14, dinner 18–21, `share` 1 each, `eatOutFactor` 0.4 / 1 / 1) and a `"when"` per need: portions and home cooking by the eating times, meals out by share × eatOutFactor, coffee `{"afterOpening": 2}`. The due rule takes windows (`dueShareByEndOf`, `unitsDue(rate, round, key, windows)`). A purchase records its check-in, and the street maps a meal to that check-in's eating time: `behaviour.jsonc` has breakfast, lunch and dinner activities whose windows come from `needs.jsonc`. Meals out wanted with nowhere selling meals open are noted (`mealsNowhereOpen`) and shown on the wants panel ("Breakfast out: nowhere open: 12 meals out wanted at the last breakfast, eaten at home instead"). **Deleted:** `soldOutCheckIn`, `soldOutDays`, `noteSoldOutDay`, settings `production.soldOutDaysKept`, and the card's "sold out by 18:00" lines (a "turned away … yesterday" line stays).
5. Save format 7; fingerprint baseline reset; `DESIGN.md` Part 2; the plan's sections 3.2 and 4 amended and its table row marked built.

**Choices where the document left room** (simplest reading; say if wrong):
- **A camp's yard may stand in the woods** (`standsInForest` now means the yard). The doc said 3e's stopgap (12×12 camps on forest lots) goes, and it has; but without this, zoning only the woods beside a road (the natural thing, and 3e's complaint) would give no camp.
- **Where a farm opens:** the yard spot with the largest claim (up to 144), then the one nearest the centre. Nearest-first alone put farms where they got 50 tiles when 144 were on offer.
- **Breakfast's lean:** `eatOutFactor` changes *when* meals out fall, not how many: a person's day's meals out are unchanged (breakfast 1/6 of them, lunch and dinner 5/12 each). Home cooking falls at the eating times in equal thirds, as portions do. Breakfast's factor is 0.4 ("well under 1").
- **Meals and coffee offer everything** they can make in the check-in; their plan (the check-in's share of the day's expected sales, by opening hours) only sets what inputs they buy.
- **Claimed land carries no wires** (3f's builder's question): only the yard does (`clearLot` wires the lot, which is now the yard).
- **The bill's output figure** is the share of the business's own claim cut (12 of 144 = −8%, as in the doc; 66 of 112 = −59%).
- **Each check-in has an eating time** for the street and the "nowhere open" note: the one with the most meals out in it (06–12 breakfast, 12–18 lunch, 18–24 dinner).
- **Dinner after work** is eaten out from home: a worker goes home after work, then out to dinner in its window and back. A meal whose window ends before a shift starts (breakfast for someone starting at 11) has no trip on the street (the economy counted the sale).
- **The rule that lets staff go** when the crew cap falls applies only to farms and camps (a line without a claim never sees its cap fall).

**Found along the way, fixed:**
- The wants panel's smoke check was flaky because the town kept running during its 400 ms wait; the panel now writes how many rows it drew from (`data-want-count`) and the check compares the rows drawn with that.
- `tests/demand.js` read the lunch window's `from`/`to` straight from `behaviour.jsonc`; it now asks `activityWindow` (it had silently become NaN with the eating-time windows).
- A stock-target rule test computed its target after buying (with the better produce's factor); it now uses the factor at the time of buying.
- The smoke test's lot finders (transformer, town water works) now skip claimed land, and two map tests that replaced Riverside's zones keep its agricultural land.

**Found along the way, not fixed:**
- **The bot needs woods for timber now.** Its village script zoned only clear farmland, where 3e's stopgap let a 12×12 logging camp stand. With the script unchanged, seeds 3 / 5 / 9 peak at **23 / 17 / 22** people (stage 3e: 19 / 74 / 60): no camp opens and the panel says "A logging camp needs 48 joined tiles of agricultural forest beside its yard; none of yours is forest: zone the woods beside a road agricultural". I added a day-0 step to the script (a track to the south-west woods, pylons, the woods zoned): **31 / 39 / 38**, every camp opening; but that step's $2,880 leaves the fund short of the day-20 step's $5,600, so the village never gets its second ring of land (tax about $90 a day against $103 of road upkeep). The script's budget, not a rule, now sets the bot's ceiling; worth reworking the script (or the treasury's numbers) with the owner.
- In a new town, a farm or camp that closes holds its land for a day (`goneAfterDays`), so the panel briefly says "your largest is 1×1" for a farm while the land is still claimed. True but confusing; a word like "(held by Hill Farm until it goes)" would help.
- Speed: at 20,000 people a review takes 0.227 ms (stage 3f: 0.211 ms), mostly the town's building passes (31.8 ms against 22.3 ms), where the claim fit scans the map once more for its patches. The ratio gate (20,000 ÷ 1,000 at most 1.5) was already missed on 3f (1.78; now 2.0–2.1). 5,000 people: 0.135 ms a review (gate 0.3 met), the slowest street minute 33 ms (gate 80 met).
- Millbrook's Mill Diner sells nothing for days on both 3f and 3g (its price climbs with its cost per unit as sales fall); not a 3g change.

**Figures.** Meals sold by check-in (00–06, 06–12, 12–18, 18–24), Riverside seed 5, days 4–7: café kitchens 0 / 10 / 5 / 0 and 0 / 17 / 13 / 0; noodle bars 0 / 11 / 31 / 44 and 0 / 6 / 16 / 29; all coffee 06–12. On stage 3f Millbrook's noodle bar sold 106 of its 4 days' meals between midnight and 06:00 (its day's allowance, first come first served). The fingerprint changed on all 48 rows (the rules changed): Riverside's households average 38.3 after 200 check-ins (3f: 38.2; seed 5 up, seed 9 down), the tiny town's 9.1 (3f: 5.6). Starting claims: Riverside's farm 144 tiles and orchard 135, its camp 144; Millbrook's farms 144/135/144/135/144, its four camps 144 each.

**Checks.** `npm test` passes: 30 suites, with the new `tests/claims.js` (the 11×11 zone gives 112 tiles at 112/144 of the output; a 5×5 patch gives none and says why; a road across a claim is on the bill, and once built the output falls and the cut-off tiles are released; the claim grows back on new land; repainting releases tiles and staff above the new crew cap go; a closed farm keeps its land until it has gone, a demolished one frees it; no tile in two claims across a save; the estimate uses the claim) and `tests/mealtimes.js` (a café of 20 open 7–15 offers 12 in 06–12 and 8 in 12–18; unsold capacity is lost; a place sells the smaller of its offer and what's asked; a place shut through a check-in isn't an option; a diner turned away eats at home and the miss is counted; power and water keep a day's allowance; a lunch straddling 12:00 is neither doubled nor lost; equal thirds and the eatOutFactor lever; coffee after the first opening; "nowhere open" noted). `tests/fit.js` checks farms and camps against a brute force of their own (every yard spot, a flood fill of its land), and its hatch too. `npm run smoke` passes, with a new check on Riverside: each claim drawn as the engine has it, a click on a field opens its farm's card with "144 tiles: 100% of a full farm", and a road across the fields bills "cuts 105 tiles from Hill Farm (output −73%)". Money is conserved (the bot’s worst money error 2.4e-11). I looked at screenshots of Riverside's fields and woods, a farm's card, the empty map with an L-shaped farm zone and zoned woods, and the wants panel, in light and dark.

**Notes for 3h (the hourly clock).**
- Services by opening hours is the step-2 half of proposal 3; 3h's hourly flows can replace "a check-in's share by open hours" with an hour's capacity in each flow (the cumulative floor in `wholeUnitsInCheckIn` works for any step: pass hours instead of check-ins).
- The weighted due rule (`unitsDue` with windows) is check-in based; with hourly flows, meals could fall by the hour the same way (`dueShareByEndOf` needs only the step's end hour).
- `line.steps` and the card's bars are still 6-hour steps.
- The eating times (`needs.jsonc`) and the street's meal windows are one source now; tune them there with the speeds (1× 2× 3× 5×) and the early game.
- The bot's village script needs reworking for 3g's woods (see above) before it says much about the early game.

## How to play-test
1. `npm run build`, open `city-game-exp.html`, start a new game (older saves are refused: save format 7).
2. Lay a street, zone homes, build a transformer, and zone an odd-shaped patch of **agricultural** land beside a road (an L, say, with at least 57 tiles of clear land: 48 for the fields and 9 for the yard): a farm's yard goes up by the road and its fields spread over the shape as crop rows, outlined. Its card says "N tiles: M% of a full farm".
3. Zone the **woods** beside a road agricultural (lay pylons to it once the town has power): a logging camp's yard goes up and works the woods around it (a lighter, thinned stand).
4. Zone a 5×5 patch elsewhere: Town wants says a farm needs 48 joined tiles and how big your largest patch is, with Show me.
5. In Build, draft a road across a farm's fields: the bill says how many tiles it cuts and the output lost. Build it: the farm lets go of the land beyond the road at its next review, and grows back if you zone more beside it.
6. Click a café, a diner and a noodle bar through the day: a café sells at breakfast and lunch, the diner and noodle bar at lunch and dinner; nothing sells out by the afternoon. Watch the street at 7–9, 11:30–14 and 18–21 for breakfast, lunch and dinner trips.
7. Before the town has any café, diner or noodle bar, Town wants lists "Breakfast out", "Lunch out" and "Dinner out: nowhere open" with the meals wanted; a diner or noodle bar (open from 11:00) serves a little of breakfast's check-in, a café (from 7:00) most of it.
