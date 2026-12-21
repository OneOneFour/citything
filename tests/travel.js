// Travel (economy/travel.js) and the trip table (economy/trip-table.js): with no messages every figure is the
// free-flow estimate; a message moves a figure by the smoothing share and one equal to the figure leaves it exactly
// unchanged; deliveries that don't get through lower the delivery share; a place with no route is unreachable; and
// the trip table's rows are written by the agent's own review and removed when it goes.
//   node tests/travel.js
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
 * Whether two numbers are equal to within a millionth.
 *
 * @param {number} a - one number
 * @param {number} b - the other
 * @returns {boolean} true if they are that close
 */
function near(a, b) {
  return Math.abs(a - b) < 1e-6;
}

/**
 * Rule: with no messages, trip and commute minutes are the free-flow walk, and every delivery share is 1.
 *
 * @returns {void}
 */
function checkFreeFlowFallback() {
  const town = C.createTown(5, 'riverside');
  const household = C.households(town)[0];
  const worker = C.people(town).find(person => person.job);
  const workerHousehold = town.byId[worker.household];
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const walk = C.householdFreeFlowMinutes(town, household, household.home, shop.business.id);
  check(Number.isFinite(walk) && walk > 0, `the trip from home to the grocery should be some minutes, not ${walk}`);
  check(near(C.tripMinutes(town, household, shop.id), walk),
    `with no messages a trip should take the household's free-flow minutes (${walk}), not ${C.tripMinutes(town, household, shop.id)}`);
  const commuteWalk = C.householdFreeFlowMinutes(town, workerHousehold, workerHousehold.home, town.byId[worker.job].business.id);
  check(near(C.commuteMinutes(town, worker), commuteWalk), 'with no messages a commute should be the household\'s free-flow minutes');
  const farm = C.productionLines(town).find(line => C.productOf(line) === 'produce');
  check(C.deliveryShare(town, farm.id, shop.id) === 1, 'with no messages every delivery should get through');
  check(C.deliveryShare(town, town.gateways[0].id, shop.id) === 1, 'deliveries from the gateway should get through');
  console.log(`free flow: ${household.name}'s walk to ${shop.name} ${walk.toFixed(1)} minutes; ` +
    `${worker.name}'s commute ${commuteWalk.toFixed(1)}`);
}

/**
 * Rule: each message moves its figure by smoothingShare × (reading − figure); a reading equal to the figure leaves it
 * exactly unchanged; the inbox is emptied; a trip to work also moves the person's commute.
 *
 * @returns {void}
 */
function checkFolding() {
  const town = C.createTown(5, 'riverside');
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const work = town.byId[worker.job];
  const before = C.tripMinutes(town, household, work.id);
  const share = C.SETTINGS.travel.smoothingShare;
  C.sendTravelMessage(town, household.id, {
    kind: 'trip', who: worker.id, from: household.home, to: work.id, purpose: 'work', minutes: before + 50, gotThrough: true,
  });
  const folded = C.foldTravelMessages(town, household);
  check(folded === 1, `one message should have been folded, not ${folded}`);
  check(!town.travelInbox[household.id], 'the inbox should be empty after folding');
  const after = C.tripMinutes(town, household, work.id);
  check(near(after, before + share * 50), `a reading 50 minutes longer should move the figure ${share * 50}, not ${after - before}`);
  check(near(C.commuteMinutes(town, worker), before + share * 50), 'a trip to work should move the commute too');

  C.sendTravelMessage(town, household.id, {
    kind: 'trip', who: worker.id, from: household.home, to: work.id, purpose: 'work', minutes: after, gotThrough: true,
  });
  C.foldTravelMessages(town, household);
  check(C.tripMinutes(town, household, work.id) === after, 'a reading equal to the figure should leave it exactly unchanged');

  // a trip that didn't get through changes no minutes
  C.sendTravelMessage(town, household.id, {
    kind: 'trip', who: worker.id, from: household.home, to: work.id, purpose: 'work', minutes: 999, gotThrough: false,
  });
  C.foldTravelMessages(town, household);
  check(C.tripMinutes(town, household, work.id) === after, 'a trip that didn\'t get through should change no minutes');

  // lateness by hours missed (stage 5): the share of a flow's hour a worker was at work, on a day the streets run
  const hours = [8, 18];
  const day = 3;
  const nine = day * 1440 + 9 * 60;
  check(C.staffPresence(town, [worker], hours, nine, nine + 60) === null, 'headless, lateness shouldn\'t apply');
  town.street = { minute: nine, roundMinute: 0, liveDay: day };
  worker.workArrival = undefined;
  check(C.staffPresence(town, [worker], hours, nine, nine + 60) === 0, 'a worker not yet at work should add nothing to the hour');
  worker.workArrival = { day, minute: nine + 30 };
  check(near(C.staffPresence(town, [worker], hours, nine, nine + 60), 0.5), 'arriving half way through the hour should give half of it');
  worker.workArrival = { day, minute: nine - 10 };
  check(C.staffPresence(town, [worker], hours, nine, nine + 60) === 1, 'arriving before the hour should give all of it');
  check(C.staffPresence(town, [worker], hours, day * 1440 + 6 * 60, day * 1440 + 7 * 60) === null, 'an hour before the shift shouldn\'t count');
  worker.workArrival = { day: day - 1, minute: nine - 1440 };
  check(C.staffPresence(town, [worker], hours, nine, nine + 60) === 0, 'yesterday\'s arrival shouldn\'t count today');
  town.street = undefined;
}

