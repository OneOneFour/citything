// roadgraph.js: Getting around the map, as a ROAD GRAPH of junctions and the links between them (stage 2). It
// replaces routes.js, which kept a distance array over the whole map for every destination; the graph's size grows
// with the roads, not with the map, and the traffic network of stage 4 is built from it, so the tiles are read in one
// place.
//
// A JUNCTION is a road tile with three or four road neighbours, a dead end (one neighbour, or none), or a road tile on
// the edge of the map (where a road leaves the town's land). A LINK is the run of road tiles between two junctions,
// both ends included; its length is its number of steps (tiles − 1). A ring of road with no junction on it gets one at
// its first tile in reading order, so every road tile is a junction or on a link. Junctions and links are named from
// their tiles' x and y, never from an index into the map's arrays, so they keep their names when land is added.
//
// Every building has an ENTRANCE: the road tile beside its lot nearest the lot's centre, where people go in and out.
// An entrance is a junction or a tile on a link. A route runs from one entrance (or the road out) to another along the
// roads, the shortest way: a shortest-path search over the junctions, from the two ends of the starting link. Distances
// are in steps, so they are exactly what a tile-by-tile search would give, however ties are broken.
//
// The graph, the entrances and the routes are caches kept on the map (not enumerable, so not part of the town's state):
// they can always be rebuilt from the tiles. When roads change, space.js notes the changed tiles (roadsChanged); the
// next time the graph is asked for, only the junctions and links touching them are rebuilt. Every cached route and
// distance is dropped then, because a new road can make a shortcut for a route that never touched it.

import { SETTINGS, TRAFFIC } from '../core/config.js';
import { TILES, isOnMap, tileCodeAt } from './space.js';

// the place id of the road out: where the road leaves the map for the outside world (every gateway, for now)
export const OUTSIDE_PLACE = 'outside';

// the four neighbouring tiles, in the order links are traced: up, right, down, left
const NEIGHBOURS = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

// how many junctions' shortest-path trees are kept before the oldest half is dropped (each is two small arrays the
// size of the junction count)
const MOST_TREES_KEPT = 4000;

/**
 * A tile's key in the graph's lookups: made from its x and y (not the map's width), so it stays the same when the map
 * grows.
 *
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} the key
 */
export function tileKey(x, y) {
  return y * 1048576 + x;
}

/**
 * The column of a tile key.
 *
 * @param {number} key - a tile key
 * @returns {number} x
 */
export function keyX(key) {
  return key % 1048576;
}

/**
 * The row of a tile key.
 *
 * @param {number} key - a tile key
 * @returns {number} y
 */
export function keyY(key) {
  return Math.floor(key / 1048576);
}

/**
 * Whether a tile is road.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true for a road tile on the map
 */
export function isRoad(map, x, y) {
  return tileCodeAt(map, x, y) === TILES.road;
}

/**
 * How many of a tile's four neighbours are road.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} from 0 to 4
 */
function roadNeighbourCount(map, x, y) {
  let count = 0;
  for (const neighbour of NEIGHBOURS) {
    if (isRoad(map, x + neighbour.x, y + neighbour.y)) {
      count++;
    }
  }
  return count;
}

/**
 * Whether a road tile is a junction by its shape: not exactly two road neighbours, or on the edge of the map.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true for a road tile that is a junction
 */
function isJunctionShape(map, x, y) {
  if (!isRoad(map, x, y)) {
    return false;
  }
  const onEdge = x === 0 || y === 0 || x === map.width - 1 || y === map.height - 1;
  return onEdge || roadNeighbourCount(map, x, y) !== 2;
}

/**
 * A junction of the graph.
 *
 * @typedef {object} Junction
 * @property {number} key - its tile's key
 * @property {number} x - its tile's column
 * @property {number} y - its tile's row
 * @property {boolean} anchor - true for the junction given to a ring of road that has no other
 * @property {Array<{link: Link, atStart: boolean}>} links - the links that end here (a loop link appears twice)
 */

/**
 * A link of the graph: the road tiles between two junctions.
 *
 * @typedef {object} Link
 * @property {string} id - named from its first two tiles, "x,y>x,y"
 * @property {Array<number>} tiles - the tile keys from one end junction to the other, both included
 * @property {number} length - steps from end to end (tiles − 1)
 * @property {number} start - the key of the junction at tiles[0]
 * @property {number} end - the key of the junction at the last tile
 */

