# A city sim for learning urbanism: design notes

This document collects the design discussion behind the tiny-town prototype, then describes the prototype's model as it stands. Part 1 covers ideas for a full game, many of which the prototype doesn't implement. Part 2 is the prototype's actual specification. Part 3 lists known limitations and open questions.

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

## Part 2: The prototype's model

The prototype is a deliberately tiny town: a few dozen households of one or two adults, a handful of businesses (including utilities for power and water) and the outside world. It has no government. Every building has a place on a map, but where it stands doesn't affect the economy yet. Everyone walks; there is no transport good or bus company.

Every number below is read from four files: `config/economy.jsonc` (qualities, goods and their tags, recipes, roles, the business catalogue, homes, the outside world), `config/settings.jsonc` (how people and businesses behave), `config/needs.jsonc` (the household mix, what people and homes need and want, and people's traits and attitudes) and `config/town.jsonc` (the starting town). They're JSON with `//` comments and trailing commas allowed. The page's "All the numbers" panel shows them.

### Starting towns

`config/town.jsonc` holds several starting towns, picked from a menu on the page:
- **Riverside** (the default): 26 households, spare homes so newcomers can arrive for new jobs, two utility workers each for power and water, a sawmill, a workshop, a Standard and a Good farm, a grocery and a diner. It usually fills its 33 homes.
- **Tiny town:** the original 13 households and one sawmill.

Each listed household becomes a single or a couple, drawn from the household mix with the town's seed; the job listed for it goes to its first adult, and a second adult starts out looking for work. (The bus company's starting workers moved to the grocery and the diner in v16.)

Both are laid out by hand on a map (next section); the real game will start from an empty map once zoning exists.

### The map

- **Tiles.** A town's map is 128×128 tiles of about 10 m each. A tile is land, road, water or forest. `town.jsonc` draws each starting town's map: water and forest as rectangles, roads as straight segments one tile wide (a road over water is a bridge), and a town centre.
- **The road to the outside.** One road leaves the map at its edge; that's where trade with the outside world comes and goes. Routes can reach its edge tile, but nobody walks there yet (step 2c makes buying imports a walk to it).
- **Lots and footprints.** Every business and home stands on a lot: a rectangle of land tiles, clear of other lots, with a road touching its edge. Its size is its footprint, set per catalogue entry and separate from what the business can make: café, bistro and noodle bar 2×2, diner 2×3, grocery and workshop 3×3, power and water 4×4, bus depot 3×4, farm and logging camp 12×12.
- **Home types.** Homes come as a house (1 home of 3 bedrooms, 1×1), small flats (4 homes of 2 bedrooms, 2×2) or a block of flats (8 homes of 1 bedroom, 3×3), each buildable at any quality. A home building holds exactly its type's number of homes, each with its type's bedrooms (`homeTypes` in `economy.jsonc`, 1 to 3).
- **Starting towns** give every building a lot by hand: a village centre on a small street grid, utilities at its edge, farms and the logging camp (in forest) out in the countryside, and the main road out to the edge of the map. The lots are checked as the town loads.
- **New buildings** go on the free lot nearest the town centre that fits their footprint and touches a road; **rural** businesses (farms, logging camps) go on the nearest free lot just outside the built-up area instead, so they sit at the edge of town. The search is fixed (no chance involved), so the same town always builds in the same place. When there's no room left, nothing is built and the log says so.
- **Entrances and routes.** Every building has an entrance: the road tile beside its lot nearest the lot's centre (ties go to the top row, then the left). People walk on road tiles only, stepping to one of the four neighbouring tiles, the shortest way from entrance to entrance. Routes come from a distance field per destination (a breadth-first search over the roads), cached on the map with the routes and entrances, and dropped whenever a road is laid (`roadsChanged`); a lot never moves, so new or closed buildings need nothing dropped.
- **Not yet:** land value, distance in anyone's choices, and zoning (which will decide where things may be built).

### Households and people

