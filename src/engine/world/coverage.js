// coverage.js: Where power can flow (stage 3d, owner 19 Dec 2026): "Power now flows along zoned regions that are
// developed +/- say 2/3 tile buffer window around developed tiles. everything else needs to be connected with pylons."
//
// A tile is COVERED if it is within settings.jsonc grid.coverTiles of a building's lot (any building standing on the
// map), of a PYLON (map.pylons, one per tile, laid in build mode), or of WIRES left in the ground (stage 3f: the lot of a
// building that has gone, while its tiles are still zoned; zones.js wireLot). Distance is counted in tiles across or down,
// whichever is more, so the cover around a lot is a square ring. A GRID is a joined-up area of covered tiles (side by
// side, not corner to corner); each building belongs to the grid its lot is in. Zoned land with nothing ever built on
// it carries nothing.
//
// The grids are worked out again only when the map's layout changes (map.layoutVersion: a building placed or cleared,
// a pylon laid or taken up), and kept in a cache beside the map (never saved). Grid numbers are given in reading order
// of each grid's first tile, so the same map always gives the same numbers; they can change when the layout does.

import { SETTINGS } from '../core/config.js';
import { TILES, isOnMap, layoutChanged, tileCodeAt } from './space.js';
import { carriesWire } from './zones.js';

// the worked-out grids for each map, with the layout version they were worked out for
const GRID_CACHE = new WeakMap();

/**
 * How far cover reaches from a lot or a pylon, in tiles (settings.jsonc grid.coverTiles).
 *
 * @returns {number} tiles
 */
export function coverTiles() {
  return SETTINGS.grid.coverTiles;
}

/**
 * Whether a tile has a pylon.
 *
 * @param {TownMap} map - the map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true if there's a pylon there
 */
export function hasPylon(map, x, y) {
  if (!map.pylons || !isOnMap(map, x, y)) {
    return false;
  }
  return map.pylons[y * map.width + x] === 1;
}

/**
 * Why a pylon can't go on a tile, or null if it can: on the map, not water, not under a building, not a pylon already.
 * A pylon may stand on land, forest or beside (or over) a road.
 *
 * @param {Town|object} town - the simulation state, or a draft's view of it
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string|null} what's wrong, in plain words, or null
 */
export function addPylonProblem(town, x, y) {
  const map = town.map;
  if (!isOnMap(map, x, y)) {
    return 'off the map';
  }
  if (tileCodeAt(map, x, y) === TILES.water) {
    return 'water';
  }
  const id = map.buildingIds[y * map.width + x];
  if (id !== null) {
    const other = town.byId[id];
    return `${other ? other.name : 'something drafted'} stands there`;
  }
  if (hasPylon(map, x, y)) {
    return 'already a pylon';
  }
  return null;
}

/**
 * Why a pylon can't be taken up from a tile, or null if it can.
 *
 * @param {Town|object} town - the simulation state, or a draft's view of it
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string|null} what's wrong, or null
 */
export function removePylonProblem(town, x, y) {
  if (!hasPylon(town.map, x, y)) {
    return 'no pylon there';
  }
  return null;
}

/**
 * Lays or takes up a pylon on a map (the town's, or a draft's copy).
 *
 * @param {TownMap} map - the map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {boolean} present - true to lay one, false to take it up
 * @returns {void}
 */
export function setPylon(map, x, y, present) {
  if (!map.pylons) {
    map.pylons = new Uint8Array(map.width * map.height);
  }
  map.pylons[y * map.width + x] = present ? 1 : 0;
  layoutChanged(map);
}

/**
 * How many pylons a map has (for their upkeep).
 *
 * @param {TownMap} map - the map
 * @returns {number} pylons
 */
export function countPylons(map) {
  let count = 0;
  if (!map.pylons) {
    return 0;
  }
  for (let index = 0; index < map.pylons.length; index++) {
    count += map.pylons[index];
  }
  return count;
}

/**
 * Marks every tile within reach of a tile as covered.
 *
 * @param {TownMap} map - the map
 * @param {Uint8Array} covered - the covered tiles, by index; changed in place
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {number} reach - tiles
 * @returns {void}
 */
function coverAround(map, covered, x, y, reach) {
  const left = Math.max(0, x - reach);
  const right = Math.min(map.width - 1, x + reach);
  const top = Math.max(0, y - reach);
  const bottom = Math.min(map.height - 1, y + reach);
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      covered[row * map.width + column] = 1;
    }
  }
}

/**
 * Which tiles are covered: those within reach of a building's lot, a pylon, or wires left in a zoned lot.
 *
 * @param {TownMap} map - the map
 * @returns {Uint8Array} 1 for a covered tile, by index (y × width + x)
 */
export function coveredTiles(map) {
  const covered = new Uint8Array(map.width * map.height);
  const reach = coverTiles();
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const index = y * map.width + x;
      const developed = map.buildingIds[index] !== null;
      const pylon = map.pylons && map.pylons[index] === 1;
      if (developed || pylon || carriesWire(map, index)) {
        coverAround(map, covered, x, y, reach);
      }
    }
  }
  return covered;
}

/**
 * The map's grids: each covered tile's grid number (−1 for a tile not covered), how many grids, and each grid's size
 * in tiles. Worked out again only when the layout has changed.
 *
 * @param {Town|object} town - the simulation state (or anything with a map)
 * @returns {{gridOfTile: Int32Array, count: number, tiles: Array<number>}} the grids
 */
export function gridMap(town) {
  const map = town.map;
  const version = map.layoutVersion || 0;
  const cached = GRID_CACHE.get(map);
  if (cached && cached.version === version) {
    return cached;
  }
  const covered = coveredTiles(map);
  const gridOfTile = new Int32Array(map.width * map.height).fill(-1);
  const tiles = [];
  let count = 0;
  const queue = [];
  for (let start = 0; start < covered.length; start++) {
    if (!covered[start] || gridOfTile[start] !== -1) continue;
    // a new grid: every covered tile joined to this one, side by side
    const grid = count;
    count++;
    let size = 0;
    gridOfTile[start] = grid;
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
        if (covered[next] && gridOfTile[next] === -1) {
          gridOfTile[next] = grid;
          queue.push(next);
        }
      }
    }
    tiles.push(size);
  }
  const result = { version, gridOfTile, count, tiles };
  GRID_CACHE.set(map, result);
  return result;
}

/**
 * The grid a building is on: the grid of its lot's top-left tile, or −1 if it has no lot on the map.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a building's id
 * @returns {number} the grid's number, or −1
 */
export function gridOfPlace(town, placeId) {
  const building = town.byId[placeId];
  if (!building || !building.lot) {
    return -1;
  }
  const map = town.map;
  return gridMap(town).gridOfTile[building.lot.y * map.width + building.lot.x];
}

/**
 * The grid a tile is on, or −1 if it isn't covered.
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} the grid's number, or −1
 */
export function gridOfTile(town, x, y) {
  if (!isOnMap(town.map, x, y)) {
    return -1;
  }
  return gridMap(town).gridOfTile[y * town.map.width + x];
}
