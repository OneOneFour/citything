// shopping.js: What households buy day to day (food, coffee: every need met in shops, see needs.js): the options on
// sale, the budget, the value-per-dollar planner, shopping, and today's points need by need.

import { SETTINGS, satisfaction } from '../core/config.js';
import {
  EXPOSURE, SHOP_GOODS, countsTowards, curveOf, matchesCounts, needPoints, todaysWants,
} from './needs.js';
import { worldQualities, importPrice } from './market.js';
import { linesMaking } from '../core/queries.js';
import { sell, trade } from '../core/ledger.js';
import { appeal, sameKind, usualFirm, usualKey } from './choice.js';
import { buyService } from './production.js';

// GOODS carry TAGS (economy.jsonc), and production lines add PROPERTIES to what they make (the catalogue's 'adds'):
//   a bag of groceries   food + homeCooked             a meal   food + eatenOut, plus its kitchen's cuisine
//   a cup of coffee      coffee                        (from a café's coffee bar, a production line of its own)
// Each NEED in needs.jsonc counts units with its tag, of its good or with its property, each scaled by the quality's
// satisfaction q (config qualities), e.g. "3 portions a day", "1 meal out a day", "a coffee a day", "Asian food 2 a
// week". A need's value = weight × amount × curve(fill), where fill = (quality-weighted units got) ÷ amount, capped at
// 1, and curve(x) = (1 − e^(−c·x)) ÷ (1 − e^(−c)) flattens as the need fills (c = its curve; c ≈ 0 is a straight
// line). So the first Asian meal of the week is worth more than the third, and Poor Asian (q 0.6) beats no Asian.
// Weekly needs count the last 7 days (h.recent). Daily points = value ÷ the period's days.
//
// Words used below:
//   want          one entry of todaysWants() (needs.js): {key, need, on, strength, amount}
//   option        one way to buy something today, from shopOptions(): a good at a quality, with the properties its
//                 maker added, from one place
//   slot need     the must-meet need an option fills a slot of: the first must-meet want it counts towards (hunger for
//                 groceries and meals); options with none are extras (coffee)
//   had           quality-weighted units already counted towards each want, by want key

/**
 * The must-meet want an option fills a slot of: the first must-meet want (in order) it counts towards.
 *
 * @param {object} option - an option, from shopOptions()
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @returns {string|null} the want's key, or null for an extra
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
 * the outside world sells (groceries), bought out of town (plus one trip). May pick a new usual place.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @returns {Array<object>} the options with a price above 0. Each has key (also its usual place's key), good, quality,
 *   adds and addsKey (the properties its maker added), firm (the usual place's production line; null for out of
 *   town), price, q (satisfaction) and trip (the fare, if it needs one)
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
        addsKey: kind.addsKey, firm: place, price: place.price, q: satisfaction(kind.quality), trip: 0,
      });
    }
  }

  const tripGood = SETTINGS.shopping.tripOutOfTown;
  if (town.avail[tripGood] > 0.5) {
    for (const good of SHOP_GOODS) {
      for (const quality of worldQualities('sells', good)) {
        options.push({
          key: 'outside:' + good + ':' + quality, good, quality, adds: {}, addsKey: '', firm: null,
          price: importPrice(town, good, quality), q: satisfaction(quality),
          trip: town.svcPrice[tripGood] * town.avail[tripGood],
        });
      }
    }
  }
  return options.filter(option => option.price > 0);
}

/**
 * The day's budget: enough to meet every must-meet want in full the cheapest way (from options that count its
 * budgetFloor, if any is on sale: food cooked at home), plus a share of the income left after rent, utilities and
 * that, plus a little of savings. Never more than the cash in hand.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home (rent counts if it's rented)
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Array<object>} options - today's options, from shopOptions()
 * @param {Array<{good: string, amount: number}>} utilities - the utilities it buys each day, and how much of each
 * @returns {{total: number, basic: number, fromIncome: number, fromSavings: number, fixed: number}} the budget and
 *   its parts; basic = the must-meet wants met the cheapest way; fixed = rent and utilities a day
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
  for (const want of wants) {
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
      basic += Math.min(...pool.map(option => want.amount * option.price + option.trip));
    }
  }

  const fromIncome = shopping.budgetShareOfSpare * Math.max(0, household.incomeEMA - fixed - basic);
  const fromSavings = shopping.budgetShareOfSavings * Math.max(0, household.cash - shopping.savingsReserve);
  const total = Math.min(Math.max(0, household.cash), basic + fromIncome + fromSavings);
  return { total, basic, fromIncome, fromSavings, fixed };
}

// THE PLANNER. One greedy rule across every want:
//   1. fill every must-meet want in full (each slot, one unit of it, with whatever adds the most value per dollar;
//      nobody skips a portion to save money);
//   2. then make the single change (swap one slot's option for another that fills the same want, or add or drop one
//      unit of an extra) with the most value per extra dollar, as long as that beats the household's value of money
//      (moneyValueToday) and the budget allows; changes that save money are made when the money saved is worth more
//      to them than the value lost. Repeat until nothing pays.
// A trip out of town is paid once, if anything is bought outside.
// (Internally each option is a vector of what one unit adds to each want, so a change is costed want by want.)

/**
 * Plans what a household buys today, by the greedy rule above.
 *
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units already counted towards each want, by want key
 * @param {Array<object>} options - the options to choose from, from shopOptions()
 * @param {Object<string, number>} mustMeetLeft - units still to buy of each must-meet want, by want key
 * @param {number} budget - the most it may cost, trip included
 * @param {number} moneyValue - the least value an extra dollar must buy (from moneyValueToday())
 * @returns {{units: Object<string, number>, cost: number, value: number}} units of each option by option key, what
 *   they cost (trip included), and the value of the plan in want points (counting 'had')
 */