- **A household is one or two adults** (Phase 2 has adults only; children and seniors come with the school in Phase 3). Each new household draws its kind from `households.mix` in `config/needs.jsonc`: 45% single, 55% couple. It shares one budget (all its cash and savings) and one home, and makes one set of decisions; its people's needs, tastes and wellbeing are their own.
- **People** are nodes of their own (kind `person`): each belongs to a household, has their own traits, attitudes, needs and wellbeing, and may have a job. A person holds no cash: their wage is paid into their household's budget.
- **Jobs belong to people.** A production line's staff are people; hiring, layoffs, pay cuts, job-hunting and counter-offers all work person by person, and a job decision is written in the household's log under the person's name. In a couple both adults can work. A household's **income** is the sum of its members' wages.
- **Out of work.** A household is out of work when nobody in it has a job: that's what the leaving rule and the households-out-of-work number use. The top bar's "Out of work" counts people.
- **Needs belong to people.** Each person draws their own traits (portions, meals out, value of money) and their own attitudes (likings), and has their own amount of every personal need (`"for": "person"`: food, meals out, coffee, Good food, cuisines), their own unlocks and strengths, and their own weekly record. The home's needs (`"for": "home"`: shelter, power, water) are one amount for the home, shared. The household still pays for everything from one purse with one planner (see Needs and wellbeing), using its members' average value of money (each trait's `combine` says how a household figure is made; only value of money is used). Each person's **wellbeing** is their own, and is their work speed; a household's wellbeing and contentment are its people's means, and are what leaving and the town's numbers use.
- **Newcomers** arrive as a household drawn from the mix, for one open job: one adult takes it, and a second adult looks for work like anyone else. Homes, rents and occupancy count households, not people.
- **Bedrooms needed.** Each kind in the mix needs at least so many bedrooms (`bedroomsNeeded`: a single 1, a couple 1, since a couple shares one for now; families will need more). Newcomers, and renters thinking of moving, only look at homes with enough; extra bedrooms are no draw for now.

### The clock and people's days

- **Two clocks.** `town.clock` counts game minutes from midnight before the first day; `town.day` stays the economy's day. At the standard speed a game day takes 8 real minutes (3 game minutes a second, `traffic.standardMinutesPerSecond`); the page also runs 4×, 16× and 60×, and "Fast", which runs whole days for 12 ms of each frame. `advanceMinutes(town, minutes)` (`src/engine/clock.js`) moves the clock on: each time it reaches **03:00** the economy runs its whole day at once (`step()`, unchanged) and then everyone's day is planned. `step()` is called there and nowhere else, so N days on the clock give exactly the economy of N calls to `step()` (a test checks this), and `step()` still runs on its own for the tests and the fingerprint.
- **In Phase 2b, people's days are what you see, not what happens.** The economy has already bought, made and sold the whole day at 03:00; the plan only shows people going about it, using the places the household actually bought from that day (its grocery, meal place and coffee bar). Step 2c makes buying happen on arrival. The plan reads the town and never changes it, and it draws its random numbers (lunch times, errands) from its own stream seeded from the town's seed and the day, never `town.rng`, so watching can't change the economy.
- **Opening hours** belong to each production line in the catalogue (`"hours": [open, close]`): café kitchen 7–15 and coffee bar 7–12; diner, bistro and noodle kitchens 11–22; grocery 8–20; farm 6–14; logging 7–15; workshop 8–16; power and water staff 9–17 (their supply runs all day). For now only the schedules use them.
- **A day's plan** is, for each person, a list of stays (somewhere, from one minute to another, doing something) and trips (a route, leaving at a minute), from 03:00 to 03:00 with no gaps:
  - a **worker** leaves home to arrive 5 minutes before their line opens and stays until it closes;
  - if their household drinks coffee, they stop at its coffee bar for 5 minutes on the way, when it's open then (not if they work there);
  - if their shift covers the whole lunch window (11:30–14:00), they walk to the household's meal place at a time of their own in that window, stay 30 minutes and walk back (or eat in, if it's their own workplace);
  - **one adult a household** does the grocery run: an adult without work during the morning (09:30–11:00), otherwise the worker who reaches the grocery soonest after work with time to shop before it closes (15 minutes there);
  - **adults without work** also walk to the household's meal place for lunch;
  - **everyone ends the day at home.** Trips to places that are closed at the time are left out.
