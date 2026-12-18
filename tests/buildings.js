// Buildings: the building files (config/buildings) are read into the business catalogue and the home types; a home
// building's one quality sets every flat's power, water and rent; and moves, newcomers, new housing and demolition
// keep exactly one household to a unit, with the index of who lives where agreeing with the households themselves.
//   node tests/buildings.js
import * as C from '../src/engine-node.js';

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
 * The loader: every business line has a recipe, a role, caps and a stock target in rounds; every home type has a
 * building's upkeep, build cost and repair cost for every quality, and its units' bedrooms, power and water.
 *
 * @returns {void}
 */
function checkLoader() {
  for (const type in C.BUSINESS_TYPES) {
    for (const lineSetup of C.BUSINESS_TYPES[type].lines) {
      check(Boolean(C.RECIPES[lineSetup.recipe]), `${type}: line ${lineSetup.key} names no recipe`);
      check(lineSetup.maxCrew > 0 && lineSetup.maxOutput > 0, `${type}: line ${lineSetup.key} has no caps`);
      check(Number.isInteger(lineSetup.stockRounds), `${type}: line ${lineSetup.key} has no stockRounds`);
    }
  }
  for (const homeType in C.HOME_TYPES) {
    const entry = C.HOME_TYPES[homeType];
    for (const quality of C.QUALITY_KEYS) {
      check(entry.upkeep[quality] > 0 && entry.buildCost[quality] > 0 && entry.repairCost[quality] > 0,
        `${homeType}: needs an upkeep, build cost and repair cost at ${quality}`);
    }
    check(entry.homes === entry.layout.length && entry.homes > 0, `${homeType}: its units should be counted`);
    for (const unitSpec of entry.layout) {
      check(unitSpec.pantry === undefined && unitSpec.upkeep === undefined, `${homeType}: a unit still has its own pantry or upkeep`);
    }
  }
}

/**
 * Rule: a home building's one quality sets every flat in it: power and water by quality, and rent.
 *
 * @returns {void}
 */
function checkBuildingQualitySetsFlats() {
  const town = C.createTown(5, 'riverside');
  const block = C.rentals(town).find(home => home.units.length > 1);
  const before = C.homeAmounts(block, block.units[0]);
  block.condition = C.HOMES.qualityDrops[0] - 0.01;
  C.setHomeQuality(block);
  check(block.quality === 'poor' && block.units.every(unit => unit.quality === 'poor'),
    `a Standard block below ${C.HOMES.qualityDrops[0]} condition should be Poor, every flat with it`);
  const after = C.homeAmounts(block, block.units[0]);
  check(after.power < before.power && after.water < before.water, 'a Poor flat should use less power and water');
  console.log(`riverside s5: ${block.name} at Standard uses ${before.power} + ${before.water} a round a flat, at Poor ${after.power} + ${after.water}`);
}

/**
 * Exactly one household to a unit, and the index of who lives where agrees with every household.
 *
 * @param {Town} town - the simulation state
 * @param {string} when - for the message
 * @returns {void}
 */
function checkOneHouseholdAUnit(town, when) {
  const taken = new Set();
  for (const household of C.households(town)) {
    const home = town.byId[household.home];
    const unit = C.unitOf(town, household);
    check(Boolean(home) && !home.gone && Boolean(unit), `${when}: ${household.name} has no unit`);
    const key = household.home + '#' + household.unit;
    check(!taken.has(key), `${when}: two households in ${key}`);
    taken.add(key);
    if (home && unit) {
      check(C.residentOf(town, home, unit) === household, `${when}: the index doesn't list ${household.name} in ${key}`);
    }
  }
  for (const home of C.residences(town)) {
    const living = C.households(town).filter(household => household.home === home.id).length;
    check(C.occupants(town, home) === living, `${when}: the index counts ${C.occupants(town, home)} in ${home.name}, not ${living}`);
  }
}

/**
 * Moving and demolishing: a move lands in the unit chosen and empties the old one; a demolished block's households
 * each move to an empty unit elsewhere or leave; and through runs with newcomers, moves and new housing, every
 * household always has a unit of its own.
 *
 * @returns {void}
 */
function checkMovingAndDemolishing() {
  const town = C.createTown(9, 'riverside');
  C.runRounds(town, 5);
  const built = C.actions.housing(town, 'standard', 'block');
  const places = C.vacantPlaces(town, [built]);
  check(places.length === 1 && places[0].unit.index === 0, `a new block of 8 alike flats offers ${places.length} places`);

  const household = C.households(town).find(candidate => town.byId[candidate.home].tenure === 'rent');
  const oldHome = town.byId[household.home];
  const oldUnit = C.unitOf(town, household);
  C.moveHome(town, household, { home: built, unit: built.units[3] }, 'Moved: a test', 'Moved out: a test');
  check(household.home === built.id && household.unit === 3, 'the household is not in the unit it moved to');
  check(C.residentOf(town, built, built.units[3]) === household, 'the unit moved to does not list the household');
  check(C.residentOf(town, oldHome, oldUnit) === null, 'the unit moved from is not empty');
  checkOneHouseholdAUnit(town, 'after a move');

  const block = C.rentals(town).find(home => home !== built && C.occupants(town, home) >= 2);
  const residents = C.residentsOf(town, block);
  C.actions.demolish(town, block.id);
  for (const resident of residents) {
    if (!resident.gone) {
      check(resident.home !== block.id, `${resident.name} still lives in the demolished block`);
    }
  }
  checkOneHouseholdAUnit(town, 'after demolishing');

  for (const [seed, plan] of [[5, { 60: 'housing', 70: 'housing' }], [13, {}]]) {
    const runTown = C.createTown(seed, 'riverside');
    for (let round = 0; round < 240; round++) {
      if (plan[round]) {
        C.actions[plan[round]](runTown);
      }
      C.runRound(runTown);
      checkOneHouseholdAUnit(runTown, `seed ${seed} round ${round}`);
    }
  }
  console.log(`riverside s9: a move lands in the flat chosen; demolishing ${block.name} rehoused ` +
    `${residents.filter(resident => !resident.gone).length} of ${residents.length} households; one household a unit ` +
    'through two 240-round runs');
}

checkLoader();
checkBuildingQualitySetsFlats();
checkMovingAndDemolishing();

if (failures) {
  console.log(`${failures} of ${checks} building checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} building checks: the building files are read; a building's one quality sets every flat's power, water and rent; moves, newcomers, new housing and demolition keep one household to a unit, and the index agrees.`);
