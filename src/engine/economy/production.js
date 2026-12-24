// production.js: Making things, at each check-in, by PRODUCTION LINES (entities.js): what a line can make (its staff's
// work, after lateness, and its output cap, both per day), what it plans to make, buying its inputs (the best-value
// source for each ingredient: a local maker's stock or a gateway), making, what it has on sale, utilities (power and
// water), and exports. A line's business reviews it (business-review.js); this file has the pieces.
//
// GOODS AND SERVICES. A line making a storable good (produce, groceries, timber, furniture) plans the check-in's share
// of its day's capacity at its review and makes it into its output stock through the check-in's FLOWS (stage 3h: by the
// k-th of time.flowsPerCheckIn flows, the whole units of plan × the share of its open hours in those flows so far, or
// plan × k ÷ flowsPerCheckIn when it is shut through them; what the flows didn't make is made at its next review,
// before it plans again), so a check-in's total is what it planned (a part-made unit carries over). It sells from its
// stock until it runs out. A line making a service makes it to order, each unit using its inputs when sold:
//   - meals and coffee BY OPENING HOURS (stage 3g): in each check-in it offers its day's capacity × the share of its
//     open hours that fall in that check-in (a cumulative floor, so the day's units add up exactly: a café of 20 a day
//     open 7–15 offers 12 in 06–12 and 8 in 12–18), and what isn't sold by the end of the check-in is lost. A place
//     shut for a whole check-in offers nothing then, and customers don't try it;
//   - power and water ROUND THE CLOCK (stage 3i): a plant offers its grid a 24th of its day's capacity every hour, and
//     the grid takes offers cheapest first at each flow (dispatch.js).
//
// EFFICIENCY = staff speed (their wellbeing) × the input quality factor, and divides every input of the recipe, labour
// included: at 80% efficiency a unit needs 1/0.8 of each input. An ingredient of better quality than the recipe expects
// runs at +10% a level, worse at −50% a level (economy.jsonc inputQualityYield); with several ingredients of a material,
// the worst sets the factor and none counts above 1.
//
// POWER AND WATER are drawn from the grid at each flow (stage 3i: dispatch.js) for what a line makes in that flow (a
// café: what it plans for the flow's open hours), at its grid's average price for the hour; a line makes its flow's
// units × the lower of its grid's power and water satisfactions.
//
// Not to be confused with a recipe's INGREDIENTS (ingredientsOf in config.js): one good at one quality, e.g. "6
// Standard baskets", each sourced on its own.

import {
  GOODS, inputYield, isExporter, isMaterial, isStorable, isUtilityGood, ingredientsOf, maxOutputOf, productOf, materialOf,
  qualityIndex, recipeOf, staffSpeed, storageCap, truckSpaceOf, SETTINGS, WORLD,
} from '../core/config.js';
import { decide, inputPrice, isUtility, linesMaking, staffOf } from '../core/queries.js';
import { usualPrice } from './history.js';
import { isTownOwned } from './town-works.js';
import { sell } from '../core/ledger.js';
import {
  countThroughGateway, exportPrice, gatewayFor, importGoods, importPrice, localHaulagePerUnit, payLocalHaulage,
  worldQualities,
} from './market.js';
import { canReachWork } from './travel.js';
import { exportsOnTheWay, orderLoads, owedOnLoads, unitsOnTheWay } from './loads.js';
import {
  checkInOfDay, dayShare, dueShareByEndOf, flowMinutes, flowStepOf, flowsPerCheckIn, wholeUnitsInCheckIn,
} from '../core/time.js';
import { addUnits, dropEmpty, goodTotal, listByQuality, removeUnits, setUnits, trimGoodToCap, unitsHeld } from './inventory.js';

// --- staff and capacity

/**
 * What a line's inputs other than labour are divided by: its input quality factor (better ingredients go further).
 * Staff speed divides only the labour in a unit (stage 3e).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} the input quality factor, above 0
 */
export function inputFactor(line) {
  return Math.max(1e-9, line.qualityF || 1);
}

/**
 * What a line's staff get done in a day: each worker's speed (their wellbeing), added up, leaving out a worker who
 * can't get to work at all; and their average speed. (Lateness is by the hours missed, at each flow: stage 5.)
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {{workers: number, work: number, speed: number}} how many staff, their worker-days of work at full speed,
 *   and their average speed (1 with no staff)
 */
export function staffWork(town, line) {
  const staff = staffOf(town, line);
  let work = 0;
  let speeds = 0;
  for (const person of staff) {
    const speed = staffSpeed(person.wb);
    speeds += speed;
    if (canReachWork(town, person)) {
      work += speed;
    }
  }
  let speed = 1;
  if (staff.length) {
    speed = speeds / staff.length;
  }
  return { workers: staff.length, work, speed };
}

/**
 * The whole units in some work: rounded down, so a part-made unit isn't counted.
 *
 * @param {number} work - units' worth of work, possibly fractional
 * @returns {number} the whole units, 0 or more
 */
export function wholeUnitsIn(work) {
  return Math.max(0, Math.floor(work + 1e-9));
}

/**
 * What a line can make this round before its inputs are counted: its staff's work × its input quality factor ÷ the
 * recipe's worker-rounds a unit (+ for a storable good the part of a unit carried over from last round), at most its
 * output cap. Sets speed, lateShare (the share of its staff's hours lost to lateness in the flows since its last review), qualityF (from what it holds,
 * if anything), eff, staffCap, capWork, capT and limitBy.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {void}
 */
export function planCapacity(town, line) {
  const recipe = recipeOf(line);
  const staff = staffWork(town, line);
  line.speed = staff.speed;
  line.workers = staff.workers;
  // the share of its staff's hours lost to lateness in the flows since its last review (stage 5)
  line.lateShare = 0;
  if (line.presenceFlows > 0) {
    line.lateShare = Math.max(0, 1 - line.presenceSum / line.presenceFlows);
  }
  line.presenceSum = 0;
  line.presenceFlows = 0;
  if (!line.qualityF) {
    line.qualityF = 1;
  }
  line.eff = line.speed * line.qualityF;
  // what its staff can make in a day, and its day's capacity (never past its output cap)
  line.staffCap = staff.work * line.qualityF / recipe.labour;
  line.capDay = Math.min(maxOutputOf(line), line.staffCap);
  if (isStorable(productOf(line))) {
    // a storable good: the check-in's share of the day's capacity, plus the unit part-made last time
    let progress = 0;
    if (staff.workers) {
      progress = line.progress || 0;
    }
    line.capWork = line.capDay * dayShare() + progress;
  } else if (isUtility(line)) {
    // power and water: the check-in's share of the day's capacity, offered to the grid round the clock (stage 3i)
    line.capWork = line.capDay * dayShare();
  } else {
    // meals and coffee: this check-in's share of the day's capacity, by its opening hours (lost if not sold in it)
    line.capWork = wholeUnitsInCheckIn(line.capDay, checkInOfDay(town.round), openHoursWindows(line));
  }
  line.capT = wholeUnitsIn(line.capWork);
  if (!staff.workers) {
    line.limitBy = 'labour';
  } else if (maxOutputOf(line) < line.staffCap) {
    line.limitBy = 'outputCap';
  } else {
    line.limitBy = 'labour';
  }
}

