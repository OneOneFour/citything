// food.js: Food and wants: what a household wants, the value-per-dollar diet planner, and shopping.

import {
  EATEN_OUT, FOOD_SECTORS, RECIPES, SERVICES, SETTINGS, cuisineOf, qualityIndex, satisfaction, secondaryOf,
} from './config.js';
import { worldQualities, importPrice } from './world.js';
import { sectorBusinesses } from './queries.js';
import { sell, trade } from './ledger.js';
import { appeal, sameKind, usualFirm, usualKey } from './choice.js';
import { buyService } from './production.js';

// GOODS carry TAGS of what they satisfy, each scaled by the quality's satisfaction q (config qualities):
//   a bag of groceries   portion + home            a meal   portion + out + its cuisine (homestyle, french, asian)
//   a cup of coffee      coffee                    (cafés sell cups beside meals: a second product from one kitchen)
// A household has a short list of counted WANTS (settings food.wants), e.g. "3 portions a day", "1 meal out a day",
// "a coffee a day", "Asian food 2 a week". Each sits on a level (Maslow): the level orders the weights and the unlocks.
// A want's value = weight × amount × curve(fill), where fill = (quality-weighted units got) ÷ amount, capped at 1,
// and curve(x) = (1 − e^(−c·x)) ÷ (1 − e^(−c)) flattens as the want fills (c = the want's curve; c ≈ 0 is a
// straight line). So the first Asian meal of the week is worth more than the third, and Poor Asian (q 0.6) still
// beats no Asian.
// Weekly wants count the last 7 days (h.recent). Daily points = value ÷ the period's days.
// Basic wellbeing counts the portions want (like the old food need); CONTENTMENT = points of all the other wants ÷
// the most they could be. Worker speed = (1 − share) × basic wellbeing + share × contentment
// (settings wellbeing.contentmentShare).
//
// Words used below:
//   want          one entry of todaysWants(): {key, w, on, strength, amount}; want.w is its settings (food.wants)
//   option        one way to buy food today, from foodOptions(): a kind of food at a quality from one place
//   had           quality-weighted units already counted towards each want, by want key

export const WANTS = SETTINGS.food.wants;
export const WANT_KEYS = Object.keys(WANTS);
export const EXPOSURE = SETTINGS.food.exposure;

/**
 * The want curve: how much of a want's value a fill gives. It flattens as the want fills, so the first units are
 * worth the most: (1 − e^(−c·fill)) ÷ (1 − e^(−c)), or a straight line when c is about 0.
 *
 * @param {number} curve - the want's curve, c (0 = straight line, bigger = flattens sooner)
 * @param {number} fill - units got ÷ units wanted; clamped to 0..1
 * @returns {number} the share of the want's full value, 0..1
 */
export function curveOf(curve, fill) {
  fill = Math.max(0, Math.min(1, fill));
  if (curve > 1e-6) {
    return (1 - Math.exp(-curve * fill)) / (1 - Math.exp(-curve));
  }
  return fill;
}

/**
 * How many days a want's amount is counted over.
 *
 * @param {object} wantSettings - the want's settings (food.wants entry)
 * @returns {number} 7 for a weekly want, otherwise 1
 */
export function periodDays(wantSettings) {
  if (wantSettings.per === 'week') {
    return 7;
  }
  return 1;
}

/**
 * What one unit of an option gives towards a want, before its quality is counted.
 *
 * @param {object} option - a food option, from foodOptions()
 * @param {object} wantSettings - the want's settings (food.wants entry)
 * @returns {number} 1 if the option counts towards the want, otherwise 0
 */
