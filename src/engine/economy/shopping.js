// shopping.js: What households buy day to day (food, coffee: every need met in shops, see needs.js): the options on
// sale, the budget, the value-per-dollar planner, shopping, and today's points need by need. A household plans and pays
// as one, but every unit it buys is for one of its people and counts only towards that person's needs.

import { SETTINGS, satisfaction } from '../core/config.js';
import {
  EXPOSURE, SHOP_GOODS, countsTowards, curveOf, drawTodaysWants, matchesCounts, needPoints, todaysWants, wantRowKey,
} from './needs.js';
import { worldQualities, importPrice } from './market.js';
import { linesMaking } from '../core/queries.js';
import { sell, trade } from '../core/ledger.js';
import { appeal, sameKind, usualFirm, usualKey } from './choice.js';
import { takeSold, unitsOnSale } from './making.js';

// GOODS carry TAGS (economy.jsonc), and production lines add PROPERTIES to what they make (the catalogue's 'adds'):
//   a bag of groceries   food + homeCooked             a meal   food + eatenOut, plus its kitchen's cuisine
//   a cup of coffee      coffee                        (from a café's coffee bar, a production line of its own)
// Each NEED in needs.jsonc counts units with its tag, of its good or with its property, each scaled by the quality's
// satisfaction q (config qualities), e.g. "3 portions a day", "1 meal out a day", "a coffee a day", "Asian food 2 a
// week". A need's value = weight × amount × curve(fill), where fill = (quality-weighted units got) ÷ amount, capped at
// 1, and curve(x) = (1 − e^(−c·x)) ÷ (1 − e^(−c)) flattens as the need fills (c = its curve; c ≈ 0 is a straight
// line). So the first of two portions is worth more than the second, and Poor Asian (q 0.6) beats no Asian.
// A need's amount is a rate, and what each person wants today is drawn from it in whole units (drawTodaysWants in
// needs.js): coffee 1.3 a day is 1 cup and a 30% chance of a 2nd, Asian food 2 a week a 2 ÷ 7 chance of a meal today.
// The planner plans, and today is scored, on today's draw; a weekly want missed today doesn't carry over.
//
// Words used below:
//   want, row     one entry of drawTodaysWants() (needs.js): {key, need, person, rowKey, on, strength, amount, rate},
//                 one person's need today (amount: today's whole units; rate: a day)
//   choice        an option bought for one person: what a unit of it adds goes to that person's rows only
//   option        one way to buy something today, from shopOptions(): a good at a quality, with the properties its
//                 maker added, from one place
//   slot need     the must-meet need an option fills a slot of: the first must-meet want it counts towards (hunger for
//                 groceries and meals); options with none are extras (coffee)
//   had           quality-weighted units already counted towards each row, by row key

/**
 * The must-meet need an option fills a slot of: the first must-meet need (in order) it counts towards.
 *
 * @param {object} option - an option, from shopOptions()
 * @param {Array<object>} wants - today's wants, from todaysWants() (in need order for each person)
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
 * The ways to buy things today: for each good households shop for, each quality and set of properties on sale, the
 * household's usual place (a production line: a café's kitchen for its meals, its coffee bar for its cups); and goods
 * the outside world sells (groceries), bought out of town (free to get to for now; Phase 2's walking makes it a walk
 * to the road out). May pick a new usual place.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @returns {Array<object>} the options with a price above 0. Each has key (also its usual place's key), good, quality,
 *   adds and addsKey (the properties its maker added), firm (the usual place's production line; null for out of
 *   town), price and q (satisfaction)
 */
