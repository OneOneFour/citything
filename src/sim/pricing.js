// pricing.js: Pricing: unit cost, the one pricing rule for every seller (each business's production lines price
// separately, and so does every rented home), and estimates for businesses that do not exist yet.

import { formatPrice, percent, sum } from './util.js';
import {
  BUSINESS_TYPES, EATEN_OUT, FOOD_GOODS, GOODS, LOCAL_MATERIALS, RECIPES, SETTINGS, canExport, inputYield, isExporter,
  isMaterial, isUtilityGood, ingredientsOf, productOf, materialOf, qualityIndex, qualityRecipe, recipeOf, satisfaction,
  secondaryOf, selfOpeningQualities,
} from './config.js';
import { exportPrice, importPrice } from './world.js';
import { decide, households, inputPrice, isUtility, linesMaking, rentals, staffOf } from './queries.js';
import { bestMaterial, labourCostAtFullEfficiency, materialSources, otherInputsPerUnit } from './production.js';
import { foodMoneyValue, foodOptions, weightedUnitsBefore, planFood, todaysWants } from './food.js';
import { expectedWage } from './business.js';

// --- unit cost

/**
 * Unit cost, worked out the same way for every seller: labour per unit (worker-days ÷ speed, at the wage), every other
 * input per unit at today's prices ÷ its yield; for a home, its daily upkeep. Also records the seller's worker-days
 * per unit (wdpu).
 *
 * @param {Town} town - the simulation state
 * @param {Line|Home} seller - the production line or rented home
 * @returns {{total: number, parts: Object<string, number>, good: string}} the cost of one unit in $, part by part
 *   (labour, then each input), and the good it is a unit of
 */
export function unitCost(town, seller) {
  const recipe = recipeOf(seller);
  const good = productOf(seller);
  const parts = {};
  if (seller.kind === 'residence') {
    // a home's daily upkeep, by the quality it was built to
    parts.parts = recipe.inputs.parts * importPrice(town, 'parts');
  } else {
    const perYield = seller.inputScale ?? 1 / (seller.eff || 1);
    // labour: the recipe's worker-days at its wage; like every other input, divided by efficiency. A utility also
    // counts idle staff time: it can't hire part of a worker, so one worker covering a small town's demand must be
    // paid for in full.
    const staffNumber = staffOf(town, seller).length;
    const sold = Math.max(seller.servedEMA || 0, 0.5 * (seller.staffCap || 0), 1e-9);
    if (recipe.labour > 0) {
      const workerDaysAtSpeed = recipe.labour / (seller.eff || seller.speed || 1);
      let idleWorkerDays = 0;
      if (isUtility(seller) && staffNumber > 0 && seller.servedEMA > 0) idleWorkerDays = staffNumber / sold;
      seller.wdpu = Math.max(workerDaysAtSpeed, idleWorkerDays);
    } else {
      seller.wdpu = 0;
    }
    parts.labour = seller.wage * seller.wdpu;
    for (const input in recipe.inputs) {
      if (isMaterial(input)) {
        parts[input] = materialCostPerUnit(town, seller, recipe, input);
      } else {
        parts[input] = recipe.inputs[input] * inputPrice(town, input) * perYield;
      }
    }
  }
  return { total: sum(parts), parts, good };
}

/**
 * The material in one unit of output: what today's reservations cost per unit it could make; or the best sources if
 * none.
 *
 * @param {Town} town - the simulation state
 * @param {Line} line - the production line buying the material
 * @param {object} recipe - its recipe (recipeOf)
 * @param {string} material - the material good (e.g. 'produce', 'timber')
 * @returns {number} the material's cost per unit of output, in $
 */
export function materialCostPerUnit(town, line, recipe, material) {
  if ((line.from || []).length && line.capT > 1e-9) {
    const reserved = line.from.reduce((total, reservation) => total + reservation.amount * reservation.price, 0);
    return reserved / line.capT;
  }
  const labour = labourCostAtFullEfficiency(line, recipe);
  const other = otherInputsPerUnit(town, recipe);
  const best = bestMaterial(town, recipe, material, line.speed || 1, labour, other);
  return best ? best.perUnit : 0;
}

// --- the pricing rule

/**
 * The share of revenue a seller keeps as profit (its 30-day averages), or 0 with no revenue.
 *
 * @param {Line|Home} seller - the seller
 * @returns {number} profit ÷ revenue
 */
function marginOf(seller) {
  return seller.revEMA > 0 ? seller.profitEMA / seller.revEMA : 0;
}

