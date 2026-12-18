// Building files and units (step 2c-4d): checks that the loader, reading config/buildings/<key>.jsonc, gives the same
// business catalogue and the same home numbers as the old formulas did (tests/reference/catalogue-before-2c4d.json
// holds the old catalogue and formula settings); then that condition and upkeep go unit by unit (a landlord short of
// cash pays occupied flats first and lets the rest decay), that each unit's own quality sets its power, water and rent,
// and that moving, newcomers and demolishing keep one household to a unit.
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
 * and repair cost what the old formulas worked out, and power and water 1, 2, 3 and 4 units a bedroom (step 2c-4e).
 *
 * @returns {void}
 */
function checkLoader() {
  // the rebalance (step 2c-4e) changed the plants' output caps on purpose: power 600 → 390, water 600 → 400
  const rebalancedCaps = { power: 390, water: 400 };
  for (const type in rebalancedCaps) {
    BEFORE.businesses[type].lines[0].maxOutput = rebalancedCaps[type];
  }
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
        // the rebalance (step 2c-4e): 1, 2, 3 and 4 units a bedroom
        const amounts = C.unitSpecAmounts(unitSpec, quality);
        const perBedroom = C.QUALITY_KEYS.indexOf(quality) + 1;
        check(amounts.power === bedrooms * perBedroom, `${homeType} ${quality}: power ${amounts.power}`);
        check(amounts.water === bedrooms * perBedroom, `${homeType} ${quality}: water ${amounts.water}`);
      }
    }
    for (const quality of C.QUALITY_KEYS) {
      const build = BEFORE.buildCostPerHome.base[quality] + BEFORE.buildCostPerHome.perBedroom[quality] * old.bedrooms;
      check(C.buildCost(quality, homeType) === build * old.homes, `${homeType} ${quality}: the building's build cost`);
    }
  }
}

/**
 * Sets a household's money to exactly an amount, all of it in cash (nothing in the bank), keeping the town's money
 * adding up by paying the difference to or from the outside world.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {number} amount - its money, in $
 * @returns {void}
 */
function setMoney(town, household, amount) {
  const bank = household.bank || 0;
  if (bank > 0) {
    household.bank = 0;
    household.cash += bank;
  }
  const change = amount - household.cash;
  if (change > 0) {
    C.pay(town, 'world', household.id, change, 'a test');
  } else if (change < 0) {
    C.pay(town, household.id, 'world', -change, 'a test');
  }
}

/**
 * A rented block of flats in Riverside owned by a household in town (Elm block), with its landlord.
 *
 * @param {Town} town - the simulation state
 * @returns {{home: Home, landlord: Household}} the block and its landlord
 */
function householdOwnedBlock(town) {
  const home = C.rentals(town).find(function (candidate) {
    const owner = town.byId[candidate.landlord];
    return candidate.homeType === 'block' && owner && owner.kind === 'household';
  });
  return { home, landlord: town.byId[home.landlord] };
}

/**
 * Per-unit upkeep: a landlord who can afford 5 of a block's 8 units pays those (occupied first, then in unit order),
 * the other 3 decay at the full rate and, kept up for long enough, drop a quality each while the 5 stay; the decision
 * log names the flats; the money paid is exactly 5 units' upkeep. Then an outside landlord (checkOutsideLandlord).
 *
 * @returns {void}
 */