/**
 * The road graph, as kept on the map.
 *
 * @typedef {object} RoadGraph
 * @property {Map<number, Junction>} junctions - by tile key
 * @property {Map<string, Link>} links - by id
 * @property {Map<number, {link: Link, offset: number}>} onLink - each road tile that isn't a junction: its link and
 *   how many steps it is from the link's start
 * @property {Array<Junction>|null} order - the junctions in a fixed order for the shortest-path search (rebuilt after
 *   a change)
 * @property {Map<number, number>|null} orderIndex - each junction's place in that order, by tile key
 * @property {Map<number, {distance: Int32Array, previous: Int32Array, via: Array<Link>}>} trees - shortest-path trees
 *   from junctions, by the junction's place in the order
 * @property {Map<string, Array<number>|null>} routes - cached routes, by "fromKey>toKey" (null if there's no way)
 * @property {Map<string, number>} entrances - each building's entrance tile key (−1 for none), by building id
 * @property {Array<{x: number, y: number}>} pendingTiles - tiles whose roads changed since the graph was last brought
 *   up to date (space.js roadsChanged adds to it)
 */

/**
 * The map's road graph, built the first time it is asked for, and brought up to date around any tiles noted as changed
 * since (space.js roadsChanged).
 *
 * @param {TownMap} map - the town's map
 * @returns {RoadGraph} the graph
 */
export function roadGraphOf(map) {
  let graph = map.roadGraph;
  if (!graph) {
    graph = buildRoadGraph(map);
    // not enumerable: the graph is a cache, not part of the town's state
    Object.defineProperty(map, 'roadGraph', { value: graph, writable: true, configurable: true, enumerable: false });
    return graph;
  }
  if (graph.pendingTiles.length) {
    const changed = graph.pendingTiles;
    graph.pendingTiles = [];
    rebuildAround(map, graph, changed);
  }
  return graph;
}

/**
 * An empty graph.
 *
 * @returns {RoadGraph} the graph, with no junctions or links
 */
function emptyGraph() {
  return {
    junctions: new Map(), links: new Map(), onLink: new Map(), order: null, orderIndex: null, trees: new Map(),
    routes: new Map(), entrances: new Map(), pendingTiles: [],
  };
}

/**
 * Builds the whole road graph from the map's tiles: every junction, then every link traced out from them, then an
 * anchor junction for each ring of road left without one.
 *
 * @param {TownMap} map - the town's map
 * @returns {RoadGraph} the graph
 */
export function buildRoadGraph(map) {
  const graph = emptyGraph();
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (isJunctionShape(map, x, y)) {
        addJunction(graph, x, y, false);
      }
    }
  }
  for (const junction of [...graph.junctions.values()]) {
    traceFrom(map, graph, junction);
  }
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      anchorRingAt(map, graph, x, y);
    }
  }
  return graph;
}

/**
 * Adds a junction (with no links yet).
 *
 * @param {RoadGraph} graph - the graph
 * @param {number} x - its tile's column
 * @param {number} y - its tile's row
 * @param {boolean} anchor - true for a ring's anchor
 * @returns {Junction} the junction
 */
function addJunction(graph, x, y, anchor) {
  const key = tileKey(x, y);
  const junction = { key, x, y, anchor, links: [] };
  graph.junctions.set(key, junction);
  return junction;
}

/**
 * Traces a link out of a junction along each road neighbour that no link of the junction leaves by yet.
 *
 * @param {TownMap} map - the town's map
 * @param {RoadGraph} graph - the graph
 * @param {Junction} junction - the junction
 * @returns {void}
 */
function traceFrom(map, graph, junction) {
  for (const neighbour of NEIGHBOURS) {
    const x = junction.x + neighbour.x;
    const y = junction.y + neighbour.y;
    if (!isRoad(map, x, y)) {
      continue;
    }
    const firstStep = tileKey(x, y);
    if (leavesBy(junction, firstStep)) {
      continue;
    }
    traceLink(map, graph, junction, x, y);
  }
}

/**
 * Whether one of a junction's links leaves it by a tile (the link's second tile, counted from this junction).
 *
 * @param {Junction} junction - the junction
 * @param {number} stepKey - the neighbouring tile's key
 * @returns {boolean} true if a link already goes that way
 */
function leavesBy(junction, stepKey) {
  for (const end of junction.links) {
    const tiles = end.link.tiles;
    let second = tiles[tiles.length - 2];
    if (end.atStart) {
      second = tiles[1];
    }
    if (second === stepKey) {
      return true;
    }
  }
  return false;
}