export function shopOptions(town, household) {
  const options = [];
  for (const good of SHOP_GOODS) {
    // each quality and set of properties on sale, in the order the lines making them come
    const kinds = new Map();
    for (const line of linesMaking(town, good)) {
      const kindKey = line.quality + '|' + line.addsKey;
      if (!kinds.has(kindKey)) {
        kinds.set(kindKey, { quality: line.quality, adds: line.adds, addsKey: line.addsKey });
      }
    }
    for (const kind of kinds.values()) {
      const place = usualFirm(town, household, good, kind.quality, kind.addsKey);
      if (!place) {
        continue;
      }
      options.push({
        key: usualKey(good, kind.quality, kind.addsKey), good, quality: kind.quality, adds: kind.adds,
        addsKey: kind.addsKey, firm: place, price: place.price, q: satisfaction(kind.quality),
      });
    }
  }

  for (const good of SHOP_GOODS) {
    for (const quality of worldQualities('sells', good)) {
      options.push({
        key: 'outside:' + good + ':' + quality, good, quality, adds: {}, addsKey: '', firm: null,
        price: importPrice(town, good, quality), q: satisfaction(quality),
      });
    }
  }
  return options.filter(option => option.price > 0);
}

/**
 * The day's budget: enough to meet every person's must-meet wants in full the cheapest way (from options that count
 * its budgetFloor, if any is on sale: food cooked at home), plus a share of the income left after rent, utilities and
 * that, plus a little of savings. Never more than the cash in hand.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home (rent counts if it's rented)
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Array<object>} options - today's options, from shopOptions()
 * @param {Array<{good: string, amount: number}>} utilities - the utilities it buys each day, and how much of each
 * @returns {{total: number, basic: number, basicByPerson: Object<string, number>, fromIncome: number,
 *   fromSavings: number, fixed: number}} the budget and its parts; basic = the must-meet wants met the cheapest way
 *   (basicByPerson: each person's part of it, by person id); fixed = rent and utilities a day
 */
export function shoppingBudget(town, household, home, wants, options, utilities) {
  const shopping = SETTINGS.shopping;

  let utilitiesCost = 0;
  for (const utility of utilities) {
    utilitiesCost = utilitiesCost + town.svcPrice[utility.good] * utility.amount;
  }
  const rent = home.tenure === 'rent' ? home.price : 0;
  const fixed = rent + utilitiesCost;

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

  const fromIncome = shopping.budgetShareOfSpare * Math.max(0, household.incomeEMA - fixed - basic);
  const fromSavings = shopping.budgetShareOfSavings * Math.max(0, household.cash - shopping.savingsReserve);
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
 * Plans what a household buys today, for each of its people, by the greedy rule above.
 *
 * @param {Array<object>} wants - today's wants (rows, one per person and need), from todaysWants()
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
 * at $100 a day of income: one purse, one value of money), scaled by 100 ÷ its income, so a richer household upgrades
 * more readily and a poorer one less.
 *
 * @param {object} household - the household
 * @returns {number} want points per dollar
 */
export function moneyValueToday(household) {
  return household.traits.moneyValue * 100 / Math.max(SETTINGS.shopping.incomeFloor, household.incomeEMA || 0);
}

/**
 * The units of each must-meet row a household has still to buy at the start of the day: all of today's amount.
 *
 * @param {Array<object>} wants - today's wants, from todaysWants()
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

// A HOUSEHOLD'S SHOPPING THROUGH THE DAY. At the rollover the household plans its day as one (planShoppingDay: today's
// wants, options, budget and the plan), which gives each of its people the units planned for them, grouped into
// VISITS: each person's meals and cups at their place, and the household's groceries on one grocery run
// (plannedVisits). The traffic engine says when each visit happens (or, if no trip fits, the place's middle hour), and
// each visit is settled at the fast step it falls in (buyOnVisit), against what the place has made or holds at that
// minute. A place that can't serve them all turns them away ("sold out") and the household plans again, without that
// place, for what is still missing (counting the visits still to come as bought), and buys the new plan there and then,
// up to 3 plans a day as before. At the next rollover the day is scored (finishShoppingDay).

/**
 * Plans a household's shopping for the day: works out its people's wants, its options and budget, and plans with
 * planShopping(). Nothing is bought yet. Returns the day's BASKET: the plan, the units planned for each person (items,
 * each bought on a visit later in the day) and the tallies the day's purchases fill in.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home
 * @param {Array<{good: string, amount: number}>} utilities - the utilities it buys each day, and how much (for the budget)
 * @returns {object} the basket: day, wants, options (and optionsByKey), budget, moneyValue, plan (the first one),
 *   items ({person, key, units, done} for each person and option planned), places (where each person goes: grocery,
 *   meal and coffee lines by person id), and the day's tallies (had, counted, bought, outside, turnedAway,
 *   unitsBought, unavailable, mustMeetLeft, mustMeetGot, moneyLeft, plans)
 */
