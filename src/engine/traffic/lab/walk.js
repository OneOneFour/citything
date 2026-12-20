// walk.js: Walkers (stage 4). The walk graph's nodes are kerb points (one on each side of each road, at each end);
// its paths run along pavements, round corners and across crosswalks at junctions. A walker moves at a steady speed
// along the shortest path. At a crosswalk it waits:
// - at a signal, for the walk (and time to get across before the phase ends), and for no car on a movement crossing it;
// - at a marked crosswalk elsewhere (all-way stops; the yield-sign roads of a priority junction), for no car on, or let
//   into, a movement crossing it: cars give way to a walker already on a marked crosswalk (sim.js);
// - at an unmarked crossing (the main road of a priority junction), for a gap: no car will reach it while crossing.
// Walkers don't interact with each other. A walker's trip goes from one kerb point to another.

import { cumulativeLengths, offsetLine, pointAlong } from './geometry.js';
import { pavementOffset } from './network.js';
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
  if (!graph.nodes.has(from) || !graph.nodes.has(to)) {
    return null;
  }
  if (from === to) {
    return [];
  }
  const best = new Map([[from, 0]]);
  const previous = new Map();
  const done = new Set();
  // the graph is small, so a plain scan for the nearest open node will do
  const open = new Set([from]);
  while (open.size) {
    let nearest = null;
    let nearestCost = Infinity;
    for (const id of open) {
      const cost = best.get(id);
      if (cost < nearestCost || (cost === nearestCost && id < nearest)) {
        nearest = id;
        nearestCost = cost;
      }
    }
    open.delete(nearest);
    done.add(nearest);
    if (nearest === to) {
      break;
    }
    for (const edgeId of graph.nodes.get(nearest).edges) {
      const edge = graph.edges.get(edgeId);
      const forward = edge.from === nearest;
      const other = forward ? edge.to : edge.from;
      if (done.has(other)) {
        continue;
      }
      const cost = nearestCost + edge.length;
      if (!best.has(other) || cost < best.get(other)) {
        best.set(other, cost);
        previous.set(other, { edgeId, forward, node: nearest });
        open.add(other);
      }
    }
  }
  if (!previous.has(to)) {
    return null;
  }
  const path = [];
  let at = to;
  while (at !== from) {
    const step = previous.get(at);
    path.push({ edgeId: step.edgeId, forward: step.forward });
    at = step.node;
  }
  path.reverse();
  return path;
}

/**
 * Starts a walk: finds its path and puts the walker at its first kerb. A walk with no path is reported failed.
 *
 * @param {object} traffic - the traffic
 * @param {object} trip - {id, mode: 'walk', from: {kerb}, to: {kerb}, departAt}
 * @returns {boolean} true (a walk always starts or fails at once)
 */
export function startWalk(traffic, trip) {
  const path = findWalk(traffic.walkGraph, trip.from.kerb, trip.to.kerb);
  if (!path) {
    traffic.finished.push({ id: trip.id, mode: 'walk', seconds: 0, gotThrough: false, why: 'no way there on foot' });
    return true;
  }
  if (!path.length) {
    traffic.finished.push({ id: trip.id, mode: 'walk', seconds: 0, gotThrough: true });
    return true;
  }
  const node = traffic.walkGraph.nodes.get(trip.from.kerb);
  traffic.walkers.push({
    id: traffic.nextWalkerId++, trip, path, index: 0, s: 0, x: node.x, y: node.y, crossing: false, held: null,
    stoppedSince: null,
  });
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
  const giveUp = traffic.config.lab.giveUpSeconds;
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
      while (walker.s >= edge.length) {
        walker.s -= edge.length;
        walker.index++;
        walker.crossing = false;
        if (walker.index >= walker.path.length) {
          finished = true;
          break;
        }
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
      traffic.finished.push({ id: walker.trip.id, mode: 'walk', seconds: traffic.time + seconds - walker.trip.departAt, gotThrough: false, why: 'still walking after an hour' });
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
    const path = start ? findWalk(graph, start, walker.trip.to.kerb) : null;
    if (!path || !path.length) {
      traffic.finished.push({ id: walker.trip.id, mode: 'walk', seconds: traffic.time - walker.trip.departAt, gotThrough: false, why: 'its pavement changed under it' });
      continue;
    }
    walker.path = path;
    walker.index = 0;
    walker.s = 0;
    walker.crossing = false;
    kept.push(walker);
  }
  traffic.walkers = kept;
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