function checkPartialUpkeep() {
  const town = C.createTown(5, 'riverside');
  const { home, landlord } = householdOwnedBlock(town);
  check(home.units.length === 8, `the test needs an 8-flat block (${home.name} has ${home.units.length})`);
  // leave flats 2 and 7 (indexes 1 and 6) empty, so the order matters: move their residents out of town
  for (const index of [1, 6]) {
    const resident = C.residentOf(town, home, home.units[index]);
    if (resident) {
      C.leaveTown(town, resident, 'a test');
    }
  }
  for (const unit of home.units) {
    unit.condition = 0.72;
  }
  C.setHomeQuality(home);
  const occupiedIndexes = home.units.filter(unit => C.residentOf(town, home, unit)).map(unit => unit.index);
  const emptyIndexes = home.units.filter(unit => !C.residentOf(town, home, unit)).map(unit => unit.index);
  const expectedPaid = occupiedIndexes.concat(emptyIndexes).slice(0, 5);
  const upkeepEach = C.unitUpkeep(home, home.units[0]);
  const decay = C.SETTINGS.homes.decayPerDay;

  for (let day = 0; day < 15; day++) {
    // just enough for 5 units' upkeep, every day
    setMoney(town, landlord, upkeepEach * 5.5);
    const moneyBefore = C.wealth(landlord);
    const conditionsBefore = home.units.map(unit => unit.condition);
    C.maintainHomes(town);
    const paid = home.units.filter(unit => unit.upkeepShare === 1).map(unit => unit.index);
    check(JSON.stringify(paid.slice().sort()) === JSON.stringify(expectedPaid.slice().sort()),
      `day ${day}: paid units ${paid.join(',')}, expected ${expectedPaid.join(',')} (occupied first, then in order)`);
    check(Math.abs(moneyBefore - C.wealth(landlord) - upkeepEach * 5) < 1e-9, `day ${day}: the landlord paid ${moneyBefore - C.wealth(landlord)}, not 5 units' upkeep`);
    check(Math.abs(home.upkeepT - upkeepEach * 5) < 1e-9, `day ${day}: upkeepT ${home.upkeepT}`);
    home.units.forEach(function (unit, index) {
      if (expectedPaid.includes(index)) {
        check(unit.condition === conditionsBefore[index], `day ${day}: paid ${C.unitName(home, unit)} decayed`);
      } else {
        check(Math.abs(conditionsBefore[index] - unit.condition - decay) < 1e-12, `day ${day}: unpaid ${C.unitName(home, unit)} didn't decay by ${decay}`);
      }
    });
  }
  const dropped = home.units.filter(unit => unit.quality === 'poor').map(unit => unit.index);
  const unpaidIndexes = [0, 1, 2, 3, 4, 5, 6, 7].filter(index => !expectedPaid.includes(index));
  check(JSON.stringify(dropped) === JSON.stringify(unpaidIndexes), `the units that dropped to Poor: ${dropped.join(',')}, expected ${unpaidIndexes.join(',')}`);
  check(home.quality === 'standard', `the block's quality is ${home.quality}: its best units are still Standard`);
  const log = home.decisions.map(entry => entry.text).join(' | ');
  const names = unpaidIndexes.map(index => String(index + 1));
  check(log.includes('dropped from Standard to Poor: upkeep not paid') && names.every(name => log.includes(name)),
    `the decision log doesn't name the flats that dropped: ${log}`);
  check(Math.abs(town.conservationError || 0) < 1e-6, 'money does not add up');
  console.log(`riverside s5: ${landlord.name} could pay 5 of ${home.name}'s 8 flats; flats ${expectedPaid.map(index => index + 1).join(', ')} were kept up, flats ${names.join(', ')} dropped to Poor; "${home.decisions[0].text}"`);

  checkOutsideLandlord(town);
}

/**
 * An outside landlord (step 2c-4e): its chance of neglecting a building for a month is neglectBase ÷ the outside
 * world's average price index (20% at 1, 25% at 0.8, 16% at 1.25, never above 1); a building draws only on its own
 * day of the month; in a month it's kept up every unit's upkeep is paid and nothing decays; in a month it's let go
 * none is paid and every unit decays at the full rate, and no repair is made; in a kept-up month a run-down building
 * is repaired by the payback rule, with no money moving in town.
 *
 * @param {Town} town - a Riverside town
 * @returns {void}
 */
