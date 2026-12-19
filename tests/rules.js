// Rule tests: each rule of the reviews (docs/stages/stage-1-round-economy.md, "What each review does") does what its
// sentence says, checked in a small set-up in a starting town with everything else held still.
//   node tests/rules.js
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
 * Whether two numbers are the same to within a millionth.
 *
 * @param {number} a - one number
 * @param {number} b - the other
 * @returns {boolean} true if they are that close
 */
function same(a, b) {
  return Math.abs(a - b) < 1e-6;
}

/**
 * A starting town run for a few rounds, so every line has prices, costs and averages.
 *
 * @returns {Town} the town
 */
function settledTown() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 12);
  return town;
}

/**
 * The first open line making a good.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'meals'
 * @returns {ProductionLine} the line
 */
function lineMaking(town, good) {
  return C.linesMaking(town, good)[0];
}

/**
 * Rule (wages): a line raises its offer while a job stays open (every raiseAfterVacantRounds), and cuts its wage while
 * it loses money (never below the starting offer, at most once every cutEveryRounds); a line making money doesn't cut.
 *
 * @returns {void}
 */
function checkWageRule() {
  const town = settledTown();
  const wages = C.SETTINGS.wages;
  const line = lineMaking(town, 'meals');
  const staff = C.staffOf(town, line);
  line.wanted = staff.length + 1;
  line.cost = null;
  line.vacantRounds = C.checkInsIn(wages.raiseAfterVacantHours) - 1;
  const before = line.wage;
  C.setWage(town, line, staff);
  check(same(line.wage, before * (1 + wages.raiseStep)), `an open job should raise the offer ${wages.raiseStep * 100}%: ${before} → ${line.wage}`);

  const cutter = lineMaking(town, 'groceries');
  const cutterStaff = C.staffOf(town, cutter);
  cutter.wanted = cutterStaff.length;
  cutter.business.days = 50;
  cutter.lastCut = -1000;
  cutter.wage = (C.typicalWage(town) || 80) * 1.5;
  cutter.profitEMA = 50;
  const steady = cutter.wage;
  C.setWage(town, cutter, cutterStaff);
  check(cutter.wage === steady, 'a line making money should not cut its wage');
  cutter.profitEMA = -50;
  // a line that went short of power or water in the last day doesn't cut its wage for the loss (stage 3c)
  cutter.lastGridShort = town.round;
  C.setWage(town, cutter, cutterStaff);
  check(cutter.wage === steady, 'a line losing money because it went short of power or water should not cut its wage');
  cutter.lastGridShort = undefined;
  C.setWage(town, cutter, cutterStaff);
  check(same(cutter.wage, steady * (1 - wages.cutShare)), `a line losing money should cut its wage ${wages.cutShare * 100}%`);
  const afterCut = cutter.wage;
  C.setWage(town, cutter, cutterStaff);
  check(cutter.wage === afterCut, `a line should cut at most once every ${wages.cutEveryHours} hours`);
  console.log(`wages: an open job raised ${line.name}'s offer $${before.toFixed(0)} → $${line.wage.toFixed(0)}; losing money cut ${cutter.name}'s $${steady.toFixed(0)} → $${afterCut.toFixed(0)}`);
}

/**
 * Rule (prices): cost plus markup, up when sold out, down when under-used (with a rival), never below cost.
 *
 * @returns {void}
 */
function checkPriceRule() {
  const town = settledTown();
  // a check-in's share of the day's step
  const step = C.stepThisCheckIn(C.SETTINGS.pricing.stepPerDay);
  const line = lineMaking(town, 'meals');
  C.setPrice(town, line);
  const cost = line.cost.total;
  line.price = cost * 2;
  line.capEMA = 10;
  line.servedEMA = 10;
  line.unmetEMA = 5;
  C.setPrice(town, line);
  check(same(line.price, cost * 2 * (1 + step)), `sold out, the price should go up ${step * 100}%: ${cost * 2} → ${line.price}`);
  line.price = cost * 2;
  line.unmetEMA = 0;
  line.servedEMA = 1;
  C.setPrice(town, line);
  check(same(line.price, cost * 2 * (1 - step)), `under-used with rivals, the price should go down ${step * 100}%: ${line.price}`);
  line.price = cost * 1.001;
  C.setPrice(town, line);
  check(line.price >= line.cost.total - 1e-9, 'the price should never go below cost');
}

