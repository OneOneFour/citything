// network.js: The traffic network (stage 4): lanes, links, junctions, the movements through them and which movements
// conflict. All distances are metres.
//
// - A LANE has an id, a centre line (points), a length and a speed limit. A vehicle's whole position is "on lane L at
//   distance s".
// - A LINK is a stretch of road between two nodes: one or more lanes each way (a one-way street: one way only), and a
//   pavement on each side if its road type has them.
// - A CONNECTION is one permitted movement through a junction (this lane in → that lane out). It is a short curved
//   lane of its own, so crossing a junction is ordinary driving.
// - A JUNCTION owns its connections, its conflicts, its crosswalks and one control. A node with one road is a dead end
//   (a turnaround) or, where a road leaves the town's land, a TERMINAL, where vehicles appear and disappear.
// - CONFLICTS are worked out once, when the network is built, for each pair of connections in a junction: from the
//   same lane, no conflict (car-following orders them); into the same lane, a conflict (a merge); otherwise a conflict
//   if their centre lines come closer than junctions.conflictClearance. A crosswalk conflicts with every connection
//   whose line crosses it.
//
// The network is never changed while running. A road edit builds a new network (buildNetwork with the previous one and
// the parts that changed, which keeps every other part as it was), and sim.js re-places vehicles by lane id.
//
// A network is built from a SPEC: {nodes: [{id, x, y, terminal?, control?, turnsAcross?}], links: [{id, from, to,
// type, points}]}, where a link's points run from its first node's centre to its last's. builder-tiles.js makes one
// from the town's road graph and builder-test.js from hand-made layouts.

import { cumulativeLengths, direction, distance, junctionCurve, lineDistance, offsetLine, rightOf, slice } from './geometry.js';
import { planControl } from './control.js';

let nextVersion = 1;

/**
 * A km/h speed in metres per second.
 *
 * @param {number} kmPerHour - the speed
 * @returns {number} m/s
 */
export function metresPerSecond(kmPerHour) {
  return kmPerHour / 3.6;
}

/**
 * +1 when vehicles drive on the right, −1 on the left: lanes sit on that side of a road's centre line.
 *
 * @param {object} config - traffic.jsonc
 * @returns {number} +1 or −1
 */
export function sideSign(config) {
  if (config.drivingSide === 'left') {
    return -1;
  }
  if (config.drivingSide !== 'right') {
    throw new Error(`traffic.jsonc drivingSide must be "right" or "left", not "${config.drivingSide}"`);
  }
  return 1;
}

/**
 * The angle within which a movement counts as going straight on (traffic.jsonc junctions.straightWithinDegrees).
 *
 * @param {object} config - traffic.jsonc
 * @returns {number} radians
 */
export function straightAngle(config) {
  return config.junctions.straightWithinDegrees * Math.PI / 180;
}

/**
 * The angle beyond which two arms of a junction are opposite each other, and a movement is a U-turn: as far from a
 * straight line back as straightAngle is from straight on.
 *
 * @param {object} config - traffic.jsonc
 * @returns {number} radians
 */
export function oppositeAngle(config) {
  return Math.PI - straightAngle(config);
}

/**
 * A road type's settings.
 *
 * @param {object} config - traffic.jsonc
 * @param {string} type - 'street', 'oneWay', 'avenue' or 'highway'
 * @returns {object} its entry in roadTypes
 */
export function roadTypeOf(config, type) {
  const roadType = config.roadTypes[type];
  if (!roadType) {
    throw new Error(`traffic.jsonc has no road type "${type}"`);
  }
  return roadType;
}

/**
 * Half the width of a road's carriageway (its lanes, without pavements).
 *
 * @param {object} config - traffic.jsonc
 * @param {string} type - the road type
 * @returns {number} metres
 */
function halfCarriageway(config, type) {
  const roadType = roadTypeOf(config, type);
  if (roadType.oneWay) {
    return roadType.lanesEachWay * config.laneWidth / 2;
  }
  return roadType.lanesEachWay * config.laneWidth;
}

