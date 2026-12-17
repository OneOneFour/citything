// merged-planner.js: The shopping planner as it was before 2c-1 part B, when a household's needs were merged into one
// set of wants (keyed by need) and every unit counted for the household as a whole. Kept, unchanged, only so
// tests/needs.js can check that the per-person planner plans a single exactly as the merged one did.

import { countsTowards, curveOf } from '../../src/engine-node.js';

/**
 * The must-meet want an option fills a slot of: the first must-meet want (in order) it counts towards.
 *
 * @param {object} option - an option, from shopOptions()
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @returns {string|null} the want's key, or null for an extra
 */
function slotNeedOf(option, wants) {
  for (const want of wants) {
    if (want.need.mustMeet && countsTowards(option, want.need)) {
      return want.key;
    }
  }
  return null;
}

// THE PLANNER. One greedy rule across every want:
//   1. fill every must-meet want in full (each slot, one unit of it, with whatever adds the most value per dollar;
//      nobody skips a portion to save money);
//   2. then make the single change (swap one slot's option for another that fills the same want, or add or drop one
//      unit of an extra) with the most value per extra dollar, as long as that beats the household's value of money
//      (moneyValueToday) and the budget allows; changes that save money are made when the money saved is worth more
//      to them than the value lost. Repeat until nothing pays.
// (Internally each option is a vector of what one unit adds to each want, so a change is costed want by want.)

/**
 * Plans what a household buys today, by the greedy rule above (the merged planner, as it was).
 *
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units already counted towards each want, by want key
 * @param {Array<object>} options - the options to choose from, from shopOptions()
 * @param {Object<string, number>} mustMeetLeft - units still to buy of each must-meet want, by want key
 * @param {number} budget - the most it may cost
 * @param {number} moneyValue - the least value an extra dollar must buy (from moneyValueToday())
 * @returns {{units: Object<string, number>, cost: number, value: number}} units of each option by option key, what
 *   they cost, and the value of the plan in want points (counting 'had')
 */
export function mergedPlanShopping(wants, had, options, mustMeetLeft, budget, moneyValue) {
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
   * What the plan costs so far.
   *
   * @returns {number} the cost
   */
  function totalCost() {
    return moneySpent;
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
   * When no whole slot is affordable: the cheapest option for it, and as much of it as the money left buys.
   *
   * @param {Array<number>} candidates - the options that can fill the slot, by index
   * @param {number} units - the size of the slot wanted
   * @param {number} costBefore - the plan's cost so far
   * @returns {{optionIndex: number, units: number}} the option and how many units of it the money buys (up to units)
   */
  function cheapestAffordablePart(candidates, units, costBefore) {
    const byPrice = [...candidates].sort(function (a, b) {
      return options[a].price - options[b].price;
    });
    const cheapest = byPrice[0];
    const affordable = Math.min(units, Math.max(0, budget - costBefore) / options[cheapest].price);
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
