// The map: checks each starting town's lots, that findLot only ever offers a usable lot, and that buildingAt agrees
// with every lot. The lot rules are checked here from the tiles themselves, not with space.js's own checks.
//   node tests/space.js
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
 * Whether a road touches a rectangle of tiles: any tile just outside one of its sides.
 *
 * @param {Town} town - the simulation state
 * @param {Lot} lot - the rectangle
 * @returns {boolean} true if a road touches it
 */
function roadTouches(town, lot) {
  for (let x = lot.x; x < lot.x + lot.w; x++) {
    if (C.tileAt(town, x, lot.y - 1) === 'road' || C.tileAt(town, x, lot.y + lot.h) === 'road') {
      return true;
    }
  }
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    if (C.tileAt(town, lot.x - 1, y) === 'road' || C.tileAt(town, lot.x + lot.w, y) === 'road') {
      return true;
    }
  }
  return false;
}

/**
 * Whether two lots share a tile.
 *
 * @param {Lot} first - one lot
 * @param {Lot} second - the other
 * @returns {boolean} true if they overlap
 */
function overlaps(first, second) {
  const apartAcross = first.x + first.w <= second.x || second.x + second.w <= first.x;
  const apartDown = first.y + first.h <= second.y || second.y + second.h <= first.y;
  return !apartAcross && !apartDown;
}

/**
 * Checks a lot against the rules: inside the map, every tile land, touching a road, and not overlapping any of the
 * other lots given.
 *
 * @param {Town} town - the simulation state
 * @param {Lot} lot - the lot
 * @param {Array<Lot>} others - the other buildings' lots
 * @param {string} what - names the lot in failure messages
 * @returns {void}
 */
function checkLot(town, lot, others, what) {
  const map = town.map;
  const inside = lot.x >= 0 && lot.y >= 0 && lot.x + lot.w <= map.width && lot.y + lot.h <= map.height;
  check(inside, `${what}: lot runs off the map`);
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    for (let x = lot.x; x < lot.x + lot.w; x++) {
      check(C.tileAt(town, x, y) === 'land', `${what}: tile [${x}, ${y}] is ${C.tileAt(town, x, y)}, not land`);
    }
  }
  check(roadTouches(town, lot), `${what}: no road touches its lot`);
  for (const other of others) {
    check(!overlaps(lot, other), `${what}: lot overlaps another at [${other.x}, ${other.y}]`);
  }
}

/**
 * Checks that buildingAt gives, for every tile of the map, the building whose lot covers it, and null elsewhere.
 *
 * @param {Town} town - the simulation state
 * @param {string} what - names the town in failure messages
 * @returns {void}
 */
function checkBuildingAt(town, what) {
  const expected = new Array(town.map.width * town.map.height).fill(null);
  for (const node of C.buildings(town).concat(C.transformers(town))) {
    const lot = node.lot;
    for (let y = lot.y; y < lot.y + lot.h; y++) {
      for (let x = lot.x; x < lot.x + lot.w; x++) {
        expected[y * town.map.width + x] = node;
      }
    }
  }
  let mismatches = 0;
  for (let y = 0; y < town.map.height; y++) {
    for (let x = 0; x < town.map.width; x++) {
      if (C.buildingAt(town, x, y) !== expected[y * town.map.width + x]) {
        mismatches++;
      }
    }
  }
  check(mismatches === 0, `${what}: buildingAt disagrees with the lots on ${mismatches} tiles`);
}

/**
 * Every footprint a new building can have: each business in the catalogue and each home type, by name.
 *
 * @returns {Array<{kind: string, key: string, footprint: number[]}>} them all
 */
function allFootprints() {
  const footprints = [];
  for (const type in C.BUSINESS_TYPES) {
    footprints.push({ kind: 'firm', key: type, footprint: C.BUSINESS_TYPES[type].footprint });
  }
  for (const homeType in C.HOME_TYPES) {
    footprints.push({ kind: 'residence', key: homeType, footprint: C.HOME_TYPES[homeType].footprint });
  }
  return footprints;
}

for (const townKey of Object.keys(C.STARTING_TOWNS.towns)) {
  const town = C.createTown(5, townKey);
  const map = town.map;

  // the map itself
  check(map.tiles instanceof Uint8Array && map.tiles.length === map.width * map.height, `${townKey}: tiles array`);
  check(C.tileAt(town, map.outside.x, map.outside.y) === 'road', `${townKey}: the road to the outside isn't a road`);
  check(C.tileAt(town, -1, 0) === 'water', `${townKey}: off the map should read as water`);

  // the starting lots
  const placed = C.buildings(town);
  check(placed.length === town.town.firms.length + town.town.homes.length, `${townKey}: every building has a lot`);
  for (let i = 0; i < placed.length; i++) {
    const others = placed.filter((other, j) => j !== i).map(other => other.lot);
    checkLot(town, placed[i].lot, others, `${townKey}, ${placed[i].name}`);
  }
  checkBuildingAt(town, `${townKey} at the start`);

  // 30 new buildings in a row, each on the lot findLot offers
  const footprints = allFootprints();
  for (let i = 0; i < 30; i++) {
    const choice = footprints[i % footprints.length];
    const spot = C.findLot(town, choice.footprint);
    check(spot !== null, `${townKey}: no room for building ${i + 1} (${choice.key})`);
    if (!spot) {
      break;
    }
    const again = C.findLot(town, choice.footprint);
    check(again.x === spot.x && again.y === spot.y, `${townKey}: findLot gave two answers for the same question`);
    const lot = { x: spot.x, y: spot.y, w: choice.footprint[0], h: choice.footprint[1] };
    checkLot(town, lot, C.buildings(town).map(node => node.lot), `${townKey}, new ${choice.key} ${i + 1}`);
    let node;
    if (choice.kind === 'firm') {
      node = C.newBusiness(town, choice.key, {});
    } else {
      node = C.newHome(town, { name: 'Test ' + (i + 1), homeType: choice.key, tenure: 'rent' });
    }
    C.placeBuilding(town, node, spot.x, spot.y);
  }
  checkBuildingAt(town, `${townKey} after 30 new buildings`);

  // a business gone for good frees its lot
  const gone = C.businesses(town)[0];
  gone.gone = true;
  C.clearLot(town, gone);
  check(C.buildingAt(town, gone.lot.x, gone.lot.y) === null, `${townKey}: a gone business still holds its lot`);
  checkBuildingAt(town, `${townKey} after a business went`);

  console.log(`${townKey}: ${placed.length} starting lots checked, 30 new lots found`);
}

if (failures > 0) {
  console.log(`${failures} map checks failed`);
  process.exit(1);
}
console.log('OK: every lot is on land, clear of the others and touching a road.');
