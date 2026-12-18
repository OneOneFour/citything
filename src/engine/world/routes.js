// routes.js: Getting around the map on foot. People walk on road tiles only, stepping to one of the four neighbouring
// tiles (no diagonals). Every building has an ENTRANCE: the road tile beside its lot nearest the lot's centre, where
// people go in and out. A route runs from one entrance (or the edge tile where the road leaves the map) to another
// along the roads, the shortest way.
//
// Routes come from DISTANCE FIELDS: for each destination tile, how many steps every road tile is from it (a
// breadth-first search over the roads). Walking a route is then just stepping downhill. Fields, routes and entrances
// are cached on the map and dropped whenever the roads change (roadsChanged in space.js bumps map.roadsVersion). A
// building's lot never moves once it is placed, so a new or closed building needs no invalidation: its entrance is
// simply worked out the first time it's asked for.

import { SETTINGS } from '../core/config.js';
import { TILES, isOnMap, tileCodeAt } from './space.js';

// the place id of the road out: where the road leaves the map for the outside world (imports are bought there)
export const OUTSIDE_PLACE = 'outside';

// the four neighbouring tiles, in the order ties are broken when stepping along a route: up, right, down, left
const NEIGHBOURS = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

// a road tile no route reaches (in a distance field)
const UNREACHABLE = -1;

/**
 * A map's routing caches: distance fields by destination tile index, routes by "from>to", entrances by building id,
 * all for one version of the roads.
 *
 * @typedef {object} RouteCache
 * @property {number} roadsVersion - the version of the roads these were worked out for
 * @property {Map<number, Int32Array>} fields - each destination tile's distance field
 * @property {Map<string, Array<number>|null>} routes - each route, as tile indices (null if there's no way)
 * @property {Map<string, number>} entrances - each building's entrance, as a tile index (-1 if it has none)
 */

/**
 * The map's routing caches, emptied first if the roads have changed since they were filled.
 *
 * @param {TownMap} map - the town's map
 * @returns {RouteCache} the caches
 */
function routeCache(map) {
  const version = map.roadsVersion || 0;
  let cache = map.routeCache;
  if (!cache || cache.roadsVersion !== version) {
    cache = { roadsVersion: version, fields: new Map(), routes: new Map(), entrances: new Map() };
    // not enumerable: the map's caches aren't part of the town's state
    Object.defineProperty(map, 'routeCache', { value: cache, writable: true, configurable: true, enumerable: false });
  }
  return cache;
}

/**
 * The tile index of a position: tile (x, y) is index y × width + x.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} its index
 */
export function tileIndex(map, x, y) {
  return y * map.width + x;
}

/**
 * The position of a tile index.
 *
 * @param {TownMap} map - the town's map
 * @param {number} index - a tile index
 * @returns {{x: number, y: number}} its column and row
 */
export function tilePosition(map, index) {
  return { x: index % map.width, y: Math.floor(index / map.width) };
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
 * A building's entrance: the road tile beside its lot (just outside one of its four sides, not off a corner) nearest
 * the lot's centre. Ties go to the top row, then the left column, so it's always the same tile.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} building - a building with a lot
 * @returns {number} the entrance's tile index, or -1 if no road touches the lot
 */
export function entranceOf(town, building) {
  const map = town.map;
  const cache = routeCache(map);
  const known = cache.entrances.get(building.id);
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
    entrance = tileIndex(map, best.x, best.y);
  }
  cache.entrances.set(building.id, entrance);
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
 * The tile index where the road leaves the map for the outside world.
 *
 * @param {Town} town - the simulation state
 * @returns {number} its tile index
 */
export function outsideTile(town) {
  return tileIndex(town.map, town.map.outside.x, town.map.outside.y);
}

/**
 * How many steps along the roads every tile is from a destination tile (a breadth-first search over road tiles).
 * Cached per destination until the roads change.
 *
 * @param {TownMap} map - the town's map
 * @param {number} destination - the destination's tile index (a road tile)
 * @returns {Int32Array} steps from each tile to the destination, by tile index (-1 for tiles no road route reaches)
 */
export function distanceField(map, destination) {
  const cache = routeCache(map);
  const known = cache.fields.get(destination);
  if (known) {
    return known;
  }
  const field = new Int32Array(map.width * map.height).fill(UNREACHABLE);
  const queue = [destination];
  field[destination] = 0;
  let next = 0;
  while (next < queue.length) {
    const index = queue[next];
    next++;
    const here = tilePosition(map, index);
    for (const neighbour of NEIGHBOURS) {
      const x = here.x + neighbour.x;
      const y = here.y + neighbour.y;
      if (!isOnMap(map, x, y) || !isRoad(map, x, y)) continue;
      const neighbourIndex = tileIndex(map, x, y);
      if (field[neighbourIndex] !== UNREACHABLE) continue;
      field[neighbourIndex] = field[index] + 1;
      queue.push(neighbourIndex);
    }
  }
  cache.fields.set(destination, field);
  return field;
}