/**
 * Rule: only a trip that set off from the household's home moves its figures (a walk from work to lunch, or the walk
 * back home, doesn't); and moving home starts the household's figures again from the free-flow estimate.
 *
 * @returns {void}
 */
function checkOnlyTripsFromHome() {
  const town = C.createTown(5, 'riverside');
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const work = town.byId[worker.job];
  const diner = C.productionLines(town).find(line => C.productOf(line) === 'meals');
  const before = C.tripMinutes(town, household, diner.id);
  C.sendTravelMessage(town, household.id, {
    kind: 'trip', who: worker.id, from: work.business.id, to: diner.business.id, purpose: 'lunch', minutes: before + 80,
    gotThrough: true,
  });
  C.sendTravelMessage(town, household.id, {
    kind: 'trip', who: worker.id, from: work.business.id, to: household.home, purpose: 'home', minutes: 500, gotThrough: true,
  });
  C.foldTravelMessages(town, household);
  check(C.tripMinutes(town, household, diner.id) === before, 'a walk from work to lunch should not move the minutes from home');
  check(!household.tripMinutes || household.tripMinutes[household.home] === undefined, 'the walk home should not be folded');

  // a long reading from home moves the figure; moving home starts it again from the free-flow estimate
  C.sendTravelMessage(town, household.id, {
    kind: 'trip', who: worker.id, from: household.home, to: work.business.id, purpose: 'work', minutes: 900, gotThrough: true,
  });
  C.foldTravelMessages(town, household);
  check(worker.commuteMinutes > C.commuteMinutes(town, worker) - 1e-9 && household.tripMinutes, 'a trip from home should be folded');
  const otherHome = C.residences(town).find(home => home.id !== household.home && home.units.some(unit => true));
  C.moveHome(town, household, { home: otherHome, unit: otherHome.units[0] }, 'a test move', 'a test move');
  check(household.tripMinutes === undefined, 'moving home should forget the trip minutes from the old home');
  const freeFlow = C.householdFreeFlowMinutes(town, household, household.home, work.business.id);
  check(near(C.commuteMinutes(town, worker), freeFlow), 'after a move the commute should be the free-flow minutes from the new home');
}

/**
 * Rule: a delivery that didn't get through moves the buyer's delivery share towards 0 by the smoothing share; one that
 * did moves it back towards 1.
 *
 * @returns {void}
 */
function checkDeliveryShare() {
  const town = C.createTown(5, 'riverside');
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const farm = C.productionLines(town).find(line => C.productOf(line) === 'produce');
  const share = C.SETTINGS.travel.smoothingShare;
  C.sendTravelMessage(town, shop.business.id, {
    kind: 'delivery', who: shop.business.id, from: farm.id, to: shop.id, purpose: 'produce', minutes: 0, gotThrough: false,
  });
  C.foldTravelMessages(town, shop.business);
  check(near(C.deliveryShare(town, farm.id, shop.id), 1 - share),
    `a failed delivery should lower the share to ${1 - share}, not ${C.deliveryShare(town, farm.id, shop.id)}`);
  C.sendTravelMessage(town, shop.business.id, {
    kind: 'delivery', who: shop.business.id, from: farm.id, to: shop.id, purpose: 'produce', minutes: 20, gotThrough: true,
  });
  C.foldTravelMessages(town, shop.business);
  check(near(C.deliveryShare(town, farm.id, shop.id), (1 - share) + share * share),
    'a delivery that got through should raise the share again');
}