export function countsTowards(option, wantSettings) {
  if (wantSettings.fills === 'portion') {
    return option.portion ? 1 : 0;
  }
  if (wantSettings.fills === 'home') {
    return option.home ? 1 : 0;
  }
  if (wantSettings.fills === 'out') {
    return option.out ? 1 : 0;
  }
  if (wantSettings.fills === 'coffee') {
    return option.coffee ? 1 : 0;
  }
  if (wantSettings.fills === 'cuisine') {
    return option.out && option.cuisine === wantSettings.cuisine ? 1 : 0;
  }
  if (wantSettings.fills === 'quality') {
    // any portion this good or better
    const goodEnough = qualityIndex(option.quality) >= qualityIndex(wantSettings.minQuality);
    return option.portion && goodEnough ? 1 : 0;
  }
  return 0;
}

/**
 * Today's wants, with their amounts. Portions are always on; the rest unlock and grow:
 *   a want becomes POSSIBLE once the household has lived here afterDays, earns at least minIncome a day (30-day
 *   average), and the always-on wants on the levels below (portions, home cooking, meals out) are met: units had ÷
 *   wanted ≥ levelsMetAt, smoothed. It then stays possible (this records the unlock day on the household).
 *   Its STRENGTH starts at exposure.start (starting households: 1) and grows by exposure.perUnit for each unit they
 *   consume, up to 1: you come to want what you've tried. Amount = strength × the household's own amount for it.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @returns {Array<{key: string, w: object, on: boolean, strength: number, amount: number}>} one entry per want in
 *   settings order: its key, its settings, whether it's unlocked, its strength and today's amount (0 when off)
 */
export function todaysWants(town, household) {
  const list = [];
  const mealsOut = household.mealsOut;
  const baseAmounts = {
    portions: household.portions,
    home: Math.max(0, household.portions - mealsOut),
    out: mealsOut,
    coffee: household.att.coffee * SETTINGS.food.mostCoffee,
  };

  // cuisines a week, by want key: each by the household's taste for it, sharing out the week's meals out
  const cuisines = {};
  let cuisinesTotal = 0;
  for (const key of WANT_KEYS) {
    if (WANTS[key].fills === 'cuisine') {
      cuisines[key] = household.att[key] * mealsOut * 7;
      cuisinesTotal += cuisines[key];
    }
  }
  if (cuisinesTotal > mealsOut * 7) {
    for (const key in cuisines) {
      cuisines[key] *= mealsOut * 7 / cuisinesTotal;
    }
  }

  for (const key of WANT_KEYS) {
    const wantSettings = WANTS[key];
    const unlock = wantSettings.unlock;

    if (unlock && household.unlocked[key] == null) {
      const levelFill = Object.entries(household.levelFill || {});
      const levelsBelowMet = levelFill.every(function ([level, fill]) {
        return +level >= wantSettings.level || fill >= SETTINGS.food.levelsMetAt;
      });
      const livedHereLongEnough = town.day - household.since >= unlock.afterDays;
      const earnsEnough = (household.incomeEMA || 0) >= unlock.minIncome;
      if (livedHereLongEnough && earnsEnough && levelsBelowMet) {
        household.unlocked[key] = town.day;
      }
    }

    const on = !unlock || household.unlocked[key] != null;
    let strength = 1;
    if (unlock) {
      strength = Math.min(1, household.strength[key] ?? EXPOSURE.start);
    }

    let fullAmount;
    if (wantSettings.fills === 'cuisine') {
      fullAmount = cuisines[key];
    } else if (wantSettings.fills === 'quality') {
      fullAmount = (household.att[key] ?? 0) * household.portions * 7;
    } else if (wantSettings.fills === 'portion') {
      fullAmount = baseAmounts.portions;
    } else {
      fullAmount = baseAmounts[wantSettings.fills];
    }
    const amount = fullAmount * strength;

    list.push({ key, w: wantSettings, on, strength, amount: on ? amount : 0 });
  }
  return list;
}

/**
 * The ways to buy food today: for each kind of food, quality and speciality on sale, the household's usual place (a
 * production line; and a cup there, if it's a café); and groceries from out of town (plus one trip). May pick a new
 * usual place.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @returns {Array<object>} the options with a price above 0. Each has key, sec, quality, spec, good, firm (the usual
 *   place's production line; null for out of town), price, q (satisfaction), trip (the fare, if it needs one), its
 *   tags (portion, home, out, cuisine, coffee), share (of a meal's kitchen room) and, for a café's cups, secondary
 */
