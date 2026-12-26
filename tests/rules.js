// Rule tests: each rule of the reviews (docs/stages/stage-1-round-economy.md, "What each review does") does what its
// sentence says, checked in a small set-up in a starting town with everything else held still.
//   node tests/rules.js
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
 * Rule (wages): a line raises its offer while a job stays open (every raiseAfterVacantHours); it cuts its wage while it
 * loses money only while someone in town is out of work (at most once every cutEveryHours); never below the outside
 * wage (stage 3e); a line making money doesn't cut.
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
  // with nobody out of work, its staff would leave: it can't cut (stage 3e)
  const jobless = C.peopleOutOfWork(town);
  for (const person of jobless) {
    person.job = line.id;
  }
  check(C.outOfWorkCount(town) === 0, 'set-up: nobody is out of work');
  C.setWage(town, cutter, cutterStaff);
  check(cutter.wage === steady, 'a line losing money should not cut its wage while nobody is out of work');
  // someone out of work: now it can
  const looking = C.staffOf(town, line).find(person => !cutterStaff.includes(person));
  looking.job = null;
  check(C.outOfWorkCount(town) === 1, 'set-up: one person is out of work');
  C.setWage(town, cutter, cutterStaff);
  check(same(cutter.wage, steady * (1 - wages.cutShare)), `a line losing money while someone is out of work should cut its wage ${wages.cutShare * 100}%`);
  const afterCut = cutter.wage;
  C.setWage(town, cutter, cutterStaff);
  check(cutter.wage === afterCut, `a line should cut at most once every ${wages.cutEveryHours} hours`);

  // never below the outside wage: cuts stop there, and a wage under it goes up to it
  const outside = C.outsideWage(cutter);
  check(same(outside, wages.outsideShareOfBaseWage * cutter.profile.baseWage), `the outside wage should be ${wages.outsideShareOfBaseWage * 100}% of the base wage: ${outside}`);
  cutter.wage = outside * 1.05;
  cutter.lastCut = -1000;
  C.setWage(town, cutter, cutterStaff);
  check(same(cutter.wage, outside * 1.05), `a cut that would go under the outside wage ($${outside.toFixed(0)}) shouldn't happen: $${cutter.wage.toFixed(2)}`);
  cutter.wage = 0.37;
  C.setWage(town, cutter, cutterStaff);
  check(same(cutter.wage, outside), `a wage under the outside wage should go up to it: $${cutter.wage.toFixed(2)}`);
  // the lever: a higher share raises it in proportion
  const share = wages.outsideShareOfBaseWage;
  wages.outsideShareOfBaseWage = share * 1.5;
  check(same(C.outsideWage(cutter), outside * 1.5), 'raising outsideShareOfBaseWage should raise the outside wage in proportion');
  wages.outsideShareOfBaseWage = share;

  // a new line's first offer: the median while nobody is out of work, startBelowMedian under it while someone is
  const median = C.medianWage(town, C.educationOf(cutter));
  check(same(C.startingOffer(town, cutter), Math.max(outside, median * (1 - wages.startBelowMedian))),
    `with someone out of work, a new line offers ${wages.startBelowMedian * 100}% under the median`);
  looking.job = line.id;
  check(same(C.startingOffer(town, cutter), Math.max(outside, median)), `with nobody out of work (${C.outOfWorkCount(town)}), a new line offers the median (${median}): ${C.startingOffer(town, cutter)}`);
  console.log(`wages: an open job raised ${line.name}'s offer $${before.toFixed(0)} → $${line.wage.toFixed(0)}; losing money with someone out of work cut ${cutter.name}'s $${steady.toFixed(0)} → $${afterCut.toFixed(0)}; the outside wage is $${outside.toFixed(0)}`);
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
 * Rule (planning, stage 3e): a line plans for everyone who asked. A works with room that offered nothing and turned 5
 * away plans more than 0 next time, as its averages say; it isn't "sold out", so its price doesn't go up; and the
 * demand it plans for is the demand its staffing decisions see.
 *
 * @returns {void}
 */
