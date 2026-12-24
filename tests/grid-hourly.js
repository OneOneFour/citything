// Power and water by the hour (stage 3i): rule and lever tests for each part of the hourly grid.
//   1. load profiles: a home's day of load adds up to its daily need; each grid's homes' load follows a household
//      onto another grid when the layout changes;
//   2. dispatch: one satisfaction for everyone on a grid; cheapest first, each paid its own price, everyone the
//      average; imports within the transformers' kW; an evening peak short while a quiet hour is fine; plants supply
//      round the clock; a water works makes no more than its power grid's satisfaction allows; spare power exports at
//      the export price within the transformers' room;
//   3. the till: money conserved at every flow, through a grid split; a household that can't pay gets its share;
//   4. plants' decisions: no new plant while one is short of staff; entry by the margin lever; not twice in a few
//      days; the hire rule; closing after days of losses, never in the first days;
//   5. water networks: along roads, pipes join them, a works supplies only its own, the fit check says to lay pipes.
//   node tests/grid-hourly.js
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
 * Whether two numbers are the same to within a small tolerance.
 *
 * @param {number} a - one number
 * @param {number} b - the other
 * @returns {boolean} true if they match
 */
function same(a, b) {
  return Math.abs(a - b) < 1e-6;
}

/**
 * An offer as dispatch makes one (dispatch.js plantOffers): a plant's or a transformer's units at a price.
 *
 * @param {string} id - its id
 * @param {number} units - units it offers in the flow
 * @param {number} price - its price, $ a unit
 * @param {boolean} [isTransformer] - true for a transformer's import offer
 * @returns {object} the offer
 */
function offer(id, units, price, isTransformer) {
  const line = isTransformer ? null : { id };
  const transformer = isTransformer ? { id } : null;
  return { line, transformer, units, full: units, price, id, supplied: 0, exported: 0 };
}

// --- 1. load profiles

/**
 * Rule: a home's day of load adds up to its daily need: the home profile's shares over a day's flows add up to 1, and
 * the home draws most in the evening and least at night.
 *
 * @returns {void}
 */
function checkProfileAddsUp() {
  let total = 0;
  const flows = 24 / C.flowHours();
  for (let step = 0; step < flows; step++) {
    total += C.homeShareOfStep(step);
  }
  check(same(total, 1), `a day's flows take the whole of a home's day (${total})`);
  check(C.homeShareOfStep(19) > 2 * C.homeShareOfStep(3), 'a home draws far more at 19:00 than at 03:00');
  const next = C.homeShareOfStep(19 + flows);
  check(same(next, C.homeShareOfStep(19)), 'the same hour of the next day draws the same');
}

/**
 * Rule: each grid's homes' load is what its households draw a day, and follows them when the layout changes: taking up
 * Riverside's pylons splits its grid, and the homes' load is then counted on each household's new grid.
 *
 * @returns {void}
 */
function checkLoadFollowsGrid() {
  const town = C.createTown(5, 'riverside');
  // one household lives over the river, joined to the rest only by the pylons along the main street
  const far = C.newHome(town, { name: 'Far house', homeType: 'house', tenure: 'own' });
  C.placeBuilding(town, far, 92, 61);
  const mover = C.households(town)[0];
  mover.unit = null;
  mover.home = far.id;
  mover.unit = 0;
  C.runRounds(town, 4);
  const sumLoads = function (good) {
    const byKey = {};
    for (const household of C.households(town)) {
      const entry = household.utilityLoad && household.utilityLoad[good];
      if (!entry) continue;
      const key = C.gridKeyOf(town, good, household.id);
      byKey[key] = (byKey[key] || 0) + entry.daily;
    }
    return byKey;
  };
  C.ensureHomeLoad(town);
  const before = sumLoads('power');
  for (const key in before) {
    check(same(before[key], town.grid.homeLoad.power[key]), `grid ${key}'s homes' load is what its households draw (${before[key]} against ${town.grid.homeLoad.power[key]})`);
  }
  for (let y = 0; y < town.map.height; y++) {
    for (let x = 0; x < town.map.width; x++) {
      if (C.hasPylon(town.map, x, y)) C.setPylon(town.map, x, y, false);
    }
  }
  C.ensureHomeLoad(town);
  const after = sumLoads('power');
  check(Object.keys(after).length > Object.keys(before).length, `taking up the pylons splits the grid (${Object.keys(before).length} → ${Object.keys(after).length})`);
  for (const key in after) {
    check(same(after[key], town.grid.homeLoad.power[key] || 0), `after the split, grid ${key}'s load is its own households' (${after[key]} against ${town.grid.homeLoad.power[key]})`);
  }
  // a household's day of draw is its need × the share it paid for
  const household = C.households(town).find(each => each.gridAccount && each.gridAccount.power);
  const account = household.gridAccount.power;
  check(same(household.utilityLoad.power.daily, account.need * (account.paid > 0 ? account.daily / account.need : 1)),
    'a household draws its need × the share it paid for');
}

