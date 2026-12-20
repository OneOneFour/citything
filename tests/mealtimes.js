// Mealtimes and opening hours (stage 3g). Rule tests: a café of 20 a day open 7–15 offers 12 in 06–12 and 8 in 12–18;
// unsold capacity is gone at the next check-in; a place sells min(what it offers, what is asked of it); a place shut
// through a check-in offers nothing then and isn't an option; a lunch window straddling 12:00 is neither doubled nor
// lost; a diner turned away eats at home and the miss is counted; power and water still sell from a day's allowance;
// portions fall at three eating times in equal thirds, and meals out lean away from breakfast by its eatOutFactor;
// coffee falls in the hours after the first coffee bar opens; meals out wanted with nowhere open are noted.
//   node tests/mealtimes.js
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
 * Runs whole check-ins until the one just finished is a given check-in of the day.
 *
 * @param {Town} town - the simulation state
 * @param {number} checkIn - which check-in of the day (0 is 00–06)
 * @returns {void}
 */
function runToEndOf(town, checkIn) {
  do {
    C.runRound(town);
  } while (C.checkInOfDay(town.round) !== checkIn);
}

/**
 * The production line of a kind of business making a good.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - e.g. 'cafe'
 * @param {string} good - e.g. 'meals'
 * @returns {ProductionLine} the line
 */
function lineOf(town, type, good) {
  return C.productionLines(town).find(line => line.business.type === type && C.productOf(line) === good && line.open);
}

/**
 * Rule: a service's capacity in a check-in is its day's × its open hours in it ÷ its open hours a day, by a
 * cumulative floor: a café of 20 a day open 7–15 offers 12 in 06–12 and 8 in 12–18 (and none at night); the review
 * sets each check-in's capacity that way.
 *
 * @returns {void}
 */
function checkCapacityByHours() {
  const windows = [{ from: 7, to: 15, weight: 1 }];
  const byCheckIn = [0, 1, 2, 3].map(checkIn => C.wholeUnitsInCheckIn(20, checkIn, windows));
  check(byCheckIn.join(',') === '0,12,8,0', `a café of 20 open 7–15 offers 0, 12, 8, 0 by check-in, not ${byCheckIn.join(', ')}`);
  const odd = [0, 1, 2, 3].map(checkIn => C.wholeUnitsInCheckIn(13.7, checkIn, [{ from: 11, to: 22, weight: 1 }]));
  check(odd.reduce((a, b) => a + b, 0) === 13, `a day's units add up exactly to its whole units (13 of 13.7), not ${odd.join('+')}`);

  const town = C.createTown(5, 'millbrook');
  const kitchen = lineOf(town, 'cafe', 'meals');
  runToEndOf(town, 1);
  const expected = C.wholeUnitsInCheckIn(kitchen.capDay, 1, C.openHoursWindows(kitchen));
  check(kitchen.capT === expected, `at 06–12 the café's kitchen can make ${expected} (5/8 of its ${kitchen.capDay.toFixed(1)} a day), not ${kitchen.capT}`);
  runToEndOf(town, 3);
  check(kitchen.capT === 0 && (kitchen.onSaleStart || 0) === 0, `at 18–24 the café (open 7–15) offers nothing, not ${kitchen.capT}`);
  check(!C.servesThisCheckIn(town, kitchen), 'and it doesn\'t serve then');
}

/**
 * Rule: what a meal line offered and didn't sell is lost at the end of its check-in: the next review counts it unsold
 * and offers only the new check-in's capacity.
 *
 * @returns {void}
 */
function checkUnsoldLost() {
  const town = C.createTown(5, 'millbrook');
  const kitchen = lineOf(town, 'cafe', 'meals');
  runToEndOf(town, 1);
  // nobody buys the last of it: 5 left on sale at the end of 06–12
  kitchen.onSale = 5;
  runToEndOf(town, 2);
  check(kitchen.unsoldT === 5, `the 5 unsold at 06–12 are lost (counted unsold), not ${kitchen.unsoldT}`);
  const fresh = C.wholeUnitsInCheckIn(kitchen.capDay, 2, C.openHoursWindows(kitchen));
  check(kitchen.onSaleStart <= fresh, `at 12–18 it offers only that check-in's ${fresh}, not ${kitchen.onSaleStart}`);
}

