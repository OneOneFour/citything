// shopping.js: What households buy day to day (food, coffee: every need met in shops, see needs.js): the options on
// sale, the budget, the value-per-dollar planner, shopping, and this round's points need by need. A household plans and pays
// as one, but every unit it buys is for one of its people and counts only towards that person's needs.

import { placePrice } from './grid.js';
import { checkInOfDay, checkInsPerDay, dayShare } from '../core/time.js';
import { SETTINGS, satisfaction } from '../core/config.js';
import {
  EXPOSURE, NEED_BY_KEY, SHOP_GOODS, countsTowards, curveOf, drawTodaysWants, eatingTimeOfRound, matchesCounts,
  needPoints, todaysWants, wantRowKey, wantsDueAt,
} from './needs.js';
import { OPTIONS_LOOKED_AT, kindsOnSale, linesOfKind, roundCached, sampleOf, unitOf, unitRent } from '../core/queries.js';
import { sell } from '../core/ledger.js';
import { appeal, choose, isReachableFrom, usualFirm, usualKey } from './choice.js';
import { noteTurnedAway, servesThisCheckIn, takeSold, unitsOnSale } from './production.js';
import { isOpen } from '../core/queries.js';

// GOODS carry TAGS (economy.jsonc), and production lines add PROPERTIES to what they make (the catalogue's 'adds'):
//   a bag of groceries   food + homeCooked             a meal   food + eatenOut, plus its kitchen's cuisine
//   a cup of coffee      coffee                        (from a café's coffee bar, a production line of its own)
// Each NEED in needs.jsonc counts units with its tag, of its good or with its property, each scaled by the quality's
// satisfaction q (config qualities), e.g. "3 portions a round", "1 meal out a round", "a coffee a round", "Asian food 2 a
// week". A need's value = weight × amount × curve(fill), where fill = (quality-weighted units got) ÷ amount, capped at
// 1, and curve(x) = (1 − e^(−c·x)) ÷ (1 − e^(−c)) flattens as the need fills (c = its curve; c ≈ 0 is a straight
// line). So the first of two portions is worth more than the second, and Poor Asian (q 0.6) beats no Asian.
// A need's amount is a rate, and what each person wants this round is drawn from it in whole units (drawTodaysWants in
// needs.js): coffee 1.3 a round is 1 cup and a 30% chance of a 2nd, Asian food 2 a week a 2 ÷ 7 chance of a meal this round.
// The planner plans, and the round is scored, on the round's draw; a weekly want missed this round doesn't carry over.
//
// Words used below:
//   want, row     one entry of drawTodaysWants() (needs.js): {key, need, person, rowKey, on, strength, amount, rate},
//                 one person's need this round (amount: this round's whole units; rate: a round)
//   choice        an option bought for one person: what a unit of it adds goes to that person's rows only
//   option        one way to buy something this round, from shopOptions(): a good at a quality, with the properties
//                 its maker added, from one place in town
//   slot need     the must-meet need an option fills a slot of: the first must-meet want it counts towards (hunger for
//                 groceries and meals); options with none are extras (coffee)
//   had           quality-weighted units already counted towards each row, by row key

/**
 * The must-meet need an option fills a slot of: the first must-meet need (in order) it counts towards.
 *
 * @param {object} option - an option, from shopOptions()
 * @param {Array<object>} wants - this round's wants, from this roundsWants() (in need order for each person)
 * @returns {string|null} the need's key, or null for an extra
 */
export function slotNeedOf(option, wants) {
  for (const want of wants) {
    if (want.need.mustMeet && countsTowards(option, want.need)) {
      return want.key;
    }
  }
  return null;
}

/**
 * What a household would buy of something nobody sells yet over a whole day (stage 5b), for a would-be shop's estimate:
 * at each check-in of the day the shop would be open, the household plans that check-in's wants with the shop's goods
 * offered alongside what else is open then. (One check-in alone is no guide to a day: nobody eats between midnight and
 * six.) Nothing about the household changes.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} candidate - the would-be shop's option ({key, good, quality, adds, addsKey, firm, price, q})
 * @param {Array<number>} openCheckIns - the check-ins of the day it would be open in
 * @returns {number} units a day
 */
export function wouldBuyInADay(town, household, candidate, openCheckIns) {
  const lastBudget = household.shopping && household.shopping.budget;
  if (!lastBudget || !household.wantRates) {
    return 0;
  }
  const moneyValue = moneyValueToday(household);
  let units = 0;
  for (const checkIn of openCheckIns) {
    // the wants and the places open are the same for every would-be shop asked about: worked out once a check-in, until
    // something opens
    const day = roundCached(town, `dayWants|${household.id}|${checkIn}|${town.nodes.length}`, function () {
      return {
        wants: wantsDueAt(town, household, household.wantRates, checkIn),
        options: shopOptions(town, household, true, checkIn),
      };
    });
    if (!day.wants.some(want => want.amount > 0)) {
      continue;
    }
    const options = [...day.options, candidate];
    const budget = budgetFor(household, day.wants, options, lastBudget.fixed);
    const plan = planShopping(day.wants, {}, options, mustMeetAmounts(day.wants), budget.total, moneyValue);
    units += plan.units[candidate.key] || 0;
  }
  return units;
}

