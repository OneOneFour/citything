// space.js: The town on a map. The map is a grid of tiles, about 10 m each: land, road, water or forest, each with a
// zone (zones.js). Every business and home stands on a LOT, a rectangle of land tiles the size of its footprint
// (economy.jsonc), with at least one tile of its edge next to a road. The starting towns' lots are laid out by hand in
// town.jsonc; a new building takes the free lot of its zone nearest the town centre (findLot).

import { BUSINESS_TYPES, CIVIC_TYPES, HOME_TYPES } from '../core/config.js';
import { businesses, cachedQuery, residences } from '../core/queries.js';
import { addWireLayer, addZoneLayer, paintZone, takeUpWire, wholeLotInZone, wireLot, zoneCode } from './zones.js';
import { addClaimLayer, claimAt, releaseClaim, releaseClaimTile } from './claims.js';
import { clearRoadKind, roadKindAt, setJunctionControl } from './road-kinds.js';

/**
 * The town's map, made by createMap() from the town's "map" in town.jsonc.
 *
 * @typedef {object} TownMap
 * @property {number} width - tiles across
 * @property {number} height - tiles down
 * @property {Uint8Array} tiles - each tile's kind (a TILES code), row by row: tile (x, y) is tiles[y * width + x]
 * @property {Uint8Array} zones - each tile's zone (a ZONES code, zones.js), in the same order
 * @property {{x: number, y: number}} outside - the edge tile where the road to the outside world leaves the map
 * @property {{x: number, y: number}} centre - the town centre, which new buildings go as near to as they can
 * @property {Array<string|null>} buildingIds - the id of the building covering each tile (null for none), in the same
 *   order as tiles: the lookup grid behind buildingAt()
 * @property {number} roadsVersion - goes up by one whenever a road is laid or removed
 * @property {Array<string|null>} claims - the id of the farm or logging camp claiming each tile (null for none), in
 *   the same order (claims.js; not saved: rebuilt from the businesses' lists)
 * @property {number} claimsVersion - goes up by one whenever a claim changes
 */

/**
 * A building's place on the map: its top-left tile and its footprint.
 *
 * @typedef {object} Lot
 * @property {number} x - the column of its top-left tile
 * @property {number} y - the row of its top-left tile
 * @property {number} w - tiles across
 * @property {number} h - tiles down
 */

/** The kinds of tile, as the small whole numbers stored in town.map.tiles. */
export const TILES = { land: 0, road: 1, water: 2, forest: 3 };

/** Each tile code's name: TILE_NAMES[TILES.road] is 'road'. */
export const TILE_NAMES = ['land', 'road', 'water', 'forest'];

/**
 * Whether a tile is on the map.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true if it is on the map
 */
export function isOnMap(map, x, y) {
  return x >= 0 && y >= 0 && x < map.width && y < map.height;
}

/**
 * The code (TILES) of the tile at a position. Off the map counts as water.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} the tile's code
 */
export function tileCodeAt(map, x, y) {
  if (!isOnMap(map, x, y)) {
    return TILES.water;
  }
  return map.tiles[y * map.width + x];
}

/**
 * The kind of tile at a position: 'land', 'road', 'water' or 'forest'. Off the map counts as water.
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string} the tile's kind
 */
export function tileAt(town, x, y) {
  return TILE_NAMES[tileCodeAt(town.map, x, y)];
}

/**
 * Checks that a position from town.jsonc is a pair of whole numbers.
 *
 * @param {*} position - the position as written
 * @param {number} length - how many numbers it should have (2 for a tile, 4 for a rectangle or road)
 * @param {string} where - what it is, for the error message
 * @returns {void}
 */
function checkWholeNumbers(position, length, where) {
  const rightLength = Array.isArray(position) && position.length === length;
  if (!rightLength || !position.every(Number.isInteger)) {
    throw new Error(`${where}: expected ${length} whole numbers, got ${JSON.stringify(position)}`);
  }
}

/**
 * Paints a rectangle of tiles one kind (water or forest).
 *
 * @param {TownMap} map - the map being built
 * @param {number[]} rectangle - [x, y, w, h]: its top-left tile and size
 * @param {number} code - the kind of tile to paint (TILES)
 * @param {string} where - what it is, for error messages
 * @returns {void}
 */
function paintRectangle(map, rectangle, code, where) {
  checkWholeNumbers(rectangle, 4, where);
  const [left, top, w, h] = rectangle;
  const fits = w >= 1 && h >= 1 && isOnMap(map, left, top) && isOnMap(map, left + w - 1, top + h - 1);
  if (!fits) {
    throw new Error(`${where}: [${rectangle.join(', ')}] doesn't fit on the ${map.width}×${map.height} map`);
  }
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      map.tiles[y * map.width + x] = code;
    }
  }
}

