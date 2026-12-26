// fit.js: One fit check for every question about where a new building of one kind could stand (stage 3e): does it fit
// anywhere; where (the lot nearest the town centre, as findLot has always chosen); the largest square that fits, for
// messages ("your largest is 1×1"); and a sentence saying so. The town's entry rules, the developers, the hatch on
// zoned land nothing can use, the wants' reasons, Show me and the zone tool's ghost all ask it, so they always agree
// with what would actually open. Stage 3g swaps only the rule for farms and logging camps (fields of any shape).
//
// A lot is good when every tile is on the map, buildable (land; for a kind that stands in forest, land or forest), free
// of other buildings and (when a use is given) takes it: allows its zone's use and meets every condition painted there
// (zones.js landCheck); a road touches one of its four sides (not diagonally off
// a corner); and, for a kind that needs fresh water, the river or a lake touches a side too (space.js lotProblem says
// the same for one lot, with the reason).
//
// Power: once the town has power somewhere (a power plant or a transformer on a grid), a kind of business that uses
// power fits only where a powered grid would reach it: its lot's cover (coverage.js: coverTiles around it) must touch a
// tile a powered grid covers. Otherwise it would open, pay its staff and make nothing (found in stage 3e: two logging
// camps opened deep in the woods and closed two days later). The sentence then says to lay pylons, and Show me frames
// the lot. Before the town has any power, nothing is held back for it (the town's reasons say to build a transformer).
//
// Water (stage 3i, owner 19 Dec 2026): once the town has water somewhere (a water works on a water network), a kind of
// business that uses water fits only on a water network that has a water works: a road or pipe tile of such a network
// must touch its lot (world/water-networks.js). The sentence then says to lay pipes to it.
//
// FARMS AND LOGGING CAMPS (stage 3g) are a 3×3 yard plus land they claim (claims.js). For them a place fits when the
// yard fits there (as any lot) and at least minClaimTiles claimable tiles are joined to it; of those places the one
// with the largest claim (up to maxClaimTiles) wins, then the one nearest the centre. "Largest" is then the largest
// such patch in tiles, and the hatch marks tiles of their zone no such patch reaches. Claimed tiles count as taken for
// every other building.
//
// How it is fast: one pass over the map builds running totals (a 2D running total of blocked tiles, and running totals
// of road and of water tiles along each row and each column). Then "is this w×h block clear, and does an edge touch a
// road (and water)?" takes a handful of lookups for any block, so every place on the map can be tried.

import { BUSINESS_TYPES, HOME_TYPES, RECIPES } from '../core/config.js';
import { linesMaking } from '../core/queries.js';
import { waterNetworkOfPlace, waterNetworkTouching } from './water-networks.js';
import { TILES } from './space.js';
import { ZONE_LABELS, ZONE_NAMES, landCheck } from './zones.js';
import { coverTiles, gridMap, gridOfPlace } from './coverage.js';
import { transformers } from '../economy/grid.js';
import { claimAt, claimPatches, claimRules, yardReach } from './claims.js';

// the fit check's answers for the town's own map, by kind, while a building pass runs (startFitCache): each kind is
// worked out once a pass (claims make a farm's the dearest), and forgotten when anything is built
let fitCache = null;

/**
 * Starts keeping fitFor's answers for the town's own map (a building pass: business.js openNewBusinesses). Every
 * building placed, and every claim changed, forgets them (by the map's versions).
 *
 * @returns {void}
 */
export function startFitCache() {
  fitCache = new Map();
}

/**
 * Stops keeping fitFor's answers.
 *
 * @returns {void}
 */
export function endFitCache() {
  fitCache = null;
}

/**
 * Whether a recipe uses a utility (power or water), at any of its qualities.
 *
 * @param {string} recipeKey - a recipe, e.g. 'timber'
 * @param {string} good - 'power' or 'water'
 * @returns {boolean} true if it is one of its inputs
 */
function recipeUses(recipeKey, good) {
  const recipe = RECIPES[recipeKey];
  if (recipe.inputs && recipe.inputs[good]) return true;
  for (const quality in recipe.qualities || {}) {
    if (recipe.qualities[quality].inputs[good]) return true;
  }
  return false;
}

/**
 * What a kind of building needs of its lot, from its building file: its footprint, its zone, its use (that zone and its
 * density, for zones.js landCheck; undefined for a kind that needs no zone), whether it needs fresh water beside it, whether it may stand in forest, and (for a business) whether it uses power and water.
 *
 * @param {string} kind - a business or home type, e.g. 'grocery' or 'house'
 * @returns {{kind: string, label: string, footprint: number[], zone: (string|undefined),
 *   use: ({zone: string, density: (string|undefined)}|undefined), needsFreshWater: boolean,
 *   standsInForest: boolean, needsPower: boolean, needsWater: boolean}} its lot rules
 */