/**
 * The ways to buy things this round: for each good households shop for, each quality and set of properties on sale in
 * town, from the household's usual place for it (a production line: a café's kitchen for its meals, its coffee bar
 * for its cups). Only shops in town: households can't buy at a gateway. May pick a new usual place, unless only
 * estimating. Only places serving at this check-in count (stage 3g: a café shut for the evening isn't an option for
 * dinner); when the usual place is shut now, the most appealing place of the kind that is open stands in for it, and
 * the usual place stays the usual one.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {boolean} [estimating] - true when another agent is estimating demand: nothing about the household changes
 * @param {number} [checkIn] - which check-in of the day the places must serve in (default: this one)
 * @returns {Array<object>} the options with a price above 0. Each has key (also its usual place's key), good, quality,
 *   adds and addsKey (the properties its maker added), firm (the usual place's production line), price and q
 *   (satisfaction)
 */
export function shopOptions(town, household, estimating, checkIn) {
  const options = [];
  for (const good of SHOP_GOODS) {
    for (const kind of kindsOnSale(town, good)) {
      let place;
      if (estimating) {
        const key = usualKey(good, kind.quality, kind.addsKey);
        place = town.byId[household.usual[key]];
        if (!isOpen(place) || place.quality !== kind.quality) {
          place = choose(town, household, good, kind.quality, null, kind.addsKey, true);
        }
      } else {
        place = usualFirm(town, household, good, kind.quality, kind.addsKey);
      }
      if (place && !servesThisCheckIn(town, place, checkIn)) {
        place = placeServingNow(town, household, good, kind, checkIn);
      }
      if (!place || !(place.price > 0)) {
        continue;
      }
      options.push({
        key: usualKey(good, kind.quality, kind.addsKey), good, quality: kind.quality, adds: kind.adds,
        addsKey: kind.addsKey, firm: place, price: place.price, q: satisfaction(kind.quality),
      });
    }
  }
  return options;
}

/**
 * The most appealing place of a kind that serves at this check-in and the household can reach (when its usual place is
 * shut now), or null if none is open.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {string} good - the good
 * @param {{quality: (string|null), addsKey: string}} kind - the kind (quality and properties)
 * @param {number} [checkIn] - which check-in of the day it must serve in (default: this one)
 * @returns {ProductionLine|null} the place's line
 */
function placeServingNow(town, household, good, kind, checkIn) {
  let best = null;
  let bestAppeal = -Infinity;
  for (const line of linesOfKind(town, good, kind.quality, kind.addsKey)) {
    if (!servesThisCheckIn(town, line, checkIn) || !isReachableFrom(town, household, line)) continue;
    const lineAppeal = appeal(town, household, line, satisfaction(kind.quality), 0, undefined, true);
    if (lineAppeal > bestAppeal) {
      bestAppeal = lineAppeal;
      best = line;
    }
  }
  return best;
}

/**
 * Notes meals out wanted at a check-in when no place selling meals is open then (stage 3g: "breakfast out: nowhere
 * open" on the wants panel), by the check-in's eating time (needs.js eatingTimeOfRound): town.mealsNowhereOpen[key] =
 * {round, meals}, started afresh at that eating time's next check-in.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} wants - this check-in's wants (drawTodaysWants)
 * @param {Array<object>} options - this check-in's options (shopOptions)
 * @returns {void}
 */
function noteMealsNowhereOpen(town, wants, options) {
  const eatingOut = NEED_BY_KEY.eatingOut;
  const eatingTime = eatingTimeOfRound(town.round);
  if (!eatingOut || !eatingTime) return;
  let wanted = 0;
  for (const want of wants) {
    if (want.key === 'eatingOut') {
      wanted += want.amount;
    }
  }
  // nobody here wants a meal out now (none fall due between midnight and 6:00): nothing to note
  if (wanted <= 0) return;
  if (!town.mealsNowhereOpen) {
    town.mealsNowhereOpen = {};
  }
  let entry = town.mealsNowhereOpen[eatingTime.key];
  if (!entry || entry.round !== town.round) {
    entry = { round: town.round, meals: 0 };
    town.mealsNowhereOpen[eatingTime.key] = entry;
  }
  if (options.some(option => countsTowards(option, eatingOut))) return;
  entry.meals += wanted;
}

/**
 * The eating times at which meals out were wanted lately with no place selling meals open (noteMealsNowhereOpen):
 * those noted within the last day, with how many meals were wanted.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{key: string, meals: number, round: number}>} one per eating time, in the eating times' order
 */
export function mealsNowhereOpen(town) {
  const found = [];
  for (const key in town.mealsNowhereOpen || {}) {
    const entry = town.mealsNowhereOpen[key];
    if (entry.meals > 0 && town.round - entry.round < checkInsPerDay()) {
      found.push({ key, meals: entry.meals, round: entry.round });
    }
  }
  return found;
}

/**
 * A check-in's budget: enough to meet every person's must-meet wants due now in full the cheapest way (from options
 * that count its budgetFloor, if any is on sale: food cooked at home), plus the check-in's share of a share of the
 * income left after a day's rent and utilities, less that, plus a little of savings. Never more than the cash in hand.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home (its unit's rent counts if it's rented)
 * @param {Array<object>} wants - this round's wants, from this roundsWants()
 * @param {Array<object>} options - this round's options, from shopOptions()
 * @param {Array<{good: string, amount: number}>} utilities - the utilities it buys, and how much of each a day
 * @returns {{total: number, basic: number, basicByPerson: Object<string, number>, fromIncome: number,
 *   fromSavings: number, fixed: number}} the budget and its parts; basic = the must-meet wants met the cheapest way
 *   (basicByPerson: each person's part of it, by person id); fixed = rent and utilities a day
 */
export function shoppingBudget(town, household, home, wants, options, utilities) {
  let utilitiesCost = 0;
  for (const utility of utilities) {
    utilitiesCost = utilitiesCost + placePrice(town, utility.good, household.id) * utility.amount;
  }
  const rent = home.tenure === 'rent' ? unitRent(home, unitOf(town, household)) : 0;
  return budgetFor(household, wants, options, rent + utilitiesCost);
}