export function foodOptions(town, household) {
  const options = [];
  for (const sector of FOOD_SECTORS) {
    const good = RECIPES[sector].makes;
    const isMeal = good === EATEN_OUT;
    const kinds = new Set(sectorBusinesses(town, sector).map(line => line.quality + '|' + (line.spec || '')));
    for (const kind of kinds) {
      const [quality, specText] = kind.split('|');
      const spec = specText || null;
      const place = usualFirm(town, household, sector, quality, spec);
      if (!place) {
        continue;
      }
      const key = usualKey(sector, quality, spec);
      const satisfactionLevel = satisfaction(quality);
      options.push({
        key, placeKey: key, sec: sector, quality, spec, good, firm: place, price: place.price, q: satisfactionLevel,
        trip: 0, portion: 1, home: !isMeal, out: isMeal, cuisine: isMeal ? cuisineOf(place) : null,
        coffee: false, share: 1,
      });
      const secondary = secondaryOf(place);
      if (secondary) {
        options.push({
          key: key + ':' + secondary.good, placeKey: key, sec: sector, quality, spec, good: secondary.good, firm: place,
          price: place.price * secondary.share, q: satisfactionLevel, trip: 0,
          portion: 0, home: false, out: false, cuisine: null, coffee: secondary.good === 'coffee',
          share: secondary.share, secondary: true,
        });
      }
    }
  }

  if (town.avail.transport > 0.5) {
    for (const quality of worldQualities('sells', 'groceries')) {
      options.push({
        key: 'outside:' + quality, sec: null, quality, spec: null, good: 'groceries', firm: null,
        price: importPrice(town, 'groceries', quality), q: satisfaction(quality),
        trip: town.svcPrice.transport * town.avail.transport,
        portion: 1, home: true, out: false, cuisine: null, coffee: false, share: 1,
      });
    }
  }
  return options.filter(option => option.price > 0);
}

/**
 * The food budget: enough for a basic diet (every portion from the cheapest food cooked at home), plus a share of
 * the income left after rent, services and that basic diet, plus a little of savings. Never more than the cash in
 * hand.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home (rent counts if it's rented)
 * @param {Array<object>} options - today's food options, from foodOptions()
 * @returns {{total: number, basic: number, fromIncome: number, fromSavings: number, fixed: number}} the budget and
 *   its parts; fixed = rent and services a day
 */
export function foodBudget(town, household, home, options) {
  const foodSettings = SETTINGS.food;
  const portions = household.portions;

  let servicesCost = 0;
  for (const service of SERVICES) {
    servicesCost = servicesCost + town.svcPrice[service];
  }
  const rent = home.tenure === 'rent' ? home.price : 0;
  const fixed = rent + servicesCost;

  const cookedAtHome = options.filter(option => option.portion && !option.out);
  let pool = cookedAtHome;
  if (!cookedAtHome.length) {
    pool = options.filter(option => option.portion);
  }
  let basic = 0;
  if (pool.length) {
    basic = Math.min(...pool.map(option => portions * option.price + option.trip));
  }

  const fromIncome = foodSettings.budgetShareOfSpare * Math.max(0, household.incomeEMA - fixed - basic);
  const fromSavings = foodSettings.budgetShareOfSavings * Math.max(0, household.cash - foodSettings.savingsReserve);
  const total = Math.min(Math.max(0, household.cash), basic + fromIncome + fromSavings);
  return { total, basic, fromIncome, fromSavings, fixed };
}

/**
 * What a set of units is worth to a household: over every want, weight × amount × curve(fill).
 *
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units already counted towards each want, by want key
 *   (earlier this week for weekly wants, earlier today otherwise)
 * @param {Object<string, number>} units - units of each option, by option key
 * @param {Array<object>} options - the food options, from foodOptions()
 * @returns {number} the value, in want points
 */
