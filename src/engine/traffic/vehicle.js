// vehicle.js: One vehicle's decision each step (stage 4). Each cause of slowing gives a candidate acceleration: the
// vehicle ahead; the lane's speed limit (and a slower lane ahead, such as a turn); a junction ahead that hasn't let it
// in; the end of its trip. The vehicle takes the lowest, and keeps which one won as its reason, with what it needs for
// a sentence (view.js turns it into words). The decision is made from the positions at the start of the step
// (sim.js's snapshot), never from vehicles already moved this step.

import { followingAcceleration, freeAcceleration, slowingForAcceleration, stoppingDistance } from './carfollow.js';

/**
 * A vehicle, on the road at a place on its route.
 *
 * @param {object} fields - id, tripId, type, params (its type's settings), route (lane ids), s (metres along the first
 *   lane, to its front), speed, endDistance (where on the last lane it stops; null to leave by a terminal), departAt
 * @returns {object} the vehicle
 */
export function makeVehicle(fields) {
  return {
    id: fields.id,
    tripId: fields.tripId,
    type: fields.type,
    params: fields.params,
    length: fields.params.length,
    route: fields.route,
    index: 0,
    s: fields.s,
    speed: fields.speed,
    acceleration: 0,
    endDistance: fields.endDistance,
    departAt: fields.departAt,
    onRoadAt: fields.onRoadAt,
    // why it is going the speed it is: 'cruising', 'following', 'junction', 'turnAhead' or 'arriving'
    reason: 'cruising',
    // for 'junction': {code, sentence} from the gate that held it
    held: null,
    // for 'following': the vehicle ahead and the gap to it
    leaderId: null,
    gap: Infinity,
    // a junction's permission: {connectionId, committed}; committed once it can no longer stop comfortably before
    // the line, so a light turning amber doesn't strand it in the junction
    grant: null,
    // the junction whose stop line it has stopped at (an all-way stop's order), and when
    stoppedAtLine: null,
    stoppedAtLineTime: 0,
    // since when it has been standing still (null while moving)
    stoppedSince: null,
    // the most it may move this step (so it never runs into the back of the vehicle ahead or over a line it may not cross)
    maxTravel: Infinity,
  };
}

/**
 * How far ahead a vehicle looks for what may slow it: its stopping distance, a few seconds of travel, and a margin.
 *
 * @param {object} vehicle - the vehicle
 * @param {object} config - traffic.jsonc (driving)
 * @returns {number} metres
 */
export function lookahead(vehicle, config) {
  const driving = config.driving;
  return Math.max(driving.lookaheadLeastMetres, stoppingDistance(vehicle.params, vehicle.speed) + vehicle.speed * driving.lookaheadSeconds + driving.lookaheadMarginMetres);
}

/**
 * How near the stop line a vehicle must be before a junction decides whether to let it in: far enough out that it
 * can still stop comfortably if not.
 *
 * @param {object} vehicle - the vehicle
 * @param {object} config - traffic.jsonc
 * @returns {number} metres
 */
export function decisionDistance(vehicle, config) {
  const driving = config.driving;
  return Math.max(config.junctions.arrivedDistance + driving.decisionBeyondArrivedMetres,
    stoppingDistance(vehicle.params, vehicle.speed) + vehicle.speed * driving.decisionSeconds + driving.decisionMarginMetres);
}

/**
 * Decides a vehicle's acceleration for this step, from the snapshot: the lowest of its candidates, its reason, and
 * the most it may travel.
 *
 * @param {object} traffic - the traffic (network, config and the snapshot's lookups)
 * @param {object} vehicle - the vehicle
 * @param {function(object, number): (object|null)} findAhead - (vehicle, lookahead) → the nearest vehicle ahead along
 *   its route, {vehicle, gap}, or null
 * @returns {void}
 */
export function decide(traffic, vehicle, findAhead) {
  const network = traffic.network;
  const config = traffic.config;
  const params = vehicle.params;
  const lane = network.lanes.get(vehicle.route[vehicle.index]);
  const desired = lane.speedLimit * params.speedFactor;
  const speed = vehicle.speed;
  const reach = lookahead(vehicle, config);

  let best = freeAcceleration(params, speed, desired);
  let reason = 'cruising';
  let maxTravel = Infinity;
  vehicle.leaderId = null;
  vehicle.gap = Infinity;

  // the vehicle ahead
  const ahead = findAhead(vehicle, reach);
  if (ahead) {
    const candidate = followingAcceleration(params, speed, desired, ahead.gap, ahead.vehicle.speed);
    vehicle.leaderId = ahead.vehicle.id;
    vehicle.gap = ahead.gap;
    maxTravel = Math.max(0, ahead.gap - 0.05);
    if (candidate < best) {
      best = candidate;
      reason = 'following';
    }
  }

  // a slower lane ahead (a turn's limit)
  const toLaneEnd = lane.length - vehicle.s;
  const nextId = vehicle.route[vehicle.index + 1];
  if (nextId && toLaneEnd < reach) {
    const next = network.lanes.get(nextId);
    const nextDesired = next.speedLimit * params.speedFactor;
    if (nextDesired < speed) {
      const candidate = slowingForAcceleration(params, speed, desired, toLaneEnd, nextDesired);
      if (candidate < best) {
        best = candidate;
        reason = 'turnAhead';
      }
    }
  }

  // a junction ahead that hasn't let it in
  if (nextId && lane.kind === 'link' && !vehicle.grant) {
    if (toLaneEnd < reach) {
      const candidate = followingAcceleration(params, speed, desired, toLaneEnd, 0);
      maxTravel = Math.min(maxTravel, Math.max(0, toLaneEnd - 0.01));
      if (candidate < best || toLaneEnd < config.junctions.arrivedDistance) {
        best = Math.min(best, candidate);
        reason = 'junction';
      }
    }
  }

  // the end of its trip, at a kerb
  if (!nextId && vehicle.endDistance !== null) {
    const toEnd = vehicle.endDistance - vehicle.s;
    if (toEnd < reach) {
      const candidate = followingAcceleration(params, speed, desired, Math.max(0.02, toEnd + params.minimumGap), 0);
      maxTravel = Math.min(maxTravel, Math.max(0, toEnd + 0.5));
      if (candidate < best) {
        best = candidate;
        reason = 'arriving';
      }
    }
  }

  vehicle.acceleration = best;
  vehicle.reason = reason;
  vehicle.maxTravel = maxTravel;
}

/**
 * Moves a vehicle by its decided acceleration over one step: its new speed (never below 0) and the distance it
 * travels, no more than its maxTravel.
 *
 * @param {object} vehicle - the vehicle
 * @param {number} seconds - the step
 * @returns {number} metres travelled
 */
export function advance(vehicle, seconds) {
  const speed = vehicle.speed;
  let newSpeed = speed + vehicle.acceleration * seconds;
  let travel = 0;
  if (newSpeed < 0) {
    // it stops within the step
    travel = speed * speed / (2 * Math.max(0.01, -vehicle.acceleration));
    newSpeed = 0;
  } else {
    travel = (speed + newSpeed) / 2 * seconds;
  }
  if (travel > vehicle.maxTravel) {
    travel = vehicle.maxTravel;
    // it can't go further than that this step, so it can't be going faster than covering it would take
    newSpeed = Math.min(newSpeed, 2 * travel / seconds);
  }
  vehicle.speed = newSpeed;
  vehicle.s += travel;
  return travel;
}
