// sim.js: The traffic simulation (stage 4): trips become vehicles and walkers, and step() moves them all in fixed steps
// of traffic.jsonc stepSeconds of movement time.
//
//   createTraffic(network, config)                    a traffic with no one in it
//   addTrip(traffic, {id, mode, from, to, departAt})  a trip to start at a time (mode 'drive' or 'walk'; a drive's
//                                                     from and to are {terminal} or {lane, distance}, a walk's {kerb})
//   step(traffic, seconds)                            moves it on (in whole steps; a remainder waits for the next call)
//   replaceNetwork(traffic, network)                  after a road edit: vehicles and walkers are re-placed by lane
//                                                     and path id where those survive
//
// Finished or failed trips are appended to traffic.finished as {id, mode, seconds, gotThrough}; stage 5 turns them into
// travel messages.
//
// Each step: (1) the snapshot: which vehicles are on which lanes, (2) trips due start, if there is room, (3) each
// junction decides, in the order vehicles reached it, who may enter: the control's gate (control.js), then the
// conflict gate (no conflicting movement in use or promised this step, no walker on a marked crosswalk it crosses) and
// room beyond the junction, (4) every vehicle decides its acceleration from the snapshot (vehicle.js), (5) all move,
// (6) walkers move (walk.js). A vehicle reaching a terminal leaves at speed; one whose trip ends at a kerb stops there
// and is removed.
//
// The engine uses no browser features and reads nothing but its network and config, so it runs in Node tests and could
// run in a Web Worker. It never reads the economy.

import { beginPass, createControl, record, whyNot } from './control.js';
import { entryLanesOf, exitLanesOf, nextLanes } from './network.js';
import { findBestRoute } from './routing.js';
import { advance, decide, decisionDistance, makeVehicle } from './vehicle.js';
import { buildWalkGraph, crosswalkUse, giveUpSeconds, replaceWalkGraph, startWalk, stepWalkers } from './walk.js';
import { stoppingDistance } from './carfollow.js';
import { nearestAlong, pointAlong } from './geometry.js';

/**
 * A traffic simulation on a network, with no one in it yet.
 *
 * @param {object} network - the network (network.js)
 * @param {object} config - traffic.jsonc
 * @returns {object} the traffic
 */
export function createTraffic(network, config) {
  const traffic = {
    config,
    network: null,
    time: 0,
    steps: 0,
    carry: 0,
    vehicles: [],
    walkers: [],
    pending: [],
    finished: [],
    nextVehicleId: 1,
    nextWalkerId: 1,
    routeCache: new Map(),
    controls: new Map(),
    // the snapshot, rebuilt each step: lane id → [{vehicle, front}] sorted by front, for every lane a vehicle's body is on
    occupancy: new Map(),
    // this step's promises: connection id → the vehicle let in
    reserved: new Map(),
    walkGraph: null,
    crosswalkUse: new Map(),
  };
  useNetwork(traffic, network);
  return traffic;
}

/**
 * Sets the traffic's network: its controls and its walk graph.
 *
 * @param {object} traffic - the traffic
 * @param {object} network - the network
 * @returns {void}
 */
function useNetwork(traffic, network) {
  traffic.network = network;
  traffic.controls = new Map();
  for (const junction of network.junctions.values()) {
    traffic.controls.set(junction.id, createControl(junction));
  }
  traffic.walkGraph = buildWalkGraph(network);
  traffic.walkCache = new Map();
  traffic.occupancy = new Map();
}

/**
 * Adds a trip, to start at its departure time.
 *
 * @param {object} traffic - the traffic
 * @param {object} trip - {id, mode: 'drive' or 'walk', from, to, departAt (seconds), vehicleType ('car' or 'truck')}
 * @returns {void}
 */
export function addTrip(traffic, trip) {
  const entry = Object.assign({ vehicleType: 'car' }, trip);
  // kept in order of departure (stable: trips leaving at the same time keep the order they were added)
  let index = traffic.pending.length;
  while (index > 0 && traffic.pending[index - 1].departAt > entry.departAt) {
    index--;
  }
  traffic.pending.splice(index, 0, entry);
}

