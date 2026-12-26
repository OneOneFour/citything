// Invariants: what must hold in every round of every run, checked over 200 rounds of each starting town on one seed:
// money is conserved; goods change hands, are made and are held in whole units (input stock may hold part of a unit);
// no stock is negative and no service is held as stock; no number a card shows is NaN or undefined; and the same seed
// gives the same town, whether run round by round or in chunks of reviews.
//   node tests/invariants.js [rounds=200] [seed=5] [town]      one town only (to run them side by side), or all three
import * as C from './engine-node.js';

const ROUNDS = Number(process.argv[2]) || 200;
const SEED = Number(process.argv[3]) || 5;
const TOWNS = ['riverside', 'millbrook', 'riverside+townWater'];
const ONLY = process.argv[4];

if (ONLY && !TOWNS.includes(ONLY)) {
  console.log(`No town called ${ONLY}: choose from ${TOWNS.join(', ')}`);
  process.exit(1);
}

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints the first few) if a condition is false.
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
 * Whether a number is whole, to within rounding.
 *
 * @param {number} value - the number
 * @returns {boolean} true if it's within a millionth of a whole number
 */
function isWhole(value) {
  return Math.abs(value - Math.round(value)) < 1e-6;
}

/**
 * Whether a value is a finite number.
 *
 * @param {*} value - anything
 * @returns {boolean} true for a finite number
 */
function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Checks one round of a town.
 *
 * @param {Town} town - the town, just after a round
 * @param {string} where - which town, for messages
 * @returns {void}
 */
function checkRound(town, where) {
  const at = `${where} round ${town.round}`;
  check(Math.abs(town.conservationError) < 1e-6, `${at}: money not conserved (${town.conservationError})`);
  for (const shipment of town.goods) {
    // labour and shelter are time, not goods: a worker's share of a day's work, a household's share of a day's shelter;
    // power and water flow by the hour (stage 3i), in kWh and litres, not whole units
    if (shipment.good === 'labour' || shipment.good === 'shelter' || shipment.good === 'power' || shipment.good === 'water') {
      continue;
    }
    check(isWhole(shipment.units), `${at}: ${shipment.units} ${shipment.good} went from ${shipment.from} to ${shipment.to}`);
  }
  for (const node of town.nodes) {
    if (node.gone || node.kind === 'world') {
      continue;
    }
    check(isNumber(node.cash), `${at}: ${node.id} has cash ${node.cash}`);
  }
  for (const line of C.productionLines(town)) {
    if (!C.isOpen(line)) {
      continue;
    }
    const product = C.productOf(line);
    for (const key in line.outputStock) {
      const units = line.outputStock[key];
      check(isWhole(units) && units >= 0, `${at}: ${line.id} holds ${units} ${key}`);
      check(!C.isService(C.stockKeyParts(key).good), `${at}: ${line.id} holds ${key}, a service`);
    }
    for (const key in line.inputStock) {
      const units = line.inputStock[key];
      check(isNumber(units) && units >= -1e-9, `${at}: ${line.id} has ${units} ${key} in input stock`);
      check(!C.isService(C.stockKeyParts(key).good), `${at}: ${line.id} keeps ${key} as input stock, a service`);
    }
    check(isNumber(line.price) && line.price > 0, `${at}: ${line.id} has price ${line.price}`);
    check(isNumber(line.wage) && line.wage > 0, `${at}: ${line.id} has wage ${line.wage}`);
    // a power plant or water works supplies its grid by the hour, in parts of a unit (stage 3i)
    const madeWhole = C.isUtility(line) || isWhole(line.made || 0);
    check(madeWhole && isWhole(line.onSale || 0), `${at}: ${line.id} made ${line.made}, has ${line.onSale} on sale`);
    check(isNumber(line.profitEMA) && isNumber(line.servedEMA), `${at}: ${line.id} has averages ${line.profitEMA}, ${line.servedEMA}`);
    if (C.isService(product)) {
      check(C.currentStock(line) === 0, `${at}: ${line.id} holds ${product}, a service`);
    }
  }
  for (const household of C.households(town)) {
    check(isNumber(household.wb) && household.wb >= 0 && household.wb <= 1, `${at}: ${household.name} has wellbeing ${household.wb}`);
    check(isNumber(household.incomeEMA), `${at}: ${household.name} has income ${household.incomeEMA}`);
  }
  for (const home of C.residences(town)) {
    check(isNumber(home.condition) && home.condition >= 0 && home.condition <= 1, `${at}: ${home.name} has condition ${home.condition}`);
    check(isNumber(home.price), `${at}: ${home.name} has rent ${home.price}`);
  }
}

/**
 * A starting town, and for 'riverside+townWater' Riverside with a town water works (stage 3d) on the lot beside fresh
 * water and a road nearest the centre, priced low so the fund covers its losses some of the time.
 *
 * @param {string} label - a starting town's key, or 'riverside+townWater'
 * @returns {Town} the town
 */
function startTown(label) {
  if (label !== 'riverside+townWater') {
    return C.createTown(SEED, label);
  }
  const town = C.createTown(SEED, 'riverside');
  const spot = C.findLot(town, C.BUSINESS_TYPES.townWater.footprint, undefined, true);
  C.addTownWorks(town, 'townWater', spot.x, spot.y);
  C.setTownPrice(town, 'water', 1);
  return town;
}

for (const townKey of ONLY ? [ONLY] : TOWNS) {
  const town = startTown(townKey);
  const twin = startTown(townKey);
  const chunked = startTown(townKey);
  let reviews = 0;
  for (let round = 0; round < ROUNDS; round++) {
    C.runRound(town);
    C.runRound(twin);
    checkRound(town, townKey);
    reviews += town.queue.ids.length;
  }
  let done = 0;
  while (done < reviews) {
    const count = Math.min(7, reviews - done);
    C.runReviews(chunked, count);
    done += count;
  }
  check(C.fingerprintOf(town) === C.fingerprintOf(twin), `${townKey}: the same seed should give the same town`);
  check(C.fingerprintOf(town) === C.fingerprintOf(chunked), `${townKey}: chunks of 7 reviews should give the same town as whole rounds`);
  console.log(`${townKey} seed ${SEED}: ${ROUNDS} rounds checked; fingerprint ${C.fingerprintOf(town)}`);
}

if (failures) {
  console.log(`${failures} of ${checks} invariant checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} invariant checks: money is conserved every round; goods are whole units; no negative stock, no service in stock, no NaN; the same seed gives the same town, in whole rounds or chunks of reviews.`);