export function lotRules(kind) {
  const entry = BUSINESS_TYPES[kind] || HOME_TYPES[kind];
  if (!entry) {
    throw new Error(`"${kind}" isn't a kind of building (a file in config/buildings)`);
  }
  return {
    kind,
    label: entry.label,
    footprint: entry.footprint,
    zone: entry.zone,
    use: entry.zone ? { zone: entry.zone, density: entry.density } : undefined,
    needsFreshWater: Boolean(entry.needsFreshWater),
    standsInForest: Boolean(entry.standsInForest),
    needsPower: Boolean(BUSINESS_TYPES[kind] && entry.lines.some(line => recipeUses(line.recipe, 'power'))),
    needsWater: Boolean(BUSINESS_TYPES[kind] && entry.lines.some(line => recipeUses(line.recipe, 'water'))),
  };
}

/**
 * Where a powered grid would reach a new lot, as a 2D running total over the map: a tile counts when a grid with
 * power (a power plant or a transformer on it) covers it, or covers a tile beside it (side by side), since a new lot's
 * cover joins any grid it touches. Null when the town has no power anywhere yet (nothing is held back then), or for a
 * town with no buildings list (a hand-made map in the tests).
 *
 * @param {Town} town - the simulation state
 * @returns {{totals: Int32Array, reach: number}|null} the running total ((width + 1) × (height + 1)) and how far a
 *   lot's cover reaches, or null
 */
export function poweredReach(town) {
  if (!town.nodes) return null;
  const powered = new Set();
  for (const line of linesMaking(town, 'power')) {
    powered.add(gridOfPlace(town, line.business.id));
  }
  for (const transformer of transformers(town)) {
    powered.add(gridOfPlace(town, transformer.id));
  }
  powered.delete(-1);
  if (!powered.size) return null;
  const map = town.map;
  const width = map.width;
  const height = map.height;
  const grids = gridMap(town).gridOfTile;
  const stride = width + 1;
  const totals = new Int32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let inRow = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      let near = powered.has(grids[index]);
      if (!near && x > 0) near = powered.has(grids[index - 1]);
      if (!near && x < width - 1) near = powered.has(grids[index + 1]);
      if (!near && y > 0) near = powered.has(grids[index - width]);
      if (!near && y < height - 1) near = powered.has(grids[index + width]);
      if (near) inRow++;
      totals[(y + 1) * stride + (x + 1)] = totals[y * stride + (x + 1)] + inRow;
    }
  }
  return { totals, reach: coverTiles() };
}

/**
 * Whether a powered grid would reach a lot: some tile within its cover (the lot widened by the cover's reach, kept on
 * the map) is powered or beside a powered tile (poweredReach).
 *
 * @param {object} map - the map (for its size)
 * @param {{totals: Int32Array, reach: number}} power - from poweredReach
 * @param {number} left - the lot's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {boolean} true if it would get power
 */
function powerReaches(map, power, left, top, w, h) {
  const stride = map.width + 1;
  const x0 = Math.max(0, left - power.reach);
  const y0 = Math.max(0, top - power.reach);
  const x1 = Math.min(map.width, left + w + power.reach);
  const y1 = Math.min(map.height, top + h + power.reach);
  const totals = power.totals;
  return totals[y1 * stride + x1] - totals[y0 * stride + x1] - totals[y1 * stride + x0] + totals[y0 * stride + x0] > 0;
}

/**
 * The water networks with a water works on them (stage 3i), for the fit check: null when the town has no water works
 * anywhere yet (nothing is held back then), or for a town with no buildings list (a hand-made map in the tests).
 *
 * @param {Town} town - the simulation state
 * @returns {{town: Town, networks: Set<number>}|null} the networks, or null
 */
export function wateredReach(town) {
  if (!town.nodes) return null;
  const networks = new Set();
  for (const line of linesMaking(town, 'water')) {
    if (line.business.open) {
      networks.add(waterNetworkOfPlace(town, line.business.id));
    }
  }
  networks.delete(-1);
  if (!networks.size) return null;
  return { town, networks };
}

/**
 * Whether a lot would be on a water network with a water works (wateredReach): a road or pipe tile of one touches it.
 *
 * @param {{town: Town, networks: Set<number>}} water - from wateredReach
 * @param {number} left - the lot's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {boolean} true if it would get water
 */
function waterReaches(water, left, top, w, h) {
  return water.networks.has(waterNetworkTouching(water.town, left, top, w, h));
}

/**
 * Whether a lot passes the reach filters (power and water; either may be missing).
 *
 * @param {object} map - the map (for its size)
 * @param {{power: (object|null), water: (object|null)}|null} reach - the filters
 * @param {number} left - the lot's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {boolean} true if it passes
 */
function reachesLot(map, reach, left, top, w, h) {
  if (!reach) return true;
  if (reach.power && !powerReaches(map, reach.power, left, top, w, h)) return false;
  if (reach.water && !waterReaches(reach.water, left, top, w, h)) return false;
  return true;
}