- **Walking** is 5 km/h, so a 10 m tile takes 7.2 game seconds and the village is a few minutes across (Riverside's logging camp is about 10 minutes from the village). Every timing is in `settings.jsonc` under `traffic`.
- **Where people are is worked out, not simulated.** A walker on a trip is (minutes since they left ÷ minutes a tile) tiles along their route, so `personPosition(town, person, minute)` answers for any minute, fractions included, and the page draws smoothly between frames with no movement loop. Someone inside a building is placed at its entrance. Activities: home, to work (walking there, or back after lunch), working, lunch (walking there or eating), shopping (walking to a shop or in it) and walking (home).
- **On the map** walkers are small round figures keeping to the right of the road, coloured by activity, drawn when zoomed in to 7 pixels a tile or more and hidden at 60× and Fast. Hovering one shows "Ada · walking to work at the Grocery"; clicking opens their household's card (people get cards of their own in 2d). A business's card shows each line's hours and "In now: 2 of 3 staff"; a household's card says what each person is doing now.
- **Code.** Routing is in `world/routes.js`; schedules in `traffic/schedule.js`; positions, walkers and staff in now in `traffic/movement.js`. The economy never imports traffic.

### Conservation

Every node holds cash, and every payment goes through one function, so money is conserved by construction. The town's total changes only through flows to or from the outside world, and the "money check" confirms this every day.

### Goods, units and quality levels

Every good has a unit and a price per unit. Some goods come in **quality levels**, Factorio-style, and each quality is sold at its own price:

| Quality | Satisfaction per unit |
|---|---|
| Poor | 60% |
| Standard | 75% |
| Good | 90% |
| Enhanced | 100% |

- **Quality goods:** shelter (night), groceries (bag), meals (meal), produce (basket, about a portion's worth), timber (log), furniture (piece).
- **Goods without a quality:** power, water (unit), oil (barrel) and labour (worker-day). One unit meets its need fully, whoever made it. Labour quality (education) is left for later.
- **Tags and properties.** A good carries **tags** that say what it is, for needs to count: groceries are `food` and `homeCooked`, meals `food` and `eatenOut`, coffee `coffee`, power `power`. A production line can add **properties** to what it makes (its `adds` in the catalogue): a bistro kitchen's meals have `cuisine: french`, a noodle bar's `cuisine: asian`. There is still one market per good and quality (French meals are meals); a household's usual place is per good, quality and properties, so a café kitchen and a diner selling the same quality and cuisine are the same option. `propertyLabels` says how a property is written after a good's name ("Good meals (French)").

Goods move along edges on the map as icons, ringed by their quality.

### Producers: the business catalogue, production lines and efficiency

Every kind of business is an entry in the **business catalogue** (`businesses` in `config/economy.jsonc`): its name, icons, opening cost, whether it opens by itself and at which qualities, the want it opens to serve (if any), and a list of **production lines**. Each line names the **role** it hires (from `roles`: a label, a type of work such as culinary or retail, and an education level, 0 for everyone so far), a **recipe**, what it adds to what it makes (`adds`, e.g. a kitchen's cuisine), a **crew cap** (the most staff it hires), an **output cap** (the most it makes a day), a base wage and a markup. Nothing varies between businesses of the same entry, and nothing is tied to building size: a variant (a different café) is an entry of its own.

A business is its list of lines. Each line has its own staff, wage, price, capacity, sales and hiring; the business holds what they share: **one till** (every line's wages and inputs come out of the business's cash, and its sales go in), one owner, **one quality** (all its lines make it), open or closed, its age, name, place on the map and decision log. Each line also tallies what it was paid and paid out, so it has a profit of its own.

**The café** has two lines: a **kitchen** (chefs, plain meals with no particular cuisine, crew cap 2, output cap 20) and a **coffee bar** (baristas, the coffee recipe, crew cap 4, output cap 40), both at a $70 base wage and a 40% markup. A barista makes 40 Standard cups a day from 2 baskets of produce, 10 units of water and 2½ units of power. Each line hires, prices and sells on its own: coffee is priced at its own cost × (1 + markup), and households buy it as an option like any other.

Each line follows its recipe at the business's quality. Recipes are named by what they make (meal, groceries, produce, timber, furniture, coffee, power, water). The power plant burns oil (and a little water); the water works makes water from power and labour alone. Recipes are written as batches in whole numbers or simple fractions, usually one worker's day: one worker packs 30 Standard bags from 30 baskets, 5 power and 2½ water; a Standard chair takes 1 worker-day and 3 logs. The simulation divides each batch through to work per unit. Better qualities compress more input into each unit (a Poor chair takes 2 logs, an Enhanced one 5) and take more labour. An input with a quality lists how much of each quality it takes, e.g. `"produce": {"standard": 6, "good": 4}`; each quality is an **ingredient** ("6 Standard baskets"), bought on its own. Good and Enhanced meals and furniture take a Standard base plus some of each quality up to their own (an Enhanced meal: 4 Standard + 3 Good + 3 Enhanced baskets for 6 meals); groceries take a single ingredient at their own quality, since a bag is the produce repacked. The outside market sells every quality of produce and timber, so every ingredient can always be filled.

- **Caps:** a line hires at most its crew cap and makes at most its output cap a day.
- **Efficiency** = staff wellbeing × the input quality factor. Every input of the recipe, labour included, is divided by it: at 80% efficiency a unit takes 1/0.8 of each input and worker-day. Each ingredient's factor is +10% per level above the quality it expects and −50% per level below (two levels below can't be used), blended over whatever filled it; the line's input quality factor is its **worst** ingredient. There are no economies of scale for now.
- **Output** is the smallest of the output cap, staff × efficiency ÷ worker-days per unit, and what the inputs that arrived allow. A line with no workers makes nothing. Efficiency never changes the quality of what it makes.
- **Utilities** (power and water: goods marked `utility` in the config) are ordinary businesses whose goods have no quality. Their units are small: since step 2c-1 a unit is a fifth of what it was (a plant worker makes 200 units of power or 150 of water a day; outside prices $2.20 and $1.60), so a home's use can be a whole number. The scale is a first guess, to be retuned. They arrive through the network (a lot on a road is connected), so nobody carries them. Several can compete, and both can be imported or exported (spare output is exported). Utilities get first call on each other's output and on imports, so a shortage or a supply disruption can't take out water. Buyers take the cheapest local utility with room first, then imports. Because local utilities feed each other, what each can make is solved jointly each day; if a disruption cuts imports and local utilities can't cover demand, every buyer gets the same share.

By themselves, new groceries open at Poor or Standard (a Poor grocery is the budget option for the poorest households) and diners only at Good or Enhanced (cafés at Standard or Good, noodle bars at Poor or Standard, bistros at Good); the player can open any quality all of a business's lines have a recipe for. At the same quality a meal is just groceries plus labour, so it could never compete; eating out is how households get better food. The recipes for the other qualities stay in the config, unused.

### Buying

There is one buying rule: everyone buys the cheapest way to get what they actually want.

- **Businesses** rank every source of a material, local or imported, by its cost per unit of *their output*: (labour + other inputs + the material at its price) ÷ the efficiency it would run at with that source. A better quality is worth its premium only if the extra efficiency saves more than it costs; a worse quality only if its discount beats the penalty.
- **Households** choose what to buy by value per dollar within a budget (see Needs and wellbeing), and a place for each kind of good (its quality and properties) by appeal: `−3·log(price) + 3·satisfaction + their own lasting taste`, with a switching cost of 0.15 for a shop and 0.6 for a home.

### Planned production (shops, restaurants and coffee bars)

Lines that sell to households (shops, kitchens, coffee bars) decide each morning how much to make, before customers arrive. They aim for the forecast (a week's average of customers, served or turned away) plus a nudge set by the margin. A missed sale costs the margin; a wasted unit costs its inputs (wages are paid either way). So a high-margin business makes a little extra and a low-margin one a little less. Nothing carries over: leftovers are wasted, and customers beyond the plan are turned away. Being "sold out", which raises prices and triggers hiring, only counts customers turned away while the business was making all it could. Utilities, homes, farms and exporters still produce on demand. Day-to-day demand noise is left to the future spatial layer (distance, traffic).

### Pricing

The same rule applies to every seller: businesses, utilities and landlords.

- **Unit cost** = the recipe's ideal cost (labour at its wage + every other input at today's prices) ÷ efficiency. A utility also counts idle staff time, since it can't hire part of a worker. For homes: the daily upkeep. There is no capital charge: profit comes from the markup.
- **Target price** = unit cost × (1 + markup). The price moves towards the target by up to 0.3% a day.
- It goes **above** the target only while **sold out**: customers want more than 5% of its capacity beyond what it can supply.
- It goes **below** the target only while under 60% of capacity is used and a same-quality rival exists, and never below cost.
- **Exporters** take the world price for their quality, because the outside world buys any amount.
- **Wages** are the price of labour. A vacancy unfilled for more than 5 days raises the wage, and the wage drifts back to base otherwise.

Premiums between qualities are not set anywhere: they come from the recipes (more and better inputs, more labour) and from what households will pay.

### Needs and wellbeing

Every need and want is an entry in `config/needs.jsonc`, in order; a new one needs no code. For example:

```jsonc
"french": {"label": "French food", "icon": "🥖", "counts": {"property": {"cuisine": "french"}},
           "amount": {"attitude": "french", "shareOf": "eatingOut"}, "per": "week",
           "level": 5, "feeds": "contentment", "weight": 0.7, "curve": 1.5, "unlock": {"afterDays": 120, "minIncome": 90}}
```

- **What counts** (`counts`): units of any good with a tag (`{"tag": "food"}`), of one good (`{"good": "shelter"}`), or made by a line that adds a property (`{"property": {"cuisine": "french"}}`), optionally only at `minQuality` or better. Each unit counts by its quality's satisfaction (0.6 / 0.75 / 0.9 / 1.0), so a Poor Asian meal meets 0.6 of a unit of the Asian want, and one unit can count towards several needs: a noodle-bar meal is a portion, a meal out and Asian food.
- **How much** (`amount`), in a small fixed vocabulary, so the inspector can say it in words: a number (shelter: 1 a day, per home); **per bedroom** by the home's quality now (power and water: the home's bedrooms × Poor 3, Standard 5, Good 7, Enhanced 10 units a day, so a Standard 1-bedroom flat uses 5 of each, a Good 3-bedroom house 21); a **trait** (portions: 2–4, each person's own); an **attitude × a maximum** (coffee: their liking × 2 cups a day); a **share of another need** (each cuisine: liking × meals out × 7 a week; Good food: liking × portions × 7 a week; shares of one need are scaled down together if they add up to more than it); or **one need minus another** (home cooking: portions − meals out). Per **day** or **week** (a weekly need counts the last 7 days).
- **Whose** (`for`): `"person"` needs are each person's own, from their own traits and attitudes, and a unit counts only for the person it was bought for; `"home"` needs are one amount for the home. Needs met by the home or by a utility are the home's; needs bought in the planner are people's (a home need bought in the planner isn't supported yet). An amount from a trait or attitude is a person's, a per-bedroom amount the home's.
- **Traits** (`traits`) are drawn once for each person when they arrive, in order: portions (2–4), meals out (each portion with a chance of their own eating-out liking) and value of money (log-uniform). **Attitudes** (`attitudes`), drawn once for each person: a liking between 0 and 1 for eating out, Asian food, French food, coffee and Good food, drawn around the culture's median (a couple's two people draw independently, so their tastes can differ a lot). Residents keep theirs; newcomers draw from a blend of the average over everyone in town and an outside culture that random-walks slowly (in log terms), so a town's tastes change only as people come and go.
- **Value.** A want is worth weight × amount × a curve that flattens as it fills (weights: portions 1, home cooking 0.3, meals out 0.45, coffee 0.5, Good food 0.6, Asian 0.65, French 0.7). Each sits on a Maslow-style **level** that orders the weights and the unlocks. Higher wants (`unlock`) become possible, person by person, after enough days in town, enough household income and with the always-on needs on the levels below met (the household's mean over its people, smoothed; level 0, the basics a household doesn't shop for, counts by basic wellbeing), then grow stronger each time that person tries them (people in starting households begin at full strength).
- **How a need is met** follows from what it counts. **Shelter** is met by the home the household lives in (`"metBy": "home"`, by its quality: a night in a Poor flat meets 60%); choosing a home is its own decision. **Utilities** (must-meet needs for goods marked `utility`) are bought each day, the home's amount of each, from local utilities first and then the outside world. Big and good homes cost much more to run: a Good house's bills are about four times a Standard 1-bedroom flat's. Everything else is **shopping**.
- **Shopping** is planned by the household for all its people, with one budget, by one greedy rule over every person's shopped needs (each unit bought is for one person and counts only towards their needs): meet the **must-meet** needs in full first, **round-robin** (everyone's 1st portion, then everyone's 2nd, and so on, each with the best value per dollar; nobody skips a portion to save money), so when money is short everyone goes without about the same; then make the single swap (or add or drop a coffee for someone) with the most value per extra dollar, while it beats the household's value of money (its people's average trait, scaled by $100 ÷ income) and fits the budget. When a place runs short, what it gave is handed out in the plan's order and the household plans again. The household's record (`shopping.wentWithout`) says which person went without which must-meet need, and why (money ran short, sold out, nobody sells it), and its card says so. The budget always covers everyone's must-meet needs met the cheapest way (`budgetFloor`: portions from the cheapest groceries). Groceries are planned per person for now; a shared pantry comes with groceries at home later in 2c. Groceries can also be bought from the outside world at its price, free to get to for now (Phase 2 makes it a walk to the road out). A Poor Asian meal is bought by someone who wants Asian food when it's the only Asian food in town.
- **Wellbeing** is each person's (and is their work speed) = 85% **basic wellbeing** (the average fill of the needs that feed `basic`: the home's shelter, power and water, and their own portions × quality) + 15% **contentment** (the points of their needs that feed `contentment` ÷ the most they could be), smoothed over about 10 days. A household's wellbeing and contentment are its people's means. Low contentment also makes an out-of-work household more likely to leave.

