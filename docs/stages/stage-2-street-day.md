# Stage 2: the street day

Read `docs/plan-game-first.md` first (section 3 especially), then the hand-off note at the end of `docs/stages/stage-1-round-economy.md`. This document is the task list for stage 2.

**Goal.** Put people and trucks back on the map as a looping typical day, driven by the trip table, on a street clock that is separate from the economy's rounds. Send travel messages back to the economy.

**Not in this stage.** Lanes, cars, junction controls or congestion (stages 4 and 5): movers still follow a precomputed route at a steady speed and don't affect each other. New player tools (stage 3).

**Starting point.** Branch `stage-2` from `game-first` after stage 1 is accepted. After stage 1 the page loads but nothing moves; `src/engine/traffic/movement.js` and `traffic/trips.js` are in the tree but unused, and `world/routes.js` gives the economy its free-flow travel estimate.

---

## Questions to ask the owner before starting

1. **Wording.** How should an amount "per round" read on the page? Options: "a round" (plain and true), "a day" (familiar, but a street day is something else), or a made-up word. Recommendation: "a round", with one line of explanation in the top bar's tooltip.
2. **Does the street day ever vary** (a weekend, a market day)? Recommendation: no; one typical day.
3. **Truck size on screen.** One truck per truckload shipped per round, at least one per pair that traded. Confirm, or cap the number drawn.


---

## Design

### The street clock (`src/engine/street.js`, new)
- `town.street.minute` counts street minutes; minute-of-day is `minute % 1440`.
- At 1× the page advances one street minute per real second (`street.minutesPerSecond: 1`, a new setting; stage 1 deleted the old `clock` block). Speed buttons: ½×, 1×, 3× and Very fast (owner, 18 Dec). Up to 3× every street minute and every review is run, so the town is the same at any of those speeds. At Very fast the movers are not stepped or drawn: the economy runs rounds as fast as it can, and the page says the streets are paused. In this stage that changes nothing in the economy, because messages carry free-flow minutes.
- `advanceStreet(town, minutes)` is the one scheduler. For each street minute, in this order:
  1. the traffic step (movers set off and arrive; arrivals write travel messages);
  2. the economy's share of reviews. A round always lasts `economy.roundStreetMinutes` (120). By the end of minute `m` of the round, `floor(N × m ÷ 120)` of its `N` reviews have run; the next round's queue is built when minute 120 ends. So 45 agents get about one review every 3 minutes, 1,200 agents get 10 a minute, and an empty town (only the town's own review) gets one review every 120 minutes.
- This file is the only one that imports both the economy and the traffic engine. (Traffic may read the world: the movers use the road graph below.)
- **The economy's result must not depend on the street clock.** Travel messages written by this stage's simple movers carry free-flow minutes, so a town run headless with `runRound` only and a town run through `advanceStreet` must have the same economy fingerprint. Test this. Two things make it hold: a message whose minutes equal the smoothed figure leaves it unchanged (stage 1, "Travel"), and the street's own draws (which visits happen today) come from a hash of (person id, street day, purpose), never from the town's random generator.

### The road graph (`src/engine/world/roadgraph.js`, new)
- **Why now.** `world/routes.js` keeps one whole-map array per destination. That is fine for Riverside and far too big for this stage's 5,000-person figure or for a larger map (plan, section 3.6, rule 4). The traffic engine of stage 4 needs the same junctions and stretches of road, so they are worked out once, here.
- A **junction** is a road tile with three or four road neighbours, a dead end, or the tile where a road leaves the town's land. A **link** is the run of road tiles between two junctions, with its length. Both are named from their tiles' `x` and `y`.
- A building's entrance (`entranceOf`, kept from `routes.js`) is a tile on a link.
- `routeBetween(town, fromPlace, toPlace)` gives the tiles to travel along, from a shortest-path search over junctions. `travelMinutes(town, fromPlace, toPlace, kmPerHour)` gives the free-flow minutes, or nothing when there is no way.
- Routes are cached. The graph and its cache can always be rebuilt from the tiles, so they are not part of the town's saved state.
- `roadsChanged` rebuilds only the junctions and links touching the changed tiles, and drops the cached routes that used them.
- From this stage on, `town.js` hands the economy `travelMinutes` as its free-flow estimate, in real towns and synthetic ones alike. The whole-map distance fields are deleted; what else `routes.js` holds (entrances, tile helpers) moves into `roadgraph.js`, and `routes.js` is deleted.
- The swap must not change the economy: it reads only minutes, and a shortest route's length doesn't depend on how ties are broken. Test that Riverside's fingerprint is the same before and after.

### A person's street day (`src/engine/traffic/demand.js`, new)
- Built once per person at the start of each street day (minute-of-day 0), from `town.tripTable` and `config/behaviour.jsonc` `activities`. Nothing is decided mid-day.
- A worker: leave home to arrive `work.arriveEarlyMinutes` before the line opens; stay until it closes; go home.
- Each visit in the trip table happens today with chance = its visits per round (more than 1 means that many trips). The draw is repeatable (person id, street day, purpose).
- A visit is placed in its activity's window: lunch in the lunch window if the person works across it; other errands after work, or inside the activity's window for someone not working today.
- A day is a list of stops: `{place, purpose, arriveBy or leaveAt, stayMinutes}`. If a stop doesn't fit before the next one, it is dropped; nothing else changes.
- A person who changes job or home mid-day finishes today's list; the next street day uses the new table.

### Movers (`src/engine/traffic/trips.js` and `movement.js`, cut down)
- Keep: position by interpolation along a route (the route now comes from the road graph), the walking and van speeds from `settings.jsonc traffic`.
- Remove: bookings, capacity, queues, waits, van orders, and the cap on movers on the road (`traffic.maxTrafficAgents`).
- On arrival, write a travel message (plan section 3.3) for the person's household (and, for a commute, the person).
- Trucks: for each row of `tripTable.freight`, `ceil(unitsPerRound ÷ truck load)` trips per street day from seller to buyer and back, spread over the seller's opening hours. Gateway trucks enter and leave at the gateway tile. On arrival, write a delivery message with `gotThrough: true`.

### The page
- People and trucks drawn as before stage 1 (dots coloured by activity; vans).
- Top bar: street time of day, the round number, speed buttons.
- A household's card lists each person's stops today. A business's card shows who is inside now.
- **A card for a person:** clicking a walker opens it: name, household, job, where they are going and why, today's stops, their own wants and how well each was met last round. The map can follow them.
- **A gentle evening and night tint** on the map by street time (the owner said yes to this earlier).
- Buildings show the count of people inside.
- The Economy graph tab's moving dots come back, one per truck trip (stage 1 left the tab drawing each round's flows without them).
- A debug option loads a synthetic town from `src/engine/synthetic-town.js` (stage 1) at a chosen size, for the scale figure below.

