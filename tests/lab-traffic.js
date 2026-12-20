// The traffic engine's vehicles (src/engine/traffic/lab/, stage 4): car-following on one lane (ten cars behind a
// stopped leader stop without overlapping, the minimum gap apart, and start again when it leaves); controls and the
// two gates (an all-way stop serves arrivals in order; a signalled cross never has two conflicting movements in use);
// routing (on the 4×4 grid a route goes round a lane marked full in a snapshot).
//   node tests/lab-traffic.js
import { readConfig } from '../src/config-files.js';
import { buildNetwork } from '../src/engine/traffic/lab/network.js';
import { parallelRoadsSpec } from '../src/engine/traffic/lab/builder-test.js';
import { addTrip, createTraffic, findOverlaps, step } from '../src/engine/traffic/lab/sim.js';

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

checkQueueBehindStoppedLeader();

if (failures) {
  console.log(`${failures} of ${checks} traffic checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} traffic checks: a queue behind a stopped leader, without overlaps, that starts again.`);
