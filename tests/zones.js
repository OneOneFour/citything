// Zones: each tile has one zone, painting and clearing work, a starting town's buildings stand on their own zone, and a
// new building only goes on a lot that is wholly zoned for it (findLot by zone). Conditions painted on zoned land (density,
// mixed use: stage 5c) decide what goes up there, and developers follow them.
//   node tests/zones.js
import * as C from './engine-node.js';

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
  for (const townKey of ['riverside', 'millbrook']) {
    const town = C.createTown(5, townKey);
    let wrong = 0;
    for (const node of C.buildings(town)) {
      const lot = node.lot;
      if (!C.wholeLotTakes(town.map, lot.x, lot.y, lot.w, lot.h, C.zoneOfBuilding(node))) {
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
    check(C.wholeLotTakes(town.map, spot.x, spot.y, w, h, entry.zone), `riverside: a ${type}'s lot isn't all ${entry.zone}`);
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
  C.paintZone(map, 45, 61, 2, 2, 'commercial');
  const cafe = C.openBusiness(town, 'cafe', 'for the test', 'standard');
  check(cafe && cafe.lot.x === 45 && cafe.lot.y === 61, 'a café opens on the one commercial lot');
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

/**
 * An empty town with a street, no early game, and residential land along the street's north side.
 *
 * @returns {Town} the town
 */
function streetTown() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 60);
  C.paintZone(town.map, 41, 52, 20, 8, 'residential');
  return town;
}

/**
 * Checks which kinds of building fit somewhere in a town, of the homes and shops: exactly those expected.
 *
 * @param {Town} town - the town
 * @param {Array<string>} expected - the kinds that should fit
 * @param {string} where - the land, for messages
 * @returns {void}
 */
function checkWhatFits(town, expected, where) {
  const byZone = C.kindsByZone();
  for (const kind of byZone.residential.concat(byZone.commercial)) {
    const should = expected.includes(kind);
    check(C.fitFor(town, kind).fits === should, `${kind} ${should ? 'fits' : 'doesn\'t fit'} on ${where}`);
  }
}

/**
 * Rule (stage 5c): conditions are a layer of their own. They go only on land of a zone they can be painted on, any
 * number to a tile, and leave the zone as it is; repainting the zone keeps those the new zone can have, and taking the
 * zone off takes them all off.
 *
 * @returns {void}
 */
function checkPaintingConditions() {
  const map = streetTown().map;
  check(C.paintCondition(map, 40, 51, 4, 3, 'lowDensity') === 6, 'a condition goes only on the zoned tiles of its rectangle');
  check(C.paintCondition(map, 41, 52, 1, 1, 'lowDensity') === 0, 'painting it again changes nothing');
  C.paintCondition(map, 41, 52, 1, 1, 'highDensity');
  C.paintCondition(map, 41, 52, 1, 1, 'mixedUse');
  check(C.conditionsAt(map, 41, 52).join() === 'lowDensity,highDensity,mixedUse', 'a tile holds any number of conditions');
  check(C.zoneAt(map, 41, 52) === 'residential', 'its zone is as it was');
  check(C.conditionsAt(map, 40, 51).length === 0 && C.conditionsAt(map, -1, 0).length === 0, 'unzoned land and off the map have none');
  C.setZone(map, 41, 52, 'commercial');
  check(C.conditionsAt(map, 41, 52).length === 3, 'residential land made commercial keeps its conditions');
  C.setZone(map, 41, 52, 'industrial');
  check(C.conditionsAt(map, 41, 52).length === 0, 'made industrial, which can\'t have them, it loses them');
  check(C.paintCondition(map, 41, 52, 1, 1, 'lowDensity') === 0, 'and they can\'t be painted there');
  C.setZone(map, 42, 52, 'none');
  C.setZone(map, 42, 52, 'residential');
  check(C.conditionsAt(map, 42, 52).length === 0, 'taking the zone off takes the conditions off');
  check(C.clearConditions(map, 40, 51, 10, 10) === 4 && C.zoneAt(map, 43, 52) === 'residential', 'conditions come off with the zone left');
  let refused = false;
  try {
    C.paintCondition(map, 0, 0, 1, 1, 'noSuchCondition');
  } catch (error) {
    refused = true;
  }
  check(refused, 'a name that isn\'t a condition is refused');
}

/**
 * Rule (stage 5c): a building goes up only where its whole lot allows its use and meets every condition painted on it.
 * Low density takes houses, medium small flats, high blocks of flats; unpainted land any of them; two densities at once
 * nothing at all. Mixed use lets shops onto residential land and homes onto commercial land.
 *
 * @returns {void}
 */
function checkConditionsRule() {
  const houses = C.SETTINGS.earlyGame.houseTypes;
  const homes = Object.keys(C.HOME_TYPES);
  const shops = C.kindsByZone().commercial;
  const cases = [
    [[], homes],
    [['lowDensity'], houses],
    [['mediumDensity'], ['smallFlats']],
    [['highDensity'], ['block']],
    [['lowDensity', 'highDensity'], []],
    [['mixedUse'], homes.concat(shops)],
    [['mixedUse', 'lowDensity'], houses.concat(shops)],
    [['mixedUse', 'highDensity'], ['block']],
  ];
  for (const [conditions, expected] of cases) {
    const town = streetTown();
    for (const condition of conditions) C.paintCondition(town.map, 41, 52, 20, 8, condition);
    checkWhatFits(town, expected, `residential land with ${conditions.join(' and ') || 'no condition'}`);
    if (!expected.length) {
      check(C.unusableZonedTiles(town.map).count === 20 * 8, 'land nothing can meet is all marked unusable');
      check(C.fitFor(town, 'house').text.includes('conditions painted on yours don\'t allow it'), 'and the reason names the conditions');
    }
  }
  const commercial = streetTown();
  C.paintZone(commercial.map, 41, 52, 20, 8, 'commercial');
  checkWhatFits(commercial, shops, 'commercial land with no condition');
  C.paintCondition(commercial.map, 41, 52, 20, 8, 'mixedUse');
  checkWhatFits(commercial, homes.concat(shops), 'commercial land with mixed use');

  // the whole lot: one tile that doesn't allow it is enough to stop a building, and a lot may cross from land with no
  // condition onto land whose condition it meets
  const strip = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(strip, x, 60);
  C.paintZone(strip.map, 41, 56, 4, 4, 'residential');
  check(C.fitFor(strip, 'block').fits, 'a block fits a 4×4 of residential land');
  C.paintCondition(strip.map, 44, 56, 1, 1, 'highDensity');
  check(C.fitFor(strip, 'block').fits, 'and still does with one tile painted high density');
  C.paintCondition(strip.map, 41, 56, 1, 1, 'lowDensity');
  check(!C.fitFor(strip, 'block').fits, 'but not with one tile painted low density');
}

/**
 * Rule (stage 5c): developers build the densest homes that fit any free land, and as often homes of a lower density where
 * land is painted for it. What stands stays when a condition is painted under it.
 *
 * @returns {void}
 */
function checkDevelopersFollowConditions() {
  const early = C.SETTINGS.earlyGame.untilHouseholds;
  C.SETTINGS.earlyGame.untilHouseholds = 0;
  const town = streetTown();
  C.paintCondition(town.map, 41, 52, 20, 8, 'lowDensity');
  C.paintZone(town.map, 41, 61, 10, 10, 'industrial');
  const workshop = C.openBusiness(town, 'workshop', 'for the test', 'standard');
  const sizes = new Set();
  for (let count = 0; count < 12; count++) {
    for (const home of C.residences(town)) home.tenure = 'own';
    workshop.lines[0].wanted = 2;
    C.startWants(town);
    for (const home of C.developHomes(town)) {
      sizes.add(home.homeType);
      check(C.HOME_TYPES[home.homeType].density === 'low', `developers build houses on low-density land (got ${home.homeType})`);
    }
  }
  check(sizes.size > 1, `houses vary in size (got ${[...sizes].join(', ')})`);
  const standing = C.residences(town).length;
  C.paintCondition(town.map, 41, 52, 20, 8, 'highDensity');
  C.runRounds(town, 4);
  check(C.residences(town).length === standing && standing > 0, 'a condition painted under a house leaves it standing');

  // unpainted land beside it: blocks go there, and houses as often on the land painted for them, never medium
  C.clearConditions(town.map, 41, 52, 20, 8);
  C.paintCondition(town.map, 41, 52, 20, 8, 'lowDensity');
  C.paintZone(town.map, 41, 40, 20, 11, 'residential');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 51);
  const both = C.developerChoices(town);
  check(both.length === 2 && both[0].length === 1 && both[0][0].homeType === 'block' &&
    both[1].every(option => C.HOME_TYPES[option.homeType].density === 'low'),
    'developers choose between a block on unpainted land and a house on land painted low density');
  C.SETTINGS.earlyGame.untilHouseholds = early;
}

checkPainting();
checkStartingTowns();
checkFindLot();
checkWideMap();
checkPaintingConditions();
checkConditionsRule();
checkDevelopersFollowConditions();

if (failures) {
  console.log(`${failures} zone checks failed`);
  process.exit(1);
}
console.log('OK: zones paint and clear, starting buildings stand on their own zone, and new buildings go only on land zoned for them (a 256×128 map too), meeting every condition painted on it.');
