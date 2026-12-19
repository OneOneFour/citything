# city-game-exp: design notes

This document collects the design ideas behind `city-game-exp`, then describes the model as it stands. Part 1 is the original pool of ideas for a full game, many not built. Part 2 describes the code (after stages 1, 2 and 2b of `docs/plan-game-first.md`: the round economy, the street day and real days). Part 3 lists known limitations and open questions.

> - **Part 1** is the original pool of ideas. The plan's appendix "Ideas from `DESIGN.md` Part 1 and where they stand" says what happens to each.
> - Where this document and the plan disagree, the plan is right. The code before the plan is at git tag `before-game-first-2026-12-18`, with the old Part 2 and its version history.

---

## Part 1: The full-game design

### Why

Modern city builders, Cities: Skylines especially, lean towards being model villages: they're satisfying to build, but it's hard for a city to fail, and when one does, it fails for the wrong reasons. The aim here is closer to the original SimCity's ambition, a tool for learning how cities work, drawing on *The Death and Life of Great American Cities* and *The Color of Law*.

The depth in those books comes from four things most games leave out:

- **Other actors with power.** Owners, renters, lenders and developers each have interests, and each can act: move, vote, refuse a loan, block a rezoning. In most sims the player is the only actor.
- **Slow stocks that carry history.** Building stock, ownership, infrastructure debt and who got credit are decided decades in advance and are expensive to change.
- **Long lags between cause and effect.** Real decline takes decades.
- **Any simulation is an argument.** Forrester's *Urban Dynamics* (1969), which inspired SimCity, concluded that low-income housing harms cities, and that conclusion came from its assumptions. A learning tool teaches whatever its designer assumed, so its assumptions must be visible.

### The single principle

> The city's real state is a set of slow, persistent quantities. The player changes them through decisions, the fast simulation measures the flows between them and makes them visible, and every consequence can be traced back through them to a decision.

Path-dependence, deferred costs, inspection, shocks and buying information are all applications of this one principle.

### Why failure can be fun

Factorio and Dwarf Fortress make delayed failure enjoyable because four conditions hold:

1. **The cause can be traced after the fact.** The lag can be long if the causal chain is inspectable.
2. **The failure comes from the player's own decision,** not from opaque randomness.
3. **The fix is a redesign,** not waiting.
4. **Pressure comes from the player's own growth.** Factorio's enemies attack harder as pollution rises.

City equivalents of each:

- **Path-dependence through ownership.** Once a neighbourhood is built and its owners vote, demolition costs political capital, not just money.
- **Growth generates its own threats.** New infrastructure brings deferred liabilities, rising prices create owner blocs that resist change, and new roads induce traffic.
- **Inspection is a core feature.** That means a ledger of liabilities, a breakdown of why a neighbourhood declined, and the history of individual households.
- **Failure means losing control rather than game over.** A bankrupt city can be put under an outside emergency manager, as Detroit was in 2013.
- **A roguelike frame.** A run is one city's century, and what carries over between runs is knowledge rather than unlocks. The progression is learning urbanism.
- **Avoid tedium.** Paperwork isn't depth, failure must have a visible cause, and every slow threat needs a lever, however expensive.

Scripted eras were rejected because they feel like the game stopping your fun arbitrarily, as in Civilization VII. Long-run change should come from continuous processes instead, like world demand for each industry drifting slowly.

### Transparency is a first-class concern

Traffic in Cities: Skylines shows the problem. A lane backs up for reasons the player can't see. Vehicles fix their route at departure, route costs mostly ignore congestion, and drivers commit to a lane far in advance. The jam is real, but it's an artifact of the driving rules, so redesigning the road doesn't help.

Transparency means two different things:

1. **Showing the state:** where a queue is.
2. **Showing the rule that produced it:** why these drivers chose this lane.

