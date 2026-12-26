// zones.js: What the player has painted on the land: its ZONE, what the land is for (none, residential, commercial,
// industrial or agricultural), and any CONDITIONS on it (stage 5c: density, mixed use; config/zoning.jsonc). Painting
// takes effect at once and costs nothing, and the simulation builds on the land.
//
// ONE RULE: a building goes up only where every tile of its lot allows its use (the zone its file names; a condition can
// add uses to a zone) and meets every condition painted on it (a density: the building's file says how dense it is).
// landCheck answers it for one tile, and every question about where something fits goes through it (fit.js).
//
// Zones and conditions are kept beside the tile codes in the map: one small number a tile for the zone (map.zones), and
// one whole number a tile for the conditions (map.conditions, a bit for each condition in the config's order). They stay
// on a tile whatever is built there, so a road laid over zoned land and later removed gives the zone back. They change
// only what is built next, never what stands.
//
// THE WIRES STAY (stage 3f, owner 19 Dec 2026). When a building closes for good or is demolished, the wires stay in the
// ground: its lot is marked in map.wires (one flag a tile), and a wired tile that is still zoned carries power cover
// like a building (world/coverage.js), so a closure alone can't split a grid. Unzoning the tile, or laying a road on
// it, takes its wire up.

import { CONDITIONS } from '../core/config.js';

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
 * The bit that stands for a condition in a tile's whole number (map.conditions).
 *
 * @param {string} key - the condition's key in zoning.jsonc, e.g. 'lowDensity'
 * @returns {number} its bit
 */
function conditionBit(key) {
  const place = CONDITIONS.findIndex(condition => condition.key === key);
  if (place < 0) {
    throw new Error(`"${key}" isn't a condition; use one of ${CONDITIONS.map(condition => condition.key).join(', ')}`);
  }
  return 2 ** place;
}

/**
 * The conditions a tile's whole number stands for.
 *
 * @param {number} painted - the tile's number (map.conditions)
 * @returns {Array<object>} their entries in zoning.jsonc
 */
function conditionsIn(painted) {
  return CONDITIONS.filter(condition => (painted & conditionBit(condition.key)) !== 0);
}

/**
 * Whether land of a zone with some conditions takes a building (the one rule: see the top of this file).
 *
 * @param {string} zone - the land's zone
 * @param {Array<object>} conditions - the conditions on it (entries of zoning.jsonc)
 * @param {{zone: string, density: (string|undefined), paintedForIt: (boolean|undefined)}} use - what the building is:
 *   its file's zone and density; paintedForIt: true asks for land painted with the building's own density
 * @returns {boolean} true if it may go there
 */
function landTakes(zone, conditions, use) {
  const uses = [zone];
  for (const condition of conditions) {
    if (condition.alsoAllows && condition.alsoAllows[zone]) {
      uses.push(...condition.alsoAllows[zone]);
    }
  }
  if (!uses.includes(use.zone)) {
    return false;
  }
  const densities = conditions.filter(condition => condition.density !== undefined);
  if (use.paintedForIt && !densities.length) {
    return false;
  }
  return densities.every(condition => condition.density === use.density);
}

/**
 * The check of one tile after another for one building: does the land there allow its use and meet its conditions?
 *
 * @param {string|{zone: string, density: (string|undefined), paintedForIt: (boolean|undefined)}} use - the building's
 *   zone and density (fit.js lotRules gives a kind's), or a zone's name alone: a building of no stated density, which
 *   meets no density painted
 * @returns {function(object, number): boolean} given a map and a tile's index (y × width + x), whether it may go there
 */
export function landCheck(use) {
  const wanted = typeof use === 'string' ? { zone: use } : use;
  zoneCode(wanted.zone);
  // each mix of zone and conditions is worked out once
  const answers = new Map();
  return function (map, index) {
    const painted = map.conditions ? map.conditions[index] : 0;
    const mix = painted * ZONE_NAMES.length + map.zones[index];
    let answer = answers.get(mix);
    if (answer === undefined) {
      answer = landTakes(ZONE_NAMES[map.zones[index]], conditionsIn(painted), wanted);
      answers.set(mix, answer);
    }
    return answer;
  };
}

