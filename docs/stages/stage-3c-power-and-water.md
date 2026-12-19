# Stage 3c: power and water are the town's to build

Read `docs/plan-game-first.md` and the hand-offs of stages 3 and 3b first. This is the task list for stage 3c, from the owner's play-test of 3b and a design note on utilities (19 Dec 2026, an Opus subagent; its text is in the session's scratchpad, summarised here).

**Why.** Today power and water come from an outside network in any amount at the outside price ±10%, so a town never has to build them: no decision, no place on the map, no lever. And a local plant saves almost nothing. The owner wants local development to matter.

**Not in this stage.** Public (town-owned) plants and the price lever on them (stage 8). Pipes and wires: none (a lot on a road is connected, as decided before). Water mains.

**Starting point.** Branch `stage-3c` from `stage-3b`.

## Decided by the owner (19 Dec 2026)

- **No grid link at all until the player builds a transformer.** A new town has no power from outside.
- **Water never comes from outside.** Only a local water works makes it (and a water works needs power), so the first transformer is what lets a water works, and then a power plant, run.
- **Transformers:** the first is very cheap, small, and needs no jobs to run. Later ones cost more, on an accelerating scale, and need jobs to run.
- **Before there is power, settlers and businesses still come, and go without** (the map and cards show it).
- **Power flows out through transformers too,** within their capacity (the town selling its plants' surplus).
- **When supply is short, it is shared out at random** among those who ask.
- **Icons on the map:** a building with no power (and no water); a home whose people have been out of work for several check-ins; a business that keeps losing money or has no staff.

## Design

### Supply (`economy/production.js` `buyService`, `economy/market.js`, a new `economy/grid.js`)
- **Power** comes from local plants first (cheapest first, as now), then from outside through the town's transformers, up to their **capacity a day** (imports and exports together, a day's allowance like a road out's trucks), at the outside price × (1 + `grid.importPremium`). Nothing beyond that.
- **Water** comes only from local water works.
- **Exports:** a plant's leftover allowance can go out through the transformers, within their capacity left today, at the outside price × (1 − `grid.exportDiscount`).
- **The town's share** (`grid.js`), worked out at the start of each day, for power and for water: what the town could supply in a day (its plants' capacity, plus the transformers' for power) ÷ what was asked for yesterday, at most 1. With no supply at all it is 0.
- **Shared out at random:** each time a home or a business asks for power (or water), it gets it with the town's share as the chance (the town's random numbers); otherwise it goes without this time. A business that goes without power or water makes nothing that check-in (its line's capacity is 0 then); a home goes without its units due. Over a day, about the supply is handed out. When the share is 1 nobody misses out.
- The cards say so: "No power at the 12:00 check-in: the town is short (it can supply about 70% of what's asked)".

### Transformers (`config/buildings/transformer.jsonc`; a draft kind; `economy/grid.js`)
- A small civic building (2×2) the player places in build mode on any land beside a road, with a route to the road out. Not a business: the town owns it.
- **Tiers** (first guesses, in its file): the 1st costs $500, brings 100 power a day, no jobs; the 2nd $2,000, 300 a day, 1 operator; the 3rd $8,000, 300, 2 operators; the 4th and on $32,000, 300, 3 operators. Upkeep $2 a day each.
- **A staffed transformer's capacity scales with its staff** (2 of 3 operators: two-thirds). Its operators are town jobs: they show as open jobs, newcomers come for them, and their wages (the operator's starting offer) are paid from the town fund. A transformer that's cut off brings nothing.
- Demolishing one removes its capacity.

### Icons (page)
- **No power / no water:** a building that went without at its last check-in.
- **Out of work:** a home where a household has had nobody working for `icons.outOfWorkCheckIns` check-ins (8: two days).
- **Struggling:** a business that has lost money on average for `icons.losingDays` days (2), or has no staff after its first day.
- Each icon's card line says why.

### The early game
The town starts with nothing: settlers and businesses come and go without until the player builds the first transformer, which "What's holding the town back" names first: "No power: build a transformer". The bot's village script builds one at the start.

## Tasks
1. (lead) The grid: supply limits, the town's share, random rationing, no water from outside, exports within capacity; rule tests.
2. (lead) Transformers: building file, draft kind and bill, capacity by tier and staff, town jobs paid from the fund; rule and lever tests (a transformer ends a power shortage; demolishing it brings it back).
3. (lead) What's holding the town back names power and water; the bot builds a transformer; the play-through pair (with a transformer the village grows; without one it doesn't power up).
4. (parallel, after 1–2) The page: the transformer in build mode, the icons, the cards' lines, the grid on the treasury or a power panel.
5. (lead) Measure, smoke test, documents, hand-off.

## Done when
- With no transformer, no power or water is ever bought from outside, and the town says why.
- A transformer brings in at most its capacity a day; a staffed one only its staffed share; demolishing it takes it away.
- When short, about the town's share of requests get power, chosen at random, and those that don't make nothing or go without, with icons and card lines saying so.
- The bot's village (with a transformer) still grows; money is conserved; `npm test` and `npm run smoke` pass.

## Hand-off