/**
 * Rule: in a check-in a place sells the smaller of what it offers and what is asked of it: asked for less, it sells
 * what's asked; asked for more, it sells what it offers and counts the rest as turned away.
 *
 * @returns {void}
 */
function checkSellsMinOfBoth() {
  const town = C.createTown(5, 'millbrook');
  runToEndOf(town, 2);
  const diner = lineOf(town, 'diner', 'meals');
  const household = C.households(town)[0];
  household.cash = 1000;
  const option = { good: 'meals', quality: diner.quality, addsKey: diner.addsKey || '', firm: diner, q: 1 };
  diner.onSale = 3;
  diner.unmetT = 0;
  const few = C.buyFromPlaces(town, household, option, 2, 1000);
  check(few.bought === 2 && diner.onSale === 1, `asked for 2 of 3, it sells 2 (sold ${few.bought}, ${diner.onSale} left)`);
  const many = C.buyFromPlaces(town, household, option, 5, 1000);
  const fromDiner = many.from.filter(part => part.id === diner.id).reduce((total, part) => total + part.units, 0);
  check(fromDiner === 1 && diner.onSale === 0 && diner.unmetT === 4,
    `asked for 5 of the 1 left, it sells 1 and turns 4 away (sold ${fromDiner}, turned away ${diner.unmetT})`);
}

/**
 * Rule: a place shut through a check-in sells nothing then and isn't an option; a diner turned away (nowhere open for
 * a meal out) eats from groceries, so its hunger is still met, and the meal out it missed is counted.
 *
 * @returns {void}
 */
function checkShutAndTurnedAway() {
  const town = C.createTown(5, 'millbrook');
  runToEndOf(town, 3);
  C.startRound(town);
  // 00–06: no kitchen is open
  for (const line of C.productionLines(town)) {
    if (C.productOf(line) === 'meals') {
      check(!C.servesThisCheckIn(town, line), `${line.name} doesn't serve at 00–06`);
    }
  }
  const household = C.households(town)[0];
  const options = C.shopOptions(town, household, true);
  check(!options.some(option => option.good === 'meals'), 'at 00–06 no meal is an option');

  // at 12–18, a person who wants a meal out with nowhere selling one eats at home: hunger met from groceries, the meal
  // out missed
  C.runRound(town);
  C.runRound(town);
  C.startRound(town);
  const person = C.membersOf(town, household)[0];
  person.traits.mealsOut = 0;
  const windows = C.wantWindows(town, C.NEED_BY_KEY.eatingOut);
  // close every kitchen for the test (they have nothing on sale) and want one meal out now
  for (const line of C.productionLines(town)) {
    if (C.productOf(line) === 'meals') line.onSale = 0;
  }
  const share = C.dueShareByEndOf(C.checkInOfDay(town.round), windows) - C.dueShareByEndOf(C.checkInOfDay(town.round) - 1, windows);
  if (share > 0) {
    person.traits.mealsOut = 1 / share;
    person.traits.portions = Math.max(person.traits.portions, 1 / share);
    person.wantsRound = -1;
    household.cash = 1000;
    const shopping = C.shopForRound(town, household, town.byId[household.home], []);
    const hungerRow = C.wantRowKey(person.id, 'hunger');
    const hungerWanted = shopping.wants.find(want => want.rowKey === hungerRow);
    check(Math.abs((shopping.mustMeetGot[hungerRow] || 0) - (hungerWanted ? hungerWanted.amount : 0)) < 1e-6,
      `turned away from every kitchen, ${person.name} still eats (hunger met from groceries)`);
    const eatingOut = shopping.wants.find(want => want.rowKey === C.wantRowKey(person.id, 'eatingOut'));
    check(eatingOut && eatingOut.amount >= 1 && (eatingOut.got || 0) < eatingOut.amount,
      `and the meal out missed is counted (wanted ${eatingOut && eatingOut.amount}, got ${eatingOut && eatingOut.got})`);
    const away = C.productionLines(town).filter(line => C.productOf(line) === 'meals')
      .reduce((total, line) => total + (line.unmetT || 0), 0);
    check(away >= 1, `the kitchen it tried counts it as turned away (${away})`);
  }
}

