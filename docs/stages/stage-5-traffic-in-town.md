# Stage 5: traffic in town

**Changed on 19 Dec 2026** (after an independent review, and the owner's decisions of that day):
- **Days, not rounds.** This was written before stage 2b. Every amount is now per street day, and the economy checks in 4 times a day (every 6 street hours; the code calls a check-in a round). Car ownership, the save test, the gateway's truck number and the "Done when" timings are now in days.
- **Fits stage 3h, "the hourly clock".** Travel messages are folded in at the hourly flow entries, so a late worker's lateness cuts the flows they miss. Stage 3h keeps "headless equals on the street"; this stage ends it on purpose.
- **Fits stage 3f, "seeing the town".** The two alerts become causes in `causesOf`, with **Show me**. The traffic overlay shows the last hour first and yesterday second.
- **Branch** from the latest accepted stage, not `game-first`. **Read first** now lists the hand-offs of stages 3e–3i.
- **The page's words** follow the owner's rules (below).

**Changed on 21 Dec 2026** (owner, while the stage was built; these replace the lines below that say otherwise):
- **Nothing vanishes at midnight.** A trip under way when a new street day starts carries on; a trip fails only when there is no way at all (no route, or its road taken up under it). "Trips that give up … at the end of the street day" below no longer holds.
- **Goods arrive with the truck.** An order becomes loads that ride trucks; the goods, and their payment, change hands when the truck arrives (`economy/loads.js`). There is no "share of deliveries that got through", and nothing "arrives short": a jam delays goods and cash. "Deliveries held up" reads the loads on the way more than `status.heldUpMinutes` longer than a clear road takes. The "Done when" line about exports is met as "exports are held up (they arrive late) and the cause says why", not as a smaller volume.
- **No car ownership:** a household's drive preference (see the owner's answers at the end).
- **Every tuning number in the traffic code is in config.**

**Changed on 20 Dec 2026** (owner, after stage 4): **the Traffic lab tab becomes a viewer of the town's own traffic and nothing else.** It loses every prototype case: the test networks, the network and demand pickers, made-up demand, Restart and Run an hour. It shows the live town's lanes, junctions, vehicles and walkers (the same engine state the map draws, never a copy with its own clock), with the stage 4 detail panel: click a vehicle for its reason, click a junction for its movements and conflicts. See "The traffic viewer" below and task 7.

Read first:
- `docs/plan-game-first.md` (sections 3, 5 and 6).
- The hand-offs of stages 2, 2b, 3 and 4.
- The hand-offs of stage 3f ("seeing the town": `causesOf`, **Show me**, the rules for the page), stage 3g ("fields, forests and mealtimes": meal trips at breakfast, lunch and dinner), stage 3h ("the hourly clock": flows as queue entries, the hourly record, any 2× speed) and stage 3i ("power and water, one grid each").

This document is the task list for stage 5. It needs stages 2, 3–3i and 4 finished.

**The page's words** (owner's rules, from stage 3f): never "check-in" or "round" on the page (clock time: "last hour", "today", days); power in kW and water in litres, never percentages; "happiness", not "wellbeing"; staff as `1/1 (3 max)`. Problems shown to the player go through stage 3f's single cause function, `causesOf`, and its **Show me** button, never ad-hoc alerts.

**Goal.** Replace the simple movers of stage 2 with the lab's traffic engine, so travel in the town is real: trucks and cars queue at junctions, people walk on pavements, and what the roads do reaches the economy through measured travel messages. Give the player road types and junction controls.

**Not in this stage.** Parking lots, buses, lane changing, free-form roads. Land value (stage 9).

**Starting point.** Branch `stage-5` from the latest accepted stage (stage 3i, or stage 4 if it merged later), not from `game-first`.

This document is less detailed than stages 1–4 on purpose: its design should be checked against what stages 2–4 and 3e–3i actually produced. The lead session's first task is to do that and bring any gap to the owner.

---

## Already decided by the owner (18 Dec 2026)