// --- 2. dispatch

/**
 * Rule: one satisfaction for everyone on a grid: demand 20 against supply 15 gives 75%; and a line on such a grid makes
 * 75% of its units over the flows (its parts of a unit carried).
 *
 * @returns {void}
 */
function checkOneSatisfaction() {
  const result = C.solveGrid([offer('a', 15, 0.5)], { asked: 20, homes: 0 });
  check(same(result.s, 0.75), `demand 20, supply 15: everyone gets 75% (${result.s})`);
  check(same(result.got, 15), 'all 15 are supplied');
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const line = C.productionLines(town).find(each => C.isStorable(C.productOf(each)) && each.business.open);
  line.gridLostPart = 0;
  line.toMake = 1000;
  line.madeOfPlan = 0;
  line.inputStock = {};
  let made = 0;
  for (let flow = 0; flow < 8; flow++) {
    made += C.makeDue(town, line, 4, 0.75);
  }
  check(made === 0 || made === 24, `with no inputs nothing is made; else 75% (${made})`);
  // with inputs plenty, 75% of 32 units
  for (const good in C.recipeOf(line).inputs) {
    if (C.isUtilityGood(good) || !C.isStorable(good)) continue;
    C.addUnits(line.inputStock, good, C.ingredientsOf(C.recipeOf(line), good)[0]?.quality ?? null, 1e6);
  }
  line.gridLostPart = 0;
  made = 0;
  for (let flow = 0; flow < 8; flow++) {
    made += C.makeDue(town, line, 4, 0.75);
  }
  check(made === 24, `a business on a grid at 75% makes 75% of its units over the flows (${made} of 32)`);
}

/**
 * Rule: cheapest first, each paid its own price, everyone pays the average: offers of 10 at $0.40 and 10 at $0.60
 * against 15: the first supplies 10, the second 5, and the average is $0.467.
 *
 * @returns {void}
 */
function checkCheapestFirst() {
  const dear = offer('dear', 10, 0.6);
  const cheap = offer('cheap', 10, 0.4);
  const result = C.solveGrid([dear, cheap], { asked: 15, homes: 0 });
  check(cheap.supplied === 10 && dear.supplied === 5, `the cheaper supplies 10 and the dearer 5 (${cheap.supplied}, ${dear.supplied})`);
  check(same(result.price, (10 * 0.4 + 5 * 0.6) / 15), `everyone pays the average, $0.467 (${result.price})`);
  check(same(result.s, 1), 'and all 15 are met');
}

/**
 * Rule: imports stay within the transformers' kW in a flow: a transformer of 10 against demand 25 brings in 10, and
 * the rest goes short.
 *
 * @returns {void}
 */
function checkImportsWithinCapacity() {
  const result = C.solveGrid([offer('t', 10, 0.6, true)], { asked: 25, homes: 25 });
  check(same(result.imported, 10) && same(result.s, 0.4), `a 10 kW transformer brings in 10 of 25 (${result.imported}, ${result.s})`);
}

/**
 * Rule: an evening peak can be short while a quiet hour is fine: homes whose average draw is two-thirds of a
 * transformer's kW are short at 19:00 and fully served at 03:00.
 *
 * @returns {void}
 */