export function planShopping(wants, had, options, mustMeetLeft, budget, moneyValue) {
  const activeWants = wants.filter(want => want.amount > 1e-9);
  const wantCount = activeWants.length;

  // what one unit of each option adds to each active want (quality-weighted), by option index then want index
  const addsPerUnit = options.map(option => activeWants.map(want => option.q * countsTowards(option, want.need)));

  // the plan so far: quality-weighted units got towards each want, units of each option, and the money spent
  const gotPerWant = activeWants.map(want => had[want.key] || 0);
  const unitsPerOption = options.map(() => 0);
  let moneySpent = 0;

  // the options that fill a slot of each must-meet want (by want key), and the extras
  const slotOptions = {};
  const extraOptions = [];
  options.forEach(function (option, i) {
    const slotNeed = slotNeedOf(option, wants);
    if (slotNeed) {
      if (!slotOptions[slotNeed]) {
        slotOptions[slotNeed] = [];
      }
      slotOptions[slotNeed].push(i);
    } else {
      extraOptions.push(i);
    }
  });

  /**
   * The value of a fill of the active wants: over each, weight × amount × curve(fill).
   *
   * @param {Array<number>} got - quality-weighted units got towards each active want, by want index
   * @returns {number} the value, in want points
   */
  function totalValue(got) {
    let value = 0;
    for (let i = 0; i < wantCount; i++) {
      const want = activeWants[i];
      value += want.need.weight * want.amount * curveOf(want.need.curve, got[i] / want.amount);
    }
    return value;
  }

  /**
   * The trip out of town the plan needs: the dearest fare among the options it buys any of (0 if none).
   *
   * @returns {number} the fare
   */
  function tripCost() {
    let fare = 0;
    options.forEach(function (option, i) {
      if (unitsPerOption[i] > 1e-9 && option.trip) {
        fare = Math.max(fare, option.trip);
      }
    });
    return fare;
  }

  /**
   * What the plan costs so far, trip included.
   *
   * @returns {number} the cost
   */
  function totalCost() {
    return moneySpent + tripCost();
  }

  /**
   * Adds units of an option to the plan (or takes them away, with negative units), with their cost and what they
   * give each want. Trials undo themselves by adding the same units back negated, in reverse order.
   *
   * @param {number} optionIndex - which option, by index in options
   * @param {number} units - how many units to add (negative to remove)
   * @returns {void}
   */
  function addUnits(optionIndex, units) {
    unitsPerOption[optionIndex] += units;
    moneySpent += units * options[optionIndex].price;
    for (let k = 0; k < wantCount; k++) {
      gotPerWant[k] += units * addsPerUnit[optionIndex][k];
    }
  }

  /**
   * Step 1's choice: the option for a slot that adds the most value per dollar, within budget.
   *
   * @param {Array<number>} candidates - the options that can fill the slot, by index
   * @param {number} units - the size of the slot (1, or what's left of the last one)
   * @param {number} valueBefore - the plan's value before it
   * @param {number} costBefore - the plan's cost before it
   * @returns {number} the option's index, or -1 if none is affordable
   */
  function bestToAdd(candidates, units, valueBefore, costBefore) {
    let best = -1;
    let bestValuePerDollar = -Infinity;
    for (const i of candidates) {
      addUnits(i, units);
      const valueGained = totalValue(gotPerWant) - valueBefore;
      const extraCost = totalCost() - costBefore;
      addUnits(i, -units);
      if (costBefore + extraCost > budget + 1e-9) {
        continue;
      }
      const valuePerDollar = valueGained / Math.max(1e-9, extraCost);
      if (valuePerDollar > bestValuePerDollar) {
        bestValuePerDollar = valuePerDollar;
        best = i;
      }
    }
    return best;
  }

  /**
   * When no whole slot is affordable: the cheapest option for it (price plus fare), and as much of it as the money
   * left buys.
   *
   * @param {Array<number>} candidates - the options that can fill the slot, by index
   * @param {number} units - the size of the slot wanted
   * @param {number} costBefore - the plan's cost so far
   * @returns {{optionIndex: number, units: number}} the option and how many units of it the money buys (up to units)
   */
  function cheapestAffordablePart(candidates, units, costBefore) {
    const byPrice = [...candidates].sort(function (a, b) {
      return options[a].price + options[a].trip - options[b].price - options[b].trip;
    });
    const cheapest = byPrice[0];
    // would buying any of it add a trip? (try a tiny amount, then take it back)
    const tripBefore = tripCost();
    unitsPerOption[cheapest] += 1e-12;
    const extraTrip = tripCost() - tripBefore;
    unitsPerOption[cheapest] -= 1e-12;
    const affordable = Math.min(units, Math.max(0, budget - costBefore - extraTrip) / options[cheapest].price);
    return { optionIndex: cheapest, units: affordable };
  }

  // 1. fill the must-meet wants, in order. Each slot is one unit (or part of one), the want it fills and the option
  //    filling it.
  const slots = [];
  for (const want of wants) {
    const candidates = slotOptions[want.key];
    if (!want.need.mustMeet || !candidates) {
      continue;
    }
    let unitsLeft = mustMeetLeft[want.key] || 0;
    while (unitsLeft > 1e-6 && candidates.length) {
      const units = Math.min(1, unitsLeft);
      const valueBefore = totalValue(gotPerWant);
      const costBefore = totalCost();
      const best = bestToAdd(candidates, units, valueBefore, costBefore);
      if (best < 0) {
        // can't afford a whole one: as much of the cheapest as the money left buys
        const part = cheapestAffordablePart(candidates, units, costBefore);
        if (part.units > 1e-6) {
          addUnits(part.optionIndex, part.units);
          slots.push({ optionIndex: part.optionIndex, units: part.units, candidates });
        }
        break;
      }
      addUnits(best, units);
      slots.push({ optionIndex: best, units, candidates });
      unitsLeft -= units;
    }
  }

  // 2. improve, one change at a time. A change is a list of steps ({optionIndex, units}) made in order.

  /**
   * Makes a change's steps, in order.
   *
   * @param {Array<{optionIndex: number, units: number}>} steps - the change
   * @returns {void}
   */
  function makeSteps(steps) {
    for (const step of steps) {
      addUnits(step.optionIndex, step.units);
    }
  }

  /**
   * Undoes a change's steps: each one negated, last first.
   *
   * @param {Array<{optionIndex: number, units: number}>} steps - the change
   * @returns {void}
   */
  function undoSteps(steps) {
    for (let i = steps.length - 1; i >= 0; i--) {
      addUnits(steps[i].optionIndex, -steps[i].units);
    }
  }

  /**
   * How good a change would be, trying it and undoing it. Free or money-saving changes rank first (by their net
   * gain), then the rest by value per extra dollar.
   *
   * @param {Array<{optionIndex: number, units: number}>} steps - the change
   * @param {number} valueBefore - the plan's value before it
   * @param {number} costBefore - the plan's cost before it
   * @returns {number|null} its score, or null if it's over budget or not worth the money
   */
  function scoreChange(steps, valueBefore, costBefore) {
    makeSteps(steps);
    const valueGained = totalValue(gotPerWant) - valueBefore;
    const extraCost = totalCost() - costBefore;
    undoSteps(steps);
    const netGain = valueGained - moneyValue * extraCost;
    if (costBefore + extraCost > budget + 1e-9 || netGain <= 1e-9) {
      return null;
    }
    if (extraCost <= 1e-9) {
      return 1e9 + netGain;
    }
    return valueGained / extraCost;
  }

  for (let round = 0; round < 4 * slots.length + 8; round++) {
    const valueBefore = totalValue(gotPerWant);
    const costBefore = totalCost();
    let bestChange = null;
    let bestScore = -Infinity;

    /**
     * Tries a change and keeps it as this round's best if it scores higher than any so far.
     *
     * @param {{steps: Array<{optionIndex: number, units: number}>, slot?: object, newOption?: number}} change - the
     *   steps, and for a swap the slot and the option it moves to
     * @returns {void}
     */
    function consider(change) {
      const score = scoreChange(change.steps, valueBefore, costBefore);
      if (score !== null && score > bestScore) {
        bestScore = score;
        bestChange = change;
      }
    }

    // swap a slot's option for another that fills the same want
    for (const slot of slots) {
      for (const other of slot.candidates) {
        if (other === slot.optionIndex) {
          continue;
        }
        consider({
          steps: [{ optionIndex: slot.optionIndex, units: -slot.units }, { optionIndex: other, units: slot.units }],
          slot,
          newOption: other,
        });
      }
    }
    // add a unit of an extra (a cup), or drop one
    for (const extra of extraOptions) {
      consider({ steps: [{ optionIndex: extra, units: 1 }] });
      if (unitsPerOption[extra] >= 1 - 1e-9) {
        consider({ steps: [{ optionIndex: extra, units: -1 }] });
      }
    }

    if (!bestChange) {
      break;
    }
    makeSteps(bestChange.steps);
    if (bestChange.slot) {
      bestChange.slot.optionIndex = bestChange.newOption;
    }
  }

  const units = {};
  options.forEach(function (option, i) {
    if (unitsPerOption[i] > 1e-9) {
      units[option.key] = (units[option.key] || 0) + unitsPerOption[i];
    }
  });
  return { units, cost: totalCost(), value: totalValue(gotPerWant) };
}

