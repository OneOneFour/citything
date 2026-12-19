# Proposal 3: a clock the player can feel

Written 19 Dec 2026, after `docs/review-timing-economy-ui.md`; **rewritten** the same day after an independent review (verdict on the first draft: rethink). The first draft gave each agent a flow minute (`hash(id) % 60`) and sold meals to visits booked by the hour. The review showed it clashed with the review queue, broke "the check-in totals stay the same", and capped food supply at about a quarter of today's. This version keeps the goal and gets there in three smaller steps. Independent of the other proposals; step 3 is what proposal 4's hourly parts need.

## Why

- The owner: "having to wait until midnight just seems a bit of a vibe kill ... on production it would be useful to see what its doing now? maybe we supply services in 2 hour or more rapid steps?" The owner is open to "the hourly thing" or "a CS-style phased split", as long as it's clear.
- Today everything happens at a check-in, 4 a day (`time.checkInMinutes` 360). A service sells a day's allowance first come first served, so a works or café "runs out by the afternoon". Cards mostly show yesterday.
- **Making every decision hourly was tried** (`checkInMinutes` 60): 6 test suites fail and the bot's peak fell from 49 to 29, because prices, wages and hiring react six times as fast. (The speed figures disagree: one run measured the slowest street minute at 140 ms with hourly check-ins; the review measured 41.5 ms and 42.2 ms with 6-hour and hourly ones. Re-measure before relying on either.)
- **Every game the research looked at splits flows from decisions.** Cities: Skylines II: power and water 2,048 times a game day, production and household buying 256, wages 32, rent 16, profitability once.