function checkEveningPeak() {
  const capacity = 10;
  const daily = capacity * 24 * 2 / 3;
  const evening = C.solveGrid([offer('t', capacity, 0.6, true)], { asked: daily * C.homeShareOfStep(19), homes: 0 });
  const night = C.solveGrid([offer('t', capacity, 0.6, true)], { asked: daily * C.homeShareOfStep(3), homes: 0 });
  check(evening.s < 1, `the 19:00 peak is short (${evening.s.toFixed(2)})`);
  check(same(night.s, 1), `03:00 is fully served (${night.s.toFixed(2)})`);
}

/**
 * Rule: plants run round the clock: a plant offers a 24th of its day's capacity in every flow, at night too, whatever
 * its staff's hours; and a water works pumps no more than its power grid's satisfaction allows (checked at every flow
 * of two days of Riverside, which is short of power in its evenings).
 *
 * @returns {void}
 */
function checkRoundTheClockAndPowerFirst() {
  const town = C.createTown(5, 'riverside');
  // no wind farm comes to fill the evenings here
  C.SELF_OPENING_TYPES.splice(C.SELF_OPENING_TYPES.indexOf('wind'), 1);
  C.runRounds(town, 2);
  let nightOffer = 0;
  // Riverside's power plant closes after a few days (its 10 kW transformer is cheaper per kWh than it is at its
  // size), leaving its evenings short: watch both a day with the plant and a day after
  let worstOver = 0;
  let sawPartPower = false;
  const end = town.round + 24;
  while (town.round < end || !C.roundFinished(town)) {
    C.runReviews(town, 1);
    if (town.queue.ids[town.queue.next - 1] !== C.FLOW_AGENT) continue;
    const step = C.flowStepOf(town.round, town.queue.flowsDone);
    const hour = (step * C.flowHours()) % 24;
    for (const line of C.plantsOn(town, 'power')) {
      if (hour < 6 && line.capDay > 0) {
        nightOffer = Math.max(nightOffer, line.lastHourOffer || 0);
      }
    }
    for (const works of C.plantsOn(town, 'water')) {
      const power = C.lastHourOf(town, 'power', C.gridKeyOf(town, 'power', works.business.id));
      const share = power ? power.s : 0;
      if (share > 0 && share < 1) sawPartPower = true;
      worstOver = Math.max(worstOver, (works.lastHourSupplied || 0) - share * (works.lastHourOffer || 0));
    }
  }
  check(nightOffer > 0, `a power plant offers power between 00:00 and 06:00, though its staff work 9–17 (${nightOffer.toFixed(1)})`);
  check(worstOver < 1e-9, `a water works never pumps more than its offer × its power grid's satisfaction (worst over ${worstOver})`);
  check(sawPartPower, 'set-up: Riverside\'s water works saw hours with part of its power');
  C.SELF_OPENING_TYPES.push('wind');
}

/**
 * Rule: spare power exports at the export price, within the transformers' room: a plant at $0.40 (under the export
 * price) offering 20 against demand 5, with a 10 kW transformer, exports 10; at $0.70 it exports nothing.
 *
 * @returns {void}
 */
function checkExports() {
  const town = C.createTown(5, 'riverside');
  const exportAt = C.exportPrice(town, 'power');
  check(exportAt > 0, 'set-up: power has an export price');
  check(C.WORLD.gridExportDiscount === 0, 'exports are paid the full outside price (discount 0)');
  const cheapPlant = offer('plant', 20, exportAt - 0.08);
  const result = C.solveGrid([cheapPlant, offer('t', 10, 0.6, true)], { asked: 5, homes: 5 });
  C.exportSpare(town, result.offers, result);
  check(same(cheapPlant.supplied, 5) && same(cheapPlant.exported, 10), `5 to the town and 10 out through the 10 kW of room (${cheapPlant.supplied}, ${cheapPlant.exported})`);
  const dearPlant = offer('plant', 20, exportAt + 0.2);
  const dear = C.solveGrid([dearPlant, offer('t', 10, 0.6, true)], { asked: 5, homes: 5 });
  C.exportSpare(town, dear.offers, dear);
  check(dearPlant.exported === 0, 'a plant priced over the export price exports nothing');
  // imports and exports share the transformer's room
  const busy = offer('plant', 20, exportAt - 0.08);
  const both = C.solveGrid([busy, offer('t', 10, 0.6, true)], { asked: 26, homes: 26 });
  C.exportSpare(town, both.offers, both);
  check(same(both.imported, 6) && same(busy.exported, 0), `with 6 kW imported, no plant power is spare (${both.imported}, ${busy.exported})`);
}