/**
 * Rule (closing): a business closes when its money is gone (cash and the inputs it holds) and it has lost money on
 * average over the last closing.lossDays, having been open that long; with money in hand, or making money, or too new,
 * it doesn't. Its card says why, in numbers that match its figures.
 *
 * @returns {void}
 */
function checkClosingRule() {
  const town = settledTown();
  const businesses = C.businesses(town).filter(business => business.open && business.type !== 'power');
  const broke = businesses[0];
  const withCash = businesses[1];
  const profitable = businesses[2];
  const young = businesses[3];
  const oldEnough = C.checkInsInDays(C.SETTINGS.closing.lossDays);
  for (const business of [broke, withCash, profitable, young]) {
    business.age = oldEnough;
    business.inputStockValue = 0;
  }
  broke.cash = -50;
  broke.profitEMA = -40;
  withCash.cash = 100;
  withCash.profitEMA = -40;
  profitable.cash = -50;
  profitable.profitEMA = 30;
  young.cash = -50;
  young.profitEMA = -40;
  young.age = oldEnough - 1;
  for (const business of [broke, withCash, profitable, young]) {
    C.considerClosing(town, business);
  }
  check(!broke.open, 'a business out of money and losing it should close');
  check(withCash.open, 'a business losing money with cash in hand should not close');
  check(profitable.open, 'a business out of cash but making money should not close');
  check(young.open, `a business open less than ${C.SETTINGS.closing.lossDays} days should not close`);
  const why = broke.decisions[0].text;
  check(why.startsWith('Closed:') && why.includes('$40 a day'), `closing should say why, in its own numbers: "${why}"`);
  // inputs it holds count as money: a shop that has just filled its stores isn't broke
  const stocked = C.businesses(town).find(business => business.open && business !== broke && business.type !== 'power');
  stocked.age = oldEnough;
  stocked.cash = -50;
  stocked.profitEMA = -40;
  stocked.inputStockValue = 200;
  C.considerClosing(town, stocked);
  check(stocked.open, 'a business whose inputs in stock are worth more than its debt should not close');
}

/**
 * Rule (shopping): a sold-out seller sends the buyer to the next place of the same kind, and counts them as turned
 * away.
 *
 * @returns {void}
 */
function checkSoldOutSendsToNext() {
  const town = settledTown();
  const first = lineMaking(town, 'groceries');
  const second = C.actions.open(town, 'grocery', first.quality).lines[0];
  second.price = first.price;
  C.setUnits(first.outputStock, 'groceries', first.quality, 0);
  C.setUnits(second.outputStock, 'groceries', second.quality, 50);
  const household = C.households(town)[0];
  household.cash = 1000;
  const option = { key: 'test', good: 'groceries', quality: first.quality, addsKey: '', firm: first, price: first.price, q: 1 };
  const unmetBefore = first.unmetT || 0;
  const purchase = C.buyFromPlaces(town, household, option, 4, 1000);
  check(purchase.bought === 4 && purchase.from.length === 1 && purchase.from[0].id === second.id,
    `a sold-out usual place should send the buyer to the next: bought ${purchase.bought} from ${purchase.from.map(place => place.id).join(', ')}`);
  check(same((first.unmetT || 0) - unmetBefore, 4), 'the sold-out place should count 4 customers turned away');
  check(purchase.turned, 'the purchase should say the usual place turned them away');
}

/**
 * Rule (rents, stage 3b): a full home with people waiting raises its rent only while no rented home of its quality is
 * free in town; with one free, the waiting list doesn't count.
 *
 * @returns {void}
 */
function checkWaitingListRule() {
  const town = settledTown();
  const home = C.rentals(town).find(each => C.freeHomes(town).every(free => free.quality !== each.quality)) || C.rentals(town)[0];
  home.capEMA = 8;
  home.servedEMA = 8;
  home.unmetEMA = 5;
  const priceBefore = home.price;
  const sameQualityFree = C.freeHomes(town).some(free => free.quality === home.quality);
  C.setPrice(town, home);
  if (sameQualityFree) {
    check(home.price <= priceBefore + 1e-9, 'a waiting list doesn\'t raise the rent while a home of its quality is free');
  } else {
    check(home.price > priceBefore, 'a full home with people waiting, and none of its quality free, raises its rent');
  }
  // now free one of its quality: the same waiting list no longer raises the rent
  const other = C.rentals(town).find(each => each !== home && each.quality === home.quality && C.residentsOf(town, each).length);
  if (other) {
    for (const household of C.residentsOf(town, other)) C.leaveTown(town, household, 'for the test', 'for the test');
    home.unmetEMA = 5;
    const priceNow = home.price;
    C.setPrice(town, home);
    check(home.price <= priceNow + 1e-9, 'with a home of its quality free, the waiting list no longer raises the rent');
  }
}

