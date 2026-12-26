# city-game-exp: the game-first plan

Written 18 December 2026. This is the project's one plan. It is meant to be read on its own, by a person or an AI coding session with no other context. It says what the project is, what state the code is in, what was found wrong with the earlier direction, what to build, how to run the work, and (section 11) what happens to each file of the existing code.

**Status.** Stages 1, 2 and 2b are built and accepted; stages 3 to 3i are built and play-tested by the owner, and 3j is accepted (20 Dec 2026), all merged into `main` and `game-first` (see each document's hand-off); stages 3e–3i were added on 19 Dec 2026 from `docs/review-timing-economy-ui.md` and `docs/proposals/` (the owner's play-test found the early town collapsing, zoning that did nothing visible, and a page too full of text); the rest is not built. The plan mixes three kinds of statement, and the appendix "Who decided what" lists which is which:
- **Decided:** the owner chose it on 18 Dec 2026, in their own words or by picking an option.
- **Design:** the plan author's way of carrying a decision out. The owner has read it but not confirmed it line by line. The larger ones are each a question at the start of the stage that builds them.
- ***Proposed:*** the plan author's recommendation on something the owner hasn't decided; marked where it appears. (After the owner's answers of 18 Dec, none remain in the plan; the stage documents still have their own questions.)

**Stage documents.** Each stage has its own task list:

| Stage | Document | State |
|---|---|---|
| 1. The round economy | `docs/stages/stage-1-round-economy.md` | built and accepted 18 Dec 2026 |
| 2. The street day | `docs/stages/stage-2-street-day.md` | built 18 Dec 2026, accepted 19 Dec 2026 |
| 2b. Real days | `docs/stages/stage-2b-real-days.md` | built 18–19 Dec 2026, accepted 19 Dec 2026 (merged with stage 2) |
| 3. Build mode and zoning | `docs/stages/stage-3-build-mode-and-zoning.md` | built 19 Dec 2026, play-tested by the owner (notes in its hand-off) |
| 3b. The early game comes to life | `docs/stages/stage-3b-early-game.md` | built 19 Dec 2026, play-tested by the owner (qualities and utilities followed) |
| 3c. Power and water are the town's to build | `docs/stages/stage-3c-power-and-water.md` | built 19 Dec 2026, play-tested by the owner with 3i (20 Dec 2026) |
| 3d. Power grids you can see, a town water works, people who arrive | `docs/stages/stage-3d-grids-water-and-arrivals.md` | built 19 Dec 2026, play-tested by the owner with 3i (20 Dec 2026) |
| 3e. The economy holds, and zoning explains itself | `docs/stages/stage-3e-economy-holds.md` | built 19 Dec 2026 (see its hand-off), play-tested by the owner 20 Dec 2026 (good; the tweaks became 3j) |
| 3f. Seeing the town | `docs/stages/stage-3f-seeing-the-town.md` | built 20 Dec 2026 (see its hand-off), play-tested by the owner 20 Dec 2026 (good; the tweaks became 3j) |
| 3g. Fields, forests and mealtimes | `docs/stages/stage-3g-land-and-mealtimes.md` | built 20 Dec 2026 (see its hand-off), play-tested by the owner 20 Dec 2026 (good; the tweaks became 3j) |
| 3h. The hourly clock | `docs/stages/stage-3h-the-hourly-clock.md` | built 20 Dec 2026 (see its hand-off), play-tested by the owner 20 Dec 2026 (good; the tweaks became 3j) |
| 3i. Power and water, one grid each (by the hour) | `docs/stages/stage-3i-one-grid-each.md` | built 20 Dec 2026 (see its hand-off), play-tested by the owner 20 Dec 2026 (good; the tweaks became 3j) |
| 3j. Build tools, public utilities and plain money | `docs/stages/stage-3j-tools-and-money.md` | built and accepted by the owner 20 Dec 2026 (see its hand-off) |
| 4. Traffic lab | `docs/stages/stage-4-traffic-lab.md` | accepted 20 Dec 2026 on branch `stage-4` (see its hand-off) |
| 5. Traffic in town | `docs/stages/stage-5-traffic-in-town.md` | accepted 21 Dec 2026 on branch `stage-5` (see its hand-off; the scale figure not met as written) |
| 5b. Growth | `docs/stages/stage-5b-growth.md` | accepted 26 Dec 2026 on branch `stage-5b` (see its hand-off), except the low-density zone, which stage 5c replaces with conditions |
| 5c. The page | `docs/stages/stage-5c-the-page.md` | built 26 Dec 2026 on branch `stage-5c` (see its hand-off); waiting for the owner's play-test |
| 6. Construction | `docs/stages/stage-6-construction.md` | not started (after 7) |
| 7. Household levels | `docs/stages/stage-7-household-levels.md` | not started |
| 9. Land value | `docs/stages/stage-9-land-value.md` | written early, 24 Dec 2026; not started |
| 8, 10–12 | outlined in sections 7 and 8; their documents are written when they come up | — |
| Side task (optional) | [Restyle the page with rkui](stages/side-task-rkui.md) | not started; after stage 3i (owner, 19 Dec 2026) |

---

## 1. The project in one page

**The name.** The project's working name is `city-game-exp`. It was called "Tiny town" until 18 Dec 2026, and the repository folder, `package.json`, the built page (`tiny-town.html`) and the page's title still say so. Stage 1 renames them (the folder is the owner's to rename). "Tiny" also stays as the name of the smallest starting town.

**What it is.** `city-game-exp` is a browser city-builder in plain JavaScript. The long-term aim is a SimCity-style game where the player builds a city of thousands of people, and where a real economic model (households, businesses, prices, wages) gives more interesting road, zoning and policy decisions than a standard city-builder. It should be fun to dig into why the town is doing what it's doing.

**What exists today** (git tag `before-game-first-2026-12-18`, commit `d45c09c`):
- A tile map (10 m tiles) of land, road, water and forest, drawn with Canvas 2D. Buildings sit on lots. Every starting town is 128×128 today; the size is set per town in `config/town.jsonc` and the code reads it from the map.
- People live in households of one or two adults, and walk the roads on a clock that counts game minutes. They go to work, lunch, coffee and the shops.
- An economy of households and businesses. A business is a set of production lines with recipes, staff, a wage and a price, at one of four quality levels (Poor, Standard, Good, Enhanced). Money is conserved and checked.
- An "outside world" that buys and sells goods at drifting prices.
- Three starting towns laid out by hand: Tiny, Riverside (about 45 people) and Millbrook (about 100).
- About 25,700 lines of ES modules under `src/`, bundled by esbuild into one file, `tiny-town.html`.

**Where things are.**

| Path | What |
|---|---|
| `src/engine/core/` | config loading, entities, the money ledger, queries, utilities |
| `src/engine/economy/` | households, people, needs, shopping, production, pricing, homes, deliveries (about 12,000 lines) |
| `src/engine/world/` | the map, lots, routes |
| `src/engine/traffic/` | trips and positions of walkers and vans (about 1,100 lines) |
| `src/engine/town.js`, `day.js`, `clock.js` | set-up and scheduling |
| `src/ui/` | map, inspector cards, panels, controls |
| `config/*.jsonc`, `config/buildings/*.jsonc` | every number: goods, recipes, needs, behaviour, one file per building type |
| `tests/` | Node test suites, a headless-Chrome smoke test, a behaviour fingerprint, a balance report |
| `DESIGN.md` | Part 1: the original full-game design ideas. Part 2: how the simulation works at the tag (stage 1 rewrites it). |

**Commands.** `npm run build` · `npm test` · `npm run smoke` · `npm run fingerprint`.

**Older documents.** The earlier roadmap, the Phase 2 design, a log of the 16–18 Dec session and a hand-off note were deleted when this plan was written. They are in the tag: `git show before-game-first-2026-12-18:ROADMAP.md` (also `docs/phase-2-people.md`, `docs/session-2026-12-16-to-18.md`, `docs/remaining-tasks.md`, `docs/next-session-prompt.md`). The earlier decisions that still stand are in the appendix of this plan.

**Returning to the old code.** `git checkout before-game-first-2026-12-18`.

---

## 2. What the review found

On 18 Dec 2026 the owner asked for a review, worried that recent work had gone too far towards economic realism and unattended stability, and away from a game. The review found:

1. **The timescale choice caused most of the complexity.**
   - `DESIGN.md` Part 1 describes a two-tier simulation: a fast layer shows a *representative* day, and reports averages to a slow economy.
   - The earlier roadmap chose the opposite: consecutive days, with the economy keeping its daily tuning.
   - To keep a minute-level world and a daily economy exactly consistent, a lot of machinery was built: each sale settling at the moment a person decides to go, pantries at home, days-of-cover rules for stock, input orders carried by specific vans, reviews triggered by events, production worked out through opening hours.
   - The result is slow to play. A day takes 8 real minutes at standard speed, and prices move 0.3% a day on 30-day averages, so a visible economic change takes 4–13 real hours at watchable speed.
2. **There is no traffic simulation yet.** `src/engine/traffic/movement.js` works out each walker's position along a precomputed route. Nobody affects anybody else on the road. There are no lanes, junctions, cars or congestion.
3. **The effort is lopsided.** The economy's behaviour code is about 12,000 lines; traffic and routes together are about 1,400. At commit `63c66b2` (an earlier state with a simple day step) the whole engine was 7,709 lines and already had production lines, the business catalogue, needs defined in JSON, and the map.
4. **The player has three verbs:** open a business, build homes, trigger a price shock. The player can't lay roads, zone land or set a budget.
5. **Local prices can't move far.** Every tradable good can be imported or exported in any amount at the outside price ± 10%. Exporters' unlimited sales also end up setting wages.
6. **The balance target was wrong for a game.** Tests required every town to be alive and steady after 720 days with nobody playing, over many random seeds. A town that needs no player is not a game, and the checks used a lot of compute.

---

## 3. The target shape

Two engines on two clocks, joined by two small data flows.

```
            trip table  (who goes where, how often; what is shipped where)
  ECONOMY  ───────────────────────────────────────────────►  TRAFFIC
  counts rounds                                              street clock: one typical day, looping
  households, businesses,                                    lanes, junctions, vehicles,
  prices, wages, homes, town budget  ◄─────────────────────  walkers, trucks
            travel messages  (this trip took 14 minutes; this delivery didn't get through)
```

### 3.1 The street clock
- The streets show one typical day, on a loop. People commute, eat lunch and shop; trucks deliver.
- It is not a day of a calendar. It exists to be watched and to measure how well the town's roads work.
- **Pace at 1×:** one street minute per real second, so a street day takes 24 real minutes. Movement is about 6× real speed: a car at 30 km/h covers about 5 tiles a second, a walker about 0.6.
- This keeps the existing `time.timeAcceleration` of 10 (the clock runs 10× faster than the movement in it) and replaces `clock.standardMinutesPerSecond` (3 today) with a new setting, `time.streetMinutesPerSecond: 1`.
- **Speeds:** 1×, 2×, 3× and 5× (owner, 19 Dec 2026, built in stage 3h: "I'd ultimately like to remove Very fast and just use 1, 2, 3 (or 5) as speed settings"; ½× went too). Everything is simulated at every speed, traffic included, and the town comes out the same at any of them. If traffic can't keep up, the fix is to make 1× slower, not to drop traffic. The early game is tuned so that the first business opens, settlers arrive and a first want or shortage shows within 10 real minutes at 2× and 3× (measured by the bot, `tests/bot.js`). (Owner, 18 Dec; amended 19 Dec.)

### 3.2 The economy works in real days (stage 2b; this replaced "the economy counts rounds")

*Words (19 Dec 2026):* where this plan still says "round", read **check-in** (6 street hours, 4 a day; the code calls it a round), except where it describes stage 1's history. Amounts are per day. Stage 3h adds hourly **flows** between check-ins; decisions stay at check-ins. The page never says "check-in" or "round": it uses clock time.
- **Flows run between check-ins; decisions stay at check-ins** (stage 3h, built 20 Dec 2026). Prices, wages, hiring, buying inputs, opening and closing, and households' plans and shopping happen at each check-in (6 hours). Goods flow every street hour (`time.flowsPerCheckIn` 6): flows are entries in the review queue, like the building passes, so headless and on-street towns still match. In each flow every line making a storable good makes the next part of what it planned at its review (spread over its open hours), and its next review makes whatever is left first, so a check-in's output is exactly what it planned. Each line and each grid keeps an hourly record of the last day (made and sold; power and water delivered and gone short), which the cards' "last hour" and bars and the overlays' kW read. Meals and coffee still sell by opening hours per check-in, and power and water from a day's allowance, until stage 3i puts the grid on the flows.

- **One kind of day: the street clock's** (owner, 18 Dec 2026, after playing stage 2). Every economic amount and chance is per day: a wage, a rent, what a person eats, what a line makes.
- The economy **checks in** 4 times a day, every 6 street hours (a setting, `time.checkInMinutes` 360; the code calls a check-in a round): every household, business and home building is reviewed once, and does a quarter of the day. Decisions happen at every check-in (owner: every 6 hours).
- Money moves a quarter at a time; goods and services change hands only whole, by a due rule that turns a daily rate into whole units at particular check-ins (weighted by the time of day where a need says when: meals at breakfast, lunch and dinner, coffee after opening; stage 3g); power and water and a gateway's trucks are a day's allowance. *Amended 20 Dec 2026 (stage 3g):* meals and coffee are no longer a day's allowance: they follow opening hours by check-in (a check-in's share of the day's capacity, by the open hours in it; what isn't sold in it is lost).
- Buffers are measured in days of running costs, so a failing business closes within days while a healthy one rides out a bad patch.
- The street day shows the day's actual visits: a household that bought groceries once yesterday makes one grocery trip today.
- Stage 1's version (a round was numerically the old day, 12 rounds a street day) is in the history and in `docs/stages/stage-1-round-economy.md`.

### 3.3 Reviews, messages and the queue
- **Traffic writes messages; it never changes the economy.** Each finished or failed trip appends one message: who, where to, what for, how many minutes, whether it got through.
- **Each agent has a review.** A review is one function: read my messages since last time, fold them into a few smoothed numbers, then do my business for the round.
  - *A household's review:* collect each working member's wage from their employer; pay rent and bills; draw this round's wants; plan and buy; score needs and wellbeing; decide about jobs, home and leaving.
  - *A business's review:* close the books on the last round; set price and wage; hire or lay off; buy inputs; make this round's output; pay dividends; maybe close.
  - *A home building's review:* upkeep, condition, repair, rent.
  - *The town's review:* newcomers, new businesses, outside prices, and (from stage 3) the treasury.
- **Reviews run from a queue, spread evenly over the check-in's 360 street minutes** (120 in stage 1's version), however many agents there are. The round ends when its 120 minutes are up.
- **The queue has four parts, always in this order:** businesses, home buildings, households, the town. Businesses go in supply-chain order (one that makes what others use goes before them). Households go in a repeatable shuffle (by id and round number), so none is always first at the shops. A business's output is on sale from its review until its next one, and in this order every household shops exactly once in that time. One shuffle of everything would let a shop meet no customers in one round and two rounds' worth in the next.
- **The result never depends on the street clock.** Running a round's queue in one go (as tests do) gives exactly the same town as spreading it over the check-in's street minutes.
- **A person's trip never moves money; a truck's arrival does** (owner, 21 Dec 2026; stage 5). A person walking to the grocery illustrates the household's purchases; the purchase happens in the household's review. Goods ordered at a review ride trucks as loads, and they and their payment change hands when the truck arrives (stage 5, `economy/loads.js`). Traffic still only writes messages; the money moves in the economy's arrival handler.

