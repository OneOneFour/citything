# Proposal 4: power and water, one grid each

Written 19 Dec 2026, after `docs/review-timing-economy-ui.md` and the owner's answer (keep buying and selling with the grid, keep private companies competing; one satisfaction for consumers "made sense"). **Revised** the same day after an independent review: keep the consumer side, rethink the money side. Its findings are folded in and marked *review*.

## Why

- Today power and water are sold like goods: each plant has a price and a daily allowance sold first come first served; a grid's share is a lottery based on yesterday's asks; a household that loses the lottery gets nothing that check-in; businesses pay a meter bill later; transformers have a daily allowance. Three layers of rationing, none of which can be drawn.
- Readable games ration utilities in a sentence: Cities: Skylines II gives every building on a stretch the same share; Factorio slows every machine by the same proportion.
- Competition stays, on the **supply** side: plants offer into the grid and the cheapest supply first.

## What the player sees afterwards

- Each grid has **one satisfaction** and **one price**, shown in kW and litres (owner, 19 Dec: no percentages on the page): "using 19.4 kW of 20.4 kW, $0.47 a kWh". Every home and business on it gets the same satisfaction and pays the same price. (Satisfaction stays a share inside the engine; the page says "enough" or "short by 1 kW".)
- The overlay shows the **offer stack**: each plant's and the transformer's offer as a block, cheapest first, with a line for demand. A new, cheaper private plant appears at the front and supplies first; an undercut plant moves to the back, idles, and its card says why.

## The rules

### 1. Satisfaction: one per grid (works at check-ins today)
- Demand = what the grid's homes and businesses ask for this period (as now).
- Supply = what its plants can make this period + what its transformers can bring in.
- **Satisfaction = supply ÷ demand, at most 1. Everyone on the grid gets the same.**
- A business makes its output × satisfaction (a brownout is a proportional slowdown). A home's power and water needs are met in proportion.
- This replaces the lottery (`askGrid`, `shareAt`, `turnedAwayLocally`) and the all-or-nothing turn (`gridTurn`, `line.gridShort`).

### 2. Who supplies: cheapest first, each at its own price (*review* changed this)
- Plants offer what they can make at their **own price**: cost a unit at yesterday's actual output × (1 + markup). (Today's `unitCost` already counts idle staff for utilities, `pricing.js:47-50`.)
- The town's own works offer at the player's price. Transformers offer imports at the import price, up to their capacity.
- The grid takes offers cheapest first until demand is met. **Each supplier is paid its own price. Everyone on the grid pays the average** of what this period's supply cost.
- One sentence: *plants sell cheapest first at their own price; everyone on the grid pays the average.*
- Why not one uniform price (the first draft)? *Review:* with plants offering at cost and demand that doesn't respond to price, the plant that sets the price never covers its wages (a toy run on the plan's own village lost money at every crew size), and a town works priced at $0.30 could see its customers pay $0.45. Paying each its own offer avoids both, and the stack still shows who wins.

### 3. Private prices stay free, with a warning (owner, 19 Dec: "no cap, just warn")
- Private plants keep today's price rule (it rises while they sell out), with no cap; above 2× cost the player is warned. Cheapest-first supply means a gouging plant sells only what nobody cheaper can.

