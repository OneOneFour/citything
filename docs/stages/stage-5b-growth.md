# Stage 5b: growth

**Accepted by the owner, 26 Dec 2026,** except rule 6: low density should not be a zone of its own. Stage 5c, task 1, replaces it.

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3e, 3i, 3j and 5. This document is the task list.
It was written on 24 Dec 2026 from the owner's play-test after stage 5 and a review of the code.

**Why.** The owner found businesses opening and closing aggressively, a town that wouldn't grow towards 500 people, people out of work beside open jobs, houses far too small, and no power plant to build. The review measured it (100–150 day headless runs, mostly one seed, with land, roads and money given free, so figures are directions and not targets):
- **A trade limit nobody could see.** A gateway moved 8 trucks a day whatever its road. With this stage's other fixes in, a town reached 64 people at 8 trucks, 185 at 16, 214 at 30 and 427 at 60.
- **Businesses opened when they couldn't sell.** Exporters ignored the limit (40 workshops opened and 39 closed in one run), and a shop's expected sales were worked out from one 6-hour check-in as if it were a day.
- **They opened with 2 days' money**, and half of those that closed did so within about 4 days.
- **Newcomers took jobs that people in town were looking for.**

**Starting point.** Branch `stage-5b` from `main`, after stage 5.

**Not in this stage.** The page's new layout, the Budget page, the goods map (stage 5c). Projects that take time (stage 6). New roads out (stage 11). Coal.

## Decided by the owner (24 Dec 2026)

1. **The road is the limit, not a number of trucks.** "I don't really want to think in terms of max trucks per day as a limit, more it's whatever the road can support."
2. **A new business never closes on its first day, and a new person never leaves on their first day.**
3. **Houses vary in size.**
4. **Power: wind and oil only, and either can be private or public.** Power must be shown well: it responds slowly compared with what people expect, places still complain after they are connected, and when demand is low it is hard to see why.
5. **No more roads out yet.**

## Rules

1. **The road is the limit.** A gateway has no trucks-a-day number. A business sends no more exports while a day's worth of its exports is still on the way.
2. **Opening.** No exporter of a kind opens while one in town is holding back exports because of rule 1. A would-be shop's sales are worked out over a whole day.
3. **Closing and leaving.** A business opens with `closing.openingStakeDays` (6) of running costs and closes after `closing.lossDays` (5) losing days with its money gone. No household leaves town in its first `migration.leaving.settleHours` (24). Only the player demolishing the building overrides either.
4. **Newcomers** come only while there are more open jobs than people looking for work.
5. **Houses** come in three sizes: a 2×2 cottage, a 2×3 house with a garden, a 3×3 large house, drawn at random from those that fit. Small flats are 3×3 and blocks of flats 4×4.
6. **Low-density residential** is a zone of its own: only houses go up on it.
7. **Wind and oil plants**, each private (opens by itself on industrial land when it would pay) or public (placed by the player, run as the town water works is).
8. **Private plants open only when they would pay.** The "short at its busiest hour" way in goes.
9. **Power shows now.** The grid is solved again when a build is committed; icons, map colours and warnings read the grid as it is now.

## Tasks

1. The road is the limit (rules 1 and the exporter half of 2).
2. A shop's expected sales over a whole day (rule 2).
3. Closing, leaving and newcomers (rules 3 and 4).
4. Homes: footprints, three houses, starting towns laid out again (rule 5).
5. The low-density zone (rule 6).
6. Wind and oil, private and public; private plants' way in (rules 7 and 8).
7. Power shows now, shows itself and explains demand (rule 9; the page).
8. Checks with street traffic on; play-through; `DESIGN.md`; hand-off.

## Done when

- `npm test` and `npm run smoke` pass.
- Rule tests: each rule above, on the smallest town that shows it.
- A pair: a business with a day's exports stuck on the way sends no more; once they land it sends again.
- With street traffic on, a jam at the road out holds exports back, and a better road clears it.
- Connecting a building with pylons, or building a plant, changes its icon and colour as soon as Build is pressed.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

### What was built (24 Dec 2026)

Branch `stage-5b`, from `main` after stage 5. Save format 13: **a town saved before this stage can't be loaded.**