How it scales, and its limits:
- Cost per real second grows in line with population and has no spikes.
- At very large sizes the check-in can be allowed to take longer than its street minutes, which caps the cost.
- The whole economy can later move to one Web Worker, because it only reads messages and writes the trip table.
- Reviews on several threads at once are not planned: a purchase changes both buyer and seller, which would break money conservation and repeatability.
- Urgent messages do not jump the queue in the first version.
- **Scale (owner, 18 Dec):** in practice a city will be around 5,000 people, but the design should be able to reach about 100,000, and one that struggles at 5,000 or won't scale much beyond it is a non-starter. So:
  - No review may cost more as the town grows: a review never scans every agent, and looks things up through indexes kept up to date.
  - Scale is measured early and at every stage that could break it, with a synthetic town well past the target (stages 1, 2, 4 and 5 each have a figure to meet and a larger one to report). If a figure is missed, the stage stops and the problem goes to the owner.
  - Worked numbers: 100,000 people is about 65,000 reviews a round, which at 3× is about 1,600 a second; at 0.3 ms a review that is half of one processor core, in a Web Worker.
  - The engines use no browser features, so they can run in a Worker and could one day be moved out of JavaScript if the browser proves too slow (the owner expects that may happen).

### 3.4 What the economy does with travel
Exactly four things:
1. **Choosing.** A job's, shop's or home's appeal falls with travel minutes (a job: its wage counts for less the worse the trip feels, stage 5). A place that can't be reached at all is not an option.
2. **Contentment.** Long trips lower a person's contentment a little, as they do today.
3. **Lateness, by hours missed** (owner, 20 Dec 2026; stage 5). A worker sets off to arrive by opening at the free-flow time; each hour of their shift before they actually arrive adds nothing to their line's hourly flow, and isn't made up. A worker who can't reach work adds nothing.
4. **Freight: goods arrive with the truck** (owner, 21 Dec 2026; stage 5). An order becomes loads on trucks; the goods, and their payment, change hands when the truck arrives. A jam delays goods and cash; it never shrinks a load. A load with no way there goes back unpaid.

- **Things count when they arrive** (stage 5): one arrival handler acts on a truck's loads and a worker's arrival at work; trip minutes are averaged only for opinions (choosing, contentment). Walk or drive is a household's drive preference (no car ownership: owner, 20 Dec 2026).

- Headless runs (tests, the bot) use free-flow route times and land loads at the next hourly flow; on the streets the minutes and arrivals are measured (stage 5). "Can't be reached" means there is no route at all.
- The owner confirmed this on 18 Dec. It replaces the rule of 17 Dec ("traffic only decides how and when; rushes never move prices or wages"): a jam now raises costs, and through them prices and wages.
- Freight is not priced by distance or time (section 6, local haulage).