export function wantsValue(wants, had, units, options) {
  let value = 0;
  for (const want of wants) {
    if (want.amount <= 1e-9) {
      continue;
    }
    let got = had[want.key] || 0;
    for (const option of options) {
      const optionUnits = units[option.key];
      if (optionUnits) {
        got += optionUnits * option.q * countsTowards(option, want.w);
      }
    }
    value += want.w.weight * want.amount * curveOf(want.w.curve, got / want.amount);
  }
  return value;
}

// THE PLANNER. One greedy rule across every want:
//   1. fill every empty portion, each with whatever adds the most value per dollar (nobody skips a portion to save
//      money);
//   2. then make the single change (swap one portion for another option, or add or drop a cup) with the most value
//      per extra dollar, as long as that beats the household's value of money (foodMoneyValue) and the budget allows;
//      changes that save money are made when the money saved is worth more to them than the value lost. Repeat
//      until nothing pays.
// A trip out of town is paid once, if anything is bought outside.
// (Internally each option is a vector of what one unit adds to each want, so a change is costed want by want.)

/**
 * Plans what a household eats today, by the greedy rule above.
 *
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units already counted towards each want, by want key
 * @param {Array<object>} options - the food options to choose from, from foodOptions()
 * @param {number} portions - how many portions to fill
 * @param {number} budget - the most it may cost, trip included
 * @param {number} moneyValue - the least value an extra dollar must buy (from foodMoneyValue())
 * @returns {{units: Object<string, number>, cost: number, value: number}} units of each option by option key, what
 *   they cost (trip included), and the value of the plan in want points (counting 'had')
 */
