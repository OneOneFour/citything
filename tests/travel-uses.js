// The economy's four uses of travel (plan, section 3.4; stage 5 task 6), each checked as a rule: a longer commute lowers
// a job's worth (choosing); a longer trip lowers contentment; a worker who gets to work late adds nothing to the hourly
// flows before they arrive, and what they missed isn't made up; a delivery held up in traffic arrives short, and an
// export held up isn't sold; and trips that fail lower a place's appeal, until it is no option at all.
//   node tests/travel-uses.js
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
 * Riverside after a day of check-ins.
 *
 * @returns {Town} the town
 */
function settledTown() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, C.checkInsPerDay());
  return town;
}

/**
 * A trip message from a household's home.
 *
 * @param {Household} household - the household
 * @param {Person} person - who made it
 * @param {string} to - where to
 * @param {number} minutes - how long it took
 * @param {boolean} [gotThrough] - true unless it failed
 * @returns {object} the message
 */
function tripFromHome(household, person, to, minutes, gotThrough) {
  return {
    kind: 'trip', who: person.id, from: household.home, to, purpose: 'work', mode: 'walk', minutes,
    gotThrough: gotThrough !== false,
  };
}

/**
 * Rule (choosing): the same job is worth less with a longer commute, so of two jobs at the same pay the nearer wins.
 *
 * @returns {void}
 */
function checkChoosing() {
  const town = settledTown();
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const line = town.byId[worker.job];
  household.tripMinutes = { [line.business.id]: 10 };
  const near = C.jobValue(town, household, line);
  household.tripMinutes = { [line.business.id]: 400 };
  const far = C.jobValue(town, household, line);
  check(far < near && near <= line.wage + 1e-9, `a longer commute should make the job worth less ($${near.toFixed(2)} → $${far.toFixed(2)} a day)`);
  const other = C.productionLines(town).find(each => each !== line && each.business !== line.business);
  const savedWage = other.wage;
  other.wage = line.wage;
  household.tripMinutes = { [line.business.id]: 400, [other.business.id]: 10 };
  check(C.bestJob(town, household, [line, other]) === other, 'of two jobs at the same pay, the nearer should win');
  other.wage = savedWage;
}

/**
 * Rule (contentment): how a trip feels falls with its minutes, so a household's long trips lower its contentment.
 *
 * @returns {void}
 */
function checkContentment() {
  const near = C.createTown(5, 'riverside');
  const far = C.createTown(5, 'riverside');
  C.runRounds(near, 2);
  C.runRounds(far, 2);
  const places = C.businesses(far).map(business => business.id);
  /**
   * Sets every household's minutes to every place.
   *
   * @param {Town} town - the town
   * @param {number} minutes - the minutes
   * @returns {void}
   */
  function setMinutes(town, minutes) {
    for (const household of C.households(town)) {
      household.tripMinutes = {};
      for (const place of places) household.tripMinutes[place] = minutes;
    }
  }
  const average = (town, field) => C.households(town).reduce((sum, each) => sum + each[field], 0) / C.households(town).length;
  // one daytime check-in (at night nobody shops, so trips don't count)
  setMinutes(near, 5);
  setMinutes(far, 600);
  C.runRounds(near, 1);
  C.runRounds(far, 1);
  check(average(far, 'travelFeel') < average(near, 'travelFeel'),
    `long trips should feel worse (${average(far, 'travelFeel').toFixed(2)} vs ${average(near, 'travelFeel').toFixed(2)})`);
  check(average(far, 'contentmentToday') < average(near, 'contentmentToday'),
    `long trips should lower contentment (${average(far, 'contentmentToday').toFixed(3)} vs ${average(near, 'contentmentToday').toFixed(3)})`);
}

/**
 * Rule (lateness): a flow's units are cut by the share of the hour the staff weren't at work, those units count as
 * done (the review's catch-up doesn't make them), and the line's lateShare says so at its next review.
 *
 * @returns {void}
 */
function checkLateness() {
  const town = settledTown();
  const line = C.productionLines(town).find(each => each.open && C.isStorable(C.productOf(each)) && C.staffCount(town, each) > 0 && each.toMake > 4);
  if (!line) {
    check(false, 'Riverside should have a line making a storable good with a plan of more than 4 units');
    return;
  }
  line.madeOfPlan = 0;
  line.lateLostPart = 0;
  line.gridLostPart = 0;
  const stockBefore = C.currentStock(line);
  const made = C.makeDue(town, line, 4, 1, 0.5);
  check(made === 2, `staff there for half the hour should make half the flow's 4 units (made ${made})`);
  check(line.madeOfPlan === 4, 'the units missed should count as done');
  const plan = line.toMake;
  C.catchUpOutput(town, line);
  const caughtUp = C.currentStock(line) - stockBefore - made;
  check(caughtUp === plan - 4, `the catch-up should make only the rest of the plan (${caughtUp} of ${plan - 4}), not what was missed`);
  // on the street: a worker who hasn't got to work by the flow adds nothing
  const worker = C.staffOf(town, line)[0];
  const day = 5;
  const hours = line.profile.hours || [8, 18];
  const hour = day * 1440 + (hours[0] + 1) * 60;
  town.street = { minute: hour, roundMinute: 0, liveDay: day };
  worker.workArrival = { day, minute: hour + 60 };
  const staff = C.staffOf(town, line);
  const presence = C.staffPresence(town, staff, hours, hour, hour + 60);
  check(presence <= (staff.length - 1) / staff.length + 1e-9, 'a worker arriving after the hour should add nothing to it');
}

