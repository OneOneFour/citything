# Phase 2: people, the minutes clock and traffic

Status: **approved 2026-12-17.** Built from your Phase 2 answers (ROADMAP §1); the open questions are answered at the end.

## What changes, in one paragraph

Households become 1–2 **adults** who walk the roads in game minutes: to work for their line's opening hours, to their usual café or diner, and to the shops, carrying their shopping home. Businesses make things **through their opening hours** from inputs on hand, keep **storable goods up to a cap**, and receive inputs by **haulage vans** that the seller sends along the roads (the outside world's vans come in from the road out). Purchases happen **when someone arrives**, so a shop really runs out at 5:40 pm. Every economic decision (prices, wages, hiring, entry, migration) still happens **once a day on the day's totals**, so a shut shop at night never looks like it's losing money.

## 1. Time

- **One tick = one game minute.** At standard speed a game day takes **8 real minutes** (3 game minutes a second; was 2 minutes, changed 2026-12-17; `clock.standardMinutesPerSecond`). Faster speeds run the same simulation and draw fewer frames.
- **The day:** 00:00–24:00. At **03:00** the day rolls over (bookkeeping only: the day's totals, averages, history, the money check; then wages, rent, utilities and plans). Since 2c-2 the slow decisions run at each agent's own minute through the day, on the last full day's totals and the 30-day averages (§10b).
- **The Web Worker:** the simulation runs off the page's thread. Each frame the page gets a small snapshot (the clock, and where every person and van is), plus the full detail of whatever card is open.

## 2. People and households

- **Person** (a new kind of node): their household, their job (a production line), where they are, what they're doing and what they're carrying. In Phase 2 everyone is an adult; children and seniors come with the school in Phase 3.
- **Household:** 1 or 2 adults, drawn from a mix in `needs.jsonc` (45% single, 55% couple). It shares one budget, one home, one stock of groceries, and its attitudes and wants. Its income is the sum of its members' wages.
- **Jobs belong to people.** In a couple, both adults can work. A household leaves town (under today's rules) only when nobody in it has a job.
- **Starting towns:** each listed household becomes a single or a couple. The listed job goes to the first adult, and any second adult starts out looking for work.

## 3. A day

- **06:00, the household plans** with today's planner, now allowing for the groceries already at home. It decides who eats out where, and what groceries to buy to keep the home stocked.
- **Working adults** walk to work in time for their line's opening, work until closing, take lunch at their usual place at a time spread across 11:30–14:00 (each person their own), ~30 minutes at the table, their line a worker short meanwhile, and walk home. Coffee is bought on the way to work.
- **Adults without a job** do the household's grocery run during the day and eat out at their usual places.
- **After work,** one adult does any grocery run that's still needed.
- **Shopping on arrival:** a line sells only while it's open and only what it has: meals made so far today, or storable goods in stock. Otherwise the customer is turned away, which counts as "sold out".
  - Meals and coffee are eaten on the spot.
  - Groceries are carried home, up to the good's **carry** amount per trip, and stored up to the home's cap. Cooking at home uses them up.
- **Imports:** a household can walk to the road out (the map edge) to buy outside goods. It's a long walk, so it's rare.
- **Needs are scored at the end of the day** from what was actually eaten and used, as today.

## 4. Walking and routes

- **People walk on roads at ~5 km/h:** a 10 m tile takes ~7 game seconds, so the village is ~5 minutes across and the road out ~10 minutes. (roads only for now)
- **Routes** run along the road grid from a building's road-side entrance to another's. They're cached, since the road network rarely changes.

## 5. Production through opening hours

- **Each line has opening hours** in the catalogue *(proposed defaults below)*. Its staff are present for those hours.
- **While open and staffed, it makes things at a steady rate:** staff present × efficiency ÷ worker-days per unit, spread over its hours. It's limited by the inputs on hand and by its output cap and storage cap.
- **Services can't be stored** (meals, coffee, power, water). Kitchens and coffee bars still plan each morning how much to make (today's newsvendor rule), make it through the day, and waste what's left at closing.
- **Storable goods** (produce, groceries, timber, furniture, parts, oil) are kept up to the building's **storage cap** (fixed units per building, in the catalogue) and sold from stock.
- **Ordering inputs:** each morning a line orders what its plan needs, less what it has, up to its caps, from its usual cheapest sources (today's rule). The seller sends a van when it has the goods, and payment is on delivery. A late van means a slow morning.
- **Power and water** arrive through the network, instantly, as today.

## 5b. Whole units (user, 2026-12-17)

- **Goods are bought, sold and made in whole units only.** Nobody buys 0.0043 of a meal any more.
- **Storable goods:** whatever is left over after a purchase or a day's production is kept as stock (up to the cap) for tomorrow. Part of a unit's work on a storable good carries over too.
- **Services** (meals, coffee, power, water) can't be kept. A buyer who needs 1.5 units buys 2. A business rounds up **per day**: a kitchen that makes one meal still buys a whole unit of power that day. A service's part-made unit is lost and shows as waste.
- **What's wanted on a given day is a whole number.** A need's amount can be a fractional **rate**; each day the whole part is always wanted, and the fraction is a **fresh chance that day**. Coffee at 1.3 cups a day means 1 cup every day plus a 30% chance of a second. A weekly rate is spread over the days: 0.5 French meals a week is a 0.5 ÷ 7 ≈ 7% chance each day of wanting one (2 a week is 2 ÷ 7 ≈ 29% a day). So averages match the rate, units stay consistent with each need's period, and nobody buys part of a meal. (Correction 2026-12-17: this replaces "drawn once per person".)

## 6. Vans

- **The seller sends a van for each delivery.** Town businesses send them from their lot; the outside world sends them from the road out.
- **They drive the roads at ~30 km/h, free and with unlimited load,** until real vehicles and fuel (Phase 6). A van vanishes when it arrives.

## 7. Removed or changed

- **The transport need and trips are gone,** and transport leaves the recipes: walking and vans replace it. **The bus company leaves the catalogue and the starting towns** (buses can come back with cars).
- **Stock is allowed for storable goods, up to caps.** This replaces "no stockpiles".
- **The "trip out of town" for groceries** becomes a real walk to the road out.

## 8. The economy's daily clock

The day's ledger feeds yesterday's totals into the slow layer at 03:00: served and turned away, made and wasted, wages, sales, deliveries. Prices, wages, hiring, entry, closing and migration use those totals and the 30-day averages, as today.

## 9. The map and the card

- **On the map:**
  - people are small figures walking the roads, coloured by what they're doing (to work, working, shopping, eating, home);
  - vans are small vehicles;
  - the top bar shows the clock;
  - a gentle evening and night tint.
- **Click a person** to open their card: household, job, where they're going and why. A household's card lists its members, and a business's card shows who's in right now.

## 10. Engines and code

- **The new `src/engine/traffic/`:** people's schedules, routes, movement, vans and arrivals. It reads the world (roads and lots) and reports arrivals and purchases to the economy as events.
- **The economy** keeps planning, prices and the daily decisions, and gains production through the day, stock, and orders and deliveries.
- **The world** gains road routing and building entrances.
- **Checks:**
  - money is conserved every tick;
  - the same seed gives the same result (a new determinism hash replaces the old fingerprint, since behaviour changes a lot);
  - the scenarios run for two years with towns staying alive;
  - the page smoke test also checks that people move.

## 10b. Four clocks and scale (user, 2026-12-17)

The user's model, which replaces "one batch at 03:00" for everything but the slow decisions:

| Clock | Runs | Does |
|---|---|---|
| **Graphics** | every frame (~60 FPS, wall time) | draws; never changes state |
| **Traffic** | every game minute (`trafficStepMinutes` 1) | holds everything moving; takes "move person P to B" / "send this van" requests, spawns agents, reports **arrivals**. With `maxTrafficAgents` set and full, new trips **wait to set off** (user: the cap may affect the economy). |
| **Fast economy** | every 30 game minutes (`fastEconomyStepMinutes` 30), plus instantly on arrivals | **every person decides at every fast step** from their own needs (go eat, go shopping, go home); lines make things through their hours; buying on arrival; orders for vans; policy (taxes, Phase 3); the day's totals |
| **Slow economy** | once a day per household / business, each at **its own time of day** (from its id), not all at 03:00 | prices, wages, hiring and layoffs, openings and closings; jobs, homes, leaving (so at most one job or home change a day) |
| **Tendencies** | about weekly, staggered (`tendenciesEveryDays` 7) | attitudes and culture drift |

Scale target: well over 1,000 people soon, up to ~100,000 later (maybe beyond JS). So the cost of a step follows **what happens**, not population × steps:
- each person keeps a **next time to think** (end of shift, getting hungry, groceries running out) and sleeps until then, rounded to the next fast step; an arrival wakes them at once;
- production is worked out lazily (output is a function of time, settled when someone buys);
- slow work is spread over the day, so nothing stops to wait for "all the economy";
- everything runs on game time, so the result is the same at any speed or frame rate;
- path: plain JS + a Web Worker for 1–5k; typed arrays, a spatial grid and coarser routing for 10k–100k; the worker interface (events in, snapshots out) is where the core could later move to another language. Synthetic 1k / 5k / 10k towns get measured in 2c.

## 10c. Capacity, queues and learned timing (user, 2026-12-17)

- **The economy decides what is bought; traffic only decides how and when.** At each fast step it is already settled who is going to buy what, and where (and the day's totals drive prices as now: a business wanted more than it can make still raises its price). Getting there is the traffic's job: the person keeps trying until they're served.
- **Capacity per line:** **space** (seats or counter room, a number per line in the catalogue) and a **service rate** (staff present x efficiency / minutes per customer). Either can make a place full.
- **Full: check before leaving.** A person asks before setting off; if the place is full they wait at home and try again a bit later. Only a real stock-out (or closing before they get in) turns them away economically.
- **Travel satisfaction:** a long wait or a long trip makes it very low, which gives a high chance of switching to another business. Rushes never move prices or wages; they only move people.
- **Learned timing (2c-5):** each person keeps a preferred time for each activity, nudged on their slow step by how the trip went; each place builds a "busy times" picture that spreads slowly (word of mouth), so knowledge diffuses. Small steps, few updaters a day and personal noise keep the rush from just moving back and forth (the El Farol problem).
- **Cadence:** prices and wages stay daily on whole-day totals; people re-plan several times a day (waking, midday, after work, evening) through the "sleep until something changes" fast step.
- **Where:** capacity, queues and travel satisfaction in **2c-3** with buying on arrival; learned timing and busy-times knowledge in a new **2c-5** after vans.

## 10d. After 2c-2 (user, 2026-12-17)

- **The economy settles; traffic shows.** When a person decides (at a fast step) to eat or shop, the economy settles that sale then and there, against what the business has available at that step (what it has made so far, or its day's plan for kitchens and coffee bars, which serve up to what they planned and staffed). When the person physically gets there is the traffic's business: it only affects travel satisfaction. So "cook to order vs make steadily" isn't an economic question.
- **Staff out at lunch don't slow a line or its queue.** The service rate uses the line's staff, not who is at the counter that minute.
- **Until 2c-3:** visits that fit no trip still buy, unseen; the 03:00 "jump" for very early shifts is accepted. 2c-3 removes both, since people decide their own trips at fast steps. (Done in 2c-3.)

## 11. Defaults (approved; tune later in config)

| Line | Opening hours | Storage cap |
|---|---|---|
| Café kitchen / coffee bar | 07–15 / 07–12 | services: none |
| Diner, bistro, noodle kitchen | 11–22 | none |
| Grocery | 08–20 | 300 bags, 300 baskets |
| Farm fields | 06–14 | 600 baskets |
| Logging crew | 07–15 | 300 logs |
| Workshop bench | 08–16 | 50 logs, 20 pieces |
| Power, water plants | 09–17 staffed (supply is continuous) | none |
| Homes | – | house 20 bags · small flats 15 each · block 12 each |

## Answers (2026-12-17)

1. Household mix 45% single / 55% couple: yes.
2. Opening hours and storage caps above: yes, tune later in config.
3. Walk on roads only: yes.
4. Lunch: each person at their own time across 11:30–14:00, ~30 minutes.
5. Vans vanish on arrival.
6. The bus company leaves the catalogue and the starting towns.
7. Evening and night tint: yes.

## Build order

- **2a. Done.** Remove transport (the need, the recipes' trips, the bus company). People as nodes: households of 1–2 adults, jobs per person. The economy still runs in daily batches.
  - Built: `Person` nodes (kind `person`) with their own traits and job; households with `members`, drawn from `households.mix`; traits combine per household (`combine`: portions and meals out summed, value of money averaged); income = members' wages; a household is out of work when nobody in it works. The bus company's workers moved to the grocery and diner. Shopping out of town is free to get to until 2c.
  - People hold no cash (wages go to the household); job decisions go in the household's log under the person's name; a person's link opens their household's card until 2d. Coffee, power and water stay one amount per household for now.
- **2b. Done.** The traffic engine and the clock: schedules, routes on roads, people walking; people and the clock appear on the map. Purchases still settle in the daily batch.
  - Built: `town.clock` (game minutes) and `advanceMinutes()` (`src/engine/clock.js`), which runs the unchanged `step()` at 03:00 and then plans the day; opening hours per line in the catalogue; entrances and cached routes in `world/routes.js`; schedules (`traffic/schedule.js`) and positions for any minute (`traffic/movement.js`), worked out rather than ticked; on the page, the clock, speeds 1× (a day in 2 minutes), 4×, 16×, 60× and Fast, walkers coloured by activity, hover and click, and "In now" on business cards. The economy's fingerprint is unchanged, and `tests/traffic.js` checks the clock runs the same economy as `step()`.
  - Places come from what the household actually bought that day (`usedMost`): no meal bought out means no lunch trip, and adults without work don't make a coffee trip. Nobody walks to the road out yet (2c).
  - The Web Worker is not in yet: at Riverside a frame costs well under 1 ms of script at 1× and 60×, and Fast runs a few hundred days a second, so the sim can stay on the page's thread until 2c adds purchases on arrival and vans.
- **2b follow-ups (done):** the 1× rate is a setting (`traffic.standardMinutesPerSecond`, default 12 game minutes a real second) with ⅛× and ½× buttons to watch people walk; a small count on each building of the people inside; lunch for anyone whose shift runs across noon and lasts at least 4 hours (`traffic.lunch.minShiftHours`).
- **Timing, tabs and diamonds (user, 2026-12-17, done or in progress):** a day takes 8 real minutes at 1× (`standardMinutesPerSecond` 3); people walk 0.35 km/h on purpose (1.5 still felt 4-5× too fast) so they can be followed at 1×, and a lunch trip that doesn't fit the break is skipped. Every card gets tabs (a business: Overview, Workers + Visitors, Production, Finances, Store / Stockpile). Services (power, water, meals, coffee: used when bought, never stored or carried) carry `"service": true` and are drawn as diamonds, goods as circles. Still open: a hybrid clock (each visible day settling several economic days); the user is thinking about it.
- **2b-ii.** The sim moves into a Web Worker with snapshots, when 2c's load calls for it (2b's measurements: not needed yet).
- **2c.** The economy through the day: production through opening hours, storage caps, orders and vans, purchases on arrival, groceries at home, walks to the road out, staggered lunch, **in whole units** (§5b). Added by the user on 2026-12-17:
  - **Needs belong to people.** Households stay the economic unit (one purse, one decision), but each person has their own personal needs and wants (food, meals out, coffee, ...) from their own traits; home needs (shelter, power, water) stay per home. The household spends to raise its members' total wellbeing, and the card shows which person went without.
  - **Plans cope with slow walking:** leave early enough to arrive on time; a skipped lunch is made up by eating twice after work.
  - **Bedrooms per home.** Each home has 1–3 bedrooms set by its building type in config; households look for enough bedrooms (a couple can share one for now; families later need more). Power and water a day = bedrooms × a per-quality amount (e.g. Poor 0.7, Standard 1, Good 1.3, Enhanced 1.6), billed in whole units; rent scales with bedrooms.
  - **Rounding shows as waste.** When a whole-unit bill rounds up (1.8 power billed 2), the input chip's bar fills to the share used (90%) and the efficiency breakdown gets a rounding-loss row.
  - **Parts go.** The good is removed: the water works makes water from power and labour, and home upkeep becomes a plain cash cost by quality.
  - **2c-1 decisions (user, 2026-12-17):**
    - Short money: **round-robin** (everyone's 1st portion, then everyone's 2nd); the card says who missed what.
    - **Finer power and water units: 1 old unit = 5 new.** Homes use, per bedroom a day, **Poor 3, Standard 5, Good 7, Enhanced 10** (by current quality), **rounded up every day** (whole numbers already). Bedrooms: **house 3, small flats 2, block 1**, at these full amounts (big homes cost more to run). The scale and amounts are meant to be retuned later: noted in config.
    - Businesses: **one meter per building**; the lines' use is added up, rounded up once a day, and split between lines by use.
    - **Attitudes and unlocks are fully personal** (each person draws their own).
    - **Rent is whole nights, and no debt for it.** A household that can't pay a whole night pays nothing and gets no night (sleeps rough). Debt for rent was considered and dropped (user, 2026-12-17): households leaving town in debt would break money conservation.
    - Must-meet portions: after part C the user chose **one sweep**: cover every portion at the cheapest option first, then upgrade (replacing the earlier "leave it"). Nobody splurges on a meal out and then goes short.
    - Claude's defaults (not asked): storable leftovers carry over already in 2c-1 with §11's caps; upkeep and build costs = a base + per bedroom; rounding waste is a visible row in unit cost; wellbeing and work speed per person (the household's = the mean); groceries planned per person now, a shared pantry with 2c's groceries at home; a person's living share = their own cheapest diet + an equal share of home costs; the water works just drops parts; a weekly want missed today doesn't carry over; cash upkeep = today's parts cost in fixed dollars.
  - **2c-1. Done** (parts A, B and C; everything still settles in the 03:00 daily batch; buying through the day is next).
    - Built (A): a balance report (`npm run balance`); parts removed (cash upkeep, water from power and labour); bedrooms per home type; power and water units 5× finer; homes chosen on rent + bills.
    - Built (B): needs per person (`"for": "person"` / `"home"`), personal attitudes and unlocks, the round-robin planner, `shopping.wentWithout`.
    - Built (C, whole units): each person draws today's wants in whole units once a day from their rates (`drawTodaysWants`, cached on the person as `wantsToday`; shares trimmed to their base; the weekly records are gone); households buy whole units, rounding a partly affordable slot down; rent is a whole night or none; homes buy whole units of power and water; lines make whole units (`capWork` → `capT`), a storable good's unfinished unit carrying over (`progress`) and a service's part-made unit lost (`partLostT`); materials and oil bought in whole units with leftovers kept as input stock (`inputStock`); one power and water meter per building (`meterUse`, `billMeter`, `splitMeterBills`); storage caps per line in the catalogue (§11's, plus 10 baskets for kitchens and 10 barrels for the power plant), unsold storable output kept up to them (`stock`); the grocery makes to a target stock (`planStockedProduction`, `stock.cover` 0.95); exporters keep no stock of their own output; unit cost's `rounding` part (30-day billed ÷ used); the Production tab's billed chips and rounding-loss row, and the Store / Stockpile tab's stock against caps. `tests/units.js` checks it.
    - Estimates of what a new business would sell (`shopDemandAt`) use the day's drawn wants, not the rates: the planner values a want at its amount, so a rate like 0.07 French meals a day would make one French meal look worth a fourteenth of what it is to someone who wants one today.
  - **2c-2. Done** (the clocks, production through opening hours, buying on visits).
    - Built: one scheduler in `clock.js` runs every whole minute in a fixed order (traffic step, fast step, rollover, slow reviews, tendencies), so a day at once, a minute at a time or odd chunks give the same town; the numbers are in a new `clock` section of `settings.jsonc` (`standardMinutesPerSecond`, `rolloverAtHour` (was `traffic.economyAtHour`), `trafficStepMinutes` 1, `fastEconomyStepMinutes` 30, `tendenciesEveryDays` 7, `pageStartsAtHour`). The rollover at 03:00 closes the day (`finishDay`) and opens the next (`startDay`); `step()` now runs the clock to the end of the day being lived.
    - Production through the hours, worked out lazily (`economy/making.js`): steady work over the opening hours up to the day's target; a grocery's stock fills as it makes and empties as it sells, so it can run out; kitchens and coffee bars cook to order up to their morning plan; B2B, exports and utilities still settle once a day at the rollover.
    - Households plan at the rollover; the plan is grouped into visits (`economy/visits.js`: each person's meals and cups at their place, one grocery run); the traffic plan walks people to those places and the clock tells the economy when each visit happens (`firstStayAt`), or the place's middle hour, unseen, if no trip fits; each visit is bought at the fast step it falls in, against what the place has then; a shortfall replans there and then. Rent and utilities settle at the rollover.
    - Slow reviews at each agent's own minute (`slowMinuteOf`, from its id), the town's own minute for repairs, newcomers and new businesses, none on the first day; the outside culture's drift weekly as a tendency (scaled to the same pace).
    - Walks: a worker leaves as early as the walk needs (the day's first trip may start before the rollover; the person appears part-way along at 03:00); a lunch trip that doesn't fit the break becomes a meal after work, twice as long.
    - The card: today so far (made of its target, sold, turned away, in stock now) next to the last full day (`line.lastDay`, `town.lastDayGoods`, `town.lastDayTransfers`). Tests: `tests/clock.js` (lazy making vs minute-by-minute, running out, visits at their step, slow minutes); `tests/traffic.js` checks any chunking gives the same town; the smoke test watches a grocery's stock at ⅛×; `tests/big-town.js` measures a synthetic ~1,000-person town.
    - Over 24 seeds the economy stays close to before 2c-2 (households +4% / −6%, median wage −3% / +3%, out of work 4–5%, poorest quarter's food within 2.5 points, closures 1.2–1.3×).
    - Open questions for the user are listed in the 2c-2 report (kitchens cooking to order vs at a steady rate; unseen visits; staff present at lunch).
  - **2c-3. Done** (people decide; the economy settles at the decision; traffic on request).
    - Built: the precomputed day (`traffic/schedule.js`) and the visits (`economy/visits.js`) are gone. Each household plans its shopping in the morning at a fast step of its own (`morningPlanMinute`: an hour before its first worker sets off, or between 06:00 and 08:00 by its id), not at the rollover; then **each person decides** (`economy/people.js`): they keep a next time to think (rounded down to a fast step, so they can set off at the minute they need) and are woken by arrivals and ends of stays. A worker sets off as early as the walk needs (from the evening before, so an early shift can start walking before the rollover: no jump); coffee on the way when the bar is open then (allowing for a queue), else after work, else a break; lunch in the lunch window if it fits the break, else twice as long after work, else a long lunch break; anything else that fits neither before nor after work is a break of at most 90 minutes (not in a shift's first half hour); anything that fits nowhere today is given up ("no time") and the household plans again without it.
    - **The economy settles at the decision** (`economy/errands.js`): the basket becomes errands (each person's meals and cups per place; one grocery run per place for the shopper: an adult without work, else the worker who finishes first); an errand is bought when its person decides to go, against what the place has then (a shop sells to someone deciding to come from before it opens until it shuts); a sell-out turns them away there and then (unmet demand, as before) and the household plans again; bought from two places, the errand becomes two trips.
    - **Traffic on request** (`traffic/trips.js`): the economy pushes trip requests (`town.tripRequests`), the clock passes them on, and traffic reports `arrived` and `finished` events back; positions come from each person's latest trip (route + set-off minute). **Capacity:** each line customers walk to has `space` and `minutesPerCustomer` in the catalogue (diner 12 · 5, café kitchen 8 · 4, coffee bar 4 · 2, bistro 10 · 6, noodle bar 8 · 4, grocery 8 · 3); service rate = staff × efficiency ÷ minutes a customer (all staff, even while one is out). **Check before leaving:** full = no room for their stay, or a queue over 10 minutes on arrival; they wait where they are and ask again every 10 minutes (after 4 hours they go anyway). Queues are served in turn at the service rate. `maxTrafficAgents` is a setting for 2c-4, not used yet.
    - **Travel satisfaction** (`tripSatisfaction` in `choice.js`): each trip = e^(−wait ÷ 30) × e^(−(walk − 30) ÷ 120); each person's figure moves a fifth of the way with each trip and makes up 20% of their contentment; each household keeps one per place it goes to, which lowers that place's appeal (weight 2; a place not yet visited is judged on the walk from home); when a usual place's figure is under 0.5 the household reconsiders where it goes with a 30% chance a day. Rushes never touch prices or wages.
    - **The pantry** (`economy/pantry.js`): groceries are kept at home up to the home type's cap (house 20, small flats 15, block 12); the morning plan's home cooking is set aside from the pantry first, and cooked (taken out) at the rollover; the shopper goes when what's left after today would be under a day's cooking, buying today's shortfall and filling the pantry as far as the cash allows (a top-up the shop can't sell isn't counted as turned away). New households start 40-100% full. **The road out:** groceries from out of town are a real walk to the map's edge; the planner adds a time cost to each bag (the walk there and back × hourly income × 0.5, shared over a full pantry; at 1 the poorest lost their cheap Poor bags from out of town, at 0 one grocery run in seven was a walk to the road out).
    - The card: each line's room (in, queueing, waiting for room, service rate) and who is waiting elsewhere; each person's travel satisfaction, last trip and errands still to go; the household's pantry; "queueing" and "waiting at home: the Diner is full" in plain words. All the numbers and How it works describe it.
    - Tests: `tests/people.js` (a full place makes someone wait at home and retry, and spoils the trip; a sold-out kitchen turns them away at the decision with no walk, and the household plans again; staff out at lunch don't change the service rate; pantries never pass their caps and are cooked from; every bought errand gets a trip; farms opening at 04:00 have their far workers set off before the 03:00 rollover, in by the opening with no jump); `tests/traffic.js` checks positions as the clock moves and workers in by their opening (8 of ~4,000 worker-openings late over 120 days, from queues).
    - Speed (1,000-person town, `tests/big-town.js`): the rollover 46 → ~20 ms (the morning plans now run at the fast steps, spread over the morning); a fast step 1.6 ms on average, the busiest ~10–20 ms (the morning plans, or the lunch rush's decisions); a whole day ~120 ms (was ~106). Riverside ~4 ms a day, Tiny ~2 ms.
    - Over 24 seeds (day 720): Riverside households 29.5 → 29.4, median wage $67.8 → $70.2, out of work 4.1% → 5.8% of people, closures 4.7 → 4.4, poorest quarter's food 93.5% → 91.0%; Tiny households 17.0 → 19.0 (+12%, past the ±10% guardrail: its grocery now stays open in all 24 seeds, where before it was open in 7 and the rest bought cheap imports for free), median wage $84.2 → $82.1, out of work 5.4% → 3.6%, closures 4.8 → 2.7, poorest quarter's food 95.7% → 91.1% (the poorest pay a local Standard bag's price rather than walk hours for a Poor one, and are squeezed by bills: see the housing/energy rebalance in ROADMAP §11).
    - The user's answers (2026-12-17): the road out stays at half its walking time; every trip counts in travel satisfaction, commutes included; buying before a place opens is fine; Tiny leaves the guardrails (still playable) for a new ~120-person benchmark town; the pantry is filled to the shopper's own stockpiling preference, not to its cap (see 2c-4).
- **2c-3b. One shared inventory. Done** (user, 2026-12-17). A line's output stock (`line.stock`), its input stock (`line.inputStock`) and a household's pantry (`household.pantry`) all keep whole units by good and quality up to a cap, so they use one module (add, take with the planned quality first, totals, trim to a cap recording waste, a list by quality). Only the household's own rules (when to restock, cooking each night) stay apart. Cards show one row per quality, with its chip, and the good's total against its cap. Stock keeps the quality it was made at: if a line changes quality, its old stock is sold first, at its old quality and price.
  - Built: `economy/inventory.js` holds goods by good and quality (`'good|quality'` keys) with `addUnits`, `setUnits`, `removeUnits` (one quality), `pickUnits` / `takeUnits` (the planned quality first, then the others best first if allowed, leaving what's spoken for), `unitsHeld`, `goodTotal`, `inventoryTotal`, `trimGoodToCap` (a cap per good: business storage), `trimToTotalCap` (one cap: a pantry, leaving what's set aside), `dropEmpty`, `goodsHeld` and `listByQuality`. A line's output stock is now `line.outputStock` (an inventory; was `line.stock`), and every line starts with empty stores. `pantry.js` keeps only the household's rules (cap, restock, set aside, cook, first groceries). Input stock may hold part of a unit, as before. Cards: one row per quality with its chip under the good's total against its cap, on the Store / Stockpile tab (output and inputs) and the household's Overview (its pantry, and what's set aside for tonight).
  - Old stock: `changeQuality(town, business, quality)` (also `actions.changeQuality`, a debug action: no player action or upgrade changes a business's quality yet) settles each line's making, notes the price its stock had (`line.oldStockPrices`), moves on to the new quality and a new opening price. The old stock keeps its quality; a shop offers it as an option of its own (`oldStock`, at the old quality and price, from that shop only) until it's gone; an exporter sends it abroad at its quality's world price at the next rollover. Its sales count as `oldStockSoldT`, not as served, so the forecast for the new quality isn't moved. Old stock takes room under the storage cap until it's sold.
  - The fingerprint is identical (no scenario changes a business's quality). Tests: `tests/inventory.js` (the module on its own, whole units through a run, old stock sold first at its old price and then gone, an evening change adding up through the rollover, an exporter's old stock sent abroad).
- **2c-4a.** Built in parallel with 2c-4b:
  - **A benchmark town of about 120 people** (~60 households, a fuller set of businesses; the agent designs it and the user reviews the list), added as a starting town; `tests/balance.js` and the guardrails run on Riverside and it; Tiny stays playable but leaves the guardrails.
  - **Personal grocery stockpiling:** each person has a preference for how many days of food to keep at home, drawn evenly from 1 to 4; it rises by about half a day when they find the grocery sold out or someone in the household goes without food, and drifts back about 0.1 day a week while the shop always has stock; the shopper's own preference sets the run's target, subject to money and the pantry cap.
  - **A change of quality throws away all the business's stock**, output and input (recorded as waste), a cost of the upgrade; this replaces 2c-3b's old stock sold first.
  - **Event-triggered reviews** (ROADMAP §1): a home lost or freed, a business closing, a job or business opening, a big price (±20% since the household chose the place) or quality jump make only the agents affected review the relevant decision at once, in a fixed order, once per agent per event, with no cascades; prices and wages stay on daily totals; the daily review stays as a backstop.
  - **Built:** **Millbrook** (`config/town.jsonc`): 72 households in 86 homes (six blocks, six small flats, fourteen houses; Poor to Enhanced, rented and owned), two power and two water plants, three logging camps, three workshops, four farms, two groceries (Standard, Poor), a diner, a café and a noodle bar; it settles at about 62 households and 98 people (not the ~120 aimed at: more people need more export jobs, see the 2c-4a report). `tests/balance.js` runs Riverside and Millbrook by default (`towns` is a 5th argument, so Tiny can still be run by name) and reports households sleeping rough. **Stockpiling** (`pantry.js`, `settings.jsonc pantry.stockpile`): each person's `stockpileDays` is drawn from 1 to 4 from their id and the town's seed (not the town's random numbers, so no other draw moved); a run tops the pantry up until what's free after tonight's cooking reaches the shopper's days × today's home cooking (at least a unit a day), never past the cap; +0.5 day (once a day) when the shopper finds the usual grocery sold out on a run or top-up, or anyone at home goes without food (any reason); −0.1 day at the person's weekly tendency after 7 days without a rise; shown on the person's row and the pantry note. **A change of quality** (`changeQuality`) settles making and throws away all output and input stock (`line.qualityChangeLoss`, shown on the Store / Stockpile tab for 30 days, and in the business's decisions); the old-stock machinery and its tests are gone. **Events** (`economy/events.js`): `town.events` is filled as things happen and drained at the start of the next fast step (`handleEvents`), in order; triggers are `closeBusiness`, `openBusiness` and a reopened logging camp, a line hiring (or hiring again or reopening), someone quitting, leaving for another job or leaving town, a household moving out, new homes built, a home demolished (new: `demolishHome`, `actions.demolish`, a debug button on home cards), each shop line's daily price, and `changeQuality`. Event job looks skip the daily `jobFindChance`; a freed flat is offered to households that can't afford their home or noted it while full (`wantsToMoveTo`); a lost home's residents move to the best affordable free home or leave town; a regular's chosen price is `household.usualPrice` (set when it picks a place). `tests/events.js` (in `npm test`) checks each trigger, once per agent per event, no cascades and chunking. Also fixed: a closed business that disappears hands over money that reached it after closing. Over 24 seeds (101–124, day 720), before → after: Riverside households 29.4 → 28.0, median wage $70.2 → $73.0, out of work 5.8% → 4.3%, closures 4.4 → 4.0, poorest quarter's food 91.0% → 96.6%; every scenario within the guardrails, money check OK. Millbrook (no before): 62.6 households, 97.6 people, out of work 3.3%, closures 5.3, food 99.4%, 0.1% sleeping rough; every scenario alive (fewest 48 households, in the timber crash). Big town (~1,000 people): ~6.1 days a second (165 ms a day), rollover ~25–33 ms, fast step 2.4–2.6 ms on average, the busiest 12–18 ms (before: 6.0–6.5, 154–166 ms, 24–27 ms, 1.9–2.2 ms, 22–28 ms).
- **2c-4b.** Built in parallel with 2c-4a:
  - **Goods travel with haulage vans** (ROADMAP §1 'Vans and upgrades'): the order is paid when placed; the seller's van leaves once it has the goods and drives about 30 km/h (free, no load limit); the buyer can use them only once the van arrives; vans run between town businesses and to and from the road out; power and water stay on the network.
  - **Input cover per line:** a days-of-inputs target drawn from 1 to 3, up about half a day after a stall or a late or short van, drifting down while deliveries are reliable; capped by storage and cash.
  - **Delivery satisfaction:** each delivery scores by its lateness and the share of the order that came; under 0.5, a 30% daily chance of switching to the next best supplier, imports included.
  - **The traffic cap** (`maxTrafficAgents`): past it, trips wait to set off.
- **2c-4c. Behaviour in config** (user, 2026-12-17). Agents' brains are generic code driven by JSONC: stockpiling becomes one generic household rule for anything that meets a need, its settings in config, and `pantry.js` goes (merging the days-of-cover rule with businesses' input cover where it is the same rule); people's daily routine and movement rules (work, lunch windows, errands, breaks, retries, waits) move into a JSONC behaviour config.
- **2c-4d. Building data files and the housing/energy rebalance** (user, 2026-12-17; in parallel with 2c-4c). Every building type, homes and businesses, gets its own JSONC data file with its numbers written out (footprint, icon, units with bedrooms, pantry, power and water a day per quality; businesses' catalogue entries); quality stays per placed building. Condition and decay are per unit: the built quality comes from the config per placed building, but each flat keeps its own condition, upkeep is paid per unit, and neglected flats decay and drop a level individually; repairs, power and water, appeal and rent follow each unit's current quality. The numbers themselves (homes using much less, energy about 1.5×) are set in 2c-4e.
- **2c-4e. The balance step** (user, 2026-12-18; after 2c-4d): walking back to a realistic 5 km/h (vans stay about 30 km/h: things look fast only because the clock runs fast), the housing/energy rebalance in the new building files (homes use much less, energy about 1.5×), towns made slightly more forgiving (businesses close slower, new ones open sooner, people leave slower), Millbrook to about 120 people, and a household that loses its home with no room anywhere sleeps rough until its money runs out. 24 seeds on Riverside and Millbrook.
- **2c-5. Busy times** (user, 2026-12-17: the simplest way, no per-person memory). Each place keeps one busy-times picture by time of day, updated slowly at its daily review and visible to everyone; flexible errands are drawn from the person's allowed window with quieter times more likely, so the draw's randomness spreads people out; the planner checks an errand fits from the known walk time plus the expected wait off the picture. All its numbers in the behaviour config. (Replaces the earlier per-person learned times and word of mouth in 10c.)
- **2d.** Cards for people and households, the night tint, polish and docs.
