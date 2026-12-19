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