/**
 * Rule (freight): deliveries that don't get through lower the share that arrives, so a buyer's order arrives short;
 * an export truck that doesn't reach the gateway leaves its goods unsold.
 *
 * @returns {void}
 */
function checkFreight() {
  const town = settledTown();
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const gateway = town.gateways[0];
  for (let truck = 0; truck < 10; truck++) {
    C.sendTravelMessage(town, shop.business.id, {
      kind: 'delivery', who: shop.business.id, from: gateway.id, to: shop.business.id, purpose: 'produce', minutes: 0,
      gotThrough: false, arrivedAt: 2000, heldAt: { junction: '10,10', minutes: 30 },
    });
  }
  C.foldTravelMessages(town, shop.business);
  const share = C.deliveryShare(town, gateway.id, shop.id);
  check(share < 0.1, `ten trucks held up should leave the share from the gateway near 0 (${share.toFixed(3)})`);
  check(shop.business.trucksToday && shop.business.trucksToday.heldUp === 10, 'the day\'s tally should count the trucks that didn\'t get through');
  const bought = C.importGoods(town, shop.id, 'produce', 'standard', 50);
  // a late truck counts for less: (clear road + slack) ÷ its minutes
  const slack = C.SETTINGS.travel.deliverySlackMinutes;
  const late = C.onTimeShare({ gotThrough: true, freeMinutes: 10, minutes: 3 * (10 + slack) });
  check(Math.abs(late - 1 / 3) < 1e-9, `a truck taking three times the clear road and slack should count a third (${late})`);
  check(C.onTimeShare({ gotThrough: true, freeMinutes: 10, minutes: 10 + slack }) === 1, 'a truck within the slack should count in full');
  check(bought.units < 5, `of 50 units ordered, few should arrive (${bought.units})`);
  // an export: its trucks to the gateway held up
  const exporter = C.productionLines(town).find(line => C.isExporter(line) && C.isStorable(C.productOf(line)));
  if (!exporter) {
    check(false, 'Riverside should have an exporter');
    return;
  }
  for (let truck = 0; truck < 10; truck++) {
    C.sendTravelMessage(town, exporter.business.id, {
      kind: 'delivery', who: exporter.business.id, from: exporter.business.id, to: gateway.id, purpose: C.productOf(exporter),
      minutes: 0, gotThrough: false, arrivedAt: 2000,
    });
  }
  C.foldTravelMessages(town, exporter.business);
  check(C.exportShare(town, exporter.id, gateway.id) < 0.1, 'held-up export trucks should lower the exporter\'s share to the gateway');
  C.addUnits(exporter.outputStock, C.productOf(exporter), exporter.quality, 40);
  exporter.exportPays = true;
  const stockBefore = C.currentStock(exporter);
  const soldBefore = exporter.exportT || 0;
  C.exportLeftover(town, exporter);
  const sold = (exporter.exportT || 0) - soldBefore;
  check(sold < 4 && C.currentStock(exporter) >= stockBefore - 4, `held-up exports should mostly stay unsold (sold ${sold} of ${stockBefore})`);
}

/**
 * Rule (failed trips): the share of a household's trips to a place that fail lowers its appeal; past
 * travel.unreachableFailShare the place is no option (its minutes are Infinity).
 *
 * @returns {void}
 */
function checkFailedTrips() {
  const town = settledTown();
  const household = C.households(town)[0];
  const person = town.byId[household.members[0]];
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const before = C.tripFeel(town, household, shop.business.id);
  C.sendTravelMessage(town, household.id, tripFromHome(household, person, shop.business.id, 0, false));
  C.foldTravelMessages(town, household);
  const after = C.tripFeel(town, household, shop.business.id);
  check(after < before, `a failed trip should make the place feel worse (${before.toFixed(3)} → ${after.toFixed(3)})`);
  for (let trip = 0; trip < 20; trip++) {
    C.sendTravelMessage(town, household.id, tripFromHome(household, person, shop.business.id, 0, false));
  }
  C.foldTravelMessages(town, household);
  check(C.tripMinutes(town, household, shop.business.id) === Infinity, 'a place none of its trips reach should be no option');
  check(!C.isReachableFrom(town, household, shop), 'and choosing should leave it out');
}

checkChoosing();
checkContentment();
checkLateness();
checkFreight();
checkFailedTrips();

if (failures) {
  console.log(`${failures} of ${checks} travel use checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} travel use checks: a longer commute makes a job worth less; long trips lower contentment; a late ` +
  'worker adds nothing to the hours before they arrive and the hours missed aren\'t made up; held-up deliveries arrive ' +
  'short and held-up exports stay unsold; failed trips lower a place\'s appeal until it is no option.');
