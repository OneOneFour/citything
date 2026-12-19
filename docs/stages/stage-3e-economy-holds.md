# Stage 3e: the economy holds, and zoning explains itself

Read `docs/plan-game-first.md` first, then the hand-off of stage 3d, then `docs/proposals/1-economy-floor.md` and `docs/proposals/2-zoning-that-works.md` (the reasoning, evidence and independent review behind this stage). This document is the task list. (Revised on 19 Dec 2026 after an independent review of the stage document itself.)

**Why.** The owner's save at day 56 and the bot's village collapse the same way: a service line plans for nobody and stops selling water; wellbeing falls; staff work at 16–19% speed; prices rise ×6; losses cut wages towards $0, with no floor. And zoning doesn't do what it says: 593 of the save's 757 agricultural tiles are forest, where nothing can be built, and the rest is too small for a 12×12 lot. The panel keeps saying "zone agricultural land".

**Starting point.** Branch `stage-3e` from `stage-3d` (stages 3–3d are not yet merged into `game-first`; merge them first if the owner has accepted them). **First:** copy the owner's save `~/Downloads/new-town-day-56.json` to `scratch/new-town-day-56.json` (git-ignored; add `scratch/` to `.gitignore` if it isn't). Every check on that save happens before task 7 raises the save format, after which the save is refused.