/**
 * Follows the road from a junction through one of its neighbours until it reaches a junction, and adds that link.
 *
 * @param {TownMap} map - the town's map
 * @param {RoadGraph} graph - the graph
 * @param {Junction} from - the junction it starts at
 * @param {number} x - the column of the first tile after it
 * @param {number} y - the row of the first tile after it
 * @returns {void}
 */
function traceLink(map, graph, from, x, y) {
  const tiles = [from.key];
  let previousX = from.x;
  let previousY = from.y;
  let hereX = x;
  let hereY = y;
  while (true) {
    const hereKey = tileKey(hereX, hereY);
    tiles.push(hereKey);
    if (graph.junctions.has(hereKey)) {
      break;
    }
    // a tile on a link has exactly two road neighbours: go on to the one it didn't come from
    let nextX = null;
    let nextY = null;
    for (const neighbour of NEIGHBOURS) {
      const candidateX = hereX + neighbour.x;
      const candidateY = hereY + neighbour.y;
      if (candidateX === previousX && candidateY === previousY) continue;
      if (!isRoad(map, candidateX, candidateY)) continue;
      nextX = candidateX;
      nextY = candidateY;
      break;
    }
    previousX = hereX;
    previousY = hereY;
    hereX = nextX;
    hereY = nextY;
  }
  addLink(graph, tiles);
}

/**
 * Adds a link from its tiles, written the same way whichever end it was traced from: it starts at the end junction
 * with the smaller key (for a loop back to the same junction, in the direction whose second tile is smaller).
 *
 * @param {RoadGraph} graph - the graph
 * @param {Array<number>} traced - the tile keys, junction to junction
 * @returns {Link} the link
 */
function addLink(graph, traced) {
  let tiles = traced;
  const first = traced[0];
  const last = traced[traced.length - 1];
  const reversed = first > last || (first === last && traced.length > 2 && traced[1] > traced[traced.length - 2]);
  if (reversed) {
    tiles = traced.slice().reverse();
  }
  const id = keyText(tiles[0]) + '>' + keyText(tiles[1]);
  const link = { id, tiles, length: tiles.length - 1, start: tiles[0], end: tiles[tiles.length - 1] };
  graph.links.set(id, link);
  graph.junctions.get(link.start).links.push({ link, atStart: true });
  graph.junctions.get(link.end).links.push({ link, atStart: false });
  for (let offset = 1; offset < tiles.length - 1; offset++) {
    graph.onLink.set(tiles[offset], { link, offset });
  }
  return link;
}

/**
 * A tile key written as "x,y".
 *
 * @param {number} key - a tile key
 * @returns {string} the text
 */
function keyText(key) {
  return keyX(key) + ',' + keyY(key);
}

/**
 * Gives a ring of road with no junction an anchor junction, if the tile at (x, y) is on one: a road tile that is
 * neither a junction nor on a link can only be on such a ring. The anchor is the ring's first tile in reading order,
 * so a ring gets the same anchor however the graph was built.
 *
 * @param {TownMap} map - the town's map
 * @param {RoadGraph} graph - the graph
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {void}
 */
function anchorRingAt(map, graph, x, y) {
  const key = tileKey(x, y);
  if (!isRoad(map, x, y) || graph.junctions.has(key) || graph.onLink.has(key)) {
    return;
  }
  // walk round the ring to find its first tile in reading order
  let firstKey = key;
  let previousX = x;
  let previousY = y;
  let hereX = x;
  let hereY = y;
  for (const neighbour of NEIGHBOURS) {
    if (isRoad(map, x + neighbour.x, y + neighbour.y)) {
      hereX = x + neighbour.x;
      hereY = y + neighbour.y;
      break;
    }
  }
  while (tileKey(hereX, hereY) !== key) {
    firstKey = Math.min(firstKey, tileKey(hereX, hereY));
    let nextX = null;
    let nextY = null;
    for (const neighbour of NEIGHBOURS) {
      const candidateX = hereX + neighbour.x;
      const candidateY = hereY + neighbour.y;
      if (candidateX === previousX && candidateY === previousY) continue;
      if (!isRoad(map, candidateX, candidateY)) continue;
      nextX = candidateX;
      nextY = candidateY;
      break;
    }
    if (nextX === null) {
      // not a ring after all (it can't happen once every junction has been traced); leave it
      return;
    }
    previousX = hereX;
    previousY = hereY;
    hereX = nextX;
    hereY = nextY;
  }
  const anchor = addJunction(graph, keyX(firstKey), keyY(firstKey), true);
  traceFrom(map, graph, anchor);
}

