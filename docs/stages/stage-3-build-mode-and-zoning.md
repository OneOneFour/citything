# Stage 3: build mode and zoning

Read `docs/plan-game-first.md` first (section 7 and the appendix especially), then the hand-off notes of stages 1 and 2. This document is the task list for stage 3.

**Goal.** Give the player a game loop. The player becomes the mayor: starting from an empty map, they draft roads and zones in a build mode, commit them, set a tax, and watch the simulation build. Remove the screens left from when this was an economics demo.

**Not in this stage.**
- Construction that takes time and materials (stage 6). Here a committed draft is built at once at fixed prices; the build mode must be made so that stage 6 only changes what "commit" does.
- Road types, junction controls and cars (stage 5).
- The town hall, departments, bonds and services (stage 8). Here the player has one property tax rate with no town hall.
- Land value (stage 9).

**Starting point.** Branch `stage-3` from `game-first`.

---

## Already decided by the owner (18 Dec 2026)

Don't ask these again; build them.

- **Screens.** Go: the shocks tool, "How it works", the price board, and Tiny from the town picker. Stay: the Economy graph tab and the recipe book. "All the numbers" moves into a debug panel.
- **Saving.** The whole town as one JSON file: saved in the browser automatically, with Download and Load buttons.
- **Property tax** is on a plain value per building (no wear). The owner of the building pays, occupied or not. Landlords add the tax to the rent base.
- **Lots are free** to builders until stage 9, which brings lot sales by auction.
- **Households can't buy at a gateway,** so a town with no grocery goes hungry.

## Questions to ask the owner before starting

1. **Who builds homes on residential zones?** Today the player picks a home type and an investor pays. Recommendation: developers build by themselves when homes are short (every home full and jobs open), the home type chosen by lot size, paid by a local investor with enough savings or otherwise an outside one (who then takes the rent out of town). The player's "build homes" tool moves to the debug panel.
2. **How does an empty town start?** There are no customers, so shops won't open, and no jobs, so nobody comes. Recommendation: exporters go first. A farm or logging camp opens on agricultural land when exporting through the gateway would pay; an industrial exporter the same. Their jobs draw the first households to residential lots. Because households can't buy at the gateway, a grocery must be able to open as soon as the first jobs exist (it imports its stock), so the recommendation is that a grocery counts the households about to arrive as customers. Other shops follow by the existing entry rules. Worked example: timber exports at $9 a log, a logging worker makes 16 logs a round, so a camp can pay up to about $140 a round and opens if that beats the wage newcomers accept.
3. **What does the player pay for, and what is the tax rate?** Recommendation: roads only in this stage (a price per tile to build, a smaller one per tile per round to maintain), from one town fund fed by property tax. Zoning is free. Demolishing a building costs its value, paid to its owner. The tax rate starts at 0.1% of value a round (a Standard house valued at $1,400 pays $1.40 a round) and the player can change it. Road building and road upkeep are paid to the outside world. An outside-owned building's tax comes out of that building's own balance, which may go below zero.
4. **Starting money and going broke.** Recommendation: start with a fixed sum; while the fund is below zero a draft can't be committed. Confirm, or choose something harsher (unpaid upkeep closing roads).
5. **The player's "open a business" tool.** Recommendation: move it to the debug panel; zoning is the real way.
6. **Does the town keep running while drafting?** The plan says build mode pauses the town. Confirm, or allow drafting while it runs.
7. **Something to aim at before milestones exist** (stage 10). Recommendation: show the town's size as a name in the top bar (hamlet under 50 people, village under 300, town under 1,500, city above), and nothing more. Alternative: nothing until stage 10.

---

## Design