/**
 * Paints a straight road, one tile wide, from one tile to another (both included). A road over water is a bridge.
 *
 * @param {TownMap} map - the map being built
 * @param {number[]} segment - [x1, y1, x2, y2]: its two ends, in a line across or down
 * @param {string} where - what it is, for error messages
 * @returns {void}
 */
function paintRoad(map, segment, where) {
  checkWholeNumbers(segment, 4, where);
  const [x1, y1, x2, y2] = segment;
  if (x1 !== x2 && y1 !== y2) {
    throw new Error(`${where}: [${segment.join(', ')}] isn't straight; a road runs either across or down`);
  }
  if (!isOnMap(map, x1, y1) || !isOnMap(map, x2, y2)) {
    throw new Error(`${where}: [${segment.join(', ')}] runs off the ${map.width}×${map.height} map`);
  }
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  const changed = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      map.tiles[y * map.width + x] = TILES.road;
      changed.push({ x, y });
    }
  }
  roadsChanged(map, changed);
}

/**
 * Notes that a map's layout changed (a building placed or cleared, a pylon laid or taken up), so its power grids
 * (coverage.js) are worked out again the next time they're asked for.
 *
 * @param {TownMap} map - the map
 * @returns {void}
 */
export function layoutChanged(map) {
  map.layoutVersion = (map.layoutVersion || 0) + 1;
}

/**
 * Notes that a map's roads changed, so the road graph (roadgraph.js) is rebuilt around the changed tiles the next time
 * it is asked for, and every cached route and entrance is worked out afresh. Anything that lays or removes a road
 * calls it.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<{x: number, y: number}>} [tiles] - the tiles that changed (without them, the whole graph is rebuilt)
 * @returns {void}
 */
export function roadsChanged(map, tiles) {
  map.roadsVersion++;
  const graph = map.roadGraph;
  if (!graph) {
    return;
  }
  if (!tiles) {
    map.roadGraph = null;
    return;
  }
  for (const tile of tiles) {
    graph.pendingTiles.push({ x: tile.x, y: tile.y });
  }
}

/**
 * Why a road can't be laid on a tile, or null if it can: the tile must be on the map, not a road already, not water
 * (no bridges yet: road types come in stage 5) and not under a building. A road through forest clears it.
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string|null} what's wrong, in plain words, or null if a road can go there
 */
export function addRoadProblem(town, x, y) {
  const map = town.map;
  if (!isOnMap(map, x, y)) {
    return 'off the map';
  }
  const code = tileCodeAt(map, x, y);
  if (code === TILES.road) {
    return 'already a road';
  }
  if (code === TILES.water) {
    return 'water (no bridges yet)';
  }
  const id = map.buildingIds[y * map.width + x];
  if (id !== null) {
    const other = town.byId[id];
    return `${other ? other.name : 'something drafted'} stands there`;
  }
  return null;
}

/**
 * Why a road tile can't be removed, or null if it can: it must be a road, and not the road out at the edge of the map
 * (the town's way to the outside world).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string|null} what's wrong, in plain words, or null if it can be removed
 */
export function removeRoadProblem(town, x, y) {
  const map = town.map;
  if (tileCodeAt(map, x, y) !== TILES.road || !isOnMap(map, x, y)) {
    return 'not a road';
  }
  if (x === map.outside.x && y === map.outside.y) {
    return 'the road out of town can\'t be removed';
  }
  return null;
}

/**
 * How many road tiles the map has (for their upkeep).
 *
 * @param {TownMap} map - the town's map
 * @returns {number} road tiles
 */
export function countRoadTiles(map) {
  let count = 0;
  for (let index = 0; index < map.tiles.length; index++) {
    if (map.tiles[index] === TILES.road) {
      count++;
    }
  }
  return count;
}

/**
 * Lays a road on a tile (see addRoadProblem) and has the road graph rebuilt around it. A wire left in the ground there is
 * taken up (zones.js), and a farm's or logging camp's claim on it released (claims.js).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {void}
 * @throws {Error} if a road can't go there
 */
export function buildRoad(town, x, y) {
  const problem = addRoadProblem(town, x, y);
  if (problem) {
    throw new Error(`No road at [${x}, ${y}]: ${problem}`);
  }
  town.map.tiles[y * town.map.width + x] = TILES.road;
  if (takeUpWire(town.map, x, y)) {
    layoutChanged(town.map);
  }
  // a road across a farm's fields takes the tile; the rest is re-spread at the farm's next review (claims.js)
  releaseClaimTile(town.map, x, y);
  roadsChanged(town.map, [{ x, y }]);
}