/**
 * The least value an extra dollar must buy for this household to pay it: its moneyValue trait (at $100 a day of
 * income), scaled by 100 ÷ its income, so a richer household upgrades more readily and a poorer one less.
 *
 * @param {object} household - the household
 * @returns {number} want points per dollar
 */
export function moneyValueToday(household) {
  return household.traits.moneyValue * 100 / Math.max(SETTINGS.shopping.incomeFloor, household.incomeEMA || 0);
}

/**
 * The units of each must-meet want a household has still to buy at the start of the day: all of today's amount.
 *
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @returns {Object<string, number>} units, by want key (must-meet wants only)
 */
export function mustMeetAmounts(wants) {
  const amounts = {};
  for (const want of wants) {
    if (want.need.mustMeet) {
      amounts[want.key] = want.amount;
    }
  }
  return amounts;
}

/**
 * What counts already towards each want before today's shopping: the last 6 days, quality-weighted, for weekly
 * wants (daily wants start from nothing).
 *
 * @param {object} household - the household
 * @param {Array<object>} wants - the wants to count, from todaysWants()
 * @returns {Object<string, number>} quality-weighted units, by want key (weekly wants only)
 */
export function weightedUnitsBefore(household, wants) {
  const had = {};
  for (const want of wants) {
    if (want.need.per === 'week') {
      had[want.key] = (household.recent[want.key] || []).reduce((total, units) => total + units, 0);
    }
  }
  return had;
}

