// zone-reach.js: Zoned land no lot could ever use because no road is near enough (stage 3b; owner, 19 Dec 2026: "a
// zone that doesn't have a road next to it can be painted but should show an error"). A new building's lot must have
// a road beside one of its sides (engine space.js lotProblem), so a lot whose longest side is S tiles reaches at most
// S tiles from that road: the far edge of an S-deep lot is S tiles from the road beside its near edge. So a zoned land
// tile (not under a building) is flagged when no road tile lies within that reach of it, for the largest building
// any building type of its zone could put there, measured as the Chebyshev distance (a step across, down or
// diagonally each counts one; the tile next to a road is 1 away). With houses (1×1) and blocks of flats (3×3),
// residential land reaches 3 tiles from a road; farms (12×12), agricultural land 12.
// The flags are worked out once for each change of the roads (map.roadsVersion), of the zones (noteZonesPainted) or of
// the town, not every frame. The map draws them as a red hatch (map.js drawNoRoadHatch) while the zone tool is open
// or the zones overlay is on, and the zone tool and the overlay's key count them.

import { BUSINESS_TYPES, HOME_TYPES, TILES, ZONE_NAMES } from '../engine/index.js';
import { app } from './state.js';

const reach = {
  /** how many times zones have been painted in the page (the zone tool calls noteZonesPainted) */
  paints: 0,
  /** what the flags were worked out for: the town, its roads' version and the paint count */
  forTown: null,
  forRoadsVersion: -1,
  forPaints: -1,
  /** one number a tile, row by row: 1 where zoned land has no road near enough, else 0 */
  flags: null,
  /** how many tiles are flagged */
  count: 0,
};

/**
 * Notes that zones were painted, so the flags are worked out again the next time they are asked for.
 *
 * @returns {void}
 */
export function noteZonesPainted() {
  reach.paints++;
}

/**
 * How far from a road each zone's land can be used: the longest footprint side of any building type in that zone
 * (0 for a zone nothing is built on).
 *
 * @returns {Object<string, number>} tiles, by zone name
 */
export function reachByZone() {
  const reaches = {};
  for (const zone of ZONE_NAMES) {
    reaches[zone] = 0;
  }
  const types = Object.values(BUSINESS_TYPES).concat(Object.values(HOME_TYPES));
  for (const entry of types) {
    if (!entry.zone || !entry.footprint) {
      continue;
    }
    const longest = Math.max(entry.footprint[0], entry.footprint[1]);
    if (longest > reaches[entry.zone]) {
      reaches[entry.zone] = longest;
    }
  }
  return reaches;
}

/**
 * Each tile's Chebyshev distance to the nearest road, up to a limit: a search outward from every road tile at once,
 * one step in any of the eight directions at a time.
 *
 * @param {TownMap} map - the town's map
 * @param {number} limit - the farthest distance worth finding
 * @returns {Int16Array} the distance for each tile, row by row; -1 where no road is within the limit
 */
function roadDistances(map, limit) {
  const width = map.width;
  const height = map.height;
  const distances = new Int16Array(width * height);
  distances.fill(-1);
  let frontier = [];
  for (let index = 0; index < width * height; index++) {
    if (map.tiles[index] === TILES.road) {
      distances[index] = 0;
      frontier.push(index);
    }
  }
  for (let step = 1; step <= limit && frontier.length; step++) {
    const next = [];
    for (const index of frontier) {
      const x = index % width;
      const y = Math.floor(index / width);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            continue;
          }
          const neighbour = ny * width + nx;
          if (distances[neighbour] !== -1) {
            continue;
          }
          distances[neighbour] = step;
          next.push(neighbour);
        }
      }
    }
    frontier = next;
  }
  return distances;
}

/**
 * Works the flags out again if the town, its roads or its zones changed since last time.
 *
 * @returns {void}
 */
function refreshFlags() {
  const town = app.town;
  const map = town.map;
  if (reach.forTown === town && reach.forRoadsVersion === map.roadsVersion && reach.forPaints === reach.paints) {
    return;
  }
  reach.forTown = town;
  reach.forRoadsVersion = map.roadsVersion;
  reach.forPaints = reach.paints;
  const reaches = reachByZone();
  let farthest = 0;
  for (const zone of ZONE_NAMES) {
    farthest = Math.max(farthest, reaches[zone]);
  }
  const distances = roadDistances(map, farthest);
  const flags = new Uint8Array(map.width * map.height);
  let count = 0;
  for (let index = 0; index < map.width * map.height; index++) {
    const code = map.zones[index];
    if (!code || map.tiles[index] !== TILES.land || map.buildingIds[index] !== null) {
      continue;
    }
    const zoneReach = reaches[ZONE_NAMES[code]];
    if (!zoneReach) {
      continue;
    }
    const distance = distances[index];
    if (distance === -1 || distance > zoneReach) {
      flags[index] = 1;
      count++;
    }
  }
  reach.flags = flags;
  reach.count = count;
}

/**
 * How many zoned land tiles have no road near enough for any lot of their zone.
 *
 * @returns {number} the tiles (0 with no town)
 */
export function noRoadCount() {
  if (!app.town) {
    return 0;
  }
  refreshFlags();
  return reach.count;
}

/**
 * The flags, one a tile: 1 where zoned land has no road near enough for any lot of its zone.
 *
 * @returns {Uint8Array|null} the flags, row by row (shared; don't edit), or null with no town
 */
export function noRoadFlags() {
  if (!app.town) {
    return null;
  }
  refreshFlags();
  return reach.flags;
}

/**
 * The zone tool's line about zoned land with no road near enough: '' when there is none.
 *
 * @returns {string} the sentence
 */
export function noRoadText() {
  const count = noRoadCount();
  if (!count) {
    return '';
  }
  if (count === 1) {
    return '1 zoned tile has no road near enough to build on (hatched red on the map).';
  }
  return `${count} zoned tiles have no road near enough to build on (hatched red on the map).`;
}
