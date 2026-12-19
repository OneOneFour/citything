# Stage 3i: power and water, one grid each (by the hour)

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3c, 3d, 3g and 3h, then `docs/proposals/4-grid-market.md` (the reasoning, the prototype's numbers and the independent review) and `docs/proposals/5-seeing-the-town.md` (piece 6). This document is the task list. (Written 19 Dec 2026; it follows the hourly clock, stage 3h, so the grid is built hourly from the start.)

**Why.** Power and water are sold like goods: a daily allowance per plant, first come first served; a lottery per grid on yesterday's asks; meter bills afterwards; a daily allowance per transformer. Three layers of rationing, none of which can be drawn or explained in a sentence. A Standard house's power and water cost about $42 a day against a median wage of $64. And evening peaks, which the owner wants to see, can't exist when supply is counted by the day.

**Starting point.** Branch `stage-3i` from `stage-3h`.

**Not in this stage.** Unpaid bills. A water tank. A priority order in shortages (a later policy lever).

## Decided by the owner (19 Dec 2026)
- Buying and selling with the grid, and private companies competing, stay.
- One satisfaction for everyone on a grid.
- **Private works set their own prices, with no cap**; the player is warned above 2× cost (stage 3e's "overcharging" cause). The town's own works, at the player's price, is the answer.
- Shown in kW and litres (stage 3f), by the hour.
- Defaults accepted from the review: each supplier is paid its own price and everyone pays the average; exports pay the full export price (discount 0).

## Decided by the owner before the 3f–3i run (19 Dec 2026, after stage 3e)
1. Transformer tiers 10, 25 and 60 kW, priced as today (as recommended).
2. **Water follows the roads, with pipes to join gaps** (not one town-wide network): "connected via roads if present; if no road connection, may use pipes to join the gap". See design section 7.

## Design

### 1. Demand by the hour
- Each home and business has a load a day for power and water (from its recipe and planned output, or its home type and quality, as now), spread over the day by a **load profile**: homes peak morning and evening (`utilities.homeProfile`, 24 numbers in `settings.jsonc`); a business draws in its open hours. With `flowsPerCheckIn` at 3, a flow covers two hours of the profile.
- Each grid keeps a 24-number demand total, updated as each building is reviewed (its old contribution out, its new one in), and when a building opens, closes or changes grid. Grid keys renumber after layout changes (`coverage.js`), so totals are rebuilt then.

### 2. Supply and dispatch, at each flow
- **Plants run round the clock;** staff set how much, not when (today plants work 9–17, which left the prototype's evenings dark). A plant offers its day's capacity ÷ 24 an hour, at its own price.
- **Private plants' price:** the price rule as today (cost plus markup, rising while it sells out), with no cap. **The town's works:** the player's price. **Transformers:** imports up to their hourly capacity, at the import price.
- **Cheapest first:** the grid takes offers cheapest first until the hour's demand is met. Each supplier is paid its own price. **Everyone on the grid pays the hour's average.**
- **Satisfaction** = supplied ÷ demand, at most 1, the same for every building on the grid. A business makes its flow × satisfaction; a home's needs are met in proportion.
- **Exports:** after demand is met, local plants' spare output priced at or below the export price goes out through the transformers' unused hourly capacity, paid the export price (discount 0: $0.48).
- **Power first, then water:** water comes out of the power recipe, so power is solved first and water second, using power's satisfaction at the water works.
- **Services** (stage 3g's meals and coffee) use their building's average power and water satisfaction over its open hours in the check-in.

### 3. Money: paid ahead, settled by a till
- At its review, each home and business pays ahead into a town-wide **grid till** for the coming check-in: its expected draw × the last average price, capped by what it can afford (a household that can't afford all of it gets that share; "can't afford power" shows on its card).
- At each flow, plants are paid from the till for what they supplied, at their own price; imports are paid to the outside world, exports paid by it.
- At the building's next review the till settles the difference (a refund if it drew less, a top-up within its means if more). What the till is left with at the end of a day goes to or from the town fund, shown on the treasury as "grid settlement".
- The till counts in `townMoney` (`queries.js:632`), so money is conserved every flow.

### 4. Plants decide (at check-ins), with a gap between opening and closing
- Hire when used to its full output at the evening peak 2 days running. No wage cuts for losses.
- A new private plant opens only when every plant on the grid is fully staffed and either the stack would pay a new plant 15% over its costs at the town's actual staff speed, or the peak was short 2 days running; at most one opening per grid every 3 days (kept town-wide by place, since grid keys renumber).
- Close after 5 days of losses, never in the first 5, laying off first.

### 5. Numbers reset (in config, with the reasoning)
- Power: 1 worker-day + 2 oil → 400 units (no water), about $0.44 at full speed; a plant's `maxOutput` 390 → 1,200 with a crew of 3.
- Water: 1 worker-day + 10 power → 300 units, about $0.30; `maxOutput` 400 → 1,200.
- The outside power price about 0.48 (imports about $0.60 with the grid's premium); export discount 0.
- A Standard house's power and water: about $4.50 a day at cost, about $5.55 with the 25% markup (7–9% of the median wage).
- Transformer tiers as the owner answers.

### 6. What the page shows (the parts that need the grid)
- Stage 3f's dials and chips become hourly: "using 19.4 of 20.4 kW" this hour; "short by 1 kW at 19:00".
- **The Power panel's 24-hour chart:** kW in use against kW available, short hours in red.
- **The offer stack:** each supplier a block, cheapest first (width kW, height price), a line for kW in use; a monopolist's high block is visible.
- **Wires and pulses on the overlay:** wires along road and pylon tiles in each grid; pulses outward from each source by distance (tiles bucketed by distance mod 8 into cached paths, one bucket lit a frame); bright when enough, dim and red when short; a ring on each source showing output against its most. (If the stage runs long, this part can move to a short follow-up.)
- A warning only after 2 short hours in a row.

### 7. Water networks: along the roads, pipes for the gaps (owner, 19 Dec 2026)
- A **water network** is a joined-up set of road tiles (side by side) plus **pipes**; a building is on the network of any road or pipe tile touching its lot (its lot touches a road by the lot rule, so every building is on one). Two road networks with no road between them are separate water networks until pipes join them.
- **Pipes** are a build-mode item like pylons: drafted on land or forest (not under a building, not on water), billed per tile (`water.pipeCost`, `water.pipeUpkeepPerDay` in config), drawn on the Water overlay. A pipe tile joins whatever road or pipe tiles it touches side by side.
- Dispatch (section 2) runs per water network, as power runs per grid. A water works supplies only its own network.
- The Water overlay outlines each network with a name chip ("Water network 2 · 0 of 300 litres an hour"), and 3f's alert and news line for a grid with no supply cover water networks too ("💧 Water network 2 has no water: ... Show me").
- The fit check (`world/fit.js`) waits for water as it waits for power: once the town has water somewhere, a business that uses water fits only on a road network that has a water works (or pipes to one), and says "lay pipes to it".
- Tests: two road networks are two water networks until a pipe joins them; a works on one doesn't supply the other; a pipe joins them and both are supplied; the fit check says to lay pipes.
## What it deletes
The lottery (`refreshGridShare`, `shareAt`, `askGrid`, `turnedAwayLocally`, `gridTurn`, `line.gridShort`); allowances (`gridRoomToday`, `useGrid`, `usedToday`); meters (`meterUse`, `billMeters`, `meterCarry`, `lastMeter`); `buyService`'s three seller loops; utilities' daily allowance (`serviceDay`, `servedToday`, which stage 3g left for utilities); `openMoreUtilities`; `exportLeftover`'s power branch. `svcDemand` and `svcPrice` become per grid (used by `homes.js:54`, `shopping.js:113`, `queries.js:678`, `town-water.js:130`, `pricing.js:293` and `379`). The page's grid figures (`grid-report.js`, `overlays.js`, `treasury-panel.js`, `status.js` from 3f) read the new state.

## Tasks
1. (lead) Load profiles and each grid's demand totals. Tests: a home's day of load adds up to its daily need; totals follow a building changing grid.
2. (lead) Dispatch at each flow: round-the-clock plants, cheapest first, the average price, satisfaction, exports, power before water. Tests: demand 20 and supply 15 give everyone 75% and a business 75% of its flow; offers of 10 at $0.40 and 10 at $0.60 against 15: paid $0.40 and $0.60, everyone pays $0.467; imports stay within the transformer's hourly capacity; a 19:00 peak is short while a flat hour is fine; plants supply round the clock whatever their staff's hours; a water works at 50% power makes at most 50%; spare power exports at $0.48 within transformer capacity.
3. (lead) The till: paid ahead, settled at the next review, the day's remainder to the fund. Tests: money conserved every flow, including through a grid split; a household that can't pay gets its affordable share and the cause.
4. (lead) Plants' decisions. Tests: no new plant while one is short of staff; entry at 20% over cost, not at 10%; not twice in 3 days; the hire rule; closing after 5 days of losses but never in the first 5.
5. (lead) Numbers reset; delete the old machinery; the starting towns still run.
6. (parallel, after 2) The page: hourly dials and chips, the 24-hour chart, the offer stack.
7. (parallel, after 2) Wires and pulses; smoke read-backs (`drawnWires()`; a short grid's pulses are red).
8. (lead) Save format up; fingerprint; `DESIGN.md` Part 2; the bot on seeds 3, 5 and 9; speed at 5,000 and 20,000 people; hand-off.

## Done when
- Every building on a grid shows the same satisfaction and pays the same average price, hour by hour.
- An evening peak can be short of power for a visible reason, and the panel shows it.
- A cheaper private plant supplies first; an undercut plant idles and then closes, and its card says why; a lone private works can overcharge and the player is warned.
- The old rationing code is gone; `npm test` and `npm run smoke` pass; money is conserved.

## Hand-off
At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