/**
 * A line's opening hours as a window of the day, for spreading its capacity over them (time.js).
 *
 * @param {ProductionLine|object} line - the production line (or its set-up in the business catalogue)
 * @returns {Array<{from: number, to: number, weight: number}>} one window, weight 1 (all day without hours)
 */
export function openHoursWindows(line) {
  const hours = (line.profile ? line.profile.hours : line.hours) || [0, 24];
  return [{ from: hours[0], to: hours[1], weight: 1 }];
}

/**
 * Whether a line sells by opening hours (stage 3g): a service that isn't a utility (meals, coffee).
 *
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true if it does
 */
export function sellsByOpeningHours(line) {
  return !isStorable(productOf(line)) && !isUtility(line);
}

/**
 * The share of a line's opening hours that fall in a check-in of the day (0 when it is shut through the whole
 * check-in).
 *
 * @param {ProductionLine} line - the production line
 * @param {number} checkIn - which check-in of the day
 * @returns {number} the share, 0 to 1
 */
export function openShareInCheckIn(line, checkIn) {
  const windows = openHoursWindows(line);
  return dueShareByEndOf(checkIn, windows) - dueShareByEndOf(checkIn - 1, windows);
}

/**
 * Whether a line serves customers at a check-in of the day: a line selling by opening hours only when some of its hours
 * fall in it; any other open line always (its stock or allowance is on sale until it runs out).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} [checkIn] - which check-in of the day (default: this one)
 * @returns {boolean} true if customers can buy from it then
 */
export function servesThisCheckIn(town, line, checkIn) {
  if (!sellsByOpeningHours(line)) {
    return true;
  }
  return openShareInCheckIn(line, checkIn ?? checkInOfDay(town.round)) > 1e-9;
}

// --- per-unit costs, and ranking a material's sources

/**
 * The wages in one unit of output at 100% efficiency: worker-rounds per unit at the line's wage.
 *
 * @param {ProductionLine|object} line - the production line (or a would-be one) paying the wage
 * @param {object} recipe - its recipe
 * @returns {number} labour cost per unit at 100% efficiency
 */
export function labourCostAtFullEfficiency(line, recipe) {
  if (recipe.labour > 0) {
    return line.wage * recipe.labour;
  }
  return 0;
}

/**
 * The cost of a recipe's inputs other than local materials (utilities and qualityless imports), per unit of output at
 * 100% efficiency, at this round's prices.
 *
 * @param {Town} town - the simulation state
 * @param {object} recipe - the recipe
 * @returns {number} cost per unit of output
 */
export function otherInputsPerUnit(town, recipe) {
  let cost = 0;
  for (const good in recipe.inputs) {
    if (!isMaterial(good)) {
      cost += recipe.inputs[good] * inputPrice(town, good);
    }
  }
  return cost;
}

/**
 * Every source for one ingredient of a material, ranked by what it would cost the buyer per unit of OUTPUT:
 *   (labour + other inputs + this ingredient at this price, local haulage included) ÷ the efficiency it would run at
 *   (staff speed × the quality factor).
 * So a better quality is worth its premium only if the extra efficiency saves more than it costs, and a worse quality
 * only if its discount beats the penalty. Local makers (with stock on sale, unless allowEmpty) and the gateway compete
 * on the same terms.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the material, e.g. 'timber'
 * @param {string} expect - the quality the ingredient expects
 * @param {number} speed - the buyer's staff speed (0 or missing counts as 1)
 * @param {number} labour - the buyer's labour cost per unit at 100% efficiency
 * @param {number} other - the buyer's other input cost per unit at 100% efficiency
 * @param {number} need - how much of the ingredient the buyer needs per unit of output
 * @param {boolean} capAt1 - true when the recipe has several ingredients of the material, so the factor counts as at
 *   most 1
 * @param {boolean} [allowEmpty] - true to rank local makers with no stock too (for estimates)
 * @returns {Array<object>} sources, cheapest first: {id, quality, price, supplier (a local maker's line; local only),
 *   qualityYield, yield, unitCost}
 */
export function materialSources(town, good, expect, speed, labour, other, need, capAt1, allowEmpty) {
  const haulage = localHaulagePerUnit(good);
  const local = linesMaking(town, good)
    .filter(supplier => supplier.price > 0 && (allowEmpty || currentStock(supplier) > 0))
    .map(function (supplier) {
      return { id: supplier.id, quality: supplier.quality, price: supplier.price, supplier: supplier };
    });
  const world = worldQualities('sells', good).map(function (quality) {
    return { id: 'world', quality: quality, price: importPrice(town, good, quality) };
  });
  const sources = [...local, ...world].map(function (source) {
    source.qualityYield = inputYield(qualityIndex(source.quality) - qualityIndex(expect));
    let countedYield = source.qualityYield;
    if (capAt1) countedYield = Math.min(1, source.qualityYield);
    source.yield = (speed || 1) * source.qualityYield;
    // labour is divided by speed and the quality yield; materials and other inputs by the quality yield only
    source.unitCost = labour / ((speed || 1) * countedYield) + (other + need * (source.price + haulage)) / countedYield;
    return source;
  });
  return sources.filter(source => source.yield > 0).sort((a, b) => a.unitCost - b.unitCost);
}

/**
 * Each ingredient's sources, ranked, for a buyer (or a would-be buyer) of a material.
 *
 * @param {Town} town - the simulation state
 * @param {object} recipe - the buyer's recipe
 * @param {string} good - the material
 * @param {number} speed - the buyer's staff speed
 * @param {number} labour - the buyer's labour cost per unit at 100% efficiency
 * @param {number} other - the buyer's other input cost per unit at 100% efficiency
 * @param {boolean} [allowEmpty] - true to rank local makers with no stock too
 * @returns {Array<{ingredient: object, sources: Array<object>}>} one entry per ingredient of the material
 */
export function ingredientSources(town, recipe, good, speed, labour, other, allowEmpty) {
  const ingredients = ingredientsOf(recipe, good);
  const several = ingredients.length > 1;
  return ingredients.map(function (ingredient) {
    const sources = materialSources(town, good, ingredient.quality, speed, labour, other, ingredient.amount, several,
      allowEmpty);
    return { ingredient: ingredient, sources: sources };
  });
}

/**
 * The input quality factor from each ingredient's factor: the worst ingredient.
 *
 * @param {Array<number>} ingredientFactors - each ingredient's factor
 * @returns {number} the smallest factor, or 1 when there are no ingredients
 */
export function worstIngredient(ingredientFactors) {
  if (ingredientFactors.length) {
    return Math.min(...ingredientFactors);
  }
  return 1;
}

/**
 * The cheapest way to fill every ingredient of a material (for estimates): its factor and the material cost per unit of
 * output.
 *
 * @param {Town} town - the simulation state
 * @param {object} recipe - the buyer's recipe
 * @param {string} good - the material
 * @param {number} speed - the buyer's staff speed
 * @param {number} labour - the buyer's labour cost per unit at 100% efficiency
 * @param {number} other - the buyer's other input cost per unit at 100% efficiency
 * @returns {{F: number, eff: number, perUnit: number, best: Array<object>}|null} F is the input quality factor, eff
 *   the efficiency, perUnit the material cost per unit of output, best each ingredient's cheapest source; null if some
 *   ingredient has no source
 */