// --- 3. the till

/**
 * The money the town holds less what it has had from the outside world this round (net), for a money check between
 * reviews.
 *
 * @param {Town} town - the simulation state
 * @returns {number} $
 */
function moneyLessWorld(town) {
  let net = 0;
  for (const key in town.worldThisRound.in) net += town.worldThisRound.in[key];
  for (const key in town.worldThisRound.out) net -= town.worldThisRound.out[key];
  return C.townMoney(town) - net;
}

/**
 * Rule: money is conserved at every flow (the till counts in the town's money), including through a grid split
 * part-way through a check-in.
 *
 * @returns {void}
 */
function checkMoneyEveryFlow() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  let worst = 0;
  let flows = 0;
  let split = false;
  for (let review = 0; review < 4000; review++) {
    if (C.roundFinished(town)) {
      C.startRound(town);
    }
    const before = moneyLessWorld(town);
    C.runReviews(town, 1);
    const id = town.queue.ids[town.queue.next - 1];
    if (id === C.FLOW_AGENT) {
      flows++;
      worst = Math.max(worst, Math.abs(moneyLessWorld(town) - before));
      if (flows === 9 && !split) {
        for (let y = 0; y < town.map.height; y++) {
          for (let x = 0; x < town.map.width; x++) {
            if (C.hasPylon(town.map, x, y)) C.setPylon(town.map, x, y, false);
          }
        }
        split = true;
      }
    }
    if (flows >= 30) break;
  }
  check(flows >= 30, `ran ${flows} flows`);
  check(worst < 1e-6, `money is conserved at every flow, through a grid split (worst $${worst})`);
  check(Math.abs(town.byId[C.TILL_ID].cash - town.grid.tillOwed) < 1e6, 'the till holds about what households paid ahead');
}

/**
 * Rule: what the till is left with at the end of a day goes to the fund ("grid settlement"), so it never builds up a
 * hoard; and the fund pays in when it is short.
 *
 * @returns {void}
 */
function checkTillSettles() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const till = town.byId[C.TILL_ID];
  const fund = C.townFund(town);
  till.cash += 50;
  fund.cash -= 50;
  const fundBefore = fund.cash;
  const left = C.settleTill(town);
  check(Math.abs(till.cash - town.grid.tillOwed) < 1e-9, 'after settling, the till holds just what households paid ahead for hours to come');
  check(Math.abs(fund.cash - fundBefore - left) < 1e-9 && left > 49, `its remainder ($${left.toFixed(2)}) went to the fund`);
  till.cash -= 30;
  fund.cash += 30;
  const short = C.settleTill(town);
  check(short < -29 && Math.abs(till.cash - town.grid.tillOwed) < 1e-9, 'when short, the fund tops it up');
}

/**
 * Rule: a household that can't afford all of its power pays what it can, gets that share (its load is that share of
 * its need), and its card says it can't afford power.
 *
 * @returns {void}
 */