/**
 * Someone to lose customers to: another seller of the same quality; for food, also every other kind and quality of
 * food; for a rented home, any other rented home.
 *
 * @param {Town} town - the simulation state
 * @param {Line|Home} seller - the seller
 * @returns {boolean} true if it has a rival
 */
function hasRivals(town, seller) {
  if (seller.kind === 'residence') return rentals(town).some(home => home !== seller);
  const good = productOf(seller);
  if (FOOD_GOODS.includes(good)) return true;
  return linesMaking(town, good).filter(line => line.quality === seller.quality).length > 1;
}

/**
 * The same rule for every seller (production lines, utilities' included, and landlords): aim for cost × (1 + markup);
 * go above it only when sold out; cut towards cost when under-used with a same-quality rival; never go below cost; move
 * at most a small step a day. Sellers to the outside world take the world price for their quality. Sets price, cost,
 * target, priceWhy, util and margin, and logs a decision when the price has moved more than 5% since last logged.
 *
 * @param {Town} town - the simulation state
 * @param {Line|Home} seller - the production line or rented home setting its price
 * @returns {void}
 */
export function setPrice(town, seller) {
  const pricing = SETTINGS.pricing;
  const cost = unitCost(town, seller);
  const target = cost.total * (1 + seller.profile.markup);
  seller.cost = cost;
  seller.target = target;
  // a line that can export never sells in town for less than exporting would bring it, nor for more than importing
  // would cost its customers (so local trade always wins first and only the surplus goes abroad)
  let floor = 0;
  let cap = Infinity;
  if (isExporter(seller)) {
    floor = exportPrice(town, productOf(seller), seller.quality);
    cap = importPrice(town, productOf(seller), seller.quality) ?? Infinity;
  }
  if (floor && target <= floor) {
    seller.price = floor;
    seller.priceWhy =
      `Charging what exporting would bring (${formatPrice(floor)}), which is more than cost plus markup`;
    seller.util = 1;
    seller.margin = marginOf(seller);
    return;
  }
  let util = null;
  if (isFinite(seller.capEMA) && seller.capEMA > 0) util = seller.servedEMA / seller.capEMA;
  const rivals = hasRivals(town, seller);

  let next;
  let why;
  if (util !== null && seller.unmetEMA > pricing.soldOutAbove * seller.capEMA) {
    next = seller.price * (1 + pricing.step);
    if (seller.kind === 'residence') {
      why = `Full, with people wanting to move in, so raising the rent`;
    } else {
      const extra = seller.unmetEMA.toFixed(1);
      why = `Sold out: customers want about ${extra} more a day than it can make, so raising the price`;
    }
  } else if (util !== null && util < pricing.underUsedBelow && rivals) {
    next = Math.max(cost.total, seller.price * (1 - pricing.step));
    why = `Only ${percent(util)} busy, with rivals, so cutting the price to win customers`;
  } else {
    if (seller.price < target) {
      next = Math.min(target, seller.price * (1 + pricing.step));
    } else {
      next = Math.max(target, seller.price * (1 - pricing.step));
    }
    if (Math.abs(seller.price / target - 1) < 0.01) {
      why = 'Charging cost plus its markup';
    } else if (seller.price < target) {
      why = 'Raising the price towards cost plus markup';
    } else {
      why = 'Lowering the price towards cost plus markup';
    }
  }
  // never below cost or the export price; never above what importing would cost
  next = Math.min(Math.max(next, cost.total, floor), cap);
  // even a jump in cost passes through gradually (faster while under cost)
  const maxStepUp = seller.price < cost.total ? pricing.belowCostStep : pricing.step;
  if (next > seller.price * (1 + maxStepUp)) next = seller.price * (1 + maxStepUp);
  seller.price = next;
  seller.priceWhy = why;
  seller.util = util;
  seller.margin = marginOf(seller);
  if (Math.abs(seller.price / seller.priceLogged - 1) > 0.05) {
    const verb = seller.price > seller.priceLogged ? 'Raised' : 'Cut';
    const unit = GOODS[cost.good].unit;
    decide(town, seller, `${verb} the price to ${formatPrice(seller.price)} a ${unit}: ${why.toLowerCase()}`);
    seller.priceLogged = seller.price;
  }
}

// --- estimates for a business that doesn't exist yet: each of its lines' cost and price at a quality, with a given
// number of staff at 100% speed, and what each line would sell