export function bestMaterial(town, recipe, good, speed, labour, other) {
  const entries = ingredientSources(town, recipe, good, speed, labour, other, true);
  const best = entries.map(entry => entry.sources[0]);
  if (best.some(source => !source)) return null;
  const factor = worstIngredient(best.map(source => source.qualityYield));
  const eff = (speed || 1) * factor;
  const materialCost = entries.reduce((total, entry, i) => total + entry.ingredient.amount * best[i].price, 0);
  // materials are divided by the input quality factor only: speed divides labour
  return { F: factor, eff: eff, perUnit: materialCost / Math.max(1e-9, factor), best: best };
}

// --- stock

/**
 * A line's output stock of its current quality: what it sells from (a change of quality throws all its stock away,
 * so it holds no other quality).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} whole units
 */
export function currentStock(line) {
  return unitsHeld(line.outputStock, productOf(line), line.quality);
}

/**
 * How many units a line has on sale now: a storable good's stock, or a service's units left this round.
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} whole units
 */
export function unitsOnSale(line) {
  if (!line.open) {
    return 0;
  }
  if (isStorable(productOf(line))) {
    return currentStock(line);
  }
  return line.onSale || 0;
}

/**
 * The value of what a line holds in its input stock, at what it paid for each good and quality (or the import price).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {string} good - an input
 * @param {string|null} quality - its quality
 * @returns {number} $ a unit
 */
function paidPrice(town, line, good, quality) {
  const key = good + '|' + (quality || '');
  const paid = (line.inputPrices || {})[key];
  if (paid != null) {
    return paid;
  }
  return importPrice(town, good, quality) ?? 0;
}

/**
 * Notes inputs going into a line's stock (bought) or out of it (used or thrown away): their value at cost goes on the
 * line's (and its business's) change in stock value this round, so inputs bought and not yet used count as stock, not
 * as a cost of the round.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} value - $ added to stock (negative when taken out)
 * @returns {void}
 */
export function noteStockValue(line, value) {
  line.stockValueChangeT = (line.stockValueChangeT || 0) + value;
  line.business.stockValueChangeT = (line.business.stockValueChangeT || 0) + value;
  // what the inputs it holds cost it, all told (part of what it has, with its cash, when it decides whether to close)
  line.business.inputStockValue = Math.max(0, (line.business.inputStockValue || 0) + value);
}

/**
 * Takes some of an ingredient out of a line's input stock for making: its expected quality first, then better
 * qualities (best first), then worse; noting the value taken out. Returns what was taken and its blended quality
 * factor.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {object} ingredient - {good, quality, amount}
 * @param {number} units - units of the ingredient to take
 * @param {boolean} capAt1 - true when the recipe has several ingredients of the material (none counts above 1)
 * @param {boolean} commit - false to work it out without taking anything
 * @returns {{taken: number, factor: number, mostly: (string|null)}} units taken, their blended factor (1 if none), and
 *   the quality most of them were
 */
function takeIngredient(town, line, ingredient, units, capAt1, commit) {
  const parts = listByQuality(line.inputStock, ingredient.good).filter(part => part.units > 1e-9);
  const expected = qualityIndex(ingredient.quality);
  parts.sort(function (a, b) {
    const gapA = qualityIndex(a.quality) - expected;
    const gapB = qualityIndex(b.quality) - expected;
    const rankA = gapA === 0 ? 0 : (gapA > 0 ? 1 : 2);
    const rankB = gapB === 0 ? 0 : (gapB > 0 ? 1 : 2);
    if (rankA !== rankB) {
      return rankA - rankB;
    }
    return Math.abs(gapA) - Math.abs(gapB);
  });
  let taken = 0;
  let yieldSum = 0;
  let mostly = null;
  let mostlyUnits = 0;
  for (const part of parts) {
    if (taken >= units - 1e-9) {
      break;
    }
    let factor = inputYield(qualityIndex(part.quality) - expected);
    if (factor <= 0) {
      continue;
    }
    if (capAt1) {
      factor = Math.min(1, factor);
    }
    const amount = Math.min(units - taken, part.units);
    if (commit) {
      removeUnits(line.inputStock, ingredient.good, part.quality, amount);
      noteStockValue(line, -amount * paidPrice(town, line, ingredient.good, part.quality));
    }
    taken += amount;
    yieldSum += amount * factor;
    if (amount > mostlyUnits) {
      mostly = part.quality;
      mostlyUnits = amount;
    }
  }
  let factor = 1;
  if (taken > 1e-9) {
    factor = yieldSum / taken;
  }
  return { taken, factor, mostly };
}

/**
 * The input quality factor a line's stock gives for some units of output: each ingredient's blended factor from the
 * stock it would use, the worst of them; 1 for a recipe with no material.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} units - units of output
 * @returns {number} the factor
 */
export function stockQualityFactor(town, line, units) {
  const recipe = recipeOf(line);
  const material = materialOf(recipe);
  if (!material) {
    return 1;
  }
  const ingredients = ingredientsOf(recipe, material);
  const capAt1 = ingredients.length > 1;
  const factors = ingredients.map(function (ingredient) {
    return takeIngredient(town, line, ingredient, Math.max(1, units) * ingredient.amount, capAt1, false).factor;
  });
  return worstIngredient(factors);
}

/**
 * How many units of output a line's input stock supports at its efficiency: for each storable input (each ingredient
 * of its material, and any qualityless good like oil), what it holds ÷ what a unit needs; the fewest of them.
 *
 * @param {ProductionLine} line - the production line (its eff set)
 * @returns {number} units of output, possibly fractional (Infinity with no storable inputs)
 */
export function unitsInputsSupport(line, withOnTheWay) {
  const recipe = recipeOf(line);
  const factor = inputFactor(line);
  let supported = Infinity;
  for (const good in recipe.inputs) {
    if (isUtilityGood(good) || !isStorable(good)) {
      continue;
    }
    if (isMaterial(good)) {
      for (const ingredient of ingredientsOf(recipe, good)) {
        const usable = usableHeld(line, ingredient, withOnTheWay);
        supported = Math.min(supported, usable / (ingredient.amount / factor));
      }
    } else {
      let held = unitsHeld(line.inputStock, good, null);
      if (withOnTheWay) {
        held += unitsOnTheWay(line, good, null);
      }
      supported = Math.min(supported, held / (recipe.inputs[good] / factor));
    }
  }
  return supported;
}

/**
 * The input that runs out first: the storable input (an ingredient's good, or a qualityless good like oil) whose stock
 * supports the fewest units of output (unitsInputsSupport's smallest), for a card's "short of inputs".
 *
 * @param {ProductionLine} line - the production line
 * @returns {string|null} the good, or null with no storable inputs
 */