/**
 * Takes up the road on a tile, leaving land (its zone, if any, is still there), and has the road graph rebuilt around
 * it. A building whose lot no longer touches a road, or whose road no longer leads out of town, is cut off
 * (roadgraph.js isCutOff).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {void}
 * @throws {Error} if the tile can't be removed (see removeRoadProblem)
 */
export function removeRoad(town, x, y) {
  const problem = removeRoadProblem(town, x, y);
  if (problem) {
    throw new Error(`Can't remove the road at [${x}, ${y}]: ${problem}`);
  }
  town.map.tiles[y * town.map.width + x] = TILES.land;
  // its road type (a wide road's other tile goes back to a street) and any junction control go with it (stage 5)
  const hadKind = Boolean(roadKindAt(town.map, x, y));
  clearRoadKind(town.map, x, y);
  setJunctionControl(town.map, x, y, null);
  roadsChanged(town.map, hadKind ? null : [{ x, y }]);
}

/**
 * Builds a town's map from its "map" in town.jsonc: all land, then its water, forest and roads painted on in that
 * order, so a road over water is a bridge and a road through forest clears its way.
 *
 * @param {object} mapConfig - the town's map: size [width, height]; centre [x, y] (the middle of the map if not
 *   given); water and forest, lists of [x, y, w, h] rectangles; roads, a list of straight [x1, y1, x2, y2] segments;
 *   zones, lists of [x, y, w, h] rectangles by zone name (painted last); pylons, a list of [x, y] tiles (stage 3d:
 *   they carry power between areas apart); outside [x, y], the road's tile at the map's edge where it leaves for the
 *   outside world
 * @param {string} where - which town, for error messages
 * @returns {TownMap} the map, with no buildings on it yet
 */
export function createMap(mapConfig, where) {
  if (!mapConfig) {
    throw new Error(`${where}: every town needs a "map" (size, water, forest, roads and outside)`);
  }
  checkWholeNumbers(mapConfig.size, 2, `${where}, map size`);
  const [width, height] = mapConfig.size;
  const map = {
    width,
    height,
    tiles: new Uint8Array(width * height),
    outside: null,
    centre: { x: Math.floor(width / 2), y: Math.floor(height / 2) },
    buildingIds: new Array(width * height).fill(null),
    pylons: new Uint8Array(width * height),
    pipes: new Uint8Array(width * height),
    roadsVersion: 0,
    layoutVersion: 0,
    claimsVersion: 0,
  };
  addZoneLayer(map);
  addWireLayer(map);
  addClaimLayer(map);
  for (const rectangle of mapConfig.water || []) {
    paintRectangle(map, rectangle, TILES.water, `${where}, map water`);
  }
  for (const rectangle of mapConfig.forest || []) {
    paintRectangle(map, rectangle, TILES.forest, `${where}, map forest`);
  }
  for (const segment of mapConfig.roads || []) {
    paintRoad(map, segment, `${where}, map roads`);
  }
  for (const zoneName in mapConfig.zones || {}) {
    zoneCode(zoneName, `${where}, map zones`);
    for (const rectangle of mapConfig.zones[zoneName]) {
      checkWholeNumbers(rectangle, 4, `${where}, map zones, ${zoneName}`);
      paintZone(map, rectangle[0], rectangle[1], rectangle[2], rectangle[3], zoneName);
    }
  }

  for (const tile of mapConfig.pylons || []) {
    checkWholeNumbers(tile, 2, `${where}, map pylons`);
    if (!isOnMap(map, tile[0], tile[1]) || tileCodeAt(map, tile[0], tile[1]) === TILES.water) {
      throw new Error(`${where}: map pylon [${tile[0]}, ${tile[1]}] must be on the map, not on water`);
    }
    map.pylons[tile[1] * width + tile[0]] = 1;
  }

  checkWholeNumbers(mapConfig.outside, 2, `${where}, map outside`);
  const [outsideX, outsideY] = mapConfig.outside;
  const onEdge = outsideX === 0 || outsideY === 0 || outsideX === width - 1 || outsideY === height - 1;
  if (!isOnMap(map, outsideX, outsideY) || !onEdge || tileCodeAt(map, outsideX, outsideY) !== TILES.road) {
    throw new Error(`${where}: map outside [${outsideX}, ${outsideY}] must be a road tile on the edge of the map`);
  }
  map.outside = { x: outsideX, y: outsideY };

  if (mapConfig.centre) {
    checkWholeNumbers(mapConfig.centre, 2, `${where}, map centre`);
    const [centreX, centreY] = mapConfig.centre;
    if (!isOnMap(map, centreX, centreY)) {
      throw new Error(`${where}: map centre [${centreX}, ${centreY}] isn't on the map`);
    }
    map.centre = { x: centreX, y: centreY };
  }
  return map;
}

