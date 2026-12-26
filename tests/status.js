// What holds a building back (stage 3f: src/engine/status.js causesOf): each cause fires from its own state and not
// otherwise; the causes come in priority order (no staff and no water shows water first); "few customers" doesn't fire
// for a café at night; selling out is an opportunity, never the main cause; and each cause's sentence names the town's
// own figures (an explanation test: a loss is the business's average loss, few customers its own sales and capacity, a
// closed business its closing reason). Also the engine fields the causes read: a line short of inputs says so
// (line.inputShort). (A line's hourly record is in tests/flows.js.)
//   node tests/status.js
import * as C from './engine-node.js';

let failures = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * The cause keys of a building, in order.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a business, home or transformer
 * @returns {Array<string>} the keys
 */
function keysOf(town, building) {
  return C.causesOf(town, building).map(found => found.cause);
}

/**
 * Riverside run for 10 days: a town with every kind of business.
 *
 * @returns {Town} the town
 */
function riverside() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 40);
  return town;
}

/**
 * An open business of a type with staff, from a town.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its business type
 * @returns {Business|undefined} the business
 */
function staffedBusiness(town, type) {
  return C.businesses(town).find(business => business.type === type && business.open && C.staffOf(town, business).length);
}

/**
 * Puts a business into a neutral state for one cause to be switched on: open a while, making money, its lines staffed,
 * at full speed, on time, with inputs, busy, not selling out, and no power or water asked.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {void}
 */
function makeHealthy(town, business) {
  business.days = 40;
  business.profitEMA = 10;
  business.gridTally = {};
  for (const line of business.lines) {
    line.wanted = C.staffOf(town, line).length;
    line.vacantRounds = 0;
    line.speed = 1;
    line.lateShare = 0;
    line.inputShort = false;
    line.util = 0.8;
    line.unmetEMA = 0;
    line.limitBy = 'labour';
    line.lastGridShort = undefined;
    line.price = line.cost ? line.cost.total : line.price;
  }
}

/**
 * A day's count of asks with these figures (the rest 0).
 *
 * @param {object} figures - asked, got, short, cantPay
 * @returns {object} the count
 */
function tally(figures) {
  return Object.assign({ asked: 0, got: 0, short: 0, cantPay: 0, cost: 0 }, figures);
}

/**
 * Sets the satisfaction of a building's grid in its latest hour (stage 3i: "power short" needs its grid still short
 * now), as if the grid had just been solved.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a business, home or household
 * @param {string} good - 'power' or 'water'
 * @param {number} share - from 0 to 1
 * @returns {void}
 */
function setShareNow(town, building, good, share) {
  const hours = town.grid.hours;
  let hour = hours[hours.length - 1];
  if (!hour || hour.version !== C.keysVersion(town)) {
    hour = { step: hour ? hour.step + 1 : 0, version: C.keysVersion(town), power: {}, water: {} };
    hours.push(hour);
  }
  hour[good][C.gridKeyOf(town, good, building.id)] = {
    asked: 10, homes: 0, got: 10 * share, supply: 10 * share, price: 0.5, s: share, imported: 0, exported: 0,
  };
}

/**
 * Rule: each business cause fires from its own state, and a healthy business has none.
 *
 * @returns {void}
 */
