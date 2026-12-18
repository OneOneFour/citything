// The clock's economy: production worked out lazily gives exactly what settling every minute gives, also when vans
// bring inputs mid-day and lines stall waiting for them; a shop that runs out late in the day turns later customers
// away; and each agent's slow minute is fixed for its id and spread over the day. (Buying when people decide, and
// their trips, are checked in tests/people.js; deliveries in tests/vans.js.)
//   node tests/clock.js [days=40]
import * as C from '../src/engine-node.js';

const DAYS = Number(process.argv[2]) || 40;

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints the first few) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (condition) {
    return;
  }
  failures++;
  if (failures <= 20) {
    console.log('FAIL: ' + message);
  }
}

/**
 * Runs a town for some days and, on each day, for every line that makes for stock or for others (not a kitchen or
 * coffee bar, which cook to order), ticks its work minute by minute from its opening, adding its rate each minute it
 * is open, and checks that the whole units in that agree, minute after minute, with what the lazy formula says it
 * has made by then (unitsMadeBy). Then checks that the grocery's stock, settled only at the fast steps and visits,
 * ends each day where the minute-by-minute count says: what it held in the morning plus what it made less what it
 * sold.
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @returns {void}
 */
function checkLazyEqualsEveryMinute(townKey, seed) {
  const town = C.createTown(seed, townKey);
  let compared = 0;
  for (let day = 1; day <= DAYS; day++) {
    C.step(town);
    const today = town.today;
    const stockThisMorning = new Map();
    for (const line of today.lines) {
      stockThisMorning.set(line.id, C.currentStock(line));
      if (C.cooksToOrder(line)) continue;
      // a line short of inputs today (a new business waiting for its first vans) stalls, which ticking doesn't model:
      // the stall test below covers it
      const tickedAtClose = Math.min(line.makeTarget, C.wholeUnitsIn(line.workStart + line.workRate * Math.max(0, line.closeAt - line.openAt)));
      if (C.unitsMadeBy(line, line.closeAt) < tickedAtClose) continue;
      let work = line.workStart;
      for (let clock = today.midnight + C.rolloverMinute(); clock < today.midnight + C.rolloverMinute() + 1440; clock++) {
        if (clock > line.openAt && clock <= line.closeAt) {
          work += line.workRate;
        }
        const tickedUnits = Math.min(line.makeTarget, C.wholeUnitsIn(work));
        if (tickedUnits !== C.unitsMadeBy(line, clock)) {
          check(false, `${townKey} s${seed} day ${town.day} ${line.id}: ticked ${tickedUnits} by ${C.timeOfDayText(clock)}, lazily ${C.unitsMadeBy(line, clock)}`);
        }
        compared++;
      }
    }
    // run the rest of the day; the grocery's stock comes out as the minute-by-minute count says
    const groceries = today.lines.filter(line => C.sellsFromStock(line));
    C.advanceMinutes(town, today.midnight + C.rolloverMinute() + 1440 - 1 - town.clock);
    for (const line of groceries) {
      if (!C.isOpen(line)) continue;
      const expected = stockThisMorning.get(line.id) + C.unitsMadeBy(line, line.closeAt) - line.servedT;
      check(C.currentStock(line) === expected, `${townKey} s${seed} day ${town.day} ${line.id}: holds ${C.currentStock(line)} at night, but made and sold come to ${expected}`);
    }
  }
  console.log(`${townKey} s${seed}: lazy making agrees with ticking every line minute by minute (${compared} line-minutes over ${DAYS} days), and groceries' stock adds up`);
}

/**
 * Leaves every line that makes from a material (the grocery, the workshop) with almost none of it, so it runs out
 * early in its day and waits for its vans.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function starveMakers(town) {
  for (const line of C.productionLines(town)) {
    if (!C.isOpen(line) || C.cooksToOrder(line) || !C.materialOf(C.recipeOf(line))) {
      continue;
    }
    for (const key of Object.keys(line.inputStock)) {
      line.inputStock[key] = Math.min(line.inputStock[key], 2);
    }
  }
}

/**
 * What a line's making came to, for comparing two runs: its work, units made, input stock and stalls. Numbers are
 * rounded to 6 places: settling every minute adds the work up in more steps, which can differ in the last bits
 * (~1e-12) from adding it in one; what matters is that whole units, stalls and stock agree.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the summary
 */