- **The road is the limit** (`economy/market.js`, `production.js noteExportsHeld`, `loads.js`). A gateway has no trucks-a-day number. An exporter with a day's worth of loads on the way sends no more, says so in its decisions, and while one is held back no new exporter opens (`business.js exportsStuck`).
- **A would-be shop's sales over a whole day** (`shopping.js wouldBuyInADay`, `needs.js wantsDueAt`): each check-in it would be open is planned with what else is open then. Before, it was one check-in's sales read as a day's, and zero at night.
- **Closing:** 6 days' money to open with; closes with its money gone after 5 losing days running (`business.js shouldClose`, `noteLossDay`).
- **Leaving and arriving:** nobody leaves in their first 24 hours (`households.js justArrived`); newcomers, and the homes developers build for them, come only for jobs beyond the people in town looking (`jobsForNewcomers`).
- **Homes:** `cottage`, `house` and `largeHouse` files, drawn as a house in a garden; flats 3×3 and 4×4; Riverside, Millbrook and Tiny laid out again.
- **Low-density residential** (`zones.js` code 5; a home file's `alsoOn`). Where both kinds of residential land are free, developers choose between flats and a house as often as each other.
- **Wind and oil** (`economy/wind.js`; `wind`, `townWind`, `townPower` files). The town water works' code became `town-works.js`, shared by all three town works, with one price for the town's power and one for its water. A private plant opens only when it would pay.
- **Power as it is now** (`economy/grid-now.js`): read afresh the moment something is built. Icons clear at once; the Power and Water overlays show on, short or not connected; wires run between pylons and to buildings, lit while the grid has supply; placing a plant rings every building it would reach and gives its kW; each grid's chart splits the day into homes, shops, farms and industry with a line at now, and one line says why use is low or high.

### Figures

Headless runs on the same made-up layout as the review (land, roads and money free), and two with street traffic on. (The two headless runs were made before the power display was finished; the street runs after it.)

| Run | Day | People | Out of work |
|---|---|---|---|
| Before this stage | 100 | 94 | 38 |
| Now, seed 5 | 100 | 404 | 6 |
| Now, seed 6 | 100 | 269 | 4 |
| Now, streets on, seed 5 | 90 | 292 | 3 |
| Now, streets on, seed 6 | 90 | 188 | 5 |

- Businesses that closed had been open 10 to 22 days (median by run), against about 4 before; 2 to 3 in each run closed within 5 days.
- **The jam pair** (`tests/done-when.js`): with a stop sign on the road out the workshop holds its exports back; with an avenue it sends them again. In the two street runs above no export was ever held back: towns this size don't fill the road out.
- **Speed**, 5,000-person synthetic town, same machine and day: a street minute 25 ms on average against stage 5's 22 ms, and 229 ms at worst on the second day against 131 ms. The 80 ms gate is still missed, as it was in stage 5. Part of it is a bigger town: a block of flats now takes a whole street block.

### Left undone, or found along the way

1. **Money now stops a real town, not trade.** The scripted village (`tests/bot.js`, a $20,000 fund and the default tax) reaches 43 people and stalls: tax of about $130 a day against $113 of road upkeep. At 0.3% tax instead of 0.1% it has $16,600 on day 80 and 54 people, and what stops it is unzoned land. The lever works but nothing on the page points to it. Options: say so on stage 5c's Budget page (planned); a higher starting rate; cheaper road upkeep.
   - **Changed later the same day (owner):** the starting fund is $50,000, not $20,000. Corrected too: money was not the main limit. The scripted village on seeds 5, 6 and 7 has 39, 36 and 39 people on day 80 with $20,000, and 32, 41 and 43 with $50,000. No step waits for money any more, and it is left with about $27,000; what holds it is jobs and free industrial land, because the script zones no more.
2. **Oil plants still open and close** (5 of 8 to 10 opened in a 100-day run): imports at $0.60 a kWh are cheaper, so they sell only at the evening peak.
3. **The Treasury panel sets only the water price.** The town's power price is set on a town plant's card until stage 5c's Budget page.
4. **An avenue along the whole road out costs about $32,000** (64 tiles, two wide). Nobody needs one yet.
5. **The wind is not forecast on the chart**, though `windAt` can be asked about hours to come.
6. **Fixed: the minified page couldn't save.** `save.js` asked each class for its name, and minifying shortens those names, so saving and autosaving threw an error in any page built with `npm run build:min`. The names are now written out in `save.js`, and `tests/save.js` compares a save from the minified engine with one from the readable engine. The page test now prints an error thrown in the page instead of tripping over it, and `SMOKE_PAGE` names another built page to check.
7. **Tiny is out of the fingerprint baseline**: half its plans had come to change nothing. The town itself stays for now, because `zones.js`, `claims.js` and `invariants.js` use it.

### How to play-test

1. `npm run build:min` and open `city-game-exp.html`. Start **New town**. Lay a street, zone residential one side and **Low density** the other: houses come in three sizes with gardens.
2. **Build → Power.** Choose **Wind farm** and move over the map: the buildings it would reach light up. Press Build and watch the icons clear and the wires light.
3. Lay a few pylons to a building with no power, then take one up. It should change the moment you press Build.
4. **Show → Power.** Read the day chart and the line above it, at 03:00 and at 19:00.
5. Raise the property tax to 0.3% early on and see how much further the town goes.
6. Let it run to 60 people or more. Are businesses still opening and closing too often?

The three questions (plan, section 10): was there a decision worth making every few minutes? Could you find the cause when something went wrong? Did what you did change how the town turned out?