/**
 * A check-in's budget (shoppingBudget) once rent and utilities are known.
 *
 * @param {object} household - the household
 * @param {Array<object>} wants - the check-in's wants
 * @param {Array<object>} options - what it can buy
 * @param {number} fixed - its rent and utilities a day, in $
 * @returns {object} the budget (see shoppingBudget)
 */
function budgetFor(household, wants, options, fixed) {
  const shopping = SETTINGS.shopping;
  let basic = 0;
  const basicByPerson = {};
  for (const want of wants) {
    if (!(want.person in basicByPerson)) {
      basicByPerson[want.person] = 0;
    }
    if (!want.need.mustMeet) {
      continue;
    }
    const forIt = options.filter(option => slotNeedOf(option, wants) === want.key);
    let pool = forIt;
    const floor = want.need.budgetFloor;
    if (floor) {
      const floorOptions = forIt.filter(option => matchesCounts(option.good, option.quality, option.adds, floor));
      if (floorOptions.length) {
        pool = floorOptions;
      }
    }
    if (pool.length) {
      const cheapest = Math.min(...pool.map(option => want.amount * option.price));
      basic += cheapest;
      basicByPerson[want.person] += cheapest;
    }
  }

  // income, rent and bills are a day's; this check-in's budget takes its share of the spare, and of the savings share
  const share = dayShare();
  const fromIncome = shopping.budgetShareOfSpare * Math.max(0, (household.incomeEMA - fixed) * share - basic);
  const fromSavings = shopping.budgetShareOfSavingsPerDay * share * Math.max(0, household.cash - shopping.savingsReserve);
  const total = Math.min(Math.max(0, household.cash), basic + fromIncome + fromSavings);
  return { total, basic, basicByPerson, fromIncome, fromSavings, fixed };
}

// THE PLANNER. One greedy rule across every person's wants, with one budget:
//   1. cover every must-meet want in full at the CHEAPEST, ROUND-ROBIN: everyone's 1st unit (each slot, one unit for
//      one person, with the cheapest option that fills it), then everyone's 2nd, and so on, so every portion the money
//      can buy is bought before anything is upgraded, and when money runs short everyone goes without about the same
//      (nobody skips a portion to save money, and nobody splurges on a meal out and then can't afford a portion);
//   2. then make the single change (swap one slot's option for another that fills the same want for the same person:
//      an upgrade, such as a Poor bag to a Standard one or to a meal out; or add or drop one unit of an extra for one
//      person) with the most value per extra dollar, as long as that beats
//      the household's value of money (moneyValueToday) and the budget allows; changes that save money are made when
//      the money saved is worth more to them than the value lost. Repeat until nothing pays.
// (Internally each choice, an option bought for one person, is a short list of what one unit adds to that person's
// rows, so a change is costed row by row, by working out only the rows it touches, without making it.)

/**
 * Plans what a household buys this round, for each of its people, by the greedy rule above.
 *
 * @param {Array<object>} wants - this round's wants (rows, one per person and need), from this roundsWants()
 * @param {Object<string, number>} had - quality-weighted units already counted towards each row, by row key
 * @param {Array<object>} options - the options to choose from, from shopOptions()
 * @param {Object<string, number>} mustMeetLeft - units still to buy of each must-meet row, by row key
 * @param {number} budget - the most it may cost
 * @param {number} moneyValue - the least value an extra dollar must buy (from moneyValueToday())
 * @returns {{units: Object<string, number>, byPerson: Object<string, Object<string, number>>,
 *   handOut: Array<{person: string, optionKey: string, units: number}>, cost: number, value: number}} units of each
 *   option by option key (everyone's added up, for buying); the same for each person, by person id; the order to hand
 *   out units in if fewer are got than planned (round-robin, each entry at most one unit); what it all costs; and the
 *   value of the plan in want points (counting 'had')
 */
