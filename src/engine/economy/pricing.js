// pricing.js: Pricing: unit cost, the one pricing rule for every seller (each business's production lines price
// separately, and so does every rented home), and estimates for businesses that do not exist yet.

import { checkInsPerDay, stepThisCheckIn } from '../core/time.js';
import { formatPrice, percent, sum } from '../core/util.js';
import {
  BUSINESS_TYPES, GOODS, lineAdds, LOCAL_MATERIALS, RECIPES, SETTINGS, buildingUpkeep, canExport, inputYield,
  isExporter, isMaterial, isStorable, isUtilityGood, ingredientsOf, productOf, materialOf, propertiesKey, qualityIndex,
  qualityRecipe, recipeOf, satisfaction, scaledCaps, selfOpeningQualities, staffSpeed, STARTING_WELLBEING,
} from '../core/config.js';
import { SHOP_GOODS, STAPLE_GOODS } from './needs.js';
import { exportPrice, importPrice } from './market.js';
import { decide, freeHomes, households, inputPrice, isUtility, linesMaking, rentals, staffOf } from '../core/queries.js';
import { gridCapacity, townDemandADay, tradesOutside } from './grid.js';
import {
  bestMaterial, inputFactor, labourCostAtFullEfficiency, materialSources, openShareInCheckIn, otherInputsPerUnit,
} from './production.js';
import { wouldBuyInADay } from './shopping.js';
import { propertyTaxPerDay } from './treasury.js';
import { expectedWage, qualitiesOpenNow } from './business.js';
import { chargeTownPrice, followsMarket, isTownOwned, marketMarkup } from './town-works.js';
import { claimRules } from '../world/claims.js';
import { fitFor } from '../world/fit.js';

// --- unit cost

/**
 * Unit cost, worked out the same way for every seller: labour per unit (worker-rounds ÷ efficiency, at the wage), and
 * every other input per unit at this round's prices ÷ its efficiency; for a home, a unit's share of its building's upkeep a
 * round. Also records the seller's worker-rounds per unit (wdpu).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|Home} seller - the production line or rented home
 * @returns {{total: number, parts: Object<string, number>, good: string}} the cost of one unit in $, part by part
 *   (labour, then each input), and the good it is a unit of
 */
export function unitCost(town, seller) {
  const good = productOf(seller);
  const parts = {};
  if (seller.kind === 'residence') {
    parts.upkeep = buildingUpkeep(seller) / seller.units.length;
    // the landlord passes the property tax on: it is part of the rent base (treasury.js)
    parts.tax = propertyTaxPerDay(town, seller) / seller.units.length;
  } else {
    const recipe = recipeOf(seller);
    const eff = seller.eff || seller.speed || 1;
    // labour: the recipe's worker-rounds at its wage, divided by efficiency (staff speed × input quality). A utility also
    // counts idle staff time: it can't hire part of a worker, so one worker covering a small town's demand must be
    // paid for in full (its sales counted as at least utilities.idleSalesFloorShare of what its staff can make)
    const staffNumber = staffOf(town, seller).length;
    const floorShare = SETTINGS.utilities.idleSalesFloorShare;
    const sold = Math.max(seller.servedEMA || 0, floorShare * (seller.staffCap || 0), 1e-9);
    if (recipe.labour > 0) {
      let idleWorkerRounds = 0;
      if (isUtility(seller) && staffNumber > 0 && seller.servedEMA > 0) idleWorkerRounds = staffNumber / sold;
      seller.wdpu = Math.max(recipe.labour / eff, idleWorkerRounds);
    } else {
      seller.wdpu = 0;
    }
    parts.labour = seller.wage * seller.wdpu;
    for (const input in recipe.inputs) {
      if (isMaterial(input)) {
        parts[input] = materialCostPerUnit(town, seller, recipe, input);
      } else {
        // other inputs are divided by the input quality factor only: a slow worker uses the same power and water
        parts[input] = recipe.inputs[input] * inputPrice(town, input, seller.id) / inputFactor(seller);
      }
    }
  }
  return { total: sum(parts), parts, good };
}

