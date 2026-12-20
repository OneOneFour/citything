// The traffic engine's invariants (stage 4), headless, on the 4×4 grid (all-way stops, then signals) for one hour of
// movement time at three demand levels, with walkers: no two vehicles overlap; no vehicle (or walker) stands still for
// more than 5 minutes; every trip finishes or is reported failed (none is lost), and every stopped vehicle has a
// sentence saying why; the same seed gives the same result. And a saturated junction: raising the side road's demand
// at a T-junction until it can't keep up grows a queue back from that junction, and nowhere else.
//   node tests/lab-invariants.js
import { readConfig } from '../src/config-files.js';
import { buildNetwork } from '../src/engine/traffic/lab/network.js';
import { gridSpec, tJunctionSpec } from '../src/engine/traffic/lab/builder-test.js';
import { addTrip, createTraffic, findOverlaps, step } from '../src/engine/traffic/lab/sim.js';
import { addDemand } from '../src/engine/traffic/lab/demand.js';
import { detailOf, queues } from '../src/engine/traffic/lab/view.js';

const CONFIG = readConfig().traffic;
const HOUR = 3600;
const LONGEST_STOP = 300;
// vehicles an hour from each road in: all under what the grid's signals carry (traffic.jsonc lab.demandLevels)
const LEVELS = [40, 60, 80];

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
 * Runs the 4×4 grid for an hour at a demand level, checking the invariants as it goes.
 *
 * @param {string} control - 'allWayStop' or 'signal'
 * @param {number} perHour - vehicles an hour from each road in
 * @returns {object} what was seen: trips added, finished, failed, the longest stop, overlaps, unexplained stops
 */