/**
 * How far from a road's centre line its pavements' centre lines are.
 *
 * @param {object} config - traffic.jsonc
 * @param {string} type - the road type
 * @returns {number} metres
 */
export function pavementOffset(config, type) {
  return halfCarriageway(config, type) + config.pavementWidth / 2;
}

/**
 * The key of an arm: which link, and which of its ends is at the node.
 *
 * @param {string} linkId - the link
 * @param {boolean} atStart - true if the link's first point is at the node
 * @returns {string} e.g. "a-b<s" (the start) or "a-b<e" (the end)
 */
function armKey(linkId, atStart) {
  if (atStart) {
    return linkId + '<s';
  }
  return linkId + '<e';
}

/**
 * The roads meeting at each node of a spec, each as an arm: the link, which end, the road type and the unit direction
 * pointing out of the node along the road. Arms are sorted by angle (clockwise on the map, from east), then by key.
 *
 * @param {object} spec - the network's spec
 * @returns {Map<string, Array<object>>} each node's arms, by node id
 */
function armsOfSpec(spec) {
  const arms = new Map();
  for (const node of spec.nodes.values()) {
    arms.set(node.id, []);
  }
  for (const link of spec.links.values()) {
    const points = link.points;
    const last = points.length - 1;
    arms.get(link.from).push({
      key: armKey(link.id, true), linkId: link.id, atStart: true, type: link.type,
      out: direction(points[0], points[1]),
    });
    arms.get(link.to).push({
      key: armKey(link.id, false), linkId: link.id, atStart: false, type: link.type,
      out: direction(points[last], points[last - 1]),
    });
  }
  for (const list of arms.values()) {
    for (const arm of list) {
      arm.angle = Math.atan2(arm.out.y, arm.out.x);
    }
    list.sort(function (a, b) {
      if (a.angle !== b.angle) {
        return a.angle - b.angle;
      }
      return a.key < b.key ? -1 : 1;
    });
  }
  return arms;
}

/**
 * What kind of node a spec node is, from its arms: a terminal (marked so, one road), a dead end (one road), a junction
 * (two or more), or nothing (no road at all).
 *
 * @param {object} node - the spec node
 * @param {Array<object>} arms - its arms
 * @returns {string} 'terminal', 'deadEnd', 'junction' or 'none'
 */
function nodeKind(node, arms) {
  if (arms.length === 0) {
    return 'none';
  }
  if (arms.length === 1) {
    if (node.terminal) {
      return 'terminal';
    }
    return 'deadEnd';
  }
  return 'junction';
}

/**
 * The angle between two arms' directions, 0 to π.
 *
 * @param {object} a - an arm
 * @param {object} b - another
 * @returns {number} radians
 */