### Build mode and the draft (`src/engine/world/draft.js` and `src/engine/build.js`, new; page code in `src/ui/build-mode.js`)
- **Where the code goes.** The world engine must not read the economy. `world/draft.js` holds the items, their `problem` and their `apply` (changes to the map). Prices, `estimate` and paying need the treasury, so they live in `src/engine/build.js`, a file above both engines (like `street.js`): `estimateDraft(town, draft)` and `commitDraft(town, draft)`.
- A **draft** is an ordered list of proposed changes. Kinds in this stage: add a road tile, remove a road tile, paint a zone on a tile, clear a zone, demolish a building. Stages 5, 6 and 8 add kinds (road type, junction control, civic building), so a kind is a small record: `{kind, where, …}` plus three functions registered for it: `problem(map, item)` (why it can't be built, or nothing) and `apply(map, item)` in the world, and `estimate(town, item)` (cost now, upkeep per round) in `build.js`.
- Entering build mode pauses the street clock and the review queue. Leaving it resumes them.
- **Ghosts.** The map draws the draft over the real town: proposed roads, zone tints, buildings marked for demolition. An item with a problem is drawn in red with the reason on hover.
- **Editing.** Click or drag to add; drag an item to move it; erase to remove; undo and redo (a history of drafts); "Discard draft".
- **The bill panel** (always visible in build mode):
  - one row per kind of item with count and estimated cost ("Road, 42 tiles: $2,100");
  - upkeep per round before and after;
  - consequences found by checking the draft against the town: buildings cut off from the road, buildings and households demolished, zoned tiles with no road access;
  - the fund now and after.
- **Commit** ("Build") is allowed when no item has a problem and the fund covers the bill. In this stage it applies every item at once and pays the fixed prices to the outside world. It is one function, `commitDraft(town, draft)`, so stage 6 can replace it.
- The draft is not part of the economy and never changes the town until committed. A test must show that entering build mode, drafting and discarding leaves the town's fingerprint unchanged.

### Zones (`src/engine/world/zones.js`, new)
- One zone code per tile: none, residential, commercial, industrial, agricultural. Stored beside the tile codes in the map.
- `findLot` in `src/engine/world/space.js` gains a zone argument: a building's whole footprint must be on tiles of its zone and touch a road.
- Each building file in `config/buildings/` gains `"zone"`. Homes: residential. Café, diner, bistro, noodle bar, grocery: commercial. Workshop, power, water: industrial. Farm, logging: agricultural.
- The hand-made test towns (Riverside, Millbrook) get zones painted under their existing buildings plus some spare zoned land, in `config/town.jsonc`.

### Roads and demolition (`src/engine/world/space.js`)
- `buildRoad(town, x, y)` and `removeRoad`: change the tile and call `roadsChanged`, which rebuilds the road graph around the changed tiles (stage 2).
- A building whose lot no longer touches a road is cut off. It is unreachable in the sense of stage 1's "Travel": nobody can shop or work there and nothing is delivered, from the next review on, with or without the street running. It shows an alert, and its card says why.
- `demolish(town, buildingId)`: residents rehouse or leave at their next review; a business closes.

### The treasury (`src/engine/economy/treasury.js`, new)
- The town is an entity with cash, so the money check covers it.
- **Property tax:** each round, at the building's own review (a home building's, or a business's), its owner pays `taxRate × value`. Each building file gets a plain `value` per quality, with no wear. It is a key of its own, started at today's `buildCost` for homes and `openingCost` for businesses; stage 6 changes what building costs and leaves `value` alone. The owner pays whether the building is occupied or empty. An outside-owned home building pays from that building's own balance (stage 1), which may go below zero: the tax is always paid, and the building gets no repairs until rent brings its balance back up. The player sets `taxRate`. A landlord's rent base becomes upkeep + property tax.
- **Road upkeep:** per road tile per round, paid in the town's review to the outside world.
- A treasury panel: the fund, income and spending per round, the tax-rate control.

### Building by itself
- Residential and starting rules as the owner decides (questions 1 and 2).
- The existing entry rules now need a free lot in the right zone. "Wanted, but no zoned land" is recorded per building type for the demand panel.

### The page
- **Remove:** the "How it works" tab, the price board, the shocks tool, and Tiny from the town picker. World price events still happen by themselves and appear in the news, with a trigger in the debug panel.
- **Keep:** the Economy graph tab (`src/ui/graph.js`, `relations.js`) and the recipe book, which gets a tab of its own now that the Prices tab is gone.
- **Move:** "All the numbers" into the debug panel.
- **Add** one **Town** panel with: the history charts, the news, and a small table of each good's local, import and export price.
- **Build mode** as above, opened by one button; its tools are road, zone (four colours and clear) and bulldozer.
- **Overlays** (one at a time, a button row): zones, wellbeing, out of work, rent, shop prices. Each colours buildings or tiles from a number the cards already show.
- **"What the town wants"** panel, straight from the entry rules: homes (jobs open with no free home), each kind of shop (customers turned away, wants nobody sells), exporters (would pay at today's gateway prices), each with "no zoned land" when that is what's stopping it.
- **Alerts** in the news strip for: a building cut off from the road, the fund below zero, a kind of business wanted with nowhere to go.
- **New game:** the empty map (one road from the edge, some water and forest), or a test town. The empty map's size comes from its entry in `config/town.jsonc`, like every other town's.

### Save and load (`src/engine/save.js`, new)
- `saveTown(town)` returns one JSON string: the town's whole state, the random generator's state, and a format number. `loadTown(text)` gives the town back.
- The town's state must be plain data. Anything that can be rebuilt (route caches, the lot index) is left out and rebuilt on load. This stage's first job is to list what in `town` isn't plain data today and fix it.
- An open draft is not saved.
- The street minute is saved. Where each person is on the street is not: on load each person is put where their day's list says they are at that minute.
- Any later stage that adds to the town's state raises the format number (plan, section 9).
- A save from an older format is refused with a plain message; old saves are not converted.
- The page keeps one automatic save in the browser's storage (every 10 rounds, and on leaving build mode), and offers "Download" and "Load from file".

### The bot (`tests/bot.js`, new)
- A scripted player for the play-through checks of the plan's section 10: a list of drafts, each with the round to commit it at, and tax settings.
- One script builds a small village on the empty map. Its checks come in pairs (with the player it grows; with no player it stays empty) and run at the end of the stage on one seed, not in `npm test`.
- If the village doesn't grow, report what stopped it to the owner; don't tune rules until it passes.

---

## Tasks

1. **(lead) Zones in the world.** `zones.js`, `findLot` by zone, `zone` in building files, zones in `config/town.jsonc`, `tests/zones.js`.
2. **(lead) Roads and demolition in the world,** with cut-off buildings; tests. One test runs on a 256×128 map, to show nothing assumes 128 or a square (plan, section 3.6).
3. **(lead) The draft.** `world/draft.js` (kinds, problems, consequences, apply) and `src/engine/build.js` (estimates, `commitDraft`); `tests/draft.js` (a discarded draft changes nothing; a committed one equals applying its items; a draft that cuts off a building reports it).
4. **Treasury.** `treasury.js`, the property tax in buildings' reviews, road costs; tests (money conserved with tax; a commit is refused when the fund can't cover it; a tax rise raises a landlord's rent at its next review; lever test: raising the tax rate raises the fund's income next round by exactly what owners paid, and lowering it back undoes that).
5. **Building by itself and the empty start,** as the owner decided; the "wanted" records; `tests/bot.js` with the village script.
6. **(lead) Save and load.** `save.js`; `tests/save.js`: a town saved at round 40, loaded and run to round 90 has the same fingerprint as one run straight to round 90; a loaded town passes the money check; a save with a wrong format number is refused.
7. **(parallel) Legacy screens:** remove, keep and move as listed under "The page", and add the Town panel.
8. **(parallel, after 3 and 4) Build mode on the page:** ghosts, editing, undo and redo, the bill panel, commit and discard, the treasury panel.
9. **(parallel, after 5) Overlays, demand panel, alerts, new-game choice, the save and load buttons.**
10. **(lead) Smoke test and documents.** Smoke: start an empty map, enter build mode, draft a road and a zone, read the bill, commit, see a building appear; reload the page and find the town as it was. Update `DESIGN.md` Part 2 and the README.

---

## Done when

- `npm test` and `npm run smoke` pass.
- The bot's village script grows a village from the empty map (about 100 people is the size to aim at, not a pass mark).
- The same map with no player actions stays empty; with roads and zones but a zero tax rate the fund runs out. Both are expected.
- By hand: a player can draft a layout, change their mind several times, see the bill update, and commit; and can go broke by building far more road than the town's tax pays for, and see why on the treasury panel.
- None of the removed screens can be reached; the Economy graph tab and the recipe book still work.
- A town saved, closed and loaded carries on exactly as it would have.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

### Owner's answers (19 Dec 2026)

The questions were asked with every amount per day (since stage 2b a "round" is a check-in, 4 a day).

1. **Homes:** developers build by themselves when homes are short (every home full and jobs open), the home type chosen by the free zoned land it fits, paid by a local investor with enough savings or otherwise an outside one. "Build homes" moves to the debug panel.
2. **The empty start: demand decides.** The player zones commercial land, where groceries and cafés can open, and industrial and agricultural land for export jobs. What opens is decided by a demand figure per kind of business, gauged from the needs, goods and services people want and can't get, counting the households the open jobs will draw as well as those already here. An early town shows high grocery demand. A kind opens on a free lot of its zone when its demand would pay for its lines. The "What the town wants" panel shows the same figures.
3. **Costs and tax:** roads only. $100 a tile to build, $0.50 a tile a day to keep up, both paid to the outside world. Zoning is free. Demolishing costs the building's value, paid to its owner. Property tax 0.1% of value a day (a Standard house worth $1,400 pays $1.40 a day); the player sets the rate. An outside-owned building pays from its own balance, which may go below zero.
4. **Starting money:** a fixed $20,000. While the fund is below zero no draft can be committed; upkeep and tax carry on.
5. **"Open a business"** moves to the debug panel.
6. **Build mode pauses the town.**
7. **Nothing to aim at** until stage 10's milestones (no size names).
8. **Zoning is a live tool, not part of build mode** (owner, said while the stage started). Painting or clearing a zone takes effect at once while the town runs, is never drafted, and costs nothing. Build mode drafts what costs money: roads and demolition. So the draft's kinds are: add a road tile, remove a road tile, demolish a building.

### What was built

Tasks 1–6 and 10 were done by the lead session; tasks 7, 8 and 9 (the page) by subagents in their own worktrees, each reviewed (with screenshots in light and dark) and merged.

- **Zones** (`world/zones.js`, task 1): one zone per tile beside the tile codes. `findLot` takes a zone: a new building's whole lot must be on its zone and touch a road. Each building file names its `zone`; a starting building's lot is zoned for it, and Riverside and Millbrook have spare zoned land. The "edge of town" placement for farms is gone: the zone decides. Zoning is a live tool (owner's answer 8).
- **Roads and demolition** (task 2): `buildRoad` and `removeRoad` (land or forest, no bridges, never the road out), `isCutOff` (no route to the road out), `demolishBuilding` in `build.js`. A cut-off building gets no visitors, no work and no deliveries from its next review: the economy already treated a place with no route as unreachable.
- **The draft** (`world/draft.js`, `build.js`, task 3): items `addRoad`, `removeRoad`, `demolish`, checked in order on a copy of the map; consequences from the copy's road graph; `estimateDraft` (the bill) and `commitDraft` (everything at once at fixed prices, replaced in stage 6).
- **The treasury** (`economy/treasury.js`, task 4): the town is a node (`town`) with a fund of $20,000; property tax at each building's review (0.1% of value a day; `value` added to every building file, homes at their build cost, businesses by quality: a Standard café $3,000, a grocery $5,000, a farm $8,000, power $12,000); road building $100 a tile and upkeep $0.50 a tile a day; demolition pays the building's value to its owner; rent base includes the tax; nothing can be committed while the fund is below zero, and the news says when it goes below and when it recovers.
- **Building by itself** (`economy/developers.js`, `business.js`, task 5): the empty map (`empty`, now the page's default town); developers; entry by demand as the owner described (labour counts the homes developers could build; a must-meet need nobody sells wants its cheapest seller, a grocery; fully staffed exporters that still pay get another; logging camps and workshops now open by themselves); `town.wants` with "no zoned land". `tests/entry.js` (rule tests) and `tests/bot.js` (`npm run bot`).
- **Save and load** (`save.js`, task 6): what wasn't plain data is listed at the top of `save.js`. The random generator and the name counter now keep their state in plain fields (`town.randomState`, `town.namesGiven`); everything else (class instances, config links, shared objects, the indexes in their order, Maps, Infinity) is encoded by the save. Format 1. `tests/save.js`.
- **The page** (tasks 7–9):
  - **Removed:** the "How it works" tab, the Prices tab and price board (its history went with it), and the shocks tool (its triggers are now in the debug panel). Tiny is out of the picker.
  - **Kept:** the Economy graph tab, and the recipe book, which now has a tab of its own.
  - **Moved:** "All the numbers", "open a business" and "build homes" are in the debug panel.
  - **Added:**
    - a Town tab with the charts, the news and a price table;
    - build mode with ghosts, undo and redo, the bill and Build;
    - the live Zones tool and the Treasury panel;
    - cut-off lines, value and tax on building cards;
    - overlays: zones, wellbeing, out of work, rent and shop prices;
    - the Town wants panel and standing alerts;
    - New game & save, with an automatic save in IndexedDB, Download and Load from file.
- **Documents:** `DESIGN.md` Part 2 (zones, roads, building by itself, the treasury, the draft, save and load, the player's tools), `README.md` (how to play), and the plan's table.

### Done when: the figures

- **`npm test` and `npm run smoke` pass.**
  - `npm test` has 22 suites; 6 are new (zones, roads, draft, treasury, entry, save), and the rule test was updated for tax.
  - The smoke test opens on the empty map. There it builds a 3-tile road through build mode with the mouse, and checks the bill ($300), undo and redo, Build (the fund falls $300), and that the clock stood still. It paints a zone, then zones farmland and homes: the first business, Hill Farm, opened on day 5.
  - On Riverside it checks the earlier walkers, cards and midnight. It also checks every overlay's key and the wants panel, and cuts off House 1 through build mode (it appears in the alerts).
  - Download → `loadTown` works, and a wrong format is refused with the town kept.
  - A reload continues the town at the same minute, day and household count.
- **The bot's village** (`npm run bot`, 80 days, one seed per run):

  | Seed | Most people at once | People on day 80 |
  |---|---|---|
  | 5 | 102 | 96 |
  | 9 | 105 | 105 |
  | 1 | 89 | — |
  | 2 | 99 | 93 |
  | 3 | 116 | 116 |
  | 4 | 130 | 130 |

  - On seed 5 it is about 25 people by day 20 and 50 by day 30.
  - The script has three steps: streets with homes, shops, workshops and farmland on day 0; farm lanes and more farmland and industrial land on day 20; more streets, homes and shops on day 40. On some seeds the fund can't pay for the day-40 step until day 44, and the bot waits, as a player would.
  - What stops growth at the end is farmland: the town wants more farms and logging camps, with no free agricultural land.
- **The pairs:**
  - With no player the empty map stays empty: 0 households after 80 days, and the fund only pays the road out's upkeep.
  - With roads and zones but a zero tax rate, the fund goes below zero on day 25.
  - Overbuilding (184 tiles of streets at once, little zoned) runs the fund below zero on day 15–16. On that day road upkeep is $124 a day against $23 of tax, and the treasury panel says so.
- **By hand (the subagents' screenshots, which I checked):** a draft with red problem items and their reasons, a bill naming a cut-off house, a demolished diner (6 jobs) and a zoned tile left with no road; the treasury's "the fund is falling: road upkeep $150 a day is more than tax $53 a day" at a 0.02% rate. Please try this yourself (How to play-test, below).
- **Removed screens can't be reached**, and the graph and recipe book work: both are smoke checks.
- **Saved, closed and loaded carries on exactly:**
  - Riverside and a built empty town saved at round 40 and run to 90 have the same fingerprint as a run straight to 90.
  - The same holds for a save made part-way through a round, and on the street clock.
  - Money is conserved after loading.
- **One run of 4 seeds** (the bot's three plays, seeds 1–4, 80 days each): no crash, money conserved, worst error $1.3e-10 in any round.
- **Scale** (not a gate of this stage; reported because two figures moved):
  - Run in one process, `tests/big-town.js` reports the slowest street minute at 5,000 people as 170–275 ms (limit 80) and 20,000 ÷ 1,000 as 1.68 (limit 1.5).
  - Each size in its own process gives 26 ms for that minute (met). The ratio is 1.66, against 1.58 for `game-first` measured the same way on this machine.
  - A review costs less than before at both sizes: 0.082 ms against 0.094 at 1,000 people, and 0.136 against 0.148 at 20,000. The ratio rose because the 1,000-person synthetic town got cheaper: it has no spare zones, so fewer businesses open.
  - The one-process spikes look like garbage collection after building three big towns; `game-first` shows the same at 20,000 people (585 ms).
  - The town's review now costs about 9 ms at 5,000 people, against 3–5 before (the entry rules look for lots and estimate profits at every check-in).

### Fingerprint baseline

Reset three times, each in the commit that changed behaviour:
1. Zones: new businesses go only on zoned land.
2. The treasury: tax and road upkeep move money from the first round.
3. Developers and the new entry rules.

The save refactor (the random state and the name counter in plain fields) left it unchanged.

### Found along the way (not built)

1. **Growth is slower than your stage 2b aim** of a small community in the first 30–45 minutes of play.
   - The bot's village has about 25–37 people by day 20 and 50–75 by day 30.
   - A day is 4.8 real minutes at 5× and 8 at 3×, so 25 people takes about an hour and a half at 5×.
   - The levers are `migration.arriveChancePerDay` and `mostPerCheckIn`, `developers.mostPerCheckIn`, the `entry` chances, or a faster speed button.
2. **Many small eateries** (stage 2b's item 1, still there): the 100-person village has about 30 businesses, several of them noodle bars and diners.
3. **Logging camps don't need forest:** they open on any agricultural lot, which must be clear land. Options:
   - a camp must touch forest;
   - a forestry zone;
   - leave it.
4. **No bridges:** the player can't lay road on water. Taking up a starting bridge leaves land, because the map doesn't remember what was under a road.
5. **Developers build the biggest home type that fits**, so a new residential area fills with blocks of flats; houses go up only where nothing bigger fits.
6. **New exporters don't look at the gateway's trucks:** "fully staffed and exporting still pays" can open more exporters than 8 trucks a day can carry (Millbrook's old problem). Options:
   - count yesterday's spare truck room;
   - leave it as a jam the player fixes with a second road out (stage 5).
7. **The want for a second water works reads "exporting still pays: about 400 units a day"**, because a utility exports its leftover allowance. The wording could name the network instead.
8. **The economy reads the map** in `findLot`, through `business.js` and now `developers.js`. That is the old pattern, against the rule that the economy never reads the map. A lot search handed over by `town.js`, like the travel estimate, would fix it.
9. **Compensation can leave town:** a demolished home's owner-occupier is paid its value and may then leave town with the money.
10. **A save is large:** Riverside is 0.6 MB at day 2 and 1.7 MB after 200 check-ins. Most of it is each household's working records: needs scored today, shopping, decisions. That is why the page saves to IndexedDB, not localStorage.
11. **The town fund appears in the Economy graph tab** as a node, with tax flowing to it. It seemed useful, so it was left.
12. **Riverside's roads are expensive:** its 300 road tiles cost $150 a day against about $95–210 of tax, so a test town can drift into the red if left long enough.
13. The debug "Open a business" ignores zones (it goes on any land), as debug tools should.
14. `tests/reference/` (stage 1's item 10) is still in the tree.

### How to play-test

1. **Open the page.** Run `npm run build`, then open `city-game-exp.html`. It opens on the empty valley: one road out from the east, $20,000 in the town fund ("Town fund" in the top bar). On a later visit it continues your saved town and says so.
2. **Lay roads.** Open **Build**. The clock stops ("paused: build mode").
   - With **Road**, drag a street west from the end of the road out, and a couple of cross streets.
   - Watch the bill: each tile is $100, and upkeep rises $0.50 a day per tile. Try a tile on the river: it turns red, with the reason.
   - Use **Undo**, **Redo** and **Discard**, then draft again and press **Build**.
3. **Zone land.** Open **Zones** (the town runs meanwhile).
   - Paint residential beside a street, a strip of commercial, industrial by the road out, and two big agricultural blocks. A farm needs 12×12 tiles beside a road.
   - Run at 3× or 5×. Within a few days a farm or workshop opens, developers put up flats, households arrive, and a grocery opens.
4. **Read what the town wants.** **Town wants** lists what it would build next and why, and "No free agricultural land with a road: zone some" when that's what's missing. The alerts under the news say the same.
5. **The money.** **Treasury** shows the fund, money in and out yesterday, and road upkeep.
   - Set the tax to 0 and watch the fund fall; it says why.
   - Overbuild roads until the fund is below zero: **Build** refuses, and the news says so.
   - Put the tax back, and try a higher one: rents rise.
6. **Cut something off.** In build mode, take up the road in front of a shop: the bill names it as cut off. Build it, then click the shop: its card says it's cut off, and the alerts list it. Putting the road back joins it up again.
7. **Overlays.** The **Show** row on the map: wellbeing, out of work, rent and shop prices, each with a key in numbers.
8. **Saving.**
   - Reload the page: the town carries on where it was.
   - **New game & save** → **Download** gives a `.json` file, and **Load from file** brings it back.
   - Riverside and Millbrook are there as test towns.
9. **Without the page:** `npm run bot` (the village script and the pairs), `node tests/save.js`, `node tests/entry.js`.
10. **The three questions** (plan, section 10), for this hand-off:
    - Was there a decision worth making every few minutes?
    - When something went wrong, could you find the cause from the map and the cards?
    - Did what you did change how the town turned out?

### The owner's play-test (19 Dec 2026)

A strong start; the road building and the feel of zoning are good. What came out of it, all taken up in stage 3b (`docs/stages/stage-3b-early-game.md`):
1. Residential built high-density flats straight away; early on it should be detached houses owned by the people in them, with renters later.
2. After zoning, nothing happened for ages at 1×.
3. Zoned land with no road beside it should be paintable but show a warning.
4. The price trends were gone with the price board.
5. It wasn't clear why a town is the way it is (why a business struggles, why the town grows or doesn't).
6. The Economy graph should be laid out on its own, with its own zoom, rather than follow the map.