export function scarcestInput(line) {
  const recipe = recipeOf(line);
  const factor = inputFactor(line);
  let scarcest = null;
  let fewest = Infinity;
  for (const good in recipe.inputs) {
    if (isUtilityGood(good) || !isStorable(good)) {
      continue;
    }
    let supported = Infinity;
    if (isMaterial(good)) {
      for (const ingredient of ingredientsOf(recipe, good)) {
        supported = Math.min(supported, usableHeld(line, ingredient) / (ingredient.amount / factor));
      }
    } else {
      supported = unitsHeld(line.inputStock, good, null) / (recipe.inputs[good] / factor);
    }
    if (supported < fewest) {
      fewest = supported;
      scarcest = good;
    }
  }
  return scarcest;
}

/**
 * How much of a line's stock of an ingredient's good it could use for that ingredient (any quality that doesn't make
 * it unusable). Several ingredients of one good share the same stock, so each counts its share of it by amount.
 *
 * @param {ProductionLine} line - the production line
 * @param {object} ingredient - {good, quality, amount}
 * @returns {number} units
 */
function usableHeld(line, ingredient, withOnTheWay) {
  const recipe = recipeOf(line);
  const sameGood = ingredientsOf(recipe, ingredient.good);
  let totalAmount = 0;
  for (const other of sameGood) {
    totalAmount += other.amount;
  }
  let usable = 0;
  for (const part of listByQuality(line.inputStock, ingredient.good)) {
    if (inputYield(qualityIndex(part.quality) - qualityIndex(ingredient.quality)) > 0) {
      usable += part.units;
    }
  }
  if (withOnTheWay && line.onTheWay) {
    for (const key in line.onTheWay) {
      const [good, quality] = key.split('|');
      if (good === ingredient.good && inputYield(qualityIndex(quality || null) - qualityIndex(ingredient.quality)) > 0) {
        usable += line.onTheWay[key];
      }
    }
  }
  return usable * ingredient.amount / totalAmount;
}

/**
 * Uses the inputs for some units of output: each storable input from the input stock (power and water are drawn from
 * the grid at each flow instead: dispatch.js). Every input is divided by the line's input quality factor (inputFactor);
 * staff speed doesn't change how much of an input a unit takes.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} units - units of output
 * @returns {void}
 */
export function useInputs(town, line, units) {
  if (units <= 0) {
    return;
  }
  const recipe = recipeOf(line);
  const factor = inputFactor(line);
  for (const good in recipe.inputs) {
    if (isUtilityGood(good)) {
      continue;
    }
    if (isMaterial(good)) {
      const ingredients = ingredientsOf(recipe, good);
      for (const ingredient of ingredients) {
        takeIngredient(town, line, ingredient, units * ingredient.amount / factor, ingredients.length > 1, true);
      }
    } else if (isStorable(good)) {
      const used = removeUnits(line.inputStock, good, null, units * recipe.inputs[good] / factor);
      noteStockValue(line, -used * paidPrice(town, line, good, null));
    }
  }
  dropEmpty(line.inputStock);
}

// --- planning and buying inputs

/**
 * What a line's customers in town want a round, by its averages: those it served (less what it exported) and every
 * customer it turned away, whatever it was offering (askedEMA). One sentence: a line plans for everyone who asked.
 * (A save from before stage 3e has no askedEMA yet; its "sold out" average stands in until it has one.)
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} units a round
 */
export function townDemand(line) {
  const asked = line.askedEMA ?? line.unmetEMA ?? 0;
  return Math.max(0, (line.servedEMA || 0) - (line.exportEMA || 0)) + asked;
}

/**
 * What a line expects to sell in town a round: its customers' demand (townDemand); a line with no rounds of its own
 * yet goes by what it expected when it opened (or 60% of what it can make).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} units a round
 */
export function expectedSales(line) {
  if (!(line.days > 0)) {
    return line.expectUnits ?? (line.capDay || 0) * 0.6;
  }
  return townDemand(line);
}

/**
 * What a line plans to make this round, in whole units, by the production rule (settings.jsonc production):
 *   - an exporter (not a utility) for whom exporting pays: all it can;
 *   - a line selling a storable good in town (or an exporter for whom it doesn't pay): enough to hold its expected
 *     sales and planMargin more, less what it holds;
 *   - power and water: the check-in's share of the day's expected sales and planMargin more (it only sets what oil a
 *     power plant buys: a plant offers all its staff can make into the grid), or all it can when exporting pays;
 *   - meals and coffee: the check-in's share of the day's expected sales (and planMargin more), by its opening hours.
 *     It only sets what inputs it buys: it offers all it can make in the check-in (makeOutput).
 * Never more than it can make, nor (for a storable good) more than its storage cap holds. Sets plan.
 *
 * @param {ProductionLine} line - the production line (its capacity planned)
 * @returns {number} whole units
 */
export function planOutput(line) {
  const good = productOf(line);
  const expected = expectedSales(line);
  let plan;
  if (!isUtility(line) && isExporter(line) && line.exportPays !== false) {
    plan = line.capT;
  } else if (isUtility(line)) {
    // power and water: the check-in's share of the day's expected sales (and the margin); all it can when it can
    // export and exporting pays
    plan = Math.ceil(expected * dayShare() * (1 + SETTINGS.production.planMargin) - 1e-9);
    if (line.exportPays && line.exportsNow) {
      plan = line.capT;
    }
  } else if (isStorable(good)) {
    const target = Math.ceil(expected * (1 + SETTINGS.production.planMargin) - 1e-9);
    plan = Math.min(target, storageCap(line.profile, good)) - currentStock(line);
  } else {
    // meals and coffee: the check-in's share of the day's expected sales (and the margin), by its opening hours
    const share = openShareInCheckIn(line, checkInOfDay(line.business.lastReviewRound ?? 0));
    plan = Math.ceil(expected * (1 + SETTINGS.production.planMargin) * share - 1e-9);
  }
  line.plan = Math.max(0, Math.min(line.capT, plan));
  return line.plan;
}

/**
 * What a line expects to make in a day, for the inputs it holds (stage 3j): all its staff can make when it exports and
 * exporting pays (power and water too, when they can export and it pays); otherwise the expected sales a day its plan
 * uses (expectedSales) and planMargin more. Never more than its day's capacity.
 *
 * @param {ProductionLine} line - the production line (its capacity planned)
 * @returns {number} units a day
 */
export function expectedOutputADay(line) {
  const capacity = line.capDay || 0;
  const exportsAll = isExporter(line) && line.exportPays !== false && (!isUtility(line) || line.exportsNow);
  if (exportsAll) {
    return capacity;
  }
  const expected = expectedSales(line) * (1 + SETTINGS.production.planMargin);
  return Math.min(capacity, expected);
}

/**
 * What a line wants to hold of each of its storable inputs at the start of the check-in (stage 3j: a day's inputs, not
 * a full store): for each ingredient of its material and each qualityless storable input, this check-in's planned use
 * plus production.inputBufferDays of its expected use (expectedOutputADay × the input a unit ÷ its input quality
 * factor), the part beyond the check-in's use never more than its store's cap (several ingredients of one good share
 * that good's cap by amount). Its full store (use + cap) instead when the input comes cheap (fillStore).
 *
 * @param {ProductionLine} line - the production line (its plan and eff set)
 * @param {boolean} [fillStore] - true to fill the store (the best source is cheap)
 * @returns {Array<{good: string, ingredient: (object|null), use: number, target: number, share: number}>} each
 *   input, with its share of its good's cap
 */
