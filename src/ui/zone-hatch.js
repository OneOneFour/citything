// zone-hatch.js: Zoned land no new building could use (stage 3e, replacing stage 3b's distance-from-a-road rule). A
// free zoned tile (not a road, not under a building) is flagged when no good lot of any kind of building it allows (its
// zone, and the conditions painted on it) covers it (engine fit.js unusableZonedTiles, the same fit check the town uses to open businesses): too far from a
// road, in a patch too small for anything of that zone, forest where only clear land will do, or water.
// The flags are worked out once for each change of the roads (map.roadsVersion), of the buildings (map.layoutVersion),
// of the zones (noteZonesPainted) or of the town, not every frame. The map draws them as a red hatch (map.js
// drawUnusableHatch) while the zone tool is open or the zones overlay is on, and the zone tool and the overlay's key
// count them.

import { unusableZonedTiles } from '../engine/index.js';
import { app } from './state.js';

const hatch = {
  /** how many times zones have been painted in the page (the zone tool calls noteZonesPainted) */
  paints: 0,
  /** what the flags were worked out for: the town, its roads' and buildings' versions and the paint count */
  forTown: null,
  forRoadsVersion: -1,
  forLayoutVersion: -1,
  forPaints: -1,
  /** one number a tile, row by row: 1 where zoned land can't be used, else 0 */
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
  hatch.paints++;
}

/**
 * How many times land has been painted in the page, for what else is kept until the next time (the zone tool's ghost).
 *
 * @returns {number} the count
 */
export function timesPainted() {
  return hatch.paints;
}

/**
 * Works the flags out again if the town, its roads, its buildings or its zones changed since last time.
 *
 * @returns {void}
 */
function refreshFlags() {
  const town = app.town;
  const map = town.map;
  const same = hatch.forTown === town && hatch.forRoadsVersion === map.roadsVersion &&
    hatch.forLayoutVersion === map.layoutVersion && hatch.forPaints === hatch.paints;
  if (same) {
    return;
  }
  hatch.forTown = town;
  hatch.forRoadsVersion = map.roadsVersion;
  hatch.forLayoutVersion = map.layoutVersion;
  hatch.forPaints = hatch.paints;
  const found = unusableZonedTiles(map);
  hatch.flags = found.flags;
  hatch.count = found.count;
}

/**
 * How many free zoned tiles no new building of their zone could use.
 *
 * @returns {number} the tiles (0 with no town)
 */
export function unusableCount() {
  if (!app.town) {
    return 0;
  }
  refreshFlags();
  return hatch.count;
}

/**
 * The flags, one a tile: 1 where zoned land can't be used by any building of its zone.
 *
 * @returns {Uint8Array|null} the flags, row by row (shared; don't edit), or null with no town
 */
export function unusableFlags() {
  if (!app.town) {
    return null;
  }
  refreshFlags();
  return hatch.flags;
}

/**
 * The zone tool's line about zoned land that can't be used: '' when there is none.
 *
 * @returns {string} the sentence
 */
export function unusableText() {
  const count = unusableCount();
  if (!count) {
    return '';
  }
  let tiles = `${count} zoned tiles`;
  if (count === 1) {
    tiles = '1 zoned tile';
  }
  return `${tiles} can’t be built on yet: nothing they allow fits there beside a road (hatched red).`;
}
