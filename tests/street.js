// The street clock (src/engine/street.js): a round's reviews are spread evenly over its street minutes; a round takes
// time.checkInMinutes street minutes whether the town has 1 agent, about 45 or about 1,200; the street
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

const ROUND = C.SETTINGS.time.checkInMinutes;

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
 * Rule: the street clock counts minutes from time.startHour, and the time of day wraps at midnight.
 *
 * @returns {void}
 */
function checkClock() {
  const town = emptyTown();
  const street = C.streetOf(town);
  check(street.minute === C.SETTINGS.time.startHour * 60, 'a new street clock should start at time.startHour');
  C.advanceStreet(town, C.MINUTES_PER_DAY);
  check(C.streetDayOf(street.minute) === 1, 'after 1,440 minutes it should be the next street day');
  check(C.minuteOfDay(street.minute) === C.SETTINGS.time.startHour * 60, 'and the same time of day');
  const roundsADay = C.MINUTES_PER_DAY / ROUND;
  check(town.round === C.firstRound() + roundsADay, `a street day should hold ${roundsADay} check-ins, not ${town.round - C.firstRound()}`);
  check(C.dayOfRound(town.round) === C.streetDayOf(street.minute), 'the economy\'s day should be the street clock\'s day');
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
 * Rule (stage 3h): on the street, flow k of a check-in runs in its k-th street hour, so a card's "last hour" changes
 * every street hour.
 *
 * @param {string} label - the town's name, for messages
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function checkFlowsHourly(label, town) {
  C.advanceStreet(town, C.SETTINGS.time.checkInMinutes - C.streetOf(town).roundMinute);
  const flowHours = C.flowMinutes() / 60;
  let inTheirHour = 0;
  let flows = 0;
  const round = town.queue.round;
  for (let minute = 1; minute <= C.SETTINGS.time.checkInMinutes; minute++) {
    const before = town.queue.flowsDone || 0;
    C.advanceStreet(town, 1);
    // the check-in's last minute ends its queue (every flow run) and starts the next
    let after = town.queue.flowsDone;
    if (town.queue.round !== round) {
      after = C.flowsPerCheckIn();
    }
    for (let flow = before + 1; flow <= after; flow++) {
      flows++;
      const hour = Math.ceil(minute / 60 / flowHours);
      if (hour === flow) inTheirHour++;
    }
  }
  check(flows === C.flowsPerCheckIn(), `${label}: ${C.flowsPerCheckIn()} flows in a check-in on the street (got ${flows})`);
  check(inTheirHour === flows, `${label}: each flow runs in its own street hour (${inTheirHour} of ${flows})`);
}

checkClock();
checkSpread('an empty town', emptyTown());
checkSpread('riverside', C.createTown(5, 'riverside'));
checkSpread('a synthetic town', createSyntheticTown(5, 1650));
checkFlowsHourly('riverside', C.createTown(5, 'riverside'));
checkFlowsHourly('a synthetic town', createSyntheticTown(5, 1650));
checkHeadlessEqualsStreet(5, 60);
checkHeadlessEqualsStreet(9, 60);

if (failures) {
  console.log(`${failures} of ${checks} street checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} street checks: reviews spread evenly over a round of ${ROUND} street minutes for 1, dozens or ` +
  'over a thousand agents; the clock counts the time of day; each flow runs in its own street hour; and the headless and ' +
  'on-street fingerprints match.');
