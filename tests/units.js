// Wants in whole units: a want's rate is drawn as whole units (1.3 is 1, or 2 three times in ten), and the draws average
// out to the rates, for single draws and for a person's wants drawn a round at a time. (Whole units of goods, every
// round of every starting town, are checked in tests/invariants.js.)
//   node tests/units.js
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
 * Whether a number is whole, to within rounding.
 *
 * @param {number} value - the number
 * @returns {boolean} true if it's within a millionth of a whole number
 */
function isWhole(value) {
  return Math.abs(value - Math.round(value)) < 1e-6;
}

// ----- wants drawn from rates average out to the rates -------------------------------------------------------------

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
    check(Math.abs(mean / rate - 1) < 0.02, `draws from a rate of ${rate} a round average ${mean.toFixed(4)}, more than 2% off`);
  }
}

// a person's own wants, drawn a round at a time in a real town: coffee and the weekly wants average out to their rates
{
  const town = C.createTown(13);
  C.runRound(town);
  const household = C.households(town).find(candidate => candidate.members.length === 1);
  const rates = C.todaysWants(town, household).map(function (row) {
    const rate = { coffee: 1.3, goodFood: 2 / 7, asian: 0.5 / 7, french: 0, eatingOut: 2, hunger: 3 }[row.key];
    return { ...row, on: true, rate: rate ?? row.rate };
  });
  const totals = {};
  for (let round = 0; round < DRAWS / 4; round++) {
    town.round++;
    const wants = C.drawTodaysWants(town, household, rates);
    for (const want of wants) {
      totals[want.key] = (totals[want.key] || 0) + want.amount;
    }
  }
  for (const key of ['coffee', 'goodFood', 'asian', 'eatingOut', 'hunger']) {
    const rate = rates.find(row => row.key === key).rate;
    const mean = totals[key] / (DRAWS / 4);
    check(Math.abs(mean / rate - 1) < 0.02, `${key}: drawn ${mean.toFixed(4)} a round on average, its rate is ${rate.toFixed(4)}`);
  }
  check(totals.homeCooking / (DRAWS / 4) === 1, `home cooking should be portions less meals out, 1 every round, averaged ${totals.homeCooking / (DRAWS / 4)}`);
}

if (failures) {
  console.log(`${failures} of ${checks} want checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`OK: ${checks} want checks: wants are drawn in whole units and the draws average out to their rates.`);
}
