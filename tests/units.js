// Whole units: checks that after every day of several scenarios every amount of goods that changed hands is a whole
// number, every stock is between 0 and its line's storage cap, services are never held as stock, and every person's
// wants for the day are whole numbers. Then checks that wants drawn from rates average out to the rates.
//   node tests/units.js [days=360]
import * as C from '../src/engine-node.js';

const DAYS = Number(process.argv[2]) || 360;
// the scenario plans checked: on which day the player does what (as in tests/scenarios.js)
const PLANS = {
  base: {},
  cafe: { 60: 'cafe' },
  twogroc: { 100: 'grocery' },
  grow: { 60: 'housing', 70: 'housing', 80: 'workshop', 90: 'restaurant' },
  energy: { 150: 'energy' },
};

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
 * Whether a number is whole, to within rounding.
 *
 * @param {number} value - the number
 * @returns {boolean} true if it's within a millionth of a whole number
 */
function isWhole(value) {
  return Math.abs(value - Math.round(value)) < 1e-6;
}

/**
 * Checks one day of a town: goods traded, stocks and caps, services, and people's wants.
 *
 * @param {Town} town - the town, just after step()
 * @param {string} where - which town, seed and scenario, for messages
 * @returns {void}
 */
function checkDay(town, where) {
  const at = `${where} day ${town.day}`;
  for (const shipment of town.goods) {
    check(isWhole(shipment.units), `${at}: ${shipment.units} ${shipment.good} went from ${shipment.from} to ${shipment.to}, not a whole number`);
  }
  for (const line of C.productionLines(town)) {
    if (!C.isOpen(line)) {
      continue;
    }
    const product = C.productOf(line);
    const stock = C.inventoryTotal(line.outputStock);
    if (C.isService(product)) {
      check(stock === 0, `${at}: ${line.id} holds ${stock} ${product}, a service`);
    } else {
      check(isWhole(stock), `${at}: ${line.id} holds ${stock} ${product}, not a whole number`);
      check(stock >= 0 && stock <= C.storageCap(line.profile, product), `${at}: ${line.id} holds ${stock} ${product}, outside 0 to its cap`);
    }
    const byGood = {};
    for (const key in line.inputStock || {}) {
      const good = C.stockKeyParts(key).good;
      const units = line.inputStock[key];
      check(units >= -1e-9, `${at}: ${line.id} has ${units} ${key} in input stock`);
      check(!C.isService(good), `${at}: ${line.id} keeps ${good} as input stock, a service`);
      byGood[good] = (byGood[good] || 0) + units;
    }
    for (const good in byGood) {
      check(byGood[good] <= C.storageCap(line.profile, good) + 1e-9, `${at}: ${line.id} keeps ${byGood[good]} ${good}, over its cap`);
    }
    check(isWhole(line.made || 0), `${at}: ${line.id} made ${line.made}, not a whole number`);
  }
  for (const person of C.people(town)) {
    if (person.wantsDay !== town.day) {
      continue;
    }
    for (const key in person.wantsToday) {
      const units = person.wantsToday[key];
      check(isWhole(units) && units >= 0, `${at}: ${person.name} wants ${units} ${key} today, not a whole number`);
    }
  }
}

// ----- 1. every day of several scenarios ---------------------------------------------------------------------------

for (const townName of ['riverside', 'tiny']) {
  for (const seed of [5, 9]) {
    for (const scenario in PLANS) {
      const town = C.createTown(seed, townName);
      for (let day = 1; day <= DAYS; day++) {
        const action = PLANS[scenario][day];
        if (action) {
          C.actions[action](town);
        }
        C.step(town);
        checkDay(town, `${townName} s${seed} ${scenario}`);
      }
    }
  }
}

// ----- 2. wants drawn from rates average out to the rates ----------------------------------------------------------

const DRAWS = 200000;
{
  const rng = C.makeRng(17);
  for (const rate of [0.0714, 0.29, 0.5, 1.3, 2.6]) {
    let total = 0;
    for (let i = 0; i < DRAWS; i++) {
      const drawn = C.wholeFromRate(rate, rng);
      check(isWhole(drawn), `a draw from ${rate} gave ${drawn}`);
      total += drawn;
    }
    const mean = total / DRAWS;
    check(Math.abs(mean / rate - 1) < 0.02, `draws from a rate of ${rate} a day average ${mean.toFixed(4)}, more than 2% off`);
  }
}

// a person's own wants, drawn a day at a time in a real town: coffee and the weekly wants average out to their rates
{
  const town = C.createTown(13);
  C.step(town);
  const household = C.households(town).find(candidate => candidate.members.length === 1);
  const rates = C.todaysWants(town, household).map(function (row) {
    const rate = { coffee: 1.3, goodFood: 2 / 7, asian: 0.5 / 7, french: 0, eatingOut: 2, hunger: 3 }[row.key];
    return { ...row, on: true, rate: rate ?? row.rate };
  });
  const totals = {};
  for (let day = 0; day < DRAWS / 4; day++) {
    town.day++;
    const wants = C.drawTodaysWants(town, household, rates);
    for (const want of wants) {
      totals[want.key] = (totals[want.key] || 0) + want.amount;
    }
  }
  for (const key of ['coffee', 'goodFood', 'asian', 'eatingOut', 'hunger']) {
    const rate = rates.find(row => row.key === key).rate;
    const mean = totals[key] / (DRAWS / 4);
    check(Math.abs(mean / rate - 1) < 0.02, `${key}: drawn ${mean.toFixed(4)} a day on average, its rate is ${rate.toFixed(4)}`);
  }
  check(totals.homeCooking / (DRAWS / 4) === 1, `home cooking should be portions less meals out, 1 every day, averaged ${totals.homeCooking / (DRAWS / 4)}`);
}

if (failures) {
  console.log(`${failures} of ${checks} whole-unit checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`OK: ${checks} whole-unit checks: goods change hands, are made and are kept in whole units, stocks stay within their caps, services are never kept, people want whole units, and draws average out to their rates.`);
}
