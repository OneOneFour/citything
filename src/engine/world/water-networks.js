// water-networks.js: Where water can flow (stage 3i, owner 19 Dec 2026): "connected via roads if present; if no road
// connection, may use pipes to join the gap".
//
// A WATER NETWORK is a joined-up set of road tiles and PIPE tiles (map.pipes, one flag a tile, laid in build mode),
// side by side, not corner to corner. A building is on the network of a road or pipe tile touching one of its lot's
// sides (every building touches a road by the lot rule, so every building is on one); a lot touching two networks is
// on the lower-numbered one (a building doesn't join them: only roads and pipes do). Two road networks with no road
// between them are two water networks until pipes join them.
//
// The networks are worked out again only when the map's roads or layout change (map.roadsVersion and
// map.layoutVersion: a road laid or taken up, a pipe laid or taken up, a building placed or cleared), and kept in a
// cache beside the map (never saved). Network numbers are given in reading order of each network's first tile, so the
// same map always gives the same numbers; they can change when the layout does.

import { TILES, isOnMap, layoutChanged, tileCodeAt } from './space.js';

// the worked-out networks for each map, with the versions they were worked out for
const NETWORK_CACHE = new WeakMap();

/**
 * Whether a tile has a pipe.
 *
 * @param {TownMap} map - the map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true if there's a pipe there
 */
export function hasPipe(map, x, y) {
  if (!map.pipes || !isOnMap(map, x, y)) {
    return false;
  }
  return map.pipes[y * map.width + x] === 1;
}

/**
 * Why a pipe can't go on a tile, or null if it can: on the map, on land or forest (not water, not a road, which carries
 * water already), not under a building, not a pipe already.
 *
 * @param {Town|object} town - the simulation state, or a draft's view of it
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string|null} what's wrong, in plain words, or null
 */
export function addPipeProblem(town, x, y) {
  const map = town.map;
  if (!isOnMap(map, x, y)) {
    return 'off the map';
  }
  const code = tileCodeAt(map, x, y);
  if (code === TILES.water) {
    return 'water';
  }
  if (code === TILES.road) {
    return 'a road carries water already';
  }
  const id = map.buildingIds[y * map.width + x];
  if (id !== null) {
    const other = town.byId[id];
    return `${other ? other.name : 'something drafted'} stands there`;
  }
  if (hasPipe(map, x, y)) {
    return 'already a pipe';
  }
  return null;
}

/**
 * Why a pipe can't be taken up from a tile, or null if it can.
 *
 * @param {Town|object} town - the simulation state, or a draft's view of it
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string|null} what's wrong, or null
 */
export function removePipeProblem(town, x, y) {
  if (!hasPipe(town.map, x, y)) {
    return 'no pipe there';
  }
  return null;
}

/**
 * Lays or takes up a pipe on a map (the town's, or a draft's copy).
 *
 * @param {TownMap} map - the map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {boolean} present - true to lay one, false to take it up
 * @returns {void}
 */
export function setPipe(map, x, y, present) {
  if (!map.pipes) {
    map.pipes = new Uint8Array(map.width * map.height);
  }
  map.pipes[y * map.width + x] = present ? 1 : 0;
  layoutChanged(map);
}

/**
 * How many pipes a map has (for their upkeep).
 *
 * @param {TownMap} map - the map
 * @returns {number} pipe tiles
 */
export function countPipes(map) {
  let count = 0;
  if (!map.pipes) {
    return 0;
  }
  for (let index = 0; index < map.pipes.length; index++) {
    count += map.pipes[index];
  }
  return count;
}

/**
 * Whether a tile carries water: a road or a pipe.
 *
 * @param {TownMap} map - the map
 * @param {number} index - the tile's index (y × width + x)
 * @returns {boolean} true if it does
 */
function carriesWater(map, index) {
  return map.tiles[index] === TILES.road || Boolean(map.pipes && map.pipes[index] === 1);
}

