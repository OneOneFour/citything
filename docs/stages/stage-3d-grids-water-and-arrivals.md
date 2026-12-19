# Stage 3d: power grids you can see, a town water works, and people who arrive

Read `docs/plan-game-first.md` and the hand-offs of stages 3, 3b and 3c first. This stage comes from the owner's messages while stage 3c waited for its play-test (19 Dec 2026).

**Starting point.** Branch `stage-3d` from `stage-3c`.

## What the owner asked for (19 Dec 2026)

- "we might need a way to build municipal water (but still allow private water too?) ... both should need to be adjacent to some fresh water i.e the river"
- "we don't see people "drive" into the city, and when they are hired midday they don't go to work yet" — then: "if we don't have cars they dont drive they can walk in BUT there should be an agent that shows them ARRIVING in the city", and "arriving should not really be a special flag, you know "where" the spawn point is".
- "the power and water needs are becoming quite hard to manage ... it's really hard to debug why power or water aren't working when there is capacity ... a "power" network overlay ... where the "grids" are i.e where the connected regions of power are, and what the total available MAXIMUM capacity is, the generated capacity (local + import) and the unit cost for power ... i'm worried places are not buying power properly when its made available instead waiting for their next buying phase"

## Decided by the owner (19 Dec 2026)

- **Town water works:** built by the player in build mode; **the player sets its price** (a lever). Private water works still open by themselves **when the town is short** (everything running is near full), as now.
- **Both kinds of water works need a lot touching fresh water** (the river or the lake). Power plants don't: any industrial land, as now.
- **Grids:** "Power now flows along zoned regions that are developed +/- say 2/3 tile buffer window around developed tiles. everything else needs to be connected with pylons."
- Newcomers **walk** in from the road out (no cars yet), shown on the map; an arrival is just a walk that starts at the road out, no special flag.

## Design

### 1. People arrive, and go to work when hired (done: commit e9ed729)
The trip table leaves a notice for traffic (`town.streetInbox`) when a person's home or work changes, or their row is new. Traffic reads the notices each street minute and works out the rest of that person's day again from where they are, once they aren't on the move: hired at noon, they go to work now if the shift has time left; let go, they walk home; a newcomer walks in from the road out to their home, then their day goes on.

### 2. Power grids (lead)
- **Developed land carries power.** A tile is *covered* if it is within `grid.coverTiles` (2, in settings) of a building's lot (any building: homes, businesses, transformers, plants) or of a **pylon**. Zoned land with nothing built on it carries nothing.
- **A grid** is a joined-up area of covered tiles (side by side, not corner to corner). Each building belongs to the grid its lot is in.
- **Pylons** are drafted in build mode like roads, one per tile (a drag lays a line), on land or road tiles, not water or a lot. Each costs `grid.pylonCost` ($40) and `grid.pylonUpkeepPerDay` ($0.10) from the fund, and covers the tiles around it like a building. A line of pylons joins two grids, or brings power out to a new area.
- **Power stays within a grid.** A home or business buys power only from plants in its grid, and from outside only through transformers in its grid. A power plant's surplus goes out only through transformers in its grid. Each grid has its own share (below). Water is still town-wide in this stage: one water network, no pipes.
- **The share is worked out each check-in**, not once a day, and again whenever supply changes (a plant opens or closes, a transformer or pylon is built or taken down): what the grid can supply in a day ÷ what was asked for in the last day, at most 1. A plant in its first day counts its full output. So new supply helps from the next check-in at the latest, not from midnight.
- **Why power is short is counted** for each grid, for the day so far and yesterday: asked; got; refused because the grid is short (the share); granted but the plants had sold out; granted but the transformers' allowance was used up; and, for homes, couldn't pay. Each figure is in units.
- **The grid report** (`gridReport(town)`), one entry per grid, for the page: its tiles and buildings; its plants and transformers; its **most it can supply in a day** (plants' full output + transformers' capacity); **made and imported today**; asked, got and the reasons for any shortfall; and **unit costs**: the cheapest local price, the import price, and the average paid today.

### 3. Water works by fresh water, and a town water works (subagent A)
- **Fresh water:** a lot touches fresh water if a tile right beside it (not off a corner) is water on the map. The map edge is not fresh water.
- **Private water works** (`config/buildings/water.jsonc`) open only on industrial land touching fresh water (`"needsFreshWater": true` in the building file; `findLot` and `lotProblem` respect it). "What's holding the town back" says so when there's no such land: "Zone industrial land beside the river or the lake for a water works".
- **The town water works** (`config/buildings/townWater.jsonc`): a civic building the player places in build mode (a draft kind, like the transformer), on a lot beside a road and touching fresh water; zoning doesn't matter. It costs `$8,000` from the fund (in its file). It's a business the town owns: its owner is the town fund, so its profit goes to the fund as dividends, and the fund covers it when its cash falls below zero (it never closes for losses). It hires operators (town jobs) like any business. **Its price is the player's**: a lever on the treasury panel (Power and water), starting at its cost price; its pricing decisions are skipped. Demolishing it is free, like a transformer.
- **Private works open when short:** `openMoreUtilities` counts the town water works' capacity with the rest.