/**
 * The same as weightedUnitsBefore(), counting units whatever their quality (for ✓/✗ and for unlocking: a want is met
 * when enough units were had).
 *
 * @param {object} household - the household
 * @param {Array<object>} wants - the wants to count, from todaysWants()
 * @returns {Object<string, number>} units, by want key (weekly wants only)
 */
export function unitsBefore(household, wants) {
  const counts = {};
  const recentCounts = household.recentN || {};
  for (const want of wants) {
    if (want.need.per === 'week') {
      counts[want.key] = (recentCounts[want.key] || []).reduce((total, units) => total + units, 0);
    }
  }
  return counts;
}

/**
 * A household's shopping for the day: works out its wants, options and budget, plans with planShopping() and shops.
 * If a place runs out (or the trip out of town can't be had), it plans again without it, up to 3 rounds. Then it
 * updates how often its usual places turned it away, the place it used most for each good (for the map), how
 * strongly it wants each thing, and its weekly record.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home
 * @param {Object<string, number>} room - what each line selling to households can still serve today, by line id (used up here)
 * @param {Array<{good: string, amount: number}>} utilities - the utilities it buys each day, and how much (for the budget)
 * @returns {object} today's scored wants from scoreWants(), plus mustMeetGot (units bought towards each must-meet
 *   want), budget, plan (the first one), bought, outside (units and quality-weighted level bought out of town) and
 *   units (bought, by option key)
 */
