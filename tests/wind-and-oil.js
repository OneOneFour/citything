// Wind and oil power (stage 5b): the wind is one figure for the town each hour, the same however often it is asked and
// for every wind farm; a wind farm makes its full output × the wind, with no fuel; the player can place the town's own
// wind farm and oil plant, public utilities like the town water works; and a private plant opens only when it would pay.
//   node tests/wind-and-oil.js
import * as C from '../src/engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * Drafts one of the town's works beside a road and builds it, on the first tile where it can go.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its building file
 * @returns {{works: Business, bill: object}} the works, and the bill it was built on
 */
function buildTownWorks(town, type) {
  const spot = C.findLot(town, C.BUSINESS_TYPES[type].footprint, undefined, Boolean(C.BUSINESS_TYPES[type].needsFreshWater));
  const draft = C.newDraft();
  draft.items.push({ kind: type, x: spot.x, y: spot.y });
  const result = C.commitDraft(town, draft);
  check(result.ok, `a ${type} should be built (${result.why || (result.bill && result.bill.problems[0])})`);
  return { works: C.businesses(town).find(business => business.type === type), bill: result.bill };
}

/**
 * Rule: the wind stays between its least and 1, drifts smoothly, varies through the day, depends only on the town's seed
 * and the hour, and asking about it changes nothing.
 *
 * @returns {void}
 */
function checkTheWind() {
  const town = C.createTown(5, 'empty');
  const before = C.fingerprintOf(town);
  const least = C.SETTINGS.utilities.wind.least;
  let low = 1;
  let high = 0;
  let total = 0;
  let biggestStep = 0;
  const steps = 24 * 60;
  for (let step = 0; step < steps; step++) {
    const wind = C.windAt(town, step);
    low = Math.min(low, wind);
    high = Math.max(high, wind);
    total += wind;
    biggestStep = Math.max(biggestStep, Math.abs(C.windAt(town, step + 1) - wind));
  }
  check(low >= least && high <= 1, `the wind stays from ${least} to 1 (got ${low.toFixed(2)} to ${high.toFixed(2)})`);
  check(high - low > 0.5, `it varies (from ${low.toFixed(2)} to ${high.toFixed(2)})`);
  check(biggestStep < 0.4, `it drifts, never jumping in an hour (at most ${biggestStep.toFixed(2)})`);
  check(C.windAt(town, 100) === C.windAt(C.createTown(5, 'riverside'), 100), 'the same seed and hour give the same wind');
  check(C.windAt(town, 100) !== C.windAt(C.createTown(6, 'empty'), 100), 'another seed gives another');
  check(C.fingerprintOf(town) === before, 'asking changes nothing');
  console.log(`the wind over 60 days: ${low.toFixed(2)} to ${high.toFixed(2)}, ${(total / steps).toFixed(2)} on average`);
}

/**
 * Rule: a town wind farm costs its file's cost, is a public utility, offers its grid its day ÷ 24 × the wind each hour,
 * and burns nothing; the wind dropping is what makes it offer less.
 *
 * @returns {void}
 */
function checkWindFarm() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const fund = C.townFund(town).cash;
  const { works, bill } = buildTownWorks(town, 'townWind');
  check(bill.total === C.BUSINESS_TYPES.townWind.cost && Math.abs(fund - C.townFund(town).cash - bill.total) < 1e-9, 'the fund pays its cost');
  check(C.isTownOwned(works) && works.cash === 0, 'it is the town\'s, with no cash of its own');
  C.runRounds(town, 8);
  const line = works.lines[0];
  check(C.staffCount(town, line) === 1, `one operator runs it (got ${C.staffCount(town, line)})`);
  const steady = line.capDay / 24;
  for (const step of [1000, 1003, 1010]) {
    check(Math.abs(C.plantPerHour(town, line, step) - steady * C.windAt(town, step)) < 1e-9, 'an hour\'s offer is a 24th of its day × the wind');
  }
  const offers = new Set();
  let made = 0;
  for (let round = 0; round < 8; round++) {
    C.runRounds(town, 1);
    offers.add(line.lastHourOffer.toFixed(3));
    made += line.lastHourSupplied;
  }
  check(offers.size > 4, `its offer changes with the wind (${[...offers].join(', ')})`);
  check(made > 0, 'its power is used');
  check(Object.keys(line.inputStock).length === 0, 'it holds and burns no fuel');
  check(works.open, 'it stays open');
}

/**
 * Rule: the town's oil plant runs as a private one does (oil by truck, round the clock), and the town sets one price for
 * its power apart from its water's.
 *
 * @returns {void}
 */
function checkTownOilPlant() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const { works } = buildTownWorks(town, 'townPower');
  buildTownWorks(town, 'townWater');
  C.setTownPrice(town, 'power', 0.2);
  C.runRounds(town, 12);
  const line = works.lines[0];
  check(line.price === 0.2 && C.townPriceMode(town, 'power') === 'set', 'it charges the price the player sets');
  check(C.townPriceMode(town, 'water') === 'market', 'the town\'s water still follows the market');
  check(line.lastHourSupplied > 0, 'the cheapest offer on its grid is used first');
  const oil = Object.keys(works.yOut || {}).filter(key => key === 'oil' || key.startsWith('oil'));
  check(Object.keys(line.inputStock).some(key => key.startsWith('oil')) && oil.length > 0, `it buys oil (holds ${JSON.stringify(line.inputStock)}, paid for ${Object.keys(works.yOut || {}).join(', ')})`);
  C.setTownPriceMode(town, 'power', 'market');
  C.runRounds(town, 2);
  check(line.price !== 0.2, 'following the market, the pricing rule sets its price again');
}

/**
 * Rule: a private plant opens only when yesterday's hours would have paid it (a peak running short isn't reason enough),
 * and its reason says so.
 *
 * @returns {void}
 */
function checkPrivatePlantsOpenWhenTheyPay() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 12);
  const margin = 1 + C.SETTINGS.utilities.entryMargin;
  for (const type of ['wind', 'power']) {
    for (const entry of C.gridsWantingPlant(town, type)) {
      check(entry.estimate.revenue >= margin * entry.estimate.cost, `a ${type} plant is wanted only where it would pay`);
    }
  }
  const key = C.gridKeyOf(town, 'power', C.households(town)[0].id);
  // the grid's busiest hour short for days, but dear plants everywhere cheaper than a new one: nobody opens
  for (const entry of Object.values(town.grid.peaks.power)) {
    entry.shortDays = 9;
  }
  for (const line of C.linesMaking(town, 'power')) {
    line.price = 0.01;
    line.capDay = 1e6;
    line.wanted = C.maxWorkersOf(line);
  }
  check(!C.gridsWantingPlant(town, 'power').some(entry => entry.key === key), 'a short peak alone opens no plant');
  // on a grid of its own with no rivals, wind sells all it makes, and pays
  const estimate = C.entryEstimate(town, 'wind', key);
  check(estimate && estimate.crew === 1, 'a would-be wind farm is worked out hour by hour with its one worker');
}

checkTheWind();
checkWindFarm();
checkTownOilPlant();
checkPrivatePlantsOpenWhenTheyPay();

if (failures) {
  console.log(`${failures} of ${checks} wind and oil checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} wind and oil checks: one wind for the town, drifting by the hour; a wind farm makes its output × the wind with no fuel; the town's own wind farm and oil plant are public utilities with a price of their own; private plants open only when they would pay.`);