The player can only diagnose a problem if the rules either **match intuition** (behave like humans would) or are **simple and learnable** (like Factorio's machines). A good inspector explains choices, not just state. It should also come with real-world levers: lane assignment, turn bans, signal timing, ramp meters.

### Time scales

- **Fast-sim days are representative samples of the current year,** not consecutive days. Every quantity lives on exactly one clock: money and stocks on the slow clock, trips on the fast one. The fast sim reports averages upward, and those averages become rates in the slow model.
- **Scale separation.** Traffic must settle within each slow step (τ_fast ≪ τ_queue ≲ τ_macro). This is the same assumption as convective quasi-equilibrium in climate models.
- **The analogy to superparameterization.** The slow state evolves as `dS/dt = G(S, ⟨Φ(F)⟩_S)`, where the fast sim returns averaged rates, never stocks. The analogy breaks in one useful place: in a game the fast sim is also what the player watches. When fast-forwarding, a cheap emulator calibrated on the full agent sim could replace it.
- **The queue is a relaxation process.** If a fraction λ of agents refresh their snapshot of the slow state each day, the average snapshot obeys `dm̄/dt = λ(M − m̄)`. Inside a feedback loop where `dx/dt = −k·y` and `dy/dt = λ(x − y)`, the system overshoots and rings whenever `λ < 4k`. So λ is a design dial, from smooth to cyclical.
- **City size.** Large cities look more stable because independent shocks average out, with relative fluctuations scaling as 1/√N, not because individuals behave differently. Keep per-agent rates fixed, and to reduce compute, let one agent represent several households rather than lowering λ.
- **Satisfaction as a scheduler.** Each agent keeps a running average of its experience. It reconsiders only when a better alternative beats its current one by more than the switching cost. There's a ladder of responses: re-route, then change mode, then change job, then move home. Desynchronise agents, so they don't all switch at once, and keep each satisfaction score's components so it can be inspected.

### Economics

- **Export base.** Tradable jobs bring money in, and local jobs recirculate it. If a fraction ℓ of each dollar received leaks out of town, one export dollar generates `1/ℓ` of local income. Jacobs's import replacement means cutting a leakage edge, which raises the multiplier.
- **Two axes.** Every sector has a tradable share. What decides a city's fate is tradable versus local-serving, not goods versus services.
- **Diversity as relatedness.** A new industry j is more likely where related industries exist, in proportion to `Σ_k φ_jk x_k`. A diverse city has more neighbouring industries to grow into, while a specialised one can't recover from losing its export.
- **What comes after services?** Sectoral shifts happen when productivity grows faster than demand, as with Engel's law for food and Baumol's observation about services. Nothing past services has been observed. Some places' economic base is transfer income, like pensions or tourism.

### Money and accounting

- **Fund accounting** (from the city-government design, before the government was removed): a general fund, a capital fund for bond-financed construction, utility funds paid for by user fees, and restricted grants. The sprawl trap emerges from these rules on their own: grants and bonds build a road, but its maintenance falls on the general fund. A credit rating gives graded failure.
- **The fiscal ledger.** For each district, compare lifetime tax revenue with the lifetime cost of the infrastructure serving it.

### Utilities, public or private

- Towns connect to a regional grid rather than building plants, because of economies of scale.
- Pipe and wire networks are **natural monopolies**, so the question is who owns them: the city, a regulated private franchise, or a contractor.
- Many 19th-century US water systems were taken over by cities partly because the benefits, like fire protection and fewer epidemics, spill over beyond whoever pays the bill. **Rule of thumb:** private provision underprovides when benefits spill over.
- **Gameplay should drop pipe-laying** in favour of decisions about capacity, who pays for extensions (city, developer or special district), and the age of the network.
- **Internet** is interesting because quality varies continuously, and it loosens the commute term in land value. **Water quality** works best as a hidden state you pay to measure, as Flint showed. **Water rights** (prior appropriation) give lasting path-dependence.

### Shocks and information

- **Shocks should probe fragility the player built,** not hand out arbitrary penalties. Draw them from stated probabilities, for example a 1%-a-year flood.
- **Information can be bought.** Estimates from n years of records carry an uncertainty of roughly `√(p/n)`, so 30 years can't distinguish a 1-in-100 risk from a 1-in-30 one. Monitoring, analysis and time narrow the uncertainty. The rules of the sim should always be visible; only estimates of hidden state should cost money.
- **Preparation should be visible:** levees, water squares, retention parks, redundancy. The levee effect, where protected land gets developed, keeps barriers a real decision.
- **Tone.** Humour makes failure tolerable, a goofy news ticker can still carry real information, and advisors with agendas can carry the politics.

### Housing and tenure

- Owners benefit when supply is restricted and they vote more (Fischel's "homevoter" argument), while renters pay for it. That gives you local politics almost for free.
- Demolition displaces people, and displacement should have a cost.
- *The Color of Law* mechanisms (credit denied to whole districts, a self-fulfilling cycle of decay, wealth effects passed down generations) were discussed but deliberately left out of the prototype.

### Transport

- **Mode choice as a logit model:** `U_m = A_m − β_t·t_m − β_c·c_m`. A car owner compares transit against the marginal cost of driving, and time spent walking or waiting weighs roughly twice as much as time in a vehicle.
- **Parking** is a land use, about 30 m² a space, and it makes driving cheaper and the town more spread out.
- **US subway construction** often costs over $1bn per km.
- None of this is in the prototype yet. Since v16 there is no transport good at all: everyone walks, and from Phase 2's traffic step people walk the roads on a minutes clock and businesses send haulage vans.

---

## Part 2: The model (stages 1, 2, 2b, 3, 3b, 3c, 3d and 3e: the round economy, the street day, real days, build mode and zoning, the early game, power and water, grids, and an economy that holds)

A small town of households (one or two adults each), businesses (including utilities for power and water) and home buildings, on a tile map, trading with the outside world through the roads out. The player is the town authority: it lays roads, zones land and sets one property tax, from one town fund (stage 3). Every number is in `config/` (JSON with `//` comments): `economy.jsonc` (qualities, goods, recipes, roles, the list of building files, homes, the outside world), `settings.jsonc` (how people and businesses behave), `needs.jsonc` (the household mix, needs and wants, traits and attitudes), `behaviour.jsonc` (people's activities, read by traffic's street day), `town.jsonc` (the starting towns) and `buildings/*.jsonc` (one file per kind of business or home).

### Rounds and the queue (`src/engine/round.js`)

There is one kind of day: the street clock's. **Every amount and chance in `config/` is per day** (a wage, a rent, what a person eats, what a line makes, the chance of hiring). The economy **checks in** four times a day, every 6 street hours (`time.checkInMinutes` 360; the code calls a check-in a round): at each, every open business, every home building, every household and the town itself is reviewed once, and each does a quarter of the day (`core/time.js`). Round r covers street minutes 360r to 360(r + 1); a town starts at round 1, 06:00 of day 0, so the economy's day is always the clock's. Rates of change keep about the pace the stage 1 rounds had per street day.

At the start of a round the queue is built in four parts, always in this order: open businesses (in supply-chain order: power, then water, then produce and timber, then groceries, meals, coffee and furniture; ties shuffled by a hash of id, round and seed), home buildings (by id), households (shuffled the same way), then the town. A business's output is on sale from its review until its next one, so every household shops exactly once in that time. Agents created during a round join from the next; one that has gone by its turn is skipped. `runReviews(town, count)` and `runRound(town)` give exactly the same town for the same total. On the page a check-in's reviews are spread evenly over its 360 street minutes by the street clock (below). The page shows the day and the time ("Day 3 · 14:20"), and every amount per day.

**Money and whole units.** Money moves a quarter of the day at a check-in (a $96-a-day wage is $24). Things change hands only whole, by **the due rule**: the units of a daily rate due by the end of check-in s are floor(rate × (s + 1) ÷ 4 + offset), with an offset from a hash of who and what, so a person's 2 meals a day come due on about every second check-in, a flat's 3 units of power a day on three of the four, and over the days the totals are exact with nothing rounded and nothing stored. A storable good is made a quarter of the day's capacity at a time (a part-made unit carries over); a service (meals, coffee, power, water) sells from a **day's allowance**, first come first served at any check-in of the day, fresh each day; a gateway's trucks are a day's allowance too.

### What each review does

- **A business** (`business-review.js`): closes the books on the check-in just ended (power and water billed in whole units on its building's meter, the part of a unit left over carried to the next bill; what the town left unsold exported if exporting pays and the gateway's trucks have room; a service's unsold allowance lost at the day's end; stocks trimmed to their storage caps; the check-in folded into averages that are rates a day, over 2 days, with inputs bought and not yet used counted as stock, not cost; yesterday's totals kept for the card); pays its property tax; sets each line's price and wage; hires or lays off; buys inputs; makes its quarter of the day's output or puts the rest of the day's allowance on sale; pays dividends from cash above its reserve; and closes if it has run out of money while losing it.
- **A home building** (`home-review.js`): its owner pays a quarter of the day's upkeep if it has the cash, or its one condition falls; its owner pays the property tax, always (below); below the thresholds it drops a quality; an owner with the cash repairs it below 70%; then it sets its rent. An outside owner spends on a building only what that building has earned (its balance: rent collected less upkeep and repairs).
- **A household** (`household-review.js`): folds its travel messages; collects a quarter of each working member's daily wage from their employer (whose cash may go below zero); pays a quarter of the day's rent or moves somewhere it can, or leaves (never a debt); works out the units due now of each person's wants (the due rule); buys power and water, then plans and buys everything else from shops in town, within a budget for the check-in; scores each need over the last day (a rolling average of units due and had), then wellbeing and contentment; then decides about jobs, home and leaving (daily chances, a quarter at each check-in); at the day's last check-in it writes its people's rows of the trip table from the day's purchases.
- **The town** (`town-review.js`): outside prices drift a check-in's share of a day's drift, and now and then a world event (timber crash, oil spike) happens; once a day the outside culture drifts; developers build homes when homes are short; up to 3 newcomer households a check-in arrive for open jobs with a free home; new businesses open by the entry rules and closed ones disappear (or a logging camp reopens); road upkeep is paid from the town fund; the round's history is recorded and the money check run.

### Goods, units and quality

Goods come in whole units; services (power, water, meals, coffee) are never stored. Goods with a quality come in Poor, Standard, Good and Enhanced, each with a satisfaction (0.6 to 1.0). Recipes are whole-number batches, and a better good takes more of the lesser ones. Efficiency = staff speed × the input quality factor (+10% a level above what a recipe expects, −50% a level below). Staff speed runs on a straight line from 50% at the worst wellbeing to 125% at the best (settings `staff`). Efficiency divides the worker-days a unit takes; the input quality factor alone divides every other input, so a slow worker takes longer but uses the same materials, power and water (stage 3e).

### Producers (`production.js`, `business.js`)

A business is one of the kinds in the catalogue (`config/buildings`): a list of production lines, each with a role, a recipe, a crew cap, an output cap, its own wage, price and markup, and its storage caps (`storage`: the most of each storable good it keeps). All lines of a business share one quality and one till.

A line's day capacity is its staff's work (speed × the share of the day left after a long commute) ÷ the recipe's worker-days a unit, at most its output cap; a check-in makes a quarter of it (a storable good) or sells from what's left of it today (a service). It plans: an exporter for whom exporting pays makes all it can; a line selling a storable good in town (a grocery) makes enough to hold its expected sales and 25% more (never past its storage cap); a line selling a service makes its expected sales and 25% more. It buys its inputs for that plan and fills its store, so what's left of each input after the round is its storage cap, from the best-value source for each ingredient: a local maker's stock or a gateway. A storable good is made at the review into stock; a service is put on sale and made to order, using its inputs when sold.

**The price rule:** cost plus markup; up at most 20% a day while sold out; down when under 60% busy with a rival; never below cost (an exporter never below the export price nor above the import price); each check-in takes its share of a day's step. **The wage rule** (stage 3e): raise the offer 10% every 6 hours a job stays open (never above what a worker brings in; a power plant or water works values a worker at the town's price); cut 10% at most every 12 hours while the line loses money, but only while someone in town is out of work (with nobody looking, its staff would leave, so it lays off or closes instead); never below the **outside wage**, 60% of the job's catalogue base wage (what it pays in the next town after the commute), as no good sells below its export price. A new line offers the median wage for the role's education, or 25% under it while someone is out of work. **Planning:** a line plans for everyone who asked: its sales plus every customer it turned away, whatever it was offering (`askedEMA`); "sold out" (`unmetEMA`, for the price rule and hiring) still counts only customers turned away while it offered all it could make. **Private power and water** set their own prices with no cap; the player is warned when one charges over 2× its cost. Hiring, layoffs and pausing a line follow `settings.jsonc`. **Money in days:** a business's running costs are what a day at its plan costs. A new business opens with 2 days of them; it pays its owner dividends only from cash above a reserve of 5 days of them; it **closes** when what it has to draw on (cash and the inputs it holds, at what they cost) is gone and it has lost money on average over the last 2 days, having been open that long: no chance involved, and a run of bad days with money in hand never closes it. Its card gives the reason in numbers.

### The outside world (`market.js`)

Each road out is a **gateway** (`town.gateways`). Households can't buy there; only businesses trade through it. The import price is the outside price plus haulage per unit, the export price the outside price less it, so local prices float in a wide band (Standard produce: $3.50 outside, $4.70 to import, $2.30 to export). A gateway moves at most 8 truckloads a day, imports and exports together, first come first served through the day; a truck holds 120 spaces and each good takes its `truckSpace` (a basket 1, a bag 2, a log 4, a barrel 6, a piece of furniture 15). Every delivery between businesses, or to or from a gateway, pays local haulage at $2.40 a truckload for the share of a truckload it fills, wherever it goes. Power and water come through the network at the outside price ± 10%. Outside prices drift around levels that world events move.

### Needs and wellbeing (`needs.js`, `shopping.js`)

Needs belong to people; the household is the purse. Each need in `needs.jsonc` counts goods by tag, good or a property a line adds (a cuisine), each unit by its quality's satisfaction. A household's budget covers its must-meet needs the cheapest way, plus a share of spare income and savings. One planner covers every person's must-meet units first, round-robin and at the cheapest, then makes the single change with the most value per extra dollar while it beats the household's value of money. A sold-out place sends the household to the next place of the same kind (it looks at up to 12), and it plans again for what's missing, up to 3 times. Each need is judged over the last day: units due and had, averaged over a day's check-ins, so a check-in with nothing due isn't a short one. Wellbeing = basic needs blended with a share of contentment (wants met, and how its trips feel), smoothed over a day; it is also a worker's speed. Wants unlock after days in town and a level of income, start at 40% strength and grow as they are tried (stage 7 replaces the unlocks with household levels).

### Homes (`homes.js`)

A home building is built to a quality and keeps one condition; its quality now drops a level below each of 70% and 40%. Its flats use power and water by that quality, and rent is the building's rent scaled by bedrooms. Households choose homes on rent + bills, within half their income, with a cost to moving; one that can't afford its home moves somewhere cheaper.

### Travel as the economy sees it (`travel.js`, `trip-table.js`)

Traffic writes travel messages (one for each finished trip or delivery); the economy never reads the map or traffic itself. Each agent folds its messages into smoothed figures (each moves 30% of the way to its reading). A household's figures are the minutes from its home, so only a trip that set off from its home counts (a walk from work to lunch, or the walk home, doesn't), and moving home starts its figures again. Until there are messages, every figure is the free-flow estimate `town.js` hands over (from the road graph); until stage 5 the messages carry those same free-flow minutes, so they change nothing. The economy uses travel in exactly four ways: **choosing** (a place's appeal falls with the minutes there; a place nobody can reach is not an option), **contentment** (long trips lower it a little), **lateness** (a commute beyond 180 street minutes eats into a 480-minute working day) and **freight** (deliveries that don't get through arrive short, and only what arrives is paid for). The **trip table** (`town.tripTable`) holds each person's home, work and visits a day (from the day's purchases, written at the household's last check-in of the day; home and work kept current at every check-in), and each business's freight a day; each review writes its own rows.

### The street day (`src/engine/street.js`, `src/engine/traffic/`)

The streets show the town's day, on its clock. `town.street.minute` counts street minutes (a new town starts at 06:00, `time.startHour`); at 1× the page moves it on one street minute a real second (`time.streetMinutesPerSecond`), so a day takes 24 real minutes, a check-in 6, and movement is about 6× real speed (`time.timeAcceleration` 10: a 10 m tile is 1.7 street minutes on foot, 0.2 by truck). Speeds are ½×, 1×, 3× and Very fast. `advanceStreet(town, minutes)` is the one scheduler: each street minute it runs the traffic step, then the economy's share of reviews (by the end of minute m of a check-in, floor(N × m ÷ 360) of its N reviews have run; the next check-in's queue is built when minute 360 ends). At Very fast `runEconomyOnly` moves the clock and the economy on with nobody on the streets. `street.js` is the only file that joins the two engines: traffic hands it the messages its arrivals write, and it posts each to the agent's inbox.

**Each person's day** (`traffic/demand.js`) is worked out at the start of the street day from the trip table and `behaviour.jsonc`. When a person's home or work changes, or they arrive, the trip table leaves a notice (`town.streetInbox`) and traffic works out the rest of their day again from where they are, as soon as they aren't on the move (stage 3d): someone hired at noon goes to work now if the shift has time left, someone let go walks home, and a newcomer walks in from the road out to their new home (an ordinary walk that starts at the road out). A worker sets off to arrive 5 minutes before their line opens and stays until it closes; each visit happens today with a chance equal to its visits a day, drawn from a hash of person, day, purpose and place (never the town's random numbers); lunch is taken from work inside the lunch window by someone who works across it; other visits come after work, or inside their activity's window for someone not working; a place must be open when visited; a stop that doesn't fit is dropped; everyone ends the day at home. **Trucks** (`traffic/trucks.js`): every pair of places that traded gets one truck trip a street day per truckload it ships a round (a truck's 120 spaces, a mixed load sharing), at least one, spread over the seller's hours, there and straight back; goods from or to outside use the gateway's tile. **Movers** (`traffic/trips.js`, `movement.js`) follow their routes at a steady speed and don't affect each other; a position is worked out from the stops and the time, so the page can draw any moment. Each arrival writes a travel message with the trip's free-flow minutes: a person's to their household, a delivery to the buying business (none for goods leaving town). So the economy's result never depends on the street: a town run through `advanceStreet` and one run headless with `runRound` have the same fingerprint (`tests/street.js`).

### The road graph (`src/engine/world/roadgraph.js`)

Routes and travel times come from a graph of **junctions** (a road tile with three or four road neighbours, a dead end, or a road tile on the map's edge; a ring of road with none gets one at its first tile) and **links** (the run of road between two), named from tiles' x and y. Every building's entrance is the road tile beside its lot nearest its middle. A route is a shortest-path search over the junctions from the two ends of the starting link, so its length in steps is exactly a tile-by-tile search's; free-flow minutes are steps × a tile's minutes at the walking or van speed. The graph, entrances and routes are caches on the map, not part of the town's state. When roads change, only the junctions and links around the changed tiles are rebuilt (the result equals a build from scratch), and every cached route is dropped, since a new road can be a shortcut for a route that never touched it. It replaces the old whole-map distance field per destination, whose size grew with the map.

### The town's indexes and scale (`core/town-index.js`)

Who works where, who lives where, which lines have open jobs, which homes have room and who is out of work are indexes kept up to date as the town changes, so no review scans every agent; an agent choosing among shops, homes or jobs looks at up to 12 of a kind. Only the town's own review (the money check, history) adds up the whole town, once a check-in. The speed measure (`tests/big-town.js`, towns from `src/engine/synthetic-town.js`) gives about 0.11 ms a review at 5,000 people and 0.14 ms at 20,000; on the street, a street minute at 5,000 people takes about 1.2 ms on average and about 30 ms at worst. A move takes a household out of its old unit before it takes the new one, so the index of who lives where never has to be rebuilt.

### Conservation and repeatability

`pay()` is the only place money moves; the money check each round confirms that money in town changed only by what came from or went to the outside world. One random-number stream, a fixed queue order and whole units make the same seed give the same town, whether run round by round or in chunks of reviews.

### Zones, roads and building by itself (stage 3: `world/zones.js`, `world/space.js`, `economy/developers.js`, `business.js`)

Each tile has one **zone** beside its tile code (`map.zones`): none, residential, commercial, industrial or agricultural. The player paints zones with a live tool: it takes effect at once while the town runs and costs nothing. A new building's whole lot must lie on tiles of its own zone (each building file names its `"zone"`) and touch a road; it takes the free lot of its zone nearest the town centre. A starting town's buildings stand on land zoned for them. **Roads** are laid on land or through forest (not on water: no bridges yet) and taken up again (never the road out); the road graph is rebuilt around each change. A building with no route to the road out is **cut off**: nobody can get there and nothing is delivered, from the next review on, because the economy already treats a place with no route as unreachable. **Demolition** closes a business (its staff lose their jobs) or moves a home's households to another home or out of town, and frees the lot.

**The early game (stage 3b).** While the town has fewer than 30 households (`settings.jsonc` `earlyGame`), newcomers and businesses are artificially eager, as in the classic city-builders. **Settlers** arrive at each check-in (up to 3) while there is free residential land with a road and work in prospect (fewer people out of work than the jobs open plus the jobs of the businesses the town wants); each builds its own house for $200 from the $250 it arrives with, and owns it (the house is worth its full value for tax and demolition; the cheap price stands in for construction until stage 6). A business the town wants opens at the next check-in when it has a lot. Developers build flats to let only after the early game, so a town starts as owner-occupied houses and gets its renters later. **Always:** a new business opens wanting a whole crew (a line selling in town the staff its expected sales need; an exporter enough to reach its output cap), keeps it through its first day without raising its offer, and its opening estimate values exports at the export price and its staff at a newcomer's speed (0.85), so it doesn't open on a profit it can't make. On the empty map with streets and zones, 12 households have come within 5 check-ins (30 minutes at 1×).

**Saying why (stage 3b).** `businessWhy` gives a business's situation in one line, numbers first (closed and why, cut off, losing money because of no staff, sales well under capacity or a price under cost, can't hire, selling out, or making money); `whatHoldsTownBack` gives the town's reasons, most pressing first (no zoned land for what's wanted, no work in prospect, jobs open with nowhere to live, people out of work, the fund below zero). **Price trends:** at the day's last check-in the town keeps every good and quality's cheapest price in town, import and export price, for 30 days (`town.priceDays`).

**Building by itself.** The real game starts on the empty map (`empty` in `town.jsonc`: one road out, a lake, a river, woods). After the early game, **developers** build homes: while a job is open and every rented home is full, the biggest home type a free residential lot fits goes up (one a check-in), paid by a local household with enough wealth (then its landlord) or an outside developer (whose rent leaves town). Businesses open by the town's **demand** for each kind, on a free lot of their zone, only if someone could work there (people out of work, empty homes, and the homes developers could build): a must-meet need nobody sells (food) wants its cheapest seller, a grocery, as soon as households are here or on their way (one for each open job); every business of a kind keeps selling out at full crew; every exporter of a kind is fully staffed and exporting still pays; a kind nobody runs would make a profit (exporters sell all they make at the gateway). So an empty town starts with exporters on agricultural and industrial land, whose jobs draw households to homes the developers build, and a grocery follows at once. Each rule records its want (`town.wants`) before its chance of opening is rolled, with "no zoned land" when that is what stops it; the news says so once. Lots are free to builders until stage 9.

### Power and water (stage 3c: `economy/grid.js`)

There is no grid link to the outside until the player builds a **transformer**, and **water never comes from outside**: only local water works make it, and a water works needs power, so the first transformer is what lets a water works, and then a power plant (which needs water), run. Power comes from local plants first (cheapest first), then from outside through the transformers up to their capacity a day (imports and exports together, a day's allowance like a road out's trucks) at the outside price +25% (a plant's surplus goes out at −40%). Transformers are civic buildings the town owns (`config/buildings/transformer.jsonc`), placed in build mode beside a road: the first costs $500 for 100 power a day with no staff; later ones $2,000, $8,000 and $32,000 for 300 a day with 1, 2 and 3 operators (town jobs, their wages from the fund), bringing in their capacity × the share of their operators at work. When a grid is short, it is **shared out at random**: at every check-in (and whenever the map's layout changes) each grid's share is what it could supply in a day (a plant in its first day at full output) ÷ what its homes and businesses asked in the last day, and each request is granted with that share as the chance; a business that misses its turn makes nothing that check-in, a home goes without. A refused request counts as customers turned away at the town's own plants, so a short plant raises its price and hires, and the town wants another once it asks for more than its plants' staff can make. A loss from a shortage doesn't cut wages or cause layoffs. Settlers and businesses come before there is power, and go without; what's holding the town back says "No power: build a transformer" first.

**Grids (stage 3d: `world/coverage.js`).** Power flows across developed land and along pylons (the owner: "zoned regions that are developed +/- say 2/3 tile buffer window around developed tiles. everything else needs to be connected with pylons"). A tile within `grid.coverTiles` (2) of a building's lot or a **pylon** is covered; a joined-up area of covered tiles is a **grid**, and power stays within it: a home or business buys only from plants on its grid and imports only through transformers on its grid, and a plant exports only through them. Pylons are drafted like roads, $40 each and $0.10 a day. Water is one town-wide network. Every ask is counted on the home or business that made it (asked, refused, bought locally, imported, ran out, couldn't pay, cost), and `gridReport` adds them up by grid with each plant's crew and output, for the Power overlay. Riverside and Millbrook have pylons along their roads.

