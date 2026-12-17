// Needs belong to people: checks the per-person planner with hand-made households. A single is planned exactly as the
// merged planner of before (tests/reference/merged-planner.js) planned the same person (or, when money runs short, in
// whole portions only); a couple short of money ends
// with each person at most one portion apart (round-robin); a unit bought for one person counts only for them; the
// household's record names the person who went without; and each person draws their own attitudes.
//   node tests/needs.js
import * as C from '../src/engine-node.js';
import { mergedPlanShopping } from './reference/merged-planner.js';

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
 * Whether two numbers are the same, to within rounding.
 *
 * @param {number} first - one number
 * @param {number} second - the other
 * @returns {boolean} true if they differ by less than a billionth
 */
function same(first, second) {
  return Math.abs(first - second) < 1e-9;
}

/**
 * A hand-made option to buy (as shopOptions() makes them): a good at a quality, with what its maker added, at a price.
 *
 * @param {string} key - its key (its usual place's key)
 * @param {string} good - e.g. 'groceries'
 * @param {string} quality - e.g. 'standard'
 * @param {number} price - its price per unit, in $
 * @param {Object<string, string>} [adds] - the properties its maker added, e.g. {cuisine: 'asian'}
 * @returns {object} the option
 */
function option(key, good, quality, price, adds) {
  const added = adds || {};
  return {
    key, good, quality, adds: added, addsKey: C.propertiesKey(added), firm: null, price, q: C.satisfaction(quality),
  };
}

// a small market: two qualities of groceries, plain and Asian meals, and coffee
const OPTIONS = [
  option('groceries poor', 'groceries', 'poor', 5.5),
  option('groceries standard', 'groceries', 'standard', 8),
  option('meals standard', 'meals', 'standard', 16),
  option('meals asian', 'meals', 'good', 21, { cuisine: 'asian' }),
  option('coffee', 'coffee', 'standard', 3.2),
];

/**
 * One person's rows of wants (as todaysWants() makes them), every need bought in the planner on and at full
 * strength, with the amounts given (0 for the rest).
 *
 * @param {string} person - the person's id
 * @param {Object<string, number>} amounts - today's amount of each need, by need key
 * @returns {Array<object>} the rows, in need order
 */
function rowsFor(person, amounts) {
  return C.SHOP_NEEDS.map(function (need) {
    return {
      key: need.key, need, person, rowKey: C.wantRowKey(person, need.key), on: true, strength: 1,
      amount: amounts[need.key] || 0,
    };
  });
}

/**
 * The units a plan gives one person towards one need's slots (the options that fill it), from the plan's byPerson.
 *
 * @param {object} plan - a plan from planShopping()
 * @param {Array<object>} rows - the rows it was made for
 * @param {string} person - the person's id
 * @param {string} needKey - a must-meet need, e.g. 'hunger'
 * @returns {number} the units
 */
function slotUnits(plan, rows, person, needKey) {
  let units = 0;
  for (const choice of OPTIONS) {
    if (C.slotNeedOf(choice, rows) === needKey) {
      units += plan.byPerson[person][choice.key] || 0;
    }
  }
  return units;
}

// ----- 1. a single is planned exactly as the merged planner planned them ------------------------------------------

const SINGLE_CASES = [
  { name: 'well off', budget: 120, moneyValue: 0.01,
    amounts: { hunger: 3, homeCooking: 2, eatingOut: 1, coffee: 1.4, goodFood: 3, asian: 2 }, hadAsian: 0 },
  { name: 'tight', budget: 30, moneyValue: 0.03,
    amounts: { hunger: 4, homeCooking: 3, eatingOut: 1, coffee: 0.8, goodFood: 2, asian: 1.5 }, hadAsian: 1 },
  // the merged planner bought part of a portion here; whole units can't, so this one is checked on its own below
  { name: 'short of money', budget: 14, moneyValue: 0.05,
    amounts: { hunger: 3, homeCooking: 3, eatingOut: 0, coffee: 1 }, hadAsian: 0, wholeUnitsOnly: true },
  { name: 'fussy and rich', budget: 200, moneyValue: 0.002,
    amounts: { hunger: 2, homeCooking: 0, eatingOut: 2, coffee: 2, goodFood: 6, asian: 4 }, hadAsian: 2 },
];