export function planShoppingDay(town, household, home, utilities) {
  const rates = todaysWants(town, household);
  const wants = drawTodaysWants(town, household, rates);
  const options = shopOptions(town, household);
  const budget = shoppingBudget(town, household, home, wants, options, utilities);
  const moneyValue = moneyValueToday(household);
  household.wantRates = rates;
  household.wantsToday = wants;

  const optionsByKey = {};
  for (const option of options) {
    optionsByKey[option.key] = option;
  }
  const mustMeetLeft = mustMeetAmounts(wants);
  const mustMeetGot = {};
  for (const rowKey in mustMeetLeft) {
    mustMeetGot[rowKey] = 0;
  }
  const rowsByPerson = {};
  for (const want of wants) {
    if (!rowsByPerson[want.person]) {
      rowsByPerson[want.person] = [];
    }
    rowsByPerson[want.person].push(want);
  }

  const plan = planShopping(wants, {}, options, mustMeetLeft, budget.total, moneyValue);
  const items = [];
  for (const personId of household.members) {
    const planned = plan.byPerson[personId] || {};
    for (const key in planned) {
      if (planned[key] > 1e-9) {
        items.push({ person: personId, key, units: planned[key], done: false });
      }
    }
  }

  return {
    day: town.day, wants, options, optionsByKey, budget, moneyValue, plan, items, rowsByPerson,
    places: placesOf(household, items, optionsByKey),
    had: {}, counted: {}, bought: [], outside: { units: 0, level: 0 }, turnedAway: {}, unitsBought: {},
    unavailable: {}, mustMeetLeft, mustMeetGot, moneyLeft: budget.total, plans: 1,
  };
}

/**
 * Where a household's people go today, from the units planned for them: the household's grocery (the grocery line it
 * plans to buy most from; one adult does the run) and each person's meal place and coffee bar (the line they plan to
 * buy most of each from).
 *
 * @param {object} household - the household
 * @param {Array<object>} items - the basket's items
 * @param {Object<string, object>} optionsByKey - today's options, by key
 * @returns {{grocery: string|null, meal: Object<string, string>, coffee: Object<string, string>}} line ids (meal and
 *   coffee by person id)
 */
function placesOf(household, items, optionsByKey) {
  const places = { grocery: mostUnitsAt(items, optionsByKey, 'groceries', null), meal: {}, coffee: {} };
  for (const personId of household.members) {
    const meal = mostUnitsAt(items, optionsByKey, 'meals', personId);
    if (meal) {
      places.meal[personId] = meal;
    }
    const coffee = mostUnitsAt(items, optionsByKey, 'coffee', personId);
    if (coffee) {
      places.coffee[personId] = coffee;
    }
  }
  return places;
}

/**
 * The line most units of a good are planned from (in town, not out of town), for one person or the whole household.
 *
 * @param {Array<object>} items - the basket's items
 * @param {Object<string, object>} optionsByKey - today's options, by key
 * @param {string} good - e.g. 'meals'
 * @param {string|null} personId - whose items to count, or null for everyone's
 * @returns {string|null} the line's id, or null if none is planned in town (ties: the first planned)
 */
function mostUnitsAt(items, optionsByKey, good, personId) {
  const unitsByLine = new Map();
  for (const item of items) {
    const option = optionsByKey[item.key];
    if (option.good !== good || !option.firm) continue;
    if (personId && item.person !== personId) continue;
    unitsByLine.set(option.firm.id, (unitsByLine.get(option.firm.id) || 0) + item.units);
  }
  let best = null;
  let bestUnits = 0;
  for (const [lineId, units] of unitsByLine) {
    if (units > bestUnits) {
      best = lineId;
      bestUnits = units;
    }
  }
  return best;
}

/**
 * Counts units bought for one person towards each of their rows they fill, quality-weighted in the basket's 'had'
 * and plain in 'counted', and towards their must-meet need if the option fills one.
 *
 * @param {object} basket - the household's basket
 * @param {object} option - what was bought
 * @param {string} person - the id of the person it was bought for
 * @param {number} units - how many units
 * @returns {void}
 */