### Homes

- **Every home is built to a quality: its quality cap.** A block can be built Poor, Standard, Good or Enhanced, and better homes cost more to build: a home costs a base + an amount per bedroom (`homes.buildCostPerHome`), so a 1-bedroom home costs Poor $400 … Enhanced $1,600 and a 3-bedroom one twice that.
- **Bedrooms** set a home's running costs: upkeep (below), build and repair costs grow with them, and so do its power and water (see Needs and wellbeing).
- **Upkeep is a fixed daily cash cost** by built quality, a base + an amount per bedroom (`homes.upkeepPerHome`): a 1-bedroom home costs Poor $1.375, Standard $2.75, Good $4.125, Enhanced $5.50 a day, a 3-bedroom one twice that. It's paid by the owner to the outside world whether or not the home is occupied; no goods change hands. Rent = upkeep × (1 + markup), so it grows with bedrooms too. (Until step 2c-1 upkeep was paid in imported boxes of parts; that good is gone, and these dollar amounts are what the boxes cost.)
- **Unpaid upkeep lets condition fall.** The home drops one level below 70% condition and another below 40%. Households pay upkeep when they can afford it. Outside owners pay only half, so their blocks slowly run down.
- **Repairs** bring condition back to 100%, never above the built quality, for $1,250 + $1,250 a bedroom a home from 0% (pro rata). Any owner repairs when the quality regained pays back the cost within 540 days. For an owner-occupier, the value is what that much extra satisfaction would cost to rent. Outside owners only patch a home up when it's nearly derelict.
- Renters move to better value when a home with enough bedrooms is free. **Homes are judged on what it costs to live there**, rent + the power and water the home uses at today's prices (`homeCostADay`), not rent alone. Newcomers and movers only consider homes costing at most half their income (`choice.homeCostShareMax`; a newcomer counts its new wage), or else the cheapest. A renter who can't afford where it lives looks every day and moves to anything cheaper it can afford, without a moving cost.