function inputTargets(line, fillStore) {
  const recipe = recipeOf(line);
  const factor = inputFactor(line);
  const days = SETTINGS.production.inputBufferDays;
  const dayOutput = expectedOutputADay(line);
  const targets = [];
  for (const good in recipe.inputs) {
    if (isUtilityGood(good) || !isStorable(good)) {
      continue;
    }
    const cap = storageCap(line.profile, good);
    const entries = [];
    if (isMaterial(good)) {
      const totalAmount = ingredientTotal(recipe, good);
      for (const ingredient of ingredientsOf(recipe, good)) {
        entries.push({ ingredient, amount: ingredient.amount, share: ingredient.amount / totalAmount });
      }
    } else {
      entries.push({ ingredient: null, amount: recipe.inputs[good], share: 1 });
    }
    for (const entry of entries) {
      const use = line.plan * entry.amount / factor;
      const capShare = cap * entry.share;
      let reserve = Math.min(capShare, dayOutput * days * entry.amount / factor);
      if (fillStore) {
        reserve = capShare;
      }
      targets.push({ good, ingredient: entry.ingredient, use, target: use + reserve, share: entry.share });
    }
  }
  return targets;
}

/**
 * Whether a source sells an input cheaply enough for a maker to fill its store with it (stage 3j): at or below
 * production.cheapBelowShare of the input's usual price (history.js usualPrice).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the input
 * @param {{price: number, quality: (string|null)}} source - the source (materialSources, or the outside world)
 * @returns {boolean} true if cheap
 */
export function sourceIsCheap(town, good, source) {
  const usual = usualPrice(town, good, source.quality || null);
  if (!(usual > 0) || !(source.price > 0)) {
    return false;
  }
  return source.price <= SETTINGS.production.cheapBelowShare * usual;
}

/**
 * What a business still owes its staff for the coming check-in: each line's wage × its staff × the check-in's share of
 * a day (households collect their wages at their own reviews: household-review.js).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {number} $
 */
export function wagesOwedThisCheckIn(town, business) {
  let owed = 0;
  for (const line of business.lines) {
    owed += (line.wage || 0) * staffOf(town, line).length * dayShare();
  }
  return owed;
}

/**
 * The cash a line may spend on inputs now (stage 3j: no purchase takes a business's cash below zero): its business's
 * cash, less the wages it owes for the check-in and what it will owe when the loads on the way to it land (their price
 * and local haulage: loads.js). Unlimited for a town utility, whose costs the town fund pays.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the buying line
 * @returns {number} $, 0 or more (Infinity for a town utility)
 */
function cashForInputs(town, line) {
  if (isTownOwned(line)) {
    return Infinity;
  }
  return Math.max(0, line.business.cash - wagesOwedThisCheckIn(town, line.business) - owedOnLoads(line.business));
}

/**
 * Buys a line's inputs for the check-in (stage 3j): for each storable input, whole units up to its target
 * (inputTargets: the check-in's use and a day's more, or a full store when its best source is cheap) less what it holds,
 * from the best-value sources in turn (a local maker's stock, or a gateway), never more than its cash covers
 * (cashForInputs: what it couldn't afford is noted in inputsUnaffordable, by good). A local maker that runs out counts
 * the rest as customers it turned away. What arrives is what was ordered × the share of deliveries from that place that
 * get through; the buyer pays for what arrives, and one local haulage charge per place it bought from (for all that
 * place's goods together). Sets qualityF from what it will make with, and returns the check-in's deliveries.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line (its plan set)
 * @returns {Array<{from: string, to: string, good: string, units: number}>} what arrived, by source
 */
export function buyInputs(town, line) {
  const recipe = recipeOf(line);
  const deliveries = [];
  line.inputsUnaffordable = {};
  for (const dayTarget of inputTargets(line, false)) {
    let sources;
    if (dayTarget.ingredient) {
      const labour = labourCostAtFullEfficiency(line, recipe);
      const other = otherInputsPerUnit(town, recipe);
      const several = ingredientsOf(recipe, dayTarget.good).length > 1;
      sources = materialSources(town, dayTarget.good, dayTarget.ingredient.quality, line.speed, labour, other,
        dayTarget.ingredient.amount, several);
    } else {
      sources = [{ id: 'world', quality: null, price: importPrice(town, dayTarget.good, null) }];
    }
    // a cheap best source fills the store; otherwise a day's inputs beyond the check-in's use
    let target = dayTarget;
    if (sources.length && sourceIsCheap(town, dayTarget.good, sources[0])) {
      target = inputTargets(line, true).find(function (full) {
        return full.good === dayTarget.good && full.ingredient === dayTarget.ingredient;
      });
    }
    // what it holds and what is on the way to it both count (so a buyer whose truck is held up doesn't order again)
    let held;
    if (target.ingredient) {
      held = usableHeld(line, target.ingredient, true);
    } else {
      held = unitsHeld(line.inputStock, target.good, null) + unitsOnTheWay(line, target.good, null);
    }
    // whole units: enough for the check-in's use, and as near the target as whole units go without passing it
    let wanted = Math.max(Math.ceil(target.use - held - 1e-9), Math.floor(target.target - held + 1e-9));
    if (wanted <= 0) {
      continue;
    }
    for (const source of sources) {
      if (wanted <= 0) {
        break;
      }
      const perUnit = (source.price || 0) + localHaulagePerUnit(target.good);
      let affordable = wanted;
      if (perUnit > 0) {
        affordable = Math.floor(cashForInputs(town, line) / perUnit + 1e-9);
      }
      const order = Math.min(wanted, affordable);
      if (order > 0) {
        const got = buyFromSource(town, line, target.good, source, order);
        if (got.units > 0) {
          deliveries.push({ from: got.from, to: line.id, good: target.good, units: got.units });
        }
        wanted -= got.ordered;
      }
      if (wanted > 0 && affordable <= order) {
        // its cash ran out before the order was filled: it buys less, and makes less (makeOutput's inputShort)
        line.inputsUnaffordable[target.good] = (line.inputsUnaffordable[target.good] || 0) + wanted;
        break;
      }
    }
  }
  line.qualityF = stockQualityFactor(town, line, line.plan);
  line.eff = line.speed * line.qualityF;
  noteSupply(town, line);
  return deliveries;
}

/**
 * Notes, for the card, how well a line's inputs were supplied for its round: for each storable input (each ingredient
 * of its material), the share of the round's planned use it holds after buying (supplyShare, by good or
 * 'good|quality'), and for each ingredient the quality most of the round's use comes from and its blended factor
 * (ingredientFactors).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line, after buying its inputs
 * @returns {void}
 */
