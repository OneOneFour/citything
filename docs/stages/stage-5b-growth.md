# Stage 5b: growth

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3e, 3i, 3j and 5. This document is the task list.
It was written on 24 Dec 2026 from the owner's play-test after stage 5 and a review of the code.

**Why.** The owner found businesses opening and closing aggressively, a town that wouldn't grow towards 500 people, people out of work beside open jobs, houses far too small, and no power plant to build. The review measured it (100–150 day headless runs, mostly one seed, with land, roads and money given free, so figures are directions and not targets):
- **A trade limit nobody could see.** A gateway moved 8 trucks a day whatever its road. With this stage's other fixes in, a town reached 64 people at 8 trucks, 185 at 16, 214 at 30 and 427 at 60.
- **Businesses opened when they couldn't sell.** Exporters ignored the limit (40 workshops opened and 39 closed in one run), and a shop's expected sales were worked out from one 6-hour check-in as if it were a day.
- **They opened with 2 days' money**, and half of those that closed did so within about 4 days.
- **Newcomers took jobs that people in town were looking for.**

**Starting point.** Branch `stage-5b` from `main`, after stage 5.

**Not in this stage.** The page's new layout, the Budget page, the goods map (stage 5c). Projects that take time (stage 6). New roads out (stage 11). Coal.

## Decided by the owner (24 Dec 2026)

1. **The road is the limit, not a number of trucks.** "I don't really want to think in terms of max trucks per day as a limit, more it's whatever the road can support."
2. **A new business never closes on its first day, and a new person never leaves on their first day.**
3. **Houses vary in size.**
4. **Power: wind and oil only, and either can be private or public.** Power must be shown well: it responds slowly compared with what people expect, places still complain after they are connected, and when demand is low it is hard to see why.
5. **No more roads out yet.**

## Rules

1. **The road is the limit.** A gateway has no trucks-a-day number. A business sends no more exports while a day's worth of its exports is still on the way.
2. **Opening.** No exporter of a kind opens while one in town is holding back exports because of rule 1. A would-be shop's sales are worked out over a whole day.
3. **Closing and leaving.** A business opens with `closing.openingStakeDays` (6) of running costs and closes after `closing.lossDays` (5) losing days with its money gone. No household leaves town in its first `migration.leaving.settleHours` (24). Only the player demolishing the building overrides either.
4. **Newcomers** come only while there are more open jobs than people looking for work.
5. **Houses** come in three sizes: a 2×2 cottage, a 2×3 house with a garden, a 3×3 large house, drawn at random from those that fit. Small flats are 3×3 and blocks of flats 4×4.
6. **Low-density residential** is a zone of its own: only houses go up on it.
7. **Wind and oil plants**, each private (opens by itself on industrial land when it would pay) or public (placed by the player, run as the town water works is).
8. **Private plants open only when they would pay.** The "short at its busiest hour" way in goes.
9. **Power shows now.** The grid is solved again when a build is committed; icons, map colours and warnings read the grid as it is now.

## Tasks

1. The road is the limit (rules 1 and the exporter half of 2).
2. A shop's expected sales over a whole day (rule 2).
3. Closing, leaving and newcomers (rules 3 and 4).
4. Homes: footprints, three houses, starting towns laid out again (rule 5).
5. The low-density zone (rule 6).
6. Wind and oil, private and public; private plants' way in (rules 7 and 8).
7. Power shows now, shows itself and explains demand (rule 9; the page).
8. Checks with street traffic on; play-through; `DESIGN.md`; hand-off.

## Done when

- `npm test` and `npm run smoke` pass.
- Rule tests: each rule above, on the smallest town that shows it.
- A pair: a business with a day's exports stuck on the way sends no more; once they land it sends again.
- With street traffic on, a jam at the road out holds exports back, and a better road clears it.
- Connecting a building with pylons, or building a plant, changes its icon and colour as soon as Build is pressed.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