### The treasury (stage 3: `economy/treasury.js`)

The town is a node of its own (id `town`), so the money check covers its fund. It starts with $20,000 (`treasury.startingFund`). **Property tax**: at each building's review its owner pays the tax rate × the building's value (its building file's `value`, by the quality it was built to or makes; no wear), a quarter of a day's at each check-in, occupied or empty; a business pays from its till, a household landlord from its cash and savings, and an outside owner from the building's own balance, which may go below zero. The rate starts at 0.1% of value a day (a Standard house worth $1,400 pays $1.40 a day) and the player sets it. A landlord's rent base is upkeep + property tax, so a tax rise reaches renters. **Roads** cost $100 a tile to build and $0.50 a tile a day to keep up (paid in the town's review), both to the outside world, and pylons $40 and $0.10; demolishing a building costs its value, paid to its owner. While the fund is below zero no draft can be committed; upkeep and tax carry on, and the news says when the fund goes below zero and when it recovers.

### The draft (stage 3: `world/draft.js`, `src/engine/build.js`)

Build mode pauses the town. The player's **draft** is plain data, an ordered list of items (lay a road tile, take one up, demolish a building), and never touches the town until committed. Each kind registers why it can't be done (`problem`) and what it does to a map (`apply`) in the world, and its price in `build.js`, above the engines. Items are checked in order on a copy of the map with the earlier ones applied (a road may follow a demolition on the same tile; a tile drafted twice is a problem the second time); the copy's road graph gives the **consequences**: buildings that would be cut off, buildings and households demolished, zoned tiles left with no road beside them. `estimateDraft` gives the bill (one row per kind, the road upkeep a day before and after, the fund now and after, each item's problem, and why it can't be built if it can't); `commitDraft` builds every item at once at these fixed prices and pays from the fund. Stage 6 replaces `commitDraft` with construction jobs; the rest stays.

### Save and load (stage 3: `src/engine/save.js`)

`saveTown(town)` gives the whole town as one JSON text with a format number (4 since stage 3d); `loadTown(text)` gives it back, carrying on exactly as the saved town would have (a town saved at round 40 and run to 90 has the same fingerprint as one run straight to 90, part-way through a round and on the street clock too). The random generator and the next newcomer's name keep their state in plain fields (`town.randomState`, `town.namesGiven`), and the town's functions are rebuilt on load (`attachTownFunctions`). Nodes and production lines are saved with their class, links into the config as paths, objects shared within the state once with an id, the indexes as ordered lists of ids, and the map's layers as lists of numbers; caches (the road graph, routes, cached lists) are rebuilt when first asked for. The street minute and the day's traffic plan are saved, so everyone is where their day's stops say they are at that minute. An open draft isn't saved. A save of another format is refused with a plain message; old saves aren't converted. Any stage that adds to the town's state raises the format number.

### Interface principles

Numbers first, in plain words, on tabbed cards (a business: Overview, Workers and Visitors, Production, Finances, Store; a household: Overview, People, Needs and wants, Money; a home: Overview, Residents, Costs; and from stage 2 a person, opened by clicking a walker), with every decision logged with its reason. Every amount reads per day, and "yesterday" is the last whole day's totals. The tabs are the map, the Economy graph, the recipe book and Town (the charts of recent days, the news, and each good's cheapest price in town beside its import and export price at the road out). The debug tool holds "All the numbers" (every setting, read from `config/`) and the tools a player doesn't have: opening a business, building homes, and triggering a world event (timber crash, oil spike), which otherwise happen by themselves and appear in the news.