## Words on the page (owner, 19 Dec)
"Check-in" is the code's word, never the player's. The page talks in clock time: **"last hour"** (once step 3's hourly flows exist; "last 2 hours" if `flowsPerCheckIn` is set to 3), "since 18:00", "today", "yesterday". Card bars are by clock hours, not by check-in. Existing page text that says "check-in" (for example "8 check-ins" in `problems.js`) is reworded in clock time.

## The cadences (the CS-style split), all in config

| What | How often | Setting | Step |
|---|---|---|---|
| Prices, wages, hiring, buying inputs, opening and closing, households' plans and shopping | each check-in (6 h) | `time.checkInMinutes` 360 (as now) | — |
| Building passes (newcomers, settlers, developers, new businesses) | 6 a check-in | `time.buildPassesPerCheckIn` 6 (as now) | — |
| Services (meals, coffee): capacity, sold or lost | each check-in, by opening hours | (opening hours in building files) | 2 |
| Flows: making goods, power and water use (proposal 4), the hourly record | 6 a check-in (hourly) | `time.flowsPerCheckIn` 6 | 3 |

## Step 1: "now" on cards, with no engine change (in proposal 5)
- Open or closed now, staff on shift now (from each line's hours), made and sold since the last step (shown as "since 18:00"), and bars by clock time (6-hour blocks until step 3, then hours) instead of "yesterday".
- This answers "what is it doing now?" at once, and is in proposal 5's card work.

## Step 2: services per check-in, by opening hours
- **A service's capacity in a check-in** = its day's capacity × (its open hours in that check-in ÷ its open hours in a day). **What isn't sold by the end of the check-in is lost.**
  - A café's kitchen open 7–15: 5 of its 8 hours fall in the 06–12 check-in, 3 in 12–18, so 5/8 and 3/8 of its day.
  - A noodle bar open 11–22: 1/11 in 06–12, 6/11 in 12–18, 4/11 in 18–24.
- **Demand lands by when people want it.** A household's service wants for a check-in are its day's wants × the share of the activity's window in that check-in. Lunch (11:30–14): 20% in 06–12, 80% in 12–18.
- **Three eating times** (owner, 19 Dec: people should want about 3 meals a day). Each person already eats 2–4 portions a day (`needs.jsonc` `portions`, 3 on average) and eats some of them out (`mealsOut`). Add **breakfast** (about 7:00–9:00) and **dinner** (about 18:00–21:00) to `behaviour.jsonc` beside lunch. A person's portions fall at those three times (`needs.jsonc`: `eatingTimes` with a share each, for example breakfast 0.3, lunch 0.35, dinner 0.35), and a meal out happens at one of them, the rest eaten at home from groceries. Today every meal out is a lunch visit (`trip-table.js:89`), so a place open in the evening sells nothing then.
- **Later (stage 7, household levels):** the share of meals eaten out, and how fancy they are, rise with a household's level. This step keeps today's `eatOut` attitude.
- Households still buy services in their own review, with today's fallback to another place when one is full (`shopping.js:808-828`).
- **What the player sees:** a café busy at breakfast and lunch, a noodle bar at lunch and dinner. Opening hours become a real choice. A place full at lunch turns people away at lunch, which is what makes it hire or brings a second café. "Ran out by the afternoon" is gone.
- **What it deletes:** the service allowance (`serviceDay`, `servedToday`, `soldOutCheckIn`, `soldOutDays`, `noteSoldOutDay`) and the "sold out by 18:00" sentences. No scheduler, nothing changes headless.
- **Watch:** a noodle bar's capacity now sits where its customers are. Check that its day's sales don't fall (a test).

## Step 3: hourly flows, as entries in the queue
- **Flows are queue entries**, exactly like today's building passes (`BUILD_PASS_AGENT`, `round.js:236-250`): `time.flowsPerCheckIn` (6) entries spread evenly through each check-in's queue. Each entry is one pass over all open lines (and, with proposal 4, each grid).
- Why entries, not minutes (*review*): chunked `runReviews`, saves made mid-check-in and "headless = on the street" all keep working unchanged, because a flow is just another review. Businesses are reviewed first in the queue (198 of about 3,500 entries at 5,000 people), so every business's review window holds exactly 6 flows.
- **Making a storable good in a flow:** the check-in's plan ÷ `flowsPerCheckIn`, capped by capacity and inputs as today. So a check-in's total is exactly today's, and output stays capped at expected sales (`line.plan`).
- **Power and water** (proposal 4): solved per grid in each flow, so a shortage at the evening peak shows within the hour.
- **The hourly record:** each line keeps its last 24 flows (made, sold, power and water satisfaction) for cards' "now" and sparklines. Optional fields, so older saves load with an empty record.
- **Accepted cost:** goods made in later flows reach a buyer's review only in the next check-in, up to 6 hours later per step of a supply chain. Steady supply is buffered by stock; a new chain starts a little slower. (Today `round.js:9-10` promises a buyer finds this check-in's output.)
- **Speed:** one pass over about 3,500 agents an hour at 5,000 people, a few milliseconds.

## What's dropped from the first draft
Flow minutes by id; selling meals to visits booked by the hour; "the street and the economy share visit times" (the street is deliberately a day behind: it draws yesterday's purchases, `household-review.js:110-125`); "the spike fix comes for free" (the slowest minutes are midnight's street planning, the town review and build passes, which flows don't touch).

## Tests
- **Step 2:** a café with 8 meals of capacity open 7–15 offers 5 in 06–12 and 3 in 12–18; unsold capacity is gone at the next check-in; a lunch window that straddles 12:00 is neither doubled nor lost; a diner turned away eats elsewhere, or the miss is counted; a noodle bar's day's sales with lunch and dinner are at least today's.
- **Step 3:** with flows on, chunked `runReviews` gives the same town as `runRound`; a save made mid-check-in round-trips; every business's review window holds the same number of flows; a check-in's flows add up to exactly today's output; money is conserved when sales happen mid-check-in.

## Tasks
1. Step 2: hours-weighted capacity, demand by window, dinner, deleting the allowance; tests.
2. Step 3: flow entries, storable production per flow, the hourly record; tests; speed at 5,000 and 20,000.
3. (Step 1 is in proposal 5.)

## Done when
- A café's lunch and a noodle bar's dinner come from their opening hours; nothing runs out by the afternoon.
- With step 3, a card's "now" and a grid's satisfaction change every street hour; all suites pass; the street and headless towns match.

## Questions for the owner
1. Step 2 now (recommended: small, and it fixes "ran out by the afternoon"), step 3 with proposal 4?
2. Eating-time shares of 0.3 / 0.35 / 0.35 as a start? (Answered: about 3 meals a day; more eaten out at higher levels comes with stage 7.)
3. Add a 2× speed between 1× and 3× (a street day in 12 real minutes)?