function checkOutsideLandlord(town) {
  const decay = C.SETTINGS.homes.decayPerDay;
  const outsideOwner = C.SETTINGS.homes.outsideOwner;
  const outside = C.rentals(town).find(candidate => candidate.landlord === 'world');
  const savedIndex = { ...town.world.idx };
  const chances = [];
  for (const level of [1, 0.8, 1.25, 0.1]) {
    for (const key in town.world.idx) {
      town.world.idx[key] = level;
    }
    chances.push(C.outsideNeglectChance(town));
  }
  Object.assign(town.world.idx, savedIndex);
  check(Math.abs(chances[0] - outsideOwner.neglectBase) < 1e-12, `at an index of 1 the chance is ${chances[0]}`);
  check(Math.abs(chances[1] - outsideOwner.neglectBase / 0.8) < 1e-12, `at 0.8 the chance is ${chances[1]}`);
  check(Math.abs(chances[2] - outsideOwner.neglectBase / 1.25) < 1e-12, `at 1.25 the chance is ${chances[2]}`);
  check(chances[3] === 1, `at 0.1 the chance should stop at 1, not ${chances[3]}`);

  // kept up: every unit paid, nothing decays
  outside.neglected = false;
  let before = outside.units.map(unit => unit.condition);
  const dayOfMonth = C.hashText('landlord month|' + outside.id) % outsideOwner.monthDays;
  if (town.day % outsideOwner.monthDays === dayOfMonth) {
    town.day++;
  }
  C.maintainHomes(town);
  check(outside.neglected === false, 'the landlord drew again on a day that isn\'t its building\'s day of the month');
  outside.units.forEach(function (unit, index) {
    check(unit.upkeepShare === 1, `kept up: ${outside.name} ${C.unitName(outside, unit)} paid ${unit.upkeepShare}`);
    check(unit.condition === before[index], `kept up: ${outside.name} ${C.unitName(outside, unit)} decayed`);
  });
  check(Math.abs(outside.upkeepT - C.buildingUpkeep(outside)) < 1e-9, `kept up: upkeep ${outside.upkeepT}`);

  // let go: nothing paid, every unit decays at the full rate
  outside.neglected = true;
  before = outside.units.map(unit => unit.condition);
  C.maintainHomes(town);
  outside.units.forEach(function (unit, index) {
    check(unit.upkeepShare === 0, `let go: ${outside.name} ${C.unitName(outside, unit)} paid ${unit.upkeepShare}`);
    const expected = Math.max(C.SETTINGS.homes.minCondition, before[index] - decay);
    check(Math.abs(unit.condition - expected) < 1e-12, `let go: ${outside.name} ${C.unitName(outside, unit)} decayed to ${unit.condition}`);
  });

  // on its day of the month it draws again; over many months about the chance of them are let go
  let letGo = 0;
  const months = 400;
  for (let month = 0; month < months; month++) {
    town.day = dayOfMonth + outsideOwner.monthDays * (month + 10);
    C.maintainHomes(town);
    if (outside.neglected) {
      letGo++;
    }
  }
  const expectedShare = C.outsideNeglectChance(town);
  check(Math.abs(letGo / months - expectedShare) < 0.06, `${letGo} of ${months} months let go, expected about ${expectedShare}`);

  // a run-down building: no repair in a month it's let go, repaired by the payback rule in a month it's kept up
  for (const unit of outside.units) {
    unit.condition = 0.3;
  }
  C.setHomeQuality(outside);
  const savedChance = C.SETTINGS.homes.repair.dailyChance;
  C.SETTINGS.homes.repair.dailyChance = 1;
  outside.neglected = true;
  C.renovations(town);
  check(outside.units.every(unit => unit.condition === 0.3), 'a building let go this month was repaired');
  check(/letting it go/.test(outside.renoWhy), `the reason it wasn't repaired: ${outside.renoWhy}`);
  outside.neglected = false;
  C.renovations(town);
  const paybackReason = outside.renoWhy;
  check(outside.units.every(unit => unit.condition === 0.3) && /pay back/.test(paybackReason), `kept up, a repair that doesn't pay back was made or not explained: ${paybackReason}`);
  // with a payback period long enough, the same building is repaired
  const savedPayback = C.SETTINGS.homes.repair.paybackDays;
  C.SETTINGS.homes.repair.paybackDays = 1e6;
  const moneyBefore = C.townMoney(town);
  C.renovations(town);
  C.SETTINGS.homes.repair.dailyChance = savedChance;
  C.SETTINGS.homes.repair.paybackDays = savedPayback;
  const repaired = outside.units.every(unit => unit.condition === 1);
  check(repaired, `kept up with a long payback, the building wasn't repaired: ${outside.renoWhy}`);
  check(Math.abs(C.townMoney(town) - moneyBefore) < 1e-9, 'an outside landlord\'s repair moved money in town');
  console.log(`riverside s5: ${outside.name}'s landlord from out of town: ${letGo} of ${months} months let go (chance ${(expectedShare * 100).toFixed(0)}%); at 30% condition "${paybackReason}"; with a long payback "${outside.decisions[0].text}"`);
}