export function planShopping(wants, had, options, mustMeetLeft, budget, moneyValue) {
  const activeRows = wants.filter(want => want.amount > 1e-9);

  // the people planned for, in order (each person's rows come together in wants)
  const people = [];
  for (const want of wants) {
    if (!people.includes(want.person)) {
      people.push(want.person);
    }
  }

  // every choice: each option, bought for each person, and what one unit of it adds to each of that person's active
  // rows (quality-weighted; rows it adds nothing to are left out)
  const choices = [];
  for (const person of people) {
    options.forEach(function (option, optionIndex) {
      const adds = [];
      activeRows.forEach(function (row, rowIndex) {
        if (row.person !== person) {
          return;
        }
        const perUnit = option.q * countsTowards(option, row.need);
        if (perUnit > 0) {
          adds.push({ rowIndex, perUnit });
        }
      });
      choices.push({ optionIndex, person, adds });
    });
  }

  // the plan so far: quality-weighted units got towards each row, each row's value, units of each choice and the
  // money spent
  const gotPerRow = activeRows.map(row => had[row.rowKey] || 0);
  const valuePerRow = activeRows.map((row, rowIndex) => rowValue(rowIndex, gotPerRow[rowIndex]));
  const unitsPerChoice = choices.map(() => 0);
  let moneySpent = 0;

  /**
   * The value of one row at a fill: weight × amount × curve(fill).
   *
   * @param {number} rowIndex - which active row
   * @param {number} got - quality-weighted units got towards it
   * @returns {number} its value, in want points
   */
  function rowValue(rowIndex, got) {
    const row = activeRows[rowIndex];
    return row.need.weight * row.amount * curveOf(row.need.curve, got / row.amount);
  }

  /**
   * Adds up a list of numbers.
   *
   * @param {Array<number>} values - the numbers
   * @returns {number} their total
   */
  function sumOf(values) {
    let total = 0;
    for (const value of values) {
      total += value;
    }
    return total;
  }

  // the choices that fill a slot of each person's must-meet needs (by person, then need key), and the extras
  const slotChoices = {};
  const extraChoices = [];
  const slotNeedByOption = options.map(option => slotNeedOf(option, wants));
  choices.forEach(function (choice, choiceIndex) {
    const slotNeed = slotNeedByOption[choice.optionIndex];
    if (!slotNeed) {
      extraChoices.push(choiceIndex);
      return;
    }
    if (!slotChoices[choice.person]) {
      slotChoices[choice.person] = {};
    }
    if (!slotChoices[choice.person][slotNeed]) {
      slotChoices[choice.person][slotNeed] = [];
    }
    slotChoices[choice.person][slotNeed].push(choiceIndex);
  });

  /**
   * What the plan costs so far.
   *
   * @returns {number} the cost
   */
  function totalCost() {
    return moneySpent;
  }

  /**
   * Adds units of a choice to the plan (or takes them away, with negative units), with their cost and what they give
   * that person's rows.
   *
   * @param {number} choiceIndex - which choice, by index in choices
   * @param {number} units - how many units to add (negative to remove)
   * @returns {void}
   */
  function addUnits(choiceIndex, units) {
    const choice = choices[choiceIndex];
    unitsPerChoice[choiceIndex] += units;
    moneySpent += units * options[choice.optionIndex].price;
    for (const add of choice.adds) {
      const rowIndex = add.rowIndex;
      gotPerRow[rowIndex] += units * add.perUnit;
      valuePerRow[rowIndex] = rowValue(rowIndex, gotPerRow[rowIndex]);
    }
  }

  /**
   * What a change would add to the plan's value and cost, worked out from the rows it touches, without making it.
   *
   * @param {Array<{choiceIndex: number, units: number}>} steps - the change: units of each choice to add (negative to
   *   remove), in order
   * @returns {{valueGained: number, extraCost: number}} the value it would add (in want points) and what it would cost
   */
  function tryChange(steps) {
    const newGot = new Map();
    let extraCost = 0;
    for (const step of steps) {
      const choice = choices[step.choiceIndex];
      extraCost += step.units * options[choice.optionIndex].price;
      for (const add of choice.adds) {
        let got = gotPerRow[add.rowIndex];
        if (newGot.has(add.rowIndex)) {
          got = newGot.get(add.rowIndex);
        }
        newGot.set(add.rowIndex, got + step.units * add.perUnit);
      }
    }
    let valueGained = 0;
    for (const [rowIndex, got] of newGot) {
      valueGained += rowValue(rowIndex, got) - valuePerRow[rowIndex];
    }
    return { valueGained, extraCost };
  }

  /**
   * Step 1's choice: the cheapest choice for a slot that the money left can pay for (step 2 upgrades it later if that
   * pays). Of choices at the same price, the one adding the most value.
   *
   * @param {Array<number>} candidates - the choices that can fill the slot, by index
   * @param {number} units - the size of the slot (1, or what's left of the last one)
   * @returns {number} the choice's index, or -1 if none is affordable
   */
  function cheapestToAdd(candidates, units) {
    const costBefore = totalCost();
    let best = -1;
    let bestCost = Infinity;
    let bestValue = -Infinity;
    for (const choiceIndex of candidates) {
      const trial = tryChange([{ choiceIndex, units }]);
      const extraCost = trial.extraCost;
      if (costBefore + extraCost > budget + 1e-9) {
        continue;
      }
      const cheaper = extraCost < bestCost - 1e-9;
      const sameCostButBetter = Math.abs(extraCost - bestCost) <= 1e-9 && trial.valueGained > bestValue;
      if (cheaper || sameCostButBetter) {
        bestCost = extraCost;
        bestValue = trial.valueGained;
        best = choiceIndex;
      }
    }
    return best;
  }

  /**
   * When the slot isn't affordable with any choice: the cheapest choice for it, and as many whole units of it as the
   * money left buys (rounded down: nobody buys part of a unit), up to the slot's size.
   *
   * @param {Array<number>} candidates - the choices that can fill the slot, by index
   * @param {number} units - the size of the slot wanted
   * @param {number} costBefore - the plan's cost so far
   * @returns {{choiceIndex: number, units: number}} the choice and how many units of it the money buys (up to units)
   */
  function cheapestAffordablePart(candidates, units, costBefore) {
    const byPrice = [...candidates].sort(function (a, b) {
      return options[choices[a].optionIndex].price - options[choices[b].optionIndex].price;
    });
    const cheapest = byPrice[0];
    const price = options[choices[cheapest].optionIndex].price;
    const wholeUnits = Math.floor(Math.max(0, budget - costBefore) / price + 1e-9);
    return { choiceIndex: cheapest, units: Math.min(units, wholeUnits) };
  }

  // 1. fill the must-meet wants, round-robin: in each round, each person in turn gets one unit (or what's left of one)
  //    of each of their must-meet needs still short. Each slot is one unit (or part of one) for one person, the need it
  //    fills and the choice filling it. Once a need's cheapest option is past what's left of the budget, nobody gets
  //    more of it.
  const mustMeetNeeds = [];
  for (const want of wants) {
    if (want.need.mustMeet && !mustMeetNeeds.includes(want.key)) {
      mustMeetNeeds.push(want.key);
    }
  }
  const unitsLeft = {};
  for (const want of wants) {
    if (want.need.mustMeet) {
      unitsLeft[want.rowKey] = mustMeetLeft[want.rowKey] || 0;
    }
  }
  const unaffordable = new Set();
  const slots = [];
  let filledOne = true;
  while (filledOne) {
    filledOne = false;
    for (const person of people) {
      for (const needKey of mustMeetNeeds) {
        const candidates = (slotChoices[person] || {})[needKey];
        const rowKey = wantRowKey(person, needKey);
        if (unaffordable.has(needKey) || !candidates || !(unitsLeft[rowKey] > 1e-6)) {
          continue;
        }
        const units = Math.min(1, unitsLeft[rowKey]);
        const best = cheapestToAdd(candidates, units);
        if (best < 0) {
          // can't afford it: whatever whole units of the cheapest the money left buys (none, for a slot of one), and no
          // more of this need
          const part = cheapestAffordablePart(candidates, units, totalCost());
          if (part.units > 1e-6) {
            addUnits(part.choiceIndex, part.units);
            slots.push({ choiceIndex: part.choiceIndex, units: part.units, candidates });
          }
          unaffordable.add(needKey);
          continue;
        }
        addUnits(best, units);
        slots.push({ choiceIndex: best, units, candidates });
        unitsLeft[rowKey] -= units;
        filledOne = true;
      }
    }
  }

  // 2. improve, one change at a time. A change is a list of steps ({choiceIndex, units}) made in order.

  /**
   * Makes a change's steps, in order.
   *
   * @param {Array<{choiceIndex: number, units: number}>} steps - the change
   * @returns {void}
   */
  function makeSteps(steps) {
    for (const step of steps) {
      addUnits(step.choiceIndex, step.units);
    }
  }

  /**
   * How good a change would be (tryChange). Free or money-saving changes rank first (by their net gain), then the
   * rest by value per extra dollar.
   *
   * @param {Array<{choiceIndex: number, units: number}>} steps - the change
   * @returns {number|null} its score, or null if it's over budget or not worth the money
   */
  function scoreChange(steps) {
    const trial = tryChange(steps);
    const valueGained = trial.valueGained;
    const extraCost = trial.extraCost;
    const netGain = valueGained - moneyValue * extraCost;
    if (totalCost() + extraCost > budget + 1e-9 || netGain <= 1e-9) {
      return null;
    }
    if (extraCost <= 1e-9) {
      return 1e9 + netGain;
    }
    return valueGained / extraCost;
  }

  for (let round = 0; round < 4 * slots.length + 8; round++) {
    let bestChange = null;
    let bestScore = -Infinity;

    /**
     * Tries a change and keeps it as this round's best if it scores higher than any so far.
     *
     * @param {{steps: Array<{choiceIndex: number, units: number}>, slot?: object, newChoice?: number}} change - the
     *   steps, and for a swap the slot and the choice it moves to
     * @returns {void}
     */
    function consider(change) {
      const score = scoreChange(change.steps);
      if (score !== null && score > bestScore) {
        bestScore = score;
        bestChange = change;
      }
    }

    // swap a slot's choice for another that fills the same need for the same person (slots alike, the same choice
    // and size, score exactly the same, so only the first of them is tried)
    const triedSlots = new Set();
    for (const slot of slots) {
      const slotKind = slot.choiceIndex + '|' + slot.units;
      if (triedSlots.has(slotKind)) {
        continue;
      }
      triedSlots.add(slotKind);
      for (const other of slot.candidates) {
        if (other === slot.choiceIndex) {
          continue;
        }
        consider({
          steps: [{ choiceIndex: slot.choiceIndex, units: -slot.units }, { choiceIndex: other, units: slot.units }],
          slot,
          newChoice: other,
        });
      }
    }
    // add a unit of an extra (a cup) for someone, or drop one of theirs
    for (const extra of extraChoices) {
      consider({ steps: [{ choiceIndex: extra, units: 1 }] });
      if (unitsPerChoice[extra] >= 1 - 1e-9) {
        consider({ steps: [{ choiceIndex: extra, units: -1 }] });
      }
    }

    if (!bestChange) {
      break;
    }
    makeSteps(bestChange.steps);
    if (bestChange.slot) {
      bestChange.slot.choiceIndex = bestChange.newChoice;
    }
  }

  // what each person gets, and everyone's added up
  const units = {};
  const byPerson = {};
  for (const person of people) {
    byPerson[person] = {};
  }
  choices.forEach(function (choice, choiceIndex) {
    const choiceUnits = unitsPerChoice[choiceIndex];
    if (choiceUnits > 1e-9) {
      const key = options[choice.optionIndex].key;
      units[key] = (units[key] || 0) + choiceUnits;
      byPerson[choice.person][key] = (byPerson[choice.person][key] || 0) + choiceUnits;
    }
  });

  // the order to hand units out in: the must-meet slots as they were filled (round-robin), then the extras a unit at a
  // time, everyone's 1st before anyone's 2nd
  const handOut = [];
  for (const slot of slots) {
    const choice = choices[slot.choiceIndex];
    handOut.push({ person: choice.person, optionKey: options[choice.optionIndex].key, units: slot.units });
  }
  let mostOfAnExtra = 0;
  for (const extra of extraChoices) {
    mostOfAnExtra = Math.max(mostOfAnExtra, unitsPerChoice[extra]);
  }
  for (let unitNumber = 0; unitNumber < mostOfAnExtra - 1e-9; unitNumber++) {
    for (const extra of extraChoices) {
      const left = unitsPerChoice[extra] - unitNumber;
      if (left > 1e-9) {
        const choice = choices[extra];
        handOut.push({ person: choice.person, optionKey: options[choice.optionIndex].key, units: Math.min(1, left) });
      }
    }
  }

  return { units, byPerson, handOut, cost: totalCost(), value: sumOf(valuePerRow) };
}

