// walk.js: Walkers (stage 4). The walk graph's nodes are kerb points (one on each side of each road, at each end);
// its paths run along pavements, round corners and across crosswalks at junctions. A walker moves at a steady speed
// along the shortest path. At a crosswalk it waits:
// - at a signal, for the walk (and time to get across before the phase ends), and for no car on a movement crossing it;
// - at a marked crosswalk elsewhere (all-way stops; the yield-sign roads of a priority junction), for no car on, or let
//   into, a movement crossing it: cars give way to a walker already on a marked crosswalk (sim.js);
// - at an unmarked crossing (the main road of a priority junction), for a gap: no car will reach it while crossing.
// Walkers don't interact with each other. A walker's trip goes from one kerb point to another.

import { cumulativeLengths, nearestAlong, offsetLine, pointAlong } from './geometry.js';
import { pavementOffset } from './network.js';
import { makeHeap } from './routing.js';
import { walkerWhyNot } from './control.js';

/**
 * Builds the walk graph of a network: kerb nodes, and paths along pavements, round corners and across crosswalks.
 *
 * @param {object} network - the network
 * @returns {{nodes: Map<string, object>, edges: Map<string, object>}} the graph
 */
export function buildWalkGraph(network) {
  const nodes = new Map();
  const edges = new Map();

  /**
   * Adds a path between two kerb nodes.
   *
   * @param {string} id - its id
   * @param {string} kind - 'pavement', 'corner' or 'crossing'
   * @param {string} from - a kerb node
   * @param {string} to - another
   * @param {Array<object>} points - its line, from → to
   * @param {object} [extra] - junctionId and crosswalkId for a crossing
   * @returns {void}
   */
  function addEdge(id, kind, from, to, points, extra) {
    if (!nodes.has(from) || !nodes.has(to)) {
      return;
    }
    const lengths = cumulativeLengths(points);
    const edge = Object.assign({ id, kind, from, to, points, lengths, length: lengths[lengths.length - 1] }, extra || {});
    edges.set(id, edge);
    nodes.get(from).edges.push(id);
    nodes.get(to).edges.push(id);
  }

  for (const junction of network.junctions.values()) {
    for (const kerbs of junction.kerbs) {
      for (const kerb of [kerbs.right, kerbs.left]) {
        nodes.set(kerb.id, { id: kerb.id, x: kerb.x, y: kerb.y, junctionId: junction.id, edges: [] });
      }
    }
  }
  for (const junction of network.junctions.values()) {
    for (const corner of junction.corners) {
      addEdge(`${corner.from}~${corner.to}`, 'corner', corner.from, corner.to, corner.points);
    }
    for (const crosswalk of junction.crosswalks) {
      addEdge(crosswalk.id, 'crossing', crosswalk.from, crosswalk.to, crosswalk.points, { junctionId: junction.id, crosswalkId: crosswalk.id });
    }
  }
  for (const link of network.links.values()) {
    if (!link.pavements) {
      continue;
    }
    const offset = pavementOffset(network.config, link.type);
    for (const side of [{ letter: 'R', offset, toLetter: 'L' }, { letter: 'L', offset: -offset, toLetter: 'R' }]) {
      // looking along the link from its first node, its right-hand pavement is that arm's right side, and the left side
      // of the arm at its last node (which looks back)
      const from = `${link.from}/${link.id}<s/${side.letter}`;
      const to = `${link.to}/${link.id}<e/${side.toLetter}`;
      if (!nodes.has(from) || !nodes.has(to)) {
        continue;
      }
      const line = offsetLine(link.points, side.offset);
      const points = [nodes.get(from)].concat(line.slice(1, line.length - 1), [nodes.get(to)]).map(point => ({ x: point.x, y: point.y }));
      addEdge(`${link.id}/${side.letter}`, 'pavement', from, to, points);
    }
  }
  return { nodes, edges };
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
 * The ways a walk can leave or reach a place on the walk graph. A kerb is a node itself; a point part-way along a
 * pavement ({edge, distance}: a building's door, stage 5) is reached from either end of that pavement.
 *
 * @param {object} graph - the walk graph
 * @param {object} place - {kerb} or {edge, distance}
 * @param {boolean} leaving - true for where the walk starts
 * @returns {Array<{node: string, cost: number, step: object|null, along: number}>} each end: the node, the metres
 *   between it and the place, the part of the pavement walked (null at a kerb), and how far along that part the place
 *   is, in the way it is walked
 */
function placeEnds(graph, place, leaving) {
  if (place.kerb) {
    if (!graph.nodes.has(place.kerb)) {
      return [];
    }
    return [{ node: place.kerb, cost: 0, step: null, along: 0 }];
  }
  const edge = graph.edges.get(place.edge);
  if (!edge) {
    return [];
  }
  const at = Math.max(0, Math.min(edge.length, place.distance));
  if (leaving) {
    // walked backward to its first node, or forward to its last
    return [
      { node: edge.from, cost: at, step: { edgeId: edge.id, forward: false }, along: edge.length - at },
      { node: edge.to, cost: edge.length - at, step: { edgeId: edge.id, forward: true }, along: at },
    ];
  }
  // reached from its first node walking forward, or from its last walking backward
  return [
    { node: edge.from, cost: at, step: { edgeId: edge.id, forward: true }, along: at },
    { node: edge.to, cost: edge.length - at, step: { edgeId: edge.id, forward: false }, along: edge.length - at },
  ];
}

/**
 * The shortest walking path between two places on the walk graph (kerbs, or points along pavements).
 *
 * @param {object} graph - the walk graph
 * @param {object} from - {kerb} or {edge, distance}
 * @param {object} to - {kerb} or {edge, distance}
 * @returns {{path: Array<{edgeId: string, forward: boolean}>, startAlong: number, endAlong: number|null,
 *   metres: number}|null} the paths to take; how far along the first the walk starts and along the last it ends (null:
 *   at its end); and its length. Null if there is no way
 */
export function findWalkBetween(graph, from, to) {
  if (from.edge && to.edge && from.edge === to.edge && graph.edges.has(from.edge)) {
    const edge = graph.edges.get(from.edge);
    const start = Math.max(0, Math.min(edge.length, from.distance));
    const end = Math.max(0, Math.min(edge.length, to.distance));
    const forward = end >= start;
    if (forward) {
      return { path: [{ edgeId: edge.id, forward }], startAlong: start, endAlong: end, metres: end - start };
    }
    return { path: [{ edgeId: edge.id, forward }], startAlong: edge.length - start, endAlong: edge.length - end, metres: start - end };
  }
  const starts = placeEnds(graph, from, true);
  const ends = placeEnds(graph, to, false);
  if (!starts.length || !ends.length) {
    return null;
  }
  const endsByNode = new Map();
  for (const end of ends) {
    endsByNode.set(end.node, end);
  }
  const best = new Map();
  const previous = new Map();
  const heap = makeHeap();
  for (const start of starts) {
    if (!best.has(start.node) || start.cost < best.get(start.node)) {
      best.set(start.node, start.cost);
      previous.set(start.node, { start });
      heap.push(start.cost, start.node);
    }
  }
  let bestTotal = Infinity;
  let bestEnd = null;
  while (heap.size()) {
    const [cost, nodeId] = heap.pop();
    if (cost > best.get(nodeId)) {
      continue;
    }
    if (cost >= bestTotal) {
      break;
    }
    const end = endsByNode.get(nodeId);
    if (end && cost + end.cost < bestTotal) {
      bestTotal = cost + end.cost;
      bestEnd = end;
    }
    for (const edgeId of graph.nodes.get(nodeId).edges) {
      const edge = graph.edges.get(edgeId);
      const forward = edge.from === nodeId;
      const other = forward ? edge.to : edge.from;
      const nextCost = cost + edge.length;
      if (!best.has(other) || nextCost < best.get(other)) {
        best.set(other, nextCost);
        previous.set(other, { edgeId, forward, node: nodeId });
        heap.push(nextCost, other);
      }
    }
  }
  if (!bestEnd) {
    return null;
  }
  const path = [];
  let at = bestEnd.node;
  let start = null;
  for (;;) {
    const step = previous.get(at);
    if (step.start) {
      start = step.start;
      break;
    }
    path.push({ edgeId: step.edgeId, forward: step.forward });
    at = step.node;
  }
  path.reverse();
  let startAlong = 0;
  if (start.step) {
    path.unshift(start.step);
    startAlong = start.along;
  }
  let endAlong = null;
  if (bestEnd.step) {
    path.push(bestEnd.step);
    endAlong = bestEnd.along;
  }
  return { path, startAlong, endAlong, metres: bestTotal };
}

/**
 * A place's key in the walk cache.
 *
 * @param {object} place - {kerb} or {edge, distance}
 * @returns {string} the key
 */
function placeKey(place) {
  if (place.kerb) {
    return place.kerb;
  }
  return place.edge + '@' + place.distance;
}

/**
 * Starts a walk: finds its path (kept in the traffic's walk cache, which a new network empties) and puts the walker
 * at its start. A walk with no path is reported failed.
 *
 * @param {object} traffic - the traffic
 * @param {object} trip - {id, mode: 'walk', from, to, departAt}, from and to each {kerb} or {edge, distance}
 * @returns {boolean} true (a walk always starts or fails at once)
 */
export function startWalk(traffic, trip) {
  if (!traffic.walkCache) {
    traffic.walkCache = new Map();
  }
  const key = placeKey(trip.from) + '>' + placeKey(trip.to);
  let found = traffic.walkCache.get(key);
  if (found === undefined) {
    found = findWalkBetween(traffic.walkGraph, trip.from, trip.to);
    traffic.walkCache.set(key, found);
  }
  if (!found) {
    traffic.finished.push({ id: trip.id, mode: 'walk', seconds: 0, gotThrough: false, why: 'no way there on foot' });
    return true;
  }
  if (!found.path.length || (found.path.length === 1 && found.endAlong !== null && found.endAlong <= found.startAlong)) {
    traffic.finished.push({ id: trip.id, mode: 'walk', seconds: 0, gotThrough: true });
    return true;
  }
  const walker = {
    id: traffic.nextWalkerId++, trip, path: found.path, index: 0, s: found.startAlong, endAlong: found.endAlong,
    x: 0, y: 0, crossing: false, held: null, stoppedSince: null,
  };
  placeWalker(walker, traffic.walkGraph.edges.get(found.path[0].edgeId));
  traffic.walkers.push(walker);
  return true;
}

/**
 * How many walkers are on each crosswalk now.
 *
 * @param {object} traffic - the traffic
 * @returns {Map<string, number>} crosswalk id → walkers on it
 */
export function crosswalkUse(traffic) {
  const use = new Map();
  for (const walker of traffic.walkers) {
    if (!walker.crossing) {
      continue;
    }
    const edge = traffic.walkGraph.edges.get(walker.path[walker.index].edgeId);
    use.set(edge.crosswalkId, (use.get(edge.crosswalkId) || 0) + 1);
  }
  return use;
}

/**
 * Why a walker may not start across a crosswalk now, or null if it may (the rules at the top of this file).
 *
 * @param {object} traffic - the traffic
 * @param {object} edge - the crossing path
 * @returns {object|null} {code, sentence}, or null
 */
function crossingWhyNot(traffic, edge) {
  const junction = traffic.network.junctions.get(edge.junctionId);
  const crosswalk = junction.crosswalks.find(each => each.id === edge.crosswalkId);
  const walking = traffic.config.walking;
  const crossingSeconds = crosswalk.length / walking.speed;
  const control = traffic.controls.get(junction.id);
  const signalSays = walkerWhyNot(control, crosswalk, traffic.time, crossingSeconds);
  if (signalSays) {
    return signalSays;
  }
  for (const connectionId of crosswalk.conflicts) {
    const inUse = (traffic.occupancy.get(connectionId) || []).length > 0;
    const promised = traffic.reserved.get(connectionId);
    if (inUse || (promised && promised.grant && promised.grant.committed)) {
      return { code: 'car', sentence: 'Waiting for a car to clear the crosswalk.' };
    }
  }
  if (!crosswalk.marked) {
    const seconds = crossingSeconds + walking.gapMarginSeconds;
    for (const connectionId of crosswalk.conflicts) {
      if (arrivingFor(traffic, connectionId, seconds)) {
        return { code: 'gap', sentence: 'Waiting for a gap in the traffic to cross (no marked crosswalk here).' };
      }
    }
  }
  return null;
}

/**
 * Whether a car will reach a movement within some seconds (on its lane in, by its speed, at least 1 m/s).
 *
 * @param {object} traffic - the traffic
 * @param {string} connectionId - the movement
 * @param {number} seconds - how far ahead to look
 * @returns {boolean} true if one will
 */
function arrivingFor(traffic, connectionId, seconds) {
  const connection = traffic.network.lanes.get(connectionId);
  const laneIn = traffic.network.lanes.get(connection.fromLane);
  for (const entry of traffic.occupancy.get(connection.fromLane) || []) {
    const vehicle = entry.vehicle;
    if (vehicle.route[vehicle.index + 1] !== connectionId) {
      continue;
    }
    if ((laneIn.length - entry.front) / Math.max(1, vehicle.speed) <= seconds) {
      return true;
    }
  }
  return false;
}

/**
 * Moves every walker on by a step: along its path at its steady speed, stopping at the start of each crosswalk until
 * it may cross; one that reaches its last kerb has finished.
 *
 * @param {object} traffic - the traffic
 * @param {number} seconds - the step
 * @returns {void}
 */
export function stepWalkers(traffic, seconds) {
  const graph = traffic.walkGraph;
  const speed = traffic.config.walking.speed;
  const giveUp = giveUpSeconds(traffic);
  const kept = [];
  for (const walker of traffic.walkers) {
    let edge = graph.edges.get(walker.path[walker.index].edgeId);
    let finished = false;
    if (edge.kind === 'crossing' && !walker.crossing && walker.s === 0) {
      walker.held = crossingWhyNot(traffic, edge);
      if (!walker.held) {
        walker.crossing = true;
      }
    }
    if (!walker.held) {
      walker.s += speed * seconds;
      while (walker.s >= stepLength(walker, edge)) {
        if (walker.index === walker.path.length - 1) {
          finished = true;
          break;
        }
        walker.s -= edge.length;
        walker.index++;
        walker.crossing = false;
        edge = graph.edges.get(walker.path[walker.index].edgeId);
        if (edge.kind === 'crossing') {
          // stop at the kerb; whether it may cross is decided next step
          walker.s = 0;
          break;
        }
      }
    }
    if (finished) {
      traffic.finished.push({ id: walker.trip.id, mode: 'walk', seconds: traffic.time + seconds - walker.trip.departAt, gotThrough: true });
      continue;
    }
    if (traffic.time + seconds - walker.trip.departAt > giveUp) {
      traffic.finished.push({ id: walker.trip.id, mode: 'walk', seconds: traffic.time + seconds - walker.trip.departAt, gotThrough: false, why: `still walking after ${Math.round(giveUp / 60)} minutes` });
      continue;
    }
    placeWalker(walker, edge);
    if (walker.held) {
      if (walker.stoppedSince === null) {
        walker.stoppedSince = traffic.time;
      }
    } else {
      walker.stoppedSince = null;
    }
    kept.push(walker);
  }
  traffic.walkers = kept;
}

/**
 * How long a walker's current part of its path is: the whole path, or on its last part, up to where the walk ends.
 *
 * @param {object} walker - the walker
 * @param {object} edge - the part it is on
 * @returns {number} metres
 */
function stepLength(walker, edge) {
  if (walker.index === walker.path.length - 1 && walker.endAlong !== null && walker.endAlong !== undefined) {
    return walker.endAlong;
  }
  return edge.length;
}

/**
 * How long a trip may last before it is given up as failed: the traffic's own giveUpSeconds if set (the town sets
 * none: a trip there fails only when there is no way), otherwise traffic.jsonc lab.giveUpSeconds.
 *
 * @param {object} traffic - the traffic
 * @returns {number} seconds
 */
export function giveUpSeconds(traffic) {
  if (traffic.giveUpSeconds !== undefined) {
    return traffic.giveUpSeconds;
  }
  return traffic.config.lab.giveUpSeconds;
}

/**
 * Sets a walker's x and y from its place on its path.
 *
 * @param {object} walker - the walker
 * @param {object} edge - the path it is on
 * @returns {void}
 */
function placeWalker(walker, edge) {
  let along = walker.s;
  if (!walker.path[walker.index].forward) {
    along = edge.length - walker.s;
  }
  const point = pointAlong(edge.points, edge.lengths, along);
  walker.x = point.x;
  walker.y = point.y;
}

/**
 * After a new network: walkers whose remaining path still exists carry on; others are routed again from the kerb at
 * the start of the path they are on, or, with no way, reported failed.
 *
 * @param {object} traffic - the traffic (its walk graph already rebuilt)
 * @param {object} oldNetwork - the network before
 * @returns {void}
 */
export function replaceWalkGraph(traffic, oldNetwork) {
  const graph = traffic.walkGraph;
  const kept = [];
  for (const walker of traffic.walkers) {
    const remaining = walker.path.slice(walker.index);
    if (remaining.every(step => graph.edges.has(step.edgeId))) {
      kept.push(walker);
      continue;
    }
    const step = walker.path[walker.index];
    const oldEdge = buildWalkGraphCache(traffic, oldNetwork).edges.get(step.edgeId);
    let start = null;
    if (oldEdge) {
      start = step.forward ? oldEdge.from : oldEdge.to;
    }
    let found = start && graph.nodes.has(start) ? findWalkBetween(graph, { kerb: start }, walker.trip.to) : null;
    if (!found) {
      // its pavement was renamed or reshaped (a road it was on was split): from the nearest pavement, where it is
      const near = nearestPathAt(graph, walker);
      if (near) {
        found = findWalkBetween(graph, near, walker.trip.to);
      }
    }
    const path = found ? found.path : null;
    if (!path || !path.length) {
      traffic.finished.push({ id: walker.trip.id, mode: 'walk', seconds: traffic.time - walker.trip.departAt, gotThrough: false, why: 'its pavement changed under it' });
      continue;
    }
    walker.path = path;
    walker.index = 0;
    walker.s = found.startAlong;
    walker.endAlong = found.endAlong;
    walker.crossing = false;
    kept.push(walker);
  }
  traffic.walkers = kept;
}

/**
 * The path of a walk graph nearest a walker (within a few metres), as a place part-way along it.
 *
 * @param {object} graph - the walk graph
 * @param {object} walker - the walker (its x and y)
 * @returns {{edge: string, distance: number}|null} the place, or null if no path is near
 */
function nearestPathAt(graph, walker) {
  let best = null;
  for (const edge of graph.edges.values()) {
    if (edge.kind !== 'pavement') continue;
    const found = nearestAlong(edge.points, edge.lengths, walker);
    if (found.distance > 5) continue;
    if (!best || found.distance < best.away) {
      best = { edge: edge.id, distance: found.along, away: found.distance };
    }
  }
  if (!best) {
    return null;
  }
  return { edge: best.edge, distance: best.distance };
}

/**
 * The walk graph of an old network (built once per replacement).
 *
 * @param {object} traffic - the traffic
 * @param {object} network - the old network
 * @returns {object} its walk graph
 */
function buildWalkGraphCache(traffic, network) {
  if (!traffic.oldWalkGraph || traffic.oldWalkGraph.version !== network.version) {
    traffic.oldWalkGraph = buildWalkGraph(network);
    traffic.oldWalkGraph.version = network.version;
  }
  return traffic.oldWalkGraph;
}