### 4. Power first, then water (*review*)
- Take water out of the power recipe (2.5 per 130 units today: under 2% of output, and 2.5 isn't a whole-number batch). Then power is solved first, and water second, using power's satisfaction (a water works needs power). A fixed order, nothing circular.

### 5. Households buy what they can pay for (*review*: no arrears)
- As today (`production.js:927-934`): a household's satisfaction is what it paid for ÷ its load. No credit, no cut-offs, nothing unpaid for a plant to carry. Proposal 1's wage floor makes going short for money rare.

### 6. Money moves at reviews: the grid keeps a till (*review*)
- Plants are paid from the grid's till each period. Buildings pay into it at their own review, for the periods since their last, from the grid's price record. No period has every building paying at once (house rule: no review scans every agent).
- Each grid's demand total is updated as each building is reviewed.

### 7. Plants decide (at check-ins), with a gap between opening and closing (*review*)
- **Hire** when the plant was used to its full output at the peak on 2 days running. No wage cuts for losses.
- **A new private plant opens** only when every plant on the grid is fully staffed (today's guard, `business.js:1031-1061`, which stopped the stage-3d run of one-worker plants), and either a new plant added to yesterday's stack would clear its costs by `utilities.entryMargin` (15%) at the town's actual staff speed, or satisfaction at the peak was under 1 on 2 days running. At most one opening per grid every `utilities.daysBetweenOpenings` (3).
- **Close** after 5 days of losses, never in the first 5 days, and lay off first.

## Numbers to reset (once, with the reasoning in config)

Today a Standard house's power and water (6 units of each a day) cost about **$42 a day** on Riverside at day 5, against a median wage of $64: two-thirds of a household's basic costs. The aim is about 10%.

- **Power:** 1 worker-day + 2 oil → 400 units (no water). Oil arrives at about $37 with haulage (*review*), so (100 + 74) ÷ 400 = **$0.44 a unit** at full speed; more when staff are slow (efficiency divides inputs, unless proposal 1 makes speed divide labour only). A plant's most a day: 1,200 with a crew of 3.
- **Outside power price:** from 2.2 to about 0.48, so imports cost about $0.60 with the grid's premium. **Export discount** from 0.4 to about 0.1, or exports would earn $0.29, below any plant's cost (*review*).
- **Water:** 1 worker-day + 10 power → 300 units, about **$0.30**.
- A Standard house: about $4.50 a day, 7% of the median wage.
- **Transformers** keep today's daily capacities (100 / 300 / 300) until hourly flows exist. Restated per hour, they'd cover far more (*review*: 10/25/60 an hour would be 240/600/1,440 a day, a big change to say out loud).
- A plant beats importing only while its staff work above about 73% speed. Under proposal 1's remap, that's wellbeing above about 31%.

## With hourly flows (proposal 3, step 3)
- **Load profiles:** homes peak morning and evening (`utilities.homeProfile`, 24 numbers); businesses draw in their hours. A prototype on Riverside put the peak at 19 an hour against a transformer's 100 a day (4.2 an hour): peaks become the real constraint.
- **Plants run round the clock;** staff set how much, not when. The prototype showed a plant producing only in its staff's 9–17 hours leaving the evening dark. That alone also fixes water's 0% evenings in the owner's save, so the water tank is left for later (*review*).
- Transformer capacity per hour, the offer stack drawn per hour, and a warning only after 2 short hours.
- Without proposal 3, peaks average out inside 6-hour check-ins, so these parts do little (*review*).

## What it deletes (*review* completed the list)
- **Engine:** the lottery (`refreshGridShare`, `shareAt`, `askGrid`, `turnedAwayLocally`); allowances (`gridRoomToday`, `useGrid`, `usedToday`); meters (`meterUse`, `billMeters`, `meterCarry`, `lastMeter`); `buyService`'s three seller loops; `gridTurn` and `line.gridShort`; utilities' daily allowance (meals and coffee keep theirs until proposal 3 step 2); the utility branches of the price and wage rules; `openMoreUtilities`; `exportLeftover`'s power branch.
- **Changed, not deleted:** `utilityAskedThisRound` and `svcDemand` (fed into `openMoreUtilities`, wants, `townWaterCostPrice`, `town.js:485`, `utilityDemandAt` and `expectedProfit`) become each grid's demand; `svcPrice` and `updateUtilityPrices` (used for home choice and budgets: `homes.js:54`, `shopping.js:113`, `queries.js:678`) become each grid's price.
- **Page:** `grid-report.js` (629 lines), `overlays.js`, `treasury-panel.js`, `problems.js`, `inspector.js:1016`.
- **Tests:** `tests/grid.js` (most of it), `gateways.js:55`, `entry.js:196-201`, `town-water.js:269-275`, `page-smoke.js:778`, `bot.js`, `treasury.js`, `zones.js`, `save.js`, the fingerprint baseline.
- **Save format:** bumped. After that the day-56 save is refused, so any more diagnosis on it comes first.

## Config

```jsonc
"utilities": { "entryMargin": 0.15, "daysBetweenOpenings": 3, "closeAfterDays": 5, "graceDays": 5, "hireAfterFullDays": 2 }
```
Recipes, the outside power price and the export discount in `economy.jsonc`.

## Tests (`tests/grid.js`, rewritten)
1. **One satisfaction:** demand 20, supply 15: every building gets 75%, and a business makes 75%.
2. **Cheapest first, each at its own price:** offers of 10 at $0.40 and 10 at $0.60 against demand 15: the first supplies 10 and is paid $0.40 a unit, the second 5 at $0.60, and everyone pays the average, $0.467.
3. **Imports within capacity.**
4. **Power then water:** a water works on a grid at 50% power makes at most 50%.
5. **Price rule:** a utility that sells out keeps cost plus margin.
6. **Entry:** no new plant while one is short of staff; one when the stack would clear 20% above a new plant's cost; not twice within 3 days (lever test on `entryMargin`).
7. **Money conserved** every check-in, with the till.

## Tasks
1. Satisfaction per grid; output and needs by satisfaction; delete the lottery (lead).
2. Cheapest-first supply at own prices, the average price, the till; delete meters and seller loops.
3. The price rule; power before water; reset the recipes and prices.
4. Plants' decisions and entry.
5. The page's grid figures from the new state (with proposal 5); tests; save format; the bot on seeds 3, 5 and 9.
6. With proposal 3: profiles, round-the-clock plants, hourly transformer capacity, the drawn stack.

## Done when
- Every building on a grid shows the same satisfaction and pays the same average price.
- A cheaper private plant supplies first; an undercut plant idles and then closes, and its card says why.
- The old rationing code is gone; `npm test` passes; money is conserved.

## Questions for the owner
1. Each plant paid its own price with consumers paying the average (recommended), or one uniform price (which needs a rule for its price in a shortage)?
2. Water stays town-wide (recommended for now), or follows cover like power?
3. Later: who gets power first in a shortage (homes, then services, then industry) as a policy lever?