---

## Tasks

1. **(lead) Road graph.** `world/roadgraph.js` and `tests/roadgraph.js`: a plus-shaped set of road tiles gives one junction and four links; free-flow minutes equal the old `walkMinutes` for every pair of buildings in Riverside; a building off the road has no route; adding one road tile and rebuilding around it gives the same graph as building from scratch; Riverside's fingerprint is unchanged. Then delete `routes.js`.
2. **(lead) Street clock.** `src/engine/street.js`, settings, and `tests/street.js`: reviews are spread evenly; a round takes 120 street minutes with 1, 45 and 1,200 agents; the headless-versus-street fingerprint test above.
3. **Demand.** `traffic/demand.js` and `tests/demand.js`: a worker's day; a 0.5 visit happens on about half of 200 street days; a stop that doesn't fit is dropped; the same seed gives the same days.
4. **Movers.** Cut down `trips.js` and `movement.js`; messages on arrival; `tests/movers.js`: everyone is home at the end of the day; a message's minutes equal the route's free-flow minutes.
5. **Trucks.** Freight trips and delivery messages; test that a pair shipping 250 baskets a round at a load of 100 gets 3 trucks a street day.
6. **(parallel, after 2) Page.** Drive `advanceStreet` from the frame loop in `src/ui/main.js`; restore mover drawing in `src/ui/map.js`; top bar and speed buttons in `src/ui/controls.js`; the cards' new rows and the person's card in `src/ui/inspector.js`; the evening and night tint; the Economy graph tab's dots; the debug option for a synthetic town; apply the owner's wording for "per round".
7. **(lead) Smoke test and documents.** Extend `tests/page-smoke.js`: people move at 1×; a card shows a person's stops; the round number advances while the street clock runs. Update `DESIGN.md` Part 2.

---

## Done when

- `npm test` and `npm run smoke` pass.
- At 1× a full street day takes about 24 real minutes and a round about 2; at 3×, 8 minutes and 40 seconds.
- Watching Riverside at 1× for 10 real minutes, at least one visible economic change happens (a price moves on a card, someone is hired, a business opens or closes) and the news strip reports it.
- The headless and on-street fingerprints match.
- **Scale figure (a gate).** A 5,000-person synthetic town (from `src/engine/synthetic-town.js`, kept from stage 1) holds 60 frames a second at 1× and at 3×. Measure it two ways. Headless, with `tests/big-town.js`: one street minute of `advanceStreet` takes under 80 ms (at 3× that is 4 ms of each 16.7 ms frame, leaving the rest for drawing). On the page: load the same town through the debug option and watch the frame rate at 1× and 3×. Also report a 20,000-person town at 1×. One run each, not a sweep. If the 5,000 figure is missed, stop and bring it to the owner.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
