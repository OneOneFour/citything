// view.js: The only way a page reads the traffic engine (stage 4), read-only: vehicles and walkers with their positions
// and reasons, a sentence explaining any vehicle, lane fullness, signal states and queues. Nothing here changes the
// traffic.

import { pointAlong } from './geometry.js';
import { signalState } from './control.js';

const ORDINALS = ['1st', '2nd', '3rd'];

/**
 * An ordinal, in words for the first few: 1st, 2nd, 3rd, 4th ...
 *
 * @param {number} count - from 1
 * @returns {string} the ordinal
 */
function ordinal(count) {
  if (count <= 3) {
    return ORDINALS[count - 1];
  }
  return `${count}th`;
}

/**
 * Where a vehicle is drawn: the middle of its body, and the direction it faces.
 *
 * @param {object} traffic - the traffic
 * @param {object} vehicle - the vehicle
 * @returns {{x: number, y: number, dx: number, dy: number}} the point and unit direction
 */
export function vehiclePlace(traffic, vehicle) {
  const lane = traffic.network.lanes.get(vehicle.route[vehicle.index]);
  let along = vehicle.s - vehicle.length / 2;
  let drawLane = lane;
  if (along < 0 && vehicle.index > 0) {
    const before = traffic.network.lanes.get(vehicle.route[vehicle.index - 1]);
    drawLane = before;
    along += before.length;
  }
  return pointAlong(drawLane.points, drawLane.lengths, along);
}

/**
 * Every vehicle on the road, for drawing.
 *
 * @param {object} traffic - the traffic
 * @returns {Array<{id: number, type: string, x: number, y: number, dx: number, dy: number, length: number, reason: string,
 *   stopped: boolean}>} the vehicles
 */
export function vehicleViews(traffic) {
  const stoppedSpeed = traffic.config.junctions.stoppedSpeed;
  return traffic.vehicles.map(function (vehicle) {
    const place = vehiclePlace(traffic, vehicle);
    return {
      id: vehicle.id, type: vehicle.type, x: place.x, y: place.y, dx: place.dx, dy: place.dy, length: vehicle.length,
      reason: vehicle.reason, stopped: vehicle.speed < stoppedSpeed,
    };
  });
}

/**
 * Every walker, for drawing.
 *
 * @param {object} traffic - the traffic
 * @returns {Array<{id: number, x: number, y: number, waiting: boolean}>} the walkers
 */
export function walkerViews(traffic) {
  return traffic.walkers.map(walker => ({ id: walker.id, x: walker.x, y: walker.y, waiting: Boolean(walker.held) }));
}

/**
 * A vehicle by id, or null.
 *
 * @param {object} traffic - the traffic
 * @param {number} id - its id
 * @returns {object|null} the vehicle
 */
function vehicleById(traffic, id) {
  return traffic.vehicles.find(vehicle => vehicle.id === id) || null;
}

/**
 * Who a held vehicle is waiting at: the junction its lane runs into.
 *
 * @param {object} traffic - the traffic
 * @param {object} vehicle - the vehicle
 * @returns {string} e.g. "junction C"
 */
function junctionName(traffic, vehicle) {
  const lane = traffic.network.lanes.get(vehicle.route[vehicle.index]);
  const junction = traffic.network.junctions.get(lane.toNode || lane.junctionId);
  if (!junction) {
    return 'the junction';
  }
  const names = { allWayStop: 'the all-way stop', signal: 'the signal', priority: 'the junction', none: 'the junction' };
  return `${names[junction.control.type] || 'the junction'} at ${junction.id}`;
}

/**
 * A sentence for why a vehicle is going the speed it is, from its reason. A vehicle stopped behind another follows
 * the queue to its front and says what holds that one: "3rd in the queue for the signal at C: the light is red ...".
 *
 * @param {object} traffic - the traffic
 * @param {object} vehicle - the vehicle
 * @returns {string} the sentence
 */