/**
 * Each unit's own quality sets its power and water (its home file's numbers for that quality), its rent (less than
 * its Standard neighbours') and the night its household gets.
 *
 * @returns {void}
 */
function checkUnitQualityCounts() {
  const town = C.createTown(5, 'riverside');
  const { home } = householdOwnedBlock(town);
  const decayed = home.units.find(unit => C.residentOf(town, home, unit));
  const kept = home.units.find(unit => unit !== decayed);
  for (const unit of home.units) {
    unit.condition = 1;
  }
  decayed.condition = 0.5;
  C.setHomeQuality(home);
  check(decayed.quality === 'poor' && kept.quality === 'standard' && home.quality === 'standard',
    `qualities: decayed ${decayed.quality}, kept ${kept.quality}, building ${home.quality}`);
  const spec = C.unitSpecOf(home, decayed);
  const decayedAmounts = C.homeNeedAmounts(home, decayed);
  const keptAmounts = C.homeNeedAmounts(home, kept);
  check(decayedAmounts.power === spec.power.poor && decayedAmounts.water === spec.water.poor,
    `a Poor unit uses ${decayedAmounts.power} power and ${decayedAmounts.water} water, not its file's Poor numbers`);
  check(keptAmounts.power === spec.power.standard && keptAmounts.water === spec.water.standard,
    `a Standard unit uses ${keptAmounts.power} power and ${keptAmounts.water} water`);
  const expectedRent = home.price * C.satisfaction('poor') / C.satisfaction('standard');
  check(Math.abs(C.unitRent(home, decayed) - expectedRent) < 1e-9, `the Poor flat's rent is ${C.unitRent(home, decayed)}, not ${expectedRent}`);
  check(C.unitRent(home, kept) === home.price, 'a Standard flat in a Standard building pays the building\'s rent');
  check(C.homeCostADay(town, home, decayed) < C.homeCostADay(town, home, kept), 'the Poor flat costs no less to live in');

  const household = C.residentOf(town, home, decayed);
  setMoney(town, household, 100);
  const night = C.takeShelter(town, household, home);
  check(night.quality === 'poor' && night.units === 1, `the household in the Poor flat got ${night.units} night at ${night.quality}`);
  check(Math.abs(100 - household.cash - expectedRent) < 1e-9, `it paid ${100 - household.cash}, not the Poor flat's rent`);
  check(C.householdRent(town, household) === C.unitRent(home, decayed), 'householdRent is not its unit\'s rent');
  console.log(`riverside s5: in ${home.name}, a Poor flat uses ${decayedAmounts.power} + ${decayedAmounts.water} a day and rents for $${expectedRent.toFixed(2)}, a Standard one ${keptAmounts.power} + ${keptAmounts.water} at $${home.price.toFixed(2)}`);
}