### 3.5 The trip table
- Per person: home, workplace and opening hours, and their household's usual places with visits per round by purpose.
- Per pair of businesses, and per gateway (section 6): units shipped per round, turned into truck trips per street day by a truck's load.
- Each agent's review writes its own rows, so the table is always up to date and nothing rebuilds it whole.

### 3.6 The map can grow
The owner wants cities to be able to outgrow 128×128 tiles (1.28 km square), and chose chunks (18 Dec): land comes in 128×128 pieces, and a town gains more as it grows. How it gains one (bought from the town fund, or earned as a milestone) is decided at stage 11. The six rules below are the plan author's way of making sure nothing built earlier blocks it.

- **Where the code is today.** Map size is per town in `config/town.jsonc` (`"size": [128, 128]`) and the code reads `map.width` and `map.height`; the number 128 appears nowhere in `src/`. A bigger or non-square starting map is already only a config change.
- **A bigger map from the start** is the same thing as more chunks owned on day one, so one design covers both.
- **Rules for all new code, from stage 1 on,** so that neither route is closed off:
  1. Never write 128 and never assume the map is square. Read the size from the map.
  2. A tile is named by its `x` and `y`, which never change when land is added. Anything kept between rounds or saved stores `x` and `y`, never an array index (an index such as `y * map.width + x` changes when the width does).
  3. A gateway is where a road crosses the edge of the town's land, not the edge of an array. When land is added beyond it, the gateway moves out with the road.
  4. Nothing is sized as "one whole-map array per building". Today `src/engine/world/routes.js` keeps a distance field over the whole map for each destination: 16,384 numbers each at 128×128, 262,144 each at 512×512. That is fine for the small towns of stage 1 and far too big for 5,000 people or a larger map. So stage 2 replaces it with a road graph (`world/roadgraph.js`: junctions and the stretches of road between them), which gives routes, free-flow times and whether a place can be reached. Stage 4 builds the traffic network from that same road graph, so the tiles are read in one place. New code doesn't copy the old pattern.
  5. The traffic network builder can rebuild just the tiles that changed (build mode needs this too), and names lanes and junctions from tile `x` and `y`.
  6. Drawing covers only the tiles in view (already true in `src/ui/map.js`).
- **Not before stage 11:** adding chunks, terrain for new land, and the performance work for a large map. Stage 3 includes one test on a larger non-square map (256×128) to keep rule 1 honest.

---

## 4. Where the line is drawn in the economy

The rule:

> **Keep a piece of state only if the player can see it on the map or in one row of a card, and has a lever that moves it. Everything else is a rate, worked out fresh in each review.**
> **Each agent makes one decision per topic per round, and each decision can be said in one sentence.**

| Area | Keep | Simplify to | Remove |
|---|---|---|---|
| **People** | Named people with traits, a job, wellbeing, and a visible day on the map; long trips lowering contentment | Needs per person from `config/needs.jsonc`, added up into the household's basket for the round. One smoothed travel time per household per place. | Per-person stockpiling preference, "next time to think", waits |
| **Households** | One purse; the planner's order (cover must-meet needs the cheapest way, then upgrade); whole units, with a fractional want as a chance each round; leaving town rare while savings last and steep as they run out | The planner runs once per round | Pantries, re-plans, "no time" errands, the shopper rule |
| **Businesses** | Catalogue, production lines, recipes, quality levels, one till, closing through debt; a new job's first offer and the floor on pay cuts anchored to the town's median wage | One wage rule (raise while a job stays open, cut while losing money). One price rule (cost-plus, up when sold out, down when under-used). | Reservation-wage curves, pay-rise, poaching and counter-offer rules, switched-off prototypes |
| **Stock** | One stock figure per good and quality per business, shown on the card | A fixed target in rounds, written in the building's file. Inputs bought and not yet used count as stock, not cost, in a round's profit. | The days-of-cover rule and its drawn, drifting preferences |
| **Deliveries** | Trucks on the map | Loads ordered at reviews ride trucks; the goods and their payment change hands when the truck arrives (stage 5; owner, 21 Dec 2026); local haulage at a flat price per truckload, paid on arrival | Per-order vans with lead times and refunds, the delivery score, delivery shares |
| **Opening hours, space, service rate** | As data in the building files | Hours set when people travel and (stage 3g) when meals and coffee are on sale: a check-in's capacity is the day's × its open hours in that check-in, lost if not sold in it; and (stage 3h) when a storable good's planned units are made, by the hour in the flows. | "Check before leaving", queues and waits at shops |
| **Homes** | Bedrooms; choosing on rent + bills; quality | One condition per building; an owner with the cash repairs below a threshold; an outside owner spends on a building only what that building has earned | Condition per flat, outside landlords' neglect draws, the payback rule, households sleeping rough |
| **Scheduler** | Repeatability, money conservation | Street clock + the review queue | The four clocks, the 03:00 rollover, event-triggered reviews |
| **`config/behaviour.jsonc`** | Activities (purpose, time window, minutes there) | Read by traffic's trip generation only | Stockpiling, waits, "fits", breaks, named choices |

The economy should fall from about 12,000 lines to 4,000–5,000.

---

## 5. Traffic: its own engine, one graph per mode

The owner has a separate Python project, an agent-based traffic simulation. Its ideas are carried over, not its code; they are restated here.

- **Its own units and its own network.** Metres and seconds. The traffic engine never reads the economy, and reads the tile map only through a builder.
- **A network builder turns the tile map into the traffic network.** When free-form roads come, only the builder changes.
- **One graph per mode,** each built from the same roads:
  - *Drive.* The nodes are lanes. The edges are the permitted movements through junctions. A junction's inside is itself made of short curved lanes, so crossing a junction is just driving.
  - *Walk.* Pavements on each side of a road, plus crossings at junctions.
  - *Later.* Transit, cycling.
- **A trip is a chain of legs,** each on one graph.
- **Conflicts come from geometry, once, when the network is built.** Two movements through a junction conflict if they merge into the same lane or their paths cross.
- **Two gates to enter a junction:** the junction's control (priority, all-way stop, signal) grants the turn, and no conflicting movement is occupied.
- **Vehicles follow the car ahead** with the Intelligent Driver Model.
- **Every stopped vehicle stores its reason** ("waiting at the stop sign, 2nd in the queue"). Clicking a car shows it.
- **Walkers are simple:** a steady speed along the walk graph, waiting at crossings. They don't interact with each other.
- **Road types on tiles** (a 10 m tile fits two 3 m lanes and two 2 m pavements): street, one-way street, avenue (two tiles wide), highway.
- **The player's levers:** road type, and each junction's control.
- **Built stand-alone first,** as a "Traffic lab" tab on the same page (like the Economy graph tab; mainly for debugging), then joined to the town. The tab stays afterwards as a viewer of the town's own traffic only, with none of the lab's test networks or made-up demand (owner, 20 Dec 2026; stage 5).
- **Scale.** Car-following for a few thousand vehicles is fine in JS. Past that, roads off screen can fall back to a queue per road segment.

---

## 6. The outside world: gateways

- **Each road that crosses the edge of the town's land is a gateway** (one per road, however wide) with its own price table and haulage per good.
- **Households can't buy at a gateway** (owner, 18 Dec; before, they could walk to the road out). They buy only from shops in town, so a town with no grocery goes hungry until one opens. A grocery can import its stock.
- **Local haulage is a service, bought per truckload at one flat price** wherever the goods come from (owner, 18 Dec: like power and water, not priced by distance). For now the buyer buys it from the outside world. A local haulage business that sells it can come later. This replaces the earlier decision that businesses own their vans.
- **Haulage makes the band wide.** Example: Standard produce at $3.50 outside with $1.20 haulage is imported at $4.70 and exported at $2.30, and local prices float between on local supply and demand. Before, the band was $3.15–$3.85.
- **The road is the limit** (owner, 24 Dec 2026, stage 5b: "whatever the road can support"; before, a gateway moved 8 trucks a day). Goods ride trucks on the town's roads, and an exporter with a day's worth stuck on the way sends no more. A better road out becomes an economic decision once a town fills it.
- **Drifting outside prices stay.** The shock buttons become world events that happen by themselves and appear in the news (with a debug trigger).
- **The town's own pull on outside prices is removed** (the `depth` table in `config/economy.jsonc`; owner, 18 Dec). Truck limits and haulage do that job.
- **Neighbouring towns later** cost no simulation: each is only a different price table on a gateway.

---

## 7. What makes it a game

### 7.1 The loop
- Lay roads → paint zones → the simulation builds → problems show on the map → answer with roads, zones, junctions, tax and services → growth brings the next problem.
- **Towns don't balance themselves.** A town left alone should stall or decline for a reason the player can read. The real game starts from an empty map with one road out. Riverside and Millbrook stay as test towns.
- **Every problem has a place on the map and a lever.** Map overlays: traffic, household level, wellbeing, out of work, rent, shop prices; land value later.
- **Cards say why, with numbers:** "Closed: lost $40 a day for 9 days; timber deliveries got through 60% of the time."
- **A news strip and alerts** point at causes: "Exports are waiting: the road out is full."
- **A town can be saved and loaded** (from stage 3, when the player first builds something worth keeping): the whole town as one JSON file, kept in the browser and downloadable.
- **Legacy screens** (owner, 18 Dec). *Go:* the shocks tool, "How it works", the price board, and Tiny from the town picker. *Stay:* the Economy graph tab and the recipe book. *Moves:* "All the numbers" goes into a debug panel.