function checkPlansForEveryoneWhoAsked() {
  const town = settledTown();
  const line = lineMaking(town, 'water');
  C.setPrice(town, line);
  line.days = 50;
  line.servedEMA = 0;
  line.exportEMA = 0;
  line.unmetEMA = 0;
  line.askedEMA = 0;
  line.servedT = 0;
  line.exportT = 0;
  // it offered 0 of what it could make and turned 5 away
  line.offered = 0;
  line.atCap = false;
  line.unmetT = 5;
  C.updateAverages(town, line.business);
  const rounds = Math.min(C.averagingCheckIns(), line.days);
  const asked = C.movingAverage(0, 5 / C.dayShare(), rounds);
  check(same(line.askedEMA, asked), `the asked average should take in the 5 turned away: ${line.askedEMA} vs ${asked}`);
  check(line.unmetEMA === 0, `a line that wasn't offering all it could make isn't sold out: ${line.unmetEMA}`);
  const plan = C.planOutput(line);
  // a water works plans the check-in's share of the day's demand (stage 3i: it offers round the clock)
  const wanted = Math.min(line.capT, Math.ceil(asked * C.dayShare() * (1 + C.SETTINGS.production.planMargin) - 1e-9));
  check(plan > 0 && plan === wanted, `it should plan for everyone who asked: ${plan}, wanted ${wanted}`);
  check(same(C.townDemand(line), C.expectedSales(line)), 'staffing should see the demand the plan sees');
  line.price = line.cost.total * 2;
  line.capEMA = line.capDay;
  const before = line.price;
  C.setPrice(town, line);
  check(line.price <= before, `turning people away while offering less than it could isn't selling out: the price went ${before} → ${line.price}`);
  console.log(`planning: a water works that offered nothing and turned 5 away plans ${plan} (asked ${asked.toFixed(1)} a day)`);
}

/**
 * Rule (speed, stage 3e): a worker's speed runs on a straight line from staff.speedAtWorstWellbeing at 0% wellbeing to
 * staff.speedAtBestWellbeing at 100%; the settings move it and a new business's estimate; and speed divides the labour
 * in a unit only, so an unhappy shop uses the same produce and power per bag as a happy one.
 *
 * @returns {void}
 */
function checkSpeedRule() {
  const staffSettings = C.SETTINGS.staff;
  check(same(C.staffSpeed(0), 0.5) && same(C.staffSpeed(1), 1.25),
    `speed should run from 50% to 125%: ${C.staffSpeed(0)} to ${C.staffSpeed(1)}`);
  check(same(C.staffSpeed(0.5), 0.875), `speed should be a straight line: ${C.staffSpeed(0.5)} at half wellbeing`);

  const town = settledTown();
  const shop = lineMaking(town, 'groceries');
  const before = C.estimateCost(town, shop.profile.recipe, shop.quality, shop.profile, 1);
  const saved = { ...staffSettings };
  staffSettings.speedAtWorstWellbeing = 0.25;
  staffSettings.speedAtBestWellbeing = 2;
  check(same(C.staffSpeed(0), 0.25) && same(C.staffSpeed(1), 2), 'the settings should move the speed at both ends');
  const after = C.estimateCost(town, shop.profile.recipe, shop.quality, shop.profile, 1);
  check(after.perWorker > before.perWorker, `faster staff should raise a new business's estimate: ${before.perWorker} → ${after.perWorker}`);
  Object.assign(staffSettings, saved);

  // the same 10 bags, made by staff at 10% and at 100% wellbeing, take the same produce and power
  const used = [];
  for (const wellbeing of [0.1, 1]) {
    for (const person of C.staffOf(town, shop)) {
      person.wb = wellbeing;
    }
    C.planCapacity(town, shop);
    shop.inputStock = {};
    C.setUnits(shop.inputStock, 'produce', shop.quality, 1000);
    C.useInputs(town, shop, 10);
    // the power it draws from the grid for 10 bags in a flow (stage 3i: dispatch.js)
    shop.toMake = 10;
    shop.madeOfPlan = 0;
    shop.flowsSeen = C.flowsPerCheckIn() - 1;
    const draws = C.lineDraws(town, shop, shop.planStep || 0);
    used.push({ produce: 1000 - C.goodTotal(shop.inputStock, 'produce'), power: draws.wants.power, speed: shop.speed });
  }
  check(used[0].speed < used[1].speed, `staff at 10% wellbeing should be slower: ${used[0].speed} vs ${used[1].speed}`);
  check(same(used[0].produce, used[1].produce) && used[0].produce > 0,
    `a slow worker should use the same produce: ${used[0].produce} vs ${used[1].produce}`);
  check(same(used[0].power, used[1].power) && used[0].power > 0, `a slow worker should use the same power: ${used[0].power} vs ${used[1].power}`);
  console.log(`speed: 10 bags take ${used[0].produce.toFixed(1)} produce at ${Math.round(used[0].speed * 100)}% speed and at ${Math.round(used[1].speed * 100)}%`);
}