/**
 * Rule (stage 3i): power and water offer round the clock: a water works' capacity at a check-in is the check-in's share
 * of its day's capacity, whatever it sold earlier in the day (the grid takes a 24th of its day every hour).
 *
 * @returns {void}
 */
function checkUtilitiesKeepAllowance() {
  const town = C.createTown(5, 'millbrook');
  runToEndOf(town, 1);
  const works = lineOf(town, 'water', 'water');
  C.startRound(town);
  C.planCapacity(town, works);
  check(Math.abs(works.capWork - works.capDay * C.dayShare()) < 1e-9,
    `a water works offers a check-in's share of its day's ${works.capDay.toFixed(0)}, not ${works.capWork.toFixed(1)}`);
}

/**
 * Rule: a lunch window straddling 12:00 is neither doubled nor lost: units due for it add up to the rate over the days
 * (to within one), with a fifth of it in 06–12 and the rest in 12–18.
 *
 * @returns {void}
 */
function checkStraddlingWindow() {
  const lunch = [{ from: 11.5, to: 14, weight: 1 }];
  check(Math.abs(C.dueShareByEndOf(1, lunch) - 0.2) < 1e-9 && C.dueShareByEndOf(2, lunch) === 1,
    'a lunch window of 11:30–14:00 falls a fifth in 06–12 and the rest in 12–18');
  let total = 0;
  const days = 30;
  const firstRound = 4;
  for (let round = firstRound; round < firstRound + days * C.checkInsPerDay(); round++) {
    total += C.unitsDue(3, round, 'someone|lunch', lunch);
  }
  check(Math.abs(total - 3 * days) <= 1, `3 lunches a day for ${days} days come to ${total}, not ${3 * days}`);
}

/**
 * Rule: a day's portions fall at the three eating times in equal thirds (none 00–06, breakfast and a fifth of lunch
 * 06–12, the rest of lunch 12–18, dinner 18–24); meals out fall by share × eatOutFactor, so with breakfast's factor
 * under 1 they lean to lunch and dinner, and a day's amounts don't change. The eatOutFactor is a lever: at 1 meals out
 * fall like portions.
 *
 * @returns {void}
 */
function checkEatingTimes() {
  const portions = C.eatingTimeWindows(false);
  const shares = [0, 1, 2, 3].map(checkIn => C.dueShareByEndOf(checkIn, portions) - C.dueShareByEndOf(checkIn - 1, portions));
  const third = 1 / 3;
  const wanted = [0, third + third * 0.2, third * 0.8, third];
  check(shares.every((share, i) => Math.abs(share - wanted[i]) < 1e-9),
    `portions fall ${shares.map(share => share.toFixed(2)).join(', ')} by check-in, not ${wanted.map(share => share.toFixed(2)).join(', ')}`);
  const out = C.eatingTimeWindows(true);
  const breakfast = out.find(window => window.key === 'breakfast').weight;
  const factor = C.NEEDS_CONFIG.eatingTimes.breakfast.eatOutFactor;
  check(factor < 1 && Math.abs(breakfast - factor / (factor + 2)) < 1e-9,
    `breakfast is ${(breakfast * 100).toFixed(0)}% of meals out (its eatOutFactor ${factor} against lunch's and dinner's 1)`);
  const total = out.reduce((sum, window) => sum + window.weight, 0);
  check(Math.abs(total - 1) < 1e-9, 'a day\'s meals out are all due over the day');
  // the lever: at 1, meals out fall like portions
  const saved = C.NEEDS_CONFIG.eatingTimes.breakfast.eatOutFactor;
  for (const time of C.EATING_TIMES) {
    if (time.key === 'breakfast') time.eatOutFactor = 1;
  }
  const even = C.eatingTimeWindows(true);
  check(even.every(window => Math.abs(window.weight - third) < 1e-9), 'with breakfast\'s eatOutFactor at 1, meals out fall in equal thirds');
  for (const time of C.EATING_TIMES) {
    if (time.key === 'breakfast') time.eatOutFactor = saved;
  }
  // over a day, a person's meals out come to their rate whatever the timing
  let meals = 0;
  for (let round = 4; round < 4 + 10 * C.checkInsPerDay(); round++) {
    meals += C.unitsDue(2, round, 'n1|eatingOut', out);
  }
  check(meals === 20, `2 meals out a day for 10 days come to ${meals}`);
}