/**
 * Removes a link from the graph.
 *
 * @param {RoadGraph} graph - the graph
 * @param {Link} link - the link
 * @returns {void}
 */
function removeLink(graph, link) {
  graph.links.delete(link.id);
  for (let offset = 1; offset < link.tiles.length - 1; offset++) {
    graph.onLink.delete(link.tiles[offset]);
  }
  for (const key of [link.start, link.end]) {
    const junction = graph.junctions.get(key);
    if (junction) {
      junction.links = junction.links.filter(end => end.link !== link);
    }
  }
}

/**
 * Brings the graph up to date after some tiles changed (a road laid or removed): the junctions at and beside them are
 * worked out again, every link touching them is removed and traced afresh from the junctions around, and a ring left
 * without a junction gets its anchor. The result is the same graph a build from scratch would give.
 *
 * @param {TownMap} map - the town's map
 * @param {RoadGraph} graph - the graph
 * @param {Array<{x: number, y: number}>} changed - the tiles that changed
 * @returns {void}
 */
function rebuildAround(map, graph, changed) {
  // the changed tiles and their neighbours: the only tiles whose shape can have changed
  const touched = new Set();
  for (const tile of changed) {
    touched.add(tileKey(tile.x, tile.y));
    for (const neighbour of NEIGHBOURS) {
      const x = tile.x + neighbour.x;
      const y = tile.y + neighbour.y;
      if (isOnMap(map, x, y)) {
        touched.add(tileKey(x, y));
      }
    }
  }
  // every link with a touched tile goes; so does any ring anchor at the end of one, with its other links, since the
  // ring may now have a junction of its own
  const removedLinks = new Set();
  const dropped = [];
  for (const key of touched) {
    const onLink = graph.onLink.get(key);
    if (onLink) {
      dropped.push(onLink.link);
    }
    const junction = graph.junctions.get(key);
    if (junction) {
      for (const end of junction.links) {
        dropped.push(end.link);
      }
    }
  }
  const loose = new Set();
  while (dropped.length) {
    const link = dropped.pop();
    if (removedLinks.has(link)) continue;
    removedLinks.add(link);
    removeLink(graph, link);
    for (const key of [link.start, link.end]) {
      loose.add(key);
      const junction = graph.junctions.get(key);
      if (junction && junction.anchor) {
        for (const end of junction.links) {
          dropped.push(end.link);
        }
        graph.junctions.delete(key);
      }
    }
  }
  // the touched tiles' junctions, worked out again
  for (const key of touched) {
    const x = keyX(key);
    const y = keyY(key);
    const was = graph.junctions.get(key);
    const is = isJunctionShape(map, x, y);
    if (was && !is) {
      for (const end of was.links) {
        removeLink(graph, end.link);
        removedLinks.add(end.link);
      }
      graph.junctions.delete(key);
    } else if (!was && is) {
      addJunction(graph, x, y, false);
    } else if (was && was.anchor) {
      graph.junctions.delete(key);
    }
    loose.add(key);
  }
  // trace out again from every junction that lost a link or was touched, then anchor any ring left without one
  for (const key of loose) {
    const junction = graph.junctions.get(key);
    if (junction) {
      traceFrom(map, graph, junction);
    }
  }
  const toCheck = new Set(touched);
  for (const link of removedLinks) {
    for (const key of link.tiles) {
      toCheck.add(key);
    }
  }
  for (const key of toCheck) {
    anchorRingAt(map, graph, keyX(key), keyY(key));
  }
  forgetRoutes(graph);
}

/**
 * Drops every cached route, distance and entrance (the roads changed).
 *
 * @param {RoadGraph} graph - the graph
 * @returns {void}
 */
function forgetRoutes(graph) {
  graph.order = null;
  graph.orderIndex = null;
  graph.trees = new Map();
  graph.routes = new Map();
  graph.entrances = new Map();
}

/**
 * The graph written out in a fixed form, for comparing two builds: every junction, then every link with its tiles.
 *
 * @param {RoadGraph} graph - the graph
 * @returns {string} the text
 */
export function describeRoadGraph(graph) {
  const junctions = [...graph.junctions.keys()].sort((a, b) => a - b).map(keyText);
  const links = [...graph.links.values()].map(link => link.id + ':' + link.tiles.map(keyText).join(' ')).sort();
  return 'junctions ' + junctions.join(' ') + '\nlinks\n' + links.join('\n');
}