/**
 * A building's footprint: [width, height] in tiles, from its entry in the business catalogue or its home type.
 *
 * @param {Business|Home} node - a business or home
 * @returns {number[]} [w, h]
 */
export function footprintOf(node) {
  if (node.kind === 'firm') {
    return BUSINESS_TYPES[node.type].footprint;
  }
  if (node.kind === 'residence') {
    return HOME_TYPES[node.homeType].footprint;
  }
  if (node.kind === 'civic') {
    return CIVIC_TYPES[node.type].footprint;
  }
  throw new Error(`Only businesses, homes and civic buildings have a footprint, not "${node.name}" (${node.kind})`);
}

/**
 * Whether a rectangle of tiles has a road next to it: any tile just outside one of its four sides (not diagonally off
 * a corner).
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the rectangle's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {boolean} true if a road touches it
 */
export function touchesRoad(map, left, top, w, h) {
  for (let x = left; x < left + w; x++) {
    if (tileCodeAt(map, x, top - 1) === TILES.road) {
      return true;
    }
    if (tileCodeAt(map, x, top + h) === TILES.road) {
      return true;
    }
  }
  for (let y = top; y < top + h; y++) {
    if (tileCodeAt(map, left - 1, y) === TILES.road) {
      return true;
    }
    if (tileCodeAt(map, left + w, y) === TILES.road) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a rectangle of tiles touches fresh water (stage 3d): a water tile on the map just outside one of its four
 * sides (not diagonally off a corner). The map's edge is not fresh water, though tileCodeAt counts off the map as water.
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the rectangle's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {boolean} true if the river or a lake touches it
 */
export function touchesFreshWater(map, left, top, w, h) {
  const beside = [];
  for (let x = left; x < left + w; x++) {
    beside.push([x, top - 1]);
    beside.push([x, top + h]);
  }
  for (let y = top; y < top + h; y++) {
    beside.push([left - 1, y]);
    beside.push([left + w, y]);
  }
  for (const [x, y] of beside) {
    if (isOnMap(map, x, y) && map.tiles[y * map.width + x] === TILES.water) {
      return true;
    }
  }
  return false;
}

/**
 * Why a building of a footprint can't stand with its top-left tile at a position, or null if it can: every tile must
 * be on the map, land (or forest, for a kind that stands in forest: a logging camp), free of other buildings and of
 * land a farm or logging camp claims (stage 3g), and (when
 * a zone is given) in that zone, a road must touch its edge, and (when it needs fresh water: a water works) the river
 * or a lake must touch it too. (fit.js answers the same for every place on the map at once.)
 *
 * @param {Town} town - the simulation state
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number[]} footprint - [w, h]
 * @param {string} [zone] - the zone every tile must be in (any zone if not given)
 * @param {boolean} [needsFreshWater] - true if the lot must touch fresh water (a building file's "needsFreshWater")
 * @param {boolean} [standsInForest] - true if its tiles may be forest (a building file's "standsInForest")
 * @returns {string|null} what's wrong, in plain words, or null if the lot is fine
 */
export function lotProblem(town, left, top, footprint, zone, needsFreshWater, standsInForest) {
  const map = town.map;
  const [w, h] = footprint;
  if (!isOnMap(map, left, top) || !isOnMap(map, left + w - 1, top + h - 1)) {
    return `a ${w}×${h} lot at [${left}, ${top}] runs off the ${map.width}×${map.height} map`;
  }
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      const index = y * map.width + x;
      const forestAllowed = standsInForest && map.tiles[index] === TILES.forest;
      if (map.tiles[index] !== TILES.land && !forestAllowed) {
        return `tile [${x}, ${y}] of its ${w}×${h} lot is ${TILE_NAMES[map.tiles[index]]}, not land`;
      }
      if (map.buildingIds[index] !== null) {
        const other = town.byId[map.buildingIds[index]];
        const otherName = other ? other.name : 'something drafted';
        return `its ${w}×${h} lot overlaps ${otherName} at [${x}, ${y}]`;
      }
      const claimedBy = claimAt(map, index);
      if (claimedBy !== null) {
        const owner = town.byId ? town.byId[claimedBy] : null;
        return `its ${w}×${h} lot overlaps ${owner ? owner.name : 'a farm'}'s land at [${x}, ${y}]`;
      }
    }
  }
  if (zone && !wholeLotInZone(map, left, top, w, h, zone)) {
    return `its ${w}×${h} lot at [${left}, ${top}] isn't all zoned ${Array.isArray(zone) ? zone.join(' or ') : zone}`;
  }
  if (!touchesRoad(map, left, top, w, h)) {
    return `no road touches its ${w}×${h} lot at [${left}, ${top}]`;
  }
  if (needsFreshWater && !touchesFreshWater(map, left, top, w, h)) {
    return `its ${w}×${h} lot at [${left}, ${top}] is not beside the river or a lake`;
  }
  return null;
}