/**
 * Rule: coffee falls due in the check-in holding the two hours after the earliest coffee bar opens (7:00: 06–12); with
 * one opening at 13:00 instead, at 12–18.
 *
 * @returns {void}
 */
function checkCoffee() {
  const town = C.createTown(5, 'millbrook');
  C.runRound(town);
  const coffee = C.NEED_BY_KEY.coffee;
  const windows = C.wantWindows(town, coffee);
  check(windows.length === 1 && windows[0].from === 7 && windows[0].to === 9, `coffee falls 7:00–9:00, not ${JSON.stringify(windows)}`);
  check(C.dueShareByEndOf(1, windows) === 1 && C.dueShareByEndOf(0, windows) === 0, 'all of it at 06–12');
  const bar = lineOf(town, 'cafe', 'coffee');
  const hours = bar.profile.hours;
  bar.profile.hours = [13, 17];
  C.runRound(town);
  const later = C.wantWindows(town, coffee);
  check(later[0].from === 13 && C.dueShareByEndOf(1, later) === 0 && C.dueShareByEndOf(2, later) === 1,
    `with the coffee bar opening at 13:00, coffee falls at 12–18 (${JSON.stringify(later)})`);
  bar.profile.hours = hours;
}

/**
 * Rule: meals out wanted at an eating time when no place selling meals is open are noted, for "breakfast out: nowhere
 * open" on the wants panel; once a place is open for it, the note goes at that eating time.
 *
 * @returns {void}
 */
function checkNowhereOpen() {
  const town = C.createTown(5, 'riverside');
  // Riverside's only meal place is the diner (11–22): at 06–12 it serves (from 11), so shut it for breakfast here
  const diner = lineOf(town, 'diner', 'meals');
  const hours = diner.profile.hours;
  diner.profile.hours = [12, 22];
  runToEndOf(town, 1);
  const noted = C.mealsNowhereOpen(town);
  check(noted.some(entry => entry.key === 'breakfast' && entry.meals > 0),
    `with nowhere open at breakfast, the meals out wanted are noted (${JSON.stringify(noted)})`);
  diner.profile.hours = [7, 22];
  runToEndOf(town, 1);
  check(!C.mealsNowhereOpen(town).some(entry => entry.key === 'breakfast'), 'once the diner opens at 7:00, the note goes');
  diner.profile.hours = hours;
}

checkCapacityByHours();
checkUnsoldLost();
checkSellsMinOfBoth();
checkShutAndTurnedAway();
checkUtilitiesKeepAllowance();
checkStraddlingWindow();
checkEatingTimes();
checkCoffee();
checkNowhereOpen();

if (failures) {
  console.log(`${failures} of ${checks} mealtime checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} mealtime checks: a café of 20 open 7–15 offers 12 in 06–12 and 8 in 12–18; unsold capacity is lost at the next check-in; a place sells the smaller of its offer and what's asked; a place shut through a check-in offers nothing and isn't an option; a diner turned away eats at home and the miss is counted; power and water keep a day's allowance; a lunch straddling 12:00 is neither doubled nor lost; portions fall in equal thirds and meals out lean away from breakfast by its eatOutFactor; coffee follows the first coffee bar's opening; meals out with nowhere open are noted.`);