/**
 * The reach filters for a kind (power and water it needs, once the town has each somewhere), or null if neither holds
 * it back.
 *
 * @param {Town} town - the simulation state
 * @param {object} rules - the kind's lot rules (lotRules)
 * @returns {{power: (object|null), water: (object|null)}|null} the filters
 */
function reachFor(town, rules) {
  const power = rules.needsPower ? poweredReach(town) : null;
  const water = rules.needsWater ? wateredReach(town) : null;
  if (!power && !water) return null;
  return { power, water };
}

/** The fit check's sentence when no power reaches a lot that fits. */
const UNPOWERED_TEXT = 'would fit, but no power reaches the land: lay pylons to it from a powered grid (Build)';
/** The fit check's sentence when no water reaches a lot that fits (stage 3i). */
const UNWATERED_TEXT = 'would fit, but no water reaches the land: lay pipes to it from a water network with a water ' +
  'works (Build)';

/**
 * A kind of building with its article: "A grocery", "An oil power plant".
 *
 * @param {string} name - its label, in lower case
 * @param {boolean} [midSentence] - whether it comes inside a sentence ("a grocery")
 * @returns {string} the words
 */
function withArticle(name, midSentence) {
  const article = /^[aeiou]/.test(name) ? 'an' : 'a';
  const words = `${article} ${name}`;
  return midSentence ? words : words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The kinds of building that stand on a zone of their own (every business and home type with a "zone", except those
 * the town builds), by zone.
 *
 * @returns {Object<string, Array<string>>} kinds, by zone name
 */
export function kindsByZone() {
  const byZone = {};
  const entries = [];
  for (const kind in BUSINESS_TYPES) {
    if (!BUSINESS_TYPES[kind].builtByTown) entries.push([kind, BUSINESS_TYPES[kind]]);
  }
  for (const kind in HOME_TYPES) {
    entries.push([kind, HOME_TYPES[kind]]);
  }
  for (const [kind, entry] of entries) {
    if (!entry.zone || !entry.footprint) continue;
    if (!byZone[entry.zone]) byZone[entry.zone] = [];
    byZone[entry.zone].push(kind);
  }
  return byZone;
}

/**
 * The running totals for one use of land and one kind of tile rule, from one pass over the map.
 *   blocked: a 2D running total, (width + 1) × (height + 1): blocked[(y) * (width + 1) + x] counts the blocked tiles
 *     above and to the left of (x, y). A tile is blocked when it doesn't take the use, not buildable, built on, or
 *     claimed by a farm or logging camp.
 *   roadAlongRow / roadAlongColumn: running totals of road tiles along each row (width + 1 a row) and down each column
 *     (height + 1 a column); waterAlongRow / waterAlongColumn the same for water tiles.
 *
 * @param {object} map - the map (or a view of it): width, height, tiles, zones, buildingIds
 * @param {string|object|undefined} use - what every tile must take (zones.js landCheck), or undefined for any land
 * @param {boolean} standsInForest - whether forest counts as buildable
 * @returns {object} the totals, with the map's width and height
 */
export function runningTotals(map, use, standsInForest) {
  const width = map.width;
  const height = map.height;
  const stride = width + 1;
  const takes = use ? landCheck(use) : null;
  const blocked = new Int32Array(stride * (height + 1));
  const roadAlongRow = new Int32Array(stride * height);
  const waterAlongRow = new Int32Array(stride * height);
  const roadAlongColumn = new Int32Array((height + 1) * width);
  const waterAlongColumn = new Int32Array((height + 1) * width);
  for (let y = 0; y < height; y++) {
    let blockedInRow = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const tile = map.tiles[index];
      const buildable = tile === TILES.land || (standsInForest && tile === TILES.forest);
      const wrongLand = takes !== null && !takes(map, index);
      if (!buildable || wrongLand || map.buildingIds[index] !== null || claimAt(map, index) !== null) {
        blockedInRow++;
      }
      blocked[(y + 1) * stride + (x + 1)] = blocked[y * stride + (x + 1)] + blockedInRow;
      const isRoad = tile === TILES.road ? 1 : 0;
      const isWater = tile === TILES.water ? 1 : 0;
      roadAlongRow[y * stride + x + 1] = roadAlongRow[y * stride + x] + isRoad;
      waterAlongRow[y * stride + x + 1] = waterAlongRow[y * stride + x] + isWater;
      roadAlongColumn[x * (height + 1) + y + 1] = roadAlongColumn[x * (height + 1) + y] + isRoad;
      waterAlongColumn[x * (height + 1) + y + 1] = waterAlongColumn[x * (height + 1) + y] + isWater;
    }
  }
  return { width, height, blocked, roadAlongRow, waterAlongRow, roadAlongColumn, waterAlongColumn };
}

/**
 * How many tiles of one kind (road or water) lie along a stretch of a row, from a running total by row. Off the map
 * counts none.
 *
 * @param {Int32Array} alongRow - running totals along each row
 * @param {object} totals - the running totals (for width and height)
 * @param {number} y - the row
 * @param {number} fromX - the first column
 * @param {number} toX - one past the last column
 * @returns {number} tiles
 */