export function detailOf(traffic, vehicle) {
  const lane = traffic.network.lanes.get(vehicle.route[vehicle.index]);
  const kmh = Math.round(vehicle.speed * 3.6);
  const limit = Math.round(lane.speedLimit * vehicle.params.speedFactor * 3.6);
  if (vehicle.reason === 'cruising') {
    if (kmh >= limit - 1) {
      return `Driving at its speed (${limit} km/h here); nothing ahead slows it.`;
    }
    return `Speeding up towards ${limit} km/h; nothing ahead slows it.`;
  }
  if (vehicle.reason === 'turnAhead') {
    const next = traffic.network.lanes.get(vehicle.route[vehicle.index + 1]);
    return `Slowing for the turn ahead (${Math.round(next.speedLimit * 3.6)} km/h through the junction).`;
  }
  if (vehicle.reason === 'arriving') {
    return 'Pulling in at the kerb at the end of its trip.';
  }
  if (vehicle.reason === 'junction') {
    if (vehicle.held) {
      return vehicle.held.sentence;
    }
    return `Approaching ${junctionName(traffic, vehicle)}.`;
  }
  // following: walk the queue to its front
  const leader = vehicleById(traffic, vehicle.leaderId);
  if (!leader) {
    return 'Following the vehicle ahead.';
  }
  const stoppedSpeed = traffic.config.junctions.stoppedSpeed * traffic.config.view.crawlingSpeedFactor;
  if (vehicle.speed > stoppedSpeed) {
    return `Following vehicle ${leader.id}, ${Math.max(0, vehicle.gap).toFixed(0)} m ahead, at ${kmh} km/h.`;
  }
  let position = 2;
  let front = leader;
  const seen = new Set([vehicle.id]);
  while (front.reason === 'following' && !seen.has(front.id)) {
    seen.add(front.id);
    const next = vehicleById(traffic, front.leaderId);
    if (!next) {
      break;
    }
    front = next;
    position++;
  }
  if (front.reason === 'junction' && front.held) {
    return `${ordinal(position)} in the queue for ${junctionName(traffic, front)}. At the front, vehicle ${front.id}: ${front.held.sentence}`;
  }
  if (front.reason === 'following') {
    // the queue leads back round to itself: each vehicle waits for the one ahead (gridlock)
    return `Stuck in a ring of ${seen.size} vehicles, each waiting for the one ahead (gridlock).`;
  }
  return `Queued behind vehicle ${leader.id} (${ordinal(position)} in a queue led by vehicle ${front.id}: ${detailOf(traffic, front)})`;
}

/**
 * Everything the lab shows about one vehicle.
 *
 * @param {object} traffic - the traffic
 * @param {number} id - its id
 * @returns {object|null} id, type, speedKmh, reason, detail, route (lane ids), at (its lane index in the route), trip,
 *   secondsOnRoad, stoppedFor (seconds, 0 if moving); or null if it isn't on the road
 */
export function describeVehicle(traffic, id) {
  const vehicle = vehicleById(traffic, id);
  if (!vehicle) {
    return null;
  }
  let stoppedFor = 0;
  if (vehicle.stoppedSince !== null) {
    stoppedFor = traffic.time - vehicle.stoppedSince;
  }
  return {
    id: vehicle.id, type: vehicle.type, speedKmh: Math.round(vehicle.speed * 3.6), reason: vehicle.reason,
    detail: detailOf(traffic, vehicle), route: vehicle.route.slice(), at: vehicle.index, trip: vehicle.trip,
    secondsOnRoad: traffic.time - vehicle.onRoadAt, stoppedFor,
  };
}

/**
 * Everything the lab shows about one walker.
 *
 * @param {object} traffic - the traffic
 * @param {number} id - its id
 * @returns {object|null} id, detail, path (edge ids), at, trip; or null
 */
export function describeWalker(traffic, id) {
  const walker = traffic.walkers.find(each => each.id === id);
  if (!walker) {
    return null;
  }
  let detail = 'Walking along the pavement.';
  if (walker.crossing) {
    detail = 'Crossing the road on the crosswalk.';
  }
  if (walker.held) {
    detail = walker.held.sentence;
  }
  return { id: walker.id, detail, path: walker.path.map(step => step.edgeId), at: walker.index, trip: walker.trip };
}

/**
 * How full each lane with vehicles on it is: the vehicles' lengths and minimum gaps over the lane's length, at most 1.
 *
 * @param {object} traffic - the traffic
 * @returns {Object<string, number>} lane id → 0 to 1
 */
export function laneFullness(traffic) {
  const used = {};
  for (const vehicle of traffic.vehicles) {
    const laneId = vehicle.route[vehicle.index];
    used[laneId] = (used[laneId] || 0) + vehicle.length + vehicle.params.minimumGap;
  }
  const fullness = {};
  for (const laneId of Object.keys(used)) {
    fullness[laneId] = Math.min(1, used[laneId] / Math.max(1, traffic.network.lanes.get(laneId).length));
  }
  return fullness;
}

/**
 * What a movement in the current phase shows at a stage of it.
 *
 * @param {string} stage - 'green', 'amber' or 'red'
 * @param {string} onGreen - what it shows on green ('green', or 'gap' for a permissive turn)
 * @returns {string} 'green', 'gap', 'amber' or 'red'
 */