export function shop(town, household, home, room, utilities) {
  const wants = todaysWants(town, household);
  const options = shopOptions(town, household);
  const budget = shoppingBudget(town, household, home, wants, options, utilities);
  const moneyValue = moneyValueToday(household);
  household.wantsToday = wants;

  const had = weightedUnitsBefore(household, wants);
  const counted = unitsBefore(household, wants);
  const bought = [];                          // {id, good, quality, units} per purchase
  const outside = { units: 0, level: 0 };
  const turnedAway = {};                      // option keys (= usual place keys) whose usual place turned them away
  const unitsBought = {};                     // by option key
  const unavailable = new Set();              // option keys to leave out of the next plan
  const mustMeetLeft = mustMeetAmounts(wants);
  const mustMeetGot = {};
  for (const key in mustMeetLeft) {
    mustMeetGot[key] = 0;
  }
  let moneyLeft = budget.total;
  let firstPlan = null;
  const tripOption = options.find(option => option.trip > 0);
  let fareToPay = tripOption ? tripOption.trip : 0;   // 0 once the trip is paid (or if there's none)

  /**
   * Counts units bought towards every want they fill, quality-weighted in 'had' and plain in 'counted'.
   *
   * @param {object} option - what was bought
   * @param {number} units - how many units
   * @returns {void}
   */
  function countPurchase(option, units) {
    unitsBought[option.key] = (unitsBought[option.key] || 0) + units;
    for (const want of wants) {
      const tag = countsTowards(option, want.need);
      if (tag) {
        had[want.key] = (had[want.key] || 0) + units * option.q * tag;
        counted[want.key] = (counted[want.key] || 0) + units * tag;
      }
    }
  }

  /**
   * Whether every must-meet want has been bought in full.
   *
   * @returns {boolean} true when nothing must-meet is left
   */
  function allMustMeetBought() {
    return Object.values(mustMeetLeft).every(units => units <= 1e-6);
  }

  for (let round = 0; round < 3 && moneyLeft > 1e-6; round++) {
    // once the trip is paid, buying outside costs no more fare
    const available = options.filter(option => !unavailable.has(option.key)).map(function (option) {
      if (fareToPay > 0 || !option.trip) {
        return option;
      }
      return { ...option, trip: 0 };
    });
    const plan = planShopping(wants, had, available, mustMeetLeft, moneyLeft, moneyValue);
    if (!firstPlan) {
      firstPlan = plan;
    }

    let missing = false;
    for (const option of available) {
      const wanted = plan.units[option.key] || 0;
      if (wanted <= 1e-6) {
        continue;
      }
      const cashBefore = household.cash;
      let units = 0;
      if (!option.firm) {
        // out of town: make the trip once, then buy
        if (fareToPay > 0) {
          if (buyService(town, household.id, SETTINGS.shopping.tripOutOfTown, 1).units > 0.5) {
            fareToPay = 0;
          } else {
            for (const other of options) {
              if (!other.firm) {
                unavailable.add(other.key);
              }
            }
            missing = true;
            continue;
          }
        }
        units = Math.min(wanted, Math.max(0, household.cash) / option.price);
        trade(town, 'world', household.id, option.good, units, option.price, option.quality);
        outside.units += units;
        outside.level += units * option.q;
        if (units > 1e-6) {
          bought.push({ id: 'world', good: option.good, quality: option.quality, units });
        }
      } else {
        const purchase = buyFromPlaces(town, household, option, wanted, moneyLeft, room);
        units = purchase.bought;
        bought.push(...purchase.from);
        if (purchase.turned) {
          turnedAway[option.key] = true;
        }
      }

      if (units > 1e-9) {
        countPurchase(option, units);
      }
      const slotNeed = slotNeedOf(option, wants);
      if (slotNeed) {
        mustMeetGot[slotNeed] += units;
        mustMeetLeft[slotNeed] -= units;
      }
      moneyLeft -= cashBefore - household.cash;
      if (units < wanted - 1e-6) {
        unavailable.add(option.key);
        missing = true;
      }
    }
    if (!missing || allMustMeetBought()) {
      break;
    }
  }

  // how often each usual place has turned them away lately (a running average)
  for (const key in household.usual) {
    const turnedAwayToday = turnedAway[key] ? 1 : 0;
    household.away[key] = (household.away[key] || 0) + (turnedAwayToday - (household.away[key] || 0)) / 10;
  }

  // the place used most today for each good (by production line id), for the map
  household.usedMost = {};
  for (const good of SHOP_GOODS) {
    const unitsByLine = {};
    for (const purchase of bought) {
      if (purchase.id !== 'world' && purchase.good === good) {
        unitsByLine[purchase.id] = (unitsByLine[purchase.id] || 0) + purchase.units;
      }
    }
    const mostUsed = Object.entries(unitsByLine).sort((a, b) => b[1] - a[1])[0];
    household.usedMost[good] = mostUsed ? mostUsed[0] : null;
  }

  // exposure: every unit tried strengthens that want (up to 1); and today's units join the weekly window
  for (const want of wants) {
    const isWeekly = want.need.per === 'week';
    let hadEarlier = 0;
    if (isWeekly) {
      hadEarlier = weightedUnitsBefore(household, [want])[want.key] || 0;
    }
    const today = (had[want.key] || 0) - hadEarlier;

    if (want.need.unlock && today > 1e-9) {
      const strengthBefore = household.strength[want.key] ?? EXPOSURE.start;
      const gained = EXPOSURE.perUnit * today / Math.max(1e-9, satisfaction('standard'));
      household.strength[want.key] = Math.min(1, strengthBefore + gained);
    }

    if (isWeekly) {
      if (!household.recent[want.key]) {
        household.recent[want.key] = [];
      }
      const recent = household.recent[want.key];
      recent.push(Math.max(0, today));
      while (recent.length > 6) {
        recent.shift();
      }

      if (!household.recentN) {
        household.recentN = {};
      }
      if (!household.recentN[want.key]) {
        household.recentN[want.key] = [];
      }
      const recentCounts = household.recentN[want.key];
      const countedEarlier = unitsBefore(household, [want])[want.key] || 0;
      recentCounts.push(Math.max(0, (counted[want.key] || 0) - countedEarlier));
      while (recentCounts.length > 6) {
        recentCounts.shift();
      }
    }
  }

  return {
    wants: scoreWants(household, wants, had, counted, options, turnedAway),
    mustMeetGot, budget, plan: firstPlan, bought, outside, units: unitsBought,
  };
}