/**
 * The least value an extra dollar must buy for this household to pay it: its moneyValue trait (its people's average,
 * at $100 a round of income: one purse, one value of money), scaled by 100 ÷ its income, so a richer household upgrades
 * more readily and a poorer one less.
 *
 * @param {object} household - the household
 * @returns {number} want points per dollar
 */
export function moneyValueToday(household) {
  return household.traits.moneyValue * 100 / Math.max(SETTINGS.shopping.incomeFloor, household.incomeEMA || 0);
}

/**
 * The units of each must-meet row a household has still to buy at the start of the round: all of this round's amount.
 *
 * @param {Array<object>} wants - this round's wants, from this roundsWants()
 * @returns {Object<string, number>} units, by row key (must-meet rows only)
 */
export function mustMeetAmounts(wants) {
  const amounts = {};
  for (const want of wants) {
    if (want.need.mustMeet) {
      amounts[want.rowKey] = want.amount;
    }
  }
  return amounts;
}

/**
 * Counts units got for one person towards each of their rows they fill, quality-weighted in the basket's 'had' and
 * plain in 'counted', and towards their must-meet need if the option fills one.
 *
 * @param {object} basket - the household's basket
 * @param {object} option - what was got (its good, quality and properties; q, its quality's satisfaction)
 * @param {string} person - the id of the person it was got for
 * @param {number} units - how many units
 * @returns {void}
 */