/**
 * Rule (homes): an owner who can pay the upkeep keeps the condition; one who can't lets it fall by decayPerRound; an
 * outside owner spends only what the building has earned; an owner with the cash repairs below the threshold.
 *
 * @returns {void}
 */
function checkHomeRules() {
  const town = settledTown();
  const settings = C.SETTINGS.homes;
  const local = C.residences(town).find(home => home.landlord !== 'world' && town.byId[home.landlord]);
  const owner = town.byId[local.landlord];
  owner.cash = 100000;
  local.condition = 0.9;
  C.reviewHome(town, local);
  check(local.condition === 0.9, 'a home whose owner can pay its upkeep should keep its condition');
  owner.cash = 0;
  owner.bank = 0;
  C.reviewHome(town, local);
  check(same(local.condition, 0.9 - settings.decayPerDay * C.dayShare()), 'a home whose owner can\'t pay its upkeep should lose condition');

  const outside = C.rentals(town).find(home => home.landlord === 'world');
  outside.condition = 0.9;
  outside.balance = 0;
  C.reviewHome(town, outside);
  check(same(outside.condition, 0.9 - settings.decayPerDay * C.dayShare()), 'an outside owner should spend nothing a building hasn\'t earned');
  outside.balance = 1000;
  // a check-in's share of the day's upkeep, and of its property tax (always paid, from the same balance)
  const upkeep = C.buildingUpkeep(outside) * C.dayShare();
  const tax = C.propertyTaxPerDay(town, outside) * C.dayShare();
  const conditionNow = outside.condition;
  C.reviewHome(town, outside);
  check(outside.condition === conditionNow && same(outside.balance, 1000 - upkeep - tax), 'an outside owner should pay upkeep and tax out of what the building earned');

  owner.cash = 1e6;
  local.condition = settings.repairBelow - 0.1;
  C.reviewHome(town, local);
  check(local.condition === 1, 'an owner with the cash should repair a home below the threshold');
}

/**
 * Rule (newcomers): a newcomer arrives only when there is both an open job and a free home.
 *
 * @returns {void}
 */
function checkNewcomerRule() {
  const town = settledTown();
  town.rng = function () {
    return 0;
  };
  const line = lineMaking(town, 'meals');
  // no open job: nobody comes
  for (const open of C.vacancies(town)) {
    open.wanted = C.staffCount(town, open);
  }
  check(C.freeHomes(town).length > 0, 'the town should have a free home for this test');
  check(C.arrivals(town) === null, 'with no open job, nobody should arrive');
  // an open job and a free home: someone comes
  line.wanted = C.staffCount(town, line) + 1;
  const newcomer = C.arrivals(town);
  check(Boolean(newcomer), 'with an open job and a free home, a newcomer should arrive');
  check(newcomer && C.membersOf(town, newcomer)[0].job === line.id, 'the newcomer should take the open job');
  // an open job but no free home: nobody comes
  for (const home of C.freeHomes(town)) {
    home.tenure = 'own';
  }
  line.wanted = C.staffCount(town, line) + 1;
  check(C.arrivals(town) === null, 'with no free home, nobody should arrive');
}

/**
 * Rule (exports): an exporter sends what the town left unsold abroad, as far as the gateway's trucks have room, when
 * exporting pays; with the gateway full, the rest stays in stock.
 *
 * @returns {void}
 */
function checkExportRule() {
  const town = settledTown();
  C.startRound(town);
  const farm = lineMaking(town, 'produce');
  farm.cost = null;
  C.setUnits(farm.outputStock, 'produce', farm.quality, 100);
  const shipped = C.exportLeftover(town, farm);
  check(shipped.length === 1 && shipped[0].units === 100 && C.currentStock(farm) === 0, 'an exporter should export its unsold stock');
  town.gateways[0].spacesUsed = town.gateways[0].trucksPerDay * C.WORLD.truckSpaces;
  C.setUnits(farm.outputStock, 'produce', farm.quality, 100);
  const none = C.exportLeftover(town, farm);
  check(none.length === 0 && C.currentStock(farm) === 100, 'with the gateway full, the stock should stay');
}