function makingSummary(line) {
  const stock = Object.keys(line.inputStock).sort().map(key => `${key}=${roundTo6(line.inputStock[key] || 0)}`).join(',');
  const stalls = (line.stallsT || []).map(stall => `${roundTo6(stall.from)}-${stall.to}-${stall.delivery}`).join(',');
  let stalledSince = 'no';
  if (line.stalledSince !== null && line.stalledSince !== undefined) {
    stalledSince = roundTo6(line.stalledSince);
  }
  return `${roundTo6(line.workAt || 0)}|${line.madeSoFar}|${stock}|${stalls}|${stalledSince}`;
}

/**
 * A number rounded to 6 decimal places, as text (−0 written as 0).
 *
 * @param {number} value - the number
 * @returns {string} the text
 */
function roundTo6(value) {
  const rounded = Math.round(value * 1e6) / 1e6;
  if (rounded === 0) {
    return '0';
  }
  return String(rounded);
}

/**
 * Lazy making stays exact with deliveries: two towns from the same seed, one settled only when something needs it
 * (fast steps, purchases, vans arriving), the other with every line also settled at every minute. Each night just
 * before the rollover both have their material makers starved (starveMakers), so they order more, run out early in
 * the day and stall until their vans come, part-way through their hours. At each day's end every line's work, units
 * made, input stock and stalls, and every node's cash, must agree.
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @returns {void}
 */
function checkLazyWithDeliveries(townKey, seed) {
  const lazy = C.createTown(seed, townKey);
  const ticked = C.createTown(seed, townKey);
  const days = 15;
  let stalls = 0;
  let endedByVans = 0;
  C.advanceMinutes(lazy, C.rolloverMinute() - 1);
  C.advanceMinutes(ticked, C.rolloverMinute() - 1);
  for (let day = 0; day < days; day++) {
    starveMakers(lazy);
    starveMakers(ticked);
    C.advanceMinutes(lazy, 1440 - 1);
    for (let minute = 0; minute < 1440 - 1; minute++) {
      C.advanceMinutes(ticked, 1);
      if (ticked.today) {
        for (const line of ticked.today.lines) {
          C.settleMaking(ticked, line, ticked.clock);
        }
      }
    }
    for (const line of lazy.today.lines) {
      const other = ticked.byId[line.id];
      check(makingSummary(line) === makingSummary(other), `${townKey} s${seed} day ${lazy.day} ${line.id}: lazily ${makingSummary(line)}, settled every minute ${makingSummary(other)}`);
      stalls += (line.stallsT || []).length;
      endedByVans += (line.stallsT || []).filter(stall => stall.delivery && stall.to < line.closeAt).length;
    }
    for (const node of lazy.nodes) {
      const otherCash = ticked.byId[node.id].cash;
      check(node.cash === otherCash || Math.abs(node.cash - otherCash) < 1e-6, `${townKey} s${seed} day ${lazy.day}: ${node.id} has ${node.cash} lazily, ${otherCash} settled every minute`);
    }
    C.advanceMinutes(lazy, 1);
    C.advanceMinutes(ticked, 1);
  }
  check(stalls > 0 && endedByVans > 0, `${townKey} s${seed}: the starved makers never stalled and restarted with a van (${stalls} stalls, ${endedByVans} ended by vans)`);
  console.log(`${townKey} s${seed}: lazy making equals settling every minute with vans arriving mid-day (${stalls} stalls over ${days} days, ${endedByVans} ended by a van while open)`);
}

/**
 * Checks, for every line of a town on one day, that what it has made by each minute never goes down, never passes
 * what it means to make, and comes to all of it by closing, at a steady rate through its hours.
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @returns {void}
 */