function checkBusinessCauses() {
  const town = riverside();
  const shop = staffedBusiness(town, 'grocery');
  if (!shop) {
    check(false, 'Riverside should have a staffed grocery after 10 days');
    return;
  }
  const line = shop.lines[0];
  makeHealthy(town, shop);
  check(keysOf(town, shop).length === 0, `a healthy grocery has no causes (got ${keysOf(town, shop).join(', ')})`);

  // one cause at a time: [what it is, how to switch it on, how to switch it off]
  const switches = [
    ['staffLimit', function () { line.wanted = C.staffOf(town, line).length + 1; line.vacantRounds = 4; }, function () { line.wanted = C.staffOf(town, line).length; line.vacantRounds = 0; }],
    ['staffSlow', function () { line.speed = 0.85; }, function () { line.speed = 0.95; }],
    ['staffLate', function () { line.lateShare = 0.2; }, function () { line.lateShare = 0.01; }],
    ['inputsShort', function () { line.inputShort = true; }, function () { line.inputShort = false; }],
    ['fewCustomers', function () { line.util = 0.2; }, function () { line.util = 0.5; }],
    ['losingMoney', function () { shop.profitEMA = -12; }, function () { shop.profitEMA = 3; }],
    ['openedToday', function () { shop.days = 2; }, function () { shop.days = 40; }],
    ['sellingOut', function () { line.unmetEMA = 20; line.capEMA = 30; }, function () { line.unmetEMA = 0; }],
    ['powerShort', function () { shop.gridTally = { power: { today: tally({ asked: 10, short: 4, got: 6 }), yesterday: tally({}) } }; setShareNow(town, shop, 'power', 0.6); },
      function () { shop.gridTally = { power: { today: tally({ asked: 10, got: 10 }), yesterday: tally({}) } }; setShareNow(town, shop, 'power', 1); }],
    ['waterShort', function () { shop.gridTally = { water: { today: tally({ asked: 10, short: 3, got: 7 }), yesterday: tally({}) } }; setShareNow(town, shop, 'water', 0.7); },
      function () { shop.gridTally = {}; setShareNow(town, shop, 'water', 1); }],
  ];
  for (const [cause, on, off] of switches) {
    on();
    check(keysOf(town, shop).includes(cause), `${cause} fires from its state (got ${keysOf(town, shop).join(', ')})`);
    off();
    check(!keysOf(town, shop).includes(cause), `${cause} doesn't fire once its state is gone (got ${keysOf(town, shop).join(', ')})`);
  }
  // losing money needs losingDays open: a day-old loss is "opened today", not yet "losing money"
  shop.profitEMA = -12;
  shop.days = C.checkInsInDays(C.SETTINGS.status.losingDays) - 1;
  check(!keysOf(town, shop).includes('losingMoney'), 'losing money waits until the business has been open losingDays');
  makeHealthy(town, shop);

  // few customers needs staff and inputs: short of inputs is the cause then, not few customers
  line.util = 0.1;
  line.inputShort = true;
  check(!keysOf(town, shop).includes('fewCustomers'), 'few customers doesn\'t fire while short of inputs');
  makeHealthy(town, shop);

  // no staff
  const staff = C.staffOf(town, shop);
  for (const person of staff) person.job = null;
  check(keysOf(town, shop)[0] === 'noStaff', `no staff fires when nobody is employed (got ${keysOf(town, shop).join(', ')})`);
  check(!keysOf(town, shop).includes('staffSlow'), 'with no staff, no "staff slow"');
}

/**
 * Rule: the causes come in priority order. No staff and no water shows water first; cut off comes before everything
 * but closed; selling out is listed last and is never the main cause.
 *
 * @returns {void}
 */
function checkPriority() {
  const town = riverside();
  const shop = staffedBusiness(town, 'grocery');
  makeHealthy(town, shop);
  shop.lines[0].unmetEMA = 20;
  shop.lines[0].capEMA = 30;
  check(C.mainCause(C.causesOf(town, shop)) === null, 'selling out alone is not a main cause: the building runs well');
  shop.gridTally = { water: { today: tally({ asked: 8, short: 8 }), yesterday: tally({}) } };
  setShareNow(town, shop, 'water', 0);
  for (const person of C.staffOf(town, shop)) person.job = null;
  const keys = keysOf(town, shop);
  check(keys[0] === 'waterShort' && keys.indexOf('noStaff') > 0, `no staff and no water shows water first (got ${keys.join(', ')})`);
  check(keys[keys.length - 1] === 'sellingOut', `selling out is listed last (got ${keys.join(', ')})`);
  for (let index = 1; index < keys.length; index++) {
    check(C.CAUSE_ORDER.indexOf(keys[index - 1]) < C.CAUSE_ORDER.indexOf(keys[index]), `causes in priority order (${keys.join(', ')})`);
  }
  const diner = C.businesses(town).find(business => business.type === 'diner' && business.open);
  C.removeRoad(town, 53, 60);
  C.removeRoad(town, 54, 60);
  check(keysOf(town, diner)[0] === 'cutOff', `a cut-off business shows cut off first (got ${keysOf(town, diner).join(', ')})`);
  check(C.causeText(C.causesOf(town, diner)[0]).startsWith('Cut off'), 'and says so');
}