export function countPurchase(basket, option, person, units) {
  for (const want of basket.rowsByPerson[person] || []) {
    const tag = countsTowards(option, want.need);
    if (tag) {
      basket.had[want.rowKey] = (basket.had[want.rowKey] || 0) + units * option.q * tag;
      basket.counted[want.rowKey] = (basket.counted[want.rowKey] || 0) + units * tag;
    }
  }
  const slotNeed = slotNeedOf(option, basket.wants);
  if (slotNeed) {
    const rowKey = wantRowKey(person, slotNeed);
    if (rowKey in basket.mustMeetGot) {
      basket.mustMeetGot[rowKey] += units;
      basket.mustMeetLeft[rowKey] -= units;
    }
  }
}

/**
 * Hands out units got of one option to the items they were bought for, round-robin (everyone's 1st, then everyone's
 * 2nd), until they run out or every item has its units; each person's units count for that person only. Items that
 * get all their units are done.
 *
 * @param {object} basket - the household's basket
 * @param {object} option - what was got (at the quality got)
 * @param {number} units - how many units were got
 * @param {Array<object>} items - the items of that option they were for, in order
 * @returns {void}
 */
export function handOutToItems(basket, option, units, items) {
  let unitsLeft = units;
  let gaveOne = true;
  while (unitsLeft > 1e-9 && gaveOne) {
    gaveOne = false;
    for (const item of items) {
      if (unitsLeft <= 1e-9) {
        break;
      }
      const stillWanted = item.units - (item.got || 0);
      if (stillWanted <= 1e-9) {
        continue;
      }
      const given = Math.min(1, stillWanted, unitsLeft);
      item.got = (item.got || 0) + given;
      countPurchase(basket, option, item.person, given);
      unitsLeft -= given;
      gaveOne = true;
    }
  }
  for (const item of items) {
    if (item.units - (item.got || 0) <= 1e-9) {
      item.done = true;
    }
  }
}

/**
 * Who went without part of a must-meet need this round, and why: one entry for each person short of one (with less than
 * 95% of it, the same line as the ✗ in the household panel), in the order the rows come.
 *
 * @param {Array<object>} wants - this round's rows, from this roundsWants()
 * @param {Object<string, number>} mustMeetGot - units bought towards each must-meet row, by row key
 * @param {Array<object>} scored - this round's scored rows, from scoreWants() (their why)
 * @returns {Array<{person: string, need: string, got: number, amount: number, why: string}>} the person's id, the
 *   need's key, the units they got and wanted, and why: 'money ran short', 'sold out' or 'nobody sells it'
 */
export function wentWithoutOf(wants, mustMeetGot, scored) {
  const whyByRow = {};
  for (const entry of scored) {
    whyByRow[entry.rowKey] = entry.why;
  }
  const list = [];
  for (const want of wants) {
    if (!want.need.mustMeet || !want.on) {
      continue;
    }
    const got = mustMeetGot[want.rowKey] || 0;
    if (got >= want.amount * 0.95) {
      continue;
    }
    let why = 'money ran short';
    if (whyByRow[want.rowKey] === 'sold out') {
      why = 'sold out';
    } else if (whyByRow[want.rowKey] === 'nobody in town sells it') {
      why = 'nobody sells it';
    }
    list.push({ person: want.person, need: want.key, got, amount: want.amount, why });
  }
  return list;
}

/**
 * This round's points, row by row (each person's needs), for wellbeing and the household panel: got, amount, ✓/✗ and the
 * one-line why not.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} wants - this round's rows, from this roundsWants()
 * @param {Object<string, number>} had - quality-weighted units counted towards each row, by row key
 * @param {Object<string, number>} counted - units counted towards each row whatever their quality, by row key
 * @param {Array<object>} options - this round's options, from shopOptions()
 * @param {Object<string, boolean>} turnedAway - option keys whose usual place turned them away this round
 * @returns {Array<object>} one entry per row, in order: key (the need's), person (the person's id), rowKey, label,
 *   level, per, feeds, buying, on, strength, unlocked, amount (this round's draw), rate (a round), got, n, quality, points,
 *   max and why
 */