/**
 * Rule (utilities, stage 3e): a private power plant or water works keeps its own price, with no cap, and the player is
 * warned when it charges more than utilities.warnAboveCostShare × its cost: at 2.1× it is, at 1.9× it isn't.
 *
 * @returns {void}
 */
function checkOverchargingWarning() {
  const town = settledTown();
  const works = lineMaking(town, 'water');
  C.setPrice(town, works);
  const cost = works.cost.total;
  const share = C.SETTINGS.utilities.warnAboveCostShare;
  works.price = cost * (share - 0.1);
  check(!C.overcharging(town, works) && !C.overchargingLines(town).includes(works), `at ${share - 0.1}× its cost it isn't overcharging`);
  works.price = cost * (share + 0.1);
  check(Boolean(C.overcharging(town, works)) && C.overchargingLines(town).includes(works), `at ${share + 0.1}× its cost it is overcharging`);
  const text = C.overchargeText(town, works);
  check(/^Charging \$[\d.]+ a \w+, 2\.1× its cost of \$[\d.]+: the only one selling water in town$/.test(text), `the warning says it plainly: ${text}`);
  const causes = C.causesOf(town, works.business);
  const said = causes.find(found => found.cause === 'overcharging');
  check(Boolean(said) && C.causeText(said).includes(text.slice(1)), `its card says so: ${causes.map(C.causeText).join(' / ')}`);
  console.log(`utilities: ${text}`);
}

/**
 * Rule (hiring, stage 3e): a power plant on a grid with a transformer (it can trade outside) that keeps turning the town
 * away can afford another worker at the town's price: what it can afford is valued at what the town pays it, not at
 * the export price.
 *
 * @returns {void}
 */
function checkUtilityAffordsAtTownPrice() {
  const town = settledTown();
  const plant = lineMaking(town, 'power');
  check(C.tradesOutside(town, plant), 'set-up: Riverside\'s power plant can trade through a transformer');
  C.setPrice(town, plant);
  plant.price = plant.cost.total * 2;
  plant.days = 50;
  plant.servedEMA = plant.capDay;
  plant.exportEMA = 0;
  plant.askedEMA = plant.capDay * 2;
  const workers = C.staffOf(town, plant).length + 1;
  const afford = C.affordableWage(town, plant, workers);
  const perWorker = (plant.eff || plant.speed || 1) / C.recipeOf(plant).labour;
  const canMake = Math.min(plant.profile.maxOutput, workers * perWorker);
  const sells = Math.min(canMake, C.townDemand(plant));
  const nonLabour = plant.cost.total - (plant.cost.parts.labour || 0);
  const expected = (plant.price - nonLabour) * sells / workers * (1 - C.SETTINGS.wages.keepShare);
  check(same(afford, expected), `a utility should value another worker at the town's price: $${afford.toFixed(2)}, expected $${expected.toFixed(2)}`);
}

/**
 * Rule (closing): a business closes when its money is gone (cash and the inputs it holds) and it has lost money
 * closing.lossDays days running, having been open that long (so never on its first day); with money in hand, or making money, or too new,
 * it doesn't. Its card says why, in numbers that match its figures.
 *
 * @returns {void}
 */
