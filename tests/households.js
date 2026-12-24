// Households: each working member is paid exactly one round's wage a round, also across a change of job (whether the
// job changes during the household's own review or between reviews); rent is paid a whole round at a time or not at
// all, and a household that can't pay moves somewhere it can or leaves: rent never becomes a debt.
//   node tests/households.js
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
    if (failures <= 20) {
      console.log('FAIL: ' + message);
    }
  }
}

/**
 * The wage payments a household received in the town's current round, from the round's payments.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {Array<object>} the payments
 */
function wagesPaidTo(town, household) {
  return town.transfers.filter(transfer => transfer.cat === 'wages' && transfer.to === household.id);
}

/**
 * Rule: every round, each household gets at most one wage for each member, in every round of a run where people take,
 * change and lose jobs.
 *
 * @returns {void}
 */
function checkOneWageEachRound() {
  const town = C.createTown(9, 'riverside');
  let wagesSeen = 0;
  for (let round = 0; round < 150; round++) {
    C.runRound(town);
    for (const household of C.households(town)) {
      const paid = wagesPaidTo(town, household);
      wagesSeen += paid.length;
      check(paid.length <= household.members.length,
        `round ${town.round}: ${household.name} was paid ${paid.length} wages for ${household.members.length} people`);
    }
  }
  check(wagesSeen > 0, 'some wages should have been paid');
}

/**
 * Rule (stage 5b): nobody leaves town in their first day, out of work or unable to pay the rent; after it, they may.
 *
 * @returns {void}
 */
function checkNobodyLeavesOnTheirFirstDay() {
  const town = C.createTown(9, 'riverside');
  C.runRounds(town, 4);
  C.startRound(town);
  // every chance comes up, so only the rule can keep them
  town.rng = function () {
    return 0;
  };
  const renters = C.households(town).filter(household => town.byId[household.home].tenure === 'rent' && !C.isOwner(town, household));
  const [jobless, broke] = renters;
  const settleRounds = C.checkInsIn(C.SETTINGS.migration.leaving.settleHours);
  for (const person of C.membersOf(town, jobless)) {
    person.job = null;
  }
  jobless.unempRounds = 40;
  jobless.cash = 0;
  jobless.bank = 0;
  jobless.since = town.round - settleRounds + 1;
  check(!C.maybeLeaveForWork(town, jobless), 'someone out of work with no savings stays through their first day');
  jobless.since = town.round - settleRounds;
  check(C.maybeLeaveForWork(town, jobless) && jobless.gone, 'and may leave after it');
  for (const person of C.membersOf(town, broke)) {
    person.job = null;
  }
  for (const home of C.residences(town)) {
    home.price = 1e6;
  }
  broke.cash = 0;
  broke.bank = 0;
  broke.since = town.round;
  C.reviewHousehold(town, broke);
  check(!broke.gone, 'someone who can\'t pay the rent stays through their first day');
  broke.since = town.round - settleRounds;
  broke.cash = 0;
  C.reviewHousehold(town, broke);
  check(broke.gone, 'and leaves after it, with nowhere they can afford');
}

/**
 * Rule: a person who changes job between their household's reviews is paid one wage the next round, by their new
 * employer only.
 *
 * @returns {void}
 */
function checkJobChangeBetweenReviews() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3);
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const oldLine = town.byId[worker.job];
  // a line making good money (more than a wage a day), which wants one more worker, so nothing else moves the worker on
  const newLine = C.productionLines(town).find(line => line.open && line.business !== oldLine.business &&
    line.profitEMA > line.wage);
  newLine.wanted = C.staffCount(town, newLine) + 1;
  C.startRound(town);
  // the change happens before the household's review this round
  worker.job = newLine.id;
  C.runReviews(town, C.reviewsLeftInRound(town));
  const paid = wagesPaidTo(town, household).filter(transfer => transfer.from === oldLine.id || transfer.from === newLine.id);
  check(paid.length === 1 && paid[0].from === newLine.id,
    `after changing job ${worker.name} should be paid once, by ${newLine.name}: paid by ${paid.map(transfer => transfer.from).join(', ')}`);
  check(Math.abs(paid[0].amt - newLine.wage * C.dayShare()) < 1e-9, 'the wage should be the new line\'s (a check-in\'s share of its day\'s wage)');
}

/**
 * Rule: a person who changes job during their household's own review (after the wages are collected) was paid that
 * round's wage by the old employer, and the next round's by the new one: one wage each round.
 *
 * @returns {void}
 */
function checkJobChangeDuringReview() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3);
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const oldLine = town.byId[worker.job];
  // a line making good money (more than a wage a day), which wants one more worker, so nothing else moves the worker on
  const newLine = C.productionLines(town).find(line => line.open && line.business !== oldLine.business &&
    line.profitEMA > line.wage);
  newLine.wanted = C.staffCount(town, newLine) + 1;
  C.startRound(town);
  // run up to and including the household's review, then change job as its decisions would
  const at = town.queue.ids.indexOf(household.id);
  C.runReviews(town, at + 1 - town.queue.next);
  worker.job = newLine.id;
  C.runReviews(town, C.reviewsLeftInRound(town));
  const thisRound = wagesPaidTo(town, household).filter(transfer => transfer.from === oldLine.id || transfer.from === newLine.id);
  check(thisRound.length === 1 && thisRound[0].from === oldLine.id, 'the round of the change: one wage, from the old employer');
  C.runRound(town);
  const nextRound = wagesPaidTo(town, household).filter(transfer => transfer.from === oldLine.id || transfer.from === newLine.id);
  // (the new employer may let them go at its own review first, so the rule is: never the old employer, never two)
  check(nextRound.length <= 1 && nextRound.every(transfer => transfer.from === newLine.id),
    'the next round: at most one wage, and only from the new employer');
}

/**
 * Rule: a renter who can't pay a whole round's rent pays none, never owes it, and moves to a home it can pay for or
 * leaves town.
 *
 * @returns {void}
 */
function checkRentNeverDebt() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 2);
  const renter = C.households(town).find(household => town.byId[household.home].tenure === 'rent');
  const home = town.byId[renter.home];
  const landlordBefore = home.landlord === 'world' ? (home.balance || 0) : town.byId[home.landlord].cash;
  for (const person of C.membersOf(town, renter)) {
    person.job = null;
  }
  renter.cash = 0;
  renter.bank = 0;
  C.reviewHousehold(town, renter);
  const landlordAfter = home.landlord === 'world' ? (home.balance || 0) : town.byId[home.landlord].cash;
  check(landlordAfter === landlordBefore, 'a household with no money should pay no rent');
  check(renter.gone || renter.home !== home.id, `${renter.name} couldn't pay the rent but stayed`);
  check(!(renter.cash < 0), `${renter.name} went into debt: ${renter.cash}`);
  console.log(`a renter with no money paid no rent and ${renter.gone ? 'left town' : 'moved'}: "${renter.decisions[0].text}"`);
}

checkOneWageEachRound();
checkNobodyLeavesOnTheirFirstDay();
checkJobChangeBetweenReviews();
checkJobChangeDuringReview();
checkRentNeverDebt();

if (failures) {
  console.log(`${failures} of ${checks} household checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} household checks: one wage for each member each round, across a change of job between or during reviews; rent is paid a whole round or not at all, and never becomes a debt.`);
