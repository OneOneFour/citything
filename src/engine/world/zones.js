// zones.js: The zone painted on each tile of the map: none, residential, commercial, industrial or agricultural. The
// player paints zones (a live tool: it takes effect at once and costs nothing), and the simulation builds on them: a new
// building's whole lot must lie on tiles of its own zone (each building file names its "zone"). Zones are kept beside
// the tile codes in the map, one small number per tile (map.zones), and a zone stays on its tile whatever is built
// there, so a road laid over zoned land and later removed gives the zone back.

/** The zones, as the small whole numbers stored in town.map.zones. */
export const ZONES = { none: 0, residential: 1, commercial: 2, industrial: 3, agricultural: 4 };

/** Each zone code's name: ZONE_NAMES[ZONES.commercial] is 'commercial'. */
export const ZONE_NAMES = ['none', 'residential', 'commercial', 'industrial', 'agricultural'];

/** Each zone's label for the page, by its name. */
export const ZONE_LABELS = {
  none: 'No zone', residential: 'Residential', commercial: 'Commercial', industrial: 'Industrial',
  agricultural: 'Agricultural',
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
 * Paints one tile a zone (or clears it, with 'none').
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
 * Whether every tile of a rectangle is in one zone.
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string} name - the zone's name
 * @returns {boolean} true if all of it is that zone
 */
export function wholeLotInZone(map, left, top, w, h, name) {
  const code = zoneCode(name);
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
        return false;
      }
      if (map.zones[y * map.width + x] !== code) {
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
