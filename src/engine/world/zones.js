// zones.js: The zone painted on each tile of the map: none, residential, low-density residential (houses only: stage
// 5b), commercial, industrial or agricultural. The
// player paints zones (a live tool: it takes effect at once and costs nothing), and the simulation builds on them: a new
// building's whole lot must lie on tiles of its own zone (each building file names its "zone", and any other it may go on, "alsoOn"). Zones are kept beside
// the tile codes in the map, one small number per tile (map.zones), and a zone stays on its tile whatever is built
// there, so a road laid over zoned land and later removed gives the zone back.
//
// THE WIRES STAY (stage 3f, owner 19 Dec 2026). When a building closes for good or is demolished, the wires stay in the
// ground: its lot is marked in map.wires (one flag a tile), and a wired tile that is still zoned carries power cover
// like a building (world/coverage.js), so a closure alone can't split a grid. Unzoning the tile, or laying a road on
// it, takes its wire up.

/** The zones, as the small whole numbers stored in town.map.zones. */
export const ZONES = { none: 0, residential: 1, commercial: 2, industrial: 3, agricultural: 4, lowDensity: 5 };

/** Each zone code's name: ZONE_NAMES[ZONES.commercial] is 'commercial'. */
export const ZONE_NAMES = ['none', 'residential', 'commercial', 'industrial', 'agricultural', 'lowDensity'];

/** Each zone's label for the page, by its name. */
export const ZONE_LABELS = {
  none: 'No zone', residential: 'Residential', commercial: 'Commercial', industrial: 'Industrial',
  agricultural: 'Agricultural', lowDensity: 'Low-density residential',
};

/**
 * The code (ZONES) of a zone's name, with a clear message for a name that isn't a zone.
 *
 * @param {string} name - 'none', 'residential', 'commercial', 'industrial' or 'agricultural'
 * @param {string} [where] - what named it, for the error message
 * @returns {number} the zone's code
 */
export function zoneCode(name, where) {
  if (!(name in ZONES)) {
    const prefix = where ? where + ': ' : '';
    throw new Error(`${prefix}"${name}" isn't a zone; use one of ${ZONE_NAMES.join(', ')}`);
  }
  return ZONES[name];
}

/**
 * The codes of the zones a building may stand on: one zone, or a list of them (a house goes on residential land and on
 * low-density residential land alike).
 *
 * @param {string|Array<string>} zones - a zone's name, or a list of names
 * @returns {Array<number>} their codes
 */
export function zoneCodes(zones) {
  const names = Array.isArray(zones) ? zones : [zones];
  return names.map(name => zoneCode(name));
}

/**
 * Gives a map its zone layer, every tile unzoned, if it has none yet.
 *
 * @param {TownMap} map - the town's map
 * @returns {void}
 */
export function addZoneLayer(map) {
  if (!map.zones) {
    map.zones = new Uint8Array(map.width * map.height);
  }
}

/**
 * Gives a map its wire layer, no tile wired, if it has none yet.
 *
 * @param {TownMap} map - the town's map
 * @returns {void}
 */
export function addWireLayer(map) {
  if (!map.wires) {
    map.wires = new Uint8Array(map.width * map.height);
  }
}

/**
 * Marks every tile of a lot as wired: the wires of a building that has gone stay in the ground.
 *
 * @param {TownMap} map - the map (the town's, or a draft's copy)
 * @param {{x: number, y: number, w: number, h: number}} lot - the lot
 * @returns {void}
 */
export function wireLot(map, lot) {
  addWireLayer(map);
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    for (let x = lot.x; x < lot.x + lot.w; x++) {
      map.wires[y * map.width + x] = 1;
    }
  }
}

/**
 * Takes up a tile's wire, if it has one.
 *
 * @param {TownMap} map - the map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true if there was one (the power grids must then be worked out again)
 */
export function takeUpWire(map, x, y) {
  const index = y * map.width + x;
  if (!map.wires || map.wires[index] !== 1) {
    return false;
  }
  map.wires[index] = 0;
  return true;
}

/**
 * Whether a tile carries power cover from wires left in the ground: wired and still zoned.
 *
 * @param {TownMap} map - the map
 * @param {number} index - the tile's index (y × width + x)
 * @returns {boolean} true if it does
 */
export function carriesWire(map, index) {
  return Boolean(map.wires && map.wires[index] === 1 && map.zones[index] !== ZONES.none);
}

/**
 * The zone of a tile, as its name. Off the map is 'none'.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string} the zone's name
 */
export function zoneAt(map, x, y) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return 'none';
  }
  return ZONE_NAMES[map.zones[y * map.width + x]];
}

/**
 * Paints one tile a zone (or clears it, with 'none'). Clearing a tile's zone takes up its wire, if it has one, and then
 * notes that the map's layout changed (as space.js layoutChanged does), so the power grids are worked out again. Any
 * change of zone releases a farm's or logging camp's claim on the tile (claims.js; the farm re-spreads at its review).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {string} name - the zone's name
 * @returns {boolean} true if the tile changed (false if it was already that zone, or is off the map)
 */
export function setZone(map, x, y, name) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return false;
  }
  const code = zoneCode(name);
  const index = y * map.width + x;
  if (map.zones[index] === code) {
    return false;
  }
  map.zones[index] = code;
  if (code === ZONES.none && takeUpWire(map, x, y)) {
    map.layoutVersion = (map.layoutVersion || 0) + 1;
  }
  // repainting a claimed tile's zone releases it (stage 3g: a farm claims only its own zone)
  if (map.claims && map.claims[index] !== null) {
    map.claims[index] = null;
    map.claimsVersion = (map.claimsVersion || 0) + 1;
  }
  return true;
}

/**
 * Paints a rectangle of tiles one zone (or clears it, with 'none'). The parts off the map are left out.
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string} name - the zone's name
 * @returns {number} how many tiles changed
 */
export function paintZone(map, left, top, w, h, name) {
  zoneCode(name);
  let changed = 0;
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      if (setZone(map, x, y, name)) {
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Whether every tile of a rectangle is in a zone (or in any of a list of them).
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string|Array<string>} name - the zone's name, or a list of names
 * @returns {boolean} true if all of it is
 */
export function wholeLotInZone(map, left, top, w, h, name) {
  const codes = zoneCodes(name);
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
        return false;
      }
      if (!codes.includes(map.zones[y * map.width + x])) {
        return false;
      }
    }
  }
  return true;
}

/**
 * How many tiles of the map are in each zone.
 *
 * @param {TownMap} map - the town's map
 * @returns {Object<string, number>} tiles by zone name
 */
export function zoneCounts(map) {
  const counts = {};
  for (const name of ZONE_NAMES) {
    counts[name] = 0;
  }
  for (let index = 0; index < map.zones.length; index++) {
    counts[ZONE_NAMES[map.zones[index]]]++;
  }
  return counts;
}