/**
 * Moves the traffic on by some seconds of movement time, in whole steps; what is left over is carried to the next call.
 *
 * @param {object} traffic - the traffic
 * @param {number} seconds - seconds of movement time
 * @returns {number} the number of steps taken
 */
export function step(traffic, seconds) {
  const stepSeconds = traffic.config.stepSeconds;
  traffic.carry += seconds;
  let taken = 0;
  while (traffic.carry >= stepSeconds - 1e-9) {
    traffic.carry -= stepSeconds;
    stepOnce(traffic, stepSeconds);
    taken++;
  }
  return taken;
}

/**
 * One step.
 *
 * @param {object} traffic - the traffic
 * @param {number} seconds - its length
 * @returns {void}
 */
function stepOnce(traffic, seconds) {
  buildSnapshot(traffic);
  traffic.crosswalkUse = crosswalkUse(traffic);
  startDueTrips(traffic);
  decideJunctions(traffic);
  const findAhead = function (vehicle, reach) {
    return vehicleAhead(traffic, vehicle, reach);
  };
  for (const vehicle of traffic.vehicles) {
    decide(traffic, vehicle, findAhead);
  }
  moveVehicles(traffic, seconds);
  stepWalkers(traffic, seconds);
  traffic.time += seconds;
  traffic.steps++;
}

// ----- The snapshot ---------------------------------------------------------------------------------------------------

/**
 * Records, for every lane, the vehicles whose bodies are on it, with each one's front measured along that lane (a
 * vehicle half into a junction is on its lane in and the connection both), sorted by front.
 *
 * @param {object} traffic - the traffic
 * @returns {void}
 */
function buildSnapshot(traffic) {
  const occupancy = traffic.occupancy;
  // emptied whole: it holds only lanes with vehicles on them (a town has thousands of lanes, most of them empty)
  occupancy.clear();
  for (const vehicle of traffic.vehicles) {
    addToSnapshot(traffic, vehicle);
  }
  for (const list of occupancy.values()) {
    if (list.length > 1) {
      list.sort(byFront);
    }
  }
}

/**
 * Orders snapshot entries by their fronts, nearest the start of the lane first (ties by vehicle id).
 *
 * @param {object} a - an entry
 * @param {object} b - another
 * @returns {number} the order
 */
function byFront(a, b) {
  if (a.front !== b.front) {
    return a.front - b.front;
  }
  return a.vehicle.id - b.vehicle.id;
}

/**
 * Adds one vehicle's body to the snapshot: on its lane, and back along its route as far as its length reaches.
 *
 * @param {object} traffic - the traffic
 * @param {object} vehicle - the vehicle
 * @returns {void}
 */
function addToSnapshot(traffic, vehicle) {
  let index = vehicle.index;
  let front = vehicle.s;
  for (;;) {
    const laneId = vehicle.route[index];
    let list = traffic.occupancy.get(laneId);
    if (!list) {
      list = [];
      traffic.occupancy.set(laneId, list);
    }
    list.push({ vehicle, front });
    if (front - vehicle.length >= 0 || index === 0) {
      break;
    }
    index--;
    front += traffic.network.lanes.get(vehicle.route[index]).length;
  }
}

/**
 * The vehicles on a lane in the snapshot.
 *
 * @param {object} traffic - the traffic
 * @param {string} laneId - the lane
 * @returns {Array<object>} entries {vehicle, front}, sorted by front
 */
export function onLane(traffic, laneId) {
  return traffic.occupancy.get(laneId) || [];
}

/**
 * The nearest vehicle ahead of one along its route, within a distance: on its own lane, the one whose back is nearest
 * beyond its front; then on each lane of its route after.
 *
 * @param {object} traffic - the traffic
 * @param {object} vehicle - the vehicle
 * @param {number} reach - how far to look, metres
 * @returns {{vehicle: object, gap: number}|null} the vehicle ahead and the gap to its back, or null
 */