/**
 * Rule: a place with no route to it is unreachable: its trip minutes are Infinity, nothing is delivered to it, and a
 * worker there adds nothing.
 *
 * @returns {void}
 */
function checkUnreachable() {
  const town = C.createTown(5, 'riverside');
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const work = town.byId[worker.job];
  // cut the workplace off: an estimate that finds no route to it
  const real = town.travelEstimate;
  town.travelEstimate = {
    walk(t, from, to) {
      return from === work.business.id || to === work.business.id ? Infinity : real.walk(t, from, to);
    },
    drive(t, from, to) {
      return from === work.business.id || to === work.business.id ? Infinity : real.drive(t, from, to);
    },
  };
  check(C.tripMinutes(town, household, work.id) === Infinity, 'a cut-off place should be Infinity minutes away');
  check(!C.canReachWork(town, worker) && C.staffWork(town, work).work === 0, 'a worker who can\'t reach work should add nothing');
  check(C.deliveryShare(town, town.gateways[0].id, work.id) === 0, 'nothing should be delivered to a cut-off place');
}

/**
 * Rule: a household's review writes its people's rows (home, work, visits per round) and leaving removes them; a
 * business's freight rows are averaged over its last rounds and removed when it closes.
 *
 * @returns {void}
 */
function checkTripTable() {
  const town = C.createTown(5, 'riverside');
  const worker = C.people(town).find(person => person.job);
  const household = town.byId[worker.household];
  const cafe = C.productionLines(town).find(line => C.productOf(line) === 'meals');
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  // two meals bought at 12–18 (lunch), one at 06–12 (breakfast) and one at 18–24 (dinner): stage 3g's eating times
  C.writePeopleRows(town, household, [
    { id: cafe.id, good: 'meals', units: 2, person: worker.id, checkIn: 2 },
    { id: cafe.id, good: 'meals', units: 1, person: worker.id, checkIn: 1 },
    { id: cafe.id, good: 'meals', units: 1, person: worker.id, checkIn: 3 },
    { id: shop.id, good: 'groceries', units: 6, person: household.members[household.members.length - 1] },
  ]);
  const row = town.tripTable.people[worker.id];
  check(row && row.home === household.home, 'a person\'s row should name their home');
  check(row && row.work && row.work.line === worker.job, 'a person\'s row should name their work');
  const lunch = row ? row.visits.find(visit => visit.purpose === 'lunch') : null;
  check(lunch && lunch.perDay === 2, 'two meals bought for a person at 12–18 should be two lunch visits a day');
  const breakfast = row ? row.visits.find(visit => visit.purpose === 'breakfast') : null;
  const dinner = row ? row.visits.find(visit => visit.purpose === 'dinner') : null;
  check(breakfast && breakfast.perDay === 1 && dinner && dinner.perDay === 1,
    'a meal bought at 06–12 is a breakfast visit, and one at 18–24 a dinner visit');
  const firstRow = town.tripTable.people[household.members[0]];
  const groceryRun = firstRow.visits.find(visit => visit.purpose === 'groceries');
  check(groceryRun && groceryRun.perDay === 1, 'a household\'s groceries should be one visit a round by its first member');
  C.removePeopleRows(town, household);
  check(!town.tripTable.people[worker.id], 'leaving should remove the people\'s rows');

  const business = shop.business;
  // 80 baskets in one check-in is a day's worth of 80 ÷ (the share of a day a check-in is), folded into an average over
  // the averaging window from nothing
  const checkIns = C.averagingCheckIns();
  const expected = 80 / C.dayShare() / checkIns;
  C.writeFreightRows(town, business, [{ from: 'n5:fields', to: shop.id, good: 'produce', units: 80 }]);
  const freight = town.tripTable.freight[business.id];
  check(freight.length === 1 && near(freight[0].unitsPerDay, expected),
    `80 baskets in a business's first check-in should average ${expected} a day, not ${freight[0] && freight[0].unitsPerDay}`);
  C.removeFreightRows(town, business);
  check(!town.tripTable.freight[business.id], 'closing should remove the freight rows');
}

checkFreeFlowFallback();
checkFolding();
checkOnlyTripsFromHome();
checkDeliveryShare();
checkUnreachable();
checkTripTable();

if (failures) {
  console.log(`${failures} of ${checks} travel checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} travel checks: with no messages every figure is the free-flow estimate; messages move figures by the smoothing share (and a reading equal to the figure changes nothing); failed deliveries lower the delivery share; a cut-off place is unreachable; and each agent writes and removes its own rows of the trip table.`);