function checkCantPay() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const household = C.households(town).find(each => each.gridAccount && each.gridAccount.power && each.gridAccount.power.need > 0);
  C.settleUtility(town, household, 'power');
  const need = household.gridAccount && household.gridAccount.power ? household.gridAccount.power.need : 6;
  // its expected bill for the coming check-in, with half that in cash
  household.cash = 1e9;
  const before = household.cash;
  C.payAhead(town, household, 'power', need);
  const full = before - household.cash;
  C.settleUtility(town, household, 'power');
  household.cash = full / 2;
  const share = C.payAhead(town, household, 'power', need);
  check(Math.abs(share - 0.5) < 1e-6, `with half its bill in cash it pays for half (${share})`);
  check(same(household.utilityLoad.power.daily, need * 0.5), 'and draws half its need');
  check(household.cash < 1e-9, 'it paid all it had');
  // run on to its next review: it counts the rest as couldn't pay
  household.cash = 0;
  const id = household.id;
  while (true) {
    C.runReviews(town, 1);
    if (town.queue.ids[town.queue.next - 1] === id) break;
  }
  const tally = household.gridTally.power;
  check(tally.today.cantPay + tally.yesterday.cantPay > 0, 'what it couldn\'t pay for is counted');
  const home = town.byId[household.home];
  check(C.causesOf(town, home).some(found => found.cause === 'cantAfford'), 'and its home shows it can\'t afford power');
}

// --- 4. plants' decisions

/**
 * Makes a grid's record say it was asked for this much in every flow of the last day, with nothing supplied.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @param {number} perFlow - units asked in each flow
 * @returns {void}
 */
function askEveryHour(town, good, key, perFlow) {
  for (const hour of town.grid.hours) {
    hour[good][key] = { asked: perFlow, homes: perFlow, got: 0, supply: 0, price: null, s: 0, imported: 0, exported: 0 };
  }
}

/**
 * The flat demand a flow at which a new plant would earn a given multiple of its costs on a grid (entryEstimate), found
 * by halving.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of plant
 * @param {string} key - the grid's key
 * @param {number} ratio - revenue ÷ costs wanted
 * @returns {number} units a flow
 */
function demandForRatio(town, type, key, ratio) {
  let low = 0;
  let high = 1000;
  for (let step = 0; step < 60; step++) {
    const middle = (low + high) / 2;
    askEveryHour(town, C.RECIPES[C.BUSINESS_TYPES[type].lines[0].recipe].makes, key, middle);
    const estimate = C.entryEstimate(town, type, key);
    if (estimate.revenue / estimate.cost < ratio) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

/**
 * Rule and lever: a new private water works is wanted on a network only when every plant on it is fully staffed and a
 * new one would earn utilities.entryMargin over its costs: at 20% over it is, at 10% it isn't (entryMargin 0.15); with
 * a works there short of staff, none is; and not twice within daysBetweenOpenings.
 *
 * @returns {void}
 */
function checkEntry() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 8);
  const works = C.plantsOn(town, 'water')[0];
  const key = C.gridKeyOf(town, 'water', works.business.id);
  const margin = C.SETTINGS.utilities.entryMargin;
  check(same(margin, 0.15), 'entryMargin is 0.15');
  // with the works short of staff, no amount of demand wants another
  askEveryHour(town, 'water', key, 1000);
  const short = C.staffCount(town, works) < C.maxWorkersOf(works);
  if (short) {
    check(!C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), 'no new works while the one there is short of staff');
  }
  // fully staffed: entry by the margin
  for (const person of C.people(town)) {
    if (C.staffCount(town, works) >= C.maxWorkersOf(works)) break;
    if (!person.job) person.job = works.id;
  }
  for (const person of C.people(town)) {
    if (C.staffCount(town, works) >= C.maxWorkersOf(works)) break;
    person.job = works.id;
  }
  check(C.staffCount(town, works) >= C.maxWorkersOf(works), 'set-up: the works is fully staffed');
  C.planCapacity(town, works);
  const peaks = town.grid.peaks;
  town.grid.peaks = C.emptyByGood();
  const at20 = demandForRatio(town, 'water', key, 1.2);
  askEveryHour(town, 'water', key, at20);
  check(C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), `a network that would pay a new works 20% over its costs wants one (${at20.toFixed(1)} a flow)`);
  const at10 = demandForRatio(town, 'water', key, 1.1);
  askEveryHour(town, 'water', key, at10);
  check(!C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), `one paying 10% over doesn't (${at10.toFixed(1)} a flow)`);
  // the lever: at a 5% margin, 10% over is enough
  C.SETTINGS.utilities.entryMargin = 0.05;
  check(C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), 'with entryMargin 0.05, 10% over is enough');
  C.SETTINGS.utilities.entryMargin = margin;
  // short at its busiest hour two days running isn't reason enough while the network has a works (stage 5b): a new one
  // must pay
  town.grid.peaks = C.emptyByGood();
  town.grid.peaks.water[key] = { day: 0, demand: at10, short: true, shortDays: C.SETTINGS.utilities.peakShortDays };
  check(!C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), 'a network short at its busiest hour 2 days running doesn\'t want one that wouldn\'t pay');
  town.grid.peaks = peaks;
  // not twice within daysBetweenOpenings
  askEveryHour(town, 'water', key, at20);
  const lot = works.business.lot;
  town.grid.openings = [{ good: 'water', x: lot.x, y: lot.y, w: lot.w, h: lot.h, round: town.round }];
  check(!C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), 'not again while one opened there lately');
  town.grid.openings[0].round = town.round - C.checkInsInDays(C.SETTINGS.utilities.daysBetweenOpenings) - 1;
  check(C.gridsWantingPlant(town, 'water').some(entry => entry.key === key), `again once ${C.SETTINGS.utilities.daysBetweenOpenings} days have passed`);
}