function angleBetween(a, b) {
  const dot = a.out.x * b.out.x + a.out.y * b.out.y;
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/**
 * How far from a node's centre the lanes of one arm stop: the stop line. At a junction it is just past the
 * carriageway of the widest road crossing this one (not the one straight opposite), plus a crosswalk if any road there
 * has pavements; at a terminal, 0; at a dead end, 2 m, to leave room for the turnaround.
 *
 * @param {object} config - traffic.jsonc
 * @param {string} kind - the node's kind
 * @param {Array<object>} arms - its arms
 * @param {object} arm - the arm
 * @returns {number} metres
 */
function trimOf(config, kind, arms, arm) {
  if (kind === 'terminal') {
    return 0;
  }
  if (kind === 'deadEnd') {
    return config.junctions.deadEndTurnaroundMetres;
  }
  let widest = 0;
  let anyPavement = false;
  for (const other of arms) {
    if (roadTypeOf(config, other.type).pavements) {
      anyPavement = true;
    }
    if (other === arm || angleBetween(arm, other) > oppositeAngle(config)) {
      continue;
    }
    widest = Math.max(widest, halfCarriageway(config, other.type));
  }
  if (widest === 0) {
    return config.junctions.leastStopLineMetres;
  }
  if (anyPavement) {
    return widest + config.pavementWidth;
  }
  return widest;
}

/**
 * A lane, with its line, lengths and limit.
 *
 * @param {object} fields - id, kind and anything else to keep
 * @param {Array<object>} points - its centre line
 * @param {number} speedLimit - m/s
 * @returns {object} the lane
 */
function makeLane(fields, points, speedLimit) {
  const lengths = cumulativeLengths(points);
  const lane = Object.assign({}, fields);
  lane.points = points;
  lane.lengths = lengths;
  lane.length = lengths[lengths.length - 1];
  lane.speedLimit = speedLimit;
  return lane;
}

/**
 * Builds a link's lanes (and the link) from its spec, cutting each lane back from the nodes at its ends to their stop
 * lines.
 *
 * @param {object} network - the network being built
 * @param {object} linkSpec - the link's spec
 * @param {Map<string, Array<object>>} armsByNode - every node's arms
 * @returns {void}
 */
function buildLink(network, linkSpec, armsByNode) {
  const config = network.config;
  const roadType = roadTypeOf(config, linkSpec.type);
  const speedLimit = metresPerSecond(roadType.speedKmh);
  const fromArms = armsByNode.get(linkSpec.from);
  const toArms = armsByNode.get(linkSpec.to);
  const fromKind = nodeKind(network.spec.nodes.get(linkSpec.from), fromArms);
  const toKind = nodeKind(network.spec.nodes.get(linkSpec.to), toArms);
  const fromArm = fromArms.find(arm => arm.key === armKey(linkSpec.id, true));
  const toArm = toArms.find(arm => arm.key === armKey(linkSpec.id, false));
  const trimAtFrom = trimOf(config, fromKind, fromArms, fromArm);
  const trimAtTo = trimOf(config, toKind, toArms, toArm);
  const link = {
    id: linkSpec.id, type: linkSpec.type, from: linkSpec.from, to: linkSpec.to, points: linkSpec.points,
    forward: [], backward: [], pavements: roadType.pavements, trimAtFrom, trimAtTo,
  };
  const count = roadType.lanesEachWay;
  const reversed = linkSpec.points.slice().reverse();
  const directions = [{ name: 'forward', letter: 'f', points: linkSpec.points, from: link.from, to: link.to, trimStart: trimAtFrom, trimEnd: trimAtTo }];
  if (!roadType.oneWay) {
    directions.push({ name: 'backward', letter: 'b', points: reversed, from: link.to, to: link.from, trimStart: trimAtTo, trimEnd: trimAtFrom });
  }
  for (const way of directions) {
    for (let index = 0; index < count; index++) {
      let lateral = config.laneWidth * (index + 0.5);
      if (roadType.oneWay) {
        lateral = config.laneWidth * (index - (count - 1) / 2);
      }
      const line = offsetLine(way.points, network.side * lateral);
      const lineLength = cumulativeLengths(line)[line.length - 1];
      let trimStart = way.trimStart;
      let trimEnd = way.trimEnd;
      const shortest = config.junctions.shortestLaneMetres;
      if (lineLength - trimStart - trimEnd < shortest) {
        const room = Math.max(0, lineLength - shortest);
        const scale = room / Math.max(1e-9, trimStart + trimEnd);
        trimStart *= scale;
        trimEnd *= scale;
      }
      const points = slice(line, trimStart, lineLength - trimEnd);
      const lane = makeLane({
        id: `${link.id}:${way.letter}${index}`, kind: 'link', linkId: link.id, way: way.name, index, laneCount: count,
        fromNode: way.from, toNode: way.to,
      }, points, speedLimit);
      link[way.name].push(lane.id);
      network.lanes.set(lane.id, lane);
    }
  }
  network.links.set(link.id, link);
}

/**
 * The lanes of an arm that come into the node, and those that leave it, inner lane (nearest the centre line) first.
 *
 * @param {object} network - the network
 * @param {object} arm - the arm
 * @returns {{inLanes: Array<string>, outLanes: Array<string>}} lane ids
 */
function armLanes(network, arm) {
  const link = network.links.get(arm.linkId);
  if (arm.atStart) {
    return { inLanes: link.backward.slice(), outLanes: link.forward.slice() };
  }
  return { inLanes: link.forward.slice(), outLanes: link.backward.slice() };
}

/**
 * What kind of turn a movement is, from the direction it comes in and the direction it leaves in: straight, a near
 * turn (the side vehicles drive on: right when driving on the right), a turn across oncoming traffic, or a U-turn.
 *
 * @param {object} inArm - the arm it comes from (its out direction points away from the node)
 * @param {object} outArm - the arm it leaves by
 * @param {number} side - +1 driving on the right, −1 on the left
 * @param {object} config - traffic.jsonc (junctions.straightWithinDegrees)
 * @returns {string} 'straight', 'near', 'across' or 'uTurn'
 */
export function turnKind(inArm, outArm, side, config) {
  const inX = -inArm.out.x;
  const inY = -inArm.out.y;
  const cross = inX * outArm.out.y - inY * outArm.out.x;
  const dot = inX * outArm.out.x + inY * outArm.out.y;
  const angle = Math.atan2(cross, dot);
  if (Math.abs(angle) < straightAngle(config)) {
    return 'straight';
  }
  if (Math.abs(angle) > oppositeAngle(config)) {
    return 'uTurn';
  }
  // on the map y points down, so a positive cross product is a turn to the right
  if (cross * side > 0) {
    return 'near';
  }
  return 'across';
}

/**
 * Which lanes in may make a turn, and which lanes out it may land in. With one lane in, every turn uses it. With more,
 * the inner lane turns across traffic and the outer lane makes the near turn. Straight on keeps to the lane of the same
 * place (or the outermost there is); a turn may land in any lane of the road it turns into, so a vehicle can take the
 * lane its route needs from the start of each link (there is no lane changing).
 *
 * @param {string} turn - the kind of turn
 * @param {number} inCount - lanes in
 * @param {number} outCount - lanes out
 * @returns {Array<{from: number, to: number}>} pairs of lane indexes
 */
function lanePairs(turn, inCount, outCount) {
  const pairs = [];
  if (turn === 'straight' || turn === 'uTurn') {
    for (let index = 0; index < inCount; index++) {
      pairs.push({ from: index, to: Math.min(index, outCount - 1) });
    }
    return pairs;
  }
  let fromIndex = inCount - 1;
  if (turn === 'across') {
    fromIndex = 0;
  }
  for (let toIndex = 0; toIndex < outCount; toIndex++) {
    pairs.push({ from: fromIndex, to: toIndex });
  }
  return pairs;
}

/**
 * The point and unit direction at the end (or start) of a lane.
 *
 * @param {object} lane - the lane
 * @param {boolean} atEnd - true for its end, false for its start
 * @returns {{point: object, heading: object}} where it is and which way it points
 */
function laneEnd(lane, atEnd) {
  const points = lane.points;
  const last = points.length - 1;
  if (atEnd) {
    return { point: points[last], heading: direction(points[last - 1], points[last]) };
  }
  return { point: points[0], heading: direction(points[0], points[1]) };
}

/**
 * Adds a connection (a movement through a junction) as a lane of its own, from the end of one lane to the start of
 * another.
 *
 * @param {object} network - the network being built
 * @param {object} junction - its junction
 * @param {string} fromLaneId - the lane in
 * @param {string} toLaneId - the lane out
 * @param {string} turn - its kind of turn
 * @param {object} fromArm - the arm it comes from
 * @param {object} toArm - the arm it leaves by
 * @returns {void}
 */
function addConnection(network, junction, fromLaneId, toLaneId, turn, fromArm, toArm) {
  const fromLane = network.lanes.get(fromLaneId);
  const toLane = network.lanes.get(toLaneId);
  const start = laneEnd(fromLane, true);
  const end = laneEnd(toLane, false);
  const points = junctionCurve(start.point, start.heading, end.point, end.heading, turn === 'uTurn', network.config.junctions);
  let speedLimit = Math.min(fromLane.speedLimit, toLane.speedLimit);
  if (turn !== 'straight') {
    speedLimit = Math.min(speedLimit, metresPerSecond(network.config.junctions.turnSpeedKmh));
  }
  const connection = makeLane({
    id: `${fromLaneId}>${toLaneId}`, kind: 'connection', junctionId: junction.id, fromLane: fromLaneId,
    toLane: toLaneId, turn, fromArm: fromArm.key, toArm: toArm.key, fromNode: junction.id, toNode: junction.id,
  }, points, speedLimit);
  network.lanes.set(connection.id, connection);
  junction.connections.push(connection.id);
  if (!junction.outgoing.has(fromLaneId)) {
    junction.outgoing.set(fromLaneId, []);
  }
  junction.outgoing.get(fromLaneId).push(connection.id);
}

/**
 * A pavement corner between two neighbouring arms: on the bisector of the gap between them, where their pavements'
 * centre lines meet.
 *
 * @param {object} config - traffic.jsonc
 * @param {object} centre - the node's centre
 * @param {object} first - one arm
 * @param {object} second - the next arm clockwise
 * @returns {object} the corner point
 */
function cornerPoint(config, centre, first, second) {
  let gap = second.angle - first.angle;
  if (gap <= 0) {
    gap += Math.PI * 2;
  }
  const bisector = first.angle + gap / 2;
  const offset = (pavementOffset(config, first.type) + pavementOffset(config, second.type)) / 2;
  const reach = offset / Math.max(0.2, Math.sin(gap / 2));
  return { x: centre.x + Math.cos(bisector) * reach, y: centre.y + Math.sin(bisector) * reach };
}

/**
 * Where the walkers' kerb points of an arm are: on each side of the road, at the crosswalk (just inside the stop line;
 * at a terminal or dead end, at the node).
 *
 * @param {object} config - traffic.jsonc
 * @param {object} centre - the node's centre
 * @param {object} arm - the arm
 * @param {number} along - how far out along the arm the crosswalk is
 * @returns {{right: object, left: object}} the kerb points, to the right and left looking out along the arm
 */
function kerbPoints(config, centre, arm, along) {
  const offset = pavementOffset(config, arm.type);
  const right = rightOf(arm.out);
  const baseX = centre.x + arm.out.x * along;
  const baseY = centre.y + arm.out.y * along;
  return {
    right: { x: baseX + right.x * offset, y: baseY + right.y * offset },
    left: { x: baseX - right.x * offset, y: baseY - right.y * offset },
  };
}

/**
 * Builds a node's junction: its arms with their lanes, its connections and their conflicts, its kerbs, corners and
 * crosswalks for walkers, and its control's plan.
 *
 * @param {object} network - the network being built
 * @param {object} nodeSpec - the node's spec
 * @param {Array<object>} arms - its arms
 * @returns {void}
 */
function buildJunction(network, nodeSpec, arms) {
  const config = network.config;
  const kind = nodeKind(nodeSpec, arms);
  if (kind === 'none') {
    return;
  }
  const centre = { x: nodeSpec.x, y: nodeSpec.y };
  const junction = {
    id: nodeSpec.id, x: nodeSpec.x, y: nodeSpec.y, kind, arms: [], connections: [], outgoing: new Map(),
    conflicts: new Map(), crosswalks: [], crosswalkConflicts: new Map(), kerbs: [], corners: [], control: null,
  };
  for (const arm of arms) {
    const lanes = armLanes(network, arm);
    const link = network.links.get(arm.linkId);
    let trim = link.trimAtTo;
    if (arm.atStart) {
      trim = link.trimAtFrom;
    }
    junction.arms.push({
      key: arm.key, linkId: arm.linkId, atStart: arm.atStart, type: arm.type, out: arm.out, angle: arm.angle,
      inLanes: lanes.inLanes, outLanes: lanes.outLanes, trim, pavements: roadTypeOf(config, arm.type).pavements,
    });
  }
  addMovements(network, junction);
  addConflicts(network, junction);
  addWalkerPlaces(network, junction, centre);
  junction.control = planControl(junction, network, nodeSpec);
  network.junctions.set(junction.id, junction);
}

/**
 * Adds every permitted movement through a junction. At a dead end the only movement is the turnaround (a U-turn from
 * each lane in to the lane out of the same place); at a terminal there are none (vehicles appear and leave there). At
 * a junction every lane in gets the turns lanePairs gives it into every other arm (no U-turns), and a lane in that
 * would get none may make every turn.
 *
 * @param {object} network - the network being built
 * @param {object} junction - the junction
 * @returns {void}
 */
function addMovements(network, junction) {
  if (junction.kind === 'terminal') {
    return;
  }
  if (junction.kind === 'deadEnd') {
    const arm = junction.arms[0];
    for (let index = 0; index < arm.inLanes.length && arm.outLanes.length; index++) {
      const toIndex = Math.min(index, arm.outLanes.length - 1);
      addConnection(network, junction, arm.inLanes[index], arm.outLanes[toIndex], 'uTurn', arm, arm);
    }
    return;
  }
  for (const inArm of junction.arms) {
    if (!inArm.inLanes.length) {
      continue;
    }
    const served = new Set();
    const moves = [];
    for (const outArm of junction.arms) {
      if (outArm === inArm || !outArm.outLanes.length) {
        continue;
      }
      const turn = turnKind(inArm, outArm, network.side, network.config);
      for (const pair of lanePairs(turn, inArm.inLanes.length, outArm.outLanes.length)) {
        moves.push({ from: pair.from, to: pair.to, turn, outArm });
        served.add(pair.from);
      }
    }
    for (let index = 0; index < inArm.inLanes.length; index++) {
      if (served.has(index)) {
        continue;
      }
      for (const outArm of junction.arms) {
        if (outArm === inArm || !outArm.outLanes.length) {
          continue;
        }
        const turn = turnKind(inArm, outArm, network.side, network.config);
        moves.push({ from: index, to: Math.min(index, outArm.outLanes.length - 1), turn, outArm });
      }
    }
    for (const move of moves) {
      addConnection(network, junction, inArm.inLanes[move.from], move.outArm.outLanes[move.to], move.turn, inArm, move.outArm);
    }
  }
}

/**
 * Works out which connections of a junction conflict, once: from the same lane, never (car-following orders them);
 * into the same lane, always (a merge); otherwise when their lines come closer than conflictClearance.
 *
 * @param {object} network - the network being built
 * @param {object} junction - the junction
 * @returns {void}
 */
function addConflicts(network, junction) {
  const clearance = network.config.junctions.conflictClearance;
  for (const id of junction.connections) {
    junction.conflicts.set(id, []);
  }
  for (let i = 0; i < junction.connections.length; i++) {
    const first = network.lanes.get(junction.connections[i]);
    for (let j = i + 1; j < junction.connections.length; j++) {
      const second = network.lanes.get(junction.connections[j]);
      if (connectionsConflict(first, second, clearance)) {
        junction.conflicts.get(first.id).push(second.id);
        junction.conflicts.get(second.id).push(first.id);
      }
    }
  }
}

/**
 * Whether two connections of a junction conflict (the rule in addConflicts).
 *
 * @param {object} first - a connection
 * @param {object} second - another
 * @param {number} clearance - metres
 * @returns {boolean} true if only one of them may be in use at a time
 */
export function connectionsConflict(first, second, clearance) {
  if (first.fromLane === second.fromLane) {
    return false;
  }
  if (first.toLane === second.toLane) {
    return true;
  }
  return lineDistance(first.points, second.points) < clearance;
}

/**
 * Adds the walkers' places at a node: a kerb on each side of each arm with pavements; a corner path between
 * neighbouring arms' kerbs; and, at a junction, a crosswalk across each arm with pavements, with the connections it
 * conflicts with. A crosswalk is MARKED (cars give way to a walker on it) at a signal or an all-way stop, and at a
 * priority junction across the roads that give way (owner, 20 Dec 2026: walkers stop cars only at crosswalks at
 * junctions with signals, all-way stops or yield signs).
 *
 * @param {object} network - the network being built
 * @param {object} junction - the junction
 * @param {object} centre - its centre
 * @returns {void}
 */
function addWalkerPlaces(network, junction, centre) {
  const config = network.config;
  const clearance = config.junctions.conflictClearance;
  const kerbsByArm = new Map();
  for (const arm of junction.arms) {
    if (!arm.pavements) {
      continue;
    }
    let along = arm.trim - config.pavementWidth / 2;
    if (junction.kind !== 'junction') {
      along = 0;
    }
    const points = kerbPoints(config, centre, arm, Math.max(0, along));
    const kerbs = {
      arm: arm.key,
      right: { id: `${junction.id}/${arm.key}/R`, x: points.right.x, y: points.right.y },
      left: { id: `${junction.id}/${arm.key}/L`, x: points.left.x, y: points.left.y },
    };
    kerbsByArm.set(arm.key, kerbs);
    junction.kerbs.push(kerbs);
    if (junction.kind === 'junction') {
      const crosswalk = {
        id: `${junction.id}/${arm.key}/X`, arm: arm.key, from: kerbs.left.id, to: kerbs.right.id,
        points: [points.left, points.right], marked: false, conflicts: [],
      };
      crosswalk.length = distance(points.left, points.right);
      for (const id of junction.connections) {
        const connection = network.lanes.get(id);
        if (lineDistance(connection.points, crosswalk.points) < clearance) {
          crosswalk.conflicts.push(id);
          if (!junction.crosswalkConflicts.has(id)) {
            junction.crosswalkConflicts.set(id, []);
          }
          junction.crosswalkConflicts.get(id).push(crosswalk.id);
        }
      }
      junction.crosswalks.push(crosswalk);
    }
  }
  if (junction.kind === 'deadEnd' && junction.kerbs.length) {
    // walking round the turning head, from one side of the road to the other
    const kerbs = junction.kerbs[0];
    junction.corners.push({ from: kerbs.right.id, to: kerbs.left.id, points: [kerbs.right, centre, kerbs.left] });
  }
  if (junction.kind === 'junction') {
    for (let i = 0; i < junction.arms.length; i++) {
      const first = junction.arms[i];
      const second = junction.arms[(i + 1) % junction.arms.length];
      const firstKerbs = kerbsByArm.get(first.key);
      const secondKerbs = kerbsByArm.get(second.key);
      if (!firstKerbs || !secondKerbs) {
        continue;
      }
      // looking out along an arm, its right-hand pavement meets the next arm clockwise
      const corner = cornerPoint(config, centre, first, second);
      junction.corners.push({ from: firstKerbs.right.id, to: secondKerbs.left.id, points: [firstKerbs.right, corner, secondKerbs.left] });
    }
  }
}

/**
 * A spec's nodes and links as maps by id, checked: every link names two nodes that exist and has at least two points.
 *
 * @param {object} spec - {nodes: Array, links: Array}
 * @returns {{nodes: Map<string, object>, links: Map<string, object>}} the spec, indexed
 */
function indexSpec(spec) {
  const nodes = new Map();
  const links = new Map();
  for (const node of spec.nodes) {
    nodes.set(node.id, node);
  }
  for (const link of spec.links) {
    if (!nodes.has(link.from) || !nodes.has(link.to)) {
      throw new Error(`traffic network: link ${link.id} joins a node that isn't in the network`);
    }
    if (!link.points || link.points.length < 2) {
      throw new Error(`traffic network: link ${link.id} needs at least two points`);
    }
    links.set(link.id, link);
  }
  return { nodes, links };
}

/**
 * Builds a traffic network from a spec. Given the previous network and the ids of the links and nodes that changed,
 * only those are built again; every other link, lane and junction is the previous network's own object, untouched.
 * A changed link's nodes count as changed too (their movements use its lanes).
 *
 * @param {object} spec - {nodes: [{id, x, y, terminal?, control?, turnsAcross?}], links: [{id, from, to, type, points}]}
 * @param {object} config - traffic.jsonc
 * @param {object} [previous] - the network this one replaces
 * @param {{links: Set<string>, nodes: Set<string>}} [changed] - what changed since it (needed with previous)
 * @returns {object} the network
 */
export function buildNetwork(spec, config, previous, changed) {
  const network = {
    version: nextVersion++, config, side: sideSign(config), spec: indexSpec(spec),
    lanes: new Map(), links: new Map(), junctions: new Map(), terminals: [],
  };
  const armsByNode = armsOfSpec(network.spec);
  let linksToBuild = network.spec.links;
  let nodesToBuild = network.spec.nodes;
  if (previous) {
    const changedLinks = new Set(changed.links);
    const changedNodes = new Set(changed.nodes);
    for (const id of changedLinks) {
      for (const source of [previous.spec.links.get(id), network.spec.links.get(id)]) {
        if (source) {
          changedNodes.add(source.from);
          changedNodes.add(source.to);
        }
      }
    }
    // keep everything that didn't change, as it was
    for (const [id, link] of previous.links) {
      if (changedLinks.has(id) || !network.spec.links.has(id)) {
        continue;
      }
      network.links.set(id, link);
      for (const laneId of link.forward.concat(link.backward)) {
        network.lanes.set(laneId, previous.lanes.get(laneId));
      }
    }
    for (const [id, junction] of previous.junctions) {
      if (changedNodes.has(id) || !network.spec.nodes.has(id)) {
        continue;
      }
      network.junctions.set(id, junction);
      for (const connectionId of junction.connections) {
        network.lanes.set(connectionId, previous.lanes.get(connectionId));
      }
    }
    linksToBuild = new Map();
    for (const [id, link] of network.spec.links) {
      if (changedLinks.has(id) || !previous.links.has(id)) {
        linksToBuild.set(id, link);
      }
    }
    nodesToBuild = new Map();
    for (const [id, node] of network.spec.nodes) {
      if (changedNodes.has(id) || !previous.junctions.has(id)) {
        nodesToBuild.set(id, node);
      }
    }
  }
  for (const link of linksToBuild.values()) {
    buildLink(network, link, armsByNode);
  }
  for (const node of nodesToBuild.values()) {
    buildJunction(network, node, armsByNode.get(node.id));
  }
  for (const junction of network.junctions.values()) {
    if (junction.kind === 'terminal') {
      network.terminals.push(junction.id);
    }
  }
  network.terminals.sort();
  return network;
}

/**
 * The connections leaving the end of a lane (none at a terminal; a connection's only next lane is its lane out).
 *
 * @param {object} network - the network
 * @param {object} lane - a lane
 * @returns {Array<string>} connection ids (or, for a connection, its lane out)
 */
export function nextLanes(network, lane) {
  if (lane.kind === 'connection') {
    return [lane.toLane];
  }
  const junction = network.junctions.get(lane.toNode);
  if (!junction) {
    return [];
  }
  return junction.outgoing.get(lane.id) || [];
}

/**
 * The lanes a vehicle may enter town on at a terminal (the lanes leaving it), inner first.
 *
 * @param {object} network - the network
 * @param {string} terminalId - the terminal
 * @returns {Array<string>} lane ids (none if it isn't a terminal, or no lane leaves it)
 */
export function entryLanesOf(network, terminalId) {
  const junction = network.junctions.get(terminalId);
  if (!junction || junction.kind !== 'terminal') {
    return [];
  }
  return junction.arms[0].outLanes.slice();
}

/**
 * The lanes a vehicle may leave town by at a terminal (the lanes coming into it), inner first.
 *
 * @param {object} network - the network
 * @param {string} terminalId - the terminal
 * @returns {Array<string>} lane ids
 */
export function exitLanesOf(network, terminalId) {
  const junction = network.junctions.get(terminalId);
  if (!junction || junction.kind !== 'terminal') {
    return [];
  }
  return junction.arms[0].inLanes.slice();
}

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