/**
 * Rule: "few customers" reads the smoothed share busy, so a café that is busy by day doesn't show it at night, when it
 * sells nothing.
 *
 * @returns {void}
 */
function checkCafeAtNight() {
  const town = riverside();
  const isBusy = line => line.util != null && line.util >= C.SETTINGS.status.fewCustomersBelow + 0.1;
  const cafe = C.businesses(town).find(business => business.type === 'cafe' && business.open && business.lines.some(isBusy));
  const busy = cafe && cafe.lines.find(isBusy).profile.label.toLowerCase();
  if (!cafe) {
    check(false, 'Riverside should have a busy café after 10 days');
    return;
  }
  // run until a check-in between midnight and 06:00 has been reviewed, when nobody buys coffee
  let tries = 0;
  do {
    C.runRound(town);
    tries++;
  } while (C.checkInOfDay(town.round) !== 0 && tries < 8);
  check(C.checkInOfDay(town.round) === 0, 'reached the night check-in');
  // (its other line may be quiet: a café's kitchen and coffee bar each have customers of their own)
  const quiet = C.causesOf(town, cafe).filter(found => found.cause === 'fewCustomers').map(found => String(found.numbers.line).toLowerCase());
  check(cafe.open && !quiet.includes(busy), `a busy ${busy} doesn't show few customers at night (quiet: ${quiet.join(', ') || 'none'})`);
}

/**
 * Rule: a home's causes come from its households: power or water short, couldn't pay, out of work; an owner living
 * off a business isn't out of work.
 *
 * @returns {void}
 */
function checkHomeCauses() {
  const town = riverside();
  const home = C.residences(town).find(candidate => C.residentsOf(town, candidate).length === 1
    && !C.isOwner(town, C.residentsOf(town, candidate)[0]));
  const household = C.residentsOf(town, home)[0];
  household.gridTally = {};
  household.unempRounds = 0;
  check(keysOf(town, home).length === 0, `a home whose household is fine has no causes (got ${keysOf(town, home).join(', ')})`);
  household.gridTally = { power: { today: tally({ asked: 6, short: 6 }), yesterday: tally({}) } };
  setShareNow(town, home, 'power', 0.5);
  check(keysOf(town, home).includes('powerShort'), 'a home whose household went without power shows power short');
  check(C.householdCauses(town, household).some(found => found.cause === 'powerShort'), 'and so does the household');
  setShareNow(town, home, 'power', 1);
  household.gridTally = { water: { today: tally({ asked: 6, cantPay: 6 }), yesterday: tally({}) } };
  check(keysOf(town, home).includes('cantAfford') && !keysOf(town, home).includes('waterShort'),
    `a household that couldn't pay shows can't afford, not water short (got ${keysOf(town, home).join(', ')})`);
  household.gridTally = {};
  const days = C.SETTINGS.status.outOfWorkDays;
  household.unempRounds = C.checkInsInDays(days) - 1;
  check(!keysOf(town, home).includes('outOfWork'), `out of work waits ${days} days`);
  household.unempRounds = C.checkInsInDays(days);
  check(keysOf(town, home).includes('outOfWork'), `a household with nobody working for ${days} days is out of work`);
}

/**
 * Rule (stage 3h; by the hour since stage 3i): "power short" clears as soon as the building's grid can serve it again:
 * a building that went short today is short while its grid's latest hour is under status.okShare, clear once the grid
 * is back (a transformer built, say).
 *
 * @returns {void}
 */
function checkPowerShortClears() {
  const town = riverside();
  const shop = staffedBusiness(town, 'grocery');
  makeHealthy(town, shop);
  shop.gridTally = { power: { today: tally({ asked: 10, short: 10 }), yesterday: tally({}) } };
  setShareNow(town, shop, 'power', 0);
  check(keysOf(town, shop).includes('powerShort'), 'a business refused power on a grid with nothing to give is power short');
  setShareNow(town, shop, 'power', 1);
  check(!keysOf(town, shop).includes('powerShort'), 'once its grid can serve it, the cause clears at once');
  shop.gridTally = {};
}