/**
 * What a production line that doesn't exist yet would pay per unit, and charge, at a quality: staff at 100% speed, the
 * town's typical wage, and the best material sources it would find.
 *
 * @param {Town} town - the simulation state
 * @param {string} recipeKey - the recipe it would work to, e.g. 'meal'
 * @param {string|null} quality - the quality it would make (null for utilities)
 * @param {object} profile - its set-up from the business catalogue (maxOutput, markup, baseWage, ...)
 * @param {number} workers - how many staff it would have
 * @returns {{variable: number, labour: number, unit: number, yield: number, perWorker: number, capacity: number,
 *   price: number}} per-unit costs in $ (all of them, and labour alone), its efficiency, units a worker makes a day,
 *   units it could make a day, and the price it would charge
 */
export function estimateCost(town, recipeKey, quality, profile, workers) {
  const recipe = qualityRecipe(recipeKey, quality);
  const probe = { wage: expectedWage(town, profile), quality, speed: 1 };
  const material = materialOf(recipe);
  const labour100 = labourCostAtFullEfficiency(probe, recipe);
  const other = otherInputsPerUnit(town, recipe);
  let eff = 1;
  let materialCost = 0;
  if (material) {
    const best = bestMaterial(town, recipe, material, 1, labour100, other);
    if (best) {
      eff = best.eff;
      materialCost = best.perUnit;
    }
  }
  const labour = labour100 / eff;
  const variable = labour + other / eff + materialCost;
  const perWorker = eff / recipe.labour;
  const capacity = Math.min(profile.maxOutput, workers * perWorker);
  const unit = variable;
  const makes = RECIPES[recipeKey].makes;
  let price;
  if (canExport(makes, quality)) {
    price = Math.max(unit * (1 + profile.markup), exportPrice(town, makes, quality));
  } else {
    price = unit * (1 + profile.markup);
  }
  return { variable, labour, unit, yield: eff, perWorker, capacity, price };
}

/**
 * What one production line of a would-be business would earn a day at this quality. Demand comes from the buyers' own
 * rules: exporters sell all one worker makes; lines selling to households ask each household's diet planner what it
 * would buy at that price; utilities sell what cheaper local ones leave; material makers check which local buyers would
 * find them the cheapest source. Never more than its output cap, or what its crew cap of staff can make.
 *
 * @param {Town} town - the simulation state
 * @param {object} profile - the line's set-up from the business catalogue
 * @param {string|null} quality - the quality it would make
 * @returns {{units: number, price: number, workers: number, profit: number}} units it would sell a day, at what price,
 *   with how many staff, and its daily profit in $
 */
export function expectedLineProfit(town, profile, quality) {
  const estimate = estimateCost(town, profile.recipe, quality, profile, 1);
  const makes = RECIPES[profile.recipe].makes;
  const maxUnits = Math.min(profile.maxOutput, profile.maxCrew * estimate.perWorker);
  const nonLabour = estimate.variable - estimate.labour;
  let units;
  if (canExport(makes, quality) && !isUtilityGood(makes)) {
    units = Math.min(maxUnits, estimate.perWorker);
  } else if (FOOD_GOODS.includes(makes)) {
    units = Math.min(maxUnits, foodDemandAt(town, profile, quality, estimate.price));
  } else if (isUtilityGood(makes)) {
    units = Math.min(maxUnits, utilityDemandAt(town, makes, estimate.price));
  } else {
    units = Math.min(maxUnits, materialDemandAt(town, makes, quality, estimate.price));
  }
  const workers = Math.max(1, Math.ceil(units / estimate.perWorker - 1e-9));
  const profit = units * (estimate.price - nonLabour) - workers * expectedWage(town, profile);
  return { units, price: estimate.price, workers, profit };
}

/**
 * What a would-be business of one kind would earn a day at this quality: each of its lines' expected profit
 * (expectedLineProfit), and their sum.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue, e.g. 'cafe'
 * @param {string|null} quality - the quality it would make
 * @returns {{type: string, quality: (string|null), profit: number, lines: Object<string, object>}} its daily profit in
 *   $, and each line's estimate (units, price, workers, profit) by line key
 */
export function expectedProfit(town, type, quality) {
  const lines = {};
  let profit = 0;
  for (const lineKey in BUSINESS_TYPES[type].lines) {
    lines[lineKey] = expectedLineProfit(town, BUSINESS_TYPES[type].lines[lineKey], quality);
    profit += lines[lineKey].profit;
  }
  return { type, quality, profit, lines };
}

