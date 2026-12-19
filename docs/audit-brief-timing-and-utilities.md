# Audit brief: timing, utilities and why the early town struggles

Written 19 Dec 2026 at the end of stage 3d, for a separate, deeper diagnosis session. It records what the owner has noticed, what we found and fixed, what we suspect, and the options discussed. Read `docs/plan-game-first.md` (especially section 9, house rules) and the hand-offs of stages 3c and 3d first.

**State of the code.** Branch `stage-3d` (last commit `3ac5ce5` or later), built on `stage-3c`, on `stage-3b`, on `stage-3`. None of them is merged into game-first or main, and nothing is pushed. `npm test` (26 suites) and `npm run smoke` pass. `npm run bot` **fails** its growth checks (see below).

## What the owner has said

- "it's really hard to debug why power or water aren't working when there is capacity ... i'm worried places are not buying power properly when its made available instead waiting for their next buying phase"
- "we should probably show power usage in real time? that is estimate how much stuff is using RIGHT now rather than an end of day calculation? same for water too potentially? maybe that changes the meaning of a service though..."
- "having to wait until midnight just seems a bit of a vibe kill for a lot of stuff? also on production it would be useful to see what its doing now? maybe we supply services in 2 hour or more rapid steps? (are we already doing that?) ... i think it would be nicer or more cool"
- "i think this requires a much deeper audit"

Standing preferences (see the memory notes): game-first, simple and readable rules, prefer deleting mechanisms to adding them, no tuning loops, tests check that rules do their job (not stability), every timing number in config, UI shows numbers first in plain words.

## How time works now (verified in the code)

- **The street clock** runs one street minute a real second at 1× (`time.streetMinutesPerSecond`). A day is 1,440 street minutes, so 24 real minutes at 1× and 8 at 3×.
- **Check-ins:** `time.checkInMinutes` is 360, so there are 4 a day. At each one every business, home and household reviews once; the reviews are spread evenly across the check-in's street minutes (`street.js` `reviewsDueBy`). All amounts are per day and scaled by `dayShare()`.
- **Build passes:** `time.buildPassesPerCheckIn` is 6, so about hourly. Newcomers, settlers, developers and new businesses are considered at each.
- **Every check-in:** prices, wages, hiring, buying and making goods, rent, and the decision to close.
- **Every check-in since 3d, and at once when the map's layout changes:** each power grid's share (`grid.js` `refreshGridShare`).

Things that wait for **midnight**, or show **yesterday**:
- **A service's allowance.** Power, water, meals and coffee are services, not stock. A line gets one allowance a day (its `capDay`), sold first come first served at any check-in, and reset at the day's first check-in (`production.js` `planCapacity`: `serviceDay`, `servedToday`). So a water works that could cover a whole day sells out by mid-afternoon if the morning and midday took it all. The new counts show this as "ran out".
- **Allowances on the way in and out of town.** Transformers' allowance (`transformer.usedToday`) and gateways' truck spaces (`gateway.spacesUsed`) both reset at midnight.
- **Cards.** Business cards show mostly yesterday's totals (`line.lastRound`, folded at the day's last check-in): sold, made, revenue. There are 62 "yesterday" uses in `src/ui/inspector.js`. A business can change a lot in the morning and its card won't say so until the next day. This is probably the biggest single cause of the "wait until midnight" feeling.
- **The trip table's visits** are written at the day's last check-in, and the street plans each day at midnight. Since 3d, though, a change of home or job re-plans the rest of that person's day.
- **Price history** is kept once a day.

## What stage 3d found and fixed

1. **Shares only at midnight.** A grid's share used to be worked out once a day, so a plant opening at 7 am didn't help until the next day. Now it's worked out each check-in and on any layout change, and a plant in its first day counts at full output.
2. **Impossible outside prices.** Water was capped at an import price, though water never comes from outside. So a water works that sold out stayed at about $2 a unit. Its affordable wage was also worked out at an export price that can't happen (`affordableWage` with `isExporter`), so it never hired. Water is now local-only (`economy.jsonc` `localOnly`). `grid.js` `tradesOutside` gates the import cap, the export floor, the affordable wage and an exporter's hiring, so power is bound by outside prices only on a grid with a transformer.
3. **Plants multiplying.** The town opened power plant after power plant with one worker each, all losing money, because `openMoreUtilities` counted understaffed plants at their staffed capacity. Now a plant with room for more staff counts at its full output, and transformers count for power.
4. **Every ask is counted.** On each home and business (`node.gridTally[good]`, today and yesterday): asked, refused (the grid was short), bought locally, imported, ran out, couldn't pay, cost. `gridReport(town)` adds them up by grid, with a row per plant (crew of max crew, output a day of the most a day, price, sold today). The Power overlay shows them.

## Where the bot's village stands (the main open problem)

`npm run bot` (the village script on the empty map, 80 days):

| Version | Seed 5 peak | Seed 9 peak |
|---|---|---|
| Stage 3c | 89 | 89 |
| 3d grids only (`58fb04f`) | 72 | 88 |
| Water branch only (`43c4316`, water works by the river, town-wide power) | 92 | — |
| Both merged (`b4972a0`) | 38 | — |
| Now, with the fixes above (`329cd9a`) | 49 | 39 |
| Now, but with the fresh-water rule switched off | 59 | — |