/**
 * Puts a business or home on its lot: sets node.lot and marks its tiles in the lookup grid.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} node - the building
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @returns {void}
 * @throws {Error} if the lot isn't free land touching a road (see lotProblem)
 */
export function placeBuilding(town, node, left, top) {
  const footprint = footprintOf(node);
  const typeEntry = BUSINESS_TYPES[node.type];
  const standsInForest = Boolean(node.kind === 'firm' && typeEntry && typeEntry.standsInForest);
  const problem = lotProblem(town, left, top, footprint, undefined, false, standsInForest);
  if (problem) {
    throw new Error(`${node.name} can't stand there: ${problem}`);
  }
  const [w, h] = footprint;
  node.lot = { x: left, y: top, w, h };
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      town.map.buildingIds[y * town.map.width + x] = node.id;
    }
  }
  layoutChanged(town.map);
}

/**
 * Frees a building's lot in the lookup grid, for a business that has gone for good or a building demolished. It keeps
 * node.lot, for the record. The wires stay: the lot is marked in map.wires (zones.js wireLot), so it keeps carrying power
 * cover while its tiles are zoned. A farm's or logging camp's claimed land is released (it carried no wires).
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} node - the building
 * @returns {void}
 */
export function clearLot(town, node) {
  const lot = node.lot;
  if (!lot) {
    return;
  }
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    for (let x = lot.x; x < lot.x + lot.w; x++) {
      const index = y * town.map.width + x;
      if (town.map.buildingIds[index] === node.id) {
        town.map.buildingIds[index] = null;
      }
    }
  }
  // the wires stay in the ground: the lot carries power cover while it is still zoned (stage 3f); claimed land
  // around a yard never carried wires, so only the yard keeps them
  wireLot(town.map, lot);
  // a farm's or logging camp's claim goes with it (claims.js)
  releaseClaim(town, node);
  layoutChanged(town.map);
}

/**
 * The business or home standing on a tile.
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {Business|Home|null} the building covering it, or null if there's none (or it's off the map)
 */
export function buildingAt(town, x, y) {
  if (!isOnMap(town.map, x, y)) {
    return null;
  }
  const id = town.map.buildingIds[y * town.map.width + x];
  if (id === null) {
    return null;
  }
  return town.byId[id];
}

/**
 * Every building on the map: businesses that haven't gone for good (open or closed), then homes.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Business|Home>} every node with a lot (shared; don't edit)
 */
export function buildings(town) {
  return cachedQuery(town, 'buildings', function () {
    return businesses(town).concat(residences(town));
  });
}

// how many tiles across the graph view stands for, when a new building is given a place in it from its lot
const GRAPH_SPAN_TILES = 60;

/**
 * Keeps a number within a range.
 *
 * @param {number} value - the number
 * @param {number} lowest - the smallest it may be
 * @param {number} highest - the largest it may be
 * @returns {number} the number, moved into the range if it was outside
 */
function within(value, lowest, highest) {
  return Math.min(highest, Math.max(lowest, value));
}

/**
 * A place in the graph view (x and y from 0 to 1) for a new building, from where its lot is on the map: the town
 * centre is the middle of the graph, and the graph is GRAPH_SPAN_TILES across. The edges are kept clear, and the right
 * edge for the outside world. (The starting buildings' places in the graph are set by hand in town.jsonc.)
 *
 * @param {Town} town - the simulation state
 * @param {number} left - the column of the lot's top-left tile
 * @param {number} top - the row of the lot's top-left tile
 * @param {number[]} footprint - [w, h]
 * @returns {{x: number, y: number}} its place in the graph view
 */
export function graphPosition(town, left, top, footprint) {
  const [w, h] = footprint;
  const across = (left + w / 2 - (town.map.centre.x + 0.5)) / GRAPH_SPAN_TILES;
  const down = (top + h / 2 - (town.map.centre.y + 0.5)) / GRAPH_SPAN_TILES;
  return { x: within(0.45 + across, 0.04, 0.86), y: within(0.5 + down, 0.06, 0.94) };
}