function vehicleAhead(traffic, vehicle, reach) {
  let offset = -vehicle.s;
  for (let index = vehicle.index; index < vehicle.route.length; index++) {
    const laneId = vehicle.route[index];
    let nearest = null;
    let nearestBack = Infinity;
    for (const entry of onLane(traffic, laneId)) {
      if (entry.vehicle === vehicle) {
        continue;
      }
      const back = entry.front - entry.vehicle.length;
      if (index === vehicle.index && entry.front <= vehicle.s) {
        continue;
      }
      if (back < nearestBack) {
        nearestBack = back;
        nearest = entry.vehicle;
      }
    }
    if (nearest) {
      return { vehicle: nearest, gap: offset + nearestBack };
    }
    offset += traffic.network.lanes.get(laneId).length;
    if (offset > reach) {
      return null;
    }
  }
  return null;
}

// ----- Starting trips -------------------------------------------------------------------------------------------------

/**
 * Starts every trip whose time has come, if there is room where it starts; one without room waits, in order, for the
 * next step. A drive with no route, or a walk with no path, is reported failed at once.
 *
 * @param {object} traffic - the traffic
 * @returns {void}
 */
function startDueTrips(traffic) {
  const waiting = [];
  let index = 0;
  while (index < traffic.pending.length && traffic.pending[index].departAt <= traffic.time) {
    const trip = traffic.pending[index];
    index++;
    let started = false;
    if (trip.mode === 'walk') {
      started = startWalk(traffic, trip);
    } else {
      started = startDrive(traffic, trip);
    }
    if (!started) {
      waiting.push(trip);
    }
  }
  if (index > 0) {
    traffic.pending.splice(0, index, ...waiting);
  }
}

/**
 * Where a drive may start or end: lanes and distances along them. A terminal offers each of its lanes (in, from the
 * start; out, to the end, with no stop), so the route picks the lane it needs; a kerb is one place on one lane.
 *
 * @param {object} network - the network
 * @param {object} place - {terminal}, {lane, distance}, or {lanes: [{lane, distance}, ...]} (a building's door, which
 *   offers every lane of its road: stage 5)
 * @param {boolean} atStart - true for where the trip starts
 * @returns {Array<{lane: string, distance: number, leaves: boolean}>} the places (none if it isn't on the network)
 */
function drivePlaces(network, place, atStart) {
  if (place.lanes) {
    return place.lanes.filter(each => network.lanes.has(each.lane)).map(each => ({ lane: each.lane, distance: each.distance, leaves: false }));
  }
  if (place.terminal) {
    if (atStart) {
      return entryLanesOf(network, place.terminal).map(lane => ({ lane, distance: 0, leaves: false }));
    }
    return exitLanesOf(network, place.terminal).map(lane => ({ lane, distance: network.lanes.get(lane).length, leaves: true }));
  }
  const lane = network.lanes.get(place.lane);
  if (!lane) {
    return [];
  }
  return [{ lane: place.lane, distance: Math.max(0, Math.min(lane.length, place.distance)), leaves: false }];
}

/**
 * Reports a trip as finished (or failed).
 *
 * @param {object} traffic - the traffic
 * @param {object} trip - {id, mode, departAt}
 * @param {boolean} gotThrough - true if it got where it was going
 * @param {string} [why] - for a failed trip, why
 * @returns {void}
 */
export function finishTrip(traffic, trip, gotThrough, why) {
  const result = { id: trip.id, mode: trip.mode, seconds: traffic.time - trip.departAt, gotThrough };
  if (why) {
    result.why = why;
  }
  // where it waited longest, if anywhere: {junction, seconds}
  if (trip.waited) {
    let worst = null;
    for (const junctionId of Object.keys(trip.waited).sort()) {
      if (!worst || trip.waited[junctionId] > worst.seconds) {
        worst = { junction: junctionId, seconds: trip.waited[junctionId] };
      }
    }
    result.heldAt = worst;
  }
  traffic.finished.push(result);
}