// --- places and entrances

/**
 * A building's entrance: the road tile beside its lot (just outside one of its four sides, not off a corner) nearest
 * the lot's centre. Ties go to the top row, then the left column, so it's always the same tile.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} building - a building with a lot
 * @returns {number} the entrance's tile key, or −1 if no road touches the lot
 */
export function entranceOf(town, building) {
  const map = town.map;
  const graph = roadGraphOf(map);
  const known = graph.entrances.get(building.id);
  if (known !== undefined) {
    return known;
  }
  const lot = building.lot;
  const centreX = lot.x + lot.w / 2;
  const centreY = lot.y + lot.h / 2;
  const sides = [];
  for (let x = lot.x; x < lot.x + lot.w; x++) {
    sides.push({ x, y: lot.y - 1 });
    sides.push({ x, y: lot.y + lot.h });
  }
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    sides.push({ x: lot.x - 1, y });
    sides.push({ x: lot.x + lot.w, y });
  }
  let best = null;
  let bestDistance = Infinity;
  for (const tile of sides) {
    if (!isRoad(map, tile.x, tile.y)) continue;
    const across = tile.x + 0.5 - centreX;
    const down = tile.y + 0.5 - centreY;
    const distance = across * across + down * down;
    const nearer = distance < bestDistance - 1e-9;
    const tied = Math.abs(distance - bestDistance) <= 1e-9;
    if (nearer || (tied && comesFirst(tile, best))) {
      best = tile;
      bestDistance = distance;
    }
  }
  let entrance = -1;
  if (best) {
    entrance = tileKey(best.x, best.y);
  }
  graph.entrances.set(building.id, entrance);
  return entrance;
}

/**
 * Whether one tile comes before another in reading order: the higher row first, then the column further left.
 *
 * @param {{x: number, y: number}} tile - one tile
 * @param {{x: number, y: number}} other - the other
 * @returns {boolean} true if tile comes first
 */
function comesFirst(tile, other) {
  if (tile.y !== other.y) {
    return tile.y < other.y;
  }
  return tile.x < other.x;
}

/**
 * Whether a place id is the road out: OUTSIDE_PLACE, or one of the town's gateways (all of them are at the map's road
 * out for now).
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a place's id
 * @returns {boolean} true for the road out
 */
export function isRoadOut(town, placeId) {
  if (placeId === OUTSIDE_PLACE) {
    return true;
  }
  for (const gateway of town.gateways || []) {
    if (gateway.id === placeId) {
      return true;
    }
  }
  return false;
}

/**
 * The road tile people and goods go in and out of a place by: a building's entrance, or the edge tile where the road
 * leaves the map for the road out (OUTSIDE_PLACE or a gateway's id).
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a building's id, a gateway's id, or OUTSIDE_PLACE
 * @returns {number} the tile key, or −1 if the place has none (no lot, or no road beside it)
 */
export function placeTile(town, placeId) {
  if (isRoadOut(town, placeId)) {
    return tileKey(town.map.outside.x, town.map.outside.y);
  }
  const building = town.byId[placeId];
  if (!building || !building.lot) {
    return -1;
  }
  return entranceOf(town, building);
}

/**
 * Whether a building is cut off: no road touches its lot, or its road doesn't lead to the road out of town. Nobody can
 * get to a cut-off building from the rest of town and no goods reach it (the free-flow estimate finds no route).
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} building - a building with a lot
 * @returns {boolean} true if it is cut off
 */
export function isCutOff(town, building) {
  return stepsBetweenPlaces(town, building.id, OUTSIDE_PLACE) === null;
}

// --- shortest paths

/**
 * The graph's junctions in a fixed order (by tile key), for the shortest-path search, worked out once after a change.
 *
 * @param {RoadGraph} graph - the graph
 * @returns {void}
 */
function ensureOrder(graph) {
  if (graph.order) {
    return;
  }
  graph.order = [...graph.junctions.values()].sort((a, b) => a.key - b.key);
  graph.orderIndex = new Map();
  for (let index = 0; index < graph.order.length; index++) {
    graph.orderIndex.set(graph.order[index].key, index);
  }
}

/**
 * The shortest-path tree from one junction: the steps to every junction, and for each the junction and link it is
 * reached by. Cached until the roads change.
 *
 * @param {RoadGraph} graph - the graph
 * @param {number} source - the starting junction's place in the order
 * @returns {{distance: Int32Array, previous: Int32Array, via: Array<Link|null>}} the tree (distance −1: unreachable)
 */