### 7.2 Build mode: draft, then build
The player builds the way they do in a theme-park or house-building game: try things freely, see what they would cost, then commit. There is no "click, pay a fixed price, it appears".

- **Draft.** Entering build mode pauses the town. The player lays out roads, zones, demolitions, and later junction controls and civic buildings, as ghosts on the map. They can move and delete them, undo and redo, or discard the lot.
- **The bill.** While drafting, a panel lists every item with its estimated cost, the change in upkeep per day, what it would cut off or demolish, and the fund afterwards.
- **Commit.** Pressing Build turns the draft into work to be done. Nothing is paid before that.
- **Building takes time and materials** (stage 6). A committed item is a construction job. It needs labour and goods (timber, stone), bought at the town's prices as the work is done, so the cost of a road moves with the economy. A local builder does the work if there is one with time; otherwise an outside contractor does, at a premium. Sites are visible while they are built, and a job stops if the fund runs out.
- Until stage 6, a committed draft is built at once at fixed prices. That is temporary.
- *Not planned yet:* things assembled from chosen parts (a road's lanes, trees and lights), and a free-money sandbox mode. Both fit on top of this later.

### 7.3 Household levels
A way to follow citizens' progress, like the wealth or building levels of other city-builders, but earned through the economy.

- **Each household has a level,** shown as a badge on its home. People stay individuals: each has their own tastes, wants and day, and can be followed.
- **The level sets how many extra wants each member has and how elaborate they are:** plain food at level 1, then meals out, coffee, particular cuisines and so on. Which wants a person takes up at a level comes from their own tastes.
- **It rises** after nearly everything the household wants at its current level (start at 90%) has been met for 3 days running (stage 7, owner's choice of 19 Dec 2026; it was 10 rounds when a round was a day).
- **It falls** when must-meet needs have gone unmet on about 2 recent days. The count goes up on a short day and down on a good one, so one good day doesn't wipe it out and one bad day doesn't cause a fall. Levels go down as well as up.
- **A newly gained want starts weak and grows with use** (the existing rule that trying a want strengthens it: 40% at first), so a level-up raises demand gradually.
- **The town's services cap it** (from stage 8): for example level 3 needs a school, level 4 a clinic and a park.
- Income, prices and travel matter only through whether wants get met. It is not a wealth or education score.
- **Why it makes a game:** a household that levels up wants things the town may not sell, so it spends more and is less content until the town provides. Development creates the next demand.
- This replaces each want's `unlock` (days in town and income) in `config/needs.jsonc`.
- **Businesses upgrading is the other half.** On 17 Dec 2026 the owner noted that a business changing its quality by its own choice and people gaining wants should become one mechanism. Levels are the people's half. A business choosing its own quality is under Later, to be designed against levels.

### 7.4 The town hall, departments and levers
The player gains finer control as the town grows, through buildings.

- **The town hall** is a building the player places. **Departments** are wings added to it (for example finance, planning, public works). Each has city jobs, paid from the fund at wages the player sets.
- **A lever works only while its department is built and its jobs are filled.** If the posts empty (the wage is too low), the lever locks at its last setting.
- An example ladder, to be settled when stage 8 starts:

| Building | Unlocks |
|---|---|
| No town hall (the county runs things) | Roads and streets, zones, one property tax rate |
| Town hall | The budget panel; wages for city jobs |
| Finance department | A tax rate per zone; then bonds and the capital fund |
| Planning department | Limits per zone (home types, building size); then rules such as rent or quality standards |
| Public works department | Avenues and signals; then highways and signal timing |
| School, police, fire, health (each with levels) | Capacity (service is town-wide, as decided earlier), and the cap on household levels |

- **Before the town hall exists,** the player has the Budget page (stage 5c, in place of stage 3's treasury panel) and stage 5 gives every road type and junction control. When stage 8 is designed, the ladder decides which of those move behind a department. Nothing is taken away before then.
- **Other buildings sit behind milestones** (stage 10), in the manner of SimCity 4's reward buildings: population, education (once there is a school), what the town specialises in, and features of the town; household levels can count too. Quest-like goals can come later.

### 7.5 The player's role after each stage

| After stage | What the player can do |
|---|---|
| 1 | Nothing new. The page loads and cards can be read; the old "open a business" and "build homes" tools remain as debug tools. |
| 2 | Watch a typical day; follow a person (who has a card of their own) or a truck; see the economy change round by round. |
| 3 | Be the mayor: start from an empty map, draft and build roads and zones, demolish, set the property tax, read overlays and the "what the town wants" panel. Can go broke. Can save a town and come back to it. |
| 3e–3i | Read why a building struggles from its icon; zone land that fits (fields of any shape, forests for logging); set a cap on private utility prices; watch cafés fill at mealtimes; see each grid's power in kW, who supplies it and at what price, hour by hour. |
| 4 | Experiment with junctions in the Traffic lab tab (not yet in the town). |
| 5 | Choose road types and junction controls in build mode; find and fix jams; watch households take up cars. |
| 6 | Plan projects against real costs and time: a big build raises local prices and takes days to finish; choose when to build and how much at once. |
| 7 | Read citizens' progress by household level, and raise it by making sure what they want can be bought nearby. |
| 8 | Place a town hall, add departments, staff them, and gain finer levers; place and upgrade services; borrow. |
| 9 | Shape land value with roads and zoning; tax it. |
| 10 | Earn milestone buildings; steer what the town specialises in. |
| 11 | Grow the city onto more land, to thousands of people. |
| 12 | Decide where parking goes; see fuel prices change how people travel. |

---

## 8. Stages

- **Order (owner, 19 Dec 2026):** stages 3e → 3f → 3g → 3h → 3i, in order (each builds on the one before; 3e and 3f fix what the owner's play-test of 3d found), with stage 4 running alongside them in its own worktree from now (its 3× speed gate may change the street pace 3e–3i tune against). Then **7 → 5 → 6 → 8 → 9 → 10 → 11 → 12** (stage 5 was built first; since 24 Dec 2026: **5b → 5c → 7 → 6 → 8** and on): household levels first (visible value, low risk, continues 3g's mealtimes; stage 8 needs it), then traffic in town (needs 3h's flows for lateness), then construction (better with real trucks and jams). Stage 11's profiling moves up if 3h's or 3i's speed gates are missed. The rkui restyle comes after 3i, as one pass.
- Stage 4 touches only new files, apart from adding one tab to the page, and can be done any time after stage 2 (its tile builder reads the road graph that stage 2 adds).
- Stage 12 needs only stage 5.
- Stage 6 needs stage 3. Stage 7 needs stages 1 and 3. Neither needs the traffic stages, so both can be done before stages 4 and 5 if the owner prefers.
- There is one optional side task outside the stages: restyling the page with the owner's component library, rkui (`docs/stages/side-task-rkui.md`). Nothing depends on it. It is a side experiment to try in parallel, in its own git worktree, any time after stage 1.

| Stage | What | Done when |
|---|---|---|
| **1. The round economy** | Reviews and the queue, run headless. The economy cut down as in section 4. Gateways with wide bands and truck limits as plain numbers. The page still loads, without moving people. | Riverside runs 500 rounds headless in a few seconds; money is conserved; local prices sit inside the band; `src/engine/economy/` is under about 5,000 lines. |
| **2. The street day** | The street clock, the queue spread over it, the trip table, people's typical day with today's simple walkers, trucks for per-round flows, travel messages. A road graph in place of the whole-map route fields. A card for a person; an evening and night tint. | A day can be watched; a shop opening or a price change shows up within a few minutes of play at 1×. |
| **3. Build mode and zoning** | Build mode with draft and commit (section 7.2). Roads, bulldozer, zones, the empty-map start, a simple treasury, overlays, a "what the town wants" panel. Save and load. Legacy screens removed. | From an empty map the player can grow a village of about 100 people, and can go broke by overbuilding roads. |
| **3e. The economy holds** | Proposals 1 and 2: a line plans for everyone who asked; worker speed 50–125%; wages cut only while someone is out of work, never below the outside wage (owner, in place of a floor); private utility prices uncapped, with a warning; one fit check for lots (which also waits for power); logging camps in forest; reasons that say what to do; the zone tool's ghost; counts that say what they count. | The day-56 save sells water and wages stop falling; zoning over forest gives a logging camp; land too small says so while painting. |
| **3f. Seeing the town** | Proposal 5, pieces 1–5: one cause function and an icon per building; the top bar (economy first); the Power overlay's dials in kW; the Overview tab "now first"; activity bars; "Show me". | From the map alone the owner can say what's working and why not; no "check-in" or utility percentages on the page. |
| **3g. Fields, forests and mealtimes** | Farms and logging camps as a yard plus claimed land of any shape; services by opening hours, lost if unsold; breakfast, lunch and dinner. | An odd-shaped zone fills with fields; a café is busy at breakfast and lunch and a noodle bar at lunch and dinner. |
| **3h. The hourly clock** | Flows (making goods, the hourly record) 6 times a check-in, as queue entries; decisions stay at check-ins; the card's hourly bars and "last hour". | A card's "last hour" changes every street hour; a check-in's output is exactly what it was. |
| **3i. Power and water, one grid each** | Proposal 4, built hourly: load profiles; one satisfaction per grid; cheapest first at each plant's own price, everyone pays the average; private prices uncapped with a warning; power before water; a till; plants' entry and exit; numbers reset; the 24-hour chart, offer stack, wires and pulses. | Every building on a grid shows the same satisfaction and price, hour by hour; an evening peak can be short for a visible reason; the old rationing code is gone. |
| **4. Traffic lab** | The lane engine of section 5 in a Traffic lab tab, with test networks, the drive and walk graphs, and the builder from tiles. | A grid with stop signs and signals runs an hour of movement time without a deadlock; clicking a car gives its reason; the speed figures are met. |
| **5. Traffic in town** | The lab's engine replaces the simple walkers. Trucks, then cars (which vanish at their destination and need no fuel for now). Measured travel messages. Road types and junction controls in build mode. A traffic overlay. | A jam at the road out holds up exports (they arrive late, and the card says where), and the player can fix it with a road change. A 5,000-person town holds 3×. |
| **5b. Growth** | The road is the limit; steadier opening and closing; newcomers only for jobs nobody in town wants; houses in three sizes and a low-density zone; wind and oil plants, private or public; power shown as it is now. | A town with land and money grows past 200 people; connecting a building shows at once. |
| **5c. The page** | One bottom bar; projects; a full-screen Budget page; Work and Business views; the goods map. | The map takes the page but for the bar; the Budget page says why the fund moves. |
| **6. Construction** | Committed drafts and private buildings become construction jobs that take labour, materials and time (section 7.2): a house in hours, a block in about a day. A builder business; an outside contractor. | A large road project visibly takes rounds, raises the local price of its materials, and stops when the fund is empty. |
| **7. Household levels** | Levels as in section 7.3, replacing wants' unlock rules. Badges, an overlay, a chart. | Households in a well-supplied town climb; cutting off their shops makes them fall; the card says what a household is missing. |
| **8. Town hall and services** | Section 7.4: the town hall, departments and city jobs gating levers; a capital fund and bonds with a credit rating; school, police, fire and health with levels, capping household levels (appendix). To settle when its document is written: what going bankrupt does (appendix, "Ideas from `DESIGN.md` Part 1"), and a ledger of what each street costs and pays. *Added 19 Dec 2026:* place the utility levers that already exist without a town hall: the town water works' price (3d) and transformer operators' wage (3c) stay available always; a **utility price cap** (the owner chose none for now, 3e/3i, only a warning above 2× cost) and a **minimum wage** (proposal 1, option C) come as department levers; (a town power plant came early, in 5b). Town staff are ordinary production lines, as the 3d water works already is. | A budget that balances or doesn't, for visible reasons; a lever locks when its department is unstaffed. |
| **9. Land value and rents** | Land value from access (travel minutes to jobs and shops), corrected by what builders pay when the town sells them lots (appendix); an overlay; feeds property tax and rents. *Added 19 Dec 2026:* land claimed by farms, camps and quarries (3g) pays land tax on its land value; it isn't auctioned. | Building a road changes land value nearby, and the card shows why. |
| **10. Milestones** | Buildings unlocked by population, household levels and what the town exports. | At least three milestone buildings can be earned in a bot-played town. |
| **11. Thousands and a bigger map** | Profile a 5,000-person town and a 20,000-person one; move the economy to a Web Worker; a queue-per-segment fallback for off-screen traffic if needed. Land beyond the first 128×128 tiles, as chunks (section 3.6): how a town gains one, terrain for new land, gateways moving out, and new roads out (owner, 24 Dec 2026: not before). *Added 19 Dec 2026:* profile 3h's hourly flows and 3i's grid; `map.pylons` is indexed `y × width + x` and must move to x and y (map rule 2); 3g's claimed land is a first form of a business growing. | 5,000 people at 3× without dropped frames, with a measured path to much more; a town can grow onto a second chunk without anything already built changing. |
| **12. Fuel and parking** | Gasoline as a good (stored, in whole units; not a service) sold by a gas station, an ordinary business that makes it from oil, so an oil price event reaches drivers. Parking that takes land: a car trip ends at a space, and somewhere with none loses its drivers. *Added 19 Dec 2026:* an oil shock already reaches power prices through 3i's grid, so fuel is a second hit; parking can reuse 3g's claimed land. | An oil shock raises the cost of driving and moves some trips to walking; a shop with no parking nearby loses car customers, and the card says so. |
| **Later** | *Roads and travel:* free-form roads; lane changing; transit; neighbouring towns. *Businesses:* choosing their own quality, designed against household levels (owner, 18 Dec: later); growing into a bigger building; owner-run businesses (the owner as first employee; a reserve and a growth fund before dividends); a local haulage business; separate markets per product property. *People:* children and seniors (owner, 18 Dec: after the game works); ageing, births and deaths; education and job roles; real fires, crime and illness; luxury and durable wants. *Game:* roads and buildings assembled from parts; a free sandbox mode; politics; quests. *Scale:* towards 100,000 people; a core outside JavaScript. | |

---

## 9. How to run a stage

**One session per stage, with a play-test between stages.**

1. **Start a fresh session** in the repository and give it this prompt:
   > Read `docs/plan-game-first.md` and `docs/stages/stage-N-….md`. Ask me the questions listed at the top of the stage document, then carry out its tasks in order. Stop at "Done when" and tell me how to play-test it.
2. **Branch.** Stage 1 starts branch `game-first` from the tip of `phase2-people`, which is the tagged code plus this plan and nothing else. (Don't branch from the tag itself: the plan was committed after it.) Each later stage works on a branch `stage-N` from `game-first` and is merged back when the owner accepts it. Commit locally after each task; never push.
3. **The session leads; subagents implement.** The lead session does the tasks marked *lead* itself and may hand tasks marked *parallel* to subagents, each in its own git worktree, with a brief that names the files it may touch. Tasks not marked parallel are done one at a time, in order. Subagents never merge: the lead reviews each one's work (for page changes, its screenshots in light and dark), merges it, and re-runs the checks. `main` is not moved until the owner asks.
4. **Checks.** Section 10 says what tests are for and which kinds to write. In short:
   - After every task: `npm test` (rule tests, lever tests and the invariants).
   - At the end of a stage: `npm run smoke`, the stage's play-through checks and "Done when", and one run of at most 4 seeds to catch a crash or a money error.
   - No many-seed balance sweeps, and no tuning for a town that stays steady with nobody playing.
5. **Scope.** A stage builds what its document lists. An idea outside it goes into the stage's "Found along the way" list for the owner; it is not built.
6. **Questions.** If a mechanic isn't settled by this plan or the stage document, ask the owner, with 2–4 options, the recommendation first, and worked numbers.
7. **Finish.** Update the stage's state in the table at the top of this plan, update `DESIGN.md` Part 2 for what changed, and write a short "How to play-test" note at the end of the stage document. From stage 3 on, if the stage added to or changed what a town's state holds, raise the save format number. The owner plays the build before the next stage starts, and from stage 3 on answers the three play-test questions in section 10.

**House rules for the code** (the owner's standing preferences):
- Plain JS. `function` declarations, full names (single letters only for loop counters, comparators and x/y/w/h), one statement per line, JSDoc on every function, no clever idioms.
- Config is JSONC with `//` comments, plain numbers, no formulas. Agents' behaviour is generic code driven by config, with the simplest mechanism and little per-agent state.
- Recipes are whole-number batches (3 logs → 1 chair, never 0.2 → 1), and a better good takes more of the lesser ones.
- Three engines with narrow interfaces. The economy never reads the map or the traffic engine. The world (tiles, lots, zones, building sites) reads neither. Traffic reads the world through its network builder. Files above them (`town.js`, `street.js`, `build.js`) carry data between them.
- A town's state is plain data (numbers, strings, arrays, plain objects), so it can be saved as JSON. Caches that can be rebuilt are kept apart from it.
- The engines use no browser features (no DOM, no canvas, no timers). The page reads them through a narrow read-only interface. This is what lets them run in tests, in a Web Worker, and one day outside JavaScript.
- No review scans every agent in town; keep indexes (who works where, who lives where, who sells what) up to date instead.
- The map can grow: follow the six rules in section 3.6 (no fixed 128, tiles named by `x` and `y`, nothing sized per building × whole map).
- The UI shows numbers first, in plain words, with no gendered pronouns for simulated people.

---

## 10. Testing: does each rule do what it says

**What changed.** Up to the tag, the main check was a balance report (`tests/balance.js`): every starting town had to be alive and steady after 720 days with nobody playing, averaged over 8 to 24 random seeds and compared with a saved table, and rules were tuned until it held. That is gone. A test now asks one of two questions: *does this rule do what its sentence says?* and *can the player cause this and fix it?*

**The kinds of test to write.**

| Kind | What it checks | Example |
|---|---|---|
| **Rule test** | One rule, in the smallest town that triggers it (often two households and one shop, built by hand in the test). Run one or a few rounds; check the outcome and the reason recorded for the card. | A household whose food need goes unmet for 5 rounds drops a level, and its card says so. |
| **Lever test** | A player's lever moves what it claims to, in the right direction, and putting it back undoes it. | Raising the property tax raises the fund's income next round by exactly what owners paid. Narrowing the road out lowers exports; widening it restores them. |
| **Explanation test** | A reason shown to the player is true. | When a card says "Closed: lost $40 a day for 9 days", the ledger shows those losses. |
| **Invariant** | Things that must hold in every round of every test run. | Money is conserved. Goods are whole units. No `NaN`, no `undefined`, no negative stock. The same seed and the same player actions give the same town. Running reviews in chunks equals running whole rounds. In traffic: no two vehicles overlap; every trip finishes or is reported failed. |
| **Play-through check** | A scripted player (`tests/bot.js`, from stage 3) does what a real one would, and the check is about the player's story. Always written as a pair: doing it makes the thing happen, and not doing it doesn't. One seed. Run at the end of a stage, not in `npm test`. | This build order grows a village; the same map with no player stays empty; building far more road than the tax pays for goes broke. |
| **Page smoke test** | The page loads, each flow can be clicked through, nothing shows `undefined` or `NaN`. | Enter build mode, draft a road, read the bill, commit, see it built. |

- **Every rule in a stage's Design section gets at least one rule test,** and every lever at least one lever test. A stage's task list names the important ones; the list isn't the limit.
- **A test names the rule it checks** in plain words, so a failure reads as "this rule is broken", not "a number moved".

**What is not tested, and not tuned for.**
- That a town survives, or stays steady, with nobody playing. A town left alone is expected to stall or decline, for a reason the player can read.
- That population, wages, prices or closures land inside a band, on one seed or as an average over many.
- Agreement with a saved table of balance numbers. `tests/balance.js` and its saved tables are deleted in stage 1.

**Tools that are not tests.**
- **The fingerprint** (`npm run fingerprint`) hashes a town's whole state. Its only use is to show that a refactor changed no behaviour. After a rule change it is expected to differ; reset the baseline in the same commit and say why. A matching fingerprint is never evidence that a rule is right.
- **The report** (`tests/report.js`, from stage 1) prints a town's figures for a person to read. It never passes or fails.
- **The speed measure** (`tests/big-town.js`, with its town builder in `tests/synthetic-town.js`) builds a large synthetic town to time the code. Its town isn't meant to be healthy.

**Test code stays in `tests/`** (owner, 26 Dec 2026). Nothing in `src/` or `config/` exists only for a test or a measurement: no made-up towns, no functions only a test calls, no hooks for the page test, no button to load them.

**Changing numbers.**
- Starting numbers in the stage documents are first guesses.
- Change one when a rule test, a lever test or a play-through shows the rule can't do its job with that number, or when the owner asks after playing. Write the change and the reason in the stage's hand-off.
- A play-through check that fails is reported to the owner with what stopped it. Rules aren't adjusted quietly until it passes.

**The owner's play-test is the test of whether it's a game.** From stage 3 on, after playing a stage's build, the owner answers three questions, and the answers go in the stage's hand-off:
1. Was there a decision worth making every few minutes?
2. When something went wrong, could the cause be found from the map and the cards?
3. Did what the player did change how the town turned out?

---

## 11. Carrying on from the existing code

**The approach.** This is not a rewrite. Work continues on the code at the tag, about 26,500 lines under `src/`. Each stage changes that code in place and leaves a working build. Most of the foundation is kept as it is; the economy's scheduling and its minute-level machinery are what get replaced.

- **Stage 1 is the only large cut.** It builds the four review files beside the old code out of existing functions (the stage document names each function to reuse and each to drop), switches the town over to them in one task, and deletes the old files in the same stage. Nothing old is left running beside the new.
- **Later stages add to a working game.** Stage 2 cuts down two traffic files that stage 5 then replaces, and swaps the whole-map route fields for a road graph; the rest is new files plus additions to the page.
- **An older commit is a reference, not a base.** Commit `63c66b2` (the end of the earlier Phase 1) has a simple day step, with `shopping.js` at 853 lines and `households.js` at 328. Read it for the simple shape of a function (`git show 63c66b2:src/engine/economy/shopping.js`); don't check it out or copy files from it, because the catalogue, needs and building files have moved on since.

**What each existing file becomes.** Line counts are at the tag.

| File | Lines | What happens | Stage |
|---|---|---|---|
| `src/engine/core/config.js` | 862 | Kept. Loses the settings that are deleted; gains the new ones. | 1 |
| `src/engine/core/entities.js` | 271 | Kept. A household loses its pantry, a home its per-flat condition; the town becomes an entity with cash for the treasury. | 1, 3 |
| `src/engine/core/ledger.js` | 320 | Kept. `pay()` stays the only place money moves. The 30-day averages become averages over 8 rounds. | 1 |
| `src/engine/core/queries.js` | 577 | Kept. Helpers that rescan every node are replaced by indexes kept up to date (the scale rule in section 9). | 1 |
| `src/engine/core/util.js` | 179 | Kept. | |
| `src/engine/town.js` | 718 | Kept: `createTown`, `newPerson`, `updateCulture`. Sets up rounds in place of the clock, and hands the economy its free-flow travel estimate. | 1 |
| `src/engine/clock.js`, `day.js` | 810 | Deleted. Replaced by `round.js` (stage 1) and `street.js` (stage 2). | 1 |
| `src/engine/index.js` | 48 | Kept. It re-exports everything, so update it whenever a file is added or deleted. | every |
| `economy/business.js` | 1,119 | Hiring, layoffs, closing, opening and pausing are reused in `business-review.js`; raises, poaching and counter-offers go. | 1 |
| `economy/households.js` | 1,255 | Job search, moving, leaving and arrivals are reused in `household-review.js` and `town-review.js`; pantry and errand code goes. | 1 |
| `economy/shopping.js` | 1,155 | The planner is reused, running once per round. | 1 |
| `economy/production.js` | 1,056 | Recipes, inputs and utilities are reused; making now happens once per round. | 1 |
| `economy/needs.js` | 1,034 | Kept. Stage 7 changes how a person's wants are chosen. | 1, 7 |
| `economy/pricing.js` | 406 | Kept and reused. | 1 |
| `economy/choice.js`, `inventory.js` | 524 | Kept. | |
| `economy/homes.js` | 577 | Rewritten around one condition per building (about 200 lines). | 1 |
| `economy/market.js` | 159 | Rewritten for gateways. | 1 |
| `economy/history.js` | 206 | Kept: the money check and the charts' history. The price board's history goes with the price board. | 1, 3 |
| `economy/actions.js` | 290 | Kept. The shocks become world events with a debug trigger; "open a business" and "build homes" become debug actions. The scenario tests use these actions. | 1, 3 |
| `economy/people.js` | 1,226 | Deleted: it is each person's decisions through the day. If the trip table needs `shiftOf` (a person's shift from their line's hours), move that one function. | 1 |
| `economy/errands.js`, `events.js`, `making.js`, `deliveries.js`, `cover.js` | 2,420 | Deleted. | 1 |
| `traffic/trips.js`, `movement.js` | 1,074 | Left unused in stage 1, cut down to simple movers in stage 2, replaced by the lane engine in stage 5. | 1, 2, 5 |
| `world/space.js` | 471 | Kept. Gains zones, road building and demolition. | 3 |
| `world/routes.js` | 351 | Used as it is in stage 1, for the economy's free-flow travel estimate. In stage 2 a road graph (`world/roadgraph.js`) takes over routes and travel times and the whole-map distance fields are deleted; finding a building's entrance moves into the new file. | 1, 2 |
| `src/config-files.js`, `engine-node.js`, `node-config.js` | 104 | Kept. New config files (`traffic.jsonc`, `construction.jsonc`) are added to the loader. Tests import the engine through `engine-node.js`. | 4, 6 |
| `src/ui/main.js` | 289 | Kept. The frame loop drives reviews (stage 1), then `advanceStreet` (stage 2). | 1, 2 |
| `src/ui/map.js` | 1,615 | Kept. Movers come out in stage 1 and back in stage 2; ghosts and overlays in stage 3; lanes and vehicles in stage 5; building sites in stage 6; level badges in stage 7. | 1 to 7 |
| `src/ui/inspector.js` | 3,126 | Kept, much shorter after stage 1 removes the rows for deleted state. Each later stage adds its rows. | 1 to 7 |
| `src/ui/panels.js` | 1,172 | Kept in part: the charts, the news and the recipe book stay; the price board goes; "All the numbers" moves to the debug panel. | 3 |
| `src/ui/controls.js` | 607 | Kept. Speed buttons change in stage 2; the tool palette becomes build mode in stage 3. | 2, 3 |
| `src/ui/graph.js`, `relations.js` | 786 | Kept (the owner is keeping the Economy graph tab). Fed from each round's flows instead of van shipments. | 1 |
| `src/ui/tabs.js`, `src/shell.html` | 727 | Kept. Tabs change in stage 3; the Traffic lab tab is added in stage 4. | 3, 4 |
| `src/ui/card.js`, `format.js`, `canvas-kit.js`, `state.js`, `selection.js` | 1,027 | Kept. | |
| `tests/` | 4,510 | See stage 1, task 8: which suites are deleted, adapted and added. The town builder inside `tests/big-town.js` moves to `src/engine/synthetic-town.js`. | 1 |
| `config/` | | See "Config changes" in stage 1; later stages add to it. | 1 on |

**How a new session gets to know the code.**
1. Run `npm test` and `npm run smoke` before changing anything, so the starting point is known to be green.
2. Read `src/engine/index.js` (everything the engine exports) and the top comment of each file the stage's tasks name; every file starts with a one-paragraph description.
3. For how a mechanism works today, read its section of `DESIGN.md` Part 2. It describes the code at the tag, including the parts this plan removes.

**Rules for changing existing code.**
- Move a working function in preference to rewriting it. When a function is rewritten, say why in the commit.
- Before deleting a file, search for what imports it (`src/engine/index.js` re-exports everything, and the page reads many engine functions directly).
- Delete old code in the stage that replaces it. Don't leave a switched-off copy.
- When behaviour is meant to stay the same, prove it with the fingerprint (section 10). When it is meant to change, say so and reset the baseline.

---

## Appendix: earlier decisions that still stand

These were decided before this plan and are not changed by it.

**Technology and look**
- Plain JavaScript, no TypeScript. Canvas 2D, no library. One built file: the whole game, the Traffic lab tab included, is a single HTML page that opens from disk (owner, 18 Dec). The owner expects the simulation may one day leave JavaScript if the browser gets too slow.
- A map of 10 m tiles: land, road, water, forest, lots. (Was fixed at 128×128; now see section 3.6.) Clean flat tiles; buildings as rounded blocks with an icon.
- A floating card next to the clicked building; a top bar; a tool palette at the side.

**Economy**
- A catalogue of businesses, each a list of production lines (role, recipe, crew cap, output cap, wage, price), with one quality and one till per business. One data file per building type in `config/buildings/`.
- All needs and wants are data in `config/needs.jsonc`. Needs belong to people; the household is the purse.
- Goods carry tags; a production line can add properties to what it makes (a bistro's cuisine).
- Goods come in whole units. Services (power, water, meals, coffee) are never stored. Recipes are whole-number batches.
- A want a person has just gained starts at 40% of its strength and grows as they use it.
- A business is meant to change quality by its own choice one day, as its way to upgrade, and loses its stock when it does. Today only a debug action does it (Later).
- A business closes only through debt.
- Homes have bedrooms; three home types (house, small flats, block of flats), each buildable at any quality. A household chooses a home on rent + bills within half its income.
- Power and water are private businesses. A lot touching a road is connected; there are no pipes or wires.

**Building and zoning** (stage 3)
- The player paints zones and the simulation builds. Zones: residential, commercial, industrial, agricultural (farms and logging). Density, mixed use and anything more complicated are **conditions painted on a zone**, not zones of their own (owner, 24 Dec 2026; stage 5c, task 1).
- The starting map is empty with one road to the outside.
- Footprints are per building type. Farms and logging camps were 12×12; from stage 3g they are a 3×3 yard plus claimed land of any shape (fields; forest for camps).

**Government** (stages 3 and 8)
- The player is a county-style town authority. No politics at first.
- Property tax only, on building value (and land value once it exists).
- A general fund, a capital fund and bonds, with a credit rating that sets the bond interest.
- School, police, fire and health are buildings the player places, staffed at wages the player sets. Service is free, limited by staff, and town-wide. Unmet service lowers residents' wellbeing and businesses' efficiency, and lowers land value once that exists.
- Unbuilt land belongs to the town, which sells lots to builders; the proceeds go to the capital fund (see Land value).
- **Questions the earlier roadmap said to put to the owner before building government.** None has been asked. They belong at the top of stage 8's document when it is written:
  1. How much unmet police, fire and health cost (wellbeing and efficiency per unmet share).
  2. Children and seniors: answered on 18 Dec (later, after the game works).
  3. How the player sets the budget: the panel, and what the town shows when it can't pay.
  4. Property tax: valuation and who pays were answered on 18 Dec (a plain value per building, no wear; the owner pays, occupied or not; landlords add it to rent). The default rate is still open (stage 3).
  5. Bonds: term, interest from the rating, repayment, and what a falling rating looks like in numbers.
  6. Whether town staff are ordinary production lines hiring from the same labour market (the earlier recommendation was yes).
  7. How services are counted against the economy's clock (since stage 3g: by opening hours within each check-in; a town service would be capacity per day, counted at check-ins).

**Construction** (stage 6)
- Building takes time and materials. A local construction company does the work if one exists and has room; otherwise an outside contractor does, at a premium.

**Land value and rents** (stage 9, with a first step in stage 3)
- Land value is access rent corrected by the market. It starts from what a location saves in travel to work, shops and services, using measured trip times; capitalised into a price per tile; moved slowly; with the cause shown per tile.
- The market correction: the town sells its lots to builders, by second-price auction among developers (or at assessed value if auctions prove too complex or too opaque for the player), and each sale corrects nearby values. The owner's aim was land value "set by what people pay".
- **For now (owner, 18 Dec):** from stage 3 to stage 9 a builder takes a zoned lot without paying for it. Lot sales by auction arrive with stage 9.
- Rent = (upkeep + property tax + a return on building and land value) × markup. Empty homes lower the markup and a waiting list raises it, within limits. Property tax joins the rent base in stage 3, so a tax rise reaches renters; the return on value joins in stage 9.
- More homes must lower rents: empty homes act on landlords' markup, not on land value.

**Vehicles** (stages 5 and 12)
- People walk or own a car. Cars are bought from the outside market when the time saved beats the cost.
- In stage 5 a car needs no fuel and vanishes at its destination (owner, 18 Dec).
- Stage 12 brings what was decided earlier: cars burn gasoline bought at a gas station, an ordinary business that buys oil; and parking takes land. Gasoline is a good, not a service (owner, 18 Dec).
- Freight: the earlier decision (businesses own their vans and the seller sends them) is replaced by local haulage as a flat-priced service (section 6).

**People** (later)
- Fixed roles: child, adult or senior for life; the mix changes only through migration. Newcomers arrive as whole households drawn from a mix (single, couple, family, senior couple); at about 100 people, roughly 65 adults, 20 children and 15 seniors.
- School covers a child's day; with no school place, one parent stays home. Seniors live off savings and leave when they run out.
- They come later, after the game works (owner, 18 Dec). Until then everyone is an adult and the school is a service like police and health.
- A small business's owner is its first employee, always, paid a wage. Spare cash above a reserve and a growth fund for a bigger building is paid out as dividends. Outside owners use the same rule, so their dividends leave town.

**The page**
- The graph view is kept as a second tab, and the recipe book stays (confirmed 18 Dec). Tiny leaves the town picker (changed 18 Dec; before, it "stays playable").
- Cards are tabbed: a business has Overview, Workers and Visitors, Production, Finances, Store; a household has Overview, People, Needs and wants, Money; a home has Overview, Residents, Costs.
- A strong map mark for run-down homes; the Find tool and the colour key.
- Numbers first on cards; how a mechanism works goes in a separate place for people who want it (today the "How it works" and "All the numbers" tabs).

---

## Appendix: who decided what (18 Dec 2026)

**Decided by the owner,** in their own words or by choosing an option. Where a decision replaces an earlier one, it says so.

*Direction*
- The diagnosis: recent work went too far towards economic realism and towns that stay stable unattended; cities should need the player; the game should be fun and readable before it is rigorous.
- Two tiers: a traffic simulation in the spirit of the owner's Python project (its principles, not its code) joined to an economic model. Traffic gets its own graph, separate from the economy's, and each travel mode can have its own graph; roads gain lanes, pavements and traffic lights; agent-level traffic is the eventual aim.
- Households are the economic unit, with named people who move around. Production lines stay.
- The working name `city-game-exp`.

*Time and scale*
- The streets show a typical day that is decoupled from the economy's time. The economy counts abstract rounds with no real-world time unit, fed by a queue of messages from the fast traffic layer.
- Street pace: about 6× real, a 24-minute street day at 1×.
- A round keeps the old day's amounts, and prices, wages, hiring and openings adjust about 5× faster than before.
- Speeds: traffic is simulated up to the standard fast speed (2 to 3×); only a very fast setting stops simulating it; if traffic can't keep up at 2 to 3×, make the standard pace slower. *Replaces* "the same town at any speed" for the very fast setting only. *Superseded 19 Dec 2026 (built in stage 3h):* the speeds are 1×, 2×, 3× and 5×, all simulated; there is no very fast setting.
- Scale: around 5,000 people in practice, able to reach about 100,000; a design that struggles at 5,000 or won't go much beyond is a non-starter. The simulation may one day leave JavaScript.
- A map that can outgrow 128×128, by 128×128 chunks; how a town gains a chunk is decided at stage 11.

*The economy*
- Removed, with none kept: pantries, the cover rule, per-order vans, condition per flat, outside landlords' neglect draws, the payback rule, sleeping rough, shop queues and waits, reservation wages, raises, poaching and counter-offers, event-triggered reviews, the four clocks.
- Also removed: production worked out through opening hours, the import lead time, the cap on movers on the road, the named "shopper" and "fits nowhere" choices. *Amended 20 Dec 2026 (stage 3h):* production is worked out by the hour again, in flows: what a line plans at its check-in is made over the next hours, by a cumulative floor over its open hours, with the rest made at its next check-in, so the check-in's total is unchanged; no per-minute machinery comes back.
- Kept: long trips lowering contentment.
- Whole units everywhere.
- A jam may move costs and prices: travel affects choosing, contentment, lateness and freight. *Replaces* the 17 Dec rule that traffic never moves prices or wages.
- Local haulage is a service bought per truckload at a flat price, from the outside world for now, with a local haulage business possible later; not priced by distance. *Replaces* "businesses own their vans".
- An outside landlord spends on a building only what that building has earned.
- Households can't buy at a gateway. *Replaces* "households can walk to the edge of the map to buy imports".
- Outside prices stay, with gateways, haulage and truck limits; the town's own pull on outside prices is removed.

*The game*
- Build mode is draft, then commit; building takes time and materials.
- Household levels: owned by the household, people keep their own wants and can be followed; driven by needs met and capped by town services; can fall as well as rise; not tied directly to wealth or education.
- Levers unlock through buildings: a town hall, department buildings, and city jobs that must be filled. Other buildings sit behind milestones tied to education, population, specialisation and features of the city, in the manner of SimCity 4, with quests possibly later.
- Businesses upgrading their own quality: later, designed against household levels.
- Children and seniors: later, after the game works.
- Lots are free to builders until stage 9, then sold by auction as decided before.
- Property tax on a plain value per building, with no wear; the owner pays, occupied or not; landlords add it to rent.
- Cars in stage 5 need no fuel and vanish at their destination; gasoline (a good, not a service) and parking must come at some point (stage 12).
- Saving: the whole town as one JSON file.

*The page*
- Go: the shocks tool, "How it works", the price board, Tiny in the town picker. Stay: the Economy graph tab and the recipe book. "All the numbers" moves to a debug panel.
- The traffic lab is a tab on the same page, like the Economy graph tab, mainly for debugging. One built file. From stage 5 it is a viewer of the town's traffic only, with no prototype cases (owner, 20 Dec 2026).
- The rkui restyle is an optional side experiment, to try in parallel later.

*How to work*
- One session per stage with a play-test between; the old code tagged in git; the old roadmaps deleted; tests that check rules do what they should, not that a town is stable.

**Design by the plan author, not yet confirmed line by line.** Each is a question at the start of the stage shown, or can be raised by the owner at any time.

| Design choice | Where | Confirmed at |
|---|---|---|
| A round takes 120 street minutes (12 per street day). *Superseded by stage 2b: a check-in of 360 minutes, 4 a day* | 3.2 | follows from the owner's pace and speed answers; a setting |
| The queue in a restrained form: one thread, no queue-jumping, wages collected at the household's own review; four parts in a fixed order (businesses, home buildings, households, the town) | 3.3 | stage 1, question 3 |
| A road graph in the world engine from stage 2, in place of the whole-map route fields; the traffic network is built from it | 3.6 | follows from the scale decision; the owner can change it at stage 2 |
| Vehicles and walkers are saved with the town, so a loaded town carries on exactly | stage 5 | stage 5, question 3 |
| The replacements for removed rules: one wage rule, one price rule, a fixed stock target, one condition per building | 4 | stage 1, question 3 |
| Gateway numbers; trucks per round; the price of a truckload of local haulage; power and water not using trucks | 6 | stage 1, question 1 |
| Road types (street, one-way, avenue, highway), three junction controls, the Intelligent Driver Model | 5 | stage 4, question 4 |
| Homes built by developers; the "build homes" and "open a business" tools become debug tools | 7.5 | stage 3, questions 1 and 5 |
| How an empty town starts (exporters first, and a grocery early, since households can't buy at the gateway) | stage 3 | stage 3, question 2 |
| Until stage 6, a committed draft is built at once at fixed prices | 7.2 | told to the owner 18 Dec; stage 3 |
| When a household buys a car | stage 5 | stage 5, question 1 |
| A new good, stone, with a quarry and a builder business | stage 6 | stage 6, question 2 |
| Five levels; rise after 3 met days, fall at a count of 2 short days (19 Dec 2026; was 10 and 5 rounds) | 7.3 | stage 7, question 1 |
| The example ladder of departments and levers | 7.4 | when stage 8's document is written |
| The six map rules and the plain-data rule (they follow from the chunk and saving decisions) | 3.6, 9 | the owner can change them at any stage |
| The order of the stages | 8 | the owner can reorder; section 8 says which stages depend on which |

Nothing in the plan is waiting as *Proposed* any more.

---

*Stage 5 (20–21 Dec 2026)*
- **No car ownership:** each household has a drive preference from a town-wide spread; a trip is driven by a chance from it that rises with the trip's length, and the preference is nudged by which way was quicker.
- **Vehicles and walkers are saved** with the town; the network is rebuilt on load.
- **Lateness by hours missed**, in place of the smoothed long-commute rule.
- **The Traffic tab** is a viewer of the town's own traffic only.
- **Nothing vanishes at midnight;** a trip fails only when there is no way at all.
- **Goods arrive with the truck:** orders ride trucks as loads and change hands, with their payment, when the truck arrives. This *replaces* the 18 Dec removal of per-order vans in a restrained form (no lead times, no refunds, orders only from stock held now) and the "share of deliveries that got through".
- **Every tuning number in the traffic code lives in config.**

## Appendix: ideas from `DESIGN.md` Part 1 and where they stand

`DESIGN.md` Part 1 is the original pool of ideas for a full game, written before any code. This table says what the plan does with each, so nothing is dropped without saying so. "Not planned" means no stage builds it; it is not a decision against it.

| Idea in Part 1 | Where it stands |
|---|---|
| A city that can fail for reasons the player can trace; failure from the player's own decisions; the fix is a redesign; pressure comes from the city's own growth | The core of section 7.1. Growth pressure comes from traffic (stage 5), construction prices (6) and households levelling up (7). |
| Transparency: show the state and the rule that produced it | Cards with reasons and numbers (7.1); every stopped vehicle stores its reason (5). |
| Representative days, not consecutive ones; each quantity on one clock; the fast layer reports averages upward | Sections 3.1 to 3.4. This is the idea the plan returns to. |
| A cheap stand-in for traffic when fast-forwarding | Dropped in stage 3h with the Very fast speed (owner, 19 Dec 2026): every speed (1×, 2×, 3×, 5×) runs the traffic (3.1). |
| Agents reconsider only when an alternative beats the current choice by a switching cost | Kept: the `reconsider…` rules in the household's review (stage 1). |
| One agent standing for several households, to save compute | Not planned. An option for stage 11 if 5,000 people is too slow. |
| Long lags between cause and effect | Changed knowingly: the plan makes rates about 5× faster so a player sees an effect within minutes of play. |
| Export base; tradable versus local-serving | Gateways (6); exporters start an empty town (stage 3). |
| New industries more likely where related ones exist | Not planned. Stage 10's milestones use what a town exports. |
| Fund accounting: general fund, capital fund, bonds, a credit rating | Stage 8. Utility funds and restricted grants: not planned. |
| A fiscal ledger: what each district pays in tax against what its infrastructure costs | To settle in stage 8's document; a natural overlay once roads have upkeep and buildings pay tax. |
| Failure as losing control (an outside emergency manager), not game over | To settle in stage 8's document. Until then, a town in the red can't commit a draft (stage 3, question 4). |
| A roguelike frame: a run is one city's century; knowledge carries over | Not planned. |
| No scripted eras; slow continuous drift in world demand | Kept: outside prices drift and world events come from stated chances (6). |
| Shocks that probe fragility the player built (floods), visible preparation (levees), buying information about hidden risks | Not planned, beyond world price events. |
| A news ticker with humour that still carries real information; advisors with agendas | A news strip and alerts (7.1). Advisors: not planned. |
| Other actors with power: owners who vote, lenders, developers who block | Developers and outside investors act from stage 3. Voting and blocking are "politics", under Later. |
| Demolition displaces people and should cost | Stage 3: demolition is paid for and residents must rehouse or leave. |
| *The Color of Law* mechanisms | Left out, as before. |
| No pipe-laying; utilities as decisions about capacity and ownership | Kept in part: a lot on a road is connected; power and water are private businesses. Public ownership, internet, water quality and water rights: not planned. |
| Mode choice as a logit model; walking and waiting time weighing double | Stage 5 uses a simpler rule (its question 4). |
| Parking as a land use | Stage 12. Until then cars vanish at their destination. |
| Transit | Under Later. |
| Real-world traffic levers: lane assignment, turn bans, signal timing, ramp meters | Road type and junction control in stage 5; signal timing with the public works department (7.4); the rest not planned. |

**Limits listed in `DESIGN.md` Part 3 that the plan does not fix** (so they are known, not forgotten):
- Labour has no quality; education does nothing for a worker. The school of stage 8 caps household levels and feeds wellbeing, no more.
- A business can't grow: its crew and output caps are fixed, so a bigger town means more small businesses, not bigger ones. This will matter at thousands of people and should be looked at when stage 11's document is written.
- A small line that can't afford one whole worker stays stuck with an open job.
- Households have no time budget: cooking takes no time and eating out saves none.