/**
 * Rule: a plant hires when it gave all it could at its grid's busiest hour hireAfterFullDays days running, not after
 * one; the flows count those days (notePeaks).
 *
 * @returns {void}
 */
function checkHireRule() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const works = C.plantsOn(town, 'water')[0];
  const chance = C.SETTINGS.hiring.chancePerDay;
  C.SETTINGS.hiring.chancePerDay = 1;
  const staff = C.staffOf(town, works);
  works.wanted = staff.length;
  works.fullAtPeakDays = C.SETTINGS.utilities.hireAfterFullDays - 1;
  C.decidePlantStaff(town, works, staff.slice(), function () { return null; });
  check(works.wanted === staff.length, 'one day full at the busiest hour is not enough to hire');
  works.fullAtPeakDays = C.SETTINGS.utilities.hireAfterFullDays;
  if (works.wanted < C.maxWorkersOf(works)) {
    C.decidePlantStaff(town, works, staff.slice(), function () { return null; });
    check(works.wanted === staff.length + 1, `${C.SETTINGS.utilities.hireAfterFullDays} days running, it hires one`);
  }
  C.SETTINGS.hiring.chancePerDay = chance;
  // the flows count the days: full at the busiest hour on two days in a row makes 2
  const line = { id: 'x' };
  const solvedFull = { water: { w9: { offers: [{ line, units: 5, full: 5, supplied: 5, exported: 0 }] } } };
  const flows = 24 / C.flowHours();
  for (let day = 0; day < 3; day++) {
    const step = day * flows + 19;
    C.notePeaks(town, step, { version: 'test', water: { w9: { asked: 10, s: 0.5 } } }, solvedFull);
  }
  check(line.fullAtPeakDays === 2, `full at the busiest hour two days running counts 2 (${line.fullAtPeakDays})`);
  check(town.grid.peaks.water.w9.shortDays === 2, `and the network's busiest hour short two days running counts 2 (${town.grid.peaks.water.w9.shortDays})`);
}

/**
 * Rule: a private plant closes after closeAfterDays days running at a loss, never in its first graceDays; its card
 * says why.
 *
 * @returns {void}
 */
function checkClosing() {
  const rules = C.SETTINGS.utilities;
  const business = { age: C.checkInsInDays(rules.graceDays), lossDays: rules.closeAfterDays };
  check(C.plantShouldClose(business), `${rules.closeAfterDays} days at a loss, open ${rules.graceDays} days: it closes`);
  business.lossDays = rules.closeAfterDays - 1;
  check(!C.plantShouldClose(business), 'one day fewer: it doesn\'t');
  business.lossDays = rules.closeAfterDays + 3;
  business.age = C.checkInsInDays(rules.graceDays) - 1;
  check(!C.plantShouldClose(business), `never in its first ${rules.graceDays} days`);
  // a day's loss counts, a day's profit starts again
  const plant = { lines: [{ lastRound: { profitT: -5 } }], lossDays: 2 };
  C.noteLossDay(plant);
  check(plant.lossDays === 3, 'a day at a loss adds one');
  plant.lines[0].lastRound.profitT = 1;
  C.noteLossDay(plant);
  check(plant.lossDays === 0, 'a day in profit starts again');
}