/**
 * Gives a map its zone layer, every tile unzoned, and its layer of conditions, none painted, if it has none yet.
 *
 * @param {TownMap} map - the town's map
 * @returns {void}
 */
export function addZoneLayer(map) {
  if (!map.zones) {
    map.zones = new Uint8Array(map.width * map.height);
  }
  if (!map.conditions) {
    map.conditions = new Uint32Array(map.width * map.height);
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
 * The conditions painted on a tile, by key. Off the map has none.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {Array<string>} their keys, in the config's order
 */
export function conditionsAt(map, x, y) {
  if (!map.conditions || x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return [];
  }
  return conditionsIn(map.conditions[y * map.width + x]).map(condition => condition.key);
}

/**
 * Paints a rectangle of tiles with a condition. Land of a zone the condition can't be painted on (its "on") is left as
 * it is, and so are the parts off the map.
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string} key - the condition's key
 * @returns {number} how many tiles changed
 */
export function paintCondition(map, left, top, w, h, key) {
  const bit = conditionBit(key);
  const condition = CONDITIONS.find(entry => entry.key === key);
  let changed = 0;
  for (let y = Math.max(0, top); y < Math.min(map.height, top + h); y++) {
    for (let x = Math.max(0, left); x < Math.min(map.width, left + w); x++) {
      const index = y * map.width + x;
      const already = (map.conditions[index] & bit) !== 0;
      if (!already && condition.on.includes(ZONE_NAMES[map.zones[index]])) {
        map.conditions[index] += bit;
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Takes every condition off a rectangle of tiles; its zones stay. The parts off the map are left out.
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {number} how many tiles changed
 */
export function clearConditions(map, left, top, w, h) {
  let changed = 0;
  for (let y = Math.max(0, top); y < Math.min(map.height, top + h); y++) {
    for (let x = Math.max(0, left); x < Math.min(map.width, left + w); x++) {
      const index = y * map.width + x;
      if (map.conditions[index] !== 0) {
        map.conditions[index] = 0;
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Takes off a tile the conditions its zone can't have (all of them, when it has no zone).
 *
 * @param {TownMap} map - the map
 * @param {number} index - the tile's index (y × width + x)
 * @returns {void}
 */
function dropConditionsOffZone(map, index) {
  if (!map.conditions || map.conditions[index] === 0) {
    return;
  }
  const zone = ZONE_NAMES[map.zones[index]];
  for (const condition of conditionsIn(map.conditions[index])) {
    if (!condition.on.includes(zone)) {
      map.conditions[index] -= conditionBit(condition.key);
    }
  }
}

/**
 * Paints one tile a zone (or clears it, with 'none'). The conditions on it that the new zone can't have come off (all of
 * them, when it is cleared). Clearing a tile's zone takes up its wire, if it has one, and then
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
  dropConditionsOffZone(map, index);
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
 * Whether every tile of a rectangle takes a building: allows its use and meets its conditions (landCheck).
 *
 * @param {TownMap} map - the town's map
 * @param {number} left - the column of its top-left tile
 * @param {number} top - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string|object} use - what landCheck takes: a kind's zone and density, or a zone's name alone
 * @returns {boolean} true if all of it does
 */
export function wholeLotTakes(map, left, top, w, h, use) {
  const takes = landCheck(use);
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
        return false;
      }
      if (!takes(map, y * map.width + x)) {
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

/**
 * How many tiles of the map have each condition painted on them.
 *
 * @param {TownMap} map - the town's map
 * @returns {Object<string, number>} tiles by condition key
 */
export function conditionCounts(map) {
  const counts = {};
  for (const condition of CONDITIONS) {
    const bit = conditionBit(condition.key);
    counts[condition.key] = 0;
    for (let index = 0; index < map.conditions.length; index++) {
      if ((map.conditions[index] & bit) !== 0) {
        counts[condition.key]++;
      }
    }
  }
  return counts;
}