function checkClosingRule() {
  const town = settledTown();
  const businesses = C.businesses(town).filter(business => business.open && !business.lines.every(line => C.isUtility(line)));
  const broke = businesses[0];
  const withCash = businesses[1];
  const profitable = businesses[2];
  const young = businesses[3];
  const oldEnough = C.checkInsInDays(C.SETTINGS.closing.lossDays);
  for (const business of [broke, withCash, profitable, young]) {
    business.age = oldEnough;
    business.inputStockValue = 0;
    business.lossDays = C.SETTINGS.closing.lossDays;
  }
  broke.cash = -50;
  broke.profitEMA = -40;
  withCash.cash = 100;
  withCash.profitEMA = -40;
  profitable.cash = -50;
  profitable.profitEMA = 30;
  profitable.lossDays = 0;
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
  const stocked = C.businesses(town).find(business => business.open && business !== broke &&
    !business.lines.every(line => C.isUtility(line)));
  stocked.age = oldEnough;
  stocked.lossDays = C.SETTINGS.closing.lossDays;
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
  // every other grocery is sold out too, so the only place left to go is the new one
  for (const line of C.linesMaking(town, 'groceries')) {
    C.setUnits(line.outputStock, 'groceries', line.quality, 0);
  }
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
  // at its cost plus markup, so only the waiting list could move it up
  home.price = C.unitCost(town, home).total * (1 + home.profile.markup);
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
 * Rule (newcomers): a newcomer arrives only when there is a free home and more open jobs than people in town looking for
 * one.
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
  // an open job beyond the people looking for one, and a free home: someone comes
  line.wanted = C.staffCount(town, line) + C.outOfWorkCount(town) + 1;
  const newcomer = C.arrivals(town);
  check(Boolean(newcomer), 'with an open job and a free home, a newcomer should arrive');
  check(newcomer && C.membersOf(town, newcomer)[0].job === line.id, 'the newcomer should take the open job');
  // the job is taken by someone in town first: with as many people looking as jobs open, nobody comes
  while (C.outOfWorkCount(town) === 0) {
    C.membersOf(town, C.households(town)[0])[0].job = null;
  }
  // (the jobs they left are closed, so this line's are the only ones open)
  for (const open of C.vacancies(town)) {
    open.wanted = C.staffCount(town, open);
  }
  line.wanted = C.staffCount(town, line) + C.outOfWorkCount(town);
  check(C.jobsForNewcomers(town) === 0 && C.arrivals(town) === null, 'with someone in town looking for every open job, nobody should arrive');
  line.wanted++;
  check(C.jobsForNewcomers(town) === 1, 'one job more than people looking is one for a newcomer');
  // an open job but no free home: nobody comes
  for (const home of C.freeHomes(town)) {
    home.tenure = 'own';
  }
  line.wanted = C.staffCount(town, line) + C.outOfWorkCount(town) + 1;
  check(C.arrivals(town) === null, 'with no free home, nobody should arrive');
}

/**
 * Rule (exports): an exporter sends what the town left unsold abroad when exporting pays; while a day's worth of its
 * exports is still on the way (stage 5b: the road is the limit) it sends no more, no other exporter opens, and once they
 * land it sends again.
 *
 * @returns {void}
 */
function checkExportRule() {
  const town = settledTown();
  C.startRound(town);
  const farm = lineMaking(town, 'produce');
  farm.cost = null;
  C.setUnits(farm.outputStock, 'produce', farm.quality, 100);
  farm.exportsOut = 0;
  const shipped = C.exportLeftover(town, farm);
  check(shipped.length === 1 && shipped[0].units === 100 && C.currentStock(farm) === 0, 'an exporter should export its unsold stock');
  check(C.exportsOnTheWay(farm) === 100, 'what it sent is on the way until its trucks reach the road out');
  farm.capDay = 100;
  C.setUnits(farm.outputStock, 'produce', farm.quality, 80);
  const none = C.exportLeftover(town, farm);
  check(none.length === 0 && C.currentStock(farm) === 80 && farm.exportsHeld, 'with a day\'s exports still on the way, the stock should stay');
  check(farm.decisions[0].text.startsWith('Holding back exports: 100 of produce'), `and it says why: "${farm.decisions[0].text}"`);
  town.roundCache = null;
  check(C.exportsStuck(town), 'the town\'s exports count as stuck, so no other exporter opens');
  C.landWaiting(town);
  check(C.exportsOnTheWay(farm) === 0, 'once the trucks arrive nothing is on the way');
  const again = C.exportLeftover(town, farm);
  check(again.length === 1 && again[0].units === 80 && !farm.exportsHeld, 'and it sends again');
}

/**
 * A grocery ready to buy its inputs, in a settled Riverside at the start of a check-in: an empty input store, plenty of
 * produce at the farms (so a delivery's size is the shop's target, not what a farm happens to hold), a plan of 20 bags
 * and money to spare.
 *
 * @returns {{town: Town, shop: ProductionLine}} the town and the grocery's line
 */
function groceryReadyToBuy() {
  const town = settledTown();
  C.startRound(town);
  const shop = lineMaking(town, 'groceries');
  shop.inputStock = {};
  shop.business.inputStockValue = 0;
  for (const farm of C.linesMaking(town, 'produce')) {
    C.setUnits(farm.outputStock, 'produce', farm.quality, 1000);
  }
  C.planCapacity(town, shop);
  shop.plan = Math.min(shop.capT, 20);
  shop.business.cash = 100000;
  return { town, shop };
}