/**
 * Rule: a transformer with no operators shows no staff; one cut off from the road out shows cut off; one bringing power
 * shows nothing.
 *
 * @returns {void}
 */
function checkTransformerCauses() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 60);
  const first = C.addTransformer(town, 50, 58);
  check(keysOf(town, first).length === 0, `the first transformer needs no staff and brings power (got ${keysOf(town, first).join(', ')})`);
  const second = C.addTransformer(town, 56, 58);
  check(second.jobs > 0 && keysOf(town, second)[0] === 'noStaff', `a later transformer with no operators shows no staff (got ${keysOf(town, second).join(', ')})`);
  check(/operator/.test(C.causeText(C.causesOf(town, second)[0])), 'and names its operators');
}

/**
 * Explanation tests: each sentence names the town's own figures.
 *
 * @returns {void}
 */
function checkSentences() {
  const town = riverside();
  for (const building of C.buildings(town).concat(C.transformers(town))) {
    for (const found of C.causesOf(town, building)) {
      const text = C.causeText(found);
      check(typeof text === 'string' && text.length > 4 && !/undefined|NaN|null/.test(text), `${building.name}: a plain sentence (${text})`);
      check(!/check-in|wellbeing|yesterday/i.test(text), `${building.name}: no "check-in", "wellbeing" or "yesterday" (${text})`);
      if (found.cause === 'losingMoney') {
        const named = Number(text.match(/^Losing \$([\d,]+) a day/)[1].replace(/,/g, ''));
        check(Math.abs(named + building.profitEMA) < 1, `${building.name}: the loss it names is its average loss`);
        // stage 3j: why, in figures: its biggest cost a day against its sales a day
        const money = C.moneyADay(building);
        if (money.biggestCost && money.biggestCost.amount > 0.5 && money.sales > 0.5) {
          const sales = `$${Math.round(money.sales).toLocaleString('en-US')} of sales`;
          const cost = `$${Math.round(money.biggestCost.amount).toLocaleString('en-US')} a day`;
          check(text.includes(sales) && text.includes(cost), `${building.name}: it names its biggest cost and its sales (${text})`);
        }
      }
      if (found.cause === 'closed') {
        check(text.startsWith('Closed'), `${building.name}: a closed business gives its closing reason`);
      }
      if (found.cause === 'fewCustomers') {
        const line = building.lines.find(candidate => candidate.profile.label === found.numbers.line);
        check(Math.abs(found.numbers.sold - line.servedEMA) < 1e-9 && Math.abs(found.numbers.couldMake - line.capEMA) < 1e-9,
          `${building.name}: the sales and capacity it names are its averages`);
      }
    }
  }
  // power and water in kWh and litres, never a percentage
  const shop = staffedBusiness(town, 'grocery');
  makeHealthy(town, shop);
  shop.gridTally = { power: { today: tally({ asked: 10, short: 4, got: 6 }), yesterday: tally({}) } };
  setShareNow(town, shop, 'power', 0.6);
  const power = C.causeText(C.causesOf(town, shop).find(found => found.cause === 'powerShort'));
  check(/4 kWh of the 10 kWh/.test(power) && !/%/.test(power), `power short is in kWh, not a percentage (${power})`);
  shop.gridTally = { water: { today: tally({ asked: 10, short: 3, got: 7 }), yesterday: tally({}) } };
  setShareNow(town, shop, 'water', 0.7);
  const water = C.causeText(C.causesOf(town, shop).find(found => found.cause === 'waterShort'));
  check(/300 L of the 1,000 L/.test(water) && /can’t keep up/.test(water), `water short is in litres and says the works can't keep up (${water})`);
}

/**
 * Explanation test: "power short" names the grid when it has no supply at all.
 *
 * @returns {void}
 */
