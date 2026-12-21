// builder-tiles.js: The traffic network from the town's map (stage 4). It reads the world's road graph
// (world/roadgraph.js: junctions, and links as runs of road tiles), never the tiles themselves, so what counts as a
// junction is decided in one place. Each link of the road graph becomes one traffic link through its tiles' centres;
// each junction a junction; a dead end a turnaround; a junction on the edge of the town's land with one road a
// TERMINAL, where vehicles appear and disappear. Every road is a street, one tile wide, until stage 5 puts road types on
// tiles. Lanes and junctions are named from their tiles' x and y.
//
// rebuildTiles builds only what lies around a rectangle of changed tiles, keeping the rest of the network (and so the
// vehicles on it) as it was (plan, section 3.6: build mode and a growing map both need it).

import { keyX, keyY, roadGraphOf } from '../world/roadgraph.js';
import { buildNetwork } from './network.js';
import { nearestAlong } from './geometry.js';

/**
 * A node's id from its tile.
 *
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string} "x,y"
 */
function nodeId(x, y) {
  return `${x},${y}`;
}

/**
 * The centre of a tile, in metres.
 *
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {number} tileMetres - a tile's size
 * @returns {{x: number, y: number}} the point
 */
function tileCentre(x, y, tileMetres) {
  return { x: (x + 0.5) * tileMetres, y: (y + 0.5) * tileMetres };
}

/**
 * The network spec of a map's roads, from its road graph: a node for each junction (a terminal if it is on the map's
 * edge with one road), a street link for each link through its tiles' centres. Each spec link keeps its tiles' keys,
 * and each node its tile, so rebuildTiles can tell what a change touches.
 *
 * @param {object} map - the town's map
 * @param {object} config - traffic.jsonc
 * @returns {object} the spec
 */
export function tileSpec(map, config) {
  const graph = roadGraphOf(map);
  const nodes = [];
  const links = [];
  const junctionKeys = Array.from(graph.junctions.keys()).sort((a, b) => a - b);
  for (const key of junctionKeys) {
    const junction = graph.junctions.get(key);
    const centre = tileCentre(junction.x, junction.y, config.tileMetres);
    const onEdge = junction.x === 0 || junction.y === 0 || junction.x === map.width - 1 || junction.y === map.height - 1;
    nodes.push({ id: nodeId(junction.x, junction.y), x: centre.x, y: centre.y, tile: key, terminal: onEdge && junction.links.length === 1 });
  }
  const linkIds = Array.from(graph.links.keys()).sort();
  for (const id of linkIds) {
    const link = graph.links.get(id);
    links.push({
      id,
      from: nodeId(keyX(link.start), keyY(link.start)),
      to: nodeId(keyX(link.end), keyY(link.end)),
      type: 'street',
      tiles: link.tiles.slice(),
      points: link.tiles.map(key => tileCentre(keyX(key), keyY(key), config.tileMetres)),
    });
  }
  return { nodes, links };
}

/**
 * Builds the whole traffic network from a map's roads.
 *
 * @param {object} map - the town's map
 * @param {object} config - traffic.jsonc
 * @returns {object} the network
 */
export function buildFromTiles(map, config) {
  return buildNetwork(tileSpec(map, config), config);
}

/**
 * Whether a tile key lies in a rectangle grown by one tile on every side.
 *
 * @param {number} key - a tile key
 * @param {{x: number, y: number, w: number, h: number}} rect - the rectangle
 * @returns {boolean} true if it does
 */
function nearRect(key, rect) {
  const x = keyX(key);
  const y = keyY(key);
  return x >= rect.x - 1 && x <= rect.x + rect.w && y >= rect.y - 1 && y <= rect.y + rect.h;
}

/**
 * Rebuilds the network after the roads in a rectangle of tiles changed (the map's road graph must have been told, by
 * space.js roadsChanged). Only the links with a tile in or beside the rectangle, before or after, and the junctions in
 * or beside it (with every junction at the end of such a link) are built again; everything else is the previous
 * network's own, untouched.
 *
 * @param {object} previous - the network before the change
 * @param {object} map - the town's map
 * @param {object} config - traffic.jsonc
 * @param {{x: number, y: number, w: number, h: number}} rect - the changed tiles
 * @returns {object} the new network
 */
export function rebuildTiles(previous, map, config, rect) {
  const spec = tileSpec(map, config);
  const changed = { links: new Set(), nodes: new Set() };
  const linkSources = [previous.spec.links.values(), spec.links];
  for (const source of linkSources) {
    for (const link of source) {
      if (link.tiles.some(key => nearRect(key, rect))) {
        changed.links.add(link.id);
      }
    }
  }
  const nodeSources = [previous.spec.nodes.values(), spec.nodes];
  for (const source of nodeSources) {
    for (const node of source) {
      if (nearRect(node.tile, rect)) {
        changed.nodes.add(node.id);
      }
    }
  }
  return buildNetwork(spec, config, previous, changed);
}