/**
 * Puts a drive's vehicle on the road if there is room where it starts: nothing within its length and gap ahead of
 * it, nor close behind. It starts at the lane's speed if the road ahead is clear enough, otherwise from a standstill.
 *
 * @param {object} traffic - the traffic
 * @param {object} trip - the trip
 * @returns {boolean} true if it started (or failed, and was reported); false to try again next step
 */
function startDrive(traffic, trip) {
  const network = traffic.network;
  const starts = drivePlaces(network, trip.from, true);
  const ends = drivePlaces(network, trip.to, false);
  if (!starts.length || !ends.length) {
    finishTrip(traffic, trip, false, 'no such place on the roads');
    return true;
  }
  const params = traffic.config.vehicles[trip.vehicleType];
  // a trip waiting for room to pull out keeps the route it found (until the network changes), rather than finding it
  // again every step
  let best = null;
  if (trip.best && trip.bestVersion === network.version) {
    best = trip.best;
  } else {
    best = findBestRoute(network, starts, ends, { cache: traffic.routeCache });
    trip.best = best;
    trip.bestVersion = network.version;
  }
  if (!best) {
    finishTrip(traffic, trip, false, 'no way there by road');
    return true;
  }
  const route = best.route;
  const from = best.start;
  const to = best.end;
  const lane = network.lanes.get(from.lane);
  // its front: a vehicle entering at a terminal starts with all of it on the lane
  let front = from.distance;
  if (trip.from.terminal) {
    front = Math.min(lane.length, params.length);
  }
  const back = front - params.length;
  let clearAhead = Infinity;
  for (const entry of onLane(traffic, from.lane)) {
    const entryBack = entry.front - entry.vehicle.length;
    if (entry.front > back - traffic.config.driving.pullOutClearBehindMetres && entryBack < front + params.minimumGap) {
      return false;
    }
    if (entryBack >= front) {
      clearAhead = Math.min(clearAhead, entryBack - front);
    }
  }
  let speed = 0;
  if (trip.from.terminal) {
    const desired = lane.speedLimit * params.speedFactor;
    speed = Math.max(0, Math.min(desired, (clearAhead - params.minimumGap) / params.timeHeadway));
  }
  let endDistance = to.distance;
  if (to.leaves) {
    endDistance = null;
  }
  const vehicle = makeVehicle({
    id: traffic.nextVehicleId++, tripId: trip.id, type: trip.vehicleType, params, route, s: front, speed, endDistance,
    departAt: trip.departAt, onRoadAt: traffic.time,
  });
  vehicle.trip = trip;
  traffic.vehicles.push(vehicle);
  addToSnapshot(traffic, vehicle);
  const list = traffic.occupancy.get(from.lane);
  list.sort(byFront);
  return true;
}

// ----- Junctions: the two gates ---------------------------------------------------------------------------------------

/**
 * What a control may ask about the traffic while deciding.
 *
 * @param {object} traffic - the traffic
 * @returns {object} {config, hasStopped(vehicle, junctionId), arrivingWithin(connectionId, seconds)}
 */
function controlQuestions(traffic) {
  return {
    config: traffic.config,
    hasStopped: function (vehicle, junctionId) {
      return vehicle.stoppedAtLine === junctionId;
    },
    arrivingWithin: function (connectionId, seconds) {
      return arrivingWithin(traffic, connectionId, seconds);
    },
  };
}

/**
 * Whether a movement is in use, promised to a vehicle this step, or will be reached within some seconds by a vehicle
 * whose route takes it (counted on the movement's lane in, at its speed, or 1 m/s if slower).
 *
 * @param {object} traffic - the traffic
 * @param {string} connectionId - the movement
 * @param {number} seconds - how far ahead to look
 * @returns {boolean} true if so
 */
