# Stage 2b: real days

Read `docs/plan-game-first.md` first (section 3 especially), then the hand-off at the end of `docs/stages/stage-2-street-day.md`. This document is the task list for stage 2b. It changes a decision of the plan (section 3.2, "a round is numerically what the old code called a day"); task 9 updates the plan.

**Why (owner, 18 Dec 2026, after playing stage 2).** The street clock shows a day, while the economy's "days" (rounds) fly past twelve times as fast on the same screen. The owner wants one kind of day: the one on the street clock. Wages, rents, what people eat and what businesses make are all per real day. The economy still steps 12 times a day, so the town reacts within the day. Buffers are small enough that a bad business closes in about a week, and good businesses survive a bad patch.

**Decisions since this was first written (owner, 18 Dec 2026).** Keep the 24-minute street day. Things should move faster: a small community should grow in the first 30 to 45 minutes of play. Decisions every 6 street hours rather than once a day. Build it on its own branch, so stage 2 can be played in parallel. **As built, the economy checks in 4 times a day (every 6 street hours), and every decision happens at each check-in;** where this document says 12 check-ins or every 2 hours, read 4 and every 6. The rest of the differences are listed under "As built" at the end of the Design section.

**Goal.** One kind of day everywhere. Every amount is per street day. The economy checks in 4 times a day (every 6 street hours) and does a quarter of the day at each check-in. Money is split into twelfths; goods and services only ever change hands whole. Opening cash, reserves and closing are measured in days, so a failing business goes within about a week and a healthy one rides out a bad few days.

**Not in this stage.** No new player tools (stage 3). No change to traffic beyond reading daily rates. No business upgrading its quality.

**Starting point.** Branch `stage-2b` from `stage-2` (or from `game-first` once stage 2 is accepted and merged).

---

## Questions to ask the owner before starting

1. **How fast should prices and wages move, in days?** Today a price can rise 1.5% a check-in while sold out, which is about 18% a street day. A wage offer rises 10% after a job has stayed open for 2 check-ins (4 street hours).
   - Option A (recommended): keep about today's speed, written in days ("up to 18% a day; raise the offer after a job has been open 4 hours"). A few minutes at 1× still shows prices and hiring move.
   - Option B: about a third of that (6% a day; raise after half a day). Calmer, more realistic; changes take three times longer to see.
2. **How long is "about a week"?** A street day takes 24 real minutes at 1× and 8 at 3×.
   - 7 street days is about 2¾ real hours at 1×, or 56 minutes at 3×.
   - 5 street days is 2 hours at 1×, or 40 minutes at 3×.

   Today a business that fails takes a median of 73 check-ins to close (about 6 street days), so a week is about today's pace.
   - Option A (recommended): a failing business closes after **5 days** of losses on average, once its cash is gone.
   - Option B: 7 days.
   - Option C: make the street day shorter instead (say 12 real minutes at 1×), which halves every real-time figure but doubles the traffic's speed on screen.
3. **The buffers** (first guesses; worked example under "Money in days" below):
   - A new business opens with **5 days of its estimated running costs**.
   - It keeps a reserve of **10 days of running costs** before paying dividends.
   - It closes only when its cash is gone **and** it has lost money on average over the last 5 days.
   - A household keeps about **5 days of spending** as cash in hand.

   Recommendation: as written.
4. **A second meal needs a time of day.** With real days, a person who eats 2 meals a day needs somewhere to have the second. Add a **dinner** activity (17:00–21:00, at a diner, bistro or noodle bar), so second meals become evening trips? Recommendation: yes.

---

## Design

### Days and check-ins

- A **day** is a street day: 1,440 street minutes on the street clock. The page shows "Day 3 · 14:20", the same day number for the clock and the economy.
- A **check-in** is what the code calls a round: every business, home building, household and the town is reviewed once.
  - There are `checkInsPerDay` = 1,440 ÷ `time.checkInMinutes` = **12** a day, one every 2 street hours. Headless, they run back to back.
  - Check-in k of a day covers street hours 2k to 2k + 2 (check-in 0 is 00:00–02:00).
  - The economy knows the day (`floor(round ÷ 12)`) and which check-in of the day it is (`round % 12`). This is the only link between the two clocks, and it is fixed.
