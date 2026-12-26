// Why people are out of work (stage 5c, engine work.js): each reason shows when it is true and not otherwise, everyone
// without a job is in exactly one group, and the groups add up to the town's count, round after round.
//   node tests/work.js
import * as C from './engine-node.js';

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
 * Riverside past its first days, with every job filled or closed but those a test opens.
 *
 * @returns {Town} the town
 */
function settledTown() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 12);
  for (const line of C.productionLines(town)) line.wanted = C.staffCount(town, line);
  return town;
}

/**
 * Someone of a household of a size, in a home, made to have been in town a while, with nobody in it working.
 *
 * @param {Town} town - the town
 * @param {number} size - how many people the household has
 * @returns {Person} one of them
 */
function idlePerson(town, size) {
  const household = C.households(town).find(each => each.home && C.membersOf(town, each).length === size);
  household.since = town.round - 100;
  for (const member of C.membersOf(town, household)) member.job = null;
  for (const line of C.productionLines(town)) line.wanted = C.staffCount(town, line);
  return C.membersOf(town, household)[0];
}

/**
 * Explanation test: each reason, from the state that makes it true, and gone when that state is.
 *
 * @returns {void}
 */
function checkReasons() {
  const town = settledTown();
  const person = idlePerson(town, 2);
  const household = C.householdOf(town, person);
  check(C.openJobCount(town) === 0 && C.whyOutOfWork(town, person) === 'noJob', `with no job open, that is why (got ${C.whyOutOfWork(town, person)})`);

  const line = C.productionLines(town).find(each => C.isOpen(each) && C.staffCount(town, each) > 0);
  line.wanted = C.staffCount(town, line) + 1;
  check(C.openJobCount(town) > 0 && C.whyOutOfWork(town, person) === 'looking', `with a job open they can get to, they are looking (got ${C.whyOutOfWork(town, person)})`);

  household.since = town.round;
  check(C.whyOutOfWork(town, person) === 'justArrived', 'someone who came today has just arrived');
  household.since = town.round - 100;

  const partner = C.membersOf(town, household).find(member => member !== person);
  partner.job = line.id;
  check(C.whyOutOfWork(town, person) === 'partnerWorks', 'with their partner working, that comes first');
  partner.job = null;

  // the road round the business with the open job is taken up: nobody can get there
  line.wanted = C.staffCount(town, line) + 1;
  const lot = line.business.lot;
  for (let y = lot.y - 1; y <= lot.y + lot.h; y++) {
    for (let x = lot.x - 1; x <= lot.x + lot.w; x++) {
      if (C.tileAt(town, x, y) === 'road') C.removeRoad(town, x, y);
    }
  }
  check(C.isCutOff(town, line.business), 'set-up: the business is cut off');
  check(C.whyOutOfWork(town, person) === 'cantReach', `with the only open job cut off, they can't reach one (got ${C.whyOutOfWork(town, person)})`);
}

/**
 * Invariant: in every round, the groups hold everyone without a job once, and add up to the bar's figure.
 *
 * @returns {void}
 */
function checkAddsUp() {
  const seen = new Set();
  for (const townKey of ['riverside', 'millbrook']) {
    const town = C.createTown(9, townKey);
    for (let round = 0; round < 60; round++) {
      C.runRound(town);
      const groups = C.outOfWorkByReason(town);
      const everyone = groups.flatMap(group => group.people);
      groups.forEach(group => seen.add(group.reason));
      if (everyone.length !== C.outOfWorkCount(town) || new Set(everyone).size !== everyone.length || everyone.some(person => person.job)) {
        check(false, `${townKey} round ${round}: ${everyone.length} in the groups, ${C.outOfWorkCount(town)} out of work`);
        return;
      }
    }
  }
  check(seen.size >= 3, `the runs show several reasons (${[...seen].join(', ')})`);
}

checkReasons();
checkAddsUp();

if (failures) {
  console.log(`${failures} of ${checks} work checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} work checks: each reason for being out of work shows when it is true; everyone out of work is in one group, and the groups add up to the town's count.`);