- **Cars need no fuel in this stage and vanish at their destination.** Gasoline (a good sold by a gas station) and parking that takes land come in stage 12.
- **Speeds.** Traffic is fully simulated at ½×, 1× and 3×. Only the Very fast speed stops simulating it. If traffic can't keep up at 3×, the standard pace is made slower; traffic is not dropped.
- **Travel affects four things** in the economy: choosing, contentment, lateness, freight (plan, section 3.4). Local haulage stays a flat price per truckload: a jam reaches freight through deliveries arriving short, not through a higher haulage bill.

## Questions to ask the owner before starting

1. **Who owns a car?** Recommendation, the simplest rule that reacts to roads: at its review, a household without a car buys one from the outside world when (minutes it would save per day × its value of time) is more than the car's cost per day (its price spread over its life in days), and it has the cash. A household with a car gives it up when that stops being true for several days running.
2. **Mode per trip.** Recommendation: a household with a car drives any trip longer than a set walking time (for example 10 minutes) and walks the rest; trucks always drive.
3. **Saving with traffic.** Stage 3 promises that a loaded town carries on exactly as it would have, and from this stage the economy depends on what is on the road. Recommendation: keep the promise by saving vehicles and walkers too. Each is a lane, a distance along it, a speed and a route: plain data, about 5,000 small records at the target size. The network is rebuilt on load. Alternative: don't save them, put everyone back at their last stop on load, and accept that a loaded town drifts from one that never stopped.

---

## Design

### Joining the engines (`src/engine/street.js`)
- The traffic engine moves from `src/engine/traffic/lab/` to `src/engine/traffic/`, replacing the stage 2 movers.
- `street.js` is still the only file that imports both engines. Each street minute it:
  1. hands the traffic engine the trips that set off this minute (from `traffic/demand.js`, now with a mode per leg);
  2. steps the traffic engine by the movement seconds in a street minute (60 ÷ `traffic.timeAcceleration`, in 0.25 s steps);
  3. turns `traffic.finished` into travel messages, held until the next hourly flow;
  4. runs the economy's share of the queue: reviews, building passes and stage 3h's flow entries.
- **Messages land at the hourly flows (stage 3h).** Each flow entry takes the travel messages that arrived since the last one. A worker who arrives late misses the flows before they arrive, so their work counts only in the flows after it. A delivery held up arrives in a later flow, or short. Decisions still read smoothed figures at check-ins, as today.
- When a road tile or a junction control changes, the road graph rebuilds around the change (stage 2), `builder-tiles.js` rebuilds that part of the network, and vehicles are re-placed.
- **Headless runs** (tests, and the bot of stage 3) don't step traffic. With no messages they use free-flow figures, as they always have, so the play-through checks of stages 3, 6 and 7 keep working unchanged. A test that needs a jam drives `advanceStreet`.
- **This ends "headless equals on the street", on purpose.** Stage 3h kept it (its flows are queue entries, so a headless town and a street town match). From this stage, a town on the street has real travel times and a headless one has free-flow figures, so they differ. Say so in `DESIGN.md` and replace the test (see "What becomes real").

### What becomes real
- **Measured minutes.** Travel messages now carry real times, so the four uses in the plan's section 3.4 start to bite: people prefer nearer or better-connected jobs and shops, long trips lower contentment, late workers make less, and deliveries held up in traffic arrive short.
- **Trips that give up.** A trip still not finished at the end of the street day fails, with `gotThrough: false`. What a failed trip does is in the plan's section 3.4: the share of a household's trips to a place that fail lowers that place's appeal, a place none of them reach stops being an option, and a worker who doesn't arrive adds nothing to that shift's hourly flows. A failed trip never undoes a purchase already made.
- **Gateway truck limits.** A gateway's `trucksPerDay` number (stage 2b's name) is replaced by what actually gets through: a truck that can't finish its trip is a delivery that arrives short. The number stays as a cap on how many trucks the outside world sends.
- **The economy's fingerprint now depends on traffic.** Stage 2's "headless equals on-street" test is replaced by: the same seed and the same player actions give the same town.
- **Saving,** as the owner decides in question 3. Rerun stage 3's save test with the street running (saved at day 10, loaded, run to day 22), and raise the save format number.