/**
 * The material in one unit of output, at the best sources the line could buy from now (its speed counted).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line buying the material
 * @param {object} recipe - its recipe (recipeOf)
 * @param {string} material - the material good (e.g. 'produce', 'timber')
 * @returns {number} the material's cost per unit of output, in $
 */
export function materialCostPerUnit(town, line, recipe, material) {
  const labour = labourCostAtFullEfficiency(line, recipe);
  const other = otherInputsPerUnit(town, recipe);
  const best = bestMaterial(town, recipe, material, line.speed || 1, labour, other);
  return best ? best.perUnit : 0;
}

// --- the pricing rule

/**
 * The share of revenue a seller keeps as profit (its averages), or 0 with no revenue.
 *
 * @param {ProductionLine|Home} seller - the seller
 * @returns {number} profit ÷ revenue
 */
function marginOf(seller) {
  return seller.revEMA > 0 ? seller.profitEMA / seller.revEMA : 0;
}

/**
 * Someone to lose customers to: another seller of the same quality; for a staple (food: groceries, meals), also every
 * other kind and quality of staple; for a rented home, any other rented home.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|Home} seller - the seller
 * @returns {boolean} true if it has a rival
 */
function hasRivals(town, seller) {
  if (seller.kind === 'residence') return rentals(town).some(home => home !== seller);
  const good = productOf(seller);
  if (STAPLE_GOODS.includes(good)) return true;
  return linesMaking(town, good).filter(line => line.quality === seller.quality).length > 1;
}

/**
 * The same rule for every seller (production lines, utilities' included, and landlords): aim for cost × (1 + markup);
 * go above it only when sold out; cut towards cost when under-used with a same-quality rival; never go below cost; move
 * at most a small step a day (a check-in's share of it at each check-in). Sellers to the outside world take the world price for their quality. Sets price, cost,
 * target, priceWhy, util and margin, and logs a decision when the price has moved more than 5% since last logged. A
 * business the town owns (the town water works) follows this same rule, with the markup of the private works that
 * makes the same thing, while the town's water follows the market (stage 3j); in Set price mode it charges the
 * player's price (stage 3d), and only its cost is worked out, for its card.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|Home} seller - the production line or rented home setting its price
 * @returns {void}
 */
