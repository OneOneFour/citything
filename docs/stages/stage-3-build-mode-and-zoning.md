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