export function arrivingWithin(traffic, connectionId, seconds) {
  if (onLane(traffic, connectionId).length || traffic.reserved.has(connectionId)) {
    return true;
  }
  const connection = traffic.network.lanes.get(connectionId);
  const laneIn = traffic.network.lanes.get(connection.fromLane);
  for (const entry of onLane(traffic, connection.fromLane)) {
    const vehicle = entry.vehicle;
    if (vehicle.route[vehicle.index] !== laneIn.id || vehicle.route[vehicle.index + 1] !== connectionId) {
      continue;
    }
    const toLine = laneIn.length - entry.front;
    if (toLine / Math.max(1, vehicle.speed) <= seconds) {
      return true;
    }
  }
  return false;
}

/**
 * The room on a lane beyond a junction for one more vehicle: up to where the back of the last vehicle on it will be
 * if it brakes comfortably now; less what is already on the movement into it, and what this step's earlier decisions
 * have promised it.
 *
 * @param {object} traffic - the traffic
 * @param {object} connection - the movement
 * @param {Map<string, number>} promised - lane id → metres promised to vehicles let in this step
 * @returns {number} metres
 */
function roomBeyond(traffic, connection, promised) {
  const laneOut = traffic.network.lanes.get(connection.toLane);
  let room = laneOut.length + traffic.config.driving.emptyLaneRoomExtraMetres;
  const entries = onLane(traffic, laneOut.id);
  if (entries.length) {
    // the last vehicle on it gets at least as far as it would if it braked comfortably now (so a queue that is about to
    // stop isn't counted as room, and no one is let in to stand in the junction: don't block the box)
    const last = entries[0];
    room = last.front - last.vehicle.length + stoppingDistance(last.vehicle.params, last.vehicle.speed);
  }
  for (const entry of onLane(traffic, connection.id)) {
    if (entry.vehicle.route[entry.vehicle.index] === connection.id) {
      room -= entry.vehicle.length + entry.vehicle.params.minimumGap;
    }
  }
  room -= promised.get(laneOut.id) || 0;
  return room;
}

/**
 * Each junction decides who may enter it this step. A vehicle is a candidate when its next lane is a movement through
 * the junction and it is within its decision distance of the stop line (or already let in). Candidates are taken in
 * the order they reached the junction (committed ones first, then by when they stopped at the line, then by distance,
 * then id). Each must pass the control's gate and the conflict gate, and find room beyond. One let in promises its
 * movement for this step, so a later candidate with a conflicting movement waits.
 *
 * @param {object} traffic - the traffic
 * @returns {void}
 */
function decideJunctions(traffic) {
  const network = traffic.network;
  const config = traffic.config;
  traffic.reserved = new Map();
  const byJunction = new Map();
  for (const vehicle of traffic.vehicles) {
    const lane = network.lanes.get(vehicle.route[vehicle.index]);
    const nextId = vehicle.route[vehicle.index + 1];
    if (lane.kind !== 'link' || !nextId) {
      vehicle.grant = null;
      continue;
    }
    const toLine = lane.length - vehicle.s;
    noteStopAtLine(vehicle, lane, toLine, traffic);
    if (!vehicle.grant && toLine > decisionDistance(vehicle, config)) {
      vehicle.held = null;
      continue;
    }
    if (!byJunction.has(lane.toNode)) {
      byJunction.set(lane.toNode, []);
    }
    byJunction.get(lane.toNode).push({ vehicle, toLine, connectionId: nextId });
  }
  const questions = controlQuestions(traffic);
  const junctionIds = Array.from(byJunction.keys()).sort();
  for (const junctionId of junctionIds) {
    const junction = network.junctions.get(junctionId);
    const control = traffic.controls.get(junctionId);
    const candidates = byJunction.get(junctionId);
    candidates.sort(byArrival);
    beginPass(control);
    const promised = new Map();
    for (const candidate of candidates) {
      const vehicle = candidate.vehicle;
      const connection = network.lanes.get(candidate.connectionId);
      if (vehicle.grant && vehicle.grant.committed) {
        promise(traffic, promised, vehicle, connection);
        record(control, true, false);
        continue;
      }
      const controlSays = whyNot(control, connection, vehicle, traffic.time, questions);
      let held = controlSays;
      if (!held) {
        held = conflictGate(traffic, junction, connection);
      }
      let heldOnlyByRoom = false;
      if (!held && roomBeyond(traffic, connection, promised) < vehicle.length + vehicle.params.minimumGap) {
        held = { code: 'room', sentence: 'Waiting for room beyond the junction (the lane ahead is queued).' };
        heldOnlyByRoom = true;
      }
      record(control, !held, heldOnlyByRoom);
      if (held) {
        vehicle.grant = null;
        vehicle.held = held;
        continue;
      }
      const stopped = vehicle.speed < config.junctions.stoppedSpeed && candidate.toLine <= config.junctions.arrivedDistance;
      const committed = stopped || candidate.toLine <= stoppingDistance(vehicle.params, vehicle.speed) + 1;
      vehicle.grant = { connectionId: connection.id, committed };
      vehicle.held = null;
      promise(traffic, promised, vehicle, connection);
    }
  }
}

