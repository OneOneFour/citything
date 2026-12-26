// network-tools.js: What the traffic engine's tests use to read a network and its traffic: the outer lanes in and out,
// what can be reached, the plain route between two lanes, a network as text, and vehicles that overlap.

import { rngFrom, rngState } from '../../src/engine/core/util.js';
import { entryLanesOf, exitLanesOf, nextLanes } from '../../src/engine/traffic/network.js';
import { findBestRoute } from '../../src/engine/traffic/routing.js';
import { buildSnapshot } from '../../src/engine/traffic/sim.js';
import { findWalkBetween } from '../../src/engine/traffic/walk.js';

/**
 * The outer lane a vehicle enters town on at a terminal, or null.
 *
 * @param {object} network - the network
 * @param {string} terminalId - the terminal
 * @returns {string|null} a lane id
 */
export function entryLaneOf(network, terminalId) {
  const lanes = entryLanesOf(network, terminalId);
  return lanes.length ? lanes[lanes.length - 1] : null;
}

/**
 * The outer lane a vehicle leaves town by at a terminal, or null.
 *
 * @param {object} network - the network
 * @param {string} terminalId - the terminal
 * @returns {string|null} a lane id
 */
export function exitLaneOf(network, terminalId) {
  const lanes = exitLanesOf(network, terminalId);
  return lanes.length ? lanes[lanes.length - 1] : null;
}

/**
 * Every lane that can be reached from a lane by driving (itself included).
 *
 * @param {object} network - the network
 * @param {string} fromLane - the lane to start from
 * @returns {Set<string>} lane ids
 */
export function reachableFrom(network, fromLane) {
  const seen = new Set([fromLane]);
  const queue = [fromLane];
  while (queue.length) {
    const laneId = queue.pop();
    for (const nextId of nextLanes(network, network.lanes.get(laneId))) {
      if (!seen.has(nextId)) {
        seen.add(nextId);
        queue.push(nextId);
      }
    }
  }
  return seen;
}

/**
 * The shortest walking path between two kerb nodes: the paths to take, each with the way it is walked.
 *
 * @param {object} graph - the walk graph
 * @param {string} from - a kerb node
 * @param {string} to - another
 * @returns {Array<{edgeId: string, forward: boolean}>|null} the path, or null if there is no way
 */
export function findWalk(graph, from, to) {
  const found = findWalkBetween(graph, { kerb: from }, { kerb: to });
  if (!found) {
    return null;
  }
  return found.path;
}

/**
 * Every pair of vehicles that overlap on a lane now (a back behind the front of the vehicle behind it), as text; empty
 * if none do. For the tests' invariants.
 *
 * @param {object} traffic - the traffic
 * @returns {Array<string>} one line per overlap
 */
export function findOverlaps(traffic) {
  buildSnapshot(traffic);
  const found = [];
  for (const [laneId, entries] of traffic.occupancy) {
    for (let i = 1; i < entries.length; i++) {
      const behind = entries[i - 1];
      const ahead = entries[i];
      const aheadBack = ahead.front - ahead.vehicle.length;
      if (behind.front > aheadBack + 0.01) {
        found.push(`on ${laneId}: vehicle ${behind.vehicle.id} (front ${behind.front.toFixed(2)}) overlaps vehicle ${ahead.vehicle.id} (back ${aheadBack.toFixed(2)})`);
      }
    }
  }
  return found;
}

/**
 * A number rounded to centimetres, as text.
 *
 * @param {number} value - metres
 * @returns {string} the text
 */
function metresText(value) {
  return (Math.round(value * 100) / 100).toFixed(2);
}

/**
 * The whole network as sorted lines of text: every lane (its points and limit), every junction (its kind, control,
 * connections, conflicts, crosswalks and corners). Two networks with the same text are the same network; the tests
 * use it to check that rebuilding a part gives what building from scratch gives.
 *
 * @param {object} network - the network
 * @returns {string} the description
 */
export function describeNetwork(network) {
  const lines = [];
  for (const lane of network.lanes.values()) {
    const points = lane.points.map(point => metresText(point.x) + ',' + metresText(point.y)).join(' ');
    lines.push(`lane ${lane.id} ${lane.kind} ${metresText(lane.speedLimit)} ${points}`);
  }
  for (const junction of network.junctions.values()) {
    lines.push(`junction ${junction.id} ${junction.kind} ${junction.arms.map(arm => arm.key).join(' ')} control ${describeControl(junction.control)}`);
    for (const id of junction.connections) {
      lines.push(`  conflicts ${id}: ${junction.conflicts.get(id).slice().sort().join(' ')}`);
    }
    for (const crosswalk of junction.crosswalks) {
      lines.push(`  crosswalk ${crosswalk.id} ${crosswalk.marked} ${crosswalk.conflicts.slice().sort().join(' ')}`);
    }
    for (const corner of junction.corners) {
      lines.push(`  corner ${corner.from} ${corner.to}`);
    }
  }
  lines.sort();
  return lines.join('\n');
}

/**
 * A junction's control as text, for describeNetwork.
 *
 * @param {object|null} control - the control's plan
 * @returns {string} the text
 */
function describeControl(control) {
  if (!control) {
    return 'none';
  }
  return JSON.stringify(control, function (key, value) {
    if (value instanceof Set) {
      return Array.from(value).sort();
    }
    if (value instanceof Map) {
      return Array.from(value.entries()).sort();
    }
    return value;
  });
}

/**
 * A seeded random number generator (xorshift32), so a run with the same seed plays out the same way every time.
 * The bit operations here are the algorithm itself, working on a 32-bit unsigned state.
 *
 * @param {number} seed - any number; it is turned into a 32-bit unsigned integer (0 becomes 1)
 * @returns {function(): number} a function returning the next random number in [0, 1) each time it is called
 */
export function makeRng(seed) {
  return rngFrom(rngState(seed));
}

/**
 * The cheapest route from the start of one lane to the end of another.
 *
 * @param {object} network - the network
 * @param {string} fromLane - the lane it starts on
 * @param {string} toLane - the lane it ends on
 * @param {object} [options] - as findBestRoute: fullness (a snapshot) and cache (a Map to keep routes in)
 * @returns {Array<string>|null} the lane ids, or null if there is no way
 */
export function routeAcross(network, fromLane, toLane, options) {
  const starts = [{ lane: fromLane, distance: 0 }];
  const ends = [{ lane: toLane, distance: network.lanes.get(toLane).length }];
  const found = findBestRoute(network, starts, ends, options);
  if (!found) {
    return null;
  }
  return found.route;
}