What the traces showed (a copy of `tests/bot.js` with a debug print per day of every business's lines and every grid; see "How to look" below):
- **Wages fall very low.** Power plants pay $11–23 a day, the water works $31. Many households then can't pay for water: water's "couldn't pay" is 20–50% of what's asked.
- **Power plants lose money and their affordable wage is $0.** Their price is capped at the import price (about $2.74, a legitimate cap since the bot has a transformer), but with one worker their cost is $3–5 a unit.
- **The water works must be by the river,** 40–55 tiles from the homes. That's a walk of about 70–95 street minutes, so lateness probably cuts its working time.
- **The water works hires and then lays off.** It went to 4 operators by day 8, back to 1 by day 12, then back up. Layoff and hiring may be flip-flopping.
- **The fund runs out.** Day 0 roads, transformer and pylons leave about $6,400. The day-20 step ($5,500+) and the second transformer wait for weeks, so the village never gets its farm lanes.

## Questions for the audit

1. **Wages.** Why do wages spiral down to $11–30 a day? The wage rule cuts while losing money (`wages.cutShare`, `cutEveryHours`). Losses from utilities and imports may feed a cut-and-starve loop. Is a wage floor, or a wage tied to living costs, the simpler rule?
2. **Utility economics.** Can a one-worker power plant ever beat the import price? Look at the recipe (labour, output, inputs of water) against `gridImportPremium`. Should an understaffed plant price at full-crew cost?
3. **Two layers of rationing.** A grid's share is a random lottery based on yesterday's asks against a day's supply, and a plant's daily allowance can then still sell out. Is one rule enough? For example, drop the lottery and let the plant's allowance, sold in random order each check-in, do the rationing.
4. **Services by the day.** Supplying a service per check-in (a quarter of the day's output each time) would make "ran out by the afternoon" impossible except at a peak. Power could become a rate (spare capacity lost) while water keeps a daily allowance, standing in for a reservoir: two different characters.
5. **Businesses' asks don't add up.** A business asks for its last meter reading but pays for what it used, billed later (`billMeters`). If the plants have sold out by then, it used power it never paid for. Should a business's use be limited by what it was actually sold?
6. **Check-in length.** Would 2-hour check-ins (`time.checkInMinutes` 120, 12 a day) feel livelier at an acceptable cost? Everything is per day, so the rules should hold, but check the due rule, `chanceThisCheckIn`, the averaging windows, and speed. The speed measure is in `tests/big-town.js`: at 5,000 people, about 0.11 ms a review; the slowest street minute was about 22 ms against a limit of 80. Twelve check-ins means about 3× the reviews.
7. **What the player sees.** Cards and the overlay could show "now": this check-in's figures as a daily rate, filling in as reviews run, beside yesterday's, with a sparkline of the last 8 check-ins. This is display only.
8. **Distance.** Riverside work 50 tiles from home is a long walk. Is lateness (`travel.js` `lateness`) what keeps the water works short, and should the early game care?

## Options discussed (none chosen yet)

- **A. "Now" figures** on cards and the Power overlay (this check-in as a daily rate, plus a sparkline of 8 check-ins), for production, power and water. Display only; recommended first.
- **B. Services per check-in** (power at least), so shortages happen at peaks, not because the morning took everything.
- **C. 2-hour check-ins** as a measured trial after A and B: speed at 5,000 and 20,000 people, the suites, the bot.
- **D. True real-time load** (per-minute use from who is home or at work, evening peaks, plants for peaks). Not now: it would make the street drive the economy, breaking the rule that the streets never change it (`tests/street.js` checks that headless and on-street runs match).

## How to look

- **Tracing the bot:** copy `tests/bot.js` to the scratchpad, change the import to an absolute path, and add a print just before `const money = C.treasuryYesterday(town);` in `play()`. Print each open business's lines: `limitBy`, `wanted`, staff, `maxWorkersOf`, `unmetEMA`, `capEMA`, `servedEMA`, `profitEMA`, `wage`, `affordableWage(town, line, wanted + 1)`, cash and `runningCostPerDay`. Also print `C.gridReport(town)` (each grid's share, supply, and yesterday's asked, refused, ranOut and cantPay). Run it with `node <copy> <seed> <days>`.
- **Comparing versions:** `git worktree add --detach <scratch path> <commit>`, then run `node tests/bot.js 5` there.
- **Checking one rule:** `tests/grid.js` (grids, shares, asks), `tests/town-water.js`, `tests/rules.js` (wage and price rules), `tests/entry.js` (opening rules).
- **Key files:**
  - `src/engine/economy/grid.js` (shares, asks, counts, report);
  - `production.js` (`planCapacity`, `buyService`, `billMeters`, `makeOutput`);
  - `business.js` (`decideStaff`, `considerHiring`, `affordableWage`, the wage rule, `openMoreUtilities`);
  - `pricing.js` (`setPrice`);
  - `household-review.js` (utilities, shopping);
  - `src/engine/round.js` (check-ins, the day's start);
  - `src/engine/street.js` (reviews spread across a check-in).
