// The traffic network (src/engine/traffic/network.js, stage 4): on a four-way cross, opposing straight movements
// don't conflict, crossing ones do, and two movements into one lane do; every lane in has a way through; lanes sit on
// the driving side (a setting); and a signal's phases never hold two conflicting movements with right of way.
//   node tests/lab-network.js
import { readConfig } from '../src/config-files.js';
import { buildNetwork } from '../src/engine/traffic/network.js';
import { avenueSpec, crossSpec, gridSpec, tJunctionSpec } from './traffic-lab/builder-test.js';
import { describeNetwork } from './traffic-lab/network-tools.js';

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
 * The movement through a junction from one arm's link to another's.
 *
 * @param {object} network - the network
 * @param {object} junction - the junction
 * @param {string} fromLink - the link it comes in on
 * @param {string} toLink - the link it leaves by
 * @returns {object|undefined} the connection lane
 */
function movement(network, junction, fromLink, toLink) {
  for (const id of junction.connections) {
    const connection = network.lanes.get(id);
    if (connection.fromArm.startsWith(fromLink + '<') && connection.toArm.startsWith(toLink + '<')) {
      return connection;
    }
  }
  return undefined;
}

/**
 * Whether two movements of a junction conflict, by its conflict table.
 *
 * @param {object} junction - the junction
 * @param {object} first - a connection
 * @param {object} second - another
 * @returns {boolean} true if they conflict
 */
function conflict(junction, first, second) {
  return junction.conflicts.get(first.id).includes(second.id);
}

/**
 * Rule: on a four-way cross, opposing straight movements don't conflict, crossing ones do, two movements into one
 * lane do (a merge), and opposing turns across traffic pass each other.
 *
 * @returns {void}
 */
function checkCrossConflicts() {
  const network = buildNetwork(crossSpec('allWayStop'), CONFIG);
  const junction = network.junctions.get('C');
  check(junction.connections.length === 12, `a cross of one-lane streets should have 12 movements, not ${junction.connections.length}`);
  const southNorth = movement(network, junction, 'C-S', 'C-N');
  const northSouth = movement(network, junction, 'C-N', 'C-S');
  const eastWest = movement(network, junction, 'C-E', 'C-W');
  const southEast = movement(network, junction, 'C-S', 'C-E');
  const westEast = movement(network, junction, 'C-W', 'C-E');
  const southWest = movement(network, junction, 'C-S', 'C-W');
  const northEast = movement(network, junction, 'C-N', 'C-E');
  check(southNorth.turn === 'straight' && southEast.turn === 'near' && southWest.turn === 'across',
    `driving on the right, south to north is straight, south to east a near turn and south to west a turn across, not ${southNorth.turn}, ${southEast.turn}, ${southWest.turn}`);
  check(!conflict(junction, southNorth, northSouth), 'opposing straight movements should not conflict');
  check(conflict(junction, southNorth, eastWest), 'crossing straight movements should conflict');
  check(conflict(junction, southEast, westEast), 'two movements into the same lane (a near turn and a straight on) should conflict');
  check(!conflict(junction, southWest, northEast), 'opposing turns across traffic should pass each other without conflict');
  check(conflict(junction, southWest, northSouth), 'a turn across traffic should conflict with the oncoming straight movement');
  // the conflict table is symmetric
  let symmetric = true;
  for (const [id, others] of junction.conflicts) {
    for (const other of others) {
      if (!junction.conflicts.get(other).includes(id)) {
        symmetric = false;
      }
    }
  }
  check(symmetric, 'the conflict table should be symmetric');
  // crosswalks: one across each arm, each crossed by the six movements that use that arm
  check(junction.crosswalks.length === 4, `a cross should have 4 crosswalks, not ${junction.crosswalks.length}`);
  for (const crosswalk of junction.crosswalks) {
    check(crosswalk.conflicts.length === 6, `crosswalk ${crosswalk.id} should be crossed by 6 movements, not ${crosswalk.conflicts.length}`);
    check(crosswalk.marked, `at an all-way stop crosswalk ${crosswalk.id} should be marked`);
  }
}

/**
 * Rule: lanes sit on the driving side, and which turns are "near" and "across" follows it (traffic.jsonc
 * drivingSide).
 *
 * @returns {void}
 */
function checkDrivingSide() {
  const right = buildNetwork(crossSpec('allWayStop'), CONFIG);
  const left = buildNetwork(crossSpec('allWayStop'), Object.assign({}, CONFIG, { drivingSide: 'left' }));
  // the lane coming north into the junction from the south: on the right it is east of the centre line (x > 80)
  const rightLane = right.lanes.get('C-S:b0');
  const leftLane = left.lanes.get('C-S:b0');
  check(rightLane.points[0].x > 80 && leftLane.points[0].x < 80,
    `the northbound lane should be east of the centre line driving on the right and west of it on the left, not at x ${rightLane.points[0].x} and ${leftLane.points[0].x}`);
  const southEast = movement(left, left.junctions.get('C'), 'C-S', 'C-E');
  check(southEast.turn === 'across', `driving on the left, south to east crosses oncoming traffic, not ${southEast.turn}`);
}

/**
 * Rule: every lane coming into a junction (not a terminal) has at least one movement out, and every lane leaving one
 * is reached by at least one, on every test network.
 *
 * @returns {void}
 */