function noteSupply(town, line) {
  const recipe = recipeOf(line);
  line.supplyShare = {};
  line.ingredientFactors = [];
  for (const target of inputTargets(line)) {
    let held;
    let key = target.good;
    if (target.ingredient) {
      held = usableHeld(line, target.ingredient);
      key = target.good + '|' + target.ingredient.quality;
    } else {
      held = unitsHeld(line.inputStock, target.good, null);
    }
    line.supplyShare[key] = target.use > 1e-9 ? Math.min(1, held / target.use) : 1;
  }
  const material = materialOf(recipe);
  if (!material) {
    return;
  }
  const ingredients = ingredientsOf(recipe, material);
  for (const ingredient of ingredients) {
    const units = Math.max(1, line.plan) * ingredient.amount / inputFactor(line);
    const taken = takeIngredient(town, line, ingredient, units, ingredients.length > 1, false);
    line.ingredientFactors.push({ expected: ingredient.quality, mostly: taken.mostly, factor: taken.factor });
  }
}

/**
 * Orders whole units of an input from one source (stage 5: the goods come on a truck, loads.js): from a local maker's
 * stock (as much as it has, the rest counted as turned away), or through a gateway (as much as its trucks have room
 * for today). The goods leave the maker's stock now; they reach this line's stock, and are paid for with their local
 * haulage, when their truck arrives.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the buying production line
 * @param {string} good - the input
 * @param {object} source - from materialSources (a supplier line, or the world at a quality)
 * @param {number} wanted - whole units still wanted
 * @returns {{units: number, ordered: number, from: string}} units ordered (twice, for the callers' two uses) and where
 *   from
 */
function buyFromSource(town, line, good, source, wanted) {
  if (source.supplier) {
    const supplier = source.supplier;
    const onSale = currentStock(supplier);
    const ordered = Math.min(wanted, onSale);
    if (wanted > onSale) {
      supplier.unmetT = (supplier.unmetT || 0) + (wanted - onSale);
    }
    if (ordered > 0) {
      removeUnits(supplier.outputStock, good, supplier.quality, ordered);
      orderLoads(town, {
        seller: supplier.id, buyer: line.id, from: supplier.business.id, to: line.business.id, good,
        quality: supplier.quality, units: ordered, price: supplier.price,
      });
    }
    return { units: ordered, ordered, from: supplier.id };
  }
  const result = importGoods(town, line.id, good, source.quality, wanted);
  return { units: result.units, ordered: result.units, from: 'world' };
}

// --- making and selling

/**
 * Plans the check-in's output and puts a service's on sale. A storable good: the whole units it will make this
 * check-in (toMake), up to the plan, as far as its inputs support; they are made through the check-in's flows (stage
 * 3h: flowDue and makeDue), the rest at its next review (catchUpOutput), so a check-in's total is what it plans here (part of a
 * unit's work carries over). A service: as many units go on sale as it can make and its inputs support (each unit's
 * inputs are used when it's sold). Sets toMake, madeOfPlan and flowsSeen (a storable good), onSale, capT (what it
 * offered), atCap (whether it planned all it could make) and inputShort (stage 3f: whether its inputs held it to less
 * than its staff could make and it planned).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line (its capacity and plan set, its inputs bought)
 * @returns {void}
 */
export function makeOutput(town, line) {
  const good = productOf(line);
  const supported = unitsInputsSupport(line);
  if (isStorable(good)) {
    // a storable good plans on its inputs held and on the way: the flows make it as the loads land (makeUnits never
    // makes more than the inputs held support)
    const supportedSoon = unitsInputsSupport(line, true);
    const workLeft = Math.min(line.capWork, line.plan, supportedSoon);
    line.inputShort = wholeUnitsIn(supportedSoon) < wholeUnitsIn(Math.min(line.capWork, line.plan));
    const units = wholeUnitsIn(workLeft);
    line.toMake = units;
    line.madeOfPlan = 0;
    line.flowsSeen = 0;
    // the flow step the first flow after this review covers (time.js flowStepOf), for spreading the units over its
    // open hours
    line.planStep = flowStepOf(town.round, ((town.queue && town.queue.flowsDone) || 0) + 1);
    line.onSaleStart = currentStock(line);
    // a storable good's unfinished unit carries over when the line made all it could (so a joiner who makes 0.8 of a
    // chair a round finishes one in the next round); a line that made less than it could starts afresh
    if (units >= line.capT && supportedSoon >= line.capWork - 1e-9) {
      line.progress = Math.min(1 - 1e-9, Math.max(0, line.capWork - units));
    } else {
      line.progress = 0;
    }
    line.atCap = units >= line.capT;
    return;
  }
  // power and water offer all their staff can make into the grid, round the clock (dispatch.js), as far as their oil
  // goes: nothing is put on sale here (stage 3i)
  if (isUtility(line)) {
    line.inputShort = supported < line.capWork - 1e-9;
    line.onSale = 0;
    line.offered = line.capT;
    line.onSaleStart = 0;
    line.made = 0;
    line.atCap = true;
    return;
  }
  // meals and coffee: all the check-in's capacity their inputs support (made to order: an unsold offer costs nothing,
  // but the kitchen draws power and water for its plan over its open hours in the check-in's flows)
  const offered = wholeUnitsIn(Math.min(line.capT, supported));
  line.inputShort = wholeUnitsIn(supported) < wholeUnitsIn(Math.min(line.capT, line.plan));
  line.onSale = offered;
  line.offered = offered;
  line.onSaleStart = offered;
  line.made = 0;
  line.atCap = offered >= line.capT;
  line.planStep = flowStepOf(town.round, ((town.queue && town.queue.flowsDone) || 0) + 1);
  line.gridLostPart = 0;
}

/**
 * Makes some whole units of a storable good now, of what the line planned at its review: its inputs are used and the
 * units go into its output stock (never more than its inputs still support), counted in made, madeOfPlan and the
 * hour's record.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line (a storable good)
 * @param {number} units - whole units wanted
 * @returns {number} the units made
 */
function makeUnits(town, line, units) {
  const made = Math.min(units, wholeUnitsIn(unitsInputsSupport(line)));
  if (made <= 0) {
    return 0;
  }
  useInputs(town, line, made);
  addUnits(line.outputStock, productOf(line), line.quality, made);
  line.made = (line.made || 0) + made;
  line.madeOfPlan = (line.madeOfPlan || 0) + made;
  line.madeThisHour = (line.madeThisHour || 0) + made;
  return made;
}

/**
 * The share of a flow step's street time that falls in a line's opening hours (1 with no hours: open all day).
 *
 * @param {ProductionLine} line - the production line
 * @param {number} step - a flow step (time.js flowStepOf)
 * @returns {number} from 0 to 1
 */
export function openShareOfFlowStep(line, step) {
  const hours = line.profile.hours;
  if (!hours) {
    return 1;
  }
  const length = flowMinutes() / 60;
  const start = (step * length) % 24;
  const overlap = Math.max(0, Math.min(start + length, hours[1]) - Math.max(start, hours[0]));
  return overlap / length;
}