function treeFrom(graph, source) {
  const known = graph.trees.get(source);
  if (known) {
    return known;
  }
  const count = graph.order.length;
  const distance = new Int32Array(count).fill(-1);
  const previous = new Int32Array(count).fill(-1);
  const via = new Array(count).fill(null);
  const done = new Uint8Array(count);
  const heap = new MinHeap();
  distance[source] = 0;
  heap.push(0, source);
  while (heap.size() > 0) {
    const index = heap.pop();
    if (done[index]) continue;
    done[index] = 1;
    const junction = graph.order[index];
    for (const end of junction.links) {
      const otherKey = end.atStart ? end.link.end : end.link.start;
      const other = graph.orderIndex.get(otherKey);
      const reach = distance[index] + end.link.length;
      if (distance[other] === -1 || reach < distance[other]) {
        distance[other] = reach;
        previous[other] = index;
        via[other] = end.link;
        heap.push(reach, other);
      }
    }
  }
  const tree = { distance, previous, via };
  if (graph.trees.size >= MOST_TREES_KEPT) {
    // drop the oldest half
    let toDrop = Math.floor(MOST_TREES_KEPT / 2);
    for (const key of graph.trees.keys()) {
      graph.trees.delete(key);
      toDrop--;
      if (toDrop <= 0) break;
    }
  }
  graph.trees.set(source, tree);
  return tree;
}

/**
 * A small binary heap of junctions by distance, ties to the earlier junction in the order.
 */
class MinHeap {
  /**
   * An empty heap.
   */
  constructor() {
    this.distances = [];
    this.items = [];
  }

  /**
   * How many entries it holds.
   *
   * @returns {number} the count
   */
  size() {
    return this.items.length;
  }

  /**
   * Whether entry a comes before entry b.
   *
   * @param {number} a - one entry's place in the heap
   * @param {number} b - the other's
   * @returns {boolean} true if a comes first
   */
  before(a, b) {
    if (this.distances[a] !== this.distances[b]) {
      return this.distances[a] < this.distances[b];
    }
    return this.items[a] < this.items[b];
  }

  /**
   * Swaps two entries.
   *
   * @param {number} a - one entry's place in the heap
   * @param {number} b - the other's
   * @returns {void}
   */
  swap(a, b) {
    const distance = this.distances[a];
    const item = this.items[a];
    this.distances[a] = this.distances[b];
    this.items[a] = this.items[b];
    this.distances[b] = distance;
    this.items[b] = item;
  }

  /**
   * Adds an entry.
   *
   * @param {number} distance - its distance
   * @param {number} item - the junction's place in the order
   * @returns {void}
   */
  push(distance, item) {
    this.distances.push(distance);
    this.items.push(item);
    let here = this.items.length - 1;
    while (here > 0) {
      const parent = Math.floor((here - 1) / 2);
      if (!this.before(here, parent)) break;
      this.swap(here, parent);
      here = parent;
    }
  }

  /**
   * Takes out the entry with the smallest distance.
   *
   * @returns {number} its junction's place in the order
   */
  pop() {
    const top = this.items[0];
    const last = this.items.length - 1;
    this.swap(0, last);
    this.distances.pop();
    this.items.pop();
    let here = 0;
    while (true) {
      const left = here * 2 + 1;
      const right = left + 1;
      let smallest = here;
      if (left < this.items.length && this.before(left, smallest)) smallest = left;
      if (right < this.items.length && this.before(right, smallest)) smallest = right;
      if (smallest === here) break;
      this.swap(here, smallest);
      here = smallest;
    }
    return top;
  }
}

/**
 * Where a road tile is in the graph, as the junctions it can be left by and the steps to each: a junction is 0 steps
 * from itself; a tile on a link is offset steps from the link's start and (length − offset) from its end.
 *
 * @param {RoadGraph} graph - the graph
 * @param {number} key - a road tile's key
 * @returns {{link: Link|null, offset: number, ends: Array<{junction: number, steps: number}>}|null} its place, or
 *   null if the tile isn't road in the graph
 */
function positionOf(graph, key) {
  if (graph.junctions.has(key)) {
    return { link: null, offset: 0, ends: [{ junction: graph.orderIndex.get(key), steps: 0 }] };
  }
  const onLink = graph.onLink.get(key);
  if (!onLink) {
    return null;
  }
  const link = onLink.link;
  return {
    link, offset: onLink.offset,
    ends: [
      { junction: graph.orderIndex.get(link.start), steps: onLink.offset },
      { junction: graph.orderIndex.get(link.end), steps: link.length - onLink.offset },
    ],
  };
}

