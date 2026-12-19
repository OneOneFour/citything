// Wants in whole units (stage 2b): the due rule turns a daily rate into whole units at particular check-ins that add up
// to the rate, day by day and over the days, with people's timings spread over the day; and a person's wants worked
// out a check-in at a time add up to their daily rates. (Whole units of goods, every check-in of every starting town,
// are checked in tests/invariants.js.)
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

// ----- the due rule: whole units at check-ins that add up to the daily rate ---------------------------------------------

{
  const days = 300;
  const checkIns = days * C.checkInsPerDay();
  for (const rate of [0.0714, 0.29, 0.5, 1.3, 2.6, 7]) {
    for (const key of ['n1|coffee', 'n2|hunger', 'n3|power']) {
      let total = 0;
      let worstDay = 0;
      let dayTotal = 0;
      for (let round = 0; round < checkIns; round++) {
        const due = C.unitsDue(rate, round, key);
        check(isWhole(due) && due >= 0, `units due from ${rate} a day gave ${due}`);
        total += due;
        dayTotal += due;
        if (C.checkInOfDay(round) === C.checkInsPerDay() - 1) {
          worstDay = Math.max(worstDay, Math.abs(dayTotal - rate));
          dayTotal = 0;
        }
      }
      check(Math.abs(total - rate * days) <= 1, `${rate} a day over ${days} days should come to ${rate * days} units, not ${total}`);
      check(worstDay < 1 + 1e-9, `any one day's units of ${rate} a day should be within one of it, not ${worstDay} off`);
    }
  }
  // people's offsets spread a once-a-day want over the day's check-ins
  const byCheckIn = new Array(C.checkInsPerDay()).fill(0);
  for (let person = 0; person < 400; person++) {
    for (let round = 0; round < C.checkInsPerDay(); round++) {
      byCheckIn[round] += C.unitsDue(1, round, 'n' + person + '|eatingOut');
    }
  }
  const fewest = Math.min(...byCheckIn);
  check(fewest > 400 / C.checkInsPerDay() * 0.6, `400 people's daily meal should be spread over the check-ins, not ${byCheckIn.join(', ')}`);
  console.log(`due rule: 400 people's one meal a day fell ${byCheckIn.join(', ')} at the day's ${C.checkInsPerDay()} check-ins`);
}

// a person's own wants, worked out a check-in at a time in a real town, add up to their daily rates
{
  const town = C.createTown(13, 'riverside');
  C.runRound(town);
  const household = C.households(town).find(candidate => candidate.members.length === 1);
  const rates = C.todaysWants(town, household).map(function (row) {
    const rate = { coffee: 1.3, goodFood: 2 / 7, asian: 0.5 / 7, french: 0, eatingOut: 2, hunger: 3 }[row.key];
    return { ...row, on: true, rate: rate ?? row.rate };
  });
  const days = 2000;
  const totals = {};
  for (let round = 0; round < days * C.checkInsPerDay(); round++) {
    town.round++;
    const wants = C.drawTodaysWants(town, household, rates);
    for (const want of wants) {
      check(isWhole(want.amount), `${want.key}: ${want.amount} isn't whole`);
      totals[want.key] = (totals[want.key] || 0) + want.amount;
    }
  }
  for (const key of ['coffee', 'goodFood', 'asian', 'eatingOut', 'hunger']) {
    const rate = rates.find(row => row.key === key).rate;
    const mean = totals[key] / days;
    // the shares (good food, Asian food) are handed out by chance: allow 4 standard deviations of that, or 2%
    const tolerance = Math.max(0.02, 4 / Math.sqrt(rate * days));
    check(Math.abs(mean / rate - 1) < tolerance, `${key}: ${mean.toFixed(4)} a day on average, its rate is ${rate.toFixed(4)}`);
  }
  const homeCooking = totals.homeCooking / days;
  check(Math.abs(homeCooking - 1) < 0.02, `home cooking should be portions less meals out, 1 a day, averaged ${homeCooking}`);
}

if (failures) {
  console.log(`${failures} of ${checks} want checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`OK: ${checks} want checks: units fall due whole and add up to their daily rates, spread over the day, and a person\'s wants do too.`);
}