function checkMakingThroughTheDay(townKey, seed) {
  const town = C.createTown(seed, townKey);
  for (let day = 0; day < 20; day++) {
    C.step(town);
  }
  for (const line of town.today.lines) {
    if (C.cooksToOrder(line)) continue;
    let before = 0;
    for (let clock = line.openAt - 60; clock <= line.closeAt + 60; clock += 7) {
      const made = C.unitsMadeBy(line, clock);
      check(made >= before, `${line.id}: made ${made} at ${C.timeOfDayText(clock)}, fewer than ${before} earlier`);
      check(made <= line.makeTarget, `${line.id}: made ${made}, more than the ${line.makeTarget} it means to`);
      before = made;
    }
    check(C.unitsMadeBy(line, line.closeAt) === line.makeTarget,
      `${line.id}: made ${C.unitsMadeBy(line, line.closeAt)} by closing, not the ${line.makeTarget} it meant to`);
    check(C.unitsMadeBy(line, line.openAt) <= Math.floor(line.workStart + 1e-9), `${line.id}: made something before it opened`);
    const middle = (line.openAt + line.closeAt) / 2;
    // steady: its rate × the hours open, until it has done all it means to today (a shop stops at its target)
    const halfWork = Math.min(line.workCap, line.workStart + line.workRate * (middle - line.openAt));
    check(Math.abs(C.workDoneBy(line, middle) - halfWork) < 1e-9, `${line.id}: its work isn't steady through its hours`);
  }
  console.log(`${townKey} s${seed}: every line's making rises steadily through its hours to its day's target`);
}

// ----- 2. a shop running out late in the day turns later customers away --------------------------------------------

/**
 * An option to buy from one line (as shopOptions() makes them), for buying directly.
 *
 * @param {ProductionLine} line - the line
 * @returns {object} the option
 */
function optionAt(line) {
  return {
    key: 'test:' + line.id, good: C.productOf(line), quality: line.quality, adds: line.adds, addsKey: line.addsKey,
    firm: line, price: line.price, q: C.satisfaction(line.quality),
  };
}

/**
 * Sets up a grocery with a little stock and nothing more to make today, then sends one household early in the day
 * and another in the evening: the first is served, the second turned away (counted as unmet), and nobody is served
 * after closing. Then a kitchen with a plan of two more meals serves its next customer both and turns the one after
 * away.
 *
 * @returns {void}
 */
function checkRunningOut() {
  const town = C.createTown(5, 'riverside');
  for (let day = 0; day < 10; day++) {
    C.step(town);
  }
  const midnight = town.today.midnight;
  const buyers = C.households(town).filter(household => household.cash > 100).slice(0, 2);
  check(buyers.length === 2, 'riverside has too few households with cash to test');
  const grocery = town.today.lines.find(line => C.sellsFromStock(line));
  check(Boolean(grocery), 'riverside has no grocery to test');
  if (!grocery || buyers.length < 2) {
    return;
  }
  // nothing more to make today: what it holds is all it has
  C.settleMaking(town, grocery, midnight + 9 * 60);
  grocery.makeTarget = grocery.madeSoFar;
  C.setUnits(grocery.outputStock, 'groceries', grocery.quality, 3);
  const unmetBefore = grocery.unmetT;
  const option = optionAt(grocery);

  const morning = C.buyFromPlaces(town, buyers[0], option, 3, buyers[0].cash, midnight + 10 * 60);
  check(morning.bought === 3 && !morning.turned, `the morning shopper got ${morning.bought} of 3 bags`);
  check(C.stockAt(town, grocery, midnight + 12 * 60) === 0, 'the grocery still holds bags after selling out');
  const evening = C.buyFromPlaces(town, buyers[1], option, 2, buyers[1].cash, midnight + 18 * 60);
  check(evening.from.every(purchase => purchase.id !== grocery.id), 'the evening shopper bought from a grocery that had sold out');
  check(evening.turned, 'the evening shopper was not turned away by the grocery that sold out');
  check(grocery.unmetT >= unmetBefore + 2 - 1e-9, `turned-away bags weren't counted as unmet (${unmetBefore} → ${grocery.unmetT})`);
  C.setUnits(grocery.outputStock, 'groceries', grocery.quality, 5);
  const afterClosing = C.buyFromPlaces(town, buyers[1], option, 1, buyers[1].cash, grocery.closeAt + 30);
  check(afterClosing.from.every(purchase => purchase.id !== grocery.id), 'someone bought from the grocery after it shut');

  // a kitchen cooks to order up to its plan, then turns people away (it has the inputs: this morning's vans aren't in
  // yet, so it's given them here)
  const kitchen = town.today.lines.find(line => C.cooksToOrder(line) && C.productOf(line) === 'meals');
  if (kitchen) {
    kitchen.plan = kitchen.servedT + 2;
    for (const key in kitchen.inputUse) {
      const parts = C.stockKeyParts(key);
      C.addUnits(kitchen.inputStock, parts.good, parts.quality, kitchen.inputUse[key] * 3);
    }
    const lunch = Math.max(kitchen.openAt, midnight + 12.5 * 60);
    const mealOption = optionAt(kitchen);
    const first = C.buyFromPlaces(town, buyers[0], mealOption, 2, buyers[0].cash, lunch);
    check(first.from.some(purchase => purchase.id === kitchen.id && purchase.units === 2), 'the first diner wasn\'t served both meals');
    const second = C.buyFromPlaces(town, buyers[1], mealOption, 1, buyers[1].cash, lunch + 30);
    check(second.turned && second.from.every(purchase => purchase.id !== kitchen.id), 'a kitchen past its plan still served someone');
  }
  console.log('riverside s5: a grocery that sells out by noon turns the evening shopper away (and after closing, everyone); a kitchen past its plan turns diners away');
}