function checkEveryLaneServed() {
  const specs = {
    cross: crossSpec('signal'), tJunction: tJunctionSpec(), grid: gridSpec('allWayStop'), avenue: avenueSpec(),
  };
  for (const [name, spec] of Object.entries(specs)) {
    const network = buildNetwork(spec, CONFIG);
    for (const junction of network.junctions.values()) {
      if (junction.kind === 'terminal') {
        continue;
      }
      const reached = new Set();
      for (const id of junction.connections) {
        reached.add(network.lanes.get(id).toLane);
      }
      for (const arm of junction.arms) {
        for (const laneId of arm.inLanes) {
          check((junction.outgoing.get(laneId) || []).length > 0, `${name}: lane ${laneId} into ${junction.id} has no way through`);
        }
        for (const laneId of arm.outLanes) {
          check(reached.has(laneId), `${name}: lane ${laneId} out of ${junction.id} is never reached`);
        }
      }
    }
  }
}

/**
 * Rule: an avenue has two lanes each way; at the signal its inner lane turns across and its outer lane turns near, and
 * a one-way street has lanes leaving the junction only.
 *
 * @returns {void}
 */
function checkAvenue() {
  const network = buildNetwork(avenueSpec(), CONFIG);
  const link = network.links.get('C-E');
  check(link.forward.length === 2 && link.backward.length === 2, 'an avenue should have two lanes each way');
  const oneWay = network.links.get('C-S');
  check(oneWay.forward.length === 2 && oneWay.backward.length === 0, 'a one-way street should have its lanes one way only');
  const junction = network.junctions.get('C');
  for (const id of junction.connections) {
    const connection = network.lanes.get(id);
    const lane = network.lanes.get(connection.fromLane);
    if (lane.laneCount > 1 && connection.turn === 'across') {
      check(lane.index === 0, `on a road of two lanes only the inner lane turns across (${id})`);
    }
    if (lane.laneCount > 1 && connection.turn === 'near') {
      check(lane.index === lane.laneCount - 1, `on a road of two lanes only the outer lane makes the near turn (${id})`);
    }
  }
}

/**
 * Rule: no signal phase holds two conflicting movements with right of way, every movement is in some phase, and each
 * crosswalk walks in at least one phase.
 *
 * @returns {void}
 */
function checkSignalPhases() {
  for (const turnsAcross of ['protected', 'permissive', 'both']) {
    const network = buildNetwork(crossSpec('signal', { turnsAcross }), CONFIG);
    const junction = network.junctions.get('C');
    const plan = junction.control;
    const covered = new Set();
    for (const phase of plan.phases) {
      for (const id of phase.protected) {
        covered.add(id);
        for (const other of phase.protected) {
          check(!junction.conflicts.get(id).includes(other), `${turnsAcross}: a phase holds conflicting protected movements ${id} and ${other}`);
        }
      }
      for (const id of phase.permissive) {
        covered.add(id);
      }
    }
    check(covered.size === junction.connections.length, `${turnsAcross}: every movement should be in a phase (${covered.size} of ${junction.connections.length})`);
    for (const crosswalk of junction.crosswalks) {
      check(plan.phases.some(phase => phase.walk.includes(crosswalk.id)), `${turnsAcross}: crosswalk ${crosswalk.id} never walks`);
    }
    if (turnsAcross === 'protected') {
      check(plan.phases.length === 4, `protected turns at a cross should give 4 phases, not ${plan.phases.length}`);
    }
    if (turnsAcross === 'permissive') {
      check(plan.phases.length === 2, `permissive turns at a cross should give 2 phases, not ${plan.phases.length}`);
    }
  }
}

/**
 * Rule: at a priority junction the main road doesn't give way, the side road does, and only the side road's crosswalk
 * is marked.
 *
 * @returns {void}
 */
function checkPriority() {
  const network = buildNetwork(tJunctionSpec(), CONFIG);
  const junction = network.junctions.get('C');
  const plan = junction.control;
  check(plan.major.length === 2 && plan.major.every(key => !key.startsWith('C-S')), `the main road should be west–east, not ${plan.major}`);
  const westEast = movement(network, junction, 'W-C', 'C-E');
  const southEast = movement(network, junction, 'C-S', 'C-E');
  const southWest = movement(network, junction, 'C-S', 'W-C');
  check(!plan.yields[westEast.id], 'a main-road straight movement should not give way');
  check(plan.yields[southWest.id] && plan.yields[southWest.id].length > 0, 'a side-road turn across should give way to main-road traffic');
  check(plan.yields[southEast.id] && plan.yields[southEast.id].includes(westEast.id), 'a side-road near turn should give way to the main-road traffic it merges with');
  for (const crosswalk of junction.crosswalks) {
    check(crosswalk.marked === crosswalk.arm.startsWith('C-S'), `only the side road's crosswalk should be marked (${crosswalk.id})`);
  }
}

/**
 * Rule: building the same spec twice gives the same network.
 *
 * @returns {void}
 */
function checkRepeatable() {
  const first = describeNetwork(buildNetwork(gridSpec('signal'), CONFIG));
  const second = describeNetwork(buildNetwork(gridSpec('signal'), CONFIG));
  check(first === second, 'building the same spec twice should give the same network');
}

checkCrossConflicts();
checkDrivingSide();
checkEveryLaneServed();
checkAvenue();
checkSignalPhases();
checkPriority();
checkRepeatable();

if (failures) {
  console.log(`${failures} of ${checks} traffic network checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} traffic network checks: conflicts from geometry (opposing straights clear, crossings and merges conflict), ` +
  'lanes on the driving side, every lane served, avenue lanes, signal phases without conflicts, priority and crosswalks.');