// ----- Places on the network (stage 5) --------------------------------------------------------------------------------

/**
 * Which link or node of a network each road tile belongs to, worked out once per network (kept on it, not
 * enumerable): tile key → {node} for a junction's tile, or {link, index} for a tile along a link.
 *
 * @param {object} network - a network built from tiles
 * @returns {Map<number, object>} the index
 */
function tileIndexOf(network) {
  if (network.tileIndex) {
    return network.tileIndex;
  }
  const index = new Map();
  for (const link of network.spec.links.values()) {
    if (!link.tiles) continue;
    for (let at = 1; at < link.tiles.length - 1; at++) {
      index.set(link.tiles[at], { link: link.id, index: at });
    }
  }
  for (const node of network.spec.nodes.values()) {
    if (node.tile !== undefined) {
      index.set(node.tile, { node: node.id });
    }
  }
  Object.defineProperty(network, 'tileIndex', { value: index, writable: true, configurable: true, enumerable: false });
  return index;
}

/**
 * Where a vehicle may start or end at a road tile: on every lane of the tile's link, at the tile's centre (the route
 * picks the lane and the way it needs); at a junction's tile, the start of each lane leaving it and the end of each
 * lane coming into it; at a terminal, the terminal itself.
 *
 * @param {object} network - a network built from tiles
 * @param {number} key - the road tile's key
 * @param {boolean} atStart - true for where a trip starts
 * @returns {Array<object>} places for addTrip: [{terminal}] or [{lane, distance}, ...] (empty if not on the network)
 */
export function drivePlacesAtTile(network, key, atStart) {
  const found = tileIndexOf(network).get(key);
  if (!found) {
    return [];
  }
  const config = network.config;
  const centre = tileCentre(keyX(key), keyY(key), config.tileMetres);
  if (found.link) {
    const link = network.links.get(found.link);
    const places = [];
    for (const laneId of link.forward.concat(link.backward)) {
      const lane = network.lanes.get(laneId);
      const along = nearestAlong(lane.points, lane.lengths, centre).along;
      places.push({ lane: laneId, distance: Math.max(0, Math.min(lane.length, along)) });
    }
    return places;
  }
  const junction = network.junctions.get(found.node);
  if (!junction) {
    return [];
  }
  if (junction.kind === 'terminal') {
    return [{ terminal: junction.id }];
  }
  const places = [];
  for (const link of network.links.values()) {
    for (const laneId of link.forward.concat(link.backward)) {
      const lane = network.lanes.get(laneId);
      if (atStart && lane.fromNode === junction.id) {
        places.push({ lane: laneId, distance: Math.min(lane.length, config.doorAtJunctionMetres) });
      }
      if (!atStart && lane.toNode === junction.id) {
        places.push({ lane: laneId, distance: Math.max(0, lane.length - config.doorAtJunctionMetres) });
      }
    }
  }
  return places;
}

/**
 * Where a walker starts or ends at a road tile, on the side of the road nearest a point (a building's lot): the
 * pavement of the tile's link on that side, at the tile's centre; at a junction's tile, its nearest kerb.
 *
 * @param {object} network - a network built from tiles
 * @param {object} walkGraph - its walk graph (walk.js)
 * @param {number} key - the road tile's key
 * @param {{x: number, y: number}} towards - the point whose side of the road to use, in metres
 * @returns {object|null} {edge, distance} or {kerb}, or null if no pavement is there
 */
export function walkPlaceAtTile(network, walkGraph, key, towards) {
  const found = tileIndexOf(network).get(key);
  if (!found) {
    return null;
  }
  const config = network.config;
  const centre = tileCentre(keyX(key), keyY(key), config.tileMetres);
  if (found.link) {
    let best = null;
    for (const letter of ['R', 'L']) {
      const edge = walkGraph.edges.get(`${found.link}/${letter}`);
      if (!edge) continue;
      const away = nearestAlong(edge.points, edge.lengths, towards).distance;
      if (!best || away < best.away - 1e-9) {
        best = { edge, away };
      }
    }
    if (!best) {
      return null;
    }
    return { edge: best.edge.id, distance: nearestAlong(best.edge.points, best.edge.lengths, centre).along };
  }
  let nearest = null;
  for (const node of walkGraph.nodes.values()) {
    if (node.junctionId !== found.node) continue;
    const away = Math.hypot(node.x - towards.x, node.y - towards.y);
    if (!nearest || away < nearest.away - 1e-9 || (Math.abs(away - nearest.away) <= 1e-9 && node.id < nearest.id)) {
      nearest = { id: node.id, away };
    }
  }
  if (!nearest) {
    return null;
  }
  return { kerb: nearest.id };
}