export function setPrice(town, seller) {
  const pricing = SETTINGS.pricing;
  // the check-in's share of the day's step
  const step = stepThisCheckIn(pricing.stepPerDay);
  const cost = unitCost(town, seller);
  let markup = seller.profile.markup;
  if (followsMarket(town, seller)) {
    markup = marketMarkup(seller);
  }
  const target = cost.total * (1 + markup);
  seller.cost = cost;
  seller.target = target;
  if (isTownOwned(seller) && !followsMarket(town, seller)) {
    chargeTownPrice(town, seller);
    seller.util = null;
    if (isFinite(seller.capEMA) && seller.capEMA > 0) {
      seller.util = seller.servedEMA / seller.capEMA;
    }
    seller.margin = marginOf(seller);
    return;
  }
  // a line that can export never sells in town for less than exporting would bring it, nor for more than importing
  // would cost its customers (so local trade always wins first and only the surplus goes abroad); water, and power on
  // a grid with no transformer, can't go in or out, so neither bound holds (stage 3d). A power plant has no cap
  // (stage 3i: the grid takes the cheapest offers first, so a dearer plant just supplies less)
  let floor = 0;
  let cap = Infinity;
  if (isExporter(seller) && tradesOutside(town, seller)) {
    floor = exportPrice(town, productOf(seller), seller.quality);
    if (!isUtility(seller)) {
      cap = importPrice(town, productOf(seller), seller.quality) ?? Infinity;
    }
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
  // a home's waiting list raises its rent only while no rented home of its quality stands empty in town (those waiting
  // would move there instead): empty homes keep rents down (stage 3b)
  const waitingCounts = seller.kind !== 'residence' || !freeRentalAtQuality(town, seller.quality);
  if (util !== null && seller.unmetEMA > pricing.soldOutAbove * seller.capEMA && waitingCounts) {
    next = seller.price * (1 + step);
    if (seller.kind === 'residence') {
      why = `Full, with people wanting to move in, so raising the rent`;
    } else {
      const extra = seller.unmetEMA.toFixed(1);
      why = `Sold out: customers want about ${extra} more a day than it can make, so raising the price`;
    }
  } else if (util !== null && util < pricing.underUsedBelow && rivals) {
    next = Math.max(cost.total, seller.price * (1 - step));
    why = `Only ${percent(util)} busy, with rivals, so cutting the price to win customers`;
  } else {
    if (seller.price < target) {
      next = Math.min(target, seller.price * (1 + step));
    } else {
      next = Math.max(target, seller.price * (1 - step));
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
  const maxStepUp = seller.price < cost.total ? stepThisCheckIn(pricing.belowCostStepPerDay) : step;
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
 * Whether a rented home of a quality has room for another household somewhere in town (it stops at the first).
 *
 * @param {Town} town - the simulation state
 * @param {string} quality - the home quality, e.g. 'standard'
 * @returns {boolean} true if one is free
 */
function freeRentalAtQuality(town, quality) {
  for (const home of freeHomes(town)) {
    if (home.quality === quality) {
      return true;
    }
  }
  return false;
}

/**
 * What a production line that doesn't exist yet would pay per unit, and charge, at a quality: staff at a newcomer's
 * speed (STARTING_WELLBEING), the town's typical wage, and the best material sources it would find.
 *
 * @param {Town} town - the simulation state
 * @param {string} recipeKey - the recipe it would work to, e.g. 'meal'
 * @param {string|null} quality - the quality it would make (null for utilities)
 * @param {object} profile - its set-up from the business catalogue (maxOutput, markup, baseWage, ...)
 * @param {number} workers - how many staff it would have
 * @returns {{variable: number, labour: number, unit: number, yield: number, perWorker: number, capacity: number,
 *   price: number}} per-unit costs in $ (all of them, and labour alone), its efficiency, units a worker makes a round,
 *   units it could make a round, and the price it would charge
 */
export function estimateCost(town, recipeKey, quality, profile, workers) {
  const recipe = qualityRecipe(recipeKey, quality);
  // its staff are estimated at a newcomer's speed (from their wellbeing), not at full speed (stage 3b: a business opened
  // on full-speed figures found its real workers made less)
  const speed = staffSpeed(STARTING_WELLBEING);
  const probe = { wage: expectedWage(town, profile), quality, speed };
  const material = materialOf(recipe);
  const labour100 = labourCostAtFullEfficiency(probe, recipe);
  const other = otherInputsPerUnit(town, recipe);
  let factor = 1;
  let materialCost = 0;
  if (material) {
    const best = bestMaterial(town, recipe, material, speed, labour100, other);
    if (best) {
      factor = best.F;
      materialCost = best.perUnit;
    }
  }
  // speed divides the labour only; the input quality factor divides every input
  const eff = speed * factor;
  const labour = labour100 / eff;
  const variable = labour + other / factor + materialCost;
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
 * What one production line of a would-be business would earn a round at this quality. Demand comes from the buyers' own
 * rules: exporters sell all one worker makes; lines selling to households ask each household's diet planner what it
 * would buy at that price; utilities sell what cheaper local ones leave; material makers check which local buyers would
 * find them the cheapest source. Never more than its output cap, or what its crew cap of staff can make.
 *
 * @param {Town} town - the simulation state
 * @param {object} profile - the line's set-up from the business catalogue
 * @param {string|null} quality - the quality it would make
 * @returns {{units: number, price: number, workers: number, profit: number}} units it would sell a round, at what price,
 *   with how many staff, and its profit a round in $
 */
export function expectedLineProfit(town, profile, quality) {
  const estimate = estimateCost(town, profile.recipe, quality, profile, 1);
  const makes = RECIPES[profile.recipe].makes;
  const maxUnits = Math.min(profile.maxOutput, profile.maxCrew * estimate.perWorker);
  const nonLabour = estimate.variable - estimate.labour;
  let units;
  if (canExport(makes, quality) && !isUtilityGood(makes)) {
    units = Math.min(maxUnits, estimate.perWorker);
  } else if (SHOP_GOODS.includes(makes)) {
    units = Math.min(maxUnits, shopDemandAt(town, profile, quality, estimate.price));
  } else if (isUtilityGood(makes)) {
    units = Math.min(maxUnits, utilityDemandAt(town, makes, estimate.price));
  } else {
    units = Math.min(maxUnits, materialDemandAt(town, makes, quality, estimate.price));
  }
  const workers = Math.max(1, Math.ceil(units / estimate.perWorker - 1e-9));
  // an exporter sells what it makes at the gateway, so it earns the export price for it (stage 3b: valuing it at its
  // own cost-plus price let a business open on a profit that its layoff rule then found wasn't there)
  let earns = estimate.price;
  if (canExport(makes, quality) && !isUtilityGood(makes)) {
    earns = exportPrice(town, makes, quality);
  }
  const profit = units * (earns - nonLabour) - workers * expectedWage(town, profile);
  return { units, price: earns, workers, profit };
}

/**
 * The share of its most land a would-be farm or logging camp would claim (stage 3g): from the fit check (the yard and
 * the claim it would get, kept through a building pass), or a whole claim where none fits yet (so the town can say
 * what one would earn, and that land is what's missing). Undefined for a kind that claims no land.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue
 * @returns {number|undefined} tiles it would claim ÷ maxClaimTiles
 */
export function wouldClaimShare(town, type) {
  const rules = claimRules(type);
  if (!rules) {
    return undefined;
  }
  const fit = fitFor(town, type);
  if (!fit.fits) {
    return 1;
  }
  return Math.min(1, fit.claimTiles / rules.max);
}

/**
 * What a would-be business of one kind would earn a day at this quality: each of its lines' expected profit
 * (expectedLineProfit), and their sum. A farm's or logging camp's caps are scaled by the land it would claim.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue, e.g. 'cafe'
 * @param {string|null} quality - the quality it would make
 * @param {number} [claimShare] - for a farm or logging camp, the share of its most land it would claim (worked out by
 *   wouldClaimShare if not given)
 * @returns {{type: string, quality: (string|null), profit: number, lines: Object<string, object>,
 *   claimShare: (number|undefined)}} its profit a day in $, each line's estimate (units, price, workers, profit) by line
 *   key, and the claim share it was worked out for
 */
export function expectedProfit(town, type, quality, claimShare) {
  const share = claimShare ?? wouldClaimShare(town, type);
  const lines = {};
  let profit = 0;
  for (const lineSetup of BUSINESS_TYPES[type].lines) {
    let profile = lineSetup;
    if (share !== undefined) {
      const caps = scaledCaps(lineSetup, share);
      profile = { ...lineSetup, maxOutput: caps.maxOutput, maxCrew: caps.maxCrew };
    }
    lines[lineSetup.key] = expectedLineProfit(town, profile, quality);
    profit += lines[lineSetup.key].profit;
  }
  return { type, quality, profit, lines, claimShare: share };
}

// how many households a would-be shop's demand is worked out from: a sample spread evenly over the town, scaled up, so
// the estimate costs the same however big the town is
const DEMAND_SAMPLE = 40;

/**
 * How much a new production line selling to households (food, coffee) would sell a day at this price: each household
 * plans a whole day's wants, at the check-ins the line would be open, with it offered alongside what they can already
 * buy (shopping.js wouldBuyInADay). Worked out from an even sample of at most DEMAND_SAMPLE households and scaled up to
 * the town.
 *
 * @param {Town} town - the simulation state
 * @param {object} profile - the line's set-up from the business catalogue (its recipe, its hours and what it adds)
 * @param {string|null} quality - the quality it would sell
 * @param {number} price - its price per unit, in $
 * @returns {number} units a day
 */
export function shopDemandAt(town, profile, quality, price) {
  const good = RECIPES[profile.recipe].makes;
  const adds = lineAdds(profile);
  const candidate = {
    key: 'candidate', good, quality, adds, addsKey: propertiesKey(adds), firm: {}, price, q: satisfaction(quality),
  };
  const all = households(town);
  if (!all.length) {
    return 0;
  }
  const openCheckIns = [];
  for (let checkIn = 0; checkIn < checkInsPerDay(); checkIn++) {
    // a shop selling from stock sells at any check-in; a kitchen or coffee bar only in its hours
    if (isStorable(good) || openShareInCheckIn(profile, checkIn) > 1e-9) {
      openCheckIns.push(checkIn);
    }
  }
  const stride = Math.max(1, Math.floor(all.length / DEMAND_SAMPLE));
  let demand = 0;
  let sampled = 0;
  for (let i = 0; i < all.length; i += stride) {
    sampled++;
    demand += wouldBuyInADay(town, all[i], candidate, openCheckIns);
  }
  return demand * all.length / sampled;
}

/**
 * A utility at this price sells what the town asks for a day (grid.js townDemandADay), less what cheaper plants (and
 * for power, transformers when importing is cheaper) could supply in a day.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the utility good ('power' or 'water')
 * @param {number} price - its price per unit, in $
 * @returns {number} units a day it would sell
 */
export function utilityDemandAt(town, good, price) {
  let cheaperSupply = linesMaking(town, good)
    .filter(utility => utility.price < price)
    .reduce((total, utility) => total + (utility.capDay || 0), 0);
  if (good === 'power' && (importPrice(town, good) ?? Infinity) < price) {
    cheaperSupply += gridCapacity(town) * 24;
  }
  return Math.max(0, townDemandADay(town, good) - cheaperSupply);
}

/**
 * How much of a material a new local maker would sell a round at this quality and price: for each ingredient of each
 * local buyer (a production line), would it be that ingredient's cheapest source? Then it gets that ingredient.
 *
 * @param {Town} town - the simulation state
 * @param {string} material - the material good (e.g. 'produce')
 * @param {string|null} quality - the quality it would make
 * @param {number} price - its price per unit, in $
 * @returns {number} units a round local buyers would take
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
      const countedYield = severalIngredients ? Math.min(1, qualityYield) : qualityYield;
      const best = materialSources(town, material, expect, speed, labour, other, need, severalIngredients, true)[0];
      // labour is divided by speed and the quality yield; materials and other inputs by the quality yield only
      const unitCost = labour / (speed * countedYield) + (other + need * price) / countedYield;
      if (qualityYield > 0 && (!best || unitCost < best.unitCost)) {
        demand += units * need / inputFactor(buyer);
      }
    }
  }
  return demand;
}

/**
 * The most profitable quality for a new business of this kind (expectedProfit at each quality it can open at by itself
 * now: qualitiesOpenNow; all its qualities if the town is too small for any, as for the debug tool).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue
 * @returns {object} the best expectedProfit result ({type, quality, profit, lines})
 */
export function bestQuality(town, type) {
  const open = qualitiesOpenNow(town, type);
  const estimates = (open.length ? open : selfOpeningQualities(type)).map(quality => expectedProfit(town, type, quality));
  return estimates.sort((a, b) => b.profit - a.profit)[0];
}