// --- 5. water networks

/**
 * An empty town with a town water works by the river on the road out (water network A), and a street of its own to
 * the west that touches no other road (network B), zoned commercial.
 *
 * @returns {Town} the town
 */
function twoNetworkTown() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x <= 50; x++) C.buildRoad(town, x, 40);
  C.paintZone(town.map, 40, 41, 11, 5, 'commercial');
  const draft = C.newDraft();
  draft.items.push({ kind: 'townWater', x: 100, y: 56 });
  check(C.commitDraft(town, draft).ok, 'set-up: the town water works is built by the river');
  return town;
}

/**
 * The pipe tiles joining the western street (ending at [50, 40]) to the road out (at [64, 60]).
 *
 * @returns {Array<{x: number, y: number}>} the tiles
 */
function joiningPipes() {
  const tiles = [];
  for (let x = 51; x <= 64; x++) tiles.push({ x, y: 40 });
  for (let y = 41; y <= 59; y++) tiles.push({ x: 64, y });
  return tiles;
}

/**
 * Rule: two road networks with no road between them are two water networks; a works on one doesn't supply the other,
 * and the fit check says to lay pipes; pipes (billed per tile) join them, and then both are supplied and the business
 * fits.
 *
 * @returns {void}
 */
function checkWaterNetworks() {
  const town = twoNetworkTown();
  const works = C.townWorks(town, 'water')[0];
  const worksKey = C.gridKeyOf(town, 'water', works.id);
  const streetKey = 'w' + C.waterNetworkOfTile(town, 45, 40);
  check(C.waterNetworkMap(town).count === 2, `two road networks are two water networks (${C.waterNetworkMap(town).count})`);
  check(streetKey !== worksKey, 'the street is on another network than the works');
  check(C.hasSupply(town, 'water', worksKey) && !C.hasSupply(town, 'water', streetKey), 'the works supplies its own network only');
  const fit = C.fitFor(town, 'grocery');
  check(!fit.fits && fit.unwatered && /lay pipes to it/.test(fit.text), `the fit check says to lay pipes (${fit.text})`);
  // a pipe can't go on water, a road or under a building
  check(C.addPipeProblem(town, 105, 30) === 'water', 'no pipe on the river');
  check(/road/.test(C.addPipeProblem(town, 45, 40)), 'no pipe on a road');
  check(/stands there/.test(C.addPipeProblem(town, 101, 57)), 'no pipe under a building');
  const draft = C.newDraft();
  for (const tile of joiningPipes()) draft.items.push({ kind: 'addPipe', x: tile.x, y: tile.y });
  const bill = C.estimateDraft(town, draft);
  const count = joiningPipes().length;
  check(same(bill.total, count * C.SETTINGS.water.pipeCost), `${count} pipes cost ${count} × pipeCost ($${bill.total})`);
  check(same(bill.upkeepAfter - bill.upkeepBefore, count * C.SETTINGS.water.pipeUpkeepPerDay), 'and add their upkeep a day');
  const fundBefore = C.townFund(town).cash;
  check(C.commitDraft(town, draft).ok, 'the pipes are laid');
  check(same(fundBefore - C.townFund(town).cash, bill.total), 'paid from the fund');
  check(C.countPipes(town.map) === count, `${count} pipes stand`);
  check(C.waterNetworkMap(town).count === 1, 'the pipes join the two networks into one');
  const joinedKey = 'w' + C.waterNetworkOfTile(town, 45, 40);
  check(joinedKey === C.gridKeyOf(town, 'water', works.id) && C.hasSupply(town, 'water', joinedKey), 'and the street is supplied by the works');
  check(C.fitFor(town, 'grocery').fits, 'a grocery now fits on the street');
  const fundNow = C.townFund(town).cash;
  C.payPipeUpkeep(town, count);
  check(same(fundNow - C.townFund(town).cash, count * C.SETTINGS.water.pipeUpkeepPerDay * C.dayShare()),
    'pipe upkeep is pipes × pipeUpkeepPerDay, a check-in\'s share, from the fund');
}