function countAlongRow(alongRow, totals, y, fromX, toX) {
  if (y < 0 || y >= totals.height) return 0;
  const stride = totals.width + 1;
  return alongRow[y * stride + toX] - alongRow[y * stride + fromX];
}

/**
 * How many tiles of one kind (road or water) lie along a stretch of a column, from a running total by column. Off the
 * map counts none.
 *
 * @param {Int32Array} alongColumn - running totals down each column
 * @param {object} totals - the running totals (for width and height)
 * @param {number} x - the column
 * @param {number} fromY - the first row
 * @param {number} toY - one past the last row
 * @returns {number} tiles
 */
function countAlongColumn(alongColumn, totals, x, fromY, toY) {
  if (x < 0 || x >= totals.width) return 0;
  const stride = totals.height + 1;
  return alongColumn[x * stride + toY] - alongColumn[x * stride + fromY];
}

/**
 * How many tiles of one kind lie just outside the four sides of a block (not diagonally off a corner).
 *
 * @param {Int32Array} alongRow - running totals along each row, for that kind
 * @param {Int32Array} alongColumn - running totals down each column, for that kind
 * @param {object} totals - the running totals
 * @param {number} left - the block's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {number} tiles
 */
function besideBlock(alongRow, alongColumn, totals, left, top, w, h) {
  return countAlongRow(alongRow, totals, top - 1, left, left + w) +
    countAlongRow(alongRow, totals, top + h, left, left + w) +
    countAlongColumn(alongColumn, totals, left - 1, top, top + h) +
    countAlongColumn(alongColumn, totals, left + w, top, top + h);
}

/**
 * Whether a w×h block with its top-left tile at (left, top) is a good lot, by the running totals: clear, a road beside
 * it, and fresh water beside it if needed. The block must lie on the map.
 *
 * @param {object} totals - the running totals (runningTotals)
 * @param {number} left - its left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {boolean} needsFreshWater - whether water must touch it too
 * @returns {boolean} true if a building of that size could stand there
 */
export function blockFits(totals, left, top, w, h, needsFreshWater) {
  const stride = totals.width + 1;
  const blocked = totals.blocked;
  const inside = blocked[(top + h) * stride + (left + w)] - blocked[top * stride + (left + w)] -
    blocked[(top + h) * stride + left] + blocked[top * stride + left];
  if (inside !== 0) return false;
  if (besideBlock(totals.roadAlongRow, totals.roadAlongColumn, totals, left, top, w, h) === 0) return false;
  if (needsFreshWater && besideBlock(totals.waterAlongRow, totals.waterAlongColumn, totals, left, top, w, h) === 0) {
    return false;
  }
  return true;
}

/**
 * The good lot of a size nearest the town centre (the middle of the lot against the middle of the centre tile); ties go
 * to the top row, then the left. Every place is tried, keeping the nearest so far.
 *
 * @param {object} map - the map (for its size and centre)
 * @param {object} totals - the running totals (runningTotals)
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {boolean} needsFreshWater - whether water must touch it too
 * @param {{power: (object|null), water: (object|null)}|null} [reach] - if given (reachFor), only lots a powered grid
 *   (and a water network with a water works) would reach count
 * @returns {{x: number, y: number}|null} the lot's top-left tile, or null if none fits
 */
export function nearestFittingBlock(map, totals, w, h, needsFreshWater, reach) {
  const centreX = map.centre.x + 0.5;
  const centreY = map.centre.y + 0.5;
  let best = null;
  let bestDistance = Infinity;
  for (let y = 0; y + h <= map.height; y++) {
    for (let x = 0; x + w <= map.width; x++) {
      if (!blockFits(totals, x, y, w, h, needsFreshWater)) continue;
      if (reach && !reachesLot(map, reach, x, y, w, h)) continue;
      const across = x + w / 2 - centreX;
      const down = y + h / 2 - centreY;
      const distance = Math.sqrt(across * across + down * down);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { x, y };
      }
    }
  }
  return best;
}

/**
 * The free lot for a new building of this footprint: on land (or forest, for a kind that stands in forest), clear of
 * other buildings, inside the map, with at least one edge tile next to a road, (when a use is given) wholly on tiles
 * that take it, and (when it needs fresh water) beside the river or a lake. The one nearest the town centre wins.
 * Deterministic (no random numbers); ties go to the top row, then the left.
 *
 * @param {Town} town - the simulation state
 * @param {Array<number>} footprint - [w, h] in tiles
 * @param {string|object} [use] - what its land must take: a kind's zone and density (lotRules use) or a zone's name
 *   (zones.js landCheck); any land if not given (debug tools)
 * @param {boolean} [needsFreshWater] - true if the lot must touch fresh water (a building file's "needsFreshWater")
 * @param {boolean} [standsInForest] - true if its tiles may be forest (a building file's "standsInForest")
 * @returns {{x: number, y: number}|null} the top-left tile of the lot, or null if there's no room
 */
