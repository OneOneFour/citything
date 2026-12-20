# Stage 3h: the hourly clock

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3f and 3g, then `docs/proposals/3-flows-and-decisions.md` (step 3). This document is the task list. (Written 19 Dec 2026; on an independent review's advice the hourly clock comes **before** the power and water grid, stage 3i, so the grid is built hourly from the start rather than built per check-in and redone.)

**Why.** The owner: "having to wait until midnight just seems a bit of a vibe kill"; "on production it would be useful to see what its doing now". With everything at check-ins, the page can change only 4 times a day. Every game the research looked at (Cities: Skylines II, Factorio, Anno) updates flows far more often than decisions. The owner was open to "the hourly thing" or "a CS-style phased split", as long as it's clear.

**Starting point.** Branch `stage-3h` from `stage-3g`.

**Not in this stage.** Any change to decisions: prices, wages, hiring, opening and closing stay at check-ins (6 hours). Hourly decisions were tried: 6 suites failed and the bot's village did worse. Power and water by the hour (stage 3i).

## The cadences (in config)

| What | How often | Setting |
|---|---|---|
| Decisions: prices, wages, hiring, buying inputs, opening and closing, households' plans and shopping | each check-in (6 h) | `time.checkInMinutes` 360 |
| Building passes | 6 a check-in | `time.buildPassesPerCheckIn` 6 |
| Services by opening hours | each check-in (stage 3g) | building files' hours |
| **Flows:** making goods, the hourly record (and from stage 3i power and water) | 6 a check-in (hourly) | `time.flowsPerCheckIn` 6 |

`checkInMinutes` must divide evenly by `flowsPerCheckIn` (checked at load, like `checkInMinutes` dividing a day). On the page this is all clock time: "last hour" (or "last 2 hours" with 3 flows a check-in).

## Decided by the owner before the 3f–3i run (19 Dec 2026, after stage 3e)
1. `flowsPerCheckIn` 6: goods and services flow **every hour**.
2. **Speeds: 1× 2× 3× 5×, and Very fast goes.** The owner: "I'd ultimately like to remove Very fast and just use 1, 2, 3 (or 5) as speed settings, so please tune accordingly... but stuff should happen within the first 10 minutes of gameplay, at least using 2/3× speed." So:
   - the speed list in `settings.jsonc` becomes 1, 2, 3 and 5 (plus pause), and Very fast (with any code that exists only for it, such as skipping the street) is deleted;
   - **the early game is tuned** (every number in config) so that on a new empty map, playing at 2× or 3×, the first business opens, settlers arrive and a first shortage or want shows within **10 real minutes**; measure it (a headless run, in street minutes converted to real minutes at 2× and 3×) and report the times in the hand-off;
   - the smoke test's speed list changes to match.

## Design

### 1. Flows are queue entries
- Like today's building passes (`BUILD_PASS_AGENT`, `round.js:236-250`): `flowsPerCheckIn` entries spread evenly through each check-in's queue. Each is one pass over all open lines (and, from stage 3i, each grid).
- So chunked `runReviews`, saves made mid-check-in and "headless = on the street" keep working unchanged.
- **Not every business sees the same number of flows between its reviews** (the review measured it: businesses are more than a sixth of the queue in every starting town, so flows land among them). The rule below makes totals exact anyway.

### 2. Making goods in a flow
- **A cumulative floor:** by flow k of its plan, a line has made floor(plan × k ÷ flowsPerCheckIn) units, capped by capacity and inputs as today. Each flow makes the difference from the last.
- **Catch-up at the review:** at its next review, before planning again, a line first makes whatever of its last plan is still unmade (the flows that fell after its review). So a check-in's total is exactly today's, whatever the queue order.
- Output stays capped at expected sales (`line.plan`).
- Accepted cost: goods made in later flows reach a buyer's review only at the next check-in (up to 6 hours per step of a supply chain); stock buffers steady supply.

### 3. The hourly record
- Each line keeps its last 24 flows: made, sold, and (from 3i) power and water. Stage 3f's 4-step record becomes this.
- Saved; the save format goes up (older saves are refused, as always).

### 4. What the page shows
- The card's bars become hours: "Bags sold, last 12 hours". The now strip: "last hour: 1 bag sold, about 22 a day at this rate".
- Stage 3f's kW and litre figures stay on their check-in estimates until stage 3i.

### 5. The plan's text
- Amend `docs/plan-game-first.md` section 3.2 (the economy checks in 4 times a day: add that flows run between, and decisions stay at check-ins) and section 4's "production worked out through the day" (now: worked out by the hour, in flows).

## Tasks
1. (lead) Flow entries in the queue; the load-time check; goods per flow with the cumulative floor and the catch-up; the hourly record. Tests: chunked `runReviews` gives the same town as `runRound`; a save made mid-check-in round-trips; a check-in's output adds up to exactly today's for a business reviewed before the first flow and for one reviewed after it; changing `flowsPerCheckIn` to 3 keeps the day's totals; money conserved.
2. (parallel, after 1) The card's hourly bars and "last hour" (page); smoke check.
3. (lead) Speeds 1× 2× 3× 5×, Very fast deleted (owner): the speed list in `settings.jsonc`, the controls, the smoke test; the street and traffic still keep up at 5×. Tune the early game so the first business, settlers and a first want or shortage show within 10 real minutes at 2–3× (measured, reported).
4. (lead) Speed at 5,000 and 20,000 people (`npm run speed`; re-measure the slowest street minute, since earlier figures disagree: 22, 41 and 140 ms have been reported); amend the plan's sections 3.2 and 4; `DESIGN.md` Part 2; the bot on seeds 3, 5 and 9; hand-off.

## Done when
- A card's "last hour" changes every street hour.
- A check-in's output is exactly what it was before this stage, for every business.
- All suites pass; the street and headless towns match; the speed gates are met or the miss is reported to the owner.

## Hand-off
At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

## Hand-off (20 Dec 2026)

**Built**, on the stage's branch (from `stage-3g`; nothing pushed or merged):
1. **Flows in the queue** (`src/engine/economy/flows.js`, `round.js FLOW_AGENT`). `time.flowsPerCheckIn` 6 entries are spread evenly through each check-in's queue, flow k after floor(k × agents ÷ 6) agents, the last just before the town's review. On the street flow k runs in the check-in's k-th hour (a test). `checkInMinutes` must divide evenly by `flowsPerCheckIn` (checked at load, `time.js`). Chunked `runReviews` still equals `runRound`, saves made between flows carry on exactly, and the street and headless towns match.
2. **Goods per flow, with the catch-up** (`production.js makeOutput`, `makeInFlow`, `catchUpOutput`). At its review a storable-goods line works out the whole units it will make this check-in (`line.toMake`: the old rule's units). By the k-th flow since then it has made floor(toMake × the share of its open hours in those flows so far). Its next review first makes whatever is still unmade. So every check-in makes exactly what it planned, which is exactly what the rule before this stage made at the review. A test checks this for every line over a day of Riverside, including businesses reviewed before and after the first flow; another checks 0 to 7 flows between reviews; a third checks 3 flows a check-in.
3. **The hourly record.** `line.hours` holds what each line made and sold in each of its last `time.flowsKept` 24 flows (exports count as sold). `town.grid.hours` holds what each grid delivered and went short. They replace 3f's `line.steps` and `town.grid.step`. Save format 8.
4. **The page.** The card's bars are hours now: "Bags sold (and made, pale), last 12 hours" (`display.cardBarFlows` 12), with the hour now running and a time under every third bar. The "now" strip's tile reads "5 bags · sold in the last hour · made 4 · about 108 a day at this rate". The rate is the last 6 hours scaled to a day. A power or water plant's card is in kWh or litres. The dial's kW in use and kW can supply are now the same measure: an average an hour over the last day (`gridRecord`).
5. **Speeds 1× 2× 3× 5×** (`time.speeds`). Very fast and ½× are deleted everywhere: the controls, the loop, the "streets paused" note and its CSS, the views' paused branches, `runEconomyOnly`, `stopTraffic`, `veryFastMinutesPerSecond`, its street test and the smoke test's uses (it now skips the street with traffic, `skipStreet`). The smoke test expects exactly `1× 2× 3× 5×`.
6. **Power short clears at once.** The cause now also needs the building to be short *now*: its grid's share as last worked out is under 98%, or its latest purchase ran out (`gridTally[good].lastRanOut`, `grid.js currentShare`, a pure read). Building a transformer clears the red ⚡ discs the moment it is built, not up to a day later.
7. **The bot** (`tests/bot.js`) is reworked for 3g's land; see below. The early-game milestones are measured; see below. The speed measure times flows on their own and collects garbage before each street day (`npm run speed` runs node with `--expose-gc`). The construction site's 3 hours moved into config (`display.constructionHours`). `DESIGN.md` Part 2 is updated; the plan's 3.1 (speeds), 3.2 (flows), section 4, its appendices and its table are amended. The fingerprint baseline is reset.

**Choices where the document left room** (simplest reading; say if wrong):
- **Goods are made over the line's open hours, not evenly.** The document's floor was plan × k ÷ 6. With it, a farm's card read "Closed now · made 5 in the last hour". The floor now runs over the share of the line's open hours in the flows since its review, and falls back to even when the line is shut through all of them. The totals are the same.
- **Flows and building passes are ordered by their share of the check-in** where several fall at the same place in the queue. Without this, a town with no agents had all 6 flows first, which pushed its first building pass from 07:00 to 09:30.
- **kW is an average over the last day for both "in use" and "can supply".** An "hour now" in-use figure would still exceed supply because of the day's allowance, which stage 3i replaces. During a town's first day the record's hours are rounded up to whole check-ins, because a home buys a check-in's power at once.
- **"About N a day at this rate"** uses the last 6 hours, so one quiet hour doesn't read as zero.
- **The bot's budget:** after day 0, a step waits until the fund left after paying for it would last 60 days at the gap between upkeep and tax. The "grew" check uses the most households at once, which is the play-through's point. It still prints the count at the end.
- **The early game needed no tuning.** The first business, settlers, a first want and a first shortage all came well inside 10 real minutes at 2× and 3×, so no config number changed for it (table below). The queue-order fix above is what kept the first building pass at the start.

**The early game** (the bot, headless review by review). Each review's street minute is where the street runs it, so these times are the street's. Day 1 starts at 06:00. Real minutes = street minutes ÷ (speed × `streetMinutesPerSecond`).

| Seed | Start | First business opens | Settlers arrive | First want shows | First shortage felt |
|---|---|---|---|---|---|
| 3 | village script | day 1 06:30 · 0.3 min at 2×, 0.2 at 3× | 07:30 · 0.8 / 0.5 | 06:30 (farm) · 0.3 / 0.2 | 15:32 (lunch out: nowhere open) · 4.8 / 3.2 |
| 5 | village script | 06:30 · 0.3 / 0.2 | 07:30 · 0.8 / 0.5 | 06:30 · 0.3 / 0.2 | 15:30 (lunch out: nowhere open) · 4.8 / 3.2 |
| 9 | village script | 06:30 · 0.3 / 0.2 | 07:30 · 0.8 / 0.5 | 06:30 · 0.3 / 0.2 | 15:30 (the grocery turned customers away) · 4.8 / 3.2 |
| 3, 5, 9 | smallest start (a street, homes, farmland) | 06:30 (Hill Farm) · 0.3 / 0.2 | 07:30 · 0.8 / 0.5 | 06:30 · 0.3 / 0.2 | 16:07 (power short at a home, or lunch out) · 5.1 / 3.4 |

On the page a new building shows as a building site for 3 street hours, so the first business looks built by 09:30, about 1.8 real minutes at 2×. Before the queue-order fix, the first business would have opened at 09:30. On stage 3g's code it opened at 07:00.

**The bot** (seeds 3 / 5 / 9, 80 days; reported, not a pass mark). Most people at once: **50 / 44 / 42** (3g: 31 / 39 / 38; 3e: 19 / 74 / 60). Day 80: 25 / 25 / 24 households. Every check passes on all three seeds: the village grows, keeps within its budget (lowest fund $1,032 / $1,349 / $419), the empty map stays empty, and zero tax and overbuilding both run the fund out. The worst money error was 3.9e-11. The new script lays a short main street and one cross street off the road out, plus a transformer. It zones homes, shops, workshops, farmland on the clear land west and the south-east woods (agricultural), with a track to the woods and pylons to the woods, the river and the farmland. Its day-0 roads cost about $7,400. Later steps follow when the budget allows: a second cross street, a loop north, a farm lane and a longer track into the woods, a second transformer, and more homes. The second transformer ($2,000) and the last homes never fit the budget in 80 days. Jobs set the ceiling, not land or the script; see below.

**Speed** (`npm run speed`). A review takes 0.129 ms at 5,000 people (3g: 0.135; gate 0.3: **met**) and 0.204 ms at 20,000 (3g: 0.227). The 20,000 ÷ 1,000 ratio is 1.88 (gate 1.5: **missed**, as on 3f and 3g, where it was 2.0–2.1). One flow takes 0.09–0.13 ms at 5,000 people and 0.32–0.35 ms at 20,000: six a check-in is about 2 ms against the check-in's 2.9 s. The slowest street minute at 5,000 people is 31.7 ms measured alone and 56.9 ms in the full run after a garbage collection (gate 80: **met**). The 99th percentile is 13.3 ms and the average 1.5 ms. Without the collection the full run read about 200 ms. That is one major garbage collection of the 20,000-person towns measured before, which `node --trace-gc` shows at up to 212 ms. This probably explains why earlier figures disagreed (22, 41, 140 ms). The slowest minutes left are the street day's planning at midnight and the check-in boundaries (about 25–30 ms).

**Found along the way, fixed:**
- Flows in an empty town's queue delayed the first building pass by 2.5 street hours (see the queue order above).
- The speed measure's 140–210 ms "slowest street minute" was garbage left by other towns (see above).
- The construction site's hours were a number in the code (`construction.js`); they are now in config.

**Found along the way, not fixed:**
- **A farm still plans a quarter of its day in each check-in.** Its 00–06 and 18–24 check-ins are shut, so its produce for those is made evenly through the night (the card shows pale "made" bars at 04:00). Planning a check-in by open hours, as meals do since 3g, would fix it, but it changes check-in totals, which this stage kept fixed. For the owner.
- **Jobs set the village's ceiling.** At day 80 the bot's towns have 6–17 people out of work, while the farm runs 3–4 of its 6 crew and nothing is wanted ("No newcomers: no jobs are open and no business is wanted"). The farm doesn't hire up, so a second farm is never wanted, even with 360 tiles of farmland. A second logging camp is wanted but has no yard spot beside a road in the woods (the script's track serves one). Worth a look with the owner: hiring at exporters, or the entry rule's "fully staffed".
- Riverside's fingerprint towns average 47.8 households after 200 check-ins (3g: 38.3). Every row of the fingerprint moved, because the hourly records are new state and goods now reach buyers later. The tiny town's households are unchanged (9.1).
- Across midnight, the 24-hour kW can still slightly exceed what can be supplied, because power is a day's allowance that starts again at midnight. Stage 3i's hourly grid removes the allowance.
- In a town with very few agents, the flows and building passes bunch at the start of the queue, so its "hours" aren't street hours until it has a few dozen agents. Nothing is made in such a town anyway.

**Notes for 3i** (transformer tiers 10 / 25 / 60 kW; water along roads, with pipes for gaps):
- `runFlow` already calls `closeGridHour` each flow. Solve each grid there (supply against the hour's asks), and the dial's `gridRecord` gives kW for free. A transformer's tier in kW is units an hour, so its `usedToday` allowance becomes an hour's.
- "Power short" reads `currentShare` and `lastRanOut`. With an hourly grid it could read the grid's last hour instead.
- Households buy a check-in's power at their review. An hourly grid needs either per-flow household draws or the check-in's purchase spread over the hours.
- Power is about $2.65–3.11 a kWh (3f's note) and may want rescaling with kW tiers.

**Checks.** `npm test` passes: 31 suites, with the new `tests/flows.js` (48 checks). `round.js` adds the flows' places in the queue; `street.js` adds each flow running in its own street hour (Riverside and a 1,650-person town); `status.js` adds power short clearing at once. `npm run smoke` passes. Its new read-backs: the business cards' "last hour" changes within a street hour, and their bars read "… sold, last 12 hours" ("kWh sold, last 12 hours" on a power plant); the speeds are exactly `1× 2× 3× 5×` and 5× sets 5. Money is conserved. I looked at screenshots of a grocery's and a farm's Overview and of the Power overlay, in light and dark.

## How to play-test
1. `npm run build`, open `city-game-exp.html`, start a new game (older saves are refused: save format 8).
2. The speed buttons are 1×, 2×, 3× and 5×. Play at 2×: lay a street off the road out, zone homes and farmland, and zone the woods agricultural beside a track. Within a couple of real minutes a farm or logging camp goes up and settlers build houses. Within about 5, the wants panel says "Lunch out: nowhere open" or a grocery turns people away.
3. Open a grocery's card: "sold in the last hour" changes every street hour, and the bars show the last 12 hours. A farm makes its produce while it is open (06–14) and sells to the outside at its review.
4. Before any transformer, homes wear the red ⚡. Build one: the discs clear at once. The Power overlay's dial reads kW in use against kW it can supply, both averaged over the last day, so in use no longer runs past supply.
5. Run at 5× for a few days: the street and traffic keep up, and nothing skips the streets any more.