// ----- 3. staggered slow minutes are spread and stable per id ------------------------------------------------------

/**
 * Checks that an agent's slow minute is the same every time it's asked and every day, that minutes are spread over
 * the whole day (every hour gets a fair share of many ids, and neighbouring ids land apart), and that a town's day of
 * reviews is in order of time and inside the day.
 *
 * @returns {void}
 */
function checkSlowMinutes() {
  const perHour = new Array(24).fill(0);
  const ids = [];
  for (let n = 1; n <= 2400; n++) {
    ids.push('n' + n);
  }
  for (const id of ids) {
    const minute = C.slowMinuteOf(id);
    check(minute === C.slowMinuteOf(id), `${id}'s slow minute changes when asked again`);
    check(Number.isInteger(minute) && minute >= 0 && minute < 1440, `${id}'s slow minute ${minute} isn't a minute of the day`);
    perHour[Math.floor(minute / 60)]++;
  }
  const fairShare = ids.length / 24;
  for (let hour = 0; hour < 24; hour++) {
    check(perHour[hour] > 0.6 * fairShare && perHour[hour] < 1.4 * fairShare,
      `hour ${hour} has ${perHour[hour]} of ${ids.length} slow minutes (a fair share is ${fairShare})`);
  }
  let close = 0;
  for (let n = 1; n < 500; n++) {
    if (Math.abs(C.slowMinuteOf('n' + n) - C.slowMinuteOf('n' + (n + 1))) < 10) close++;
  }
  check(close < 20, `${close} of 500 neighbouring ids have slow minutes within 10 minutes of each other`);

  const town = C.createTown(5, 'riverside');
  const minuteSeen = new Map();
  for (let day = 0; day < 6; day++) {
    C.step(town);
    let before = -Infinity;
    const dayStart = town.today.midnight + C.rolloverMinute();
    for (const review of town.today.reviews) {
      check(review.at >= before, `day ${town.day}: the reviews aren't in order of time`);
      before = review.at;
      const minute = C.minuteOfDay(review.at);
      if (minuteSeen.has(review.id)) {
        check(minuteSeen.get(review.id) === minute, `${review.id} reviews at minute ${minute} today but ${minuteSeen.get(review.id)} before`);
      }
      minuteSeen.set(review.id, minute);
      check(review.at >= dayStart && review.at < dayStart + 1440, `${review.id}'s review falls outside the day`);
    }
  }
  const distinct = new Set(minuteSeen.values()).size;
  check(distinct > 0.8 * minuteSeen.size, `only ${distinct} distinct minutes for ${minuteSeen.size} agents`);
  console.log(`slow minutes: fixed per id and spread over the day (${ids.length} ids, every hour within 40% of its share; riverside's ${minuteSeen.size} agents at ${distinct} different minutes)`);
}

checkLazyEqualsEveryMinute('riverside', 5);
checkLazyEqualsEveryMinute('tiny', 9);
checkLazyWithDeliveries('riverside', 5);
checkLazyWithDeliveries('riverside', 13);
checkMakingThroughTheDay('riverside', 5);
checkMakingThroughTheDay('tiny', 9);
checkRunningOut();
checkSlowMinutes();

if (failures) {
  console.log(`${failures} of ${checks} clock checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} clock checks: lazy making equals minute-by-minute making (with vans arriving and stalls too), a shop that runs out turns later customers away, and slow minutes are fixed per id and spread over the day.`);