export function findLot(town, footprint, use, needsFreshWater, standsInForest) {
  const totals = runningTotals(town.map, use, Boolean(standsInForest));
  return nearestFittingBlock(town.map, totals, footprint[0], footprint[1], Boolean(needsFreshWater));
}

/**
 * The free lots for several footprints of the same use (findLot for each, from one pass over the map).
 *
 * @param {Town} town - the simulation state
 * @param {Array<Array<number>>} footprints - each [w, h] in tiles
 * @param {string|object} use - what their land must take (zones.js landCheck)
 * @returns {Array<{x: number, y: number}|null>} each one's lot, or null, in the same order
 */
export function findLots(town, footprints, use) {
  const totals = runningTotals(town.map, use, false);
  return footprints.map(footprint => nearestFittingBlock(town.map, totals, footprint[0], footprint[1], false));
}

/**
 * The largest square of a zone that would be a good lot (clear, a road beside it, and water if needed), up to a size:
 * a halving search, since if an s×s square fits beside a road, so does an (s − 1)×(s − 1) one in its corner by the road.
 *
 * @param {object} map - the map
 * @param {object} totals - the running totals
 * @param {number} upTo - the largest side worth trying
 * @param {boolean} needsFreshWater - whether water must touch it too
 * @returns {{side: number, x: number, y: number}|null} its side and top-left tile, or null if not even 1×1 fits
 */
export function largestFittingSquare(map, totals, upTo, needsFreshWater) {
  let found = null;
  let low = 1;
  let high = Math.min(upTo, map.width, map.height);
  while (low <= high) {
    const side = Math.floor((low + high) / 2);
    const spot = nearestFittingBlock(map, totals, side, side, needsFreshWater);
    if (spot) {
      found = { side, x: spot.x, y: spot.y };
      low = side + 1;
    } else {
      high = side - 1;
    }
  }
  return found;
}

/**
 * How the free tiles that take a use split: buildable land, forest, and tiles nothing can stand on (water), not counting
 * roads or tiles under buildings.
 *
 * @param {object} map - the map
 * @param {string|object} use - the use (zones.js landCheck)
 * @returns {{land: number, forest: number, water: number}} tiles of each
 */
export function freeZoneTiles(map, use) {
  const takes = landCheck(use);
  const counts = { land: 0, forest: 0, water: 0 };
  for (let index = 0; index < map.width * map.height; index++) {
    if (!takes(map, index) || map.buildingIds[index] !== null) continue;
    const tile = map.tiles[index];
    if (tile === TILES.land) counts.land++;
    else if (tile === TILES.forest) counts.forest++;
    else if (tile === TILES.water) counts.water++;
  }
  return counts;
}

/**
 * Whether any tile of the map takes a use (built on or not).
 *
 * @param {object} map - the map
 * @param {string|object} use - the use (zones.js landCheck)
 * @returns {boolean} true if some tile does
 */
function landHasTiles(map, use) {
  const takes = landCheck(use);
  for (let index = 0; index < map.width * map.height; index++) {
    if (takes(map, index)) return true;
  }
  return false;
}

/**
 * Whether any tile of the map is zoned one way, whatever its conditions.
 *
 * @param {object} map - the map
 * @param {string} zone - the zone's name
 * @returns {boolean} true if some tile is
 */
function anyZoned(map, zone) {
  return map.zones.includes(ZONE_NAMES.indexOf(zone));
}

/**
 * Whether a kind of building fits anywhere, and the sentence saying so.
 *   fits: true if a lot exists; place: that lot ({x, y, w, h}, the one nearest the centre), for Show me.
 *   largest: the largest square of its zone that would be a good lot ({side, x, y}), or null if none.
 *   text: "fits a grocery", or what's wrong: "A grocery needs 3×3 of commercial land beside a road; your largest is
 *     1×1" (or "none is zoned yet", "the conditions painted on yours don't allow it", "all of yours is built on or can't be built on", "none of yours with a road is
 *     beside the river or a lake", "none of yours has a road beside it"), and when the zone is mostly forest, "Your
 *     agricultural zone is mostly forest; a farm needs clear land".
 * A farm or logging camp answers in claims (claimFitFor): fits = a yard spot with at least minClaimTiles claimable
 * tiles joined to it, claimTiles = what it would claim there; largest = the largest such patch in tiles.
 * While a building pass runs (startFitCache), the answer for the town's own map is kept until something is built.
 *
 * @param {Town} town - the simulation state
 * @param {string} kind - a business or home type, e.g. 'grocery'
 * @param {object} [map] - a view of the map to ask about instead of the town's (the zone tool's ghost: the zones as
 *   they would be after painting); the town's map if not given
 * @returns {{fits: boolean, place: ({x: number, y: number, w: number, h: number}|null), largest: (object|null),
 *   text: string, unpowered: (boolean|undefined), unwatered: (boolean|undefined), claimTiles: (number|undefined),
 *   patch: (object|undefined)}} the answer (unpowered: a lot fits, but no powered grid reaches it; unwatered: a lot
 *   fits and power reaches it, but no water network with a water works does; claimTiles: the tiles a farm or logging camp would
 *   claim; patch: the box round its land, for Show me)
 */