/**
 * Orders a junction's candidates: committed first, then by when they stopped at the line, then by distance to it,
 * then by id.
 *
 * @param {object} a - a candidate
 * @param {object} b - another
 * @returns {number} the order
 */
function byArrival(a, b) {
  const aCommitted = a.vehicle.grant && a.vehicle.grant.committed ? 0 : 1;
  const bCommitted = b.vehicle.grant && b.vehicle.grant.committed ? 0 : 1;
  if (aCommitted !== bCommitted) {
    return aCommitted - bCommitted;
  }
  const aStopped = a.vehicle.stoppedAtLine ? a.vehicle.stoppedAtLineTime : Infinity;
  const bStopped = b.vehicle.stoppedAtLine ? b.vehicle.stoppedAtLineTime : Infinity;
  if (aStopped !== bStopped) {
    return aStopped - bStopped;
  }
  if (a.toLine !== b.toLine) {
    return a.toLine - b.toLine;
  }
  return a.vehicle.id - b.vehicle.id;
}

/**
 * Notes when a vehicle comes to a stop at a stop line (within arrivedDistance of it, slower than stoppedSpeed), for an
 * all-way stop's order. It must allow more than a vehicle's minimum gap, because a vehicle braking for the line comes to
 * rest that gap short of it.
 *
 * @param {object} vehicle - the vehicle
 * @param {object} lane - its lane
 * @param {number} toLine - metres from its front to the line
 * @param {object} traffic - the traffic
 * @returns {void}
 */
function noteStopAtLine(vehicle, lane, toLine, traffic) {
  const junctions = traffic.config.junctions;
  if (vehicle.stoppedAtLine === lane.toNode) {
    return;
  }
  if (toLine <= junctions.arrivedDistance && vehicle.speed < junctions.stoppedSpeed) {
    vehicle.stoppedAtLine = lane.toNode;
    vehicle.stoppedAtLineTime = traffic.time;
  }
}

/**
 * The conflict gate: no conflicting movement is in use or promised this step, and no walker is on a marked crosswalk
 * this movement crosses. It never asks whose turn it is.
 *
 * @param {object} traffic - the traffic
 * @param {object} junction - the junction
 * @param {object} connection - the movement
 * @returns {object|null} {code, sentence} if held, or null
 */
function conflictGate(traffic, junction, connection) {
  for (const otherId of junction.conflicts.get(connection.id)) {
    const entries = onLane(traffic, otherId);
    let blocker = null;
    if (entries.length) {
      blocker = entries[entries.length - 1].vehicle;
    } else if (traffic.reserved.has(otherId)) {
      blocker = traffic.reserved.get(otherId);
    }
    if (blocker) {
      return { code: 'conflict', sentence: `Waiting for vehicle ${blocker.id} to cross the junction first.`, blockerId: blocker.id };
    }
  }
  const crosswalkIds = junction.crosswalkConflicts.get(connection.id) || [];
  for (const crosswalkId of crosswalkIds) {
    const crosswalk = junction.crosswalks.find(each => each.id === crosswalkId);
    if (crosswalk.marked && (traffic.crosswalkUse.get(crosswalkId) || 0) > 0) {
      return { code: 'walker', sentence: 'Giving way to a walker on the crosswalk.' };
    }
  }
  return null;
}

