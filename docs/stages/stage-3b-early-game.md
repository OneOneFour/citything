# Stage 3b: the early game comes to life

Read `docs/plan-game-first.md` and `docs/stages/stage-3-build-mode-and-zoning.md` (its hand-off) first. This document is the task list for stage 3b, written from the owner's play-test of stage 3 (19 Dec 2026).

**Why (owner, 19 Dec 2026).** After zoning, nothing much happens for a long time at 1×: on the empty map the first household took 42–78 real minutes and five households 4–5 hours. The time a player waits for the town to start to come to life must be much shorter. In the early game, newcomers and businesses should be artificially eager to come. Homes should start as detached houses owned by the people living in them, with renters (flats) coming later; land value (stage 9) will refine that. And the town should say why it is the way it is.

**How the classic city-builders do it (the plan author's reading, 19 Dec 2026),** and what this stage takes from them:
- People come for the town, not for one particular job: residential demand starts high, newcomers fill any empty home, and look for work after they arrive.
- Low density first, denser later.
- Building is quick, and businesses come with all their jobs at once.
- Their economic calendar runs far faster than the day you watch. This game has one kind of day (owner, 18 Dec), so the speed has to come from the rates instead.

**Not in this stage.** Size-based check-ins (the time between check-ins growing with the town): kept for stage 11, where the reason is cost. Land value (stage 9). Redevelopment of houses into flats.

**Starting point.** Branch `stage-3b` from `stage-3`.

## Decided by the owner (19 Dec 2026)

- Early on, newcomers build their own houses cheaply and own them; flats to let come later. Cheating is fine here: the starter price stands in for construction until stage 6.
- In the early game, newcomers and businesses are artificially eager to come.
- Zones with no road beside them can be painted, but show a warning.
- Price trends come back (they went with the price board).
- Cards and the town should say why: why a business struggles, why the town is or isn't growing.
- The Economy graph tab is laid out on its own, not from the map: it keeps space between nodes, resizes itself, and has its own zoom and pan.

## Design

### The early game (`settings.jsonc` `earlyGame`; `economy/households.js`, `developers.js`, `business.js`)
- The town is in its **early game** while it has fewer than `earlyGame.untilHouseholds` households (30).
- **Settlers.** In the early game, a household arrives at each check-in (up to `earlyGame.settlersPerCheckIn`) while there is free residential land with a road and **work in prospect**: the people out of work are fewer than the jobs open plus the jobs the businesses the town wants (with a lot to go on) would bring. A settler builds its own house on the free residential lot nearest the centre, at `earlyGame.housePrice` ($200, paid to the outside world from the cash it arrives with), and owns it. It takes the best-paid open job if there is one; otherwise it looks for work like anyone else.
- **Eager businesses.** In the early game, a business the town wants opens at the next check-in when it has a lot (its chance is 1).
- **Whole crews (always).** A new business opens wanting the staff its expected sales need (its profit estimate's workers for each line), not one.
- **Homes after the early game.** Developers build flats to let, as in stage 3, once the town has `earlyGame.untilHouseholds` households, or once no house lot is free; before that, homes are the settlers' own houses.

### Saying why
- **What's holding the town back** (`whatHoldsTownBack(town)`, `developers.js`): one plain sentence from the town's state, e.g. "No newcomers: no jobs are open and no business is wanted", "Jobs are open but every home is full and there's no free residential land", "Businesses are wanted but there's no free zoned land for them".
- **A business's why** (`businessWhy(town, business)`, `business.js`): one line at the top of its card, numbers first, e.g. "Losing $40 a day: sold 12 of the 30 meals it could make", "Can't hire: nobody is out of work and there's no free home", "Cut off from the road".

### Price trends (`economy/history.js`)
- Once a day, the town keeps each good and quality's cheapest price in town and its import and export price, for the last 30 days (`town.priceDays`). The Town tab's price table shows a small trend line for each row. The save format goes to 2.

### The page
- Zoned land with no road beside it: a red hatch on the map while the zone tool or the zones overlay is open, and a count in the zone tool ("40 zoned tiles have no road beside them").
- The business card's why line, and the town's line in Town wants (and in the alerts when it is a land problem).
- The Economy graph laid out by its links (nodes keep their distance), resizing with the window, with its own zoom and pan.

## Tasks
1. (lead) Early game: settlers, eager businesses, whole crews, flats later; rule tests.
2. (lead) Saying why: `whatHoldsTownBack`, `businessWhy`; rule tests (each reason is true).
3. (lead) Price history, save format 2; tests.
4. (parallel) The Economy graph's own layout.
5. (parallel, after 1–3) The page: no-road warning, why lines, price trends.
6. (lead) Measure, smoke test, documents, hand-off.

## Done when
- On the empty map with a street and zones, at 1×: the first households arrive within two check-ins of zoning (12 real minutes), and the town has 10 households within 30 real minutes. (First guesses; measured on 3 seeds.)
- The bot's village still grows and its pairs still hold.
- Early on the town is houses owned by their occupants; flats to let come once it passes 30 households.
- `npm test` and `npm run smoke` pass.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

### What was built

- **The early game** (`economy/developers.js`, `business.js`, task 1). It runs while the town has fewer than 30 households (`settings.jsonc` `earlyGame`).
  - **Settlers** arrive while there is free residential land and work in prospect. Each builds its own house for $200 and owns it ("Ada's house").
  - **A wanted business opens at once** when it has a lot.
  - **Developers build flats to let only after the early game.** A test run gave 30 owner-occupied houses, then blocks of flats.
  - **Always:**
    - A new business opens wanting a whole crew; an exporter wants enough to reach its output cap. It keeps that crew through its first day and doesn't raise its offer during it.
    - Two opening estimates are now honest. Exports are valued at the export price, and staff at a newcomer's speed (0.85). Before, a farm opened on a profit it couldn't make, hired six, then let them go one by one.
- **Every street hour** (added after the owner asked for construction within a minute at 3×). The town's building steps are settlers, developers, newcomers and new businesses.
  - They run as building passes: 6 a check-in (`time.buildPassesPerCheckIn`), spread evenly through the review queue. The town's own review makes the last.
  - Their per-day chances are shared out over the passes, so the town reacts sooner without growing more in a day.
  - Running the queue in one go still equals the street.
- **Saying why** (task 2).
  - `businessWhy` gives a business's one line, numbers first.
  - `whatHoldsTownBack` gives the town's reasons, most pressing first.
  - `tests/why.js` checks that each reason is true.
- **Price history** (task 3): every good and quality's cheapest price in town, import and export price, kept once a day for 30 days. Save format 2.
- **The Economy graph** (task 4, a subagent).
  - It is laid out by its links: linked nodes pull together, every node keeps its distance, and labels don't overlap. It never reads the map.
  - It frames itself in the panel and re-frames on resize.
  - It has its own zoom (wheel or pinch), pan (drag) and a Fit button. Clicking a node still opens its card.
- **The page** (task 5, a subagent):
  - **No-road warning:** zoned land that no lot could use, because no road is near enough, is hatched red while the zone tool or the zones overlay is on. The zone tool counts it: "12 zoned tiles have no road near enough to build on".
  - **Why lines:** the why line starts every business card (red when losing, closed or cut off). Town wants has a "What's holding the town back" box, and the first reason shows as an alert.
  - **Price trends:** a trend line and the change over the days kept, on every row of the Town tab's price table. A business's Finances tab has its own price trend.
  - **Construction sites:** a new building is drawn as a site for its first 3 street hours, and its card says "Built today at 07:00 · building work until 10:00". This is page-only: the economy treats the building as built at once until stage 6.
- **Fixed along the way: rents ran away.** The building passes made newcomers try six times as often, and each failed try added full-homes demand in full to every rental. Riverside's rents climbed from $7 to $50–69 a night by day 45, with 30 homes free.
  - The full-homes demand is now added once a pass, at its stated size (0.1 nights a day).
  - A waiting list raises a home's rent only while no rented home of its quality is free (rule test in `tests/rules.js`).
  - Riverside's rents stay at $5–10.

### Done when: the figures

- **The first households within two check-ins, 10 households within 30 real minutes at 1×.** Both met, by a wide margin, after the hourly passes. On the empty map with the bot's first step (streets, homes, shops, workshops, farmland), on seeds 5, 9 and 13 alike, measured in street minutes after zoning:

  | | Street minutes | Real time at 3× | Real time at 1× |
  |---|---|---|---|
  | First business | 30 | 10 s | 30 s |
  | First house | 90 | 30 s | 1.5 min |
  | 5 households | 150 | 50 s | 2.5 min |
  | 10 households | 270 | 90 s | 4.5 min |

  On the page, zoning at 06:00 shows the first site at 07:00, about 20 s at 3×, because the first building pass falls on the hour.
- **The bot's village still grows, and its pairs still hold.**
  - Most people at once, by seed: 118–140 on seeds 5 and 9, against 102 and 105 before 3b.
  - Households by day 10: 29–31, against 5 before.
  - The empty map with no player stays empty.
  - With no tax the fund goes below zero on day 25; with far too much road, on day 16–17.
  - Money is conserved on every seed run, seeds 1–5 and 9; the worst error was $1.2e-10.
- **Houses first, flats later:** 30 owner-occupied houses, then blocks of flats to let.
- **Tests:** `npm test` (24 suites) and `npm run smoke` pass.
- **Scale:** at 5,000 people the slowest street minute is 29 ms (limit 80) and the average 1.4 ms.

### Fingerprint baseline

Reset with:
- the early-game rules;
- the hourly passes;
- the rent fix.

The price history changed nothing.

### Found along the way (not built)

1. **Shop prices run away.** It isn't new: stage 3 does the same. A shop that keeps selling out raises its price up to 20% a day, and nothing caps it, because households can't buy at the road out any more. In Riverside after 10–50 days:
   - groceries reach $25–85 a bag against $11–12 to import;
   - meals reach $50–120;
   - the price table shows Good coffee up 3,000%.

   They come back down once rivals open, but it makes the town hard to read. **Options:**
   - cap a shop's price at the import price plus a margin, since the town could always truck food in;
   - slow the rise;
   - leave it.
2. **The wait for the first pass.** The building passes fall on the hour, so the first site comes up to 20 real seconds after zoning at 3×. Size-based check-ins (stage 11) or a pass on zoning would shave it.
3. **The Economy graph never settles at Very fast,** because businesses open and close constantly. Millbrook's labels are about 7 px at Fit until you zoom in.
4. **Construction sites are drawn by the page.** A building that goes up while another tab is showing counts as new when the map first sees it.
5. **The "N people are out of work" reason shows as a standing alert** when it's the first reason. It may be noisy in a normal town.
6. **The early-game settlers count toward Riverside and Millbrook too,** since both start under 30 households, so the test towns now grow houses at their edges.
7. **The house price ($200) and the 30-household line** are first guesses in `settings.jsonc` `earlyGame`.

### How to play-test

1. **Start.** Run `npm run build`, open `city-game-exp.html`, and press **New game & save → Start a new game** on the empty map. That avoids continuing an old save; a stage 3 save is refused, since its format is older.
2. **Bring the town to life.** Build a street from the road out, zone homes, a block of shops, some industrial land and two big farm blocks, and run at 3×. Within a minute you should see sites go up: a farm or workshop, then settlers' houses, then a grocery. Click a site: "Built today at …".
3. **Houses, then flats.** The first 30 households own their houses (a household card says "Ada's house"). After that, blocks of flats to let appear.
4. **Read why.**
   - Every business card starts with its why line.
   - **Town wants** opens with what's holding the town back.
   - Zone some land far from a road: it's hatched red, and the zone tool counts it.
5. **Prices.** The Town tab's price table has a trend and the change for each good. Watch groceries and meals: that's the run-away in Found along the way, item 1.
6. **The Economy graph.** Scroll to zoom, drag to pan, **Fit** to frame, click a node for its card.
7. **The three questions** (plan, section 10), for this hand-off:
   - Was there a decision worth making every few minutes?
   - When something went wrong, could you find the cause from the map and the cards?
   - Did what you did change how the town turned out?

### Changes after the owner's play-test (19 Dec 2026)

- **Better qualities come as the town grows.**
  - A business opens by itself at Good only from 30 households, and at Enhanced from 80 (`entry.qualityFromHouseholds`). Kinds that come only in Good or better (the diner and the bistro) wait too.
  - Good recipes take 1.5× the power and water of Standard, Enhanced 2.5×.
  - In the early game, a kind nobody runs opens on any expected profit (`earlyGame.minProfitShareOfWage` 0), so Standard farms and logging camps can start a town.
  - Education for Enhanced is noted for when schools exist.
- **Why logging camps didn't open, made visible.** A Standard camp expected about $5 a day against the $30 a missing kind needed. The Town wants panel now lists "Considered, but wouldn't pay" with each kind's numbers (`town.considered`).
- **Power and water plants open only for the town's own use,** not for exports (`openMoreUtilities`).
- **Utilities moved to stage 3c,** from a design note by an Opus subagent and the owner's answers.