function lightShown(stage, onGreen) {
  if (stage === 'green') {
    return onGreen;
  }
  return stage;
}

/**
 * What each movement's light (or sign) shows now: 'green', 'amber' or 'red' at a signal (a permissive turn on green:
 * 'gap'); 'stop' at an all-way stop; 'yield' for a movement that gives way at a priority junction; otherwise 'go'.
 *
 * @param {object} traffic - the traffic
 * @returns {Map<string, string>} connection id → state
 */
export function movementStates(traffic) {
  const states = new Map();
  for (const junction of traffic.network.junctions.values()) {
    const plan = junction.control;
    if (plan.type === 'signal') {
      const state = signalState(plan, traffic.time);
      const phase = plan.phases[state.phase];
      for (const id of junction.connections) {
        let shown = 'red';
        if (phase.protected.includes(id)) {
          shown = lightShown(state.stage, 'green');
        } else if (phase.permissive.includes(id)) {
          shown = lightShown(state.stage, 'gap');
        }
        states.set(id, shown);
      }
    } else if (plan.type === 'allWayStop') {
      for (const id of junction.connections) {
        states.set(id, 'stop');
      }
    } else if (plan.type === 'priority') {
      for (const id of junction.connections) {
        states.set(id, plan.yields[id] ? 'yield' : 'go');
      }
    } else {
      for (const id of junction.connections) {
        states.set(id, 'go');
      }
    }
  }
  return states;
}

/**
 * The queue on each lane into a junction: how many vehicles are in a queue reaching back from its stop line (each
 * slower than 2 m/s, and no more than a few metres behind the one ahead).
 *
 * @param {object} traffic - the traffic
 * @returns {Array<{laneId: string, junctionId: string, vehicles: number, metres: number}>} the queues, longest first
 */
export function queues(traffic) {
  const byLane = new Map();
  // slower than this counts as queueing (a queue creeps forward as its front gets through)
  const slow = 2;
  for (const vehicle of traffic.vehicles) {
    const lane = traffic.network.lanes.get(vehicle.route[vehicle.index]);
    if (lane.kind !== 'link' || vehicle.speed > slow) {
      continue;
    }
    if (!byLane.has(lane.id)) {
      byLane.set(lane.id, []);
    }
    byLane.get(lane.id).push(vehicle);
  }
  const result = [];
  for (const [laneId, vehicles] of byLane) {
    const lane = traffic.network.lanes.get(laneId);
    vehicles.sort((a, b) => b.s - a.s);
    let reach = lane.length;
    let count = 0;
    for (const vehicle of vehicles) {
      if (reach - vehicle.s > traffic.config.view.queueGapMetres) {
        break;
      }
      count++;
      reach = vehicle.s - vehicle.length;
    }
    if (count) {
      result.push({ laneId, junctionId: lane.toNode, vehicles: count, metres: lane.length - reach });
    }
  }
  result.sort((a, b) => b.vehicles - a.vehicles || (a.laneId < b.laneId ? -1 : 1));
  return result;
}

/**
 * The trips so far: finished, failed, still going and waiting to start.
 *
 * @param {object} traffic - the traffic
 * @returns {object} drivesThrough, drivesFailed, walksThrough, walksFailed, onRoad, walking, waitingToStart (due but no
 *   room yet), longestStop (seconds the longest-stopped vehicle has stood), averageDriveSeconds
 */
export function tripSummary(traffic) {
  const summary = {
    drivesThrough: 0, drivesFailed: 0, walksThrough: 0, walksFailed: 0, onRoad: traffic.vehicles.length,
    walking: traffic.walkers.length, waitingToStart: 0, longestStop: 0, averageDriveSeconds: 0,
  };
  let driveSeconds = 0;
  for (const trip of traffic.finished) {
    if (trip.mode === 'walk') {
      if (trip.gotThrough) {
        summary.walksThrough++;
      } else {
        summary.walksFailed++;
      }
    } else if (trip.gotThrough) {
      summary.drivesThrough++;
      driveSeconds += trip.seconds;
    } else {
      summary.drivesFailed++;
    }
  }
  if (summary.drivesThrough) {
    summary.averageDriveSeconds = driveSeconds / summary.drivesThrough;
  }
  for (const trip of traffic.pending) {
    if (trip.departAt <= traffic.time) {
      summary.waitingToStart++;
    }
  }
  for (const vehicle of traffic.vehicles) {
    if (vehicle.stoppedSince !== null) {
      summary.longestStop = Math.max(summary.longestStop, traffic.time - vehicle.stoppedSince);
    }
  }
  return summary;
}
