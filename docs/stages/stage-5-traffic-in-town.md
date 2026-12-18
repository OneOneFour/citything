# Stage 5: traffic in town

Read `docs/plan-game-first.md` first (sections 3, 5 and 6), then the hand-off notes of stages 2, 3 and 4. This document is the task list for stage 5. It needs stages 2 and 4 finished; it is better with stage 3 finished, because roads are then the player's to change.

**Goal.** Replace the simple movers of stage 2 with the lab's traffic engine, so travel in the town is real: trucks and cars queue at junctions, people walk on pavements, and what the roads do reaches the economy through measured travel messages. Give the player road types and junction controls.

**Not in this stage.** Parking lots, buses, lane changing, free-form roads. Land value (stage 9).

**Starting point.** Branch `stage-5` from `game-first`.

This document is less detailed than stages 1–4 on purpose: its design should be checked against what stages 2–4 actually produced. The lead session's first task is to do that and bring any gap to the owner.

---

## Already decided by the owner (18 Dec 2026)

- **Cars need no fuel in this stage and vanish at their destination.** Gasoline (a good sold by a gas station) and parking that takes land come in stage 12.
- **Speeds.** Traffic is fully simulated at ½×, 1× and 3×. Only the Very fast speed stops simulating it. If traffic can't keep up at 3×, the standard pace is made slower; traffic is not dropped.
- **Travel affects four things** in the economy: choosing, contentment, lateness, freight (plan, section 3.4). Local haulage stays a flat price per truckload: a jam reaches freight through deliveries arriving short, not through a higher haulage bill.

## Questions to ask the owner before starting

1. **Who owns a car?** Recommendation, the simplest rule that reacts to roads: at its review, a household without a car buys one from the outside world when (minutes it would save per round × its value of time) is more than the car's cost per round (its price spread over its life), and it has the cash. A household with a car gives it up when that stops being true for several rounds running.
2. **Mode per trip.** Recommendation: a household with a car drives any trip longer than a set walking time (for example 10 minutes) and walks the rest; trucks always drive.
3. **Saving with traffic.** Stage 3 promises that a loaded town carries on exactly as it would have, and from this stage the economy depends on what is on the road. Recommendation: keep the promise by saving vehicles and walkers too. Each is a lane, a distance along it, a speed and a route: plain data, about 5,000 small records at the target size. The network is rebuilt on load. Alternative: don't save them, put everyone back at their last stop on load, and accept that a loaded town drifts from one that never stopped.

---

## Design

### Joining the engines (`src/engine/street.js`)
- The traffic engine moves from `src/engine/traffic/lab/` to `src/engine/traffic/`, replacing the stage 2 movers.
- `street.js` is still the only file that imports both engines. Each street minute it:
  1. hands the traffic engine the trips that set off this minute (from `traffic/demand.js`, now with a mode per leg);
  2. steps the traffic engine by the movement seconds in a street minute (60 ÷ `traffic.timeAcceleration`, in 0.25 s steps);
  3. turns `traffic.finished` into travel messages;
  4. runs the economy's share of reviews.
- When a road tile or a junction control changes, the road graph rebuilds around the change (stage 2), `builder-tiles.js` rebuilds that part of the network, and vehicles are re-placed.
- **Headless runs** (tests, and the bot of stage 3) don't step traffic. With no messages they use free-flow figures, as they always have, so the play-through checks of stages 3, 6 and 7 keep working unchanged. A test that needs a jam drives `advanceStreet`.