/**
 * Buys a line's inputs and lands them, as if the roads were clear (stage 5: goods come on trucks, loads.js).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the buying line
 * @returns {void}
 */
function buyAndLand(town, line) {
  C.buyInputs(town, line);
  C.landWaiting(town);
}

/**
 * What a line buys a day of an input beyond the check-in's use, as inputTargets works it out: its expected output a
 * day × the input a unit ÷ its input quality factor × production.inputBufferDays, never past its store's cap.
 *
 * @param {ProductionLine} line - the line (before buying)
 * @param {string} good - the input
 * @returns {number} units
 */
function dayOfUse(line, good) {
  const perUnit = C.recipeOf(line).inputs[good] / C.inputFactor(line);
  const day = C.expectedOutputADay(line) * perUnit * C.SETTINGS.production.inputBufferDays;
  return Math.min(day, C.storageCap(line.profile, good));
}

/**
 * Rule (inputs, stage 3j): a maker buys its inputs for the check-in's planned use plus a day of its expected use, not a
 * full store; when its best source sells at or below production.cheapBelowShare of the usual price it fills its store
 * instead; the day is production.inputBufferDays (the lever: 2 days buys about twice the reserve).
 *
 * @returns {void}
 */
function checkInputsForADay() {
  const { town, shop } = groceryReadyToBuy();
  const factorWhenBuying = C.inputFactor(shop);
  const use = shop.plan * C.recipeOf(shop).inputs.produce / factorWhenBuying;
  const day = dayOfUse(shop, 'produce');
  buyAndLand(town, shop);
  const held = C.goodTotal(shop.inputStock, 'produce');
  const cap = C.storageCap(shop.profile, 'produce');
  check(held >= use - 1e-6, `the shop should hold at least the check-in's use of produce (${use.toFixed(1)}), not ${held}`);
  check(held <= use + day + 1e-6, `the shop should hold at most the check-in's use and a day's (${(use + day).toFixed(1)}), not ${held}`);
  check(held < use + cap - 1, `at the usual price the shop should not fill its store (${(use + cap).toFixed(1)}): it holds ${held}`);

  // the lever: two days' buffer holds about twice the reserve beyond the check-in's use
  const days = C.SETTINGS.production.inputBufferDays;
  const second = groceryReadyToBuy();
  C.SETTINGS.production.inputBufferDays = days * 2;
  const doubleDay = dayOfUse(second.shop, 'produce');
  buyAndLand(second.town, second.shop);
  C.SETTINGS.production.inputBufferDays = days;
  const heldTwoDays = C.goodTotal(second.shop.inputStock, 'produce');
  check(Math.abs(heldTwoDays - (use + doubleDay)) <= 1,
    `with ${days * 2} days' buffer the shop should hold its use and ${doubleDay.toFixed(1)} more, not ${heldTwoDays}`);

  // cheap produce fills the store: every farm sells at half the cheap share of the usual price
  const cheap = groceryReadyToBuy();
  const usual = C.usualPrice(cheap.town, 'produce', cheap.shop.quality);
  for (const farm of C.linesMaking(cheap.town, 'produce')) {
    farm.price = usual * C.SETTINGS.production.cheapBelowShare * 0.5;
  }
  const cheapUse = cheap.shop.plan * C.recipeOf(cheap.shop).inputs.produce / C.inputFactor(cheap.shop);
  buyAndLand(cheap.town, cheap.shop);
  const heldCheap = C.goodTotal(cheap.shop.inputStock, 'produce');
  check(Math.abs(heldCheap - (cheapUse + cap)) <= 1,
    `with produce at half the cheap share of its usual price the shop should fill its store (${(cheapUse + cap).toFixed(1)}), not ${heldCheap}`);
}

/**
 * Rule (inputs, stage 3j, the builder's guard): no purchase takes a business's cash below zero; a line its cash holds
 * back buys less, is short of inputs (inputShort) and its card's cause says it couldn't afford them; money is
 * conserved.
 *
 * @returns {void}
 */
