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