/**
 * Promises a movement to a vehicle for this step, and the room it takes beyond.
 *
 * @param {object} traffic - the traffic
 * @param {Map<string, number>} promised - lane id → metres promised
 * @param {object} vehicle - the vehicle let in
 * @param {object} connection - its movement
 * @returns {void}
 */
function promise(traffic, promised, vehicle, connection) {
  traffic.reserved.set(connection.id, vehicle);
  const used = promised.get(connection.toLane) || 0;
  promised.set(connection.toLane, used + vehicle.length + vehicle.params.minimumGap);
}

// ----- Moving ---------------------------------------------------------------------------------------------------------

/**
 * Moves every vehicle by its decision, on to its next lanes as it passes their ends; takes off those that reached a
 * terminal, stopped at their kerb, or have been on the road longer than giveUpSeconds (a failed trip).
 *
 * @param {object} traffic - the traffic
 * @param {number} seconds - the step
 * @returns {void}
 */
function moveVehicles(traffic, seconds) {
  const network = traffic.network;
  const junctions = traffic.config.junctions;
  const giveUp = giveUpSeconds(traffic);
  const kept = [];
  for (const vehicle of traffic.vehicles) {
    advance(vehicle, seconds);
    let done = false;
    let lane = network.lanes.get(vehicle.route[vehicle.index]);
    while (vehicle.s > lane.length) {
      const nextId = vehicle.route[vehicle.index + 1];
      if (!nextId) {
        if (vehicle.endDistance === null) {
          done = true;
        } else {
          vehicle.s = lane.length;
        }
        break;
      }
      if (lane.kind === 'link' && !(vehicle.grant && vehicle.grant.connectionId === nextId)) {
        // never into a junction without leave (maxTravel keeps it short of the line; this is only a safeguard)
        vehicle.s = lane.length;
        vehicle.speed = 0;
        break;
      }
      vehicle.s -= lane.length;
      vehicle.index++;
      if (lane.kind === 'link') {
        vehicle.grant = null;
        vehicle.stoppedAtLine = null;
      }
      lane = network.lanes.get(nextId);
    }
    if (!done && vehicle.route[vehicle.index + 1] === undefined && vehicle.endDistance !== null) {
      const atKerb = vehicle.s >= vehicle.endDistance - junctions.arrivedDistance && vehicle.speed < junctions.stoppedSpeed;
      if (atKerb) {
        done = true;
      }
    }
    if (done) {
      finishTrip(traffic, vehicle.trip, true);
      continue;
    }
    if (traffic.time + seconds - vehicle.departAt > giveUp) {
      finishTrip(traffic, vehicle.trip, false, `still on the road after ${Math.round(giveUp / 60)} minutes`);
      continue;
    }
    if (vehicle.speed < junctions.stoppedSpeed) {
      if (vehicle.stoppedSince === null) {
        vehicle.stoppedSince = traffic.time;
      }
      // the seconds its trip has waited at each junction (the one ahead, or the one it is in), for "held up at"
      const junctionId = lane.kind === 'link' ? lane.toNode : lane.junctionId;
      if (junctionId) {
        if (!vehicle.trip.waited) {
          vehicle.trip.waited = {};
        }
        vehicle.trip.waited[junctionId] = (vehicle.trip.waited[junctionId] || 0) + seconds;
      }
    } else {
      vehicle.stoppedSince = null;
    }
    kept.push(vehicle);
  }
  traffic.vehicles = kept;
}

/**
 * Takes every trip off the roads and the pavements, and every one not yet started, reporting each as failed (the town
 * does this at the end of each street day: a trip still under way then never got where it was going).
 *
 * @param {object} traffic - the traffic
 * @param {string} why - why they failed
 * @returns {void}
 */