**The player's tools (stage 3).** The page opens on the empty map (or continues the automatic save). **Build** opens build mode: the town pauses, and the player drafts road, taking road up and demolition as ghosts on the map (red, with the reason, where an item can't be built), with undo, redo and discard, and a bill always in view (each kind's count and cost, road upkeep a day before and after, what the draft would cut off or demolish, the fund now and after); **Build** pays and lays it all at once. **Zones** paints the four zones with the town running. **Treasury** shows the fund, yesterday's money in and out by what for, road upkeep, and the tax rate with a control; when spending beats income it says which. **Town wants** lists the town's wants from the entry rules and developers. Where land stops one, the fit check (`world/fit.js`, stage 3e) says the size it needs and the largest the town has ("A grocery needs 3×3 of commercial land beside a road; your largest is 1×1"), names forest, fresh water, or missing power ("lay pylons to it"), and **Show me** frames the patch. The same fit check finds every lot (`findLot`), hatches zoned land no building of its zone could use, and draws the zone tool's ghost while painting (the largest building that would fit, or "too small for anything yet"). Logging camps may stand in forest; a business that uses power opens only where a powered grid reaches, once the town has power; when land was the only blocker, it opens at the next building pass without the dice; when nobody could work at a new business, the panel says why. Overlays (zones, wellbeing, out of work, rent, shop prices), one at a time with a key in plain numbers, colour the map from numbers the cards show. Standing alerts under the news line name buildings cut off from the road out, the fund below zero, and wants with no zoned land. A cut-off building's card says so, and every building's card shows its value and property tax. The town is saved in the browser's IndexedDB every 10 check-ins and on leaving build mode; **New game & save** has Download and Load from file.

---

## Part 3: Limitations and open questions

- **Many numbers are judgement calls.** The rates keep the pace the stage 1 rounds had per street day; the opening stake, reserve and closing days, the gateway numbers, truck sizes, storage caps and the normal commute are first guesses.
- **Labour has no quality.** Education does nothing for a worker yet.
- **Caps are fixed.** A line's crew and output caps come from its catalogue entry; a bigger town means more small businesses, not bigger ones.
- **Whole units weigh on the small.** A small line can't afford part of a worker, so a line whose customers can't pay for one whole worker stays stuck with an open job. (Power and water are no longer rounded up: the part of a unit carries to the next bill.)
- **No government yet,** so no taxes, funds or player levers beyond the debug tools (stage 3 on).
- **Travel is free-flow until stage 5.** Minutes come from the roads' lengths; nobody slows anybody down, and every trip and delivery gets through.
- **The street day is thin in small towns.** At the street's pace a walk across Riverside takes over two hours, so workers far from the diner can't fit lunch in its window and those visits are dropped; meals beyond one lunch have no activity of their own (no dinner).
- **Wages can slide where exporters can't sell.** In Millbrook the road out's 8 trucks a day can't carry all its farms' and logging camps' output, so exporters lose money and cut pay round after round (see stage 1's hand-off).
- **Rents** are upkeep plus a markup whose level is an assumption; building costs are never recovered through rent.
- **Households have no time budget:** cooking takes no time and eating out saves none.