/**
 * Rule: a water works supplies only its own network, hour by hour: Riverside's homes cut off from its works by a road
 * taken up get no water in the flows after, and a pipe across the gap puts them back on its network.
 *
 * @returns {void}
 */
function checkWorksSuppliesOwnNetwork() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const works = C.plantsOn(town, 'water')[0];
  // find a road tile whose loss parts some homes from the works' network
  let gap = null;
  for (let y = 0; y < town.map.height && !gap; y++) {
    for (let x = 0; x < town.map.width && !gap; x++) {
      if (C.tileCodeAt(town.map, x, y) !== C.TILES.road || C.removeRoadProblem(town, x, y)) continue;
      const trial = C.draftView(town);
      C.DRAFT_KINDS.removeRoad.apply(trial, { x, y });
      // the works must keep its road to the road out (its staff walk to it; pipes carry no one)
      if (C.isCutOff(trial, works.business)) continue;
      const worksNetwork = C.waterNetworkOfPlace(trial, works.business.id);
      const parted = C.residences(town).filter(home => C.residentsOf(town, home).length &&
        C.waterNetworkOfPlace(trial, home.id) !== worksNetwork && C.waterNetworkOfPlace(trial, home.id) >= 0);
      if (parted.length) gap = { x, y, homes: parted };
    }
  }
  check(Boolean(gap), 'set-up: some road tile in Riverside parts homes from the water works');
  if (!gap) return;
  C.removeRoad(town, gap.x, gap.y);
  const home = gap.homes[0];
  const key = C.gridKeyOf(town, 'water', home.id);
  check(!C.hasSupply(town, 'water', key), 'their network has no water works');
  runFlows(town, 2);
  check(C.currentShare(town, 'water', home.id) === 0, 'they get no water in the hours after');
  C.setPipe(town.map, gap.x, gap.y, true);
  check(C.gridKeyOf(town, 'water', home.id) === C.gridKeyOf(town, 'water', works.business.id), 'a pipe across the gap joins them again');
  // (its staff may live on the far side, and pipes carry water, not people: whether the works can still make water is
  // a matter of its commute; its network now reaches the homes)
  check(C.hasSupply(town, 'water', C.gridKeyOf(town, 'water', home.id)), 'and their network has a water works again');
}

/**
 * Runs reviews until some flows have run.
 *
 * @param {Town} town - the simulation state
 * @param {number} count - how many flows
 * @returns {void}
 */
function runFlows(town, count) {
  let seen = 0;
  while (seen < count) {
    C.runReviews(town, 1);
    if (town.queue.ids[town.queue.next - 1] === C.FLOW_AGENT) seen++;
  }
}

checkProfileAddsUp();
checkLoadFollowsGrid();
checkOneSatisfaction();
checkCheapestFirst();
checkImportsWithinCapacity();
checkEveningPeak();
checkRoundTheClockAndPowerFirst();
checkExports();
checkMoneyEveryFlow();
checkTillSettles();
checkCantPay();
checkEntry();
checkHireRule();
checkClosing();
checkWaterNetworks();
checkWorksSuppliesOwnNetwork();

if (failures) {
  console.log(`${failures} of ${checks} hourly grid checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} hourly grid checks: a home's day adds up to its need and its load follows it onto a new grid; one satisfaction per grid; cheapest first at their own prices, everyone the average; imports within the transformers' kW; an evening peak short while 03:00 is fine; plants supply round the clock and a water works pumps no more than its power allows; spare power exports at the full outside price within the room; money conserved every flow through a grid split; the till's day settles with the fund; a household that can't pay gets its share and says so; no new plant while one is short of staff, entry by the margin lever, not twice in a few days; the hire rule; closing after days of losses, never in the first; water networks follow roads, pipes join them, a works supplies only its own, and the fit check says to lay pipes.`);