function runGrid(control, perHour) {
  const network = buildNetwork(gridSpec(control), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  const added = addDemand(traffic, { vehiclesPerHourPerTerminal: perHour, walkersPerHourPerCorner: 6, from: 0, seconds: HOUR, seed: 11, truckShare: 0.1 });
  const tripIds = traffic.pending.map(trip => trip.id);
  const seen = { added, overlaps: 0, firstOverlap: '', longestStop: 0, stuck: '', unexplained: 0, firstUnexplained: '' };
  const steps = Math.round(HOUR / CONFIG.stepSeconds);
  for (let i = 0; i < steps; i++) {
    step(traffic, CONFIG.stepSeconds);
    const overlaps = findOverlaps(traffic);
    if (overlaps.length) {
      seen.overlaps += overlaps.length;
      seen.firstOverlap = seen.firstOverlap || overlaps[0];
    }
    if (i % 40 !== 0) {
      continue;
    }
    for (const mover of traffic.vehicles.concat(traffic.walkers)) {
      if (mover.stoppedSince !== null) {
        const stopped = traffic.time - mover.stoppedSince;
        if (stopped > seen.longestStop) {
          seen.longestStop = stopped;
          if (mover.route) {
            seen.stuck = `vehicle ${mover.id}: ${detailOf(traffic, mover)}`;
          } else {
            seen.stuck = `walker ${mover.id}: ${mover.held ? mover.held.sentence : 'walking'}`;
          }
        }
      }
    }
    for (const vehicle of traffic.vehicles) {
      if (vehicle.stoppedSince === null) {
        continue;
      }
      const sentence = detailOf(traffic, vehicle);
      if (!sentence || sentence.length < 10 || /undefined|NaN/.test(sentence)) {
        seen.unexplained++;
        seen.firstUnexplained = seen.firstUnexplained || `vehicle ${vehicle.id} (${vehicle.reason}): "${sentence}"`;
      }
    }
  }
  // every trip is finished, failed, or still under way (on the road, walking, or waiting to start)
  const accounted = new Set();
  for (const trip of traffic.finished) {
    accounted.add(trip.id);
  }
  for (const vehicle of traffic.vehicles) {
    accounted.add(vehicle.tripId);
  }
  for (const walker of traffic.walkers) {
    accounted.add(walker.trip.id);
  }
  for (const trip of traffic.pending) {
    accounted.add(trip.id);
  }
  seen.lost = tripIds.filter(id => !accounted.has(id)).length;
  seen.finished = traffic.finished.filter(trip => trip.gotThrough).length;
  seen.failed = traffic.finished.filter(trip => !trip.gotThrough).length;
  seen.underWay = traffic.vehicles.length + traffic.walkers.length;
  return seen;
}

/**
 * Invariants on the 4×4 grid, each control at each level.
 *
 * @returns {void}
 */
function checkGrids() {
  for (const control of ['allWayStop', 'signal']) {
    for (const perHour of LEVELS) {
      const name = `${control} grid at ${perHour} vehicles an hour from each road in`;
      const seen = runGrid(control, perHour);
      check(seen.overlaps === 0, `${name}: vehicles overlapped ${seen.overlaps} times (first: ${seen.firstOverlap})`);
      check(seen.longestStop <= LONGEST_STOP, `${name}: something stood still for ${Math.round(seen.longestStop)} s (${seen.stuck})`);
      check(seen.lost === 0, `${name}: ${seen.lost} trips were lost (neither finished, failed nor under way)`);
      check(seen.failed === 0, `${name}: ${seen.failed} trips failed`);
      check(seen.unexplained === 0, `${name}: ${seen.unexplained} stopped vehicles had no sentence saying why (first: ${seen.firstUnexplained})`);
      check(seen.finished > seen.added * 0.8, `${name}: most of the ${seen.added} trips should finish within the hour, not ${seen.finished}`);
      console.log(`  ${name}: ${seen.added} trips, ${seen.finished} finished, ${seen.underWay} under way, longest stop ${Math.round(seen.longestStop)} s`);
    }
  }
}

/**
 * Rule: the same seed gives the same result (the same trips finish at the same times, and everyone on the road is in
 * the same place).
 *
 * @returns {void}
 */
function checkRepeatable() {
  /**
   * Runs 20 minutes of the signal grid and describes the outcome.
   *
   * @returns {string} the outcome as text
   */
  function outcome() {
    const traffic = createTraffic(buildNetwork(gridSpec('signal'), CONFIG), CONFIG);
    addDemand(traffic, { vehiclesPerHourPerTerminal: 80, walkersPerHourPerCorner: 6, from: 0, seconds: 1200, seed: 4, truckShare: 0.1 });
    step(traffic, 1200);
    const vehicles = traffic.vehicles.map(vehicle => `${vehicle.id}:${vehicle.route[vehicle.index]}:${vehicle.s.toFixed(4)}:${vehicle.speed.toFixed(4)}`);
    const walkers = traffic.walkers.map(walker => `${walker.id}:${walker.x.toFixed(4)},${walker.y.toFixed(4)}`);
    return JSON.stringify(traffic.finished) + vehicles.join('|') + walkers.join('|');
  }
  check(outcome() === outcome(), 'the same seed should give the same result');
}

/**
 * Rule: a saturated junction queues back from itself and nowhere else. At the T-junction, a steady main-road flow and
 * a side-road demand it can't take: the side road's queue grows from the junction, the main road keeps moving.
 *
 * @returns {void}
 */
function checkSaturation() {
  const network = buildNetwork(tJunctionSpec({ armLength: 400 }), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  let id = 0;
  for (let time = 0; time < 900; time += 3.5) {
    addTrip(traffic, { id: 'we' + id++, mode: 'drive', from: { terminal: 'W' }, to: { terminal: 'E' }, departAt: time });
    addTrip(traffic, { id: 'ew' + id++, mode: 'drive', from: { terminal: 'E' }, to: { terminal: 'W' }, departAt: time + 1.7 });
  }
  for (let time = 0; time < 900; time += 9) {
    addTrip(traffic, { id: 'side' + id++, mode: 'drive', from: { terminal: 'S' }, to: { terminal: 'W' }, departAt: time });
  }
  const sideLane = network.junctions.get('C').arms.find(arm => arm.linkId === 'C-S').inLanes[0];
  const sideQueues = [];
  let mainQueueMost = 0;
  for (let minute = 1; minute <= 12; minute++) {
    step(traffic, 60);
    let side = 0;
    for (const queue of queues(traffic)) {
      if (queue.laneId === sideLane) {
        side = queue.vehicles;
      } else {
        mainQueueMost = Math.max(mainQueueMost, queue.vehicles);
      }
    }
    sideQueues.push(side);
  }
  check(sideQueues[11] > sideQueues[3] && sideQueues[11] >= 10, `the side road's queue should grow back from the junction (by minute: ${sideQueues.join(', ')})`);
  check(mainQueueMost <= 2, `the main road should keep moving (its longest queue was ${mainQueueMost} vehicles)`);
}

checkGrids();
checkRepeatable();
checkSaturation();

if (failures) {
  console.log(`${failures} of ${checks} traffic invariant checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} traffic invariant checks: an hour on the 4×4 grid (all-way stops and signals) at ${LEVELS.join(', ')} vehicles an hour ` +
  'from each road in, with walkers: no overlaps, nothing stopped over 5 minutes, no trip lost or failed, every stopped vehicle explained; ' +
  'the same seed gives the same result; a saturated side road queues back from its junction and nowhere else.');