export function scoreWants(town, wants, had, counted, options, turnedAway) {
  const scored = [];
  for (const want of wants) {
    const got = had[want.rowKey] || 0;
    const units = counted[want.rowKey] || 0;
    const score = needPoints(want.need, want.amount, got);

    let why = '';
    if (want.on && want.amount > 1e-9 && units < want.amount * 0.95) {
      const optionsForIt = options.filter(option => countsTowards(option, want.need) > 0);
      if (!optionsForIt.length) {
        why = 'nobody in town sells it';
      } else if (optionsForIt.some(option => turnedAway[option.key])) {
        why = 'sold out';
      } else {
        const cheapest = Math.min(...optionsForIt.map(option => option.price));
        why = `not worth $${cheapest.toFixed(2)} to them`;
      }
    }

    const person = town.byId[want.person];
    scored.push({
      key: want.key, person: want.person, rowKey: want.rowKey, label: want.need.label, level: want.need.level,
      per: want.need.per, feeds: want.need.feeds, buying: want.need.buying, on: want.on, strength: want.strength,
      unlocked: person.unlocked[want.key] ?? null, amount: want.amount, rate: want.rate, got, n: units,
      quality: units > 1e-9 ? got / units : 0, points: score.points, max: score.max, why,
    });
  }
  return scored;
}

/**
 * One scored need for the whole household, from its people's rows for it (for reports and the household's overall
 * bars): amounts, units and points added up; on if it's on for anyone; the first reason anyone gave for going short.
 *
 * @param {object} need - one of NEEDS (bought in the planner)
 * @param {Array<object>} rows - the household's scored rows for it, one per person, from scoreWants()
 * @returns {object} the same fields as a scored row, with person null
 */
export function householdScore(need, rows) {
  const merged = {
    key: need.key, person: null, rowKey: need.key, label: need.label, level: need.level, per: need.per,
    feeds: need.feeds, buying: need.buying, on: false, strength: 0, unlocked: null, amount: 0, rate: 0, got: 0, n: 0,
    quality: 0, points: 0, max: 0, why: '',
  };
  for (const row of rows) {
    merged.on = merged.on || row.on;
    merged.strength = Math.max(merged.strength, row.strength);
    merged.amount += row.amount;
    merged.rate += row.rate || 0;
    merged.got += row.got;
    merged.n += row.n;
    merged.points += row.points;
    merged.max += row.max;
    if (!merged.why && row.why) {
      merged.why = row.why;
    }
  }
  if (merged.n > 1e-9) {
    merged.quality = merged.got / merged.n;
  }
  return merged;
}

/**
 * How many whole units some money buys at a price (rounded down: nobody buys part of a unit).
 *
 * @param {number} money - the money to spend, in $
 * @param {number} price - the price of one unit, in $
 * @returns {number} a whole number of units, 0 or more
 */
export function wholeUnitsFor(money, price) {
  if (!(price > 0)) {
    return 0;
  }
  return Math.max(0, Math.floor(money / price + 1e-9));
}

/**
 * Buys an option, in whole units, from the usual place for its kind first, then other places of the same kind (the
 * most appealing first, of up to OPTIONS_LOOKED_AT it looks at), each with what it has on sale now. Each place is a production line. A place that can't
 * serve everything they could afford counts the rest as customers it turned away.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household buying
 * @param {object} option - what to buy, from shopOptions(); option.firm is the usual place
 * @param {number} units - how many units to buy
 * @param {number} maxSpend - the most to spend (never more than the household's cash)
 * @returns {{bought: number, from: Array<object>, turned: boolean}} the units bought, one {id, good, quality, units}
 *   per place bought from (id: its line's), and whether the usual place turned them away
 */
export function buyFromPlaces(town, household, option, units, maxSpend) {
  const usualPlace = option.firm;
  let unitsLeft = units;
  let cash = Math.max(0, Math.min(maxSpend, household.cash));
  let turned = false;
  const from = [];

  /**
   * Buys what it can at one place.
   *
   * @param {ProductionLine} place - the place's production line
   * @returns {void}
   */
  function buyAt(place) {
    const affordable = Math.min(unitsLeft, wholeUnitsFor(cash, place.price));
    const onSale = unitsOnSale(place);
    if (onSale < affordable) {
      noteTurnedAway(place, affordable - onSale);
      if (place === usualPlace) {
        turned = true;
      }
    }
    const canBuy = Math.min(affordable, onSale);
    if (canBuy > 0) {
      unitsLeft -= canBuy;
      cash -= sell(town, place, household.id, option.good, canBuy, place.price, place.quality);
      takeSold(town, place, canBuy);
      from.push({ id: place.id, good: option.good, quality: place.quality, units: canBuy });
    }
  }

  buyAt(usualPlace);
  if (unitsLeft > 0 && cash > 1e-6) {
    const sameKind = linesOfKind(town, option.good, option.quality, option.addsKey);
    const others = sampleOf(sameKind, OPTIONS_LOOKED_AT, household.id + '|' + town.round)
      .filter(place => place !== usualPlace && unitsOnSale(place) > 0 && isReachableFrom(town, household, place));
    const appealByPlace = new Map();
    for (const place of others) {
      appealByPlace.set(place, appeal(town, household, place, option.q));
    }
    others.sort((a, b) => appealByPlace.get(b) - appealByPlace.get(a));
    for (const place of others) {
      if (unitsLeft <= 0 || cash <= 1e-6) {
        break;
      }
      buyAt(place);
    }
  }
  return { bought: units - unitsLeft, from, turned };
}

