// Zones: each tile has one zone, painting and clearing work, a starting town's buildings stand on their own zone, and a
// new building only goes on a lot that is wholly zoned for it (findLot by zone).
//   node tests/zones.js
import * as C from '../src/engine-node.js';

let failures = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * Rule: painting a zone sets it on every tile of the rectangle and nowhere else; clearing gives 'none' back; off the
 * map reads 'none'; a name that isn't a zone is refused.
 *
 * @returns {void}
 */
function checkPainting() {
  const town = C.createTown(5, 'riverside');
  const map = town.map;
  const before = C.zoneCounts(map);
  const changed = C.paintZone(map, 2, 2, 3, 2, 'commercial');
  check(changed === 6, `painting a 3×2 rectangle changed ${changed} tiles, not 6`);
  check(C.zoneAt(map, 2, 2) === 'commercial' && C.zoneAt(map, 4, 3) === 'commercial', 'the painted tiles are commercial');
  check(C.zoneAt(map, 5, 2) === 'none' && C.zoneAt(map, 2, 4) === 'none', 'the tiles next to the rectangle stayed unzoned');
  check(C.zoneCounts(map).commercial === before.commercial + 6, 'the commercial count went up by 6');
  check(C.paintZone(map, 2, 2, 3, 2, 'commercial') === 0, 'painting the same zone again changes nothing');
  C.paintZone(map, 2, 2, 3, 2, 'none');
  check(C.zoneAt(map, 3, 3) === 'none', 'clearing a zone gives none back');
  check(C.zoneAt(map, -1, 0) === 'none' && C.zoneAt(map, map.width, 0) === 'none', 'off the map reads none');
  let refused = false;
  try {
    C.paintZone(map, 0, 0, 1, 1, 'parkland');
  } catch (error) {
    refused = /isn't a zone/.test(error.message);
  }
  check(refused, 'a name that isn\'t a zone is refused with a plain message');
}

/**
 * Rule: every starting building of the test towns stands on tiles of its own zone (its building file's "zone").
 *
 * @returns {void}
 */
function checkStartingTowns() {
  for (const townKey of ['riverside', 'millbrook', 'tiny']) {
    const town = C.createTown(5, townKey);
    let wrong = 0;
    for (const node of C.buildings(town)) {
      const lot = node.lot;
      if (!C.wholeLotInZone(town.map, lot.x, lot.y, lot.w, lot.h, C.zoneOfBuilding(node))) {
        wrong++;
      }
    }
    check(wrong === 0, `${townKey}: ${wrong} starting buildings aren't on their own zone`);
  }
}

/**
 * Rule: findLot with a zone offers only a lot wholly in that zone (and touching a road); with no land of that zone, it
 * offers none; a building file's zone is what openBusiness uses.
 *
 * @returns {void}
 */
function checkFindLot() {
  const town = C.createTown(5, 'riverside');
  for (const type of Object.keys(C.BUSINESS_TYPES).concat(Object.keys(C.HOME_TYPES))) {
    let entry = C.BUSINESS_TYPES[type];
    if (!entry) {
      entry = C.HOME_TYPES[type];
    }
    // a business the town builds (the town water works) is placed in build mode, on any zone
    if (entry.builtByTown) continue;
    const [w, h] = entry.footprint;
    const spot = C.findLot(town, entry.footprint, entry.zone);
    check(spot !== null, `riverside: no ${entry.zone} lot for a ${type}`);
    if (!spot) continue;
    check(C.wholeLotInZone(town.map, spot.x, spot.y, w, h, entry.zone), `riverside: a ${type}'s lot isn't all ${entry.zone}`);
    check(C.lotProblem(town, spot.x, spot.y, entry.footprint, entry.zone) === null, `riverside: a ${type}'s lot has a problem`);
  }

  // clear every commercial tile: no lot for a café now, though land is free
  const map = town.map;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (C.zoneAt(map, x, y) === 'commercial') C.setZone(map, x, y, 'none');
    }
  }
  check(C.findLot(town, C.BUSINESS_TYPES.cafe.footprint, 'commercial') === null, 'with no commercial land, no lot for a café');
  check(C.findLot(town, C.BUSINESS_TYPES.cafe.footprint) !== null, 'without a zone asked for, any land will do (debug tools)');
  const opened = C.openBusiness(town, 'cafe', 'for the test', 'standard');
  check(opened === null, 'openBusiness opens no café with no commercial land');

  // zone a 2×2 by a road: the café goes exactly there
  C.paintZone(map, 43, 61, 2, 2, 'commercial');
  const cafe = C.openBusiness(town, 'cafe', 'for the test', 'standard');
  check(cafe && cafe.lot.x === 43 && cafe.lot.y === 61, 'a café opens on the one commercial lot');
}

/**
 * Rule: a non-square map (256×128) zones and finds lots across its whole width, nothing assuming 128 or a square.
 *
 * @returns {void}
 */
function checkWideMap() {
  const description = JSON.parse(JSON.stringify(C.STARTING_TOWNS.towns.riverside));
  description.map.size = [256, 128];
  description.map.roads = description.map.roads.concat([[128, 60, 250, 60], [200, 61, 200, 80]]);
  description.map.outside = [255, 60];
  description.map.roads[0] = [28, 60, 255, 60];
  // only this residential zone; the farms' and logging camp's land stays theirs (stage 3g)
  description.map.zones = { residential: [[201, 61, 6, 6]], agricultural: description.map.zones.agricultural };
  const town = C.createTown(5, description);
  check(town.map.zones.length === 256 * 128, 'the zone layer covers a 256×128 map');
  const spot = C.findLot(town, C.HOME_TYPES.house.footprint, 'residential');
  check(spot && spot.x >= 201 && spot.x <= 206, `a house goes on the zone past x 128 (got ${spot && spot.x})`);
}

checkPainting();
checkStartingTowns();
checkFindLot();
checkWideMap();

if (failures) {
  console.log(`${failures} zone checks failed`);
  process.exit(1);
}
console.log('OK: zones paint and clear, starting buildings stand on their own zone, and new buildings go only on land zoned for them (a 256×128 map too).');