export function planFood(wants, had, options, portions, budget, moneyValue) {
  const activeWants = wants.filter(want => want.amount > 1e-9);
  const wantCount = activeWants.length;

  // what one unit of each option adds to each active want (quality-weighted), by option index then want index
  const addsPerUnit = options.map(option => activeWants.map(want => option.q * countsTowards(option, want.w)));

  // the plan so far: quality-weighted units got towards each want, units of each option, and the money spent
  const gotPerWant = activeWants.map(want => had[want.key] || 0);
  const unitsPerOption = options.map(() => 0);
  let moneySpent = 0;

  // indices of the options that fill a portion, and of the extras (cups)
  const portionOptions = [];
  const extraOptions = [];
  options.forEach(function (option, i) {
    if (option.portion) {
      portionOptions.push(i);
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
      value += want.w.weight * want.amount * curveOf(want.w.curve, got[i] / want.amount);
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
   * Step 1's choice: the portion option that adds the most value per dollar for the next portion, within budget.
   *
   * @param {number} units - the size of the portion (1, or what's left of the last one)
   * @param {number} valueBefore - the plan's value before it
   * @param {number} costBefore - the plan's cost before it
   * @returns {number} the option's index, or -1 if none is affordable
   */
  function bestPortionToAdd(units, valueBefore, costBefore) {
    let best = -1;
    let bestValuePerDollar = -Infinity;
    for (const i of portionOptions) {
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
   * When no whole portion is affordable: the cheapest portion option (price plus fare), and as much of it as the
   * money left buys.
   *
   * @param {number} units - the size of the portion wanted
   * @param {number} costBefore - the plan's cost so far
   * @returns {{optionIndex: number, units: number}} the option and how many units of it the money buys (up to units)
   */
  function cheapestAffordablePart(units, costBefore) {
    const byPrice = [...portionOptions].sort(function (a, b) {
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

  // 1. fill the portions. Each slot is one portion (or part of one) and the option filling it.
  const slots = [];
  let portionsLeft = portions;
  while (portionsLeft > 1e-6 && portionOptions.length) {
    const units = Math.min(1, portionsLeft);
    const valueBefore = totalValue(gotPerWant);
    const costBefore = totalCost();
    const best = bestPortionToAdd(units, valueBefore, costBefore);
    if (best < 0) {
      // can't afford a whole one: as much of the cheapest as the money left buys
      const part = cheapestAffordablePart(units, costBefore);
      if (part.units > 1e-6) {
        addUnits(part.optionIndex, part.units);
        slots.push({ optionIndex: part.optionIndex, units: part.units });
      }
      break;
    }
    addUnits(best, units);
    slots.push({ optionIndex: best, units });
    portionsLeft -= units;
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

    // swap a portion for another portion option
    for (const slot of slots) {
      for (const other of portionOptions) {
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
    // add a cup, or drop one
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
 * The least value an extra dollar on food must buy for this household to pay it: its own draw (food.moneyValue, at
 * $100 a day of income), scaled by 100 ÷ its income, so a richer household upgrades more readily and a poorer one
 * less.
 *
 * @param {object} household - the household
 * @returns {number} want points per dollar
 */
export function foodMoneyValue(household) {
  return household.moneyValue * 100 / Math.max(SETTINGS.food.incomeFloor, household.incomeEMA || 0);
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
    if (want.w.per === 'week') {
      had[want.key] = (household.recent[want.key] || []).reduce((total, units) => total + units, 0);
    }
  }
  return had;
}

/**
 * The same as weightedUnitsBefore(), counting units whatever their quality (for ✓/✗ and for unlocking: a want is met when
 * enough units were had).
 *
 * @param {object} household - the household
 * @param {Array<object>} wants - the wants to count, from todaysWants()
 * @returns {Object<string, number>} units, by want key (weekly wants only)
 */
export function unitsBefore(household, wants) {
  const counts = {};
  const recentCounts = household.recentN || {};
  for (const want of wants) {
    if (want.w.per === 'week') {
      counts[want.key] = (recentCounts[want.key] || []).reduce((total, units) => total + units, 0);
    }
  }
  return counts;
}

/**
 * A household's food for the day: works out its wants, options and budget, plans with planFood() and shops. If a
 * place runs out (or the trip out of town can't be had), it plans again without it, up to 3 rounds. Then it updates
 * how often its usual places turned it away, the shop and restaurant it used most (for the map), how strongly it
 * wants each thing, and its weekly record.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {object} home - the household's home
 * @param {Object<string, number>} room - what each food line can still serve today, by line id (used up here)
 * @returns {object} today's scores from scoreWants(), plus eaten, budget, plan (the first one), bought, outside
 *   (units and quality-weighted level bought out of town) and units (bought, by option key)
 */
export function eat(town, household, home, room) {
  const wants = todaysWants(town, household);
  const options = foodOptions(town, household);
  const budget = foodBudget(town, household, home, options);
  const moneyValue = foodMoneyValue(household);
  household.wantsToday = wants;

  const had = weightedUnitsBefore(household, wants);
  const counted = unitsBefore(household, wants);
  const bought = [];                          // {id, good, quality, units} per purchase
  const outside = { units: 0, level: 0 };
  const turnedAway = {};                      // option keys whose usual place turned them away
  const turnedAwayAt = {};                    // usual places (by usual key) that turned them away for anything
  const unitsBought = {};                     // by option key
  const unavailable = new Set();              // option keys to leave out of the next plan
  let portionsLeft = household.portions;
  let moneyLeft = budget.total;
  let eaten = 0;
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
      const tag = countsTowards(option, want.w);
      if (tag) {
        had[want.key] = (had[want.key] || 0) + units * option.q * tag;
        counted[want.key] = (counted[want.key] || 0) + units * tag;
      }
    }
  }

  for (let round = 0; round < 3 && moneyLeft > 1e-6; round++) {
    // once the trip is paid, buying outside costs no more fare
    const available = options.filter(option => !unavailable.has(option.key)).map(function (option) {
      if (fareToPay > 0 || !option.trip) {
        return option;
      }
      return { ...option, trip: 0 };
    });
    const plan = planFood(wants, had, available, portionsLeft, moneyLeft, moneyValue);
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
        // out of town: make the trip once, then buy bags
        if (fareToPay > 0) {
          if (buyService(town, household.id, 'transport', 1).units > 0.5) {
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
        const purchase = buyFood(town, household, option, wanted, moneyLeft, room);
        units = purchase.bought;
        bought.push(...purchase.from);
        if (purchase.turned) {
          turnedAway[option.key] = true;
          turnedAwayAt[option.placeKey] = true;   // a café that runs out of coffee was too busy too
        }
      }

      if (units > 1e-9) {
        countPurchase(option, units);
      }
      if (option.portion) {
        eaten += units;
        portionsLeft -= units;
      }
      moneyLeft -= cashBefore - household.cash;
      if (units < wanted - 1e-6) {
        unavailable.add(option.key);
        missing = true;
      }
    }
    if (!missing || portionsLeft <= 1e-6) {
      break;
    }
  }

  // how often each usual place has turned them away lately (a running average)
  for (const key in household.usual) {
    const turnedAwayToday = turnedAwayAt[key] ? 1 : 0;
    household.away[key] = (household.away[key] || 0) + (turnedAwayToday - (household.away[key] || 0)) / 10;
  }

  // the shop and restaurant used most today (by production line id), for the map
  for (const [sector, field] of [['grocery', 'shop'], ['restaurant', 'eat']]) {
    const unitsByLine = {};
    for (const purchase of bought) {
      if (purchase.id !== 'world' && town.byId[purchase.id].sector === sector) {
        unitsByLine[purchase.id] = (unitsByLine[purchase.id] || 0) + purchase.units;
      }
    }
    const mostUsed = Object.entries(unitsByLine).sort((a, b) => b[1] - a[1])[0];
    household[field] = mostUsed ? mostUsed[0] : null;
  }

  // exposure: every unit tried strengthens that want (up to 1); and today's units join the weekly window
  for (const want of wants) {
    const isWeekly = want.w.per === 'week';
    let hadEarlier = 0;
    if (isWeekly) {
      hadEarlier = weightedUnitsBefore(household, [want])[want.key] || 0;
    }
    const today = (had[want.key] || 0) - hadEarlier;

    if (want.w.unlock && today > 1e-9) {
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

  return scoreWants(town, household, wants, had, counted, options, turnedAway, {
    eaten, budget, plan: firstPlan, bought, outside, units: unitsBought,
  });
}

/**
 * Today's points, want by want, for wellbeing and the household panel: got, amount, ✓/✗ and the one-line why not.
 * Basic = the portions want's fill; contentment = points of all the other wants ÷ the most they could be.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {Array<object>} wants - today's wants, from todaysWants()
 * @param {Object<string, number>} had - quality-weighted units counted towards each want, by want key
 * @param {Object<string, number>} counted - units counted towards each want whatever their quality, by want key
 * @param {Array<object>} options - today's food options, from foodOptions()
 * @param {Object<string, boolean>} turnedAway - option keys whose usual place turned them away today
 * @param {object} extra - more fields to add to the result as they are
 * @returns {object} {level, basic, contentment, wants, ...extra}; each entry of wants has key, label, level, per,
 *   on, strength, unlocked, amount, got, n, quality, points, max and why
 */
export function scoreWants(town, household, wants, had, counted, options, turnedAway, extra) {
  const scored = [];
  let otherPoints = 0;
  let otherMax = 0;
  for (const want of wants) {
    const days = periodDays(want.w);
    const got = had[want.key] || 0;
    const units = counted[want.key] || 0;
    let points = 0;
    if (want.amount > 1e-9) {
      points = want.w.weight * want.amount * curveOf(want.w.curve, got / want.amount) / days;
    }
    const max = want.w.weight * want.amount / days;

    let why = '';
    if (want.on && want.amount > 1e-9 && units < want.amount * 0.95) {
      const optionsForIt = options.filter(option => countsTowards(option, want.w) > 0);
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
      key: want.key, label: want.w.label, level: want.w.level, per: want.w.per, on: want.on,
      strength: want.strength, unlocked: household.unlocked[want.key] ?? null, amount: want.amount, got, n: units,
      quality: units > 1e-9 ? got / units : 0, points, max, why,
    });
    if (want.w.fills !== 'portion') {
      otherPoints += points;
      otherMax += max;
    }
  }

  // like the old food need: portions × their quality
  const portionsWant = scored.find(want => want.key === 'portions');
  let basic = 0;
  if (portionsWant && portionsWant.amount > 0) {
    basic = Math.min(1, portionsWant.got / portionsWant.amount);
  }
  const contentment = otherMax > 1e-9 ? otherPoints / otherMax : 1;
  return { level: basic, basic, contentment, wants: scored, ...extra };
}

/**
 * One line for the household panel, e.g. "3 portions ✓ · 1 meal out ✓ · Asian 2/wk ✗ (nobody in town sells it)".
 *
 * @param {object} household - the household
 * @returns {string} the line, or '' if it hasn't eaten yet
 */
export function wantsLine(household) {
  const food = household.needs && household.needs.food;
  if (!food || !food.wants) {
    return '';
  }

  const shown = food.wants.filter(want => want.on && want.amount > 1e-6);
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
 * Buys food from the usual place for a kind of food first, then the most appealing others of the same kind with
 * room left. Each place is a production line. A secondary product (a cup at a café) takes its share of a meal's room
 * in the kitchen. Records when the usual place had to turn them away (as unmet demand on that line).
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household buying
 * @param {object} option - what to buy, from foodOptions(); option.firm is the usual place
 * @param {number} units - how many units to buy
 * @param {number} maxSpend - the most to spend (never more than the household's cash)
 * @param {Object<string, number>} room - what each food line can still serve today, in meals, by line id (used up
 *   here)
 * @returns {{bought: number, from: Array<object>, turned: boolean}} the units bought, one {id, good, quality, units,
 *   spec} per place bought from (id: its line's), and whether the usual place turned them away
 */
export function buyFood(town, household, option, units, maxSpend, room) {
  const usualPlace = option.firm;
  const optionSatisfaction = option.q;
  const share = option.share || 1;

  /**
   * Sort order: the usual place first, then the most appealing to this household.
   *
   * @param {Line} a - a place's production line
   * @param {Line} b - another
   * @returns {number} negative if a comes first
   */
  function usualThenMostAppealing(a, b) {
    const usualFirst = Number(b === usualPlace) - Number(a === usualPlace);
    if (usualFirst) {
      return usualFirst;
    }
    return appeal(town, household, b, optionSatisfaction) - appeal(town, household, a, optionSatisfaction);
  }

  const places = sectorBusinesses(town, option.sec)
    .filter(place => sameKind(place, option.quality, option.spec))
    .sort(usualThenMostAppealing);

  let unitsLeft = units;
  let cash = Math.max(0, Math.min(maxSpend, household.cash));
  let turned = false;
  const from = [];
  for (const place of places) {
    if (unitsLeft <= 1e-6 || cash <= 1e-6) {
      break;
    }
    const price = place.price * share;
    const affordable = Math.min(unitsLeft, cash / price);
    const roomFor = (room[place.id] || 0) / share;
    if (place === usualPlace && roomFor < affordable - 1e-6) {
      turned = true;
      place.unmetT += (affordable - roomFor) * share;
    }
    const canBuy = Math.min(affordable, roomFor);
    if (canBuy > 0) {
      room[place.id] -= canBuy * share;
      unitsLeft -= canBuy;
      if (option.secondary) {
        const paid = trade(town, place.id, household.id, option.good, canBuy, price, place.quality);
        place.servedT += canBuy * share;
        place.revT += paid;
        place.secondaryT = (place.secondaryT || 0) + canBuy;
        cash -= paid;
      } else {
        cash -= sell(town, place, household.id, option.good, canBuy, place.price, place.quality);
      }
      from.push({
        id: place.id, good: option.good, quality: place.quality, units: canBuy, spec: place.spec || null,
      });
    }
  }
  return { bought: units - unitsLeft, from, turned };
}