### Player tools
- Both tools below are items in build mode (stage 3): drafted as ghosts, listed on the bill, then committed.
- **Road type** per road tile: street, one-way, avenue, highway, each with a build cost and upkeep. The road graph learns road types here: each link has one, a one-way link can be travelled one way only, and two side-by-side avenue tiles are one road (stage 4, question 4).
- **Junction control:** click a junction, choose priority, all-way stop or signal.
- **Traffic overlay:** each lane coloured by its average speed over the last hour first; yesterday's average second (a toggle, or a second shade on the card), in stage 3f's order: now before yesterday.
- **Click a vehicle:** who it is (linking to the person or the business), where it's going, its reason for being stopped.
- **Causes, not alerts.** Two problems join stage 3f's cause list in `causesOf`, so they show as the map icon, the card's status pill and its why line, each with **Show me** framing the junction or road to blame:
  - **"deliveries held up"** (new): a business whose deliveries, or a gateway whose exports, are arriving short because of traffic. The why line gives the numbers ("3 of 5 deliveries got through today; held up at Mill St and 2nd Ave"). Add it to 3f's priority order beside "short of inputs".
  - **"staff late (commutes)"** (already in 3f's list): now fed by real commute times. The why line says how many staff were late today and by how long.

### The traffic viewer (the old Traffic lab tab)
- **Owner's rule (20 Dec 2026):** the tab is a viewer of the traffic side of the game only. It has none of stage 4's experiment cases.
- **Goes from the page:** the test network picker, the demand picker and its levels, "The town's roads" choice (it is now the only thing shown), Play/Pause/Restart and the speed buttons of its own (it follows the town's clock), Run an hour and its verdict. Rename the tab **Traffic**.
- **Stays:** the canvas with pan, zoom and Fit; lanes, junctions, a light per movement, vehicles and walkers; the figures (vehicles moving, stopped, walkers) and the longest queues; the detail panel (a vehicle's sentence and route, linking to its person or business; a junction's control and its movements with their conflicts). Changing a junction's control here is not allowed: that is a build-mode item with a cost.
- **The engine draws from one state.** The viewer reads the town's traffic as `street.js` steps it. It never builds or steps a network of its own.
- **The hand-made networks** (`builder-test.js`) and `demand.js`'s made-up demand stay only where tests use them (`tests/lab-*.js`, `tests/lab-speed.js`), moved under `tests/` if nothing in `src/` needs them. Nothing on the page can reach them.

### Cost and speeds
- **Scale figure (a gate):** a 5,000-person town (about 2,000 vehicles and 3,000 walkers at its peak) runs at 1×, at 2× (if stage 3h added it) and at 3× without dropped frames. If it can't at 3×, slow the standard pace (`street.minutesPerSecond`) until it can, and tell the owner the new length of a street day.
- Report what a 20,000-person town costs. Stage 11 adds a cheaper model for roads off screen, and land beyond the first 128×128 tiles.
- **Very fast:** traffic is not stepped; the economy runs check-ins (and their flows) back to back and uses the last smoothed travel figures; the page says the streets are paused. A town run at Very fast can differ from one run at 3×, which the owner has accepted.

---

## Tasks

1. **(lead) Check the fit.** Read the three hand-offs; list any mismatch between stage 4's `addTrip` / `finished` interface and stage 2's demand and messages; settle with the owner; ask the questions above.
2. **(lead) Join.** Move the engine, rewrite `street.js`, building entrances as points on lanes and pavements, network rebuild on road edits. Test: Riverside runs a street day with every trip finishing.
3. **Walkers on pavements.** Replace the stage 2 walkers; delete what is left of the old `movement.js` and `trips.js`. The economy's free-flow estimate (stage 1, "Travel") stays on the road graph, which now uses each link's road type (its speed limit, and one-way streets) and the way the household would travel (on foot or by car).
4. **Trucks.** Freight trips on the drive graph; delivery messages with real times; gateway trucks through terminals.
5. **Cars.** Ownership as decided; legs (walk → drive → walk); the car vanishes on arrival and reappears when its owner sets off again; the household card shows the car and what it saves.
6. **Economy uses of travel.** Check each of the four uses with a test: a longer commute lowers a job's appeal; a longer trip lowers contentment; a worker who arrives late adds nothing to the hourly flows before they arrive; a blocked delivery arrives short and shows on the card.
7. **(parallel, after 2) Tools and overlay.** Road type, junction control, traffic overlay (last hour, then yesterday), vehicle card, the two causes in `causesOf` with **Show me** (tests in `tests/status.js`: each fires from its state and not otherwise). Turn the Traffic lab tab into the **Traffic** viewer ("The traffic viewer" above): strip every test network, demand level and lab control from `src/ui/lab.js`; point it at the town's live traffic; update the smoke test's lab check to look at the town's network instead of the grids.
8. **(lead) Performance and speeds.** Measure against the scale figure; the Very fast rule; slow the standard pace if 3× can't be held.
9. **(lead) Smoke test and documents.** Update `DESIGN.md` Part 2.

---

## Done when

- `npm test` and `npm run smoke` pass.
- In a test town with one gateway and a busy exporter, narrowing the road out to a street with a stop sign lowers exports within a street day, the gateway's "deliveries held up" cause says why (and **Show me** frames the junction), and upgrading the road restores them.
- Clicking any stopped vehicle in town explains it.
- The **Traffic** tab shows only the town's own traffic, on the town's clock: no test networks, no demand picker, no Run an hour.
- The scale figure above is met, with the measured figures in the hand-off.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test. Then check the documents for stages 6 and 7 against what was learned, if those stages are not yet done.

### The owner's answers (20 Dec 2026)

1. **Who drives: no car ownership.** Every household has a **drive preference** (a share from 0 to 1) drawn from one town-wide distribution, so some households lean to driving and some to walking. Each trip is driven or walked by a chance from that preference, which also rises with the trip's length (a short trip is mostly walked). The preference is slowly nudged by how trips go: when driving would have been (or was) the quicker way, it moves a little towards driving, and when walking would have been, towards walking. This replaces the car purchase rule; there is no car to buy, keep or show, and the household card shows the preference and what driving saves instead.
2. **Mode per trip:** the same chance (preference × a rise with distance), not a fixed walking time.
3. **Saving:** vehicles and walkers are saved as plain data; the network is rebuilt on load, so a loaded town carries on exactly.
4. **Lateness (raised in the fit check): hours missed.** A worker sets off to arrive by opening at the free-flow time. Each hour before they actually arrive adds nothing to their line's flow, and that work is lost, not made up at the next check-in. The old rule (a long smoothed commute shrinks the whole day's output) is deleted, so a long but predictable commute no longer cuts output; it still lowers the job's appeal and contentment. Headless, everyone is on time.

**Settled in the fit check (not questions):** speeds are 1×, 2×, 3× and 5× since stage 3h, so there is no Very fast rule and the scale gate is measured at all four; building entrances become points on lanes and pavements, `street.js` keeps each trip's record (who, why, from, to) by its id, and a person's next leg leaves at its planned time or on arrival, whichever is later; a delivery's goods still change hands at the buyer's review, times the smoothed share of trucks that got through (a truck still on the road at the end of the street day fails), with exports to a gateway getting the same share; neighbouring junction tiles become one junction.


### What was built (20–21 Dec 2026)

Branch `stage-5`, from `main` after stage 4. The page side of task 7 was done by a subagent in its own worktree and merged; an independent review of the whole stage found five bugs, all fixed (below).

- **The engines joined** (`traffic/town-traffic.js`, `positions.js`, `street.js`). The stage 4 engine moved up from `traffic/lab/` and runs on the network built from the town's roads.
  - People's plans give only when each leg may set off; legs are handed to the engine, and each finished leg becomes a travel message with measured minutes.
  - Building doors are points on lanes and pavements.
  - `advanceStreet` takes fractions of a minute, so the page moves vehicles every frame.
  - Nothing vanishes at midnight. A road edit re-places every leg on the new network.
  - Vehicles and walkers are saved (save format 12).
  - Stage 2's `trips.js`, `movement.js` and `trucks.js` are deleted, and the lab's test networks and made-up demand live in `tests/traffic-lab/`.
- **Walk or drive** (`core/modes.js`): the owner's drive preference, a chance per leg that rises with distance, nudged by which way was quicker.
- **The economy's uses of travel** (`economy/travel.js`, `loads.js`):
  - a job's worth falls with the trip;
  - contentment, as before;
  - lateness by hours missed;
  - freight as loads that land, and are paid for, when their truck arrives (one arrival handler for loads and workers).
  - The smoothed delivery and export shares, the proportional late rule, the failed-trip share and the trip table's freight rows are gone.
- **Road types and junction controls** (`world/road-kinds.js`, `roadgraph.js`, `builder-tiles.js`, `build.js`):
  - one-way streets, and two-tile avenues and highways that the road graph treats as one road;
  - shortest paths by walking, driving and any road;
  - side-by-side crossings are one junction;
  - build-mode items for both, priced with their upkeep.
  - A road along the map's edge no longer has a junction on every tile; that had gridlocked the synthetic town.
- **The page** (subagent):
  - Road type and Junction tools in build mode.
  - Wide roads, one-way arrows and junction signs on the map.
  - The traffic overlay (last hour, yesterday).
  - Driver and truck cards that explain any vehicle.
  - "Deliveries held up" (🚚) and "staff late" with **Show me**.
  - A household's "Getting about" (its drive preference, and walk against drive minutes).
  - Road upkeep by type in the treasury.
  - The **Traffic** tab is now a viewer of the town's own traffic only.
- **Speed** (task 8): one route search per pair of doors, a waiting trip keeps its route, the traffic snapshot empties only lanes in use, and departures spread over each minute's steps.
- **Config**: every tuning number in the traffic code is in `traffic.jsonc` (`driving`, `junctions`, `routing`, `view`, `doorAtJunctionMetres`, vehicles' `hardestBraking`); `behaviour.jsonc` has default opening hours and stay; `settings.jsonc` has `modes`, `travel.commuteWeight`, `treasury.roadTypes` / `junctionControls` and `status.heldUpMinutes`.
- **New tests:** `town-traffic.js` (replacing `movers.js`), `modes.js`, `travel-uses.js`, `road-types.js` and `done-when.js`, plus checks in `street.js`, `save.js`, `status.js` and `rules.js`.

### Done when: the figures

- **`npm test` (40 suites) and `npm run smoke` pass.** The fingerprint baseline was reset three times: travel and lateness, loads, and the review's fixes.
- **The narrowed road out** (`tests/done-when.js`; Riverside, the Oak Workshop exporting a load of furniture every street hour, through traffic on the road out added straight to the engine because the starting towns are too small to load a road by themselves):

  | Road out | Export loads landed | Average time to the road out | Most held up at once |
  |---|---|---|---|
  | Avenue, no stop | 6 of 6 | 15 street minutes | 0 |
  | Street with an all-way stop | 5 of 6 | 57 street minutes | 2 |
  | Avenue again | 6 of 6 | 18 street minutes | 2, the backlog clearing |

  - The narrowed phase's card reads "Deliveries held up: 2 loads of furniture still on the way to the road out after 43 minutes (about 12 minutes on a clear road)", and the held truck is on its way through the stop sign, which Show me frames.
  - Under the owner's freight rule a jam **delays** exports; it doesn't shrink them, so this is how "lowers exports" is met.
  - The cause shows on the exporter. A gateway has no card of its own.
- **Every stopped vehicle explains itself.** Clicking a car or truck gives its sentence (smoke test), including a ring of queued vehicles in gridlock (`town-traffic.js`).
- **The Traffic tab** shows only the town's own traffic, on its clock: no test networks, no demand picker, no Run an hour (smoke test).
- **The scale figure: not met as written.** Measured with `npm run speed` on the synthetic 5,000-person town.
  - Peak load was about 430 vehicles and 670 walkers, not the 2,000 and 3,000 the figure names: in this town most trips are walked.
  - A street minute costs 8.4 ms on average on a warm day, and the page's frames have a 99th percentile of about 4 ms at 1×, 2×, 3× and 5×.
  - But 2–4 frames in each 3 street hours run over 16.7 ms. The slowest were 19 ms at 1×, 88 ms at 2×, 28 ms at 3× and 30 ms at 5×. The slowest warm street minute was 111 ms (146 ms in the review's run) against the old 80 ms gate, and the first, cold day reaches 270–300 ms while route caches fill.
  - The slow frames are the economy's work at a minute's end (the town's review about 23 ms, building passes about 21 ms, both before this stage) plus bursts of new routes at closing times.
  - The standard pace was not slowed: these are single spikes, and slowing the pace wouldn't remove them. **Owner's call** whether that is acceptable, or the spikes should be spread out (for example, the town's review over several minutes).
- **20,000 people** (reported, not a gate):
  - First day: 132 ms a street minute on average, 4.3 s at worst.
  - Second day: 379 ms on average, with up to 5,800 vehicles. Traffic piles up at the default all-way stops faster than it clears.
  - A town this size needs better junctions from the player, and stage 11's cheaper model for roads off screen.

### Found along the way (not built)

1. **Junctions carry little.** An all-way stop passes about 60 vehicles a street hour each way (a car about every 6 s of movement), and a fixed-time signal less on some movements; every junction of three roads is an all-way stop by default. Big towns jam at them: the 20,000-person town's second day. Options: priority as the default, faster stop-and-go, actuated or offset signals.
2. **A jam delays trade but doesn't steer it.** Nothing makes a business prefer a supplier with a better road; the gateway's daily truck limit, not traffic, caps exports. The simplest fix, if wanted, is a smoothed delivery time per source that counts as dearer when choosing; or an outside fleet per road out, so slow trips mean fewer loads.
3. **Players see junctions by tile** ("the junction at 123,60"), as streets have no names yet.
4. **"Staff late" Show me frames the business**, not the road to blame.
5. **The whole network is rebuilt on every road edit** (`builder-tiles.js rebuildTiles` exists, but the town uses a full build); not measured at 5,000 people.
6. **The economy reads the street clock** (whether today's streets run, and the minute) for lateness and loads. This is in `DESIGN.md`.
7. **The Done-when test adds its traffic and its exporter's loads directly**; a starting town can't load a road by itself.
8. **The 20,000-person run** shows lots of trips pending at kerbs when roads are full; each waiting trip is looked at every step (cheap with its route cached, but it grows with the queue).

### How to play-test

1. `npm run build` and open `city-game-exp.html`. Load **Riverside** (New game & save, or the debug tool) and play at 1× or 2×. People walk on the pavements; some drive (a household's card, **Getting about**, says how often and what driving saves). Trucks carry loads from the farms and the road out.
2. **Click a car or a truck.** A car opens its driver's card ("Driving to …", and why it's stopped); a truck opens a truck card (its loads, how long on the way, why it's stopped). Every stopped vehicle should explain itself.
3. **Show** → the **traffic** overlay: lanes coloured free / slow / crawling / stopped, the last hour first and yesterday second.
4. **Build** → Roads → **Road type**: drag along a road to make it an avenue (it takes the tile beside it too), a highway or a one-way street. Then **Junction**: click a crossing for yield signs, an all-way stop or lights. Each is on the bill with its upkeep, and the treasury lists road upkeep by type.
5. **Narrow the road out.** Take Riverside's road out back to a street and give a crossing near it an all-way stop at a busy hour; watch the queue in the overlay and on the **Traffic** tab. A business whose loads wait shows 🚚 "deliveries held up"; **Show me** frames the truck. Upgrade the road (an avenue, yield signs on the side road) and it clears. In a town as small as Riverside the queue is short; it's clearer in a bigger town (Debug → a 1,000-person synthetic town).
6. **The Traffic tab**: the town's lanes, junctions with their lights, vehicles and walkers. Click a vehicle or a junction for the detail panel. It follows the town's clock and has no controls of its own.
7. **Saving:** save, reload: vehicles carry on where they were.
8. Without the page: `node tests/done-when.js` (the narrowed road out), `npm run speed` (the speed figures).

The three questions (plan, section 10): could you find the cause of a hold-up from the map and the cards? Did a road change make a difference you could see? Is the street day worth watching?

### Accepted (owner, 21 Dec 2026)

Accepted as handed off, with the scale figure not met as written (see above). Merged into `main`.
