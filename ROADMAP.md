# From economy sim to village sim: roadmap

Status: **DRAFT, updated 2026-12-18.** Phase 2 stopped after 2c-4e for your audit; see `docs/session-2026-12-16-to-18.md` (what was done) and `docs/remaining-tasks.md` (what is left). Decisions you've made are marked **Decided**. My proposals still waiting on you are marked *(proposed)*. Open questions are collected in §11.

Target: a playable prototype of a ~100-person village on a top-down grid. People move around the map on a minutes clock, with the economy we've built running underneath on fast (30-minute) and slow (daily, staggered) steps, under a county-style town government. **Scale target (user, 2026-12-17): well over 1,000 people soon, up to ~100,000 later** (maybe beyond JavaScript eventually), so costs must follow what happens, not population × steps.

Where things are written down: this file holds the decisions and the phase plan; `DESIGN.md` describes how the sim works today, with a version history; `docs/phase-2-people.md` is Phase 2's approved design and build log (its §10b-§10c hold the clock and queue design). `docs/next-session-prompt.md` is the prompt to start the next conversation (Phase 3 onwards).

---

## 1. Decisions so far

| Topic | Decision |
|---|---|
| Language | **Plain JavaScript** (no TypeScript). Tidy the logic as we go: modular, reusable helpers, with common logic grouped into classes and subclasses. |
| Time | **Consecutive days; the economy keeps its day-based tuning.** Slow dynamics taking time is fine. Standard speed ≈ **8 real minutes per game day** (was 2; user, 2026-12-17: "closer to 6-8 minutes as a start"; a setting), with faster speeds that skip drawing frames, not people. |
| Building | **Zones, and the sim builds.** The player paints zones; the existing entry rules decide what opens on zoned lots. |
| Zones | **Residential, Commercial, Industrial, Agricultural.** Farms *and* woodlots (logging) go on agricultural land. |
| Map | **128×128 tiles** (~10 m each): land, road, water, lots. Bigger businesses take more lots. |
| Starting map | **Empty map with one road to the outside**, which carries trade. You lay roads and zones; the first households arrive as homes are built. |
| Graph view | **Kept as a second tab** next to the map. |
| Map look | **Clean flat tiles:** coloured land, roads and water; buildings as rounded blocks with the business's icon. |
| Footprints | **Per catalogue entry**, separate from production caps: house 1×1 · flats 2×2 · café, bistro, noodle bar 2×2 · diner 2×3 · grocery and workshop 3×3 · power and water 4×4 · bus depot 3×4 · **farm and logging camp 12×12** (rural land reads as fields and forest). Variants can differ. |
| Homes | **A home-type catalogue** (house: 1 home, 1×1; small flats: 4 homes, 2×2; block: 8 homes, 3×3), each buildable at any quality. |
| Controls | **A top bar** (play/speed, day, key stats) and a **tool palette** at the side (open a business, build homes, shocks, town picker, debug), SimCity-style. |
| Renderer | **Canvas 2D**, no library. |
| Phase 1 test town | **Riverside on a hand-made layout** in town.jsonc (a dev/test town); the real game's empty start arrives with zoning. |
| Inspector | **A floating card** next to the clicked building, with overview stats in a top bar. |
| Businesses | **A catalogue** of hand-written entries, each defined as a list of **production lines** (inline: role, recipe, properties it adds such as cuisine, crew cap, output cap, own wage and price), one quality and **one till** per business. A shared **roles** list (e.g. chef: education 0, type culinary). A new line's first offer is 25% under the lowest wage paid to its role's education level (fallback: its baseWage). Café = kitchen (2 chefs, 20 meals) + coffee bar (4 baristas, 40 cups). Nothing varies between businesses of one entry. |
| Needs | **All needs and wants defined in JSON** (hunger, shelter, utilities, eating out, cuisines, coffee, good food…): what they count, how much, per day or week, weight, curve, level, unlocks, basic or contentment. A new need needs no code. |
| Products | **One good, with properties:** goods carry tags (meal: food, eaten out); a production line adds properties to what it makes (bistro: cuisine french). No separate markets per property for now. |
| Opening hours (Phase 2) | **Per production line** in the catalogue (e.g. café kitchen 7–15, coffee bar 7–12, diner 11–22, grocery 8–20); staff work those hours and customers buy only while it's open. Shifts maybe later. **Profit, pricing and hiring stay on the daily clock** (whole-day totals): a shop shut at night never looks like it's losing money. |
| Shopping (Phase 2) | **The household plans each morning as now; trips are per person:** one adult does the grocery run, each person eats their own meals out, coffee on the way to work. |
| Movement (Phase 2) | **Walking only** until cars (Phase 6). |
| Households (Phase 2) | **Singles and couples** drawn from a mix; both adults in a couple can work. |
| Carrying (Phase 2) | **People walk and carry their own shopping**; commuting and shopping are tied to real people. **Freight moves by haulage vans** that businesses send along the roads (Cities: Skylines style), independent of any person, including imports and exports at the road out. A hauler job or a haulage business may come later. Each good has a **carry** amount for shoppers. Power and water come **through the network**. Households stop buying trips; transport leaves the recipes. |
| Outside shopping (Phase 2) | Households can **walk to the edge of the map** to buy imports; it takes long, so it's rare. |
| Production & stock (Phase 2) | **Production runs through opening hours**, from inputs on hand. **Anything that isn't a service can be stored, up to a cap** (groceries in homes, logs at the sawmill, produce at the farm…); **services can't be stored** (meals, coffee, power, water). Replaces the old no-stockpiles rule. |
| Vans (Phase 2) | **The seller sends the van** (the outside world's vans bring imports from the road out; a town exporter's van takes exports there). **Free for now, unlimited load**: only travel time matters, until vehicles and fuel are real (Phase 6). |
| Storage caps (Phase 2) | **Fixed units per building**, listed per catalogue entry and per home type (e.g. sawmill: 200 logs; a house: 20 bags of groceries). |
| Lunch (Phase 2) | People go to their **usual place**; since 2c-3 long walks and waits there lower its appeal through travel satisfaction. Anyone working ≥4 hours across noon eats; a trip that doesn't fit the break is eaten twice after work. |
| Children & seniors | **Not in Phase 2:** Phase 2 has adults only; children and seniors arrive with the school in Phase 3. |
| Clocks (user, 2026-12-17) | **Four clocks:** graphics every frame; traffic every game minute; a **fast economy step every 30 game minutes** (every person decides; making, buying, orders, policy); a **slow economy step once a day per household and business, each at its own minute** (prices, wages, hiring, openings and closings, jobs, homes, leaving), so nothing pauses for one big settle; **tendencies** (attitudes, culture) about weekly. People sleep until something changes for them (cost follows events). Details: `docs/phase-2-people.md` §10b. |
| People's days (2c-3, built 2026-12-17) | **Each person decides** at the fast steps, sleeping until their next time to think and woken by arrivals; the household still plans its day each morning (now at its own fast step, spread over the morning). **The sale settles at the decision**; a sell-out turns them away there and then and the household re-plans. **Check before leaving:** a full place (space or queue) means waiting where they are and trying again; it only lowers travel satisfaction, which makes people switch. **Groceries are kept at home** (pantry caps per home type) and the shopper goes when it runs low; **outside goods are a walk to the road out**, counted by the planner as a time cost. Anything that fits nowhere in someone's day isn't bought ("no time") and the household re-plans. |
| Economy vs traffic (user, 2026-12-17) | **The economy decides what is bought, where; traffic only decides how and when.** Everyone who is going to buy gets there eventually; a full place means waiting (check before leaving) and very low **travel satisfaction**, which makes people switch businesses. Rushes never move prices or wages; being wanted more than it can make over the day still raises a business's price. Capacity per line = **space** (seats/counter) + **service rate** (staff present × efficiency ÷ minutes per customer). Learned departure times and a slowly spreading "busy times" picture come in 2c-5 (§10c of the Phase 2 doc). |
| After 2c-3 (user, 2026-12-17) | **The road out counts at half its walking time** in the planner (`pantry.roadOut.timeCostShare` 0.5; revisit after the housing/energy rebalance). **Every trip counts in travel satisfaction, commutes included.** Buying before a place opens is fine (the sale settles at the decision; they arrive once it is open). **Tiny is dropped as a balance benchmark:** it stays playable, but a ~30-person town is not realistic for the >100-person economy we are aiming at, and a small town collapsing because it cannot grow is no surprise. **Guardrails now run on Riverside plus a new ~120-person benchmark town** (built with 2c-4, before its balance checks). **Grocery stockpiling is personal:** each person has a preference for how many days of food to keep at home, drawn evenly from 1 to 4 days; it rises by about half a day when they find the grocery sold out or someone in the household goes without food, and drifts back down about 0.1 day a week while the shop always has stock. The **shopper's own preference** sets the run's target, subject to money and the pantry cap (built with 2c-4). **One shared inventory (step 2c-3b, before 2c-4):** a business's output stock, its input stock and a household's pantry are the same thing, whole units kept by good and quality up to a cap, and use one module; every card shows one row per quality with its chip, plus the good's total against its cap; stock keeps the quality it was made at, (superseded: on a change of quality all stock is now thrown away, see 'Vans and upgrades'). |
| Vans and upgrades (user, 2026-12-17; build with 2c-4) | **Goods travel with the van:** a business pays for its input order when it places it in the morning; the seller's van carries the goods once the seller has them (farms make through the day, so a van may leave at 13:00), and they can be used only once the van arrives. Its **input stock** carries it through, so production stalls only if that runs out first. **Input cover per line, like households:** each line aims for a number of days of inputs drawn from 1 to 3; it rises about half a day after a stall or a late or short van, and drifts down slowly while deliveries are reliable; capped by storage and cash. **Delivery satisfaction**, like trips: each delivery scores by how long after the order it arrived and what share of the order came; a supplier under 0.5 has a 30% daily chance of being replaced by the next best, imports by the road out included. Vans run between town businesses and to and from the road out (imports and exports); power and water stay on the network. Free delivery, no load limit, about 30 km/h for now. **Part units in input stock stay** (an opened basket's leftover 0.25 is kept and shown). **Upgrades:** a change of quality is the business's own choice, its way to upgrade (as in SimCity); **on a change of quality all its stock, output and input, is thrown away**, a cost of the upgrade (replaces 2c-3b's 'old stock sold first'). |
| Behaviour in config; busy times (user, 2026-12-17; 2c-4c and 2c-5) | **Guiding principle: agents' brains are generic code driven by JSONC.** Stockpiling becomes one generic rule in the household code for keeping a stock of anything that meets a need (which goods, caps, the days-of-cover range, rise after shortages, drift, how it is used up, all in config); `pantry.js` goes. The same for traffic and agent movement: people's daily routine (work, lunch windows, errands, breaks, retries, waits) moves into a JSONC behaviour config (2c-4c). **Busy times, the simplest way with no per-person memory (2c-5):** each place keeps one busy-times picture (by time of day), updated slowly at its daily review and visible to everyone, a slowly changing large-scale forcing; when someone picks a time for a flexible errand they draw one from their allowed window, quieter times more likely; the draw's randomness spreads people out without anyone storing anything. **The planner** checks an errand fits using the known walk time plus the expected wait read off that picture. |
| Building data files; housing/energy rebalance (user, 2026-12-17; in parallel with 2c-4c) | **Every building type, homes and businesses, becomes its own data file** (JSONC) stating its numbers directly, not worked out by formulas: footprint/shape, icon (sprite later), and for homes its units (flats) with each unit's bedrooms, pantry, and power and water a day written out for each quality; for businesses what the catalogue holds now. **Quality stays per placed building**; upgrading a building changes all its units. **But condition and decay are per unit (user, 2026-12-17):** the built quality comes from the config and is set per placed building, while each unit (flat) keeps its own condition; upkeep is paid per unit, so neglect decays individual flats (a landlord paying upkeep on 5 of 8 flats lets the other 3 drop a level each); repairs, power and water, appeal and rent follow each unit's own current quality. **Rebalance:** homes use much less than now (starting values the equivalent of 1/2/3/4 per bedroom for Poor/Standard/Good/Enhanced, written as plain numbers, e.g. a Standard house 6 power + 6 water; meant to be edited in the files), so a home uses less than a working business; **energy costs about 1.5×** (power plant 200 → 130 units a worker-day, water works 150 → 100, world prices to match). Before: a 2-bed Standard flat used 10 + 10 a day ($32, ~23% of a couple's $140) against a 3-worker grocery's 15 + 7.5 ($38). |
| After 2c-4a/4b (user, 2026-12-18) | **Delivery satisfaction is a simple heuristic** on the delivery's duration (order to arrival) × the share delivered; no 'late' concept. **No supplier memory at all (2026-12-18, after 2c-4b):** lines pick the best-value source every day (no usual supplier), so the delivery score is shown on the card but changes nothing; **imports have a lead time** (their van sets off from the road out a set time after the order, about 6 h, a config value) so they don't beat local deliveries by arriving at once (built with 2c-4c). Inputs paid for but unused count as **stock at cost** in profit. **Speeds are realistic (user, 2026-12-18, replacing 0.35 km/h walking and slow vans):** vans about 30 km/h, walking 3.5 km/h, cars later at real speeds, over real 10 m tiles; the day runs 10× faster than the movement in it (`traffic.timeAcceleration`), which keeps walkers exactly as they looked and moved before. Orders stay at 03:00 and a van carries the whole order. Stockpiling stays as built (a rise also after going hungry for lack of money; about a third at the 4-day top is fine). Event-triggered job looks stay as built (no job board). **A household whose home is lost with no room anywhere sleeps rough until its money runs out**, taking a freed home if one appears, then leaves. **Millbrook should reach about 120 people**, helped by making towns *slightly* more forgiving: businesses close slower (closing perCapital 0.01 → ~0.007), new businesses open sooner (entry dailyChance 0.01 → ~0.015, newQualityDailyChance 0.005 → ~0.0075), people leave slower (leaving graceDays 20 → ~30, dailyChance 0.04 → ~0.03); export depth unchanged. A 'what the town needs' demand panel waits for Phase 4's meters. Demolishing homes stays debug-only (a bulldozer can come with Phase 4); staying put after a price jump logs nothing. |
| After 2c-4c/4d (user, 2026-12-18) | **Stockpiling kept simple:** households and production lines use exactly the same days-of-cover rule, keys and schedule (drawn in a range, up a step after a shortage to a cap, easing back a little each calm day to the bottom of the range); no `fallsTo` option and no extra per-agent fields beyond the days and the day it last rose. **Production lines start part stocked** with inputs, like pantries, so a new town doesn't stall on day 1. **The shopper rule and "fits nowhere" move into behaviour.jsonc** as named choices now. **Millbrook gets local makers** for what it imports (a Poor-produce farm, a better sawmill; oil stays imported) while it grows to ~120. **Outside ("world") landlords** use the same maintain-and-repair logic as local ones, with the outside world's wealth as a stand-in: each month an outside-owned building draws whether its landlord is neglectful that month (pays no upkeep) with chance base (~20%) ÷ the average outside price index (a weak world market → more neglect); repairs follow the local landlords' payback-on-rent rule (only in a reliable month), replacing the "patch only below 20%" rule and the ½ upkeep share. Rent stays relative to the building's best flat (a uniformly decayed building is left to the market); repairs stay whole-building; owners short of cash pay occupied flats first. **The map mark for decayed flats is made stronger now** (visible at village zoom). |
| Event-triggered reviews (user, 2026-12-17; build with 2c-4) | **Updates are decentralised:** an event makes only the agents it affects review the relevant decision at once, instead of waiting for their daily minute. Triggers: **a home lost or freed** (residents of a demolished/closed home rehouse now as a forced move; a freed home gets a look from households wanting one); **a business closes** (its staff look for work, its regulars pick a new usual place); **a job or business opens** (out-of-work people get a look); **a big price or quality jump** (a place's regulars reconsider). Rules: handled in a fixed order within the step (determinism); at most one review per affected agent per event, and anything it frees is picked up at the next fast step (no cascades); prices and wages stay on daily totals; the daily review stays as a backstop. User's reason: keeps the economic and traffic models simple and focused, and the number of economic updates a day barely matters. |
| Needs per person (user, 2026-12-17) | **The household is the economic unit (one purse, one decision); needs and wants belong to each person**, from their own traits and fully personal attitudes and unlocks. Home needs (shelter, power, water) belong to the home. When money is short: **round-robin** (everyone's 1st portion, then everyone's 2nd). The planner covers every must-meet portion at the cheapest first, then upgrades. Wellbeing (and so work speed) is per person. |
| Whole units (user, 2026-12-17) | **Goods are traded, made and kept in whole units.** Wants are whole each day: a fractional rate is a fresh daily chance (0.5 a week ≈ 7% a day). **Services** (power, water, meals, coffee; `"service": true`, drawn as ◆ diamonds; goods ● circles) are never stored; a buyer rounds up per day, a business has **one meter per building**, and rounding shows as waste on the card. Storable goods keep leftovers as stock up to per-line caps. |
| Homes and bills (user, 2026-12-17) | **Bedrooms per home** (house 3, small flats 2, block 1); power and water a day = bedrooms × Poor 3 / Standard 5 / Good 7 / Enhanced 10 (units 5× finer than before; meant to be retuned). Homes are chosen on **rent + bills** within half the income; a renter who can't afford home moves. **Rent is whole nights, no debt** (debt + leaving town would break money conservation). Spare bedrooms mean nothing until families arrive. The `parts` good is gone; home upkeep is cash. |
| Speed and walking | **A day takes 8 real minutes at 1×** (`standardMinutesPerSecond` 3), with ⅛×, ½×, 4×, 16×, 60× and Fast; people walk a real **3.5 km/h over 10 m tiles, and the day runs 10× faster than the movement in it** (`traffic.timeAcceleration`; user, 2026-12-18: convert the time units, not the look or the distances; it moves exactly as the old "0.35 km/h"); a lunch trip that doesn't fit the break is skipped and made up after work. |
| Inspector | **Tabbed cards:** a business has Overview, Workers + Visitors, Production, Finances, Store / Stockpile; a household Overview, People, Needs & wants, Money; flats Overview, Residents, Costs. |
| Closing | **Only through debt:** in debt, a daily chance of closing = 1% × debt ÷ opening capital (max 10%). No fixed loss or no-staff deadlines; an unstaffed line keeps trying to hire. |
| Government | **Early, but no politics.** The town runs under a county-style authority that can do broadly what it likes; politics comes as the town grows. |
| Funds | **General fund + capital fund + bonds**, with a credit rating that sets the interest rate. |
| Taxes | **Property tax only**, on building + land value. |
| Town services | **Roads, school, police, fire, health.** No bus in the prototype. Power and water stay private businesses. |
| Police / fire / health | Every resident and every business has a daily need for each, "bought" from a station. **Free to the buyer, limited by capacity** (the station's staff); **town-wide**, with no distance yet. Staff wages are set by the player in the budget. A placeholder; real events come later. |
| Utilities on the map | **Road access = connected.** No pipes or wires. |
| People | **Fixed roles for now:** child, adult or senior for life; the mix changes only through migration. Newcomers arrive as **whole households** drawn from a mix (single, couple, family, senior couple) that matches the split. |
| Children | **School covers the day.** No school place → one parent stays home. |
| Seniors | **Live off savings**, and leave when the savings run out. |
| Getting around | **Walk, or own a car.** The transport utility is retired. Cars burn gasoline bought at a gas station (which buys oil). |
| Cars | Bought **from the outside market**. A car dealership can exist as an ordinary business, but in a small town it probably won't pay. |
| Mom-and-pop | The owner is **employee #1, always**, paid a **wage**. Spare cash goes to the owner as **dividends**, above a **reserve + a growth fund** for a bigger building. Outside owners use the same rule, so their dividends leave town. |
| Freight | **Business vans:** businesses own vans and make real delivery trips on the minutes clock, and deliveries can be late. |
| Construction | **Both:** a local construction company if one exists and has room, otherwise an outside contractor at a premium. |
| Land value | **Access rent corrected by the market** (§7). |
| Rents | **Cost-based + land:** rent = (upkeep + property tax + a return on building and land value) × markup. **Empty homes lower the markup, and a waiting list raises it** (within limits). |
| Unbuilt land | **Owned by the county/town**, which sells lots to builders. Proceeds go to the capital fund. |
| Lot sales | **Try second-price auctions among developers** (each sale corrects nearby land values). Fall back to **selling at assessed value** if auctions prove complex or opaque to the player. |
| Car purchase | **Time saved vs daily cost**, reconsidered now and then. |
| Credit rating | **Only sets bond interest for now;** nothing happens at the bottom yet. |
| Unmet police/fire/health | Costs residents **wellbeing** and businesses **efficiency** (in proportion to the unmet share), **and** lowers **land value**. With town-wide service, the land-value effect is the same everywhere until distance is added. |

---

## 2. Performance audit

### What I measured (Node 26, seed 5)

| Town | Households | Businesses | Cost per sim day |
|---|---|---|---|
| Tiny | 19 | 7 | 1.0 ms |
| Riverside | 32 | 10 | 1.5 ms |
| Riverside ×2 | 59 | 18 | 3.8 ms |
| Riverside ×4 | 96 | 37 | 11.3 ms |
| Riverside ×8 | 120 | 59 | 48 ms |

From 32 to 120 households (3.75×) the cost rises 30×. That's an algorithm problem, not a language problem: CPython would be roughly 10–100× slower than V8 on this code.

### Why
At 120 households, about 65% of the time goes to lookup helpers that rescan every node on each call: `households()`, `firms()`, `staffOf()`, `vacancies()`, `occupants()`, `freeHomes()`, and `startingOffer()`/`lowestWage()` on top of them. They're called inside per-household and per-business loops, so the cost is O(N²), and O(N³) in places. At Riverside size, the next biggest is `sumCat`, which adds up flows by scanning `'cat|id'` string keys.

### Fixes
1. Indexed collections kept up to date as things change: live households, live firms, staff by firm, occupants by home, open vacancies.
2. Flows stored in nested maps (category → counterparty) rather than string keys.
3. Gone households moved out of the hot lists into an archive for the inspector.

**Result (Phase 0):** 120 households now take 8.6 ms a day (from 48), and Riverside 1.3 ms (from 1.6); cost grows roughly in line with town size. The original target was 3 ms. The rest is per-purchase flow bookkeeping, which Phase 2's event ledger replaces, and at ~2 minutes per game day the economy's cost is negligible anyway. That leaves plenty of room for the minutes clock: 100 people × 1,440 minutes ≈ 144k cheap updates a game day, plus a few hundred route searches on a 128×128 grid.

---

## 3. Code structure (done in Phase 0)

- **ES modules** in `src/engine/`: each file exports its functions and imports what it uses from the others; `src/engine/index.js` re-exports everything. Node runs them directly (`src/engine-node.js` loads the config first), so tests and errors point at real files.
- **Build:** `build.js` uses esbuild to bundle `src/ui.js` and the sim into the single `tiny-town.html`, with the config built in. `npm run build` stays readable; `npm run build:min` minifies.
- **Classes** for the kinds of node (`Entity` → `Household`, `Business`, `Home`, `Outside`). Tracked fields (job, home, open, wage, …) keep the town's query cache correct automatically.
- **Readable style:** `function` declarations, full names, one statement per line, JSDoc on every function.
- **Safety nets:** `npm run fingerprint` (bit-for-bit behaviour check for refactors), `npm test` (scenarios, money conservation), `npm run smoke` (the page in headless Chrome).
- **Moved to Phase 2:** running the sim in a Web Worker. The current inspector reads sim state directly everywhere, and Phase 1 replaces most of that UI with the map, so the worker and snapshot interface are built with the minute clock in Phase 2.

### Three engines (user, 2026-12-17)

Keep the simulation in three engines with narrow interfaces, each in its own folder:
- **Economy** (`src/engine/economy/`): businesses, production lines, needs, pricing, wages, the outside market (today's `src/engine/`). It never reads the map directly.
- **World** (`src/engine/world/`): tiles, lots, buildings, footprints, finding lots (today's `space.js`); later zoning, land value, construction.
- **Traffic** (`src/engine/traffic/`, from Phase 2): schedules, routes, movement, trips, later cars. It reads the world and reports trips and purchases to the economy as events (the fast/slow split below).

The UI (`src/ui/`) is modular in the same spirit. **Done (Phase 1):** `src/engine/core/`, `economy/` and `world/`, with `town.js` and `day.js` orchestrating; the traffic engine starts in `src/engine/traffic/` in Phase 2. (Today the economy still calls the world to place new buildings; that call belongs to construction, which moves to the world engine with zoning.)

## 4. Clocks

**Superseded by the four-clock design** (§1 "Clocks", and `docs/phase-2-people.md` §10b-§10c). The text below is the original Phase 2 sketch, kept for its reasoning.

### Fast layer: minutes
- Each person follows a daily schedule: sleep → (school run) → commute → work → lunch → shop / eat out → home. Seniors and stay-at-home parents shop during the day.
- Trips follow routes on the grid: walking on land and roads, driving on roads. Durations are in game minutes.
- **Purchases happen when someone arrives.** A grocery that planned 40 bags this morning sells out at 5:40 pm, and later customers really are turned away. This is the demand noise DESIGN.md left to "the future spatial layer".
- Vans make delivery trips: inputs arrive when the van does, so a late van can hold up production.
- Money still moves through `pay()`, so conservation holds every minute.
- The fast layer writes **events** ("Ada bought 1 Good meal at Le Bistro, 12:31, walked 9 min") into a day ledger.

### Slow layer: end of day (about 3 am game time), plus monthly jobs
- Reads the day's ledger: customers served and turned away, staff hours, trips and their times, deliveries.
- Runs today's economy rules: prices, wages, hiring and layoffs, entry and closure, migration, outside prices, repairs, dividends, land value, the town budget.
- Writes back what the fast layer reads tomorrow: prices, jobs, production plans, new buildings.

### Threads
One sim Web Worker runs both layers, so drawing stays smooth. The slow layer talks to the fast one only through the event queue (fast → slow) and the state it writes back (slow → fast), so it could move to its own worker later if it ever needs to.

### Speeds
Standard speed is ~8 min per day (it was 2). Faster speeds run the same full simulation and draw fewer frames. At 100 people a game year should take a few seconds of computing.

---

## 5. People and households

- **Person:** the agent that moves. Role (child / adult / senior, fixed), schedule, job, car use.
- **Household:** the economic unit. Shared budget, home, and possibly a car. **Needs, wants and attitudes belong to each person** (decided 2026-12-17).
- **Children:** eat (household portions), need a school place; without one, a parent stays home.
- **Seniors:** no job; spend their savings; shop by day; leave town when broke.
- **Age mix at ~100 people (decided): working-age heavy**, ~65 adults, ~20 children, ~15 seniors.

---

## 6. Government

### Structure
- **General fund:** property tax in; running costs out (staff wages for school, police, fire, health; road upkeep; bond interest).
- **Capital fund:** builds roads and civic buildings, financed by **bonds**. Upkeep falls on the general fund, so the "build now, maintain forever" sprawl trap appears on its own.
- **Credit rating:** set from debt service ÷ revenue and reserves; it sets the bond interest rate. Graded failure is a falling rating. What happens at the bottom (an outside emergency manager?) is open.

### Property tax
- On **building value + land value** (§7). The player sets the rate.
- Owners pay it. Landlords pass it into rent; businesses count it as a cost.

### Services
- **Roads:** built from the capital fund, maintained from the general fund.
- **School:** a building the player places (as are all civic buildings); teachers are town staff at a wage the player sets; capacity = staff × pupils per teacher.
- **Police, fire, health:** stations the player places; staff at player-set wages; capacity = staff × units per worker-day. Every resident and business needs one unit of each a day, free; if demand exceeds capacity, everyone gets the same share. An unmet need lowers wellbeing (residents) or efficiency (businesses)? *(how much, to agree)*

---

## 7. Land value *(decided; from two research passes)*

Your goals: every cell has a price, it's an asset on the owner's books, it's **emergent**, it's set by **what people pay**, cells **connected to many needs** are worth more, and **commuting** counts. Our standing rule adds that every number has one cause you can inspect.

### What the research found
- **Games** mostly use fixed formulas: SimCity's distance-to-centre and pollution, Cities: Skylines' service coverage. Those are easy to read but not emergent. The one big attempt at market-based land value, *Cities: Skylines 2* at launch, **spiralled**: land value followed what renters could pay, so richer renters raised rents with no brake. It was fixed by going back to a capped formula. The lessons: price land from **the marginal bidder** (the best alternative location), not the richest tenant; cap bonuses; move values slowly; show the cause per cell; and make sure **more supply lowers prices**.
- **Urban economics** offers a clean answer to "connected to many needs + commuting": **logsum accessibility**, the expected best utility from choosing among destinations and modes, converted into dollars. It folds in travel time, walking vs driving, gas costs and the number of choices (with diminishing returns, like our wants). It needs **no sales**, which matters because a 100-person town has very few.
- For thin markets, real assessors and research models use a **structural estimate corrected gently by whatever deals do happen**, weighted by how many there are.

### Proposed mechanism: access rent, corrected by the market
1. **Access rent for each cell** (yearly $, for each use its zone allows):
   - *Residential:* what living here saves a typical household versus the edge of town, need by need: commute (work), groceries, eating out, café, gas, school, as trips/year × (minutes × value of time + gas). Uses **real measured trip times** from the minutes clock, so slow walks and longer drives show up. Each need shows as "best option" + "choice bonus" (more alternatives nearby).
   - *Commercial:* expected footfall (from shoppers' own choice rules) × margin, minus a normal return.
   - *Industrial / agricultural:* profit here minus normal profit (smoothed). The farm rent is the floor at the edge of town.
   - A cell's rent is its **best legal use**, so zoning changes land value.
2. **Market correction:** since rents are cost-based (they already contain land value, so they can't be evidence), the evidence comes from **town lot sales**. Each lot goes by a **second-price auction among developers**, who bid what it's worth for the building they'd put up. Each sale nudges a per-zone **market multiplier**, weighted by how much evidence there is (n/(n+k)). *Fallback if this proves opaque:* lots sell at assessed value and the multiplier stays at 1. Empty homes act on **landlords' markup**, not on land value, so building more lowers rents.
3. **Capitalise:** land value = land rent ÷ (interest rate + tax rate). Building value = replacement cost − wear.
4. **Stability:** computed from yesterday's state, 30-day smoothing, a cap on daily change and on any one bonus.

**Inspector for a cell** (numbers first):
```
Land $4,180  (best use: housing)
  Farm baseline                                $600/yr
  + Commute     avg 6 min · 70% walk · $0.40 gas/day   +$700
  + Groceries   Corner Shop 3 min walk (+2 others)    +$1,400
  + Eating out / café / fuel                          +$900
  × Market 0.93  (5 rents nearby, 38% weight)
  ÷ (5% interest + 1% tax)
Building $9,000 = $11,250 to build − 20% wear
```

### What it changes
- **Rents** become cost-based + land: (upkeep + tax + a return on building and land) × a markup that responds to empty homes.
- The town owns and sells unbuilt land, so lot sales are a capital-fund income.
- Police/fire/health coverage adds a land-value term.

---

## 8. Space and zoning

- **Tiles:** land, road, water, lot. Buildings must touch a road. Footprint grows with business size.
- **The player** lays roads (capital fund), paints R / C / I / A zones, and places civic buildings (school, stations).
- **Demand meters come from the existing entry rules**, not a new formula:
  - **Residential:** open jobs with no home for a newcomer + homes that sell out (today's migration rule).
  - **Commercial:** shoppers turned away, wants nobody in town meets ("no Asian food"), long trips for basics.
  - **Industrial:** export margins and spare labour.
  - **Agricultural:** farm and woodlot margins.
- A developer builds when a zoned lot exists and its entry condition holds. Building takes time and materials: a local builder if one has room, otherwise an outside contractor at a premium.
- Shoppers' appeal gains a travel-time term, so the nearer shop wins unless the further one is clearly better. That supplies the **time budget** DESIGN.md asked for: cooking costs time, eating out saves it.

---

## 9. Vehicles

- **Speed (user, 2026-12-18, replacing the 1.5 km/h idea):** cars move at real speeds, like vans (about 30 km/h) and walkers (3.5 km/h), all through the same time acceleration (the day runs 10× faster than movement), so a van is about 8.6× a walker on screen.
- **Cars:** a household durable bought from outside (or a local dealership if one survives), with running costs in gasoline, upkeep and wear. Bought when the value of time saved on usual trips beats the daily cost (price over its life + gas + upkeep), reconsidered now and then.
- **Gas station:** an ordinary business that buys oil and sells fuel. An oil shock now reaches drivers directly.
- **Vans:** owned by businesses that need deliveries, bought from outside, burning gas. They make real trips: inputs arrive when the van does.
- **Parking (in the prototype):** homes and businesses need parking lots for their cars and vans. Parking takes land, so a car-heavy town spreads out.

---

## 10. Phased plan (order decided)

| Phase | What | Done when |
|---|---|---|
| **0. Foundations** ✓ | Git. Indexed lookups. ES modules, classes, esbuild build, readable code (§3). | Done: 120 households 48 → 8.6 ms/day; behaviour identical (fingerprint). |
| **0.5 Economy generalisation** ✓ | (a) Production lines inside businesses. (b) Business catalogue, roles, two-line café, debt-only closing, inspector by line. (c) Generic needs and products from `config/needs.jsonc` (tags and properties; one planner). | Done: a new need, product property or business type can be added from config alone (shown with a JSON-only "dessert" want). |
| **1. The map** ✓ | Grid, tiles, roads, water; Riverside laid out on lots; canvas map with pan and zoom; graph view as a second tab; the inspector opens from a tile. The economy still runs on a day clock. | Riverside drawn and clickable. |
| **2. People and the minutes clock** (stopped after 2c-4e for an audit) | 2a ✓ people in households, transport removed. 2b ✓ minutes clock, routes on roads, walking; speeds, inside counts, lunch. 2c-1 ✓ whole units, needs per person, bedrooms, parts removed, homes on rent + bills, cheapest-first planner, tabbed cards, service diamonds. 2c-2 ✓ one scheduler for the traffic, fast, slow and tendency clocks; production through opening hours (lazy); buying on each visit at its fast step; slow decisions at each agent's own minute; 2c-3 ✓ every person decides at the fast steps (next time to think; woken by arrivals), each household plans its morning at its own fast step, purchases settle at the decision, request-driven traffic with capacity (space + service rate), check before leaving and queues, travel satisfaction and switching, groceries in a pantry, walks to the road out, no unseen visits and no 03:00 jump; 2c-3b ✓ one shared inventory for output stock, input stock and pantries, one row per quality on the cards, old stock sold first at its old quality and price; **2c-4a** a ~120-person benchmark town (Tiny out of the guardrails), personal grocery stockpiling, all stock thrown away on a change of quality, event-triggered reviews; **2c-4b** goods travel with haulage vans, input cover per line, delivery satisfaction, traffic cap; 2c-4c behaviour in config (plus: no usual suppliers, imports' lead time): generic stockpiling for anything that meets a need (`pantry.js` goes), people's routines and movement rules in JSONC; 2c-4d every building type its own data file, condition per unit; 2c-4c ✓; 2c-4d ✓ (building files in `config/buildings/`, condition per flat); 2c-4e ✓ the balance step: simpler shared cover rule, lines start stocked, shopper/fits-nowhere in config, outside landlords' monthly neglect tied to the world market, a stronger decay mark, the energy rebalance, the slightly more forgiving levers, Millbrook to ~120 people with local makers, sleeping rough until the money runs out; **deferred pending your audit (2026-12-18):** 2c-5 each place's shared busy-times picture, flexible errands drawn towards quieter times, the planner using walk + expected wait; **2b-ii** Web Worker when the load calls for it; **2d** person/household cards, night tint, polish. See `docs/phase-2-people.md` "Build order". | A watchable day; economic results close to today's (checked with `npm run balance`, 24 seeds for decisions). |
| **3. Government** | General/capital funds, bonds, credit rating; property tax (building value first); roads cost money; school, police, fire, health as staffed civic buildings with player-set wages. | A town budget that balances or doesn't, for visible reasons. |
| **4. Zoning and growth** | R/C/I/A zones; demand meters; developers; builders (local or outside); footprints by size. | The town grows without you placing businesses. |
| **5. Land value** | Access rent, auctions, market multiplier, capitalisation; land on the tax roll and on businesses' books; market rents. | Every cell has a price you can explain. |
| **6. Vehicles** | Cars, gas station, mode choice; parking lots; business vans and delivery trips. | Oil prices reach drivers; deliveries can be late. |
| **7. Village life** | Children and school places; seniors on savings; mom-and-pop owners as employee #1; dividends. | A ~100-person village holds together for 5+ years. |
| **= Playable prototype** | | |
| Later | Politics as the town grows, lifecycle (ageing, births, deaths), education and job roles, real fires, crime and illness, buses. | |

---

## 11. Open questions

- **Housing / energy rebalance:** building files done in 2c-4d; the numbers are set in 2c-4e (see §1).

- **Unify upgrades (user, 2026-12-17; a note for the future, not now):** a business changing quality is its way to upgrade, as in Cities: Skylines / SimCity, much as people upgrade by gaining more needs. The two kinds of upgrade will need to be one mechanism; design that when owners start deciding upgrades themselves (Phase 4 or later).

Further questions will come up phase by phase. I'll ask before choosing any mechanic not settled here.