function checkNoSupplyNamesGrid() {
  const town = C.createTown(5, 'riverside');
  for (let y = 0; y < town.map.height; y++) {
    for (let x = 0; x < town.map.width; x++) {
      if (C.hasPylon(town.map, x, y)) C.setPylon(town.map, x, y, false);
    }
  }
  C.runRounds(town, 4);
  const home = C.residences(town).find(candidate => C.residentsOf(town, candidate).length
    && !C.hasSupply(town, 'power', C.gridKeyOf(town, 'power', candidate.id)));
  if (!home) {
    check(false, 'without its pylons some Riverside home should be on a grid with no supply');
    return;
  }
  const short = C.causesOf(town, home).find(found => found.cause === 'powerShort');
  const number = Number(C.gridKeyOf(town, 'power', home.id).slice(1)) + 1;
  check(Boolean(short) && short.numbers.noSupply, 'a home on a grid with no supply shows power short, with no supply');
  check(short && C.causeText(short).startsWith(`No power: grid ${number} has no supply`), `it names its grid (${short && C.causeText(short)})`);
}

/**
 * Rule (production, stage 3f): a line whose inputs can't cover what its staff could make and it planned is short of
 * inputs; with its store full, it isn't.
 *
 * @returns {void}
 */
function checkInputShort() {
  const town = riverside();
  const shop = staffedBusiness(town, 'grocery');
  const line = shop.lines[0];
  C.planCapacity(town, line);
  C.planOutput(line);
  line.plan = Math.max(line.plan, 2);
  line.inputStock = {};
  C.planCapacity(town, line);
  if (line.capWork < 1) {
    line.capWork = 2;
    line.capT = 2;
  }
  C.makeOutput(town, line);
  check(line.inputShort === true, 'a grocery with an empty store is short of inputs');
  check(C.scarcestInput(line) === 'produce', `its scarcest input is produce (got ${C.scarcestInput(line)})`);
}

/**
 * The one thing holding a line back (stage 5c, lineLimit): with nothing wrong, the lowest of what it expects to sell,
 * what its staff can make and its output cap; a cause of its own or of its building comes before those; money and customers
 * turned away are never it.
 *
 * @returns {void}
 */
function checkLineLimit() {
  const town = riverside();
  const shop = staffedBusiness(town, 'grocery');
  const line = shop.lines[0];
  const cap = C.maxOutputOf(line);
  makeHealthy(town, shop);
  line.days = 40;
  line.exportEMA = 0;
  line.askedEMA = 0;
  line.servedEMA = 5;
  line.capDay = 10;
  check(C.lineLimit(town, line).limit === 'sales', 'a line that could make more than it sells is held by its sales');
  line.askedEMA = cap * 3;
  line.capDay = cap / 2;
  check(C.lineLimit(town, line).limit === 'staff', 'one that sells all its staff can make is held by its staff');
  line.capDay = cap;
  check(C.lineLimit(town, line).limit === 'building', 'one making its output cap is held by the building');
  shop.profitEMA = -50;
  line.unmetEMA = cap;
  check(C.lineLimit(town, line).cause === null, 'losing money and selling out are not what holds a line back');
  line.speed = 0.6;
  check(C.lineLimit(town, line).cause === 'staffSlow', 'slow staff come before the cap');
  line.inputShort = true;
  line.speed = 1;
  check(C.lineLimit(town, line).cause === 'inputsShort', 'a line short of inputs is held by them');
  for (const person of C.staffOf(town, line)) {
    person.job = null;
  }
  check(C.lineLimit(town, line).cause === 'noStaff', 'a line with nobody employed is held by that first');
}

/**
 * Rule (the top bar, stage 3f): out of work is a rate, people out of work ÷ people of working age; the average wage is
 * over the people in work.
 *
 * @returns {void}
 */