export function fitFor(town, kind, map) {
  const view = map || town.map;
  let cacheKey = null;
  if (!map && fitCache) {
    cacheKey = `${kind}|${view.layoutVersion || 0}|${view.claimsVersion || 0}|${view.roadsVersion || 0}`;
    if (fitCache.has(cacheKey)) {
      return fitCache.get(cacheKey);
    }
  }
  let answer;
  if (claimRules(kind)) {
    answer = claimFitFor(town, kind, view);
  } else {
    answer = lotFitFor(town, kind, view);
  }
  if (cacheKey) {
    fitCache.set(cacheKey, answer);
  }
  return answer;
}

/**
 * fitFor for a kind that stands on a lot alone (everything but farms and logging camps).
 *
 * @param {Town} town - the simulation state
 * @param {string} kind - a business or home type
 * @param {object} view - the map to ask about
 * @returns {object} the answer (see fitFor)
 */
function lotFitFor(town, kind, view) {
  const rules = lotRules(kind);
  const [w, h] = rules.footprint;
  const totals = runningTotals(view, rules.use, rules.standsInForest);
  const spot = nearestFittingBlock(view, totals, w, h, rules.needsFreshWater);
  const name = rules.label.toLowerCase();
  if (spot) {
    // a business that uses power (or water) waits for land a powered grid (or a water network with a water works)
    // reaches, once the town has power (or water) somewhere
    const reach = reachFor(town, rules);
    if (!reach) {
      return { fits: true, place: { x: spot.x, y: spot.y, w, h }, largest: null, text: `fits ${withArticle(name, true)}` };
    }
    const reached = nearestFittingBlock(view, totals, w, h, rules.needsFreshWater, reach);
    if (reached) {
      return { fits: true, place: { x: reached.x, y: reached.y, w, h }, largest: null, text: `fits ${withArticle(name, true)}` };
    }
    let powered = spot;
    if (reach.power) {
      powered = nearestFittingBlock(view, totals, w, h, rules.needsFreshWater, { power: reach.power, water: null });
    }
    if (!powered) {
      return {
        fits: false, place: { x: spot.x, y: spot.y, w, h }, largest: null, unpowered: true,
        text: `${withArticle(name)} ${UNPOWERED_TEXT}`,
      };
    }
    return {
      fits: false, place: { x: powered.x, y: powered.y, w, h }, largest: null, unwatered: true,
      text: `${withArticle(name)} ${UNWATERED_TEXT}`,
    };
  }
  const zoneName = rules.zone ? ZONE_LABELS[rules.zone].toLowerCase() : 'free';
  let beside = 'beside a road';
  if (rules.needsFreshWater) {
    beside = 'beside a road and the river or a lake';
  }
  return noLotAnswer(view, rules, totals, `${withArticle(name)} needs ${w}×${h} of ${zoneName} land ${beside}`);
}

/**
 * The answer when no lot of a kind fits at all: the lead sentence, then why (none zoned, the largest square, all built
 * on, no water, no road), and a word when its zone is mostly forest.
 *
 * @param {object} view - the map
 * @param {object} rules - the kind's lot rules (lotRules)
 * @param {object} totals - the running totals for its zone
 * @param {string} lead - the sentence's start ("A grocery needs 3×3 of commercial land beside a road")
 * @returns {{fits: boolean, place: (object|null), largest: (object|null), text: string}} the answer
 */
function noLotAnswer(view, rules, totals, lead) {
  const [w, h] = rules.footprint;
  const name = rules.label.toLowerCase();
  const largest = largestFittingSquare(view, totals, Math.max(w, h), rules.needsFreshWater);
  const zoneName = rules.zone ? ZONE_LABELS[rules.zone].toLowerCase() : 'free';
  let text = lead;
  const counts = rules.zone ? freeZoneTiles(view, rules.use) : { land: 0, forest: 0, water: 0 };
  const buildable = counts.land + (rules.standsInForest ? counts.forest : 0);
  if (rules.use && !landHasTiles(view, rules.use)) {
    text += anyZoned(view, rules.zone) ? '; the conditions painted on yours don\'t allow it' : '; none is zoned yet';
  } else if (largest) {
    text += `; your largest is ${largest.side}×${largest.side}`;
  } else if (buildable === 0) {
    text += '; all of yours is built on or can\'t be built on';
  } else if (rules.needsFreshWater && largestFittingSquare(view, totals, 1, false)) {
    text += '; none of yours with a road is beside the river or a lake';
  } else {
    text += '; none of yours has a road beside it';
  }
  if (!rules.standsInForest && counts.forest > counts.land) {
    text += `. Your ${zoneName} zone is mostly forest; ${withArticle(name, true)} needs clear land`;
  }
  let place = null;
  if (largest) {
    place = { x: largest.x, y: largest.y, w: largest.side, h: largest.side };
  }
  return { fits: false, place, largest, text };
}