function checkNoBuyingPastZero() {
  const { town, shop } = groceryReadyToBuy();
  const owed = C.wagesOwedThisCheckIn(town, shop.business);
  // enough for the wages it owes and about 3 baskets
  shop.business.cash = owed + 12;
  const moneyBefore = C.townMoney(town);
  const worldBefore = C.sum(Object.values(town.worldThisRound.in)) - C.sum(Object.values(town.worldThisRound.out));
  buyAndLand(town, shop);
  const worldAfter = C.sum(Object.values(town.worldThisRound.in)) - C.sum(Object.values(town.worldThisRound.out));
  check(shop.business.cash >= owed - 1e-6, `buying inputs should leave the wages it owes ($${owed.toFixed(2)}), not $${shop.business.cash.toFixed(2)}`);
  check(shop.business.cash >= -1e-9, `buying inputs should never take cash below zero: $${shop.business.cash.toFixed(2)}`);
  const held = C.goodTotal(shop.inputStock, 'produce');
  const use = shop.plan * C.recipeOf(shop).inputs.produce / C.inputFactor(shop);
  check(held < use, `a shop with $12 to spare should buy less than its check-in's use (${use.toFixed(1)}), not ${held}`);
  check((shop.inputsUnaffordable.produce || 0) > 0, 'what it could not afford should be noted');
  const moneyChange = C.townMoney(town) - moneyBefore;
  check(Math.abs(moneyChange - (worldAfter - worldBefore)) < 1e-6,
    `buying inputs should conserve money (off by ${moneyChange - (worldAfter - worldBefore)})`);
  C.makeOutput(town, shop);
  check(shop.inputShort === true, 'a line its cash held back should be short of inputs');
  const causes = C.causesOf(town, shop.business);
  const short = causes.find(found => found.cause === 'inputsShort');
  check(Boolean(short) && /couldn’t afford/.test(C.causeText(short)),
    `its card should say it couldn't afford its inputs: ${short ? C.causeText(short) : 'no cause'}`);

  // with no cash at all it buys nothing
  const broke = groceryReadyToBuy();
  broke.shop.business.cash = 0;
  C.buyInputs(broke.town, broke.shop);
  check(C.goodTotal(broke.shop.inputStock, 'produce') === 0 && broke.shop.business.cash === 0,
    'a shop with no cash should buy nothing and stay at $0');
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
  const realEstimate = town.travelEstimate;
  const workPlace = line.business.id;
  town.travelEstimate = {
    walk(t, from, to) {
      return from === workPlace || to === workPlace ? Infinity : realEstimate.walk(t, from, to);
    },
    drive(t, from, to) {
      return from === workPlace || to === workPlace ? Infinity : realEstimate.drive(t, from, to);
    },
  };
  worker.commuteMinutes = undefined;
  check(before > 0 && C.staffWork(town, line).work === 0, 'a worker who can\'t get to work should add nothing');
  town.travelEstimate = realEstimate;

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
    // what it makes this check-in, through the flows (stage 3h)
    made += bench.toMake || 0;
  }
  const expected = Math.floor(perCheckIn * checkIns + 1e-9);
  check(made >= expected - 1 && made >= 1,
    `in 3 days at ${bench.capDay.toFixed(2)} a day the joiner should finish about ${expected} chairs, not ${made}`);
}

checkWageRule();
checkPriceRule();
checkPlansForEveryoneWhoAsked();
checkSpeedRule();
checkOverchargingWarning();
checkUtilityAffordsAtTownPrice();
checkPartUnitsCarryOver();
checkClosingRule();
checkSoldOutSendsToNext();
checkHomeRules();
checkWaitingListRule();
checkNewcomerRule();
checkExportRule();
checkInputsForADay();
checkNoBuyingPastZero();
checkTravelRules();

if (failures) {
  console.log(`${failures} of ${checks} rule checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} rule checks: part-made units carry over; the wage rule raises while a job stays open, cuts while losing money only while someone is out of work, and never goes under the outside wage; the price rule goes up when sold out and down when under-used, never below cost; a line plans for everyone who asked, without counting as sold out; staff work at 50–125% speed by wellbeing, and speed divides labour only; a private utility over 2× its cost is warned about; a sold-out utility values another worker at the town's price; only a business in debt can close; a sold-out seller sends the buyer on and counts them; upkeep, outside owners and repairs follow the home rules; newcomers need an open job and a free home; exporters export what's left as far as the trucks allow; inputs are bought for the check-in and a day more (a full store only when cheap), never past the cash; lateness and unreachable places work.`);