/**
 * Whether every household lives in a unit of a home that stands, no two in one unit.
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
    check(Boolean(home) && !home.gone && Boolean(unit), `${when}: ${household.name} has no unit (home ${household.home}, unit ${household.unit})`);
    const key = household.home + '#' + household.unit;
    check(!taken.has(key), `${when}: two households in ${key}`);
    taken.add(key);
  }
}

/**
 * Moving and demolishing with units: choices offer one place per kind of empty unit at each quality; a move lands in
 * the unit chosen and empties the old one; a demolished block's households each move to an empty unit elsewhere (or
 * leave); and through runs with newcomers, moves and new housing, every household always has a unit of its own.
 *
 * @returns {void}
 */
function checkMovingAndDemolishing() {
  const town = C.createTown(9, 'riverside');
  for (let day = 0; day < 5; day++) {
    C.step(town);
  }
  C.advanceMinutes(town, 12 * 60 - C.minuteOfDay(town.clock));
  const built = C.actions.housing(town, 'standard', 'block');
  let places = C.vacantPlaces(town, [built]);
  check(places.length === 1 && places[0].unit.index === 0, `a new block of 8 alike flats offers ${places.length} places`);
  built.units[3].condition = 0.5;
  C.setHomeQuality(built);
  places = C.vacantPlaces(town, [built]);
  check(places.length === 2 && places[1].unit.index === 3, 'a block with one Poor flat offers a Standard place and a Poor one');

  const household = C.households(town).find(candidate => town.byId[candidate.home].tenure === 'rent');
  const oldHome = town.byId[household.home];
  const oldUnit = C.unitOf(town, household);
  C.moveHome(town, household, { home: built, unit: built.units[3] }, 'Moved: a test', 'Moved out: a test');
  check(household.home === built.id && household.unit === 3, 'the household is not in the unit it moved to');
  check(C.residentOf(town, built, built.units[3]) === household, 'the unit moved to does not list the household');
  check(C.residentOf(town, oldHome, oldUnit) === null, 'the unit moved from is not empty');
  checkOneHouseholdAUnit(town, 'after a move');

  // demolish a block with tenants: each moves to an empty unit elsewhere, at the next fast step
  const block = C.rentals(town).find(home => home !== built && C.occupants(town, home) >= 2);
  const residents = C.households(town).filter(candidate => candidate.home === block.id);
  C.actions.demolish(town, block.id);
  const fastStep = C.SETTINGS.clock.fastEconomyStepMinutes;
  C.advanceMinutes(town, (Math.floor(town.clock / fastStep) + 1) * fastStep - town.clock);
  for (const resident of residents) {
    if (!resident.gone) {
      check(resident.home !== block.id, `${resident.name} still lives in the demolished block`);
    }
  }
  checkOneHouseholdAUnit(town, 'after demolishing');

  // runs with newcomers, moves and new housing
  for (const [seed, plan] of [[5, { 60: 'housing', 70: 'housing' }], [13, {}]]) {
    const runTown = C.createTown(seed, 'riverside');
    for (let day = 1; day <= 240; day++) {
      if (plan[day]) {
        C.actions[plan[day]](runTown);
      }
      C.step(runTown);
      checkOneHouseholdAUnit(runTown, `seed ${seed} day ${day}`);
    }
  }
  console.log(`riverside s9: a move lands in the flat chosen; demolishing ${block.name} rehoused ${residents.filter(resident => !resident.gone).length} households in empty flats elsewhere; one household a unit through two 240-day runs`);
}

checkLoader();
checkPartialUpkeep();
checkUnitQualityCounts();
checkMovingAndDemolishing();

if (failures) {
  console.log(`${failures} of ${checks} building checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} building checks: the building files give the same business catalogue and home numbers as before; upkeep and decay go unit by unit (occupied flats paid first); each unit's quality sets its power, water and rent; moves, newcomers and demolishing keep one household to a unit.`);