/**
 * How much food a new production line would sell a day at this price: each household's diet planner is offered it
 * alongside what it can already buy (and, for a café's kitchen, its second product too).
 *
 * @param {Town} town - the simulation state
 * @param {object} profile - the line's set-up from the business catalogue (its recipe and cuisine)
 * @param {string|null} quality - the quality it would sell
 * @param {number} price - its price per unit, in $
 * @returns {number} units of its main product a day (second-product units count at their share of a main unit)
 */
export function foodDemandAt(town, profile, quality, price) {
  const good = RECIPES[profile.recipe].makes;
  const meal = good === EATEN_OUT;
  const secondary = secondaryOf({ profile });
  const quality01 = satisfaction(quality);
  const cuisine = profile.cuisine || null;
  const candidates = [{
    key: 'candidate', good, quality, cuisine, firm: {}, price, q: quality01, trip: 0,
    portion: 1, home: !meal, out: meal, coffee: false, share: 1,
  }];
  if (secondary) {
    candidates.push({
      key: 'candidate2', good: secondary.good, quality, cuisine: null, firm: {},
      price: price * secondary.share, q: quality01, trip: 0, portion: 0, home: false, out: false,
      coffee: secondary.good === 'coffee', share: secondary.share, secondary: true,
    });
  }
  let demand = 0;
  for (const household of households(town)) {
    const budget = household.needs.food && household.needs.food.budget;
    if (!budget) continue;
    const wants = household.wantsToday || todaysWants(town, household);
    const options = [...foodOptions(town, household), ...candidates];
    const had = weightedUnitsBefore(household, wants);
    const plan = planFood(wants, had, options, household.portions, budget.total, foodMoneyValue(household));
    const units = plan.units;
    demand += (units.candidate || 0) + (units.candidate2 || 0) * (secondary ? secondary.share : 0);
  }
  return demand;
}

/**
 * A utility at this price sells what the town asks for, less what cheaper local utilities supply; nothing if the
 * world is cheaper.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the utility good ('power', 'water', 'transport')
 * @param {number} price - its price per unit, in $
 * @returns {number} units a day it would sell
 */
export function utilityDemandAt(town, good, price) {
  if (price > (importPrice(town, good) ?? Infinity)) return 0;
  const cheaperSupply = linesMaking(town, good)
    .filter(utility => utility.price < price)
    .reduce((total, utility) => total + (utility.capT || 0), 0);
  return Math.max(0, (town.svcDemand[good] || 0) - cheaperSupply);
}

/**
 * How much of a material a new local maker would sell a day at this quality and price: for each ingredient of each
 * local buyer (a production line), would it be that ingredient's cheapest source? Then it gets that ingredient.
 *
 * @param {Town} town - the simulation state
 * @param {string} material - the material good (e.g. 'produce')
 * @param {string|null} quality - the quality it would make
 * @param {number} price - its price per unit, in $
 * @returns {number} units a day local buyers would take
 */
export function materialDemandAt(town, material, quality, price) {
  let demand = 0;
  const buyers = LOCAL_MATERIALS[material].usedFor.flatMap(product => linesMaking(town, product));
  for (const buyer of buyers) {
    const recipe = recipeOf(buyer);
    const labour = labourCostAtFullEfficiency(buyer, recipe);
    const other = otherInputsPerUnit(town, recipe);
    const speed = buyer.speed || 1;
    const ingredients = ingredientsOf(recipe, material);
    const units = Math.max(buyer.servedEMA || 0, buyer.capT || 0);
    const severalIngredients = ingredients.length > 1;
    for (const ingredient of ingredients) {
      const expect = ingredient.quality;
      const need = ingredient.amount;
      const qualityYield = inputYield(qualityIndex(quality) - qualityIndex(expect));
      const effectiveYield = speed * (severalIngredients ? Math.min(1, qualityYield) : qualityYield);
      const best = materialSources(town, material, expect, speed, labour, other, need, severalIngredients)[0];
      if (qualityYield > 0 && (!best || (labour + other + need * price) / effectiveYield < best.unitCost)) {
        demand += units * need / Math.max(1e-9, buyer.eff || speed);
      }
    }
  }
  return demand;
}

/**
 * The most profitable quality for a new business of this kind (expectedProfit at each quality it opens at by itself).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue
 * @returns {object} the best expectedProfit result ({type, quality, profit, lines})
 */
export function bestQuality(town, type) {
  const estimates = selfOpeningQualities(type).map(quality => expectedProfit(town, type, quality));
  return estimates.sort((a, b) => b.profit - a.profit)[0];
}
