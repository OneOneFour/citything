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