/**
 * Today's points, want by want, for wellbeing and the household panel: got, amount, ✓/✗ and the one-line why not.
 *
 * @param {object} household - the household
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units counted towards each want, by want key
 * @param {Object<string, number>} counted - units counted towards each want whatever their quality, by want key
 * @param {Array<object>} options - today's options, from shopOptions()
 * @param {Object<string, boolean>} turnedAway - option keys whose usual place turned them away today
 * @returns {Array<object>} one entry per want, in order: key, label, level, per, feeds, buying, on, strength,
 *   unlocked, amount, got, n, quality, points, max and why
 */
export function scoreWants(household, wants, had, counted, options, turnedAway) {
  const scored = [];
  for (const want of wants) {
    const got = had[want.key] || 0;
    const units = counted[want.key] || 0;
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

    scored.push({
      key: want.key, label: want.need.label, level: want.need.level, per: want.need.per, feeds: want.need.feeds,
      buying: want.need.buying, on: want.on, strength: want.strength, unlocked: household.unlocked[want.key] ?? null,
      amount: want.amount, got, n: units, quality: units > 1e-9 ? got / units : 0, points: score.points,
      max: score.max, why,
    });
  }
  return scored;
}

/**
 * One line for the household panel, e.g. "Hunger 3 ✓ · Meals out 1 ✓ · Asian food 2.0/wk ✗ (nobody in town sells
 * it)": the needs it shops for.
 *
 * @param {object} household - the household
 * @returns {string} the line, or '' if it hasn't shopped yet
 */