/**
 * The box round a yard and the patches of land it would claim, for Show me.
 *
 * @param {object} patches - from claimPatches
 * @param {Array<number>} found - the patches it reaches
 * @param {number} left - the yard's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {{x: number, y: number, w: number, h: number}} the box
 */
function patchBox(patches, found, left, top, w, h) {
  let x0 = left;
  let y0 = top;
  let x1 = left + w - 1;
  let y1 = top + h - 1;
  for (const patch of found) {
    const box = patches.boxes[patch];
    x0 = Math.min(x0, box.x0);
    y0 = Math.min(y0, box.y0);
    x1 = Math.max(x1, box.x1);
    y1 = Math.max(y1, box.y1);
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * fitFor for a farm or logging camp (stage 3g): every place its yard could stand is tried, with the land it would claim
 * there (claims.js yardReach). It fits where the claim would be at least minClaimTiles (and, once the town has power,
 * a powered grid reaches the yard); the largest claim (up to maxClaimTiles) wins, then the place nearest the centre.
 *
 * @param {Town} town - the simulation state
 * @param {string} kind - 'farm' or 'logging'
 * @param {object} view - the map to ask about
 * @returns {object} the answer (see fitFor)
 */
function claimFitFor(town, kind, view) {
  const rules = lotRules(kind);
  const claim = claimRules(kind);
  const [w, h] = rules.footprint;
  const name = rules.label.toLowerCase();
  const zoneName = ZONE_LABELS[rules.zone].toLowerCase();
  let landWords = `clear ${zoneName} land`;
  if (claim.tileName === 'forest') {
    landWords = `${zoneName} forest`;
  }
  const totals = runningTotals(view, rules.use, rules.standsInForest);
  const patches = claimPatches(view, claim);
  const reach = reachFor(town, rules);
  const centreX = view.centre.x + 0.5;
  const centreY = view.centre.y + 0.5;
  let best = null;
  let largest = null;
  let unpowered = null;
  let unwatered = null;
  let anyYard = false;
  for (let y = 0; y + h <= view.height; y++) {
    for (let x = 0; x + w <= view.width; x++) {
      if (!blockFits(totals, x, y, w, h, rules.needsFreshWater)) continue;
      anyYard = true;
      const reach = yardReach(view, patches, x, y, w, h);
      if (!largest || reach.tiles > largest.tiles) {
        largest = { tiles: reach.tiles, x, y, patches: reach.patches };
      }
      if (reach.tiles < claim.min) continue;
      if (reach && reach.power && !powerReaches(view, reach.power, x, y, w, h)) {
        if (!unpowered) unpowered = { x, y };
        continue;
      }
      if (reach && reach.water && !waterReaches(reach.water, x, y, w, h)) {
        if (!unwatered) unwatered = { x, y };
        continue;
      }
      const tiles = Math.min(reach.tiles, claim.max);
      const across = x + w / 2 - centreX;
      const down = y + h / 2 - centreY;
      const distance = Math.sqrt(across * across + down * down);
      if (!best || tiles > best.tiles || (tiles === best.tiles && distance < best.distance)) {
        best = { tiles, x, y, distance, patches: reach.patches };
      }
    }
  }
  if (best) {
    return {
      fits: true, place: { x: best.x, y: best.y, w, h }, largest: null, claimTiles: best.tiles,
      patch: patchBox(patches, best.patches, best.x, best.y, w, h), text: `fits ${withArticle(name, true)} (${best.tiles} tiles)`,
    };
  }
  if (unwatered) {
    return {
      fits: false, place: { x: unwatered.x, y: unwatered.y, w, h }, largest: null, unwatered: true,
      text: `${withArticle(name)} ${UNWATERED_TEXT}`,
    };
  }
  if (unpowered) {
    return {
      fits: false, place: { x: unpowered.x, y: unpowered.y, w, h }, largest: null, unpowered: true,
      text: `${withArticle(name)} ${UNPOWERED_TEXT}`,
    };
  }
  if (!anyYard) {
    const lead = `${withArticle(name)} needs a ${w}×${h} yard of ${zoneName} land beside a road, with ${claim.min} joined tiles ` +
      `of ${landWords} beside it`;
    return noLotAnswer(view, rules, totals, lead);
  }
  let text = `${withArticle(name)} needs ${claim.min} joined tiles of ${landWords} beside its yard; `;
  const counts = freeZoneTiles(view, rules.use);
  if (largest.tiles > 0) {
    text += `the largest patch has ${largest.tiles}`;
  } else if (claim.tileName === 'forest' && counts.forest === 0) {
    text += `none of yours is forest: zone the woods beside a road ${zoneName}`;
  } else {
    text += `none is free beside a place for its ${w}×${h} yard`;
  }
  if (claim.tileName === 'land' && counts.forest > counts.land) {
    text += `. Your ${zoneName} zone is mostly forest; ${withArticle(name, true)} needs clear land`;
  }
  const box = patchBox(patches, largest.patches, largest.x, largest.y, w, h);
  return { fits: false, place: box, largest: { tiles: largest.tiles, x: largest.x, y: largest.y }, patch: box, text };
}

/**
 * The zoned tiles no new building could use: a free zoned tile (not a road, not under a building, not claimed) is
 * flagged when no good lot of any kind of building its land takes covers it (for a farm or logging camp: no yard, and no
 * patch of land a yard with enough land would claim). For each kind, every good lot's tiles are marked through a 2D
 * running total of the lots' corners, so the whole map takes one pass a kind.
 *
 * @param {object} map - the map (or a view of it)
 * @returns {{flags: Uint8Array, count: number}} one flag a tile (1 where nothing could use it), and how many
 */
export function unusableZonedTiles(map) {
  const width = map.width;
  const height = map.height;
  const usable = new Uint8Array(width * height);
  const byZone = kindsByZone();
  for (const zone in byZone) {
    for (const kind of byZone[zone]) {
      if (claimRules(kind)) {
        markClaimUsable(map, lotRules(kind), claimRules(kind), usable);
      } else {
        markUsable(map, lotRules(kind), usable);
      }
    }
  }
  const flags = new Uint8Array(width * height);
  let count = 0;
  for (let index = 0; index < width * height; index++) {
    if (map.zones[index] === 0 || map.tiles[index] === TILES.road || map.buildingIds[index] !== null) continue;
    // land a farm or logging camp works is in use, not unusable
    if (claimAt(map, index) !== null) continue;
    if (!usable[index]) {
      flags[index] = 1;
      count++;
    }
  }
  return { flags, count };
}

/**
 * Marks every tile some good lot of one kind would cover: a +1/−1 at each lot's corners in a difference grid, then a 2D
 * running total over it.
 *
 * @param {object} map - the map
 * @param {object} rules - the kind's lot rules (lotRules)
 * @param {Uint8Array} usable - one flag a tile; set to 1 where a lot of this kind could stand
 * @returns {void}
 */
function markUsable(map, rules, usable) {
  const width = map.width;
  const height = map.height;
  const [w, h] = rules.footprint;
  const totals = runningTotals(map, rules.use, rules.standsInForest);
  const stride = width + 1;
  const corners = new Int32Array(stride * (height + 1));
  let any = false;
  for (let y = 0; y + h <= height; y++) {
    for (let x = 0; x + w <= width; x++) {
      if (!blockFits(totals, x, y, w, h, rules.needsFreshWater)) continue;
      any = true;
      corners[y * stride + x] += 1;
      corners[y * stride + x + w] -= 1;
      corners[(y + h) * stride + x] -= 1;
      corners[(y + h) * stride + x + w] += 1;
    }
  }
  if (!any) return;
  const covered = new Int32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let inRow = 0;
    for (let x = 0; x < width; x++) {
      inRow += corners[y * stride + x];
      covered[(y + 1) * stride + (x + 1)] = covered[y * stride + (x + 1)] + inRow;
      if (covered[(y + 1) * stride + (x + 1)] > 0) {
        usable[y * width + x] = 1;
      }
    }
  }
}

/**
 * Marks every tile a new farm or logging camp could use (stage 3g): the yards of every place a yard fits with at least
 * minClaimTiles joined to it, and every tile of the patches such yards would claim.
 *
 * @param {object} map - the map
 * @param {object} rules - the kind's lot rules (lotRules)
 * @param {object} claim - its claim rules (claims.js claimRules)
 * @param {Uint8Array} usable - one flag a tile; set to 1 where it could be used
 * @returns {void}
 */
function markClaimUsable(map, rules, claim, usable) {
  const width = map.width;
  const height = map.height;
  const [w, h] = rules.footprint;
  const totals = runningTotals(map, rules.use, rules.standsInForest);
  const patches = claimPatches(map, claim);
  const reachedPatches = new Set();
  for (let y = 0; y + h <= height; y++) {
    for (let x = 0; x + w <= width; x++) {
      if (!blockFits(totals, x, y, w, h, rules.needsFreshWater)) continue;
      const reach = yardReach(map, patches, x, y, w, h);
      if (reach.tiles < claim.min) continue;
      for (let yardY = y; yardY < y + h; yardY++) {
        for (let yardX = x; yardX < x + w; yardX++) {
          usable[yardY * width + yardX] = 1;
        }
      }
      for (const patch of reach.patches) {
        reachedPatches.add(patch);
      }
    }
  }
  if (!reachedPatches.size) return;
  for (let index = 0; index < width * height; index++) {
    if (reachedPatches.has(patches.patchOf[index])) {
      usable[index] = 1;
    }
  }
}