export function abandonAll(traffic, why) {
  for (const vehicle of traffic.vehicles) {
    finishTrip(traffic, vehicle.trip, false, why);
  }
  for (const walker of traffic.walkers) {
    finishTrip(traffic, walker.trip, false, why);
  }
  for (const trip of traffic.pending) {
    finishTrip(traffic, trip, false, why);
  }
  traffic.vehicles = [];
  traffic.walkers = [];
  traffic.pending = [];
  traffic.reserved = new Map();
}

// ----- A new network --------------------------------------------------------------------------------------------------

/**
 * Swaps in a new network after a road edit or a change of control. Each vehicle whose lane survives keeps its place
 * (cut back if the lane got shorter) and is routed again from there to where it was going; one whose lane is gone, or
 * that now has no way there, is taken off and its trip reported failed. Walkers likewise (walk.js).
 *
 * @param {object} traffic - the traffic
 * @param {object} network - the new network
 * @returns {void}
 */
export function replaceNetwork(traffic, network) {
  const oldNetwork = traffic.network;
  useNetwork(traffic, network);
  const kept = [];
  for (const vehicle of traffic.vehicles) {
    let laneId = vehicle.route[vehicle.index];
    let lane = network.lanes.get(laneId);
    if (!lane) {
      // its lane was renamed or reshaped (a road it was on was split): the nearest lane going its way, where it is
      const found = nearestLaneAt(network, oldNetwork, vehicle);
      if (found) {
        laneId = found.lane.id;
        lane = found.lane;
        vehicle.s = found.distance;
      }
    }
    let route = null;
    if (lane) {
      const here = [{ lane: laneId, distance: Math.min(vehicle.s, lane.length) }];
      const best = findBestRoute(network, here, drivePlaces(network, vehicle.trip.to, false), { cache: traffic.routeCache });
      if (best) {
        route = best.route;
      }
    }
    if (!route) {
      finishTrip(traffic, vehicle.trip, false, 'its road changed under it');
      continue;
    }
    vehicle.route = route;
    vehicle.index = 0;
    vehicle.s = Math.min(vehicle.s, lane.length);
    vehicle.grant = null;
    vehicle.stoppedAtLine = null;
    kept.push(vehicle);
  }
  traffic.vehicles = kept;
  replaceWalkGraph(traffic, oldNetwork);
}

/**
 * The lane of a new network nearest a vehicle on the old one, going its way (within a lane's width and a half), and
 * how far along it the vehicle is: for re-placing a vehicle whose lane was renamed by a road edit.
 *
 * @param {object} network - the new network
 * @param {object} oldNetwork - the network it was on
 * @param {object} vehicle - the vehicle
 * @returns {{lane: object, distance: number}|null} the lane and distance, or null if none is near enough
 */
function nearestLaneAt(network, oldNetwork, vehicle) {
  const oldLane = oldNetwork.lanes.get(vehicle.route[vehicle.index]);
  if (!oldLane) {
    return null;
  }
  const here = pointAlong(oldLane.points, oldLane.lengths, vehicle.s);
  let best = null;
  for (const lane of network.lanes.values()) {
    if (lane.kind !== 'link') continue;
    const found = nearestAlong(lane.points, lane.lengths, here);
    if (found.distance > network.config.laneWidth * 1.5) continue;
    const heading = pointAlong(lane.points, lane.lengths, found.along);
    if (heading.dx * here.dx + heading.dy * here.dy < 0.5) continue;
    if (!best || found.distance < best.away) {
      best = { lane, distance: found.along, away: found.distance };
    }
  }
  return best;
}

/**
 * The lanes a vehicle could go to next from where it is (for the view and tests).
 *
 * @param {object} traffic - the traffic
 * @param {object} vehicle - the vehicle
 * @returns {Array<string>} lane ids
 */
export function nextChoices(traffic, vehicle) {
  return nextLanes(traffic.network, traffic.network.lanes.get(vehicle.route[vehicle.index]));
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
