// The price history (stage 3b): once a day the town keeps each good and quality's cheapest price in town and its
// import and export price, for the last 30 days; the trend reads them back oldest first; and it is saved with the town.
//   node tests/prices.js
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

const town = C.createTown(5, 'riverside');
// a town starts at 06:00, the day's second check-in: this many check-ins end with the third day's last
C.runRounds(town, 3 * C.checkInsPerDay() - 1);
check(town.priceDays.length === 3, `3 days run, 3 days of prices kept (got ${town.priceDays.length})`);
const today = town.priceDays[town.priceDays.length - 1];
const produce = today.prices[C.priceKey('produce', 'standard')];
check(produce && produce[0] === C.cheapestInTown(town, 'produce', 'standard'), 'today\'s local price is the cheapest seller\'s');
check(produce && produce[1] === C.importPrice(town, 'produce', 'standard'), 'today\'s import price is the gateway\'s');
const trend = C.priceTrend(town, 'produce', 'standard');
check(trend.length === 3 && trend[0].day < trend[2].day, 'the trend reads the days back oldest first');
C.runRounds(town, 40 * C.checkInsPerDay());
check(town.priceDays.length === C.PRICE_DAYS_KEPT, `only the last ${C.PRICE_DAYS_KEPT} days are kept (got ${town.priceDays.length})`);
const loaded = C.loadTown(C.saveTown(town));
check(JSON.stringify(loaded.priceDays) === JSON.stringify(town.priceDays), 'the price history is saved with the town');

if (failures) {
  console.log(`${failures} price history checks failed`);
  process.exit(1);
}
console.log('OK: once a day the town keeps each good\'s cheapest price in town, import and export price, for 30 days; the trend reads them oldest first; they are saved.');