for (const testCase of SINGLE_CASES) {
  const rows = rowsFor('ada', testCase.amounts);
  const had = { [C.wantRowKey('ada', 'asian')]: testCase.hadAsian };
  const mustMeet = C.mustMeetAmounts(rows);
  const plan = C.planShopping(rows, had, OPTIONS, mustMeet, testCase.budget, testCase.moneyValue);
  if (testCase.wholeUnitsOnly) {
    // short of money: as many whole portions as the budget buys, never part of one
    for (const key in plan.units) {
      check(same(plan.units[key], Math.round(plan.units[key])), `single "${testCase.name}": ${plan.units[key]} of ${key}, not a whole number`);
    }
    check(plan.cost <= testCase.budget + 1e-9, `single "${testCase.name}": the plan costs ${plan.cost}, over the budget`);
    check(same(slotUnits(plan, rows, 'ada', 'hunger'), 2), `single "${testCase.name}": ${slotUnits(plan, rows, 'ada', 'hunger')} portions, not the 2 whole ones $14 buys`);
    continue;
  }

  // the merged planner keys everything by need
  const mergedHad = { asian: testCase.hadAsian };
  const mergedMustMeet = {};
  for (const row of rows) {
    if (row.need.mustMeet) {
      mergedMustMeet[row.key] = row.amount;
    }
  }
  const merged = mergedPlanShopping(rows, mergedHad, OPTIONS, mergedMustMeet, testCase.budget, testCase.moneyValue);

  const keys = new Set([...Object.keys(plan.units), ...Object.keys(merged.units)]);
  for (const key of keys) {
    check(same(plan.units[key] || 0, merged.units[key] || 0),
      `single "${testCase.name}": ${key} ${plan.units[key] || 0} units, the merged planner ${merged.units[key] || 0}`);
  }
  check(same(plan.cost, merged.cost), `single "${testCase.name}": costs ${plan.cost}, the merged planner ${merged.cost}`);
  check(same(plan.value, merged.value), `single "${testCase.name}": value ${plan.value}, the merged planner ${merged.value}`);
  for (const key of keys) {
    check(same(plan.byPerson.ada[key] || 0, plan.units[key] || 0), `single "${testCase.name}": all of ${key} is Ada's`);
  }
}

// ----- 1b. every portion the money can buy is bought before anything is upgraded --------------------------------
// Three Poor bags cost $16.50. With any budget from there up, all 3 portions must be bought: nobody splurges on a meal
// out (or a Standard bag) and then can't afford a portion.

for (const budget of [16.5, 18, 20, 25, 30, 40]) {
  const rows = rowsFor('ada', { hunger: 3, homeCooking: 2, eatingOut: 1, coffee: 1 });
  const plan = C.planShopping(rows, {}, OPTIONS, C.mustMeetAmounts(rows), budget, 0.01);
  const portions = slotUnits(plan, rows, 'ada', 'hunger');
  check(same(portions, 3), `cheapest first: with $${budget}, ${portions} portions, not all 3`);
  check(plan.cost <= budget + 1e-9, `cheapest first: with $${budget}, the plan costs ${plan.cost}, over the budget`);
}
// the case the old planner got wrong: a fan of good Asian meals with $24.50 bought the $21 Asian meal first and then
// couldn't afford a 2nd portion; now both portions come first
{
  const rows = rowsFor('ada', { hunger: 2, homeCooking: 0, eatingOut: 2, goodFood: 1, asian: 1 });
  const plan = C.planShopping(rows, {}, OPTIONS, C.mustMeetAmounts(rows), 24.5, 0.001);
  const portions = slotUnits(plan, rows, 'ada', 'hunger');
  check(same(portions, 2), `cheapest first: the Asian-meal fan with $24.50 gets ${portions} portions, not 2`);
}

// ----- 2. a couple short of money: round-robin, at most one portion apart -----------------------------------------

const COUPLE_CASES = [
  { name: 'equal appetites', ada: 3, ben: 3, budget: 26 },
  { name: 'unequal appetites', ada: 2, ben: 4, budget: 20 },
  { name: 'very short', ada: 4, ben: 4, budget: 9 },
  { name: 'short by a part', ada: 3, ben: 4, budget: 36 },
];

for (const testCase of COUPLE_CASES) {
  const rows = [
    ...rowsFor('ada', { hunger: testCase.ada, homeCooking: testCase.ada }),
    ...rowsFor('ben', { hunger: testCase.ben, homeCooking: testCase.ben }),
  ];
  const plan = C.planShopping(rows, {}, OPTIONS, C.mustMeetAmounts(rows), testCase.budget, 0.05);
  const adaUnits = slotUnits(plan, rows, 'ada', 'hunger');
  const benUnits = slotUnits(plan, rows, 'ben', 'hunger');
  check(plan.cost <= testCase.budget + 1e-9, `couple "${testCase.name}": the plan costs ${plan.cost}, over the budget`);
  // nobody is more than a portion behind the other, unless the other has all they want
  const adaShort = adaUnits < testCase.ada - 1e-6;
  const benShort = benUnits < testCase.ben - 1e-6;
  if (adaShort && benShort) {
    check(Math.abs(adaUnits - benUnits) <= 1 + 1e-9,
      `couple "${testCase.name}": Ada has ${adaUnits.toFixed(2)} portions and Ben ${benUnits.toFixed(2)}, more than 1 apart`);
  } else if (adaShort) {
    check(adaUnits >= benUnits - 1 - 1e-9 || benUnits >= testCase.ben - 1e-6,
      `couple "${testCase.name}": Ada is short with ${adaUnits.toFixed(2)} while Ben has ${benUnits.toFixed(2)}`);
  }
  // the hand-out order takes turns: no one's 2nd portion before everyone's 1st
  const hungerEntries = plan.handOut.filter(entry => C.slotNeedOf(OPTIONS.find(choice => choice.key === entry.optionKey), rows) === 'hunger');
  if (hungerEntries.length >= 2) {
    check(hungerEntries[0].person !== hungerEntries[1].person,
      `couple "${testCase.name}": the first two portions handed out both go to ${hungerEntries[0].person}`);
  }
}

