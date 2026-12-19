# Stage 4: the traffic lab

**Changed on 19 Dec 2026** (after an independent review, and the owner's decisions of that day):
- **When:** it runs now, alongside stages 3e–3i, in its own worktree (owner, 19 Dec). It was "before, after or alongside stage 3".
- **Branch:** from the latest accepted stage, not `game-first` (which doesn't hold stages 3–3d yet).
- **Merging:** the lab tab touches `src/shell.html` and `src/ui/tabs.js`, which stage 3f also changes. The tab's code stays in its own file, and stage 4 merges after stage 3f.
- **The scale gate** also covers a 2× speed, if stage 3h adds one.
- **Risk:** this is the project's biggest technical risk. A miss at 3× slows the standard pace, and that changes the timings stages 3e–3i set. So the scale figure is measured early (task 2), not only at the end.
- **The page's words** follow the owner's rules (below).

Read first:
- `docs/plan-game-first.md` (section 5 especially).
- The hand-off of stage 2 (its road graph is what the tile builder reads) and of stage 2b (real days: every amount is per day, and the economy checks in 4 times a day, every 6 street hours; the code calls a check-in a round).
- The hand-off of stage 3d, the latest accepted stage.
- Stage 3f, "seeing the town": its cause function, its tab changes and its rules for the page. Read its hand-off if it is finished by the time you merge.
- Stage 3h, "the hourly clock": it may add a 2× speed and may change the street's pace. Read its hand-off if it is finished.

This document is the task list for stage 4. It needs stage 2, whose road graph its tile builder reads. It touches only new files, apart from adding one tab to the page.

**Goal.** Build the real traffic engine on its own, with its own tab on the page for testing and debugging, before it is joined to the town in stage 5: lanes, junctions, car-following, junction controls, walkers on pavements, and a reason stored for every stopped vehicle.

**Not in this stage.** Anything in the town's map, cards or economy. Parking, lane changing, buses. Free-form roads.

**Starting point.** Branch `stage-4` from the latest accepted stage (today `stage-3d`), not from `game-first`. Work in its own git worktree, because stages 3e–3i are being built at the same time. All new engine code goes in `src/engine/traffic/lab/` (moved up a level in stage 5) and the tab's code in `src/ui/lab.js`. The engine must not import from `src/engine/economy/`, and uses no browser features, so it runs in Node tests and could run in a Web Worker.

**Running beside stages 3e–3i.**
- Keep the tab's code in `src/ui/lab.js`. The edits to `src/shell.html` and `src/ui/tabs.js` are a few lines that add the tab and nothing else; don't restyle or reorder anything there.
- Stage 3f rebuilds the cards, the top bar and the overlays in those same files. Merge stage 4 after stage 3f has merged, and redo the few tab lines on top of 3f's version if they clash.
- Measure the scale figure early (task 2). A miss at 3× means the standard pace gets slower, and that changes the timings stages 3e–3i set (how long a street day takes, what "within a day" means on the page). Tell the owner at once, before those stages go further.

**The page's words.** The lab is mainly a debug tab, but it follows the owner's rules for the page wherever it touches the town: never "check-in" or "round" (clock time: "last hour", "today", days); power in kW and water in litres, never percentages; "happiness", not "wellbeing"; staff as `1/1 (3 max)`. Any problem shown about the town goes through stage 3f's `causesOf` and its **Show me** button, not a new kind of alert.

---

## Questions to ask the owner before starting

1. **Driving side.** Recommendation: drive on the right (the Python project the ideas come from does).
2. **Turning across oncoming traffic at a signal.** The simple version gives turns their own protected phase, so no driver judges a gap. Gap-judging ("permissive") turns are more realistic and harder. Recommendation: protected only, for now.
3. **Do walkers stop cars?** Recommendation: yes at signals (a walk phase) and at stop signs (a car waits for a walker on the crossing); nowhere else in this stage.
4. **The list of parts.** The owner asked for lanes, pavements and traffic lights; the rest is the plan author's choice. Confirm: four road types (street, one-way street, avenue two tiles wide, highway); three junction controls (priority, all-way stop, signal); the Intelligent Driver Model for following; no lane changing in this stage. A road two tiles wide needs a pairing rule (two side-by-side avenue tiles are one road, not a row of junctions), which stage 5 adds to the road graph and the tile builder when road types reach the town. The cheaper alternative keeps every road one tile wide and gives the avenue narrower lanes. Recommendation: two tiles, so a wide road costs land.

---

## Design

All distances are metres, all times seconds. The engine steps in fixed steps of 0.25 seconds of movement time.

### Network (`network.js`)
- A **lane** has an id, a centre line (a list of points), a length and a speed limit. A vehicle's whole position is "on lane L at distance s".
- A **link** is a stretch of road between junctions: one or more lanes each way, and a pavement on each side.
- A **connection** is one permitted movement through a junction (this lane in → that lane out). It has a short curved lane of its own, so crossing a junction is ordinary driving.
- A **junction** owns its connections, its conflicts and one control.
- **Conflicts** are worked out once, when the network is built, for each pair of connections in a junction:
  - same lane in: no conflict (car-following orders them);
  - same lane out: conflict (a merge);
  - otherwise: conflict if their curves cross.
- The network is never changed while running. A road edit builds a new network, and vehicles are re-placed by lane id and distance where the lane survives.

### Builders
- **`builder-tiles.js`:** from the world's road graph (stage 2: junctions, and links as runs of road tiles) to a network. It doesn't read tiles itself, so what counts as a junction is decided in one place. Each link of the road graph becomes one traffic link with its lanes and pavements. Each junction becomes a junction with its connections. A dead end is a turnaround. A junction where a road leaves the town's land is a **terminal**: vehicles appear and disappear there. In this stage every road it builds from tiles is a street, one tile wide; the other road types exist only in `builder-test.js` until stage 5 puts road types on tiles. Lanes and junctions are named from their tiles' `x` and `y`, and the builder can rebuild only a rectangle of changed tiles, leaving the rest of the network and the vehicles on it alone (plan, section 3.6; build mode and a growing map both need it).
- **`builder-test.js`:** small hand-made networks: one all-way stop; a T-junction with priority; a signalled cross; a 4×4 grid; an avenue meeting a street.
- Road types: `street` (one lane each way, 30 km/h), `oneWay`, `avenue` (two lanes each way, two tiles wide, 50 km/h), `highway` (two lanes each way, no pavements, 80 km/h). In this stage vehicles stay in the lane their route needs from the start of a link; there is no lane changing.

### Routing (`routing.js`)
- The drive graph's nodes are lanes and its edges are connections. An edge's cost is the seconds to cross the junction plus the seconds to drive the lane it lands on, plus a turn penalty.
- Cost takes an optional snapshot of how full each lane is, passed in as plain data; routing never reads the running simulation.
- Routes are cached by (from lane, to lane, network version).

### Vehicles (`carfollow.js`, `vehicle.js`)
- The Intelligent Driver Model gives an acceleration from own speed, the gap ahead and the leader's speed. Parameters per vehicle type (car, truck) in `config/traffic.jsonc`.
- Each cause of slowing gives a candidate acceleration: the leader; the lane's speed limit; a junction ahead that hasn't granted entry; the end of the route. The vehicle takes the lowest, and stores which one won as `reason` plus a sentence in `detail`.
- **Two gates** to enter a junction: the control grants this connection, and no conflicting connection has a vehicle on it.
- A vehicle reaching a terminal leaves at speed; it does not brake for the edge of the map.
- A vehicle whose trip ends at a building slows to a stop at the kerb at that point on its lane, and is removed. (Parking comes later.)
- **Known traps** (from the Python project):
  - A following vehicle comes to rest exactly its minimum gap (2 m) short of what it brakes for. Any "has it arrived at the stop line?" test must allow more than that gap, or it never fires and the junction deadlocks.
  - Decide every vehicle's acceleration from one snapshot of positions taken at the start of the step, then move them all. Don't mix decided and undecided positions.
- **A warning from `DESIGN.md` Part 1.** It names two rules that make jams in other city-builders impossible to diagnose: drivers who commit to a lane far in advance, and routes fixed at departure that ignore congestion. This stage has a mild form of both (a vehicle takes the lane its route needs from the start of a link; routes are cached). With one or two lanes it should be harmless. Whenever a stopped vehicle's `detail` can't explain a queue, record it in the hand-off; it is the case for lane changing and re-routing (Later).

### Controls (`control.js`)
- One interface: `mayEnter(connection, vehicle, time)` and `whyNot(connection, vehicle)` (the sentence for `detail`).
- `Priority`: connections from the minor road wait for a gap on the major road.
- `AllWayStop`: vehicles stop, then go in order of arrival at the stop line.
- `Signal`: fixed-time phases; each phase is a set of connections that don't conflict; turns across traffic get their own phase.
- A control never looks at conflicts and the conflict check never asks whose turn it is.

### Walkers (`walk.js`)
- The walk graph: nodes at pavement corners; edges along pavements and across crossings at junctions.
- A walker moves at a steady speed along a route on this graph. At a crossing it waits for the control's walk signal, or for no vehicle on the conflicting connections.
- Walkers don't interact with each other.

### The step and the view (`sim.js`, `view.js`)
- `createTraffic(network, config)`, `addTrip(traffic, {id, mode, from, to, departAt})`, `step(traffic, seconds)`.
- Finished or failed trips are appended to `traffic.finished` as `{id, mode, seconds, gotThrough}`. Stage 5 turns these into travel messages.
- `view.js` is the only way a page reads the engine: vehicles and walkers with positions and reasons, lane fullness, signal states. Read-only.

### The Traffic lab tab (`src/ui/lab.js`)
- The owner's decision (18 Dec): the lab is a tab on the same page, beside the Economy graph tab, with no page reload; it is mainly for debugging. The game stays one built file.
- Pick a test network; set a demand level; play, pause, speeds.
- Draws lanes, junction curves, signal lights, vehicles coloured by reason, walkers.
- Click a vehicle: its route, speed, reason and detail. Click a junction: its connections and conflict pairs; change its control.
- The lab runs its own small traffic simulation only while its tab is open; the town is untouched.
- After stage 5 the same tab can show the town's own network, as the debug view of traffic.

---

## Tasks

1. **(lead) Network and conflicts.** `network.js`, `builder-test.js`, `tests/lab-network.js`: on a four-way cross, opposing straight movements don't conflict, crossing ones do, and two movements into one lane do.
2. **(lead) Car-following on one lane.** `carfollow.js`, `vehicle.js`, `sim.js`; test: ten cars behind a stopped leader stop without overlapping and start again when it leaves. Then a first, rough timing: many copies of one long lane, 2,000 vehicles, steps a second. If 3× (72 steps a second) already looks out of reach, tell the owner now (see "Running beside stages 3e–3i").
3. **Controls and the two gates.** `control.js`; tests: an all-way stop serves arrivals in order; a signalled cross never has two conflicting connections occupied.
4. **Routing.** `routing.js`; test: on the 4×4 grid the route avoids a lane marked full when a snapshot is passed.
5. **(parallel, after 1) Tile builder.** `builder-tiles.js`; tests: a plus-shaped set of tiles gives one junction, four links and four terminals; every lane is reachable; adding one road tile and rebuilding that rectangle gives the same network as building from scratch.
6. **(parallel, after 2) Walkers.** `walk.js`; test: a walker waits at a signalled crossing and crosses on the walk phase.
7. **(parallel, after 2) Lab tab.** `src/ui/lab.js`, a tab in `src/shell.html`, wired in `src/ui/main.js` and `tabs.js`. Keep the edits to the shared files to the few lines that add the tab; merge after stage 3f.
8. **(lead) Invariants and performance.** `tests/lab-invariants.js`, headless, on the 4×4 grid for one hour of movement time at three demand levels: no two vehicles overlap; no vehicle is stopped for more than 5 minutes; every trip finishes or is reported failed; the same seed gives the same result. Measure the cost of a step with 2,000 and with 10,000 vehicles and record both in the hand-off, with the steps a second each allows at 1×, 2× (if it exists) and 3×.
9. **(lead) Documents.** Add a "Traffic" section to `DESIGN.md` Part 2.

---

## Done when

- `npm test` passes, including the invariants.
- In the lab, the 4×4 grid with stop signs and with signals runs an hour of movement time with no deadlock. (The lab has no street clock; in town, an hour of movement is ten hours of street time.)
- Clicking any stopped car gives a sentence that explains it.
- Raising demand until a junction saturates shows a queue that grows back from that junction and nowhere else.
- **Scale figure (a gate).** 2,000 vehicles (about what a 5,000-person town puts on the road at its peak) step fast enough for 60 frames a second at the town's 1× (24 steps a second) and at its 3× (72 steps a second). If stage 3h has added a 2× speed, check it too (48 steps a second). Also report 10,000 vehicles at 1×. If the 2,000 figure is missed at 3×, stop and bring it to the owner: the owner's rule is that traffic is simulated at 3×, and that the standard pace is slowed if it can't be. A slower pace changes the timings of stages 3e–3i, so say what the new length of a street day would be.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