### What becomes real
- **Measured minutes.** Travel messages now carry real times, so the four uses in the plan's section 3.4 start to bite: people prefer nearer or better-connected jobs and shops, long trips lower contentment, late workers make less, and deliveries held up in traffic arrive short.
- **Trips that give up.** A trip still not finished at the end of the street day fails, with `gotThrough: false`. What a failed trip does is in the plan's section 3.4: the share of a household's trips to a place that fail lowers that place's appeal, a place none of them reach stops being an option, and a worker who doesn't arrive adds nothing that round. A failed trip never undoes a purchase already made.
- **Gateway truck limits.** Stage 1's `trucksPerRound` number is replaced by what actually gets through: a truck that can't finish its trip is a delivery that arrives short. The number stays as a cap on how many trucks the outside world sends.
- **The economy's fingerprint now depends on traffic.** Stage 2's "headless equals on-street" test is replaced by: the same seed and the same player actions give the same town.
- **Saving,** as the owner decides in question 3. Rerun stage 3's save test with the street running (saved at round 40, loaded, run to round 90), and raise the save format number.

### Player tools
- Both tools below are items in build mode (stage 3): drafted as ghosts, listed on the bill, then committed.
- **Road type** per road tile: street, one-way, avenue, highway, each with a build cost and upkeep. The road graph learns road types here: each link has one, a one-way link can be travelled one way only, and two side-by-side avenue tiles are one road (stage 4, question 4).
- **Junction control:** click a junction, choose priority, all-way stop or signal.
- **Traffic overlay:** each lane coloured by its average speed over the last street day.
- **Click a vehicle:** who it is (linking to the person or the business), where it's going, its reason for being stopped.
- **Alerts:** "Exports are waiting: the road out is full"; "Deliveries to the workshop got through 60% of the time".

### Cost and speeds
- **Scale figure (a gate):** a 5,000-person town (about 2,000 vehicles and 3,000 walkers at its peak) runs at 1× and at 3× without dropped frames. If it can't at 3×, slow the standard pace (`street.minutesPerSecond`) until it can, and tell the owner the new length of a street day.
- Report what a 20,000-person town costs. Stage 11 adds a cheaper model for roads off screen, and land beyond the first 128×128 tiles.
- **Very fast:** traffic is not stepped; the economy uses the last smoothed travel figures; the page says the streets are paused. A town run at Very fast can differ from one run at 3×, which the owner has accepted.

---

## Tasks

1. **(lead) Check the fit.** Read the three hand-offs; list any mismatch between stage 4's `addTrip` / `finished` interface and stage 2's demand and messages; settle with the owner; ask the questions above.
2. **(lead) Join.** Move the engine, rewrite `street.js`, building entrances as points on lanes and pavements, network rebuild on road edits. Test: Riverside runs a street day with every trip finishing.
3. **Walkers on pavements.** Replace the stage 2 walkers; delete what is left of the old `movement.js` and `trips.js`. The economy's free-flow estimate (stage 1, "Travel") stays on the road graph, which now uses each link's road type (its speed limit, and one-way streets) and the way the household would travel (on foot or by car).
4. **Trucks.** Freight trips on the drive graph; delivery messages with real times; gateway trucks through terminals.
5. **Cars.** Ownership as decided; legs (walk → drive → walk); the car vanishes on arrival and reappears when its owner sets off again; the household card shows the car and what it saves.
6. **Economy uses of travel.** Check each of the four uses with a test: a longer commute lowers a job's appeal; a longer trip lowers contentment; a late worker lowers output; a blocked delivery arrives short and shows on the card.
7. **(parallel, after 2) Tools and overlay.** Road type, junction control, traffic overlay, vehicle card, alerts.
8. **(lead) Performance and speeds.** Measure against the scale figure; the Very fast rule; slow the standard pace if 3× can't be held.
9. **(lead) Smoke test and documents.** Update `DESIGN.md` Part 2.

---

## Done when

- `npm test` and `npm run smoke` pass.
- In a test town with one gateway and a busy exporter, narrowing the road out to a street with a stop sign lowers exports within a few rounds, an alert says why, and upgrading the road restores them.
- Clicking any stopped vehicle in town explains it.
- The scale figure above is met, with the measured figures in the hand-off.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test. Then check the documents for stages 6 and 7 against what was learned, if those stages are not yet done.