// A HOUSEHOLD'S SHOPPING FOR THE ROUND (at its review). It works out its people's wants, its options and budget, and
// plans with planShopping(); then buys each option's units for each person, round-robin. A place that can't serve
// everything turns the rest away ("sold out"); the household plans again, without the options that fell short, for
// what is still missing, up to 3 plans a round.

/**
 * A household's shopping for the round: plans, buys, and plans again for what a sold-out place couldn't sell (up to 3
 * plans), then counts the round: how often its usual places turned it away, the place it used most for each good, how
 * strongly each person now wants each thing (trying a want strengthens it), and the round's points need by need.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - its home building
 * @param {Array<{good: string, amount: number}>} utilities - the utilities it buys each round, and how much (for the
 *   budget)
 * @returns {object} the round's shopping: wants (scored rows), mustMeetGot, wentWithout, budget, plan (the first),
 *   bought ({id, good, quality, units, person, checkIn} per purchase) and units (bought, by option key)
 */
export function shopForRound(town, household, home, utilities) {
  const rates = todaysWants(town, household);
  const wants = drawTodaysWants(town, household, rates);
  household.wantRates = rates;
  household.wantsToday = wants;
  const options = shopOptions(town, household);
  noteMealsNowhereOpen(town, wants, options);
  const budget = shoppingBudget(town, household, home, wants, options, utilities);
  const moneyValue = moneyValueToday(household);

  const rowsByPerson = {};
  for (const want of wants) {
    if (!rowsByPerson[want.person]) {
      rowsByPerson[want.person] = [];
    }
    rowsByPerson[want.person].push(want);
  }
  const basket = {
    wants, rowsByPerson, had: {}, counted: {}, mustMeetLeft: mustMeetAmounts(wants), mustMeetGot: {},
  };
  for (const rowKey in basket.mustMeetLeft) {
    basket.mustMeetGot[rowKey] = 0;
  }
  const bought = [];
  const unitsBought = {};
  const turnedAway = {};
  const unavailable = {};
  let moneyLeft = budget.total;
  let firstPlan = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const available = options.filter(option => !unavailable[option.key]);
    const plan = planShopping(wants, basket.had, available, basket.mustMeetLeft, moneyLeft, moneyValue);
    if (!firstPlan) {
      firstPlan = plan;
    }
    let shortSomewhere = false;
    for (const option of available) {
      const planned = plan.units[option.key] || 0;
      if (planned <= 1e-9) {
        continue;
      }
      const cashBefore = household.cash;
      const purchase = buyFromPlaces(town, household, option, Math.round(planned), moneyLeft);
      moneyLeft -= cashBefore - household.cash;
      unitsBought[option.key] = (unitsBought[option.key] || 0) + purchase.bought;
      if (purchase.turned) {
        turnedAway[option.key] = true;
      }
      // hand the units out to the people they were planned for, round-robin
      const items = plan.handOut.filter(entry => entry.optionKey === option.key)
        .map(entry => ({ person: entry.person, units: entry.units, got: 0 }));
      handOutToItems(basket, option, purchase.bought, items);
      for (const item of items) {
        if (item.got > 0) {
          for (const place of purchase.from) {
            // the check-in of the day it was bought in, for the street's trips (stage 3g: which meal it was)
            bought.push({
              ...place, person: item.person, units: item.got * place.units / Math.max(1, purchase.bought),
              checkIn: checkInOfDay(town.round),
            });
          }
        }
      }
      if (purchase.bought < Math.round(planned)) {
        unavailable[option.key] = true;
        shortSomewhere = true;
      }
    }
    const stillShort = Object.keys(basket.mustMeetLeft).some(rowKey => basket.mustMeetLeft[rowKey] > 1e-6);
    if (!shortSomewhere || !stillShort || moneyLeft <= 1e-6) {
      break;
    }
  }

  // how often each usual place has turned them away lately (a running average)
  for (const key in household.usual) {
    const turnedNow = turnedAway[key] ? 1 : 0;
    household.away[key] = (household.away[key] || 0) + (turnedNow - (household.away[key] || 0)) / 10;
  }
  // the place used most this round for each good (by production line id)
  household.usedMost = {};
  for (const good of SHOP_GOODS) {
    const unitsByLine = {};
    for (const purchase of bought) {
      if (purchase.good === good) {
        unitsByLine[purchase.id] = (unitsByLine[purchase.id] || 0) + purchase.units;
      }
    }
    const mostUsed = Object.entries(unitsByLine).sort((a, b) => b[1] - a[1])[0];
    household.usedMost[good] = mostUsed ? mostUsed[0] : null;
  }
  // exposure: every unit a person tries strengthens that want of theirs (up to 1)
  for (const want of wants) {
    const person = town.byId[want.person];
    const got = basket.had[want.rowKey] || 0;
    if (want.need.unlock && got > 1e-9) {
      const strengthBefore = person.strength[want.key] ?? EXPOSURE.start;
      const gained = EXPOSURE.perUnit * got / Math.max(1e-9, satisfaction('standard'));
      person.strength[want.key] = Math.min(1, strengthBefore + gained);
    }
  }
  const scored = scoreWants(town, wants, basket.had, basket.counted, options, turnedAway);
  return {
    wants: scored, mustMeetGot: basket.mustMeetGot, wentWithout: wentWithoutOf(wants, basket.mustMeetGot, scored),
    budget, plan: firstPlan, bought, units: unitsBought,
  };
}