- **Every amount in `config/` is per day**: a wage, a rent, a need, a recipe's worker-days, a line's output cap, upkeep, a gateway's trucks. The numbers stay as they are, since stage 1 kept the old day's numbers; only their meaning changes back from "a round" to "a day".
- **The page never says "round".** The round counter moves to the debug panel. A card's "yesterday" figures are the last whole day's totals (12 check-ins added up).

### Money moves in twelfths

Dollars can be split, so every daily money flow is paid a twelfth at each check-in:
- wages (Ada's $96 a day is $8 a check-in);
- rent, upkeep, dividends, and the household's savings banked or drawn.

Nothing rounds.

### Goods and services change hands whole: the "due" rule

Anything counted in units (a meal, a bag of groceries, a unit of power, a chair) changes hands only whole. A daily rate becomes whole units at particular check-ins by one rule, with nothing rounded at the end of the day and nothing stored.

> **Units due at a check-in** = floor(rate × (s + 1) ÷ S + offset) − floor(rate × s ÷ S + offset), where:
> - rate is per day (or per week for a weekly want, with S counted over the week);
> - s numbers the check-ins in which the thing can be bought, counted up from the start of the town;
> - S is how many such check-ins there are in a day;
> - offset is a fraction from 0 to 1, from a hash of (who, what).

What that means:
- The units due over any stretch of check-ins add up to the rate over that stretch, give or take one unit, so over the days the totals are exact.
- Nobody stores a counter: the step number and the hash give it.
- The offset spreads people out, so the town doesn't all buy on the same check-in.
- When a rate changes (a want grows stronger, a household moves), the next check-in can be off by at most one unit.

Where the due rule applies:
- **Wants.** A person's daily want of each good is due by this rule, only in the check-ins that overlap the want's **window**, the hours it is bought in. The window comes from `behaviour.jsonc`: meals in the lunch and dinner windows, coffee in the café's first hours, groceries 9:30–20:00, and the open hours of the place for anything else. This replaces drawing a fractional want as a chance each round (`drawTodaysWants`).
- **Utilities.** A building's meter bills whole units of power and water by this rule over all 12 check-ins. This replaces billing each round rounded up, so a small café pays for half a unit a day as one unit every other day, not one unit every round (a limit in `DESIGN.md` Part 3 goes away).
- **Making storable goods.** A line makes a twelfth of its day's capacity each check-in. The existing part-made rule carries the fraction: a farm making 25 baskets a day finishes 2 most check-ins and 3 now and then. A workshop making 0.8 chairs a day finishes one a little more often than every other day.

### Daily allowances: services and trucks

- **A service** (meals, coffee) is made to order, up to the line's **capacity for the day**. Any check-in while the place is open can sell from what's left. If 20 people want lunch in the same two hours, all 20 are served while the day's capacity lasts. Once it's used up the place is **sold out for the rest of the day**; customers try the next place of the kind or go without. It starts fresh each day.
  - Unused capacity is not carried to the next day (a service can't be stored).
  - The line keeps one number, what it has sold today, reset at check-in 0.
  - The card says "Sold out by 13:00 on 3 of the last 5 days: 12 customers turned away."
- **A gateway's trucks** work the same way: 8 truckloads a **day**, imports and exports together, used first come first served through the day, fresh each day.

### Households: a budget for the day

- At its first check-in of the day a household sets its **budget for the day** by today's rule (must-meet needs the cheapest way, plus a share of spare income and savings), all per day.
- At each check-in it buys what is due, from places open now:
  - must-meet units first, the cheapest way;
  - upgrades only while what it has spent today stays within the day's budget scaled to the share of today's due units that have come up so far.
- It keeps one number, what it has spent today.
- **Needs are scored over the day**, not the check-in. A check-in where nothing was due is not a hungry one. A unit due when no open place had it counts as unmet. Wellbeing and contentment are smoothed over days.
- **Decisions about jobs, home and leaving** happen at any check-in, with daily chances converted to a chance per check-in (below), so someone laid off at 10:00 can be working elsewhere by 14:00.

### Rates and chances, in days

Every rate of change, chance and waiting period in `settings.jsonc` is written per day or in hours and days. The code converts:
- **A chance per day p** becomes 1 − (1 − p)^(1/12) per check-in.
- **A step per day** (a price rising up to 18% a day) is applied as its twelfth root at each check-in where its condition holds.
- **A period** ("after a job has been open 4 hours", "at most every half day") counts check-ins: hours ÷ 2.
- **Evidence for decisions** reads averages over days, not the last check-in, because a check-in's numbers are small (a grocery sells 2 or 3 bags in two hours). This covers "sold out", "losing money" and "under-used".
- Keys are renamed so their unit is plain: `raiseAfterVacantRounds` → `raiseAfterVacantHours`, `averagingRounds` → `averagingDays`, and so on.

Today's pace per street day is kept or slowed, by the owner's answer to question 1.

### Money in days: opening, reserve, closing

Buffers are measured in **days of running costs**: wages plus inputs plus utilities and haulage for a day, at its plan. `estimateCost` already gives the running cost of a plan.

| Rule | Today | Stage 2b |
|---|---|---|
| A new business opens with | its catalogue's `openingCost` ($900 for a café) | **5 days of running costs** |
| Dividends are paid from cash above | $1,500 (`dividends.buffer`) | **10 days of running costs** |
| It closes when | it is in debt, by a chance a round that grows with the debt | its cash is gone **and** it has lost money on average over the last **5 days**: checked at the day's last check-in, no chance involved |
| A closed business's lot frees | after 5 rounds | after 2 days |

Worked example, a café costing about $200 a day to run:

| Café | What happens |
|---|---|
| New and good | Opens with $1,000; makes a profit from its first days; builds up to its $2,000 reserve; then pays its owner dividends. |
| Good, then a rival opens next door | Loses money for a few days, drawing on its reserve; lowers its price; survives if it can compete. A run of bad days with cash left never closes it. |
| New and bad (nobody nearby) | Burns its $1,000 in about 5 days and closes. Its card says: "Closed: lost $190 a day on average for the last 5 days, and ran out of money." |
| Old and slowly failing | Drains its reserve over a week or two while its card shows the losses: time for the player to notice. |

**Households** work the same way:
- cash in hand of about 5 days of spending;
- leaving town when out of work, with the leaving rule's "cushion" measured in days of living cost (today 60 rounds, which becomes about 10 days);
- newcomers arriving with a few days of spending.

### The streets read daily rates

- The trip table's visits become **visits per day**: a household's purchases over its last day, by place and purpose.
- A person's street day (`traffic/demand.js`) makes each visit with a chance equal to its visits per day, as now. Since the rates are now per day, the trips shown are the day's real number.
- With question 4: a **dinner** activity, so a second meal is an evening trip.
- Freight rows are per day, and trucks a day = truckloads a day.
- Because the due rule puts purchases in their windows, a person's lunch trip falls in the same two hours as the purchase, although the street still draws its own trips (exact matching is not a goal).

### What stays the same

- The queue's order and its four parts.
- Reviews spread over each check-in's 120 street minutes; headless equals street.
- Money conservation.
- Whole units.
- The four uses of travel.
- The trip table's shape.
- Recipes and the catalogue's numbers.

### As built (lead, 18 Dec 2026)

These differ from the design above; each was the simplest way to do what it asked.
- **Four check-ins a day, every 6 street hours, with trading and every decision at each one** (owner: decisions every 6 hours). `time.checkInMinutes` is 360. A town starts at round 1, which is 06:00 of day 0, so the economy's day is always the street clock's day (`core/time.js`). Very fast moves the clock along with the economy.
- **No opening hours in the economy.** Wants fall due across the day's check-ins by the due rule, timed per person; they aren't held back for a window. The plan already keeps opening hours for the streets only, and gating purchases by hour would have made wants due in the 00:00 check-in go unmet.
- **A share of a need** (a cuisine is a share of meals out) is handed some of its base need's units by chance (its rate ÷ the base's), so it only comes due with its base.
- **The shopping budget** is worked out at each check-in: the must-meet units due now, the cheapest way, plus the check-in's share of a share of the day's spare income, and a check-in's share of the savings share. There is no stored "spent today".
- **Needs over the day:** each person keeps a rolling day's average of each need's units due and had (`person.needDay`), and needs, wellbeing and levels are scored on a day's worth of that.
- **Local haulage is billed by the share of a truckload a delivery fills**, not rounded up to whole truckloads: a day's deliveries made a quarter at a time would otherwise pay for four part-empty trucks.
- **What a business has to draw on** is its cash plus what its inputs in stock cost it (`inputStockValue`): a shop that has just filled its stores isn't broke. It closes when that is gone and its profit average is negative, having been open 2 days. It opens with 2 days of its expected running costs and keeps 5 days of them before paying dividends.
- **Averages are rates a day** (each check-in's flow ÷ its share of a day, over `pricing.averagingDays` 2), and `node.yIn`/`yOut` and `line.lastRound` are yesterday's totals.
- **A service's selling out** is recorded per day (`line.soldOutDays`, the check-in by which the allowance ran out) for its card.
- **The trip table:** visits are written at the household's last check-in of the day from that day's purchases; home and work are kept current at every check-in.
- **The dinner activity (question 4) is not built:** the question wasn't answered.
- **Rates keep the stage 1 pace per street day** (question 1, option A, by default): a price can rise up to 20% a day, a wage offer after a job has been open 6 hours, hiring and the other chances about as often per street day as before.

---

## Tasks

1. **(lead) Days and the due rule.**
   - `checkInsPerDay`, `dayOfRound` and `checkInOfDay` in `round.js`, and the due rule as one function in `core/` (`unitsDue(rate, step, stepsPerDay, offset)`).
   - `tests/due.js`:
     - units due over 12 check-ins add up to the daily rate to within one unit, and over 30 days exactly to the floor of the total;
     - always whole;
     - offsets spread 100 people's single daily meal over the window's check-ins;
     - a weekly want.
2. **(lead) Config in days.** Go through `settings.jsonc`, `economy.jsonc` and the building files.
   - Label every amount per day.
   - Rename every `…Rounds` key to hours or days, and convert chances, steps and periods as in "Rates and chances".
   - Set the buffers and closing values from the owner's answers.
   - Write each change and its reason in the file's comments and this stage's hand-off.
   - Config checks reject the old key names with a message naming the new one.
3. **Money in twelfths.** Wages, rent, upkeep, dividends and banking paid a twelfth a check-in. Rule tests:
   - a worker's wage over 12 check-ins is the day's wage;
   - rent likewise;
   - money conserved.
4. **Households.**
   - Wants by the due rule in their windows, the budget for the day, needs scored over the day, and daily chances for jobs, home and leaving.
   - Remove `drawTodaysWants`'s chance draw for fractions.
   - Rule tests:
     - a person with 2 meals a day buys 2 meals a day, in the meal windows;
     - a want with no open place in its window goes unmet and the card says so;
     - the day's spending stays within the day's budget.
5. **Businesses.**
   - A twelfth of a day's making per check-in.
   - Services' daily capacity, and the gateway's trucks a day.
   - Utilities billed by the due rule.
   - The opening stake, the reserve and the closing rule.
   - Price, wage, hiring and layoff rules reading averages over days.
   - Rule and explanation tests:
     - a café with daily capacity 30 serves a lunch rush of 20 in one check-in and is sold out after 30;
     - a business with no customers closes after the set number of days with cash gone, and its card's reason matches its ledger;
     - a profitable business that loses money for 2 days with cash in hand does not close;
     - a small line's power bill over 10 days equals its use, not its use rounded up per check-in.
6. **Streets.**
   - The trip table in visits per day; freight per day.
   - The dinner activity (if the owner says yes).
   - `tests/demand.js` and `tests/movers.js` updated.
   - Headless equals street still holds (`tests/street.js`).
7. **(parallel, after 3) Page.**
   - "Day N · hh:mm" from the street clock; the round counter only in the debug panel.
   - Every figure per day ("yesterday" = the last whole day's totals).
   - "Sold out by …" and closing reasons in days.
   - No "round" or "rounds" anywhere visible.
   - The "How it works" text rewritten for check-ins.
8. **Invariants and checks.**
   - `tests/invariants.js` gains: units bought by a household over a day equal its units due, less those that went unmet.
   - The fingerprint baseline is reset, with the reason in the commit.
   - `npm run smoke`.
   - One run of at most 4 seeds through the street for 20 days (crash and money check).
9. **(lead) Documents.**
   - The plan's section 3.2 ("A round is a twelfth of a day: a check-in"), section 4's Stock and Scheduler rows, and the appendix line on rounds.
   - `DESIGN.md` Part 2: rounds, reviews, producers, needs, and Part 3's whole-units limit.
   - `README.md`.
   - The hand-off below.

---

## Done when

- `npm test` and `npm run smoke` pass.
- The top bar shows one day: "Day N · hh:mm", where N goes up at midnight on the street clock. No other counter of days moves on the page, and the word "round" appears nowhere a player can see.
- Every amount on every card is per day and matches the config (a $96-a-day wage shows "$96 a day").
- Over 10 street days in Riverside:
  - money is conserved;
  - goods are whole;
  - each household's units bought plus units unmet equal its units due.
- **Closing (play-through pair, one seed):**
  - A café opened by the debug tool where nobody can reach it closes within the set number of days (5 or 7, from question 2), with its reason on its card.
  - The same café opened in the middle of town is still open after 20 days.
- **A good business survives a bad patch:** a profitable business made to lose money for 2 days (a rival opened beside it for those days, then closed) does not close.
- At 1× in Riverside, a price or a hire visibly changes within 10 real minutes, and the news strip reports it.
- Headless and on-street fingerprints match.
- The stage 2 scale gate still holds: one street minute under 80 ms at 5,000 people.

## Hand-off

At the end, add below this line: the owner's answers, what was built, anything left undone, a "Found along the way" list, and how to play-test.

### What was built

- **`core/time.js`** holds the time rules:
  - check-ins a day (4, every 6 street hours) and the share of a day each does;
  - the day and check-in of a round;
  - daily chances, steps and periods converted to check-ins;
  - the due rule;
  - the first round lined up with the clock (round 1 is 06:00 of day 0).
- **Config in days:** every key that counted rounds now counts hours or days, and every chance is per day. `openingCost` is gone from the building files, `"per": "round"` needs are `"per": "day"`, a worker-round is a worker-day, and gateways have `trucksPerDay`.
- **Households:**
  - money moves a quarter of the day at a time (wages, rent, banking);
  - power, water and wants are bought as whole units as they fall due, with a share of a need handed out from its base need's units;
  - the budget is set at each check-in;
  - needs are judged over the last day;
  - chances are converted from per day;
  - trip rows are written from the day's purchases.
- **Businesses:**
  - storable goods: a quarter of the day's capacity at each check-in;
  - services: a day's allowance, with selling out recorded per day;
  - meters carry the part of a unit to the next bill;
  - money in days: an opening stake of 2 days of running costs, a 5-day reserve before dividends, and the closing rule (money = cash and inputs held);
  - wage periods in hours, and the price step per day;
  - a service's leftover allowance is exported, and stores are trimmed to their caps, only at the day's end.
- **The outside world:** trucks are a day's allowance, haulage is billed by the share of a truckload, and world drift is per check-in.
- **The street:** the clock always moves with the economy (Very fast too), and starting households' commutes are in the trip table from the start, so the page opens at 06:00 with people walking.
- **The page** (a subagent, reviewed):
  - "Day N · hh:mm";
  - every figure per day, with yesterday's ledgers from the day's totals;
  - waits in hours and days;
  - sold-out lines;
  - Finances show the stake, the reserve and how close the business is to closing;
  - "How it works" is rewritten;
  - the smoke test fails on any visible "round".
- **Fixed along the way, both affecting stage 2 too:**
  - building a town drew attitudes from every resident for each new household (the guard tested round 0);
  - a household moving was briefly indexed in a neighbour's unit, which rebuilt the town's whole index of who lives where on every move.
- **Tests:** suites moved to days, plus a due-rule test in `tests/units.js`. The closing rule test covers money with cash, money in inputs, being too new, and making money. The fingerprint baseline was reset (behaviour changed on purpose). `tests/report.js` counts days.

### Done when: the figures

- `npm test` (16 suites) and `npm run smoke` pass. The smoke test sees "Day 1 · 23:51 → Day 2 · 00:11", 24 card tabs render clean, and no visible "round" on any tab.
- **One day:** the top bar shows "Day N · hh:mm" from the street clock. The economy's day equals the clock's at every check-in, Very fast included (`tests/street.js`).
- **Amounts per day:** a wage, rent or price on a card is the config's daily figure. Over 300 days the due rule's units add up to the daily rates to within one unit, and every day is within one unit of its rate (`tests/units.js`). Money is conserved (invariants, scenarios).
- **Closing (a one-seed play-through pair, run by hand, not yet in `npm test`):** a café opened where nobody can reach it closed after 5¾ days (seed 5) and 5½ days (seed 9): "Closed: lost $56 a day on average over the last 2 days, and ran out of money". The same café in the middle of town was open after 20 days on both seeds. That is a little over the 5 days asked for: a café with no customers lays off its staff and burns its stake slowly.
- **A good business survives a bad patch:** Riverside's grocery, cut off from its customers for 2 days, went from $3,936 to $2,554 in cash, stayed open, and was back to $534 a day profit 5 days later.
- **Headless = street:** the fingerprints match for 60 check-ins on two seeds.
- **Scale:** at 5,000 people a street minute takes 1.2 ms on average and about 30 ms at worst (gate: under 80). Reviews cost 0.11 ms each at 5,000 people and 1.45 times as much at 20,000 as at 1,000 (stage 1's limits: 0.3 ms and 1.5×).
- **How long businesses last:** over 30 days in Riverside and Millbrook (seeds 1–3), the businesses that closed had been open 4–30 days (median about 8). A hopeless one goes in 4–6.

### Found along the way (not built)

1. **Too many small businesses in Riverside:** 14–19 open for about 41 people at times, many of them cafés. The entry chances keep stage 1's pace per day, and businesses close more slowly than they open. Options: lower the entry chances; open a new one only after the kind has sold out for a day or two; or leave it for stage 3's zoning to limit.
2. **Millbrook's wage slide** (stage 1's open problem) still happens: the median wage falls from $72 to about $5 by day 61, because the road out's 8 trucks a day can't carry its exports.
3. **New shops buy far more stock than their stake.** The Corner shop opened with $390 and bought about $1,400 of produce on its first day. It doesn't close for it (inputs held count as money), but its cash sits deep below zero. A stake that covers a first fill of its stores, or buying only what cash allows, would be tidier.
4. **Power Co. sells out by midday** and turns away about 130 units a day with one worker. The town buys the rest from the network at a premium. The utility hiring rule hires only while it isn't losing money.
5. **Wants have no time of day.** They fall due across the 4 check-ins whatever the hour (the design said meal windows). The streets still show trips at sensible times.
6. **Very fast is very fast:** about 70 days a real second in Riverside. A cap (say 1 day a second) may be kinder.
7. **No dinner trips** (question 4, unanswered).
8. The config key `time.checkInMinutes` still says "round" (the Numbers page relabels it).
9. A café opened by itself once paid wages with a day capacity of 0 (seen once on the page; not looked into).
10. A tiny haulage payment shows as "−$0" in ledgers.

### How to play-test

This stage is on branch `stage-2b`, in its own folder, so `stage-2` stays playable in `tiny-town`.

1. `cd ../tiny-town-stage-2b && npm run build`, then open `city-game-exp.html` from that folder. Riverside opens at **Day 1 · 06:00**, with workers already walking.
2. **One day:** the clock and the day go together. Watch midnight: "Day 1 → Day 2". At 1× a day takes 24 real minutes; the town takes stock every 6 minutes (every 2 at 3×).
3. **Amounts are per day:** click a worker's household or a business. "$96 a day" means a day of the clock you're watching. "Yesterday" is the last whole day; before the first midnight the cards say there isn't one yet.
4. **A café's day:** open its card on the Production tab: "sold so far today", and "Sold out by 18:00 on 3 of the last 5 days" when it can't keep up.
5. **Money in days:** a business's Finances tab shows what it opened with (2 days of running costs), the reserve it keeps (5 days), and when it's losing money, how many days it has left: "Losing $60 a day: $917 left to draw on, about 15 days".
6. **Failure in days:** open a business with the debug tool somewhere nobody needs it, and watch it close within about a week of the clock (a couple of minutes at Very fast), with the reason on its card.
7. **Does it feel right?** Do prices, hiring, openings and closings move often enough at 3×, and is a week too slow or fast for a bad business to go? The numbers are in `config/settings.jsonc` (`closing`, `dividends`, `pricing.stepPerDay`, `entry`, `migration.arriveChancePerDay`), all per day.

### Change after the hand-off (owner, 19 Dec 2026)

- **A 5× speed.** The speed buttons now come from `settings.jsonc` `time.speeds` (½×, 1×, 3×, 5×), with Very fast after them. At 5× a day takes 4.8 real minutes and the town takes stock about every minute. The streets are still simulated at 5× (the plan said up to 3×). A street minute at 5,000 people averages about 1.2 ms, so 5× costs about 6 ms a real second. Stage 5's lane traffic will have to hold 5× too.
- **Every timing number of this stage is in the config files**, so it can be rebalanced without code:
  - `settings.jsonc`:
    - `time.checkInMinutes`: how often the town takes stock (360 = every 6 hours; start hours must fall on a check-in).
    - `street`: `minutesPerSecond`, `startHour`, `speeds`, `standardSpeed`, and `veryFastMinutesPerSecond` (a limit on Very fast, null for none; 1440 is a day a second).
    - `pricing`: `stepPerDay`, `belowCostStepPerDay`, `averagingDays`.
    - `wages`: `raiseAfterVacantHours`, `cutEveryHours`, `giveUpAfterHours`.
    - `hiring.chancePerDay`, `hiring.minCashDays`, `layoffs.chancePerDay`.
    - `closing`: `openingStakeDays`, `openingStakeAtLeast`, `lossDays`, `goneAfterDays`.
    - `dividends`: `reserveDays`, `sharePerDay`.
    - `wellbeing`: `smoothingDays`, `needsOverDays`.
    - `choice.reconsiderChancePerDay`.
    - `migration`: `jobFindChancePerDay`, `arriveChancePerDay`, `mostPerCheckIn`, and in `leaving`: `graceHours`, `chancePerDay`, `minChancePerDay`, `cushionDays`.
    - `entry`: `noneChancePerDay`, `chancePerDay`, `newQualityChancePerDay`.
    - `homes.decayPerDay`.
    - `savings.bankSharePerDay`, `shopping.budgetShareOfSavingsPerDay`.
    - `production`: `utilityDemandAveragingDays`, `soldOutDaysKept`.
    - `world`: `recoverDays`, `revertPerDay`, `noisePerDay`, `eventChancePerDay`, and `loggingReopen.afterClosedDays` / `chancePerDay`.
  - `needs.jsonc`: `culture.stepsADay` and `unlock.afterDays`; `economy.jsonc` `world.gateways.trucksPerDay`.
  - Three values that had been written into the code moved to config at their old values (the culture's 12 steps a day, the $100 least opening stake, 5 days of selling out kept), and so did two windows that were a day (needs judged over, utility demand averaged over). The fingerprint is unchanged.

### Timers in one place (owner, 19 Dec 2026)

- **Every clock and ratio is in one section, `time`, at the top of `settings.jsonc`:**
  - `checkInMinutes` (was `economy.roundStreetMinutes`);
  - `streetMinutesPerSecond`, `startHour`, `speeds`, `standardSpeed` and `veryFastMinutesPerSecond` (were `street.*`);
  - `timeAcceleration` (was `traffic.timeAcceleration`).

  The `economy` and `street` sections are gone, and so is the word "round" from the config. Each rule's own waits and rates (in hours, or per day) stay with their rule.
- **A check-in that doesn't divide a day is refused** when the config is read, with a message listing the lengths that do.
- **Changing `checkInMinutes` only changes how often the town takes stock.** The test suite passes with 360 and with 120 (every 2 hours), and money is conserved with both. Two things relied on 4 check-ins a day and were fixed:
  - home cooking (portions less meals out) now falls due by its own rate, instead of one check-in's portions less another's meals;
  - the movers test settles its town for a day and a half rather than a fixed number of check-ins.

  The fingerprint baseline was reset for the first of these.
- **Changing `timeAcceleration`** changes how long trips take in clock time. Four travel settings are tuned to today's 10 and would want rescaling with it (the `time` section's comment names them).

### Accepted (owner, 19 Dec 2026)

Accepted, with the 5× speed and the `time` section added after the hand-off. Merged into `stage-2`, then with stage 2 into `game-first`. The `stage-2b` worktree and branch were removed. Found while merging: the worktree's `node_modules` link had been committed, which replaced the main checkout's packages on the merge; the link is untracked again, `.gitignore` ignores `node_modules` as a link too, and the packages were reinstalled with `npm ci`.