/**
 * How much of its plan a line should have made by the k-th flow since its review: the share of the open hours in the
 * flowsPerCheckIn flow steps after its review that fall in the first k (stage 3h: what it plans is made while it is
 * open), or k ÷ flowsPerCheckIn when none of those steps is open (a farm's night: spread evenly).
 *
 * @param {ProductionLine} line - the production line (planStep set at its review)
 * @param {number} flowsSeen - k, from 0 to flowsPerCheckIn
 * @returns {number} from 0 to 1
 */
export function flowShareBy(line, flowsSeen) {
  const flows = flowsPerCheckIn();
  let total = 0;
  let byNow = 0;
  for (let index = 0; index < flows; index++) {
    const share = openShareOfFlowStep(line, (line.planStep || 0) + index);
    total += share;
    if (index < flowsSeen) {
      byNow += share;
    }
  }
  if (total <= 1e-9) {
    return flowsSeen / flows;
  }
  return byNow / total;
}

/**
 * A flow (stage 3h): what a line making a storable good makes in it, of what it planned at its review. By the k-th
 * flow since then it has made floor(toMake × the share of its open hours in those flows so far) units (flowShareBy; k
 * counted up to flowsPerCheckIn: a line that sees more flows before its next review makes nothing more), so each flow
 * makes the difference from the last (as far as its inputs go), and a farm makes its produce while it is open. Counts
 * the flow as seen. Null for a line that doesn't make a storable good (or has nothing planned).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {number|null} whole units due in this flow, or null
 */
export function flowDue(town, line) {
  if (!isStorable(productOf(line))) {
    return null;
  }
  if (!(line.toMake > 0)) {
    return 0;
  }
  const flows = flowsPerCheckIn();
  line.flowsSeen = Math.min(flows, (line.flowsSeen || 0) + 1);
  const byNow = Math.floor(line.toMake * flowShareBy(line, line.flowsSeen) + 1e-9);
  const due = byNow - (line.madeOfPlan || 0);
  return Math.max(0, Math.min(due, wholeUnitsIn(unitsInputsSupport(line))));
}

/**
 * The whole units a line loses of some to a short grid (stage 3i): units × (1 − satisfaction), its parts of a unit
 * carried from flow to flow (line.gridLostPart) so that over a check-in it makes its units × its satisfaction.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} units - the units it would make (or offer) in the flow, possibly part of one
 * @param {number} satisfaction - the lower of its grid's power and water satisfactions, from 0 to 1
 * @returns {number} whole units lost
 */
function unitsLostToGrid(line, units, satisfaction) {
  const total = (line.gridLostPart || 0) + units * (1 - Math.max(0, Math.min(1, satisfaction)));
  const lost = Math.floor(total + 1e-9);
  line.gridLostPart = Math.max(0, total - lost);
  return lost;
}

/**
 * Makes a flow's units of a storable good (flowDue), less what a short grid takes (unitsLostToGrid): the lost units
 * count as done (so the catch-up doesn't make them), and the rest are made.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line (a storable good)
 * @param {number} due - whole units due in this flow
 * @param {number} satisfaction - the lower of its grid's power and water satisfactions, from 0 to 1
 * @param {number} [presence] - the share of the flow's hour its staff were at work (1 if left out)
 * @returns {number} the units made
 */
export function makeDue(town, line, due, satisfaction, presence = 1) {
  if (!(due > 0)) {
    return 0;
  }
  const lost = Math.min(due, unitsLostToGrid(line, due, satisfaction));
  line.madeOfPlan = (line.madeOfPlan || 0) + lost;
  line.lostToGridT = (line.lostToGridT || 0) + lost;
  const late = Math.min(due - lost, unitsLostToLateness(line, due - lost, presence));
  line.madeOfPlan += late;
  line.lostToLatenessT = (line.lostToLatenessT || 0) + late;
  return makeUnits(town, line, due - lost - late);
}

/**
 * The whole units a line loses of some because its staff weren't there for all of the flow's hour (stage 5: lateness
 * by hours missed): units × (1 − presence), its parts of a unit carried from flow to flow (line.lateLostPart). Lost
 * units count as done, so they aren't made up later.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} units - the units it would make (or offer) in the flow
 * @param {number} presence - the share of the hour its staff were at work (travel.js staffPresence)
 * @returns {number} whole units lost
 */
function unitsLostToLateness(line, units, presence) {
  const total = (line.lateLostPart || 0) + units * (1 - Math.max(0, Math.min(1, presence)));
  const lost = Math.floor(total + 1e-9);
  line.lateLostPart = Math.max(0, total - lost);
  return lost;
}

/**
 * What a café's or diner's line makes ready in a flow (stage 3i: what its kitchen draws power and water for): its
 * check-in's plan (at most what it offered) × the share of its open hours in the check-in's flows that fall in this
 * flow; nothing outside its open hours or after its check-in's flows.
 *
 * @param {ProductionLine} line - a line selling by opening hours
 * @param {number} step - the flow step
 * @returns {number} units, possibly part of one
 */
export function serviceUnitsInFlow(line, step) {
  if (!sellsByOpeningHours(line) || !(line.plan > 0) || !(line.offered > 0) || line.planStep === undefined) {
    return 0;
  }
  const flows = flowsPerCheckIn();
  if (step < line.planStep || step >= line.planStep + flows) {
    return 0;
  }
  let total = 0;
  for (let index = 0; index < flows; index++) {
    total += openShareOfFlowStep(line, line.planStep + index);
  }
  if (total <= 1e-9) {
    return 0;
  }
  return Math.min(line.plan, line.offered) * openShareOfFlowStep(line, step) / total;
}

/**
 * A café's or diner's offer cut by a short grid in a flow: its flow's units × (1 − satisfaction) come off what it has
 * on sale (whole units, the parts carried: unitsLostToGrid).
 *
 * @param {ProductionLine} line - a line selling by opening hours
 * @param {number} units - its units for the flow (serviceUnitsInFlow)
 * @param {number} satisfaction - the lower of its grid's power and water satisfactions, from 0 to 1
 * @param {number} [presence] - the share of the flow's hour its staff were at work (1 if left out)
 * @returns {void}
 */
export function cutServiceOffer(line, units, satisfaction, presence = 1) {
  const lost = unitsLostToGrid(line, units, satisfaction);
  if (lost > 0) {
    line.onSale = Math.max(0, (line.onSale || 0) - lost);
    line.lostToGridT = (line.lostToGridT || 0) + lost;
  }
  const late = unitsLostToLateness(line, units, presence);
  if (late > 0) {
    line.onSale = Math.max(0, (line.onSale || 0) - late);
    line.lostToLatenessT = (line.lostToLatenessT || 0) + late;
  }
}

/**
 * The catch-up at a line's review (stage 3h), before it closes its books and plans again: whatever of its last plan
 * the flows since its last review didn't make (the flows that fell after its review in the last check-in's queue) is
 * made now, so a check-in's output is exactly what it planned, whatever the queue's order; less what a short grid
 * takes at its latest flow's satisfaction (stage 3i).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {void}
 */
export function catchUpOutput(town, line) {
  if (line.toMake > 0 && isStorable(productOf(line))) {
    const left = line.toMake - (line.madeOfPlan || 0);
    if (left > 0) {
      makeDue(town, line, left, line.lastFlowShare ?? 1);
    }
  }
  line.toMake = 0;
  line.madeOfPlan = 0;
  line.flowsSeen = 0;
}