function checkTopBarFigures() {
  const town = riverside();
  const everyone = C.people(town);
  const without = everyone.filter(person => !person.job).length;
  check(C.peopleOfWorkingAge(town) === everyone.length, 'everyone is of working age until children come');
  check(Math.abs(C.outOfWorkRate(town) - C.outOfWorkCount(town) / C.peopleOfWorkingAge(town)) < 1e-12, 'out of work % = out of work ÷ working-age people');
  check(C.outOfWorkCount(town) === without, `the out-of-work count is the people with no job (${C.outOfWorkCount(town)} against ${without})`);
  let total = 0;
  let working = 0;
  for (const person of everyone) {
    if (person.job) {
      total += town.byId[person.job].wage;
      working++;
    }
  }
  check(Math.abs(C.averageWage(town) - total / working) < 1e-9, 'the average wage is over the people in work');
  const empty = C.createTown(5, 'empty');
  check(C.outOfWorkRate(empty) === 0 && C.averageWage(empty) === null, 'a town with nobody: 0% out of work and no average wage');
}

/**
 * Rule (stage 5): "deliveries held up" fires from loads on the way to a business more than status.heldUpMinutes longer
 * than a clear road takes, and not otherwise, with its numbers in words; "staff late" names how many got to work late today and by how long.
 *
 * @returns {void}
 */
function checkTrafficCauses() {
  const town = riverside();
  C.landWaiting(town);
  const grocery = staffedBusiness(town, 'grocery');
  makeHealthy(town, grocery);
  const line = grocery.lines[0];
  const farm = C.productionLines(town).find(each => C.productOf(each) === 'produce');
  town.street = { minute: town.round * C.SETTINGS.time.checkInMinutes, roundMinute: 0, fraction: 0, liveDay: Math.floor(town.round / C.checkInsPerDay()) };
  C.orderLoads(town, { seller: farm.id, buyer: line.id, from: farm.business.id, to: grocery.id, good: 'produce', quality: farm.quality, units: 30, price: 2 });
  check(!keysOf(town, grocery).includes('heldUp'), 'a load just ordered should not be held up');
  const load = C.loadsFor(town, grocery)[0];
  town.street.minute += C.SETTINGS.status.heldUpMinutes + load.clearMinutes + 10;
  const held = C.causesOf(town, grocery).find(found => found.cause === 'heldUp');
  check(Boolean(held), 'a load on the way past heldUpMinutes should make "deliveries held up"');
  const after = Math.round(C.SETTINGS.status.heldUpMinutes + load.clearMinutes + 10);
  check(held && C.causeText(held).includes(`1 load of produce still on the way after ${after} minutes`),
    `its sentence should give the numbers: ${held && C.causeText(held)}`);
  C.landWaiting(town);
  check(!keysOf(town, grocery).includes('heldUp'), 'once the load lands, it should clear');
  // staff late, from today's arrivals
  const day = town.street.liveDay;
  const hours = line.profile.hours || [8, 18];
  const staff = C.staffOf(town, line);
  for (const person of staff) {
    person.workArrival = { day, minute: day * 1440 + hours[0] * 60 + 45 };
  }
  line.lateShare = 0.2;
  const late = C.causesOf(town, grocery).find(found => found.cause === 'staffLate');
  check(late && late.numbers.late === staff.length && Math.round(late.numbers.averageMinutes) === 45,
    `"staff late" should count today's late arrivals (${late && JSON.stringify(late.numbers)})`);
  check(late && /got to work late today \(45 minutes on average\)/.test(C.causeText(late)), `and say so: ${late && C.causeText(late)}`);
  town.street = undefined;
}

checkTopBarFigures();
checkBusinessCauses();
checkTrafficCauses();
checkPriority();
checkCafeAtNight();
checkHomeCauses();
checkTransformerCauses();
checkSentences();
checkNoSupplyNamesGrid();
checkInputShort();
checkLineLimit();
checkPowerShortClears();

if (failures) {
  console.log(`${failures} status checks failed`);
  process.exit(1);
}
console.log('OK: the top bar\'s out of work is out of work ÷ working-age people, and its wage the average of those in work; each cause fires from its own state and not otherwise, in priority order (water before no staff; selling out last and never the main cause); a café busy by day shows no "few customers" at night; homes, households and transformers have their own causes; every sentence names the town\'s figures, power in kWh and water in litres, and a grid with no supply by its number; a line short of inputs says so; a line is held back by its own cause or its building\'s, else by its sales, staff or cap; power short clears as soon as the grid can serve the building again.');