function countPurchase(basket, option, person, units) {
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
 * Hands out the units got of an option to the people they were planned for, in the plan's order (round-robin), until
 * they run out; only to the people given, if any.
 *
 * @param {object} basket - the household's basket
 * @param {object} plan - the plan they were bought for, from planShopping()
 * @param {object} option - what was bought
 * @param {number} units - how many units were got
 * @param {Set<string>|null} forPeople - the ids of the people they were bought for, or null for anyone in the plan
 * @returns {void}
 */
function handOut(basket, plan, option, units, forPeople) {
  basket.unitsBought[option.key] = (basket.unitsBought[option.key] || 0) + units;
  let unitsLeft = units;
  for (const entry of plan.handOut) {
    if (unitsLeft <= 1e-9) {
      break;
    }
    if (entry.optionKey !== option.key || (forPeople && !forPeople.has(entry.person))) {
      continue;
    }
    const given = Math.min(entry.units, unitsLeft);
    countPurchase(basket, option, entry.person, given);
    unitsLeft -= given;
  }
}

/**
 * Buys whole units of one option at a moment: out of town as many as the cash buys, or from its places
 * (buyFromPlaces). Records what was bought and what it cost.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household buying
 * @param {object} basket - its basket
 * @param {object} option - what to buy
 * @param {number} wanted - how many units
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} the units got
 */
function buyOption(town, household, basket, option, wanted, clock) {
  const cashBefore = household.cash;
  let units = 0;
  if (!option.firm) {
    units = Math.min(wanted, wholeUnitsFor(Math.max(0, household.cash), option.price));
    trade(town, 'world', household.id, option.good, units, option.price, option.quality);
    basket.outside.units += units;
    basket.outside.level += units * option.q;
    if (units > 1e-6) {
      basket.bought.push({ id: 'world', good: option.good, quality: option.quality, units });
    }
  } else {
    const purchase = buyFromPlaces(town, household, option, wanted, household.cash, clock);
    units = purchase.bought;
    basket.bought.push(...purchase.from);
    if (purchase.turned) {
      basket.turnedAway[option.key] = true;
    }
  }
  basket.moneyLeft -= cashBefore - household.cash;
  return units;
}

/**
 * Settles one visit: buys what is planned there (each option, all its planned units, from the place at that
 * minute), hands the units out to the people they were for, and when a place couldn't serve them all, plans again
 * for what's still missing (replanAfterShortfall).
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} visit - the visit, from plannedVisits(): its items and minute
 * @returns {void}
 */
export function buyOnVisit(town, household, visit) {
  const basket = household.basket;
  if (!basket || basket.day !== town.day || household.gone) {
    return;
  }
  // each option planned at this visit, all its units together (a grocery run buys for everyone at once)
  const byKey = new Map();
  for (const item of visit.items) {
    if (item.done) continue;
    item.done = true;
    if (!byKey.has(item.key)) {
      byKey.set(item.key, { units: 0, people: new Set() });
    }
    const entry = byKey.get(item.key);
    entry.units += item.units;
    entry.people.add(item.person);
  }
  let missing = false;
  for (const [key, entry] of byKey) {
    const option = basket.optionsByKey[key];
    const got = buyOption(town, household, basket, option, entry.units, visit.minute);
    if (got > 1e-9) {
      handOut(basket, basket.plan, option, got, entry.people);
    }
    if (got < entry.units - 1e-6) {
      basket.unavailable[key] = true;
      missing = true;
    }
  }
  if (missing) {
    replanAfterShortfall(town, household, basket, visit.minute);
  }
}

/**
 * After a place couldn't serve everything planned, the household plans again, as it always has (up to 3 plans a day):
 * without the places that fell short, with the money left, for the must-meet units still missing, counting the visits
 * still to come as bought. It buys the new plan there and then (from places open at that minute), and plans again if
 * that falls short too. Nothing is replanned once every must-meet unit is bought or on its way.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} basket - its basket
 * @param {number} clock - the moment, as a clock reading
 * @returns {void}
 */
function replanAfterShortfall(town, household, basket, clock) {
  let missing = true;
  while (missing && basket.plans < 3 && basket.moneyLeft > 1e-6) {
    const coming = stillToCome(basket);
    const covered = Object.keys(coming.mustMeetLeft).every(rowKey => coming.mustMeetLeft[rowKey] <= 1e-6);
    if (covered) {
      return;
    }
    const available = basket.options.filter(option => !basket.unavailable[option.key]);
    const budget = basket.moneyLeft - coming.cost;
    const plan = planShopping(basket.wants, coming.had, available, coming.mustMeetLeft, budget, basket.moneyValue);
    basket.plans++;
    missing = false;
    for (const option of available) {
      const wanted = plan.units[option.key] || 0;
      if (wanted <= 1e-6) {
        continue;
      }
      const got = buyOption(town, household, basket, option, wanted, clock);
      if (got > 1e-9) {
        handOut(basket, plan, option, got, null);
      }
      if (got < wanted - 1e-6) {
        basket.unavailable[option.key] = true;
        missing = true;
      }
    }
  }
}

/**
 * What the basket will have once the visits still to come are bought as planned: 'had' and the must-meet units
 * still to buy, counting those visits' units, and what they will cost at today's prices.
 *
 * @param {object} basket - the household's basket
 * @returns {{had: Object<string, number>, mustMeetLeft: Object<string, number>, cost: number}} the figures
 */
function stillToCome(basket) {
  const had = { ...basket.had };
  const mustMeetLeft = { ...basket.mustMeetLeft };
  let cost = 0;
  for (const item of basket.items) {
    if (item.done) continue;
    const option = basket.optionsByKey[item.key];
    cost += item.units * option.price;
    for (const want of basket.rowsByPerson[item.person] || []) {
      const tag = countsTowards(option, want.need);
      if (tag) {
        had[want.rowKey] = (had[want.rowKey] || 0) + item.units * option.q * tag;
      }
    }
    const slotNeed = slotNeedOf(option, basket.wants);
    if (slotNeed) {
      const rowKey = wantRowKey(item.person, slotNeed);
      if (rowKey in mustMeetLeft) {
        mustMeetLeft[rowKey] -= item.units;
      }
    }
  }
  return { had, mustMeetLeft, cost };
}

/**
 * The end of a household's shopping day (at the rollover): updates how often its usual places turned it away, the
 * place it used most for each good, how strongly each person wants each thing, and scores the day. Visits that never
 * happened (none should) are dropped.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @returns {object} today's scored rows from scoreWants() (wants), plus mustMeetGot (units bought towards each
 *   must-meet row, by row key), wentWithout ({person, need, got, amount, why} for each person short of a must-meet
 *   need), budget, plan (the first one), bought, outside (units and quality-weighted level bought out of town) and
 *   units (bought, by option key)
 */
export function finishShoppingDay(town, household) {
  const basket = household.basket;
  const wants = basket.wants;

  // how often each usual place has turned them away lately (a running average)
  for (const key in household.usual) {
    const turnedAwayToday = basket.turnedAway[key] ? 1 : 0;
    household.away[key] = (household.away[key] || 0) + (turnedAwayToday - (household.away[key] || 0)) / 10;
  }

  // the place used most today for each good (by production line id)
  household.usedMost = {};
  for (const good of SHOP_GOODS) {
    const unitsByLine = {};
    for (const purchase of basket.bought) {
      if (purchase.id !== 'world' && purchase.good === good) {
        unitsByLine[purchase.id] = (unitsByLine[purchase.id] || 0) + purchase.units;
      }
    }
    const mostUsed = Object.entries(unitsByLine).sort((a, b) => b[1] - a[1])[0];
    household.usedMost[good] = mostUsed ? mostUsed[0] : null;
  }

  // exposure: every unit a person tries strengthens that want of theirs (up to 1)
  for (const want of wants) {
    const person = town.byId[want.person];
    const today = basket.had[want.rowKey] || 0;
    if (want.need.unlock && today > 1e-9) {
      const strengthBefore = person.strength[want.key] ?? EXPOSURE.start;
      const gained = EXPOSURE.perUnit * today / Math.max(1e-9, satisfaction('standard'));
      person.strength[want.key] = Math.min(1, strengthBefore + gained);
    }
  }

  const scored = scoreWants(town, wants, basket.had, basket.counted, basket.options, basket.turnedAway);
  return {
    wants: scored,
    mustMeetGot: basket.mustMeetGot,
    wentWithout: wentWithoutOf(wants, basket.mustMeetGot, scored),
    budget: basket.budget, plan: basket.plan, bought: basket.bought, outside: basket.outside, units: basket.unitsBought,
  };
}

/**
 * Who went without part of a must-meet need today, and why: one entry for each person short of one (with less than
 * 95% of it, the same line as the ✗ in the household panel), in the order the rows come.
 *
 * @param {Array<object>} wants - today's rows, from todaysWants()
 * @param {Object<string, number>} mustMeetGot - units bought towards each must-meet row, by row key
 * @param {Array<object>} scored - today's scored rows, from scoreWants() (their why)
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
 * Today's points, row by row (each person's needs), for wellbeing and the household panel: got, amount, ✓/✗ and the
 * one-line why not.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} wants - today's rows, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units counted towards each row, by row key
 * @param {Object<string, number>} counted - units counted towards each row whatever their quality, by row key
 * @param {Array<object>} options - today's options, from shopOptions()
 * @param {Object<string, boolean>} turnedAway - option keys whose usual place turned them away today
 * @returns {Array<object>} one entry per row, in order: key (the need's), person (the person's id), rowKey, label,
 *   level, per, feeds, buying, on, strength, unlocked, amount (today's draw), rate (a day), got, n, quality, points,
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
 * Buys an option, in whole units, from the usual place for its kind first, then the most appealing others of the same
 * kind, each with what it has on sale at that moment (unitsOnSale: open, and what it has made or holds). Each place is
 * a production line. Records when the usual place had to turn them away (as unmet demand on that line).
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household buying
 * @param {object} option - what to buy, from shopOptions(); option.firm is the usual place
 * @param {number} units - how many units to buy
 * @param {number} maxSpend - the most to spend (never more than the household's cash)
 * @param {number} clock - the moment of the purchase, as a clock reading
 * @returns {{bought: number, from: Array<object>, turned: boolean}} the units bought, one {id, good, quality, units}
 *   per place bought from (id: its line's), and whether the usual place turned them away
 */
export function buyFromPlaces(town, household, option, units, maxSpend, clock) {
  const usualPlace = option.firm;
  const optionSatisfaction = option.q;

  /**
   * Sort order: the usual place first, then the most appealing to this household.
   *
   * @param {ProductionLine} a - a place's production line
   * @param {ProductionLine} b - another
   * @returns {number} negative if a comes first
   */
  function usualThenMostAppealing(a, b) {
    const usualFirst = Number(b === usualPlace) - Number(a === usualPlace);
    if (usualFirst) {
      return usualFirst;
    }
    return appeal(town, household, b, optionSatisfaction) - appeal(town, household, a, optionSatisfaction);
  }

  const places = linesMaking(town, option.good)
    .filter(place => sameKind(place, option.quality, option.addsKey))
    .sort(usualThenMostAppealing);

  let unitsLeft = units;
  let cash = Math.max(0, Math.min(maxSpend, household.cash));
  let turned = false;
  const from = [];
  for (const place of places) {
    if (unitsLeft <= 1e-6 || cash <= 1e-6) {
      break;
    }
    // whole units only: as many as the money buys, and as many whole ones as the place has on sale now
    const affordable = Math.min(unitsLeft, wholeUnitsFor(cash, place.price));
    const onSale = unitsOnSale(town, place, clock);
    if (place === usualPlace && onSale < affordable - 1e-6) {
      turned = true;
      place.unmetT += affordable - onSale;
    }
    const canBuy = Math.min(affordable, onSale);
    if (canBuy > 0) {
      unitsLeft -= canBuy;
      cash -= sell(town, place, household.id, option.good, canBuy, place.price, place.quality);
      takeSold(place, canBuy);
      from.push({ id: place.id, good: option.good, quality: place.quality, units: canBuy });
    }
  }
  return { bought: units - unitsLeft, from, turned };
}