/**
 * The map's water networks: each road or pipe tile's network number (−1 for any other tile), how many networks, each
 * one's size in tiles, and a lookup of each building's network (filled as asked). Worked out again only when the
 * roads or the layout have changed.
 *
 * @param {Town|object} town - the simulation state (or anything with a map)
 * @returns {{networkOfTile: Int32Array, count: number, tiles: Array<number>, byPlace: Map<string, number>}} the networks
 */
export function waterNetworkMap(town) {
  const map = town.map;
  const version = (map.layoutVersion || 0) + '|' + (map.roadsVersion || 0);
  const cached = NETWORK_CACHE.get(map);
  if (cached && cached.version === version) {
    return cached;
  }
  const networkOfTile = new Int32Array(map.width * map.height).fill(-1);
  const tiles = [];
  let count = 0;
  const queue = [];
  for (let start = 0; start < networkOfTile.length; start++) {
    if (!carriesWater(map, start) || networkOfTile[start] !== -1) continue;
    // a new network: every road or pipe tile joined to this one, side by side
    const network = count;
    count++;
    let size = 0;
    networkOfTile[start] = network;
    queue.length = 0;
    queue.push(start);
    while (queue.length) {
      const index = queue.pop();
      size++;
      const x = index % map.width;
      const y = (index - x) / map.width;
      const neighbours = [];
      if (x > 0) neighbours.push(index - 1);
      if (x < map.width - 1) neighbours.push(index + 1);
      if (y > 0) neighbours.push(index - map.width);
      if (y < map.height - 1) neighbours.push(index + map.width);
      for (const next of neighbours) {
        if (networkOfTile[next] === -1 && carriesWater(map, next)) {
          networkOfTile[next] = network;
          queue.push(next);
        }
      }
    }
    tiles.push(size);
  }
  const result = { version, networkOfTile, count, tiles, byPlace: new Map() };
  NETWORK_CACHE.set(map, result);
  return result;
}

/**
 * The water network touching a rectangle of tiles: the lowest-numbered network of a road or pipe tile just outside
 * one of its sides (not off a corner), or −1 if none touches it.
 *
 * @param {Town|object} town - the simulation state (or anything with a map)
 * @param {number} left - the rectangle's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {number} the network's number, or −1
 */
export function waterNetworkTouching(town, left, top, w, h) {
  const map = town.map;
  const networks = waterNetworkMap(town);
  let found = -1;

  /**
   * Notes the network of a tile beside the rectangle, keeping the lowest.
   *
   * @param {number} x - the tile's column
   * @param {number} y - the tile's row
   * @returns {void}
   */
  function look(x, y) {
    if (!isOnMap(map, x, y)) {
      return;
    }
    const network = networks.networkOfTile[y * map.width + x];
    if (network >= 0 && (found < 0 || network < found)) {
      found = network;
    }
  }

  for (let x = left; x < left + w; x++) {
    look(x, top - 1);
    look(x, top + h);
  }
  for (let y = top; y < top + h; y++) {
    look(left - 1, y);
    look(left + w, y);
  }
  return found;
}

/**
 * The water network a building is on (see the top of this file), or −1 if it has no lot or touches no road or pipe.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a building's id
 * @returns {number} the network's number, or −1
 */
export function waterNetworkOfPlace(town, placeId) {
  const building = town.byId[placeId];
  if (!building || !building.lot) {
    return -1;
  }
  const networks = waterNetworkMap(town);
  const known = networks.byPlace.get(placeId);
  if (known !== undefined) {
    return known;
  }
  const lot = building.lot;
  const network = waterNetworkTouching(town, lot.x, lot.y, lot.w, lot.h);
  networks.byPlace.set(placeId, network);
  return network;
}

/**
 * The water network a tile is on, or −1 if it is neither road nor pipe.
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} the network's number, or −1
 */
export function waterNetworkOfTile(town, x, y) {
  if (!isOnMap(town.map, x, y)) {
    return -1;
  }
  return waterNetworkMap(town).networkOfTile[y * town.map.width + x];
}
