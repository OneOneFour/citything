// The street clock (src/engine/street.js): a round's reviews are spread evenly over its street minutes; a round takes
// economy.roundStreetMinutes (120) street minutes whether the town has 1 agent, about 45 or about 1,200; the street
// clock counts the time of day; and a town run through advanceStreet reaches the same economy as the same town run
// headless with runRound.
//   node tests/street.js
import * as C from '../src/engine-node.js';
import { createSyntheticTown } from '../src/engine/synthetic-town.js';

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

const ROUND = C.SETTINGS.economy.roundStreetMinutes;

/**
 * A town with nothing in it: a map with one road, so its only agent is the town itself.
 *
 * @returns {Town} the town
 */
function emptyTown() {
  return C.createTown(5, {
    label: 'An empty town',
    map: { size: [20, 20], roads: [[0, 5, 19, 5]], outside: [0, 5] },
    firms: [],
    homes: [],
    households: [],
    householdNames: ['Ada'],
  });
}

/**
 * Rule: by the end of minute m of a round, floor(N × m ÷ 120) of its N reviews have run, every minute of the round;
 * and the round ends, and the next begins, when its 120th minute ends.
 *
 * @param {string} label - what to call the town
 * @param {Town} town - the town
 * @returns {void}
 */
function checkSpread(label, town) {
  C.advanceStreet(town, 1);
  const round = town.round;
  const total = town.queue.ids.length;
  let uneven = 0;
  if (town.queue.next !== C.reviewsDueBy(total, 1)) uneven++;
  for (let minute = 2; minute < ROUND; minute++) {
    C.advanceStreet(town, 1);
    if (town.round !== round || town.queue.next !== Math.floor(total * minute / ROUND)) {
      uneven++;
    }
  }
  check(uneven === 0, `${label}: the reviews done should be floor(N × m ÷ ${ROUND}) at every minute; ${uneven} minutes weren't`);
  check(town.round === round && town.queue.next < total || total === 1,
    `${label}: the round should still be going at minute ${ROUND - 1}`);
  C.advanceStreet(town, 1);
  check(town.round === round + 1 && town.queue.next === 0,
    `${label}: the next round should begin when minute ${ROUND} ends (round ${town.round}, ${town.queue.next} done)`);
  // and the next round takes 120 minutes too
  C.advanceStreet(town, ROUND - 1);
  check(town.round === round + 1, `${label}: the second round should still be going after ${ROUND - 1} more minutes`);
  C.advanceStreet(town, 1);
  check(town.round === round + 2, `${label}: the second round should end after ${ROUND} minutes`);
  console.log(`${label}: ${total} agents, a round every ${ROUND} street minutes, about ${(total / ROUND).toFixed(2)} reviews a minute`);
}

/**
 * Rule: the street clock counts minutes from street.startHour, and the time of day wraps at midnight.
 *
 * @returns {void}
 */
function checkClock() {
  const town = emptyTown();
  const street = C.streetOf(town);
  check(street.minute === C.SETTINGS.street.startHour * 60, 'a new street clock should start at street.startHour');
  C.advanceStreet(town, C.MINUTES_PER_DAY);
  check(C.streetDayOf(street.minute) === 1, 'after 1,440 minutes it should be the next street day');
  check(C.minuteOfDay(street.minute) === C.SETTINGS.street.startHour * 60, 'and the same time of day');
  check(town.round === C.MINUTES_PER_DAY / ROUND, `a street day should hold ${C.MINUTES_PER_DAY / ROUND} rounds, not ${town.round}`);
}

/**
 * Rule: the economy's result doesn't depend on the street clock. Riverside run for some rounds through advanceStreet
 * (traffic and all) has the same fingerprint as Riverside run headless with runRound for the same rounds; checked at
 * several points, and with a business opened along the way.
 *
 * @param {number} seed - the seed
 * @param {number} rounds - how many rounds
 * @returns {void}
 */
function checkHeadlessEqualsStreet(seed, rounds) {
  const headless = C.createTown(seed, 'riverside');
  const onStreet = C.createTown(seed, 'riverside');
  let differences = 0;
  for (let round = 0; round < rounds; round++) {
    if (round === 20) {
      C.actions.cafe(headless);
      C.actions.cafe(onStreet);
    }
    C.runRound(headless);
    C.startRound(headless);
    C.advanceStreet(onStreet, ROUND);
    if (C.fingerprintOf(headless) !== C.fingerprintOf(onStreet)) {
      differences++;
      if (differences === 1) {
        console.log(`  first difference after round ${round}: ${C.fingerprintOf(headless)} headless, ${C.fingerprintOf(onStreet)} on the street`);
      }
    }
  }
  check(differences === 0, `seed ${seed}: the headless and on-street fingerprints should match after every round; ${differences} of ${rounds} didn't`);
  console.log(`headless = street, seed ${seed}: ${rounds} rounds, fingerprint ${C.fingerprintOf(onStreet)}`);
}

/**
 * Rule: the Very fast speed runs reviews without the street; afterwards the round's street minute matches how far its
 * queue has got, and the round still ends at its 120th minute.
 *
 * @returns {void}
 */
function checkEconomyOnly() {
  const town = C.createTown(5, 'riverside');
  C.advanceStreet(town, 10);
  const minuteBefore = town.street.minute;
  const round = town.round;
  const total = town.queue.ids.length;
  C.runEconomyOnly(town, Math.floor(total / 2) - town.queue.next);
  check(town.street.minute === minuteBefore, 'the street clock should stand still at Very fast');
  check(C.reviewsDueBy(total, town.street.roundMinute) >= town.queue.next, 'the round minute should have caught up with the queue');
  C.advanceStreet(town, ROUND - town.street.roundMinute);
  check(town.round === round + 1 && town.queue.next === 0, 'the round should end at its 120th minute after Very fast');
}

checkClock();
checkSpread('an empty town', emptyTown());
checkSpread('riverside', C.createTown(5, 'riverside'));
checkSpread('a synthetic town', createSyntheticTown(5, 1650));
checkEconomyOnly();
checkHeadlessEqualsStreet(5, 60);
checkHeadlessEqualsStreet(9, 60);

if (failures) {
  console.log(`${failures} of ${checks} street checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} street checks: reviews spread evenly over a round of ${ROUND} street minutes for 1, dozens or ` +
  'over a thousand agents; the clock counts the time of day; Very fast keeps the round in step; and the headless and ' +
  'on-street fingerprints match.');