/**
 * The shortest walk along the roads from one road tile to another, as the tiles stepped on in order (both ends
 * included). Among equally short ways it keeps going straight where it can, then prefers up, right, down, left, so the
 * same trip always takes the same way. Cached until the roads change.
 *
 * @param {Town} town - the simulation state
 * @param {number} from - the starting tile index (an entrance or the outside tile)
 * @param {number} to - the destination tile index
 * @returns {Array<number>|null} the tile indices, or null if no road connects them (shared; don't edit)
 */
export function routeBetween(town, from, to) {
  const map = town.map;
  const cache = routeCache(map);
  const key = from + '>' + to;
  if (cache.routes.has(key)) {
    return cache.routes.get(key);
  }
  const field = distanceField(map, to);
  let route = null;
  if (from >= 0 && to >= 0 && field[from] !== UNREACHABLE) {
    route = [from];
    let index = from;
    let heading = null;
    while (index !== to) {
      const step = downhillStep(map, field, index, heading);
      heading = step.heading;
      index = step.index;
      route.push(index);
    }
  }
  cache.routes.set(key, route);
  return route;
}

/**
 * One step downhill in a distance field: to the neighbouring road tile one step nearer the destination, going straight
 * on if that's one of them.
 *
 * @param {TownMap} map - the town's map
 * @param {Int32Array} field - the destination's distance field
 * @param {number} index - the tile stepped from
 * @param {{x: number, y: number}|null} heading - the direction of the last step (null at the start)
 * @returns {{index: number, heading: {x: number, y: number}}} the tile stepped to and the direction of the step
 */
function downhillStep(map, field, index, heading) {
  const here = tilePosition(map, index);
  const wanted = field[index] - 1;
  let chosen = null;
  for (const neighbour of NEIGHBOURS) {
    const x = here.x + neighbour.x;
    const y = here.y + neighbour.y;
    if (!isOnMap(map, x, y)) continue;
    const neighbourIndex = tileIndex(map, x, y);
    if (field[neighbourIndex] !== wanted) continue;
    const straightOn = heading && heading.x === neighbour.x && heading.y === neighbour.y;
    if (straightOn) {
      return { index: neighbourIndex, heading: neighbour };
    }
    if (!chosen) {
      chosen = { index: neighbourIndex, heading: neighbour };
    }
  }
  return chosen;
}

/**
 * How many steps along the roads from one tile to another.
 *
 * @param {Town} town - the simulation state
 * @param {number} from - the starting tile index
 * @param {number} to - the destination tile index
 * @returns {number} the steps, or Infinity if no road connects them
 */
export function stepsBetween(town, from, to) {
  if (from < 0 || to < 0) {
    return Infinity;
  }
  const field = distanceField(town.map, to);
  if (field[from] === UNREACHABLE) {
    return Infinity;
  }
  return field[from];
}

/**
 * How long a walker takes to cross one tile on the game clock: tileMetres at walkKmPerHour (real units), stretched by
 * timeAcceleration, since the day runs that many times faster than the movement in it (settings.jsonc traffic).
 *
 * @returns {number} game minutes (about 1.7 for 10 m at 3.5 km/h, 10×)
 */
export function minutesPerTile() {
  return clockMinutesToTravel(SETTINGS.traffic.tileMetres, SETTINGS.traffic.walkKmPerHour);
}

/**
 * Converts a real journey into game-clock minutes: its real time (distance at a real speed) times timeAcceleration,
 * since the day runs that many times faster than the movement in it. Walkers and vehicles both go through this.
 *
 * @param {number} metres - the real distance
 * @param {number} kmPerHour - the real speed
 * @returns {number} game minutes on the clock
 */
export function clockMinutesToTravel(metres, kmPerHour) {
  const metresAMinute = kmPerHour * 1000 / 60;
  const realMinutes = metres / metresAMinute;
  return realMinutes * SETTINGS.traffic.timeAcceleration;
}

/**
 * How long a van takes to drive one tile (step 2c-4b): a tile's real distance at its real speed
 * (traffic.vanKmPerHour), on the game clock (clockMinutesToTravel, like walking).
 *
 * @returns {number} game minutes a tile
 */
export function vanMinutesPerTile() {
  return clockMinutesToTravel(SETTINGS.traffic.tileMetres, SETTINGS.traffic.vanKmPerHour);
}

/**
 * The road tile people go in and out of a place by: a building's entrance, or the edge tile where the road leaves the
 * map for the road out.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a building's id, or OUTSIDE_PLACE
 * @returns {number} the tile index, or -1 if the place has none (no lot, or no road beside it)
 */
export function placeTile(town, placeId) {
  if (placeId === OUTSIDE_PLACE) {
    return outsideTile(town);
  }
  const building = town.byId[placeId];
  if (!building || !building.lot) {
    return -1;
  }
  return entranceOf(town, building);
}

/**
 * How long the walk from one place to another takes, entrance to entrance along the roads.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - where they leave from: a building's id, or OUTSIDE_PLACE
 * @param {string} toId - where they go: a building's id, or OUTSIDE_PLACE
 * @returns {number} game minutes (0 for the same place), or Infinity if no road connects them
 */
export function walkMinutes(town, fromId, toId) {
  if (fromId === toId) {
    return 0;
  }
  return stepsBetween(town, placeTile(town, fromId), placeTile(town, toId)) * minutesPerTile();
}