### 4. The power overlay and the pylon tool (subagent B, after 2)
- **A Power overlay** (in the overlays list): each grid's covered tiles tinted in its own colour; pylons drawn; buildings with no power at their last check-in marked. Hovering or clicking a grid shows its report: the most it can supply a day, made locally and imported today, asked and got, the reasons for any shortfall, and the unit costs, with numbers first, in plain words.
- **The pylon tool** in build mode: click or drag a line, billed per pylon, undo and redo, like roads.
- A building's card says which grid it's on ("On the grid around Mill Lane: 3 plants, 1 transformer").

## Tasks
1. (lead, done) The street re-plans on a change; newcomers walk in.
2. (lead) Power grids: covered tiles, grids, pylons in the draft and the bill, power within a grid, the share each check-in and on a change, the shortfall counts, `gridReport`; the starting towns still work (pylons added in town.jsonc where their buildings are apart); rule tests.
3. (subagent A, in parallel with 2) Water works by fresh water; the town water works with its price lever; rule tests; the page's build tool and lever.
4. (subagent B, after 2) The Power overlay, the pylon tool, the card line; smoke checks.
5. (lead) Merge, measure, the bot's village (it lays pylons where it needs them, builds a town water works), smoke, documents, hand-off.

## Done when
- Someone hired at noon goes to work that afternoon; a newcomer walks in from the road out.
- Two developed areas apart are two grids, each with only its own plants and transformers; pylons join them.
- A plant opening mid-day helps from the next check-in; each grid's figures say why any power went short.
- Private water works open only beside fresh water; the player can build a town water works and set its price, and the fund takes its profit or covers its loss.
- The Power overlay shows the grids and their figures; the pylon tool works.
- `npm test`, `npm run smoke` and the bot pass; money is conserved.

## Hand-off (19 Dec 2026)

**Built**, on branch `stage-3d` (nothing merged into game-first, nothing pushed):
1. People re-plan their day when their home or work changes (hired at noon: to work now; let go: home), and newcomers walk in from the road out (lead).
2. Power grids: covered land around buildings and pylons, power within its grid, pylons drafted and billed, each grid's share at every check-in and on a change, every ask counted, `gridReport` (lead).
3. Water works beside fresh water; a town water works with the player's price, its profit to the fund and its losses covered (subagent, merged).
4. The Power overlay (grids tinted, a report per grid with a row per plant), the pylon tools, grid lines on cards and the treasury (subagent, merged).
5. What the counts found (lead): water was capped at an import price that can't happen (water never comes from outside) and its affordable wage was worked out at an export price that can't happen, so a water works that sold out stayed at $2 and never hired; and the town opened power plant after power plant of one worker each. Water is now local-only; outside prices bind power only on a grid with a transformer; another plant opens only when the running ones are fully staffed (transformers count for power).

**Checks.** `npm test` (26 suites, with the new `tests/town-water.js`) and `npm run smoke` pass. The grid tests cover cover and grids, power staying within its grid, pylon bills and upkeep, asks adding up, and water's missing outside price.

**The bot's village is worse, and fails its growth checks.** On seed 5 it peaks at 49 people (seed 9: 39), against 72 with grids alone and 92 with the water works alone. What it shows: its water works must stand by the river, 40–55 tiles from the homes (a long walk to work), and wages fall to $11–31 a day, so many households can't pay for water. Without the fresh-water rule it reaches 59. This is balance (where the bot builds, and the wage rule), not a broken rule; the bot is not in `npm test`. Owner's call: zone homes nearer the river in the bot, give the early town a cheaper start for water, or look at wages next.

**Open.**
- Water is one town-wide network (no pipes); say if it should follow cover like power.
- A private power plant can open on industrial land on a grid of its own (it needs pylons to reach the town); the town's want for plants is town-wide.
- A business's asks don't add up exactly (it asks for its last meter reading, then buys what it used); the overlay shows the difference as "granted but not needed in the end".
- The pylon tool lays one per tile; cover reaches 2 tiles, so one every 5 tiles is enough. A spaced drag would be cheaper.
- Riverside's and Millbrook's starting water works aren't beside fresh water (placed by hand, left as they are).

## How to play-test
1. `npm run build`, open `city-game-exp.html`, start a new game on the empty map (older saves are refused: save format 4).
2. Lay a street west from the road out, zone homes and farmland; build the 🔌 transformer beside the homes. Turn on the **Power** overlay: the grid is tinted around the buildings; hover it for its report.
3. Zone industrial land **beside the river** (east, on the road out). With the pylon tool, drag a line along the road from the town to it: the bill says "2 now → 1 after". Without the pylons, a water works there has no power.
4. Watch someone get hired mid-day (their card's stops change at once) and a newcomer walk in from the road out.
5. Try the ⛲ **town water works** beside the river ($8,000): set its price in Treasury → Power and water, and watch the fund take its profit or cover its loss.
6. In the overlay, read each plant's row: "makes about N a day of its M, with X of Y operators" says why a grid is short.