**Not in this stage.** Fields of any shape (stage 3g replaces the logging camp's stopgap below). The card and overlay rework (stage 3f), apart from one helper for staff counts that 3f reuses.

## Decided by the owner (19 Dec 2026)
- Worker speed runs from 50% at the worst wellbeing to 125% at the best.
- **Private utilities set their own prices, with no cap.** When one charges more than 2× its cost, the player is warned (with Show me). The owner wants the monopoly story; the town's own works is the answer.
- Logging camps work forest.
- Staff counts read "filled / open jobs (max)": `1/1 (3 max)`.
- The page says "happiness", not "wellbeing" (stage 3f renames the page text; this stage's new text already says happiness).

## Questions to ask the owner before starting
1. **The wage floor.** Recommendation: 60% of the line's catalogue `baseWage` ($42–71 today). The cost-of-living floor was tried and spiralled (proposal 1).
2. **Does speed divide labour only, or every input?** Recommendation: labour only, so a slow chef takes longer but uses the same produce.

## Design

### 1. A line plans for everyone who asked (bug fix)
- A new average, `askedEMA`: every customer turned away, whatever the line offered. `expectedSales(line) = servedEMA − exportEMA + askedEMA`.
- **Every formula of "what customers want" calls `expectedSales(line)`:** `planOutput` (`production.js:523`), `reasonToMakeLess` (`business.js:348`, its `townBuys`) and `expectedProfitPerWorker` (`business.js:176`, its `customersWant`). Otherwise a line plans for turned-away customers and still lets staff go as if they don't exist.
- `unmetEMA` keeps its meaning ("sold out") for the price rule, hiring, new businesses and the card.
- Accepted side effect: a shopper turned away at their usual place who buys elsewhere counts as asked at both (`shopping.js:796`). That over-plans a little at the first place, which is the right direction.
- An optional field: missing counts as 0.

### 2. Worker speed 50–125%
- `staff.speedAtWorstWellbeing` 0.5 and `staff.speedAtBestWellbeing` 1.25 (a new `"staff"` section in `settings.jsonc`), a straight line between.
- Also in the entry estimate: `pricing.js:243` uses `staffSpeed(STARTING_WELLBEING)`.
- **If the owner chooses labour only:** efficiency (speed × input quality factor, `production.js:93` and `632`) stops dividing materials. Split it in two: speed divides labour; the input quality factor still divides inputs. The places that divide inputs by efficiency today: `production.js:422`, `478`, `550`, `668`; `pricing.js:42`, `252`, `415`; `business.js:167`, `347`. Rule test: low wellbeing leaves the material per unit unchanged.
- Update the texts that say "wellbeing is the share of a worker-day" (`config.js:780-788`, `economy.jsonc`, `inspector.js:880` and `1038`, `DESIGN.md`).

### 3. The wage floor
- `wages.floorShareOfBaseWage` × the line's `baseWage`, as the owner answers. The first offer is the larger of the floor and the median less 25%; cuts stop at the floor. The card names it: "No one here works for less than $43 a day (60% of a shop assistant's going rate)."

### 4. Private utility prices: no cap, a warning
- The price rule stays as it is for private utilities. **New:** a cause "overcharging" when a private works charges more than `utilities.warnAboveCostShare` (2) × its cost. Until stage 3f's cause function exists, it is a news alert with the place to frame; 3f turns it into an icon.
- Power on a grid with a transformer keeps its cap at the import price.
- The card says it plainly: "Charging $10.91, 2.9× its cost of $3.82: the only water works in town."

### 5. One fit check, behind one interface
- `fitFor(town, kind, zonesView)` returns `{fits, largest, place, text}` for one kind of building: does it fit anywhere; the largest that fits (for messages); where (`{x, y, w, h}`, for Show me); and the sentence. The hatch, the messages, Show me and the ghost all call it, so stage 3g can swap only the farm and camp rule.
- Inside it, for a footprint and zone: one pass with running totals of blocked tiles (wrong zone, not buildable, or built on), of road tiles along each row and column, and of fresh-water tiles along each row and column (for a kind with `needsFreshWater`). That answers "is this block clear, and does an edge touch a road (and fresh water)?" in constant time.
- `findLot` uses it and keeps its answer: the lot nearest the centre, found as a running minimum, with no sort. No rotation (footprints stay as written).
- The review's version matched `findLot` exactly for every size from 1 to 13 in all four zones of the save, at 0.2 ms against 3.1 ms on a fully zoned map.
- The largest square that fits comes from a halving search.

### 6. Forest (a stopgap until stage 3g)
- A logging camp's lot may include forest tiles under agricultural zone. Drawn as today's camp over the trees; saved as today (the tile stays forest underneath).
- Zoned tiles no building of that zone can use are hatched, and the reason says so: "Your agricultural zone is mostly forest; farms need clear land."

### 7. The hatch and the reasons
- **The hatch:** a free zoned tile is hatched when no fitting lot of *any* building kind of its zone covers it. This replaces `zone-reach.js`'s distance rule.
- **Reasons that say what to do:** the labour gate (`business.js:782`) records "zone residential: new businesses wait for workers, and there's nowhere for them to live", replacing the panel's "Nothing is wanted right now" (`wants-panel.js:153`) when that's the cause.
- **No dice when land was the only blocker:** such a business opens at the next building pass.
- **Wants say sizes and places:** "A grocery needs 3×3 of commercial land; your largest is 1×1." The want keeps `place` (`fitFor`'s largest patch); **Show me** pans the map to it. Stage 3f adds Show me for grids and businesses.

### 8. The zone tool's ghost
- While dragging, `fitFor` on the zone as it would be after painting, in the brush's box widened by the largest footprint. Draws the largest building that would fit, translucent, with its name, or "too small for anything yet".

### 9. Counts that say what they count
- One helper, `staffCountText(filled, open, max)` in `src/ui/format.js`: `1/1 (3 max)`; while hiring `1/2 (3 max) · hiring 1`; no "(max)" when it equals the open jobs; when staff exceed open jobs (someone about to be let go), `2/1 (3 max) · 1 leaving`. Stage 3f reuses it.
- Used on the Overview tile (`inspector.js:651`, today `staff / wanted`), the Workers tab (`inspector.js:803`, today `staff / crew cap`, which contradicts the Overview) and the grid report's plant rows (`grid-report.js:268`).
- Homes say "4 two-bedroom flats and 2 one-bedroom flats", not "4 of 2 bedrooms" (`inspector.js:2459`, `controls.js:543`).

## Tasks
1. (lead) Copy the save into `scratch/`. Rule 1 and its tests (a line under capacity that turns 5 away in a check-in plans more than 0 next time, as its averages say; it isn't labelled "Sold out" and doesn't raise its price; `reasonToMakeLess` sees the same demand). Run the save forward 6 days: water sold above 0. Record the figures.
2. (lead) Rules 2 and 3 and their tests (speed at 0 and 1 wellbeing; the settings move it and the entry estimate; labour-only if chosen; a losing business never cuts below the floor; the floor follows its setting).
3. (lead) Rule 4: the overcharging warning; a test (a works at 2.1× its cost raises it, at 1.9× not).
4. (lead) `fitFor` and `findLot` on it; explanation tests (for every footprint and zone, `fitFor` agrees with a brute-force check on hand-made maps: an L shape, a strip, a block cut by a road, land beside water). Forest, the hatch (an explanation test against brute force on a small map), reasons, no dice when land was the only blocker (a test). Run the save again: the panel names forest and sizes. Record.
5. (parallel, after 4) The ghost and Show me for land (page); smoke checks (a 2×10 commercial strip "fits a café"; a 1×10 strip "too small").
6. (parallel) `staffCountText` and the bedroom wording; a smoke check that the Overview and Workers tab show the same staff text.
7. (lead) Save format up; fingerprint baseline; `DESIGN.md` Part 2; the bot on seeds 3, 5 and 9 (reported, not a pass mark); hand-off with the save figures from tasks 1 and 4.

## Done when
- The day-56 save, run forward (tasks 1 and 4, before the format change), sells water within a day, wages stop falling, and the panel names forest and sizes. The figures are in the hand-off.
- On a new empty map, zoning over the forest gives a logging camp, and painting land too small says so while painting and in the panel.
- The Overview tile and the Workers tab show the same staff text, as `1/1 (3 max)`.
- `npm test` and `npm run smoke` pass; money is conserved.

## Hand-off
At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
