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

## Hand-off (20 Dec 2026)

**Built**, on the stage's worktree branch (from `stage-3h`; nothing pushed or merged):
1. **Water networks and pipes** (`src/engine/world/water-networks.js`). A network is joined-up road and pipe tiles; a building is on the network of a road or pipe touching its lot (the lower-numbered if two). Pipes are drafted on land or forest ($30, $0.10 a day: settings `water`; draft kinds `addPipe`/`removePipe`), counted in the bill's upkeep and paid at the town's review ("pipe upkeep"). Keys are `w0`, `w1`, …, worked out again when roads or the layout change.
2. **Demand by the hour** (`grid-till.js`, `dispatch.js`). Homes spread their day by `utilities.homeProfile` (breakfast and 18–21 peaks); each grid keeps its homes' load a day (`town.grid.homeLoad`), updated at each household's review and when it leaves, rebuilt when keys renumber. Businesses draw for what they make in each flow (a café: its plan over its open hours).
3. **Dispatch at each flow** (`dispatch.js runGridFlow`, called from `runFlow`): plants round the clock at a 24th of their day an hour (as far as their oil goes), transformers their kW at the import price, cheapest first; each supplier paid its own price, everyone the average, one satisfaction per grid; power first, then water with each works held to its power grid's satisfaction; exports at the full outside price within the transformers' unused kW. Goods are made × satisfaction (parts of a unit carried); a café's offer is cut. The record (`town.grid.hours`) keeps each grid's asked, homes' part, got, offered, price, satisfaction, imports and exports for the last 24 flows.
4. **The till** (`grid-till.js`, node `gridTill`): households pay ahead at their review (capped by cash: the share they can pay is the share of their need they draw, the rest "couldn't pay"), settle at the next; businesses pay as they draw; the till pays plants and imports; its day's remainder goes to or from the fund ("grid settlement", near $0 in practice).
5. **Plants' decisions** (`plants.js`): hire after 2 days fully used at the grid's busiest hour; no wage cuts; lay off one while losing and not needed at the peak; per-grid entry (every plant fully staffed, and yesterday's hours would pay a new one 15% over cost, or the peak short 2 days and it would cover its costs); one opening per grid per 3 days, by place; close after 5 days at a loss, never in the first 5, with the reason ("… cheaper supply on Grid 1 comes first").
6. **Numbers reset** (economy.jsonc, with the reasoning): power 1 worker-day + 2 oil → 400 kWh, 1,200 a day with 3 crew; water 1 worker-day + 10 kWh → 300 units, 1,200 with 4; outside power $0.48 (imports $0.60), export discount 0; transformers 10 / 25 / 60 / 60 kW at $500 / $2,000 / $8,000 / $32,000.
7. **Deleted:** the lottery (`refreshGridShare`, `shareAt`, `askGrid`, `turnedAwayLocally`, `gridTurn`, `gridShort`), allowances (`gridRoomToday`, `useGrid`, `usedToday`), meters (`meterUse`, `billMeters`, `meterCarry`, `lastMeter`), `buyService`, `serviceDay`/`servedToday` for utilities, `openMoreUtilities`, `exportLeftover`'s power branch, `updateUtilityPrices`, `town.svcPrice`/`svcDemand` (now `placePrice`, `townUtilityPrice`, `townDemandADay`), `plantADay`, `supplyADay`, `gridRecord`, settings `hiring.utilityFullAbove` and `production.utilityDemandAveragingDays`.
8. **The page** (built by a sub-agent, reviewed): last-hour dials and chips, the 24-hour chart, the offer stack, water network chips, the water alert and Needs attention lines, the Pipes tool, kW transformer and plant cards, "lost N to power or water cuts today". Save format 9; fingerprint baseline reset; `DESIGN.md` Part 2; plan table row.

**Choices where the document left room** (simplest reading; say if wrong):
- **Businesses aren't in the 24-number table.** Homes all share one profile, so each grid keeps its homes' load a day (× the profile's share of the hour). A business's draw is added at each flow from what it makes in that flow (the flow already visits every business), which is exact. "Totals follow a building changing grid" is tested on households.
- **Businesses pay as they draw**, at each flow, not ahead: they're visited at every flow anyway, so there's nothing to settle. Households pay ahead and settle as the doc says.
- **Power and water flow in parts of a unit** (fractional kWh and litres); the invariant test exempts them from whole units, as it does labour.
- **"Sold out" for a plant**: a local plant that gave all it could while the grid wanted more from beyond the local plants (imports or short) counts that, by its share of the full offers, as customers turned away. So a dear plant fully used at the evening peak raises its price (no cap; warned above 2×).
- **Entry estimate** prices the new plant as the pricing rule would (its staff's wages over what it sells, settled against cheaper offers in three passes). With full-capacity pricing a village could never get a water works (one worker makes 300 units; a village uses 100–150).
- **A water network with no works at all** gets its first after 2 short days whatever its costs (water comes from nowhere else; its 5 days' grace are for the town to grow into it). Power keeps the cost test, so the player's transformer stays the first power decision.
- **The idle-staff floor** in a utility's unit cost is now a setting, `utilities.idleSalesFloorShare` 0.25 (was 0.5 in code), so a village works charges about $1 a unit and pays its worker instead of closing after 5 days.
- **"Few customers"** doesn't fire for a line its grid cut short in the last day (a café whose evening offer was cut showed "few customers" and "selling out" together).
- **Opening a plant on the right grid:** the entry rule is per grid, but the lot finder is town-wide; a want goes ahead only if the lot that fits is on a grid that wants one.
- **Transformer tiers:** 10 / 25 / 60 kW, with the fourth tier ($32,000) at 60 kW too.
- Wires and pulses (section 6's last part) were **not built**: left for a short follow-up, as the doc allowed.

**Found along the way, fixed:**
- 3f's notes: power cost about $3.60 a kWh (now $0.60 imported, $0.48–0.75 local); the grid report's amber state used the crew cap (now `wanted`); the transformer's operators tile used its own count (now `wanted` via the shared staff text). The transformer's kW was being divided by 24 in three places on the page once it became kW.
- The pipe draft kinds were briefly nested inside `removePylon` (caught by the new tests).
- A rule test (`rules.js` waiting list) leaned on a home's price being at its target; it now sets it.

**Found along the way, not fixed:**
- **The villages are smaller.** The bot's most people at once: **26 / 29 / 28** on seeds 3 / 5 / 9 (3h: 50 / 44 / 42); every check passes, money error at most 4.1e-11. The reset makes power and water need far fewer workers (1 worker makes 400 kWh or 300 units, where it made 130 or 100), so the plants employ 1 each instead of 3; fewer jobs, fewer households, less tax, so the script's day-20 step (a second track to the woods, hence a second logging camp: 7 more jobs) never fits the budget. Worth weighing with the owner: it is the reset working as designed, and jobs were already the ceiling in 3h.
- **Small towns pay more for water.** A one-worker works in a village sells 100–150 units a day and prices its idle time: about $0.70–1.05 a unit (100 litres), so a Standard house's bills are about $10 a day (Riverside), not the $5.50 the doc aims for at scale.
- **Riverside's power plant closes** after about 5 days (at its size it costs more than the 10 kW transformer's $0.60), and Riverside is then short in its evenings (60–70% at 18–20). An idling plant's price climbs while it is fully used at the peak (Power Co. reached $2.16 against a cost of $1.09 on day 5, just under the 2× warning).
- **Farms still plan a quarter of the day in each check-in** (3h's note, the owner's call), so they also draw power and water at night now; not made worse in totals.
- A page read right after a layout change shows the last hour's figures under the old keys until the next flow.
- The empty-town smoke scenario's town water works waits for its one worker ("hiring 1") with everyone already employed, so its network stays short for a while.

**Early game** (the bot, 3h's measure): every milestone still within 10 real minutes. Village script, seeds 3 / 5 / 9: first business 06:30 (0.3 min at 2×), settlers 07:30 (0.8 min), first want 06:30, first shortage 15:29–15:32 (lunch out: 4.8 min at 2×, 3.2 at 3×). Smallest start: first shortage 16:07–22:07 (seed 5: power short at a home at 22:07, 8.1 min at 2×, 5.4 at 3×).

**Speed** (`npm run speed`): 0.148 ms a review at 5,000 people (3h 0.129; gate 0.3 met), 0.197 ms at 20,000 (3h 0.204); 20,000 ÷ 1,000 = 1.37 (gate 1.5: **met**, missed since 3f). A flow is heavier: 0.74 ms at 5,000 and 3.3 ms at 20,000 (3h 0.1 and 0.33), about 20 ms a check-in at 20,000. Slowest street minute at 5,000: 63.5 ms (gate 80 met).

**Fingerprint:** every row moved (the grid's state and rules are new). Riverside averages 41.4 households after 200 check-ins (3h 47.8; more spread), the tiny town 12.2 (3h 9.1).

**Checks.** `npm test` passes: 32 suites, with the new `tests/grid-hourly.js` (79 checks for the doc's task tests: the profile adds up, load follows a grid split, one satisfaction, cheapest first and the $0.467 average, imports within kW, the 19:00 peak, round the clock, a works at part power, exports, money every flow through a split, the till's settlement, can't pay, entry at 20% not 10% and the margin lever, staffing and 3-day guards, the hire rule, closing, two networks and pipes, the fit check's "lay pipes"). `npm run smoke` passes with the new pipe, water alert, last-hour dial, chart and stack checks. Screenshots looked at in light and dark (Power overlay with chart and stack; Water overlay with two networks and a pipe; a pipe drafted).

## How to play-test
1. `npm run build`, open `city-game-exp.html`, start a new game (older saves are refused: save format 9).
2. **Tiers:** lay a street, zone homes and farmland, and build a transformer: the bill says 10 kW. Open the Power overlay: the dial reads "using N kW of 10 kW in the last hour"; watch the 24-hour chart fill. As the village grows the 19:00 bars turn red ("Short by 1 kW at 19:00"; the red and the alert wait for 2 short hours). A second transformer is 25 kW ($2,000), a third 60 kW.
3. **Offer stack:** with industrial land zoned, a private power plant may open once the grid is short at its peak 2 days; it appears in the stack beside the transformer, cheapest first. Watch whether it supplies or idles behind the $0.60 imports, and its card's reason if it closes.
4. **Water:** a water works opens on industrial land by the river within a couple of days of homes asking for water. Open the Water overlay: a chip per network in litres an hour.
5. **Pipes:** lay a second street that doesn't touch the first and zone homes there. Its network has no water: "💧 Water network 2 has no water … Show me". In Build, choose Pipes and drag from its end to the first street's road over land: the bill shows pipes × $30, upkeep, and "Water networks: 3 now → 2 after". Build it; the alert clears within the hour and its chip joins the first network's.
6. The fit check: zone commercial on the unpiped street once the town has a works: Town wants says "would fit, but no water reaches the land: lay pipes to it".