### The slow layer (30-day averages)

- **Lines decide separately.** Everything below about hiring, wages and layoffs is done by each production line on its own numbers (its own profit included); only closing is the whole business's.
- **Hiring:** a line hires when workers limit its output, it isn't losing money, one more worker would pay for themselves at its wage, and the extra output would sell. In town that means it keeps selling out; a business that can export hires while it makes good money. Utilities also hire ahead of demand when they sell over 90% of what they can make, and quickly while the town is short of what they make. It can hire up to its crew cap.
- **Wages move in steps.** A new line offers 25% under the town's **median** wage paid to workers whose role needs the same education (everyone's is 0 so far), or its base wage if nobody at that level works in town; anchoring to the median rather than the lowest wage stops a ratchet where each new hire lowered the next first offer. Every 5 days nobody takes a job it raises its offer 10%, up to 85% of what each worker brings in (what it expects to sell × its margin before wages, shared over its staff; an exporter can sell everything it makes). A job unfilled for 60 days is withdrawn from a line that has some staff; a line with none never gives up, and keeps raising its offer up to what it can afford. A business that's losing money, or pays more than each worker brings in, cuts its wage 10% at most once a month, never below the starting offer (25% under the median). An employer matches a better offer only if it could pay all the staff it employs or wants that much and still make money. **Pay rises:** once a month, a line that makes good money and whose staff would be hard to replace (no more people out of work who'd take the job than jobs already open, and no newcomer could move in for it) raises its wage 5%, up to the town's median. Each line's base wage is only the starting town's wage, the first offer when nobody at its education level works in town, and a first guess for estimates.
- **The least a person will work for (reservation wage).** Each adult's part of the household's cost of living is their own cheapest full diet plus an equal share of the home's rent and utilities. Someone out of work takes a job only if it pays at least 80–150% of their part: 150% when the household's savings cover 60 days and they've just started looking, falling as savings run out or as their days out of work reach 60. A broke person who has looked for longer than that grows desperate, and their floor falls to nothing over another 60 days, so in the end they take anything. A worker whose wage falls under 80% of their part quits, unless the household has no savings left. A household moves in from outside only for a job paying a typical adult's cost of living.
- **Layoffs:** it lays off one worker when losing money (except a utility while the town is short of what it makes), or to make less: when the last worker's output isn't worth their wage (one fewer could still make everything the town buys, and anything extra would only be exported at a price that, less inputs, doesn't cover the wage).
- **Closure:** a business runs on its capital, the opening cost it was opened with (starting businesses count their entry's opening cost too), so more investment gives a longer cushion. Once its cash is below zero, it has a daily chance of closing of 1% × (debt ÷ opening capital), at most 10%: $900 in debt on $900 of capital is 1% a day. Nothing else closes it except the player. A local owner pays its debts first, from cash and then bank savings; outside creditors write off the rest. A line with no staff starts again from one worker; it offers 12% over the town's median wage to tempt someone across only when it has to (nobody is out of work and no home is free for a newcomer), and only if it can afford to. When a utility closes, its customers buy from outside.
- **Entry:** kinds of business marked `opensBySelf` open by themselves, and only when someone could work there: more people out of work plus room for newcomers than jobs already open. When nobody sells meals (they can't be imported), the most profitable meal-serving kind and quality opens. When every business of a kind and quality keeps selling out on one of its lines with a full crew, another of that kind opens. Occasionally, a quality of a kind nobody runs opens when it looks profitable. Expected profit is summed over the kind's lines, each judged by asking the buyers' own rules: households' diet planners for food and coffee, and buyers' source rankings for materials. A kind that serves a want says so ("because 8 households want Asian food and nobody sells it").
- **Households:** 3% a day reconsider where they shop, eat and live, and, for each of their workers, whether a better-paid job is open. Each adult out of work looks for a job every day (a 25% chance of taking the best-paid open one).
- **Migration:** after 20 days with nobody in it working, a household has a daily chance of leaving town that rises steeply as its savings run out: 4% × (savings shortfall)², where the shortfall is how far its savings fall short of 60 days of its cost of living (1 when broke). So it's 4% a day when broke, 1% at half the cushion, and a very rare 0.05% once savings cover 60 days. Owners (of an open business or homes they rent out) live off profits and rent and never leave for want of a job. When a job and a home with enough bedrooms are both free, a household moves in (a single or a couple, from the mix): each open job has an 8% chance a day of drawing one, and one of its adults takes the job.
- **Savings:** savings above $1,500 drift to a bank out of town; they come back when cash in hand falls below $150, and can be drawn on to invest.

### The outside world

- **Local-only goods** (meals and shelter) are never traded with the outside world. Groceries can be imported (Poor and Standard only, so eating out stays the way to better food) but not exported. Everything else trades both ways, with haulage (10%) on outside trade only: the town imports at the outside price + haulage and exports at the outside price − haulage. A business that can export prices locally between the two, so local trade wins first and only the surplus is exported.
- **The town pulls on outside prices.** Its net imports of a good (a 30-day average) multiply the price by e^(net imports ÷ depth). Each run draws a depth per good. Oil, power and water markets are shallow, so a town that keeps buying oil pays noticeably more, and one that floods the market with power drives its own export price down; produce, timber and furniture markets are deep, so export industries aren't crushed by their own volume.
- **Price indices.** Each good's outside price drifts with an index. Power and water follow the energy (oil) index only for their oil share (50%, 10%), so an oil spike raises their outside price by less than it raises oil, and a power plant no longer profits from an oil shock.
- A business whose good can be exported makes all it can **while the outside price covers a unit's inputs** (wages are paid anyway). It sells in town at no less than the outside price and exports the rest. When exporting stops paying, it makes only what the town buys, loses money, and in time lays people off.
- World prices drift about 1.5% a day. A shock moves the level they drift towards, which recovers over about 300 days.
- **Shocks are meant to hurt.** A timber crash cuts the timber price level to 35%; an oil spike multiplies the energy level by 2.5 (energy is a small share of most costs, so it mostly hits bills and the utilities).

### Interface principles

- **The map is the main view.** A top-down grid of flat tiles (land, roads, water, woodland), drawn with Canvas 2D. Buildings are rounded blocks filling their lots, outlined by quality, with the business's icon and, zoomed in, its name and quality mark; homes show dots for the households living there (households, not people); farms are striped fields; closed businesses are faded; the road leaving the map is marked "To the outside world". Drag to pan, wheel, pinch or double-click to zoom around the pointer, arrows and + / − / 0 on the keyboard; "Fit village" frames the built-up area. People walk the roads as small figures coloured by what they're doing (see The clock and people's days). Goods aren't drawn moving on the map yet (they move on the economy graph tab); vans bring them along real routes in step 2c. Selecting a building highlights its lot, fades the rest, and draws thin lines to where its staff and customers live, its suppliers and its owner.
- **The inspector is a floating card** next to the selected building, kept on screen, scrolling inside itself; on a phone it is a bottom sheet and the map moves the building up out of its way. It closes with ×, Escape or a click on empty map. Links in it (people, businesses) select that thing and pan the map to it; links on the other tabs come back to the map. Under its name and subtitle, each card is split into **tabs** (small pills that stick to the top as it scrolls, chosen by click or the arrow keys): a business has Overview (status, a row per line with its status, the log), Workers + Visitors (who is visiting now; each line's staff and customers), Production (each line's recipe drawn and its supply and demand), Finances (its money; each line's price and ledger) and Store / Stockpile (what each line took in and made today; nothing is kept overnight until 2c); a household has Overview, People, Needs & wants and Money; a block of flats has Overview, Residents and Costs. The chosen tab is remembered per kind of card while the page is open, so the next business opens on the same tab. A card with only one natural section (a closed business, an owner's house, the outside world) has no tabs.
- **A top bar** holds play and pause, the speed buttons (1×, 4×, 16×, 60×, Fast), the time and day, and the town's key numbers (households, people, people out of work, money in town, net from outside, wellbeing, and a warning if the money check fails).
- **A household's card** says whether it's a single or a couple and how many of them work, and lists its people: each one's name, job and wage, or "looking for work", their wellbeing and their own wants. Needs & wants groups the wants by person, with the home's shared needs under Home; the Overview says who went without a must-meet unit today and why ("Finn went without a 3rd and 4th portion: money ran short"). A line's staff are listed as people; a person's name links to their household's card (people get cards of their own later in Phase 2).
- **A tool palette** is docked beside the map, SimCity-style, each tool an icon and a label opening a small panel: open a business (kind and quality from the catalogue), build homes (home type and quality, with its cost), shocks, find (a list of everything, for the keyboard), the town picker and start over, and debug. New buildings go on the free lot the simulation finds; the map then selects and pans to them.
- **Tabs:** Map (the default), Economy graph (the old graph view, with the same card), Prices (the price board and the recipe book), Numbers (18 months of money and households, the town news, and all the numbers) and How it works.
- **A searchable recipe book** lists every recipe by its product as a card (inputs per batch → product), the catalogue's lines that use it, who in town uses it, its ideal cost, and each user's chain from ideal cost ÷ efficiency × markup to price.
- **One price board** shows every good quality by quality: the cheapest price in town, the outside price, an 18-month sparkline of both, and net trade per quality (← imports, → exports).
- **The player can open any kind of business in the catalogue at any quality its lines have recipes for**, or let it pick its most profitable quality. Players can also build any home type at any quality. Debug buttons force a business closed or add a worker.

- **A business reads like its lines, drawn.** A header (name, kind, quality, owner, when it opened, and a status sentence, with its daily chance of closing while in debt); its **money** (cash on hand, 30-day profit, and what goes to the owner; a business with several lines adds yesterday as one row per line, then the owner's dividends and what it kept); then **one block per production line**. Each block reads like its recipe: input boxes (the total used today, filled to the share of demand met, red when short) flow into an **efficiency** gauge, then into an output box (made today). Under the gauge, a visual breakdown: the staff's faces and wellbeing × the input quality chip (used → expected) = efficiency. A capacity bar shows made / can make today / output cap. Then a **Supply | Demand** panel (units made, crossed out if wasted, against customers, filled if served and hollow if turned away), worker slots up to the crew cap, named by role ("Chefs · culinary · no qualifications"; filled = staff, outline = an open job listed as "Now hiring · $X/day", red = a job it isn't hiring for) and a row per worker (a person, with a face for their own wellbeing), with a "new" tag for 30 days. Then the line's price with its 30-day trend arrow and its own ledger for yesterday (bought, wages, sold in town or exported, net; in a one-line business it also carries the owner's dividends and what was kept, so nothing is shown twice). Then the log. On the map, a household's shop, eat and work edges go to the business, once, whichever of its lines it uses.
- **Numbers first; what and why, not how.** Other views keep the shape: name, key numbers, one status sentence, details, decisions.
- **The recipe card adds up.** Each row is quantity actually used × price = cost, so the rows sum to the unit cost, and the footer compares it with the price. Below that is today's output and its one limit: customers, output cap, staff, or an input.
- **Details only when they matter.** Shortages show as red input boxes; what makes up efficiency is drawn, not written.
- **Qualities look the same everywhere.** On the map and in the panel: − Poor (faded, red), Standard (plain), + Good (green), ++ Enhanced (purple).
- **Services are diamonds, goods are circles.** Power, water, meals and coffee are services (`"service": true` in economy.jsonc): used where and when they're bought, never stored or carried. Their icons sit in a diamond (◆) on the graph and in the card's and recipe book's recipe chips; goods (which can be stored) sit in a circle (●). The map key, graph key and recipe book say so.
- **Model rules live in "How the model works" and "All the numbers"**, not in the inspector.

### Behaviour seen in test runs

These are typical outcomes across random seeds, not guarantees:

- A price ladder emerges: Standard groceries about $6.50, Good meals about $20, Enhanced meals $35–50.
- An Enhanced restaurant usually opens. Without Enhanced produce it runs at about 40% efficiency on Good produce, and its prices are high.
- A timber crash in a one-industry town still tends to spiral, and opening workshops first usually lets the town ride it out.
- A local Standard farm can't undercut imported Standard produce at its markup, so farms survive by supplying the qualities the world doesn't sell, or barely.
- Outside-owned rental blocks run down to Poor, while locally owned ones get renovated.
- Local utilities usually survive, undercutting imported power and water. If wages rise far enough, imports win and the local utility closes.
- Opening many businesses at once causes a labour shortage. Arrivals need a free home as well as a job, so wages keep rising until someone builds homes.

## Part 3: Limitations and open questions

- **Many numbers are judgement calls.** Examples include the quality satisfactions, the input-quality factors, the 5% and 60% pricing thresholds, 1.5 meals a day eaten out, and every crew and output cap in the catalogue. All live in `config/` and are listed in the page's "All the numbers" panel; none are derived from data.
- **Travel and cooking have no time cost.** Since v16 there are no trips to pay for; since v17 people walk the roads, but only to show the day the economy has already settled, so a long walk costs nothing yet. Shopping out of town is free to get to until step 2c makes it a walk; the only reason to cook rather than eat out is the 1.5-meals cap and the qualities each kind of shop is allowed. A household time budget would be the next step, and would let groceries and restaurants overlap in quality.
- **Labour has no quality.** Education would be its quality.
- **Caps are fixed.** A line's crew and output caps come from its catalogue entry; businesses can't expand, and there are no economies of scale.
- **Small lines can be stuck.** A line whose customers can't pay for one whole worker (a coffee bar selling 15 cups a day) can't afford the town's going wage, so it keeps a job open at an offer nobody takes, and never closes on that account.
- **No government, so no taxes, funds or politics.** The fund-accounting and political designs in Part 1 are unimplemented.
- **Space without effect.** Buildings stand on a map, but there's no land value, accessibility or commuting, so the bid-rent and accessibility ideas are unimplemented. New buildings take the free lot nearest the centre (rural ones the nearest just outside the village) until zoning decides where things go.
- **Exporters are price takers.** The world buys any amount at its price, so workshops compete for labour and timber but not for buyers.
- **Rents.** Rents are upkeep plus a markup whose level is an assumption, so building costs are never recovered through rent. Housing scarcity enters only through the sold-out rule.
- **Labour is lumpy.** A line pays whole workers. Shops and restaurants let a worker go when one fewer could still make everything customers buy; utilities instead price in their idle staff time (from the day they open).
- **Exporters set wages.** The outside world buys any amount, so in a full town wages get bid up towards what an exporting worker earns, about $180 a day in logging. A farm worker earns about $90, so farms struggle unless new homes bring in more workers. That's comparative advantage, and housing is the lever.
- **Calibration.** Prices, wages and recipe amounts were tuned so the starting town is roughly stable, not to match any real town.
- **Averages warm up.** A business's 30-day averages are plain averages of its days so far until it's 30 days old, so a new business isn't judged on a month of zeros.

### Version history

1. **v1:** households, businesses, three services, a World node, money as dots.
2. **v2:** competition between firms, prices, decision reasons.
3. **v3:** needs with icons, world prices, outside suppliers and trip costs.
4. **v4:** food from meals or groceries, efficiency, and service quality, plus the supply disruption.
5. **v5:** recipes, quality-weighted needs, housing condition and renovation, goods shown as icons.
6. **v6:** oil as an explicit input to Power and Transport.
7. **v7:** one unit-price system, one pricing rule set, buying by value, and uncapped utilities.
8. **v8:** per-business set-ups, a straight-line productivity curve, no quality clamp, cost-plus-markup pricing, and the "All the numbers" panel.
9. **v9:** core restructured into named phases; food as a fixed number of portions chosen for quality within a budget; savings drawn back from the bank when cash runs low.
10. **v10:** quality levels with quality recipes and per-quality prices; utilities as ordinary businesses that compete with imports; no capital charge; size and efficiency (staff wellbeing × input quality); new businesses choose a quality by expected profit; every recipe and setting read from `config/*.json`; a numbers-first inspector; quality marks on the map instead of money dots; homes built to a quality with fixed upkeep; any business at any quality; one price board.
11. **v11:** recipes as whole-number batches with compressing qualities (3 logs → 1 chair; timber, parts and produce re-unitised); config as JSON with comments; each household draws its own portions and eating-out limit; leaving town as a daily chance; only meals and homes local-only; wages capped at 85% of what a worker brings in, judged on expected sales; utilities hire ahead of demand; prices under cost catch up faster; averages warm up instead of starting at zero; "quality" replaces "tier" throughout; recipes list inputs per quality as lines (better meals and furniture take Standard plus each quality up to their own), with the worst line setting efficiency; entry counts jobs already open; arrivals scale with open jobs.
12. **v12:** a blended wants model (tagged goods, counted wants on Maslow levels, one value-per-dollar planner, unlocks by time, income and trying), specialist restaurants (bistro, noodle bar, café) with a two-product café kitchen, slowly drifting attitudes, wellbeing as 85% basics + 15% contentment, a moderately diminishing quality curve; outside prices follow oil only by their oil share, energy markets are shallow, and exporting stops when it doesn't cover inputs. Wages start 25% under the town's lowest and move in 10% steps (raises while unfilled, cuts when unaffordable, with staff free to quit); businesses lay off to make less when the last worker's output isn't worth their wage.
13. **v13:** a business catalogue replaces sectors and specialities: every kind of business is a list of production lines, each with a role, a recipe, fixed crew and output caps, its own wage and markup, sharing one till and one quality; nothing varies between businesses of one kind. Recipes are named by product; "utility" is a property of the good; recipe "lines" are now ingredients. The café runs a kitchen and a coffee bar with separate staff (coffee has its own recipe, from produce); the second-product mechanism is gone. Roles (with education levels) set a new line's first offer. Closing is a daily chance once in debt, growing with the debt relative to opening capital; the bankruptcy and "nobody would work there" rules are gone, and an unstaffed line never gives up. The inspector shows the till and one block per line.
14. **v14:** needs, wants, traits and attitudes defined in `config/needs.jsonc`: each need says what it counts (a tag on goods, a good, or a property a production line adds), how much in a small fixed vocabulary (a number, a trait, an attitude × a maximum, a share of another need, one need minus another), per day or week, its level, weight, curve, unlock, whether it must be met first, and whether it feeds basic wellbeing or contentment. Goods carry tags and lines' `adds` are properties; the planner works over the list, so a new need, want or product property needs no code. Behaviour is unchanged.
15. **v15:** a map. Every town is 128×128 tiles of land, road, water and forest with one road to the outside; every business and home stands on a lot the size of its footprint (per catalogue entry); homes come in three types (house, small flats, block of flats); the starting towns are laid out by hand, and new buildings take the free lot nearest the town centre (farms and logging camps the nearest at the edge of town). Map positions don't affect the economy. Starting homes now hold 1, 4 or 8 households, so Riverside has 33 homes (was 32) and Tiny 21 (was 19).
16. **v16 (Phase 2a):** households of people. A household is one or two adults (45% single, 55% couple, from `households.mix` in `needs.jsonc`) sharing a budget, a home and their attitudes; people are nodes of their own, each with their own traits (combined into the household's: portions and meals out summed, value of money averaged) and their own job. Staff, hiring, layoffs, pay cuts, job-hunting and counter-offers work on people; a household's income is its members' wages, and it leaves town only when nobody in it works. Transport is gone: the transport need, every recipe's transport input, the transport good and the bus company (its starting workers moved to the grocery and the diner); shopping out of town is free to get to for now. Couples roughly double the labour per home, so wages settle about 40% lower while household incomes hold up, and the extra workers let more eateries open. Behaviour changes a lot; the fingerprint baseline was regenerated.
18. **v18 (rebalance):** wages no longer collapse: first offers and the floor on pay cuts anchor to the median wage instead of the lowest; people won't take or stay in jobs paying less than their share of the cost of living (until broke and desperate); profitable lines with hard-to-replace staff give pay rises; leaving rises steeply as savings run out and is very rare with full savings; Poor groceries open by themselves. In Riverside over two years: lowest/median wage $25/$49 → $55/$66, closures roughly double (lines that can't pay a living wage close), ~4% out of work, a few fewer households.
17. **v17 (Phase 2b):** the minutes clock and people walking. `town.clock` counts game minutes; `advanceMinutes()` runs the unchanged daily `step()` at 03:00 and then plans everyone's day: workers walk in for their line's opening hours (new in the catalogue), stop for coffee on the way, take lunch at the household's meal place at their own time between 11:30 and 14:00, and one adult a household does the grocery run; everyone ends at home. People walk the roads at 5 km/h from entrance to entrance (routes from cached distance fields); their positions are worked out for any minute, so the page draws them smoothly. The page has a clock, speeds of 1× (a day in 2 minutes), 4×, 16×, 60× and Fast, walkers on the map, and "In now" on business cards. The economy is untouched: the fingerprint is identical, and a test checks the clock runs the same economy as `step()`.
19. **v19 (step 2c-1, part A):** parts are gone: the water works makes water from power and labour, and home upkeep is a plain cash cost by built quality, paid to the outside world (the same dollars the boxes of parts cost). Homes have bedrooms (house 3, small flats 2, block 1); households need enough of them (singles and couples 1). Power and water come in units a fifth the size (recipes, plant caps, outside prices and depths scaled to match), and a home uses its bedrooms × Poor 3 / Standard 5 / Good 7 / Enhanced 10 of each a day, by its quality now. Upkeep, build and repair costs are a base + an amount per bedroom (a 1-bedroom home costs what every home did, a 3-bedroom one twice that), and rent follows upkeep. `npm run balance` prints a balance report; `tests/balance-before-2c1.txt` holds the numbers before this step and `tests/balance-baseline.txt` after it. Big and good homes now cost much more to run (a Good house's bills are about $60 a day), so house owners save less and 2-bedroom flats fill less; the fingerprint baseline was regenerated.
20. **v20 (step 2c-1, part B):** needs belong to people. Each need says whose it is (`"for": "person"` or `"home"`); each person has their own amounts from their own traits and attitudes (now drawn per person), their own unlocks, strengths and weekly records, and their own wellbeing, which is their work speed; a household's wellbeing is its people's mean. The household still plans and pays as one: must-meet portions are filled round-robin across its people, each unit counts only for the person it was bought for, and the card says who went without what. A person's living share is their own cheapest diet plus an equal share of the home's costs. Coffee's `perPerson` flag is gone (every personal need is per person). The planner now scores each trial change from the rows it touches without making it, which keeps it as fast per household as before. `tests/needs.js` checks the planner (a single is planned exactly as before); the fingerprint baseline was regenerated.
