// What a would-be shop expects to sell (stage 5b): a whole day's sales, at the check-ins it would be open, so the
// estimate is about the same whatever time of day the town asks, and never zero for being asked at night.
//   node tests/shop-estimate.js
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
 * A settled Riverside with one kind of business taken away (so a new one has customers to win).
 *
 * @returns {Town} the town
 */
function townWithoutNoodles() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 20);
  for (const business of C.businesses(town)) {
    if (business.type === 'noodle' && business.open) {
      C.closeBusiness(town, business, 'closed for the test');
    }
  }
  C.runRounds(town, 1);
  return town;
}

/**
 * Rule: asked at each check-in of the day, the estimate stays about the same, night included.
 *
 * @returns {void}
 */
function checkSameAtAnyHour() {
  const town = townWithoutNoodles();
  const profile = C.BUSINESS_TYPES.noodle.lines[0];
  const found = [];
  for (let checkIn = 0; checkIn < C.checkInsPerDay(); checkIn++) {
    C.runRounds(town, 1);
    found.push(C.shopDemandAt(town, profile, 'standard', 12));
  }
  const most = Math.max(...found);
  const least = Math.min(...found);
  check(least > 0, `a noodle bar should expect customers whenever it is asked (got ${found.map(x => x.toFixed(1)).join(', ')})`);
  check(least > 0.6 * most, `the estimate should be about the same at any hour (got ${found.map(x => x.toFixed(1)).join(', ')})`);
  console.log(`a noodle bar expects ${found.map(x => x.toFixed(0)).join(', ')} meals a day, asked at each check-in`);
}

/**
 * Rule: the estimate is the day's wants due, added up over its check-ins, and only at the ones it would be open in.
 *
 * @returns {void}
 */
function checkCountsOpenHours() {
  const town = townWithoutNoodles();
  const household = C.households(town).find(each => each.wantRates && each.shopping);
  const portions = household.wantRates.filter(row => row.key === 'hunger').reduce((total, row) => total + row.rate, 0);
  let due = 0;
  for (let checkIn = 0; checkIn < C.checkInsPerDay(); checkIn++) {
    const wants = C.wantsDueAt(town, household, household.wantRates, checkIn);
    due += wants.filter(want => want.key === 'hunger').reduce((total, want) => total + want.amount, 0);
  }
  check(due === portions, `the day's check-ins should add up to its portions: ${due} against ${portions}`);
  const again = JSON.stringify(C.wantsDueAt(town, household, household.wantRates, 2).map(want => want.amount));
  check(again === JSON.stringify(C.wantsDueAt(town, household, household.wantRates, 2).map(want => want.amount)), 'asking again gives the same wants');
  const free = { key: 'candidate', good: 'meals', quality: 'enhanced', adds: {}, addsKey: '', firm: {}, price: 0.01, q: 1 };
  const allDay = C.wouldBuyInADay(town, household, free, [0, 1, 2, 3]);
  const evening = C.wouldBuyInADay(town, household, free, [3]);
  check(allDay > evening && evening > 0, `a place open all day sells more than one open for dinner only (${allDay} against ${evening})`);
}

/**
 * Rule: working out an estimate changes nothing about the town (no random numbers drawn, no household touched).
 *
 * @returns {void}
 */
function checkChangesNothing() {
  const town = townWithoutNoodles();
  const before = C.fingerprintOf(town);
  C.shopDemandAt(town, C.BUSINESS_TYPES.cafe.lines[0], 'standard', 10);
  check(C.fingerprintOf(town) === before, 'an estimate should leave the town as it was');
}

// nothing opens by itself during these checks, so no rival takes the would-be shop's customers between two askings
C.SETTINGS.earlyGame.untilHouseholds = 0;
for (const key of ['noneChancePerDay', 'chancePerDay', 'newQualityChancePerDay']) {
  C.SETTINGS.entry[key] = 0;
}

checkSameAtAnyHour();
checkCountsOpenHours();
checkChangesNothing();

if (failures) {
  console.log(`${failures} of ${checks} shop estimate checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} shop estimate checks: a would-be shop's sales are a whole day's, at the check-ins it would be open, and asking changes nothing.`);
