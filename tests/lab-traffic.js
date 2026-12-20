// The traffic engine's vehicles (src/engine/traffic/lab/, stage 4): car-following on one lane (ten cars behind a
// stopped leader stop without overlapping, the minimum gap apart, and start again when it leaves); controls and the
// two gates (an all-way stop serves arrivals in order; a signalled cross never has two conflicting movements in use);
// routing (on the 4×4 grid a route goes round a lane marked full in a snapshot).
//   node tests/lab-traffic.js
import { readConfig } from '../src/config-files.js';
import { buildNetwork } from '../src/engine/traffic/lab/network.js';
import { avenueSpec, crossSpec, gridSpec, parallelRoadsSpec, tJunctionSpec } from '../src/engine/traffic/lab/builder-test.js';
import { addTrip, createTraffic, findOverlaps, onLane, step } from '../src/engine/traffic/lab/sim.js';
import { addDemand } from '../src/engine/traffic/lab/demand.js';
import { findBestRoute, findRoute } from '../src/engine/traffic/lab/routing.js';
import { signalState } from '../src/engine/traffic/lab/control.js';
import { findWalk } from '../src/engine/traffic/lab/walk.js';
import { entryLaneOf, entryLanesOf, exitLaneOf, exitLanesOf } from '../src/engine/traffic/lab/network.js';

const CONFIG = readConfig().traffic;

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * Runs the traffic for some seconds, one step at a time, checking after each that no two vehicles overlap.
 *
 * @param {object} traffic - the traffic
 * @param {number} seconds - how long
 * @param {string} what - the test, for a failure message
 * @returns {void}
 */
function runChecked(traffic, seconds, what) {
  const steps = Math.round(seconds / CONFIG.stepSeconds);
  for (let i = 0; i < steps; i++) {
    step(traffic, CONFIG.stepSeconds);
    const overlaps = findOverlaps(traffic);
    if (overlaps.length) {
      check(false, `${what}: at ${traffic.time} s ${overlaps[0]}`);
      return;
    }
  }
}

/**
 * Rule: ten cars behind a leader that stops come to rest behind it without overlapping, each about the minimum gap
 * behind the one ahead (a following vehicle stops minimumGap short), and all start again when the leader goes.
 *
 * @returns {void}
 */