/**
 * Rule (stock): a line buys its inputs for the round's plan and fills its store: what's left after the round's use is
 * its building's storage cap.
 *
 * @returns {void}
 */
function checkStockTarget() {
  const town = settledTown();
  C.startRound(town);
  const shop = lineMaking(town, 'groceries');
  shop.inputStock = {};
  C.planCapacity(town, shop);
  shop.plan = Math.min(shop.capT, 20);
  C.buyInputs(town, shop);
  const use = shop.plan * C.recipeOf(shop).inputs.produce / shop.eff;
  const held = C.goodTotal(shop.inputStock, 'produce');
  check(held >= use - 1e-6, `the shop should hold at least the round's use of produce (${use.toFixed(1)}), not ${held}`);
  const cap = C.storageCap(shop.profile, 'produce');
  check(Math.abs(held - (use + cap)) <= 1, `the shop should hold the round's use plus its store's cap (${(use + cap).toFixed(1)}), not ${held}`);
}

/**
 * Rule (travel): lateness: a worker who can't reach work adds nothing; a place nobody can reach is not an option.
 *
 * @returns {void}
 */
function checkTravelRules() {
  const town = settledTown();
  const line = C.productionLines(town).find(each => each.open && C.staffCount(town, each) === 1);
  const worker = C.staffOf(town, line)[0];
  const before = C.staffWork(town, line).work;
  worker.commuteMinutes = C.SETTINGS.travel.normalCommuteMinutes + C.SETTINGS.travel.workMinutes;
  check(before > 0 && C.staffWork(town, line).work === 0, 'a worker whose commute takes the whole working day should add nothing');

  const cafe = lineMaking(town, 'meals');
  const household = C.households(town)[0];
  const real = town.travelEstimate;
  town.travelEstimate = {
    walk(t, from, to) {
      return from === cafe.business.id || to === cafe.business.id ? Infinity : real.walk(t, from, to);
    },
    drive: real.drive,
  };
  check(!C.isReachableFrom(town, household, cafe), 'a cut-off place should not be reachable');
  const choice = C.choose(town, household, 'meals', cafe.quality, null, cafe.addsKey);
  check(choice !== cafe, 'a cut-off place should not be chosen');
}

/**
 * Rule (whole units): a line whose staff make part of a unit at a check-in carries the part over, so a joiner who makes
 * 0.8 of a chair a day finishes one about every day and a quarter.
 *
 * @returns {void}
 */
function checkPartUnitsCarryOver() {
  const town = settledTown();
  const bench = C.actions.workshop(town, 'standard').lines[0];
  const joiner = C.people(town).find(person => person.job && person.job !== bench.id);
  joiner.job = bench.id;
  joiner.wb = 0.8;
  joiner.commuteMinutes = 0;
  bench.wanted = 1;
  C.planCapacity(town, bench);
  const perCheckIn = bench.capDay * C.dayShare();
  check(bench.capT === 0 && bench.capWork > 0 && bench.capWork < 1,
    `one joiner should make part of a chair at a check-in, not ${bench.capWork}`);
  let made = 0;
  const checkIns = 3 * C.checkInsPerDay();
  for (let round = 0; round < checkIns; round++) {
    C.startRound(town);
    C.reviewBusiness(town, bench.business);
    made += bench.made || 0;
  }
  const expected = Math.floor(perCheckIn * checkIns + 1e-9);
  check(made >= expected - 1 && made >= 1,
    `in 3 days at ${bench.capDay.toFixed(2)} a day the joiner should finish about ${expected} chairs, not ${made}`);
}

checkWageRule();
checkPriceRule();
checkPartUnitsCarryOver();
checkClosingRule();
checkSoldOutSendsToNext();
checkHomeRules();
checkWaitingListRule();
checkNewcomerRule();
checkExportRule();
checkStockTarget();
checkTravelRules();

if (failures) {
  console.log(`${failures} of ${checks} rule checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} rule checks: part-made units carry over; the wage rule raises while a job stays open and cuts while losing money; the price rule goes up when sold out and down when under-used, never below cost; only a business in debt can close; a sold-out seller sends the buyer on and counts them; upkeep, outside owners and repairs follow the home rules; newcomers need an open job and a free home; exporters export what's left as far as the trucks allow; inputs are topped up to the stock target; lateness and unreachable places work.`);