/**
 * The shortest way between two road tiles: the steps, and how to rebuild the route (the junction it leaves the first
 * tile by and the one it reaches the last tile by, or that both are on one link and it goes straight along it).
 *
 * @param {RoadGraph} graph - the graph
 * @param {number} fromKey - the first tile's key
 * @param {number} toKey - the last tile's key
 * @returns {{steps: number, direct: boolean, leave: object|null, reach: object|null}|null} the way, or null if none
 */
function shortestWay(graph, fromKey, toKey) {
  ensureOrder(graph);
  const from = positionOf(graph, fromKey);
  const to = positionOf(graph, toKey);
  if (!from || !to) {
    return null;
  }
  let best = null;
  if (fromKey === toKey) {
    return { steps: 0, direct: true, leave: null, reach: null };
  }
  if (from.link && from.link === to.link) {
    best = { steps: Math.abs(from.offset - to.offset), direct: true, leave: null, reach: null };
  }
  for (const leave of from.ends) {
    const tree = treeFrom(graph, leave.junction);
    for (const reach of to.ends) {
      const between = tree.distance[reach.junction];
      if (between < 0) continue;
      const steps = leave.steps + between + reach.steps;
      if (!best || steps < best.steps) {
        best = { steps, direct: false, leave, reach, tree };
      }
    }
  }
  return best;
}

/**
 * How many steps along the roads from one place to another, entrance to entrance.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @param {string} toPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @returns {number|null} the steps (0 for the same place), or null if there's no way
 */
export function stepsBetweenPlaces(town, fromPlace, toPlace) {
  if (fromPlace === toPlace) {
    return 0;
  }
  const fromKey = placeTile(town, fromPlace);
  const toKey = placeTile(town, toPlace);
  if (fromKey < 0 || toKey < 0) {
    return null;
  }
  const way = shortestWay(roadGraphOf(town.map), fromKey, toKey);
  if (!way) {
    return null;
  }
  return way.steps;
}

/**
 * The tiles of a link between two of its offsets, in order (both included).
 *
 * @param {Link} link - the link
 * @param {number} fromOffset - where to start, in steps from its start
 * @param {number} toOffset - where to finish
 * @returns {Array<number>} tile keys
 */
function linkTiles(link, fromOffset, toOffset) {
  const tiles = [];
  if (fromOffset <= toOffset) {
    for (let offset = fromOffset; offset <= toOffset; offset++) {
      tiles.push(link.tiles[offset]);
    }
  } else {
    for (let offset = fromOffset; offset >= toOffset; offset--) {
      tiles.push(link.tiles[offset]);
    }
  }
  return tiles;
}

/**
 * Appends tiles to a route, leaving out the first if it is the route's last tile already.
 *
 * @param {Array<number>} route - the route so far
 * @param {Array<number>} tiles - the tiles to add
 * @returns {void}
 */
function appendTiles(route, tiles) {
  for (let i = 0; i < tiles.length; i++) {
    if (i === 0 && route.length && route[route.length - 1] === tiles[0]) continue;
    route.push(tiles[i]);
  }
}

/**
 * The shortest route between two road tiles, as the tile keys stepped on in order (both ends included). Cached until
 * the roads change.
 *
 * @param {RoadGraph} graph - the graph
 * @param {number} fromKey - the first tile's key
 * @param {number} toKey - the last tile's key
 * @returns {Array<number>|null} the tile keys, or null if there's no way (shared; don't edit)
 */
