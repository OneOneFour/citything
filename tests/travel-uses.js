// The economy's four uses of travel (plan, section 3.4; stage 5 task 6), each checked as a rule: a longer commute lowers
// a job's worth (choosing); a longer trip lowers contentment; a worker who gets to work late adds nothing to the hourly
// flows before they arrive, and what they missed isn't made up; a delivery held up in traffic arrives short, and an
// goods, and their payment, change hands when the truck arrives (a load that can't get there goes back unpaid).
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
 * Rule (freight, stage 5): goods and their payment change hands when the truck arrives. An order leaves the seller's
 * stock at once and waits on the way, unpaid; while it is on the way the buyer counts it as held (so it doesn't order
 * again); when it lands, the goods are in the buyer's stock and the seller is paid (an exporter by the outside world);
 * a load that can't get there goes back to the seller, unpaid; and money is conserved throughout.
 *
 * @returns {void}
 */
function checkFreight() {
  const town = settledTown();
  C.landWaiting(town);
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const farm = C.productionLines(town).find(line => C.productOf(line) === 'produce');
  C.setUnits(farm.outputStock, 'produce', farm.quality, 400);
  const shopCash = shop.business.cash;
  const farmCash = farm.business.cash;
  const held = C.goodTotal(shop.inputStock, 'produce');
  C.orderLoads(town, { seller: farm.id, buyer: shop.id, from: farm.business.id, to: shop.business.id, good: 'produce', quality: farm.quality, units: 300, price: 3 });
  C.removeUnits(farm.outputStock, 'produce', farm.quality, 300);
  check(C.unitsOnTheWay(shop, 'produce') === 300 && C.goodTotal(shop.inputStock, 'produce') === held, 'ordered goods should be on the way, not yet in stock');
  check(shop.business.cash === shopCash && farm.business.cash === farmCash, 'nothing should be paid while the goods are on the way');
  check(C.owedOnLoads(shop.business) > 150, 'the buyer should keep cash back for what it owes on the way');
  // the buyer counts what is on the way: asked to buy again, it orders nothing more of what is coming
  const produceLoads = () => Object.values(town.loads).filter(load => load.buyer === shop.id && load.good === 'produce').length;
  const loadsBefore = produceLoads();
  C.planCapacity(town, shop);
  shop.plan = 5;
  C.buyInputs(town, shop);
  check(produceLoads() === loadsBefore, `a buyer with enough on the way should order no more (${produceLoads() - loadsBefore} new loads)`);
  C.landWaiting(town);
  check(C.goodTotal(shop.inputStock, 'produce') >= held + 300, 'landed, the goods should be in the buyer\'s stock');
  check(farm.business.cash > farmCash, 'and the seller paid');
  // a load that can't get there goes back, unpaid
  const stockBack = C.currentStock(farm);
  const cashBack = farm.business.cash;
  const [lost] = C.orderLoads(town, { seller: farm.id, buyer: shop.id, from: farm.business.id, to: shop.business.id, good: 'produce', quality: farm.quality, units: 10, price: 3 });
  C.removeUnits(farm.outputStock, 'produce', farm.quality, 10);
  C.receiveArrival(town, { kind: 'delivery', gotThrough: false, loads: [lost.id] });
  check(C.currentStock(farm) === stockBack && farm.business.cash === cashBack && !town.loads[lost.id], 'a load with no way there should go back to the seller, unpaid');
  // an export is paid when it reaches the road out
  const exporter = C.productionLines(town).find(line => C.isExporter(line) && C.isStorable(C.productOf(line)));
  if (!exporter) {
    check(false, 'Riverside should have an exporter');
    return;
  }
  C.addUnits(exporter.outputStock, C.productOf(exporter), exporter.quality, 40);
  exporter.exportPays = true;
  const exportCash = exporter.business.cash;
  const sentBefore = exporter.exportT || 0;
  C.exportLeftover(town, exporter);
  check((exporter.exportT || 0) === sentBefore && exporter.business.cash === exportCash, 'an export should not be paid until it reaches the road out');
  const exports = Object.values(town.loads).filter(load => load.buyer === 'world' && load.seller === exporter.id);
  check(exports.length > 0, 'the export should be on the way to the road out');
  for (const load of exports) {
    C.receiveArrival(town, { kind: 'delivery', gotThrough: true, loads: [load.id] });
  }
  check((exporter.exportT || 0) > sentBefore && exporter.business.cash > exportCash, 'and paid when it gets there');
}

/**
 * Rule (freight): money is conserved while loads land on the streets, even when the exporter is demolished while its
 * goods are on the way (they are paid to its owner).
 *
 * @returns {void}
 */
function checkMoneyOnTheStreets() {
  const town = C.createTown(5, 'riverside');
  C.advanceStreet(town, C.MINUTES_PER_DAY);
  const line = C.productionLines(town).find(each => C.productOf(each) === 'furniture' && each.business.open);
  const [load] = C.orderLoads(town, {
    seller: line.id, buyer: 'world', from: line.business.id, to: town.gateways[0].id, good: 'furniture',
    quality: line.quality, units: 10, price: C.exportPrice(town, 'furniture', line.quality),
  });
  C.demolishBusiness(town, line.business, 'bulldozed for a test');
  let worst = 0;
  for (let minute = 0; minute < C.MINUTES_PER_DAY; minute++) {
    C.advanceStreet(town, 1);
    worst = Math.max(worst, Math.abs(town.conservationError || 0));
  }
  check(!town.loads[load.id], 'the demolished exporter\'s load should still land');
  check(worst < 1e-6, `money should be conserved on the streets as loads land (worst error ${worst})`);
}

checkChoosing();
checkMoneyOnTheStreets();
checkContentment();
checkLateness();
checkFreight();

if (failures) {
  console.log(`${failures} of ${checks} travel use checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} travel use checks: a longer commute makes a job worth less; long trips lower contentment; a late ` +
  'worker adds nothing to the hours before they arrive and the hours missed aren\'t made up; goods and their payment ' +
  'change hands when the truck arrives, and a load with no way there goes back unpaid.');