/**
 * Hands over units a line has just sold: from a storable good's stock, or out of a service's units on sale (using
 * each unit's inputs now).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the selling line
 * @param {number} units - whole units sold
 * @returns {void}
 */
export function takeSold(town, line, units) {
  const good = productOf(line);
  if (isStorable(good)) {
    removeUnits(line.outputStock, good, line.quality, units);
    return;
  }
  line.onSale = Math.max(0, (line.onSale || 0) - units);
  line.made = (line.made || 0) + units;
  line.madeThisHour = (line.madeThisHour || 0) + units;
  useInputs(town, line, units);
}

/**
 * A customer wanted more than a line had on sale: counts the units it couldn't sell as customers turned away.
 *
 * @param {ProductionLine} line - the line
 * @param {number} units - units it couldn't sell
 * @returns {void}
 */
export function noteTurnedAway(line, units) {
  if (units > 1e-9) {
    line.unmetT = (line.unmetT || 0) + units;
  }
}

// --- exports

/**
 * Does exporting pay? Only if the export price covers what a unit's inputs cost; wages are paid anyway, so they don't
 * count. Sets exportPays and exportInputs, and logs a decision when exportPays changes.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line that can export
 * @returns {void}
 */
export function noteExportPays(town, line) {
  const cost = line.cost;
  let inputs = 0;
  if (cost) {
    inputs = cost.total - (cost.parts.labour || 0);
  }
  const worldPrice = exportPrice(town, productOf(line), line.quality) ?? 0;
  const pays = worldPrice >= inputs;
  const outsidePrice = `$${worldPrice.toFixed(2)}`;
  const unitInputs = `$${inputs.toFixed(2)}`;
  if (line.exportPays !== undefined && pays !== line.exportPays) {
    let reason;
    if (pays) {
      reason = `Exporting again: the outside price (${outsidePrice}) covers a unit's inputs (${unitInputs})`;
    } else {
      reason = `Stopped exporting: the outside price (${outsidePrice}) is below a unit's inputs (${unitInputs})`;
    }
    decide(town, line, reason);
  }
  line.exportPays = pays;
  line.exportInputs = inputs;
}

/**
 * Whether an exporter is holding back (stage 5b, the one rule that makes a jam bite): it sends no more while a day's
 * worth of its exports (what its staff can make in a day) is still on the way to the road out. Sets exportsHeld, and
 * logs a decision when it changes.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line that can export
 * @returns {void}
 */
function noteExportsHeld(town, line) {
  const onTheWay = exportsOnTheWay(line);
  const aDaysWorth = Math.max(1, line.capDay || maxOutputOf(line));
  const held = onTheWay >= aDaysWorth;
  if (held !== Boolean(line.exportsHeld)) {
    const good = GOODS[productOf(line)].label.toLowerCase();
    if (held) {
      decide(town, line, `Holding back exports: ${onTheWay} of ${good}, a day's worth, still on the way to the road out`);
    } else {
      decide(town, line, `Exporting again: its ${good} got through to the road out`);
    }
  }
  line.exportsHeld = held;
}

/**
 * At a line's review, what the town left unsold goes abroad, if the line can export and exporting pays: a storable
 * good's stock (the exporter pays local haulage to the gateway), unless a day's worth of its exports is still on the
 * way (noteExportsHeld): then it stays in stock. (Power goes out at each flow, through the transformers: dispatch.js.)
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line
 * @returns {Array<{from: string, to: string, good: string, units: number}>} what went out
 */
export function exportLeftover(town, line) {
  const good = productOf(line);
  if (!isExporter(line) || !isStorable(good)) {
    return [];
  }
  noteExportPays(town, line);
  if (!line.exportPays) {
    return [];
  }
  const price = exportPrice(town, good, line.quality);
  const gateway = gatewayFor(town, line.id);
  const sent = currentStock(line);
  noteExportsHeld(town, line);
  if (sent <= 0 || !gateway || line.exportsHeld) {
    return [];
  }
  // the goods go on trucks to the road out; the outside world pays for them, and the exporter for their local haulage,
  // when they get there (stage 5: loads.js)
  removeUnits(line.outputStock, good, line.quality, sent);
  countThroughGateway(gateway, good, sent);
  orderLoads(town, {
    seller: line.id, buyer: 'world', from: line.business.id, to: gateway.id, good, quality: line.quality,
    units: sent, price,
  });
  return [{ from: line.id, to: gateway.id, good, units: sent }];
}

/**
 * Keeps a line's stocks within its storage caps at its review: unsold output of its current quality (a service keeps
 * none) and each input good; anything above is thrown away (wasteT; inputWasteT by good, its value written off).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line
 * @returns {void}
 */
export function trimStocks(town, line) {
  const product = productOf(line);
  if (isStorable(product)) {
    const held = currentStock(line);
    const kept = Math.min(held, storageCap(line.profile, product));
    setUnits(line.outputStock, product, line.quality, kept);
    line.wasteT = (line.wasteT || 0) + (held - kept);
  }
  dropEmpty(line.outputStock);
  const recipe = recipeOf(line);
  for (const good in recipe.inputs) {
    if (isUtilityGood(good) || !isStorable(good)) {
      continue;
    }
    const before = goodTotal(line.inputStock, good);
    trimGoodToCap(line.inputStock, good, storageCap(line.profile, good), 'newestFirst');
    const thrown = before - goodTotal(line.inputStock, good);
    if (thrown > 1e-9) {
      if (!line.inputWasteT) {
        line.inputWasteT = {};
      }
      line.inputWasteT[good] = (line.inputWasteT[good] || 0) + thrown;
      noteStockValue(line, -thrown * paidPrice(town, line, good, null));
    }
  }
  dropEmpty(line.inputStock);
}

/**
 * Gives a starting town's line some stock, so its first check-in isn't a famine: of each input, what it would buy at its
 * first review (inputTargets: a check-in at full capacity and a day's expected use more; given, not bought), and for a
 * storable good one check-in of output on sale, never past its cap.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a line of a starting town's business
 * @returns {void}
 */
export function stockStartingLine(town, line) {
  planCapacity(town, line);
  line.plan = line.capT;
  for (const target of inputTargets(line, false)) {
    const units = Math.ceil(target.target - 1e-9);
    if (target.ingredient) {
      addUnits(line.inputStock, target.good, target.ingredient.quality, units);
    } else {
      addUnits(line.inputStock, target.good, null, units);
    }
  }
  if (isStorable(productOf(line)) && !isExporter(line)) {
    addUnits(line.outputStock, productOf(line), line.quality, Math.min(line.capT, storageCap(line.profile, productOf(line))));
  }
}

/**
 * How much of a material one unit of a recipe takes, all its ingredients of that good together.
 *
 * @param {object} recipe - a per-unit recipe
 * @param {string} good - the material
 * @returns {number} units of the good a unit of output
 */
function ingredientTotal(recipe, good) {
  let total = 0;
  for (const ingredient of ingredientsOf(recipe, good)) {
    total += ingredient.amount;
  }
  return total;
}