// ----- 3. a unit bought for one person counts only for them ----------------------------------------------------------

{
  const rows = [
    ...rowsFor('ada', { hunger: 2, homeCooking: 2, coffee: 2 }),
    ...rowsFor('ben', { hunger: 2, homeCooking: 2, coffee: 0 }),
  ];
  const plan = C.planShopping(rows, {}, OPTIONS, C.mustMeetAmounts(rows), 100, 0.001);
  check((plan.byPerson.ada.coffee || 0) >= 1, 'Ada likes coffee and has the money, but gets none');
  check(!(plan.byPerson.ben.coffee > 0), `Ben wants no coffee but is planned ${plan.byPerson.ben.coffee} cups`);
}

// ----- 4. in a real town: the record names who went without --------------------------------------------------------

{
  const town = C.createTown(5);
  C.step(town);
  const couple = C.households(town).find(household => household.members.length === 2);
  const [first, second] = C.membersOf(town, couple);
  first.traits.portions = 1;
  first.traits.mealsOut = 0;
  second.traits.portions = 4;
  second.traits.mealsOut = 0;
  // their wants for today were drawn during the day just run: draw them again from the new traits
  first.wantsDay = -1;
  second.wantsDay = -1;
  // every shop has plenty on sale; the household has the money for the dearest portion and one of the cheapest, so
  // the first person's one portion (the first slot) is always bought and the second person's 1st after it
  for (const line of C.productionLines(town)) {
    if (C.sellsFromStock(line)) {
      C.setUnits(line.outputStock, C.productOf(line), line.quality, 1000);
    } else {
      line.plan = 1000;
    }
  }
  const home = town.byId[couple.home];
  const options = C.shopOptions(town, couple);
  const foodPrices = options.filter(choice => C.GOODS[choice.good].tags.includes('food')).map(choice => choice.price);
  couple.bank = 0;
  couple.cash = Math.max(...foodPrices) + Math.min(...foodPrices) * 1.001;
  // nothing at home; plan the day again, then buy every errand at 11:30, when every shop is open
  couple.pantry = {};
  couple.basket = C.planShoppingDay(town, couple, home, []);
  C.startErrands(town, couple, couple.basket, first.id);
  for (const errand of couple.basket.errands.slice()) {
    C.buyErrand(town, couple, errand, town.today.midnight + 11.5 * 60);
  }
  const shopping = C.finishShoppingDay(town, couple);
  const short = shopping.wentWithout;
  check(short.length === 1, `expected one person to go without, got ${JSON.stringify(short)}`);
  if (short.length === 1) {
    check(short[0].person === second.id, `${town.byId[short[0].person].name} went without, not ${second.name} (who wants 4)`);
    check(short[0].need === 'hunger' && short[0].why === 'money ran short',
      `went without ${short[0].need} because ${short[0].why}, not hunger because money ran short`);
  }
  const firstGot = shopping.mustMeetGot[C.wantRowKey(first.id, 'hunger')];
  const secondGot = shopping.mustMeetGot[C.wantRowKey(second.id, 'hunger')];
  check(same(firstGot, 1), `${first.name} wants 1 portion and should have had it, had ${firstGot}`);
  check(secondGot >= 1 - 1e-6 && secondGot < 4 * 0.95, `${second.name} should have had at least 1 of 4 portions, had ${secondGot}`);
}

// ----- 5. attitudes are each person's own --------------------------------------------------------------------------

{
  const town = C.createTown(9);
  for (let day = 0; day < 120; day++) {
    C.step(town);
  }
  const couples = C.households(town).filter(household => household.members.length === 2);
  check(couples.length > 3, 'too few couples to compare attitudes');
  let differing = 0;
  for (const couple of couples) {
    const [first, second] = C.membersOf(town, couple);
    check(first.att && second.att, `${couple.name}: a person has no attitudes of their own`);
    check(couple.att === undefined, `${couple.name}: the household still has attitudes of its own`);
    if (C.ATTITUDE_KEYS.some(key => first.att[key] !== second.att[key])) {
      differing++;
    }
    // a person's coffee want follows their own liking
    const wants = C.todaysWants(town, couple);
    for (const person of [first, second]) {
      const coffee = wants.find(want => want.person === person.id && want.key === 'coffee');
      const expected = person.att.coffee * C.NEED_BY_KEY.coffee.amount.max * Math.min(1, person.strength.coffee ?? C.EXPOSURE.start);
      if (coffee.on) {
        check(same(coffee.amount, expected), `${person.name}: coffee ${coffee.amount}, expected ${expected} from their own liking`);
      }
    }
  }
  check(differing === couples.length, `only ${differing} of ${couples.length} couples have attitudes that differ`);
}

if (failures) {
  console.log(`${failures} of ${checks} needs checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`OK: ${checks} needs checks: a single is planned as before, a couple short of money takes turns, units count only for their person, the record names who went without, and attitudes are personal.`);
}
