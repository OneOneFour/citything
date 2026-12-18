// Building files (step 2c-4d): checks that the loader, reading config/buildings/<key>.jsonc, gives the same business
// catalogue and the same home numbers as the old formulas did (tests/reference/catalogue-before-2c4d.json holds the old
// catalogue and formula settings).
//   node tests/buildings.js
import fs from 'node:fs';
import * as C from '../src/engine-node.js';

const BEFORE = JSON.parse(fs.readFileSync(new URL('./reference/catalogue-before-2c4d.json', import.meta.url), 'utf8'));

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it, up to a point) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    if (failures <= 20) {
      console.log('FAIL: ' + message);
    }
  }
}

/**
 * Whether two plain values (numbers, strings, arrays, objects) are the same, field by field, in the same key order.
 *
 * @param {*} first - one value
 * @param {*} second - the other
 * @returns {boolean} true if they're the same
 */
function sameValue(first, second) {
  return JSON.stringify(first) === JSON.stringify(second);
}

/**
 * The loader: every business file gives exactly the old catalogue entry, in the old order, and every home file gives
 * the old home type's label, footprint, icon, homes, bedrooms and pantry, with each quality's upkeep, build cost,
 * repair cost, power and water what the old formulas worked out.
 *
 * @returns {void}
 */
function checkLoader() {
  check(sameValue(Object.keys(C.BUSINESS_TYPES), Object.keys(BEFORE.businesses)),
    `the business catalogue's order: ${Object.keys(C.BUSINESS_TYPES).join(', ')}`);
  for (const type in BEFORE.businesses) {
    check(sameValue(C.BUSINESS_TYPES[type], BEFORE.businesses[type]), `business "${type}" isn't the same as before`);
  }
  check(sameValue(Object.keys(C.HOME_TYPES), Object.keys(BEFORE.homeTypes)),
    `the home types' order: ${Object.keys(C.HOME_TYPES).join(', ')}`);
  for (const homeType in BEFORE.homeTypes) {
    const old = BEFORE.homeTypes[homeType];
    const now = C.HOME_TYPES[homeType];
    check(now.label === old.label && now.icon === old.icon, `${homeType}: label and icon`);
    check(sameValue(now.footprint, old.footprint), `${homeType}: footprint`);
    check(now.homes === old.homes, `${homeType}: ${now.homes} units, not ${old.homes}`);
    const units = C.homeTypeUnits(homeType);
    check(units.length === old.homes, `${homeType}: its layout has ${units.length} units`);
    for (const unitSpec of units) {
      const bedrooms = old.bedrooms;
      check(unitSpec.bedrooms === bedrooms, `${homeType}: a unit has ${unitSpec.bedrooms} bedrooms, not ${bedrooms}`);
      check(unitSpec.pantry === old.pantry, `${homeType}: a unit's pantry is ${unitSpec.pantry}, not ${old.pantry}`);
      check(unitSpec.repairCost === BEFORE.repairCostPerHome.base + BEFORE.repairCostPerHome.perBedroom * bedrooms,
        `${homeType}: repair cost ${unitSpec.repairCost}`);
      for (const quality of C.QUALITY_KEYS) {
        const upkeep = BEFORE.upkeepPerHome.base[quality] + BEFORE.upkeepPerHome.perBedroom[quality] * bedrooms;
        const build = BEFORE.buildCostPerHome.base[quality] + BEFORE.buildCostPerHome.perBedroom[quality] * bedrooms;
        check(unitSpec.upkeep[quality] === upkeep, `${homeType} ${quality}: upkeep ${unitSpec.upkeep[quality]}, not ${upkeep}`);
        check(unitSpec.buildCost[quality] === build, `${homeType} ${quality}: build cost ${unitSpec.buildCost[quality]}, not ${build}`);
        const amounts = C.unitSpecAmounts(unitSpec, quality);
        check(amounts.power === bedrooms * BEFORE.powerPerBedroom[quality], `${homeType} ${quality}: power ${amounts.power}`);
        check(amounts.water === bedrooms * BEFORE.waterPerBedroom[quality], `${homeType} ${quality}: water ${amounts.water}`);
      }
    }
    for (const quality of C.QUALITY_KEYS) {
      const build = BEFORE.buildCostPerHome.base[quality] + BEFORE.buildCostPerHome.perBedroom[quality] * old.bedrooms;
      check(C.buildCost(quality, homeType) === build * old.homes, `${homeType} ${quality}: the building's build cost`);
    }
  }
}

checkLoader();

if (failures) {
  console.log(`${failures} of ${checks} building checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} building checks: the building files give the same business catalogue and home numbers as before.`);