function checkQueueBehindStoppedLeader() {
  const network = buildNetwork(parallelRoadsSpec(1, 1500), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  for (let i = 0; i < 11; i++) {
    addTrip(traffic, { id: 'car' + i, mode: 'drive', from: { terminal: 'A0' }, to: { terminal: 'B0' }, departAt: i * 3 });
  }
  runChecked(traffic, 30, 'cars setting off');
  const leader = traffic.vehicles[0];
  // the leader stops where it is: it now aims for a speed of 0
  const ownParams = leader.params;
  leader.params = Object.assign({}, ownParams, { speedFactor: 0 });
  runChecked(traffic, 150, 'cars queueing behind a stopped leader');
  check(traffic.vehicles.length === 11, `all 11 cars should still be on the road, not ${traffic.vehicles.length}`);
  const allStopped = traffic.vehicles.every(vehicle => vehicle.speed < 0.05);
  check(allStopped, 'every car should have stopped behind the leader');
  const ordered = traffic.vehicles.slice().sort((a, b) => b.s - a.s);
  for (let i = 1; i < ordered.length; i++) {
    const gap = ordered[i - 1].s - ordered[i - 1].length - ordered[i].s;
    check(gap > CONFIG.vehicles.car.minimumGap - 0.3 && gap < CONFIG.vehicles.car.minimumGap + 0.5,
      `a stopped car should be about the minimum gap (${CONFIG.vehicles.car.minimumGap} m) behind the one ahead, not ${gap.toFixed(2)} m`);
  }
  for (const vehicle of ordered.slice(1)) {
    check(vehicle.reason === 'following', `a queued car's reason should be following, not ${vehicle.reason}`);
  }
  leader.params = ownParams;
  runChecked(traffic, 40, 'cars starting again');
  check(traffic.vehicles.every(vehicle => vehicle.speed > 1), 'every car should be moving again once the leader goes');
  runChecked(traffic, 300, 'cars driving off');
  const through = traffic.finished.filter(trip => trip.gotThrough).length;
  check(through === 11, `all 11 cars should reach the far terminal, not ${through}`);
}


/**
 * The connections in use now (a vehicle's body on them), after findOverlaps has rebuilt the snapshot.
 *
 * @param {object} traffic - the traffic
 * @param {object} junction - a junction
 * @returns {Array<string>} connection ids
 */
function inUse(traffic, junction) {
  return junction.connections.filter(id => onLane(traffic, id).length > 0);
}

/**
 * Rule: at an all-way stop vehicles go in the order they stopped at the line: no vehicle enters before one that
 * stopped earlier and is still waiting.
 *
 * @returns {void}
 */
function checkAllWayStopOrder() {
  const network = buildNetwork(crossSpec('allWayStop'), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  addDemand(traffic, { vehiclesPerHourPerTerminal: 300, walkersPerHourPerCorner: 0, from: 0, seconds: 900, seed: 3, truckShare: 0.1 });
  let outOfOrder = 0;
  let served = 0;
  const letIn = new Set();
  const steps = Math.round(1200 / CONFIG.stepSeconds);
  for (let i = 0; i < steps; i++) {
    step(traffic, CONFIG.stepSeconds);
    const waiting = traffic.vehicles.filter(vehicle => vehicle.stoppedAtLine === 'C' && network.lanes.get(vehicle.route[vehicle.index]).kind === 'link');
    for (const vehicle of waiting) {
      if (!vehicle.grant || letIn.has(vehicle.id)) {
        continue;
      }
      letIn.add(vehicle.id);
      served++;
      // anyone who stopped strictly earlier and is still waiting (not just for room beyond) was jumped
      for (const other of waiting) {
        const held = other.held && other.held.code !== 'room';
        if (!other.grant && held && other.stoppedAtLineTime < vehicle.stoppedAtLineTime) {
          outOfOrder++;
        }
      }
    }
    for (const vehicle of traffic.vehicles) {
      const lane = network.lanes.get(vehicle.route[vehicle.index]);
      if (lane.kind === 'connection' && vehicle.s < 2 && lane.junctionId === 'C') {
        check(letIn.has(vehicle.id), `vehicle ${vehicle.id} entered the all-way stop without stopping`);
      }
    }
  }
  check(served > 50, `the all-way stop should serve many vehicles in 20 minutes, not ${served}`);
  check(outOfOrder === 0, `at the all-way stop ${outOfOrder} vehicles went before one that stopped earlier`);
}

/**
 * Rule: at a signalled cross (protected turns, and protected-then-permissive), and at the T-junction with priority, two
 * conflicting movements are never in use at once; and no vehicles overlap.
 *
 * @returns {void}
 */
function checkNoConflictsInUse() {
  const cases = [
    { name: 'signal, protected turns', spec: crossSpec('signal'), junction: 'C' },
    { name: 'signal, both kinds of turn', spec: crossSpec('signal', { turnsAcross: 'both' }), junction: 'C' },
    { name: 'signal, permissive turns', spec: crossSpec('signal', { turnsAcross: 'permissive' }), junction: 'C' },
    { name: 'priority T-junction', spec: tJunctionSpec(), junction: 'C' },
    { name: 'all-way stop', spec: crossSpec('allWayStop'), junction: 'C' },
  ];
  for (const testCase of cases) {
    const network = buildNetwork(testCase.spec, CONFIG);
    const traffic = createTraffic(network, CONFIG);
    addDemand(traffic, { vehiclesPerHourPerTerminal: 400, walkersPerHourPerCorner: 20, from: 0, seconds: 1200, seed: 5, truckShare: 0.1 });
    const junction = network.junctions.get(testCase.junction);
    let clashes = 0;
    let overlaps = 0;
    let firstClash = '';
    const steps = Math.round(1500 / CONFIG.stepSeconds);
    for (let i = 0; i < steps; i++) {
      step(traffic, CONFIG.stepSeconds);
      overlaps += findOverlaps(traffic).length;
      const used = inUse(traffic, junction);
      for (let a = 0; a < used.length; a++) {
        for (let b = a + 1; b < used.length; b++) {
          if (junction.conflicts.get(used[a]).includes(used[b])) {
            clashes++;
            if (!firstClash) {
              firstClash = `${used[a]} and ${used[b]} at ${traffic.time} s`;
            }
          }
        }
      }
    }
    const through = traffic.finished.filter(trip => trip.gotThrough && trip.mode === 'drive').length;
    const walked = traffic.finished.filter(trip => trip.gotThrough && trip.mode === 'walk').length;
    check(clashes === 0, `${testCase.name}: conflicting movements were in use together ${clashes} times (first: ${firstClash})`);
    check(overlaps === 0, `${testCase.name}: vehicles overlapped ${overlaps} times`);
    check(through > 100, `${testCase.name}: many vehicles should get through in 25 minutes, not ${through}`);
    check(walked > 20, `${testCase.name}: many walkers should get where they were going, not ${walked}`);
  }
}

/**
 * Rule: at a priority junction a side-road vehicle gives way: while main-road traffic keeps coming, it waits with
 * the yield sign as its reason, and it goes once there is a gap.
 *
 * @returns {void}
 */
function checkGiveWay() {
  const network = buildNetwork(tJunctionSpec(), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  // a steady stream on the main road from the west, a car every 3 s for a minute, then nothing
  for (let i = 0; i < 20; i++) {
    addTrip(traffic, { id: 'main' + i, mode: 'drive', from: { terminal: 'W' }, to: { terminal: 'E' }, departAt: i * 3 });
  }
  addTrip(traffic, { id: 'side', mode: 'drive', from: { terminal: 'S' }, to: { terminal: 'W' }, departAt: 10 });
  let sawYield = false;
  let sideEntered = null;
  for (let i = 0; i < 400; i++) {
    step(traffic, CONFIG.stepSeconds);
    const side = traffic.vehicles.find(vehicle => vehicle.tripId === 'side');
    if (side && side.reason === 'junction' && side.held && side.held.code === 'yield') {
      sawYield = true;
    }
    if (side && sideEntered === null && network.lanes.get(side.route[side.index]).kind === 'connection') {
      sideEntered = traffic.time;
    }
  }
  check(sawYield, 'the side-road car should wait at the yield sign while main-road traffic comes');
  check(sideEntered !== null && sideEntered > 55, `the side-road car should go only after the main-road stream ends (about 60 s), not at ${sideEntered}`);
}

/**
 * Rule: at an all-way stop a car gives way to a walker on the crosswalk its movement crosses.
 *
 * @returns {void}
 */
function checkCarWaitsForWalker() {
  const network = buildNetwork(crossSpec('allWayStop'), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  const junction = network.junctions.get('C');
  // a walker crossing the north arm, and a car going south to north across it
  const crosswalk = junction.crosswalks.find(each => each.arm.startsWith('C-N'));
  addTrip(traffic, { id: 'walker', mode: 'walk', from: { kerb: crosswalk.from }, to: { kerb: crosswalk.to }, departAt: 0 });
  addTrip(traffic, { id: 'car', mode: 'drive', from: { terminal: 'S' }, to: { terminal: 'N' }, departAt: 0 });
  // the walker sets off at once; hold it on the crosswalk by checking while it is on it
  let carWaited = false;
  let carEnteredWhileWalker = false;
  for (let i = 0; i < 200; i++) {
    step(traffic, CONFIG.stepSeconds);
    const car = traffic.vehicles.find(vehicle => vehicle.tripId === 'car');
    const walkerOn = (traffic.crosswalkUse.get(crosswalk.id) || 0) > 0;
    if (car && car.held && car.held.code === 'walker') {
      carWaited = true;
    }
    if (car && walkerOn && network.lanes.get(car.route[car.index]).kind === 'connection' && car.s < 1) {
      carEnteredWhileWalker = true;
    }
  }
  check(!carEnteredWhileWalker, 'a car should not start across a marked crosswalk while a walker is on it');
  check(traffic.finished.some(trip => trip.id === 'car' && trip.gotThrough), 'the car should get through once the walker has crossed');
  check(traffic.finished.some(trip => trip.id === 'walker' && trip.gotThrough), 'the walker should get across');
  return carWaited;
}

/**
 * Rule: a route is the cheapest way by time and turns; on the 4×4 grid, a route along the top row goes round a lane
 * on that row marked full in a snapshot, and comes back to it without the snapshot. Routes are cached by network
 * version.
 *
 * @returns {void}
 */
function checkRouting() {
  const network = buildNetwork(gridSpec('allWayStop'), CONFIG);
  const from = entryLaneOf(network, 'TW0');
  const to = exitLaneOf(network, 'TE0');
  const cache = new Map();
  const plain = findRoute(network, from, 0, to, network.lanes.get(to).length, { cache });
  const fullLane = 'J10-J20:f0';
  check(plain && plain.includes(fullLane), `the route west to east along the top row should use ${fullLane}`);
  check(plain.every((laneId, index) => index === 0 || network.lanes.get(plain[index - 1]) && laneId), 'a route is a list of lanes');
  // each lane leads to the next
  let joined = true;
  for (let i = 1; i < plain.length; i++) {
    const before = network.lanes.get(plain[i - 1]);
    const lane = network.lanes.get(plain[i]);
    if (before.kind === 'connection' && before.toLane !== lane.id) {
      joined = false;
    }
    if (lane.kind === 'connection' && lane.fromLane !== before.id) {
      joined = false;
    }
  }
  check(joined, 'each lane of a route should lead into the next');
  const avoided = findRoute(network, from, 0, to, network.lanes.get(to).length, { fullness: { [fullLane]: 1 } });
  check(avoided && !avoided.includes(fullLane), `with ${fullLane} marked full, the route should go round it`);
  check(cache.size === 1, 'a route without a snapshot should be cached');
  const again = findRoute(network, from, 0, to, network.lanes.get(to).length, { cache });
  check(again === plain, 'the same route asked again should come from the cache');
  // with a lighter fullness the detour isn't worth it
  const slight = findRoute(network, from, 0, to, network.lanes.get(to).length, { fullness: { [fullLane]: 0.05 } });
  check(slight.includes(fullLane), 'a lane only a little full should still be used');
}

/**
 * Rule: at a signal a walker waits at the crosswalk until its walk shows (with time to get across), then crosses on
 * the walk phase; walkers find paths along pavements, round corners and over crosswalks.
 *
 * @returns {void}
 */
function checkWalkerAtSignal() {
  const network = buildNetwork(crossSpec('signal'), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  const junction = network.junctions.get('C');
  const plan = junction.control;
  const crosswalk = junction.crosswalks.find(each => each.arm.startsWith('C-N'));
  // set off when the first phase holding this crosswalk's walk has just ended, so it must wait
  let start = 0;
  for (let time = 0; time < plan.cycle; time += 0.25) {
    const state = signalState(plan, time);
    if (!plan.phases[state.phase].walk.includes(crosswalk.id) || state.stage !== 'green') {
      start = time;
      break;
    }
  }
  addTrip(traffic, { id: 'walker', mode: 'walk', from: { kerb: crosswalk.from }, to: { kerb: crosswalk.to }, departAt: start });
  let waited = 0;
  let startedAt = null;
  for (let i = 0; i < 4 * 200; i++) {
    step(traffic, CONFIG.stepSeconds);
    const walker = traffic.walkers[0];
    if (walker && walker.held && walker.held.code === 'dontWalk') {
      waited++;
    }
    if (walker && walker.crossing && startedAt === null) {
      startedAt = traffic.time;
      const state = signalState(plan, traffic.time - CONFIG.stepSeconds);
      check(state.stage === 'green' && plan.phases[state.phase].walk.includes(crosswalk.id), 'the walker should start across only while its walk shows');
      check(state.left >= crosswalk.length / CONFIG.walking.speed, 'the walker should start across only with time to get over before the phase ends');
    }
  }
  check(waited > 0, 'the walker should wait at the crosswalk for the walk signal');
  check(startedAt !== null, 'the walker should cross on the walk phase');
  check(traffic.finished.some(trip => trip.id === 'walker' && trip.gotThrough), 'the walker should get to the far kerb');
  // a path from one corner to the diagonally opposite corner crosses two crosswalks
  const kerbs = junction.kerbs;
  const path = findWalk(traffic.walkGraph, kerbs[0].right.id, kerbs[2].right.id);
  const crossings = path.filter(stepOn => traffic.walkGraph.edges.get(stepOn.edgeId).kind === 'crossing').length;
  check(crossings === 2, `a walk to the opposite corner should cross 2 crosswalks, not ${crossings}`);
}

/**
 * Rule: at a priority junction the main road's crossing isn't marked: a walker waits for a gap in the traffic, and the
 * main-road cars don't stop for walkers.
 *
 * @returns {void}
 */
function checkWalkerWaitsForGap() {
  const network = buildNetwork(tJunctionSpec(), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  const junction = network.junctions.get('C');
  const crosswalk = junction.crosswalks.find(each => each.arm.startsWith('C-E'));
  check(!crosswalk.marked, 'the main road\'s crossing at a priority junction should not be marked');
  for (let i = 0; i < 15; i++) {
    addTrip(traffic, { id: 'main' + i, mode: 'drive', from: { terminal: 'W' }, to: { terminal: 'E' }, departAt: i * 2.5 });
  }
  addTrip(traffic, { id: 'walker', mode: 'walk', from: { kerb: crosswalk.from }, to: { kerb: crosswalk.to }, departAt: 12 });
  let sawGapWait = false;
  let mainCarHeldByWalker = false;
  for (let i = 0; i < 4 * 120; i++) {
    step(traffic, CONFIG.stepSeconds);
    const walker = traffic.walkers[0];
    if (walker && walker.held && walker.held.code === 'gap') {
      sawGapWait = true;
    }
    for (const vehicle of traffic.vehicles) {
      if (vehicle.held && vehicle.held.code === 'walker') {
        mainCarHeldByWalker = true;
      }
    }
  }
  check(sawGapWait, 'the walker should wait for a gap in the main-road traffic');
  check(!mainCarHeldByWalker, 'main-road cars should not stop for a walker at an unmarked crossing');
  check(traffic.finished.some(trip => trip.id === 'walker' && trip.gotThrough), 'the walker should get across in a gap');
}

/**
 * Rule: with no lane changing, a vehicle takes the lane its route needs from the start of each link: on the avenue
 * network (a highway, an avenue of two lanes each way, a street and a one-way street), every road in reaches every
 * road out, and a busy 20 minutes there has no failed drive and no conflicting movements in use together.
 *
 * @returns {void}
 */
function checkAvenueLanes() {
  const network = buildNetwork(avenueSpec(), CONFIG);
  for (const from of network.terminals) {
    for (const to of network.terminals) {
      const starts = entryLanesOf(network, from).map(lane => ({ lane, distance: 0 }));
      const ends = exitLanesOf(network, to).map(lane => ({ lane, distance: network.lanes.get(lane).length }));
      if (from === to || !starts.length || !ends.length) {
        continue;
      }
      check(findBestRoute(network, starts, ends) !== null, `on the avenue network there should be a way from ${from} to ${to}`);
    }
  }
  const traffic = createTraffic(network, CONFIG);
  addDemand(traffic, { vehiclesPerHourPerTerminal: 300, walkersPerHourPerCorner: 10, from: 0, seconds: 1200, seed: 8, truckShare: 0.1 });
  const junction = network.junctions.get('C');
  let clashes = 0;
  for (let i = 0; i < 4 * 1400; i++) {
    step(traffic, CONFIG.stepSeconds);
    findOverlaps(traffic);
    const used = inUse(traffic, junction);
    for (let a = 0; a < used.length; a++) {
      for (let b = a + 1; b < used.length; b++) {
        if (junction.conflicts.get(used[a]).includes(used[b])) {
          clashes++;
        }
      }
    }
  }
  const failed = traffic.finished.filter(trip => !trip.gotThrough);
  check(failed.length === 0, `on the avenue network no drive should fail, not ${failed.length} (${failed[0] && failed[0].why})`);
  check(clashes === 0, `on the avenue network conflicting movements were in use together ${clashes} times`);
  check(traffic.finished.filter(trip => trip.gotThrough && trip.mode === 'drive').length > 200, 'many drives should get through the avenue network');
}

checkQueueBehindStoppedLeader();
checkAvenueLanes();
checkWalkerAtSignal();
checkWalkerWaitsForGap();
checkRouting();
checkAllWayStopOrder();
checkNoConflictsInUse();
checkGiveWay();
checkCarWaitsForWalker();

if (failures) {
  console.log(`${failures} of ${checks} traffic checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} traffic checks: a queue behind a stopped leader that starts again; an all-way stop in the order vehicles stopped; ` +
  'no conflicting movements in use together at signals, priority and all-way stops; giving way at a yield sign; a car giving way to a walker; ' +
  'routes round a full lane; every road in reaching every road out on the avenue network; a walker waiting for the walk signal, and for a gap where the crossing is unmarked.');