export function wantsLine(household) {
  const shopping = household.shopping;
  if (!shopping || !shopping.wants) {
    return '';
  }

  const shown = shopping.wants.filter(want => want.on && want.amount > 1e-6);
  return shown.map(function (want) {
    const isWeekly = want.per === 'week';

    /**
     * A number of units as shown: "2.0/wk" for a weekly want, "3" or "1.5" for a daily one.
     *
     * @param {number} units - the units
     * @returns {string} the text
     */
    function unitsText(units) {
      if (isWeekly) {
        return `${units.toFixed(1)}/wk`;
      }
      return `${Number(units.toFixed(1))}`;
    }

    let status;
    if (want.n >= want.amount * 0.95) {
      status = '✓';
    } else if (want.n > 1e-3) {
      status = `½ (${unitsText(want.n)})`;
    } else {
      status = '✗';
    }
    const reason = want.why ? ` (${want.why})` : '';
    return `${want.label} ${unitsText(want.amount)} ${status}${reason}`;
  }).join(' · ');
}

/**
 * Buys an option from the usual place for its kind first, then the most appealing others of the same kind with room
 * left. Each place is a production line. Records when the usual place had to turn them away (as unmet demand on that
 * line).
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household buying
 * @param {object} option - what to buy, from shopOptions(); option.firm is the usual place
 * @param {number} units - how many units to buy
 * @param {number} maxSpend - the most to spend (never more than the household's cash)
 * @param {Object<string, number>} room - what each line selling to households can still serve today, in its own
 *   units, by line id (used up here)
 * @returns {{bought: number, from: Array<object>, turned: boolean}} the units bought, one {id, good, quality, units}
 *   per place bought from (id: its line's), and whether the usual place turned them away
 */
export function buyFromPlaces(town, household, option, units, maxSpend, room) {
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
    const affordable = Math.min(unitsLeft, cash / place.price);
    const roomFor = room[place.id] || 0;
    if (place === usualPlace && roomFor < affordable - 1e-6) {
      turned = true;
      place.unmetT += affordable - roomFor;
    }
    const canBuy = Math.min(affordable, roomFor);
    if (canBuy > 0) {
      room[place.id] -= canBuy;
      unitsLeft -= canBuy;
      cash -= sell(town, place, household.id, option.good, canBuy, place.price, place.quality);
      from.push({ id: place.id, good: option.good, quality: place.quality, units: canBuy });
    }
  }
  return { bought: units - unitsLeft, from, turned };
}