function routeBetweenTiles(graph, fromKey, toKey) {
  const cacheKey = fromKey + '>' + toKey;
  if (graph.routes.has(cacheKey)) {
    return graph.routes.get(cacheKey);
  }
  const way = shortestWay(graph, fromKey, toKey);
  let route = null;
  if (way && way.direct) {
    route = [fromKey];
    if (fromKey !== toKey) {
      const onFrom = graph.onLink.get(fromKey);
      const onTo = graph.onLink.get(toKey);
      route = linkTiles(onFrom.link, onFrom.offset, onTo.offset);
    }
  } else if (way) {
    route = [];
    const from = positionOf(graph, fromKey);
    const to = positionOf(graph, toKey);
    const leaveJunction = graph.order[way.leave.junction];
    // along the first link to the junction it leaves by
    if (from.link) {
      let endOffset = 0;
      if (leaveJunction.key === from.link.end && !(from.link.start === from.link.end && way.leave.steps === from.offset)) {
        endOffset = from.link.length;
      }
      appendTiles(route, linkTiles(from.link, from.offset, endOffset));
    } else {
      route.push(fromKey);
    }
    // the junctions between, from the tree
    const chain = [];
    let index = way.reach.junction;
    while (index !== way.leave.junction) {
      chain.push({ link: way.tree.via[index], to: graph.order[index].key });
      index = way.tree.previous[index];
    }
    chain.reverse();
    for (const step of chain) {
      if (step.link.end === step.to) {
        appendTiles(route, linkTiles(step.link, 0, step.link.length));
      } else {
        appendTiles(route, linkTiles(step.link, step.link.length, 0));
      }
    }
    // along the last link from the junction it reaches by
    if (to.link) {
      const reachJunction = graph.order[way.reach.junction];
      let startOffset = 0;
      if (reachJunction.key === to.link.end && !(to.link.start === to.link.end && way.reach.steps === to.offset)) {
        startOffset = to.link.length;
      }
      appendTiles(route, linkTiles(to.link, startOffset, to.offset));
    }
  }
  graph.routes.set(cacheKey, route);
  return route;
}

/**
 * The shortest route between two places along the roads, entrance to entrance, as the tiles to travel along.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @param {string} toPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @returns {Array<{x: number, y: number}>|null} the tiles in order (both ends included), or null if there's no way
 */
export function routeBetween(town, fromPlace, toPlace) {
  const keys = routeKeysBetween(town, fromPlace, toPlace);
  if (!keys) {
    return null;
  }
  return keys.map(key => ({ x: keyX(key), y: keyY(key) }));
}

/**
 * The shortest route between two places as tile keys (shared and cached; don't edit). The movers use this form.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @param {string} toPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @returns {Array<number>|null} the tile keys in order, or null if there's no way
 */
export function routeKeysBetween(town, fromPlace, toPlace) {
  const fromKey = placeTile(town, fromPlace);
  const toKey = placeTile(town, toPlace);
  if (fromKey < 0 || toKey < 0) {
    return null;
  }
  return routeBetweenTiles(roadGraphOf(town.map), fromKey, toKey);
}

// --- travel times

/**
 * Converts a real journey into street minutes: its real time (distance at a real speed) times timeAcceleration, since
 * the street day runs that many times faster than the movement in it.
 *
 * @param {number} metres - the real distance
 * @param {number} metresPerSecond - the real speed
 * @returns {number} street minutes
 */
export function clockMinutesToTravel(metres, metresPerSecond) {
  return metres / metresPerSecond / 60 * SETTINGS.time.timeAcceleration;
}

/**
 * The free-flow speed of a way of travelling, from the traffic engine's own numbers (traffic.jsonc), so the estimate
 * and the engine agree: walking at walking.speed; driving at a street's speed limit × the vehicle's speedFactor (a car
 * for 'drive', a truck for 'truck').
 *
 * @param {string} mode - 'walk', 'drive' or 'truck'
 * @returns {number} metres a second
 */
export function freeFlowSpeed(mode) {
  if (mode === 'walk') {
    return TRAFFIC.walking.speed;
  }
  const vehicle = TRAFFIC.vehicles[mode === 'truck' ? 'truck' : 'car'];
  return TRAFFIC.roadTypes.street.speedKmh / 3.6 * vehicle.speedFactor;
}

/**
 * How many street minutes one tile takes by a way of travelling.
 *
 * @param {string} mode - 'walk', 'drive' or 'truck'
 * @returns {number} street minutes a tile
 */
export function minutesPerTile(mode) {
  return clockMinutesToTravel(TRAFFIC.tileMetres, freeFlowSpeed(mode));
}

/**
 * The free-flow minutes from one place to another along the roads, by a way of travelling.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @param {string} toPlace - a building's id, a gateway's id or OUTSIDE_PLACE
 * @param {string} mode - 'walk', 'drive' or 'truck'
 * @returns {number|null} street minutes (0 for the same place), or null if there's no way
 */
export function travelMinutes(town, fromPlace, toPlace, mode) {
  const steps = stepsBetweenPlaces(town, fromPlace, toPlace);
  if (steps === null) {
    return null;
  }
  return steps * minutesPerTile(mode);
}
