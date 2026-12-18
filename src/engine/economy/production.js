// production.js: Making things: utilities settled jointly, capacity, local materials (sourcing by cost per unit of
// output), shops' morning plans, what each line means to make, exports and buying the rest of a recipe. Orders for
// materials and the vans that bring them are deliveries.js's.
//
// Everything here is done by PRODUCTION LINES (entities.js): each business's lines make, buy and sell on their own, and
// pay and are paid from the business's till. Not to be confused with a recipe's INGREDIENTS (ingredientsOf in config.js):
// one good at one quality, e.g. "6 Standard baskets", each sourced on its own.

import {
  LOCAL_MATERIALS, SETTINGS, UTILITIES, WORLD, inputYield, isExporter, isMaterial, isStorable, isUtilityGood,
  ingredientsOf, productOf, materialOf, qualityIndex, recipeOf, staffSpeed, storageCap,
} from '../core/config.js';
import { SHOP_GOODS } from './needs.js';
import { exportPrice, worldQualities, importPrice } from './market.js';
import {
  availabilityOf, decide, inputPrice, isOpen, isUtility, linesMaking, productionLines, staffOf,
} from '../core/queries.js';
import { sell, trade } from '../core/ledger.js';
import {
  addUnits, dropEmpty, listByQuality, removeUnits, setUnits, trimGoodToCap, unitsHeld,
} from './inventory.js';

/**
 * How fast a production line's staff work on average (each worker's speed comes from their own wellbeing). A line with
 * no staff counts as full speed.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line whose staff to average
 * @returns {number} the average staff speed, 1 when there are no staff
 */
export function averageStaffSpeed(town, line) {
  const staff = staffOf(town, line);
  if (!staff.length) return 1;
  let totalSpeed = 0;
  for (const person of staff) {
    totalSpeed = totalSpeed + staffSpeed(person.wb);
  }
  return totalSpeed / staff.length;
}

// --- Utilities (power, water) are ordinary businesses whose goods have no quality. Local utilities feed
// each other (water needs power, power needs water...), so what each can make today is solved together: plan each
// one's capacity (output cap, staff × speed, inputs), then work out what share of the demand the town can get, local first
// and imports for the rest. If that share is short (local utilities can't cover demand and the good can't be
// imported), every buyer gets that share.

/**
 * Settles today's utilities together: each open utility line's capacity, the share of each utility good the town can
 * get (town.avail, and town.availU for utilities buying from each other), unmet demand counted against local
 * utilities, the order in which sellers supply (town.svcSellers) and the blended price (town.svcPrice).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function settleUtilities(town) {
  // Utilities get first call on each other's output (it's a small amount), so a shortage can't spiral them all down.
  const utilities = productionLines(town).filter(line => isOpen(line) && isUtility(line));
  town.availU = {};
  for (const good of UTILITIES) {
    town.avail[good] = 1;
    town.availU[good] = 1;
  }
  for (let round = 0; round < 6; round++) {
    for (const utility of utilities) {
      planCapacity(town, utility);
    }
    for (const good of UTILITIES) {
      const demand = town.svcDemand[good] || 0;
      const localCapacity = utilities
        .filter(utility => productOf(utility) === good)
        .reduce((total, utility) => total + utility.capT, 0);
      const importable = WORLD.sells[good] != null ? 1 : 0;
      const supply = localCapacity + importable * Math.max(0, demand - localCapacity);
      const utilitiesNeed = utilities.reduce(function (total, utility) {
        return total + (utility.capPlan || 0) * (recipeOf(utility).inputs[good] || 0);
      }, 0);
      const utilityDemand = Math.min(demand, utilitiesNeed);
      if (utilityDemand > 1e-9) {
        town.availU[good] = Math.min(1, supply / utilityDemand);
      } else {
        town.availU[good] = 1;
      }
      const otherDemand = demand - utilityDemand;
      if (otherDemand > 1e-9) {
        town.avail[good] = Math.min(1, Math.max(0, supply - utilityDemand) / otherDemand);
      } else {
        town.avail[good] = 1;
      }
    }
  }

  // demand the town can't meet counts against its local utilities, so they hire (or a new one opens)
  for (const good of UTILITIES) {
    const demand = town.svcDemand[good] || 0;
    const mine = utilities.filter(utility => productOf(utility) === good);
    const shortfall = demand * (1 - town.avail[good]);
    const localCapacity = mine.reduce((total, utility) => total + utility.capT, 0);
    if (shortfall > 1e-6) {
      for (const utility of mine) {
        let share;
        if (localCapacity > 0) {
          share = utility.capT / localCapacity;
        } else {
          share = 1 / mine.length;
        }
        utility.unmetT = (utility.unmetT || 0) + shortfall * share;
      }
    }
  }

  // who supplies first: local utilities cheaper than the world, then the world, then dearer local ones
  for (const good of UTILITIES) {
    const worldPrice = importPrice(town, good) ?? Infinity;
    const local = utilities
      .filter(utility => productOf(utility) === good && utility.capT > 0)
      .sort((a, b) => a.price - b.price);
    for (const utility of local) {
      utility.left = utility.capT;
    }
    town.svcSellers[good] = local;

    let need = town.svcDemand[good] || 0;
    let units = 0;
    let cost = 0;
    for (const utility of local.filter(seller => seller.price <= worldPrice)) {
      const taken = Math.min(need, utility.capT);
      units += taken;
      cost += taken * utility.price;
      need -= taken;
    }
    if (need > 0 && isFinite(worldPrice)) {
      units += need;
      cost += need * worldPrice;
    }

    if (units > 0) {
      town.svcPrice[good] = cost / units;
    } else if (local.length) {
      town.svcPrice[good] = Math.min(...local.map(utility => utility.price));
    } else if (isFinite(worldPrice)) {
      town.svcPrice[good] = worldPrice;
    } else {
      town.svcPrice[good] = town.svcPrice[good] || 2;
    }
  }
}

// --- Whole units. A line makes whole units only. Its WORK today (capWork) can be fractional: staff × speed ÷
// worker-days per unit, plus, for a storable good, the part of a unit carried over from yesterday (progress). What it
// can make today (capT) is the whole units in that work. A storable good's unfinished part carries over to tomorrow
// (settleWholeUnits); a service's part-made unit is lost.

/**
 * The work towards a storable good's next unit carried over from earlier days (0 for a service).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} part of a unit, 0 to just under 1
 */
export function carriedProgress(line) {
  if (isStorable(productOf(line))) {
    return line.progress || 0;
  }
  return 0;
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
 * At the end of the day, what's left of each line's work: a storable good keeps the part of a unit it worked on and
 * didn't finish (progress) for tomorrow: its work done today (making.js, which stops at its target, keeping the part
 * it carried over, or runs short when an input ran out) less the whole units it made. A service that made all it
 * could loses its part-made unit (partLostT, shown as waste).
 *
 * @param {Array<ProductionLine>} lines - the open production lines
 * @returns {void}
 */
export function settleWholeUnits(lines) {
  for (const line of lines) {
    line.partLostT = 0;
    if (isStorable(productOf(line))) {
      if (line.workAt !== undefined) {
        line.progress = Math.min(1 - 1e-9, Math.max(0, line.workAt - (line.madeSoFar || 0)));
      }
      continue;
    }
    const atCapacity = (line.made || 0) >= (line.capT || 0) - 1e-9 && line.capWork > 0;
    if (atCapacity) {
      line.partLostT = Math.max(0, line.capWork - line.capT);
    }
  }
}

/**
 * What a production line can make today before materials: the smaller of its output cap and what its staff can make.
 *   staff output = worker-days (cut by any input without a quality that didn't fully arrive) × efficiency ÷ worker-days
 *   per unit (+ for a storable good the part of a unit carried over)
 * A line that uses no local material finishes its plan here: its efficiency is just its staff's speed, its work today
 * (capWork) is that, and it can make the whole units in it (capT). Sets speed, from, staffCap, capPlan and limitBy
 * (and for such a line qualityF, eff, inputScale, capWork and capT).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line to plan
 * @returns {void}
 */
export function planCapacity(town, line) {
  const recipe = recipeOf(line);
  const staff = staffOf(town, line);
  let share = 1;
  let limitedBy = 'labour';
  // utilities get first call on each other's output (essential supply)
  for (const good in recipe.inputs) {
    if (isMaterial(good)) continue;
    let available;
    if (isUtility(line)) {
      if (isUtilityGood(good)) {
        available = town.availU[good];
      } else {
        available = 1;
      }
    } else {
      available = availabilityOf(town, good);
    }
    if (available < share - 1e-9) {
      share = available;
      limitedBy = good;
    }
  }
  line.speed = averageStaffSpeed(town, line);
  line.from = [];
  line.staffCap = staff.length * share * line.speed / recipe.labour;
  const outputCap = line.profile.maxOutput;
  let progress = 0;
  if (staff.length) {
    progress = carriedProgress(line);
  }
  line.capPlan = Math.min(outputCap, line.staffCap + progress);
  if (!staff.length) {
    line.limitBy = 'labour';
  } else if (outputCap < line.staffCap) {
    line.limitBy = 'outputCap';
  } else {
    line.limitBy = limitedBy;
  }
  if (!materialOf(recipe)) {
    line.qualityF = 1;
    line.eff = line.speed;
    line.inputScale = 1 / Math.max(1e-9, line.eff);
    line.capWork = line.capPlan;
    line.capT = wholeUnitsIn(line.capWork);
  }
}

// per unit of output at 100% efficiency: labour (worker-days at the wage) and qualityless inputs

/**
 * The wages in one unit of output at 100% efficiency: worker-days per unit at the line's wage.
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
 * The wages in one unit of output at the line's actual efficiency.
 *
 * @param {ProductionLine} line - the production line paying the wage
 * @param {object} recipe - its recipe
 * @returns {number} labour cost per unit
 */
export function labourCostPerUnit(line, recipe) {
  return labourCostAtFullEfficiency(line, recipe) / (line.eff || line.speed || 1);
}

/**
 * The cost of a recipe's inputs other than local materials (utilities and qualityless imports), per unit of output at
 * 100% efficiency, at today's prices.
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
 *   (labour + other inputs + this ingredient at this price) ÷ the efficiency it would run at (staff speed × the
 *   factor).
 * The factor is +10% per quality level above what the ingredient expects and −50% per level below. With several
 * ingredients the worst one sets the buyer's factor, so a better source can't lift it above 100% on its own (it's
 * counted as at most 1). So a better quality is worth its premium only if the extra efficiency saves more than it costs, and a worse
 * quality only if its discount beats the penalty. Local producers and the outside world compete on the same terms.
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
 * @returns {Array<object>} sources, cheapest first: {id, quality, price, supplier (a local maker's production line;
 *   local only), qualityYield, yield, unitCost}
 */
export function materialSources(town, good, expect, speed, labour, other, need, capAt1) {
  const local = linesMaking(town, good)
    .filter(supplier => supplier.price > 0)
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
    source.unitCost = (labour + other + need * source.price) / ((speed || 1) * countedYield);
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
 * @returns {Array<{ingredient: object, sources: Array<object>}>} one entry per ingredient of the material in the
 *   recipe
 */
export function ingredientSources(town, recipe, good, speed, labour, other) {
  const ingredients = ingredientsOf(recipe, good);
  const several = ingredients.length > 1;
  return ingredients.map(function (ingredient) {
    const sources = materialSources(town, good, ingredient.quality, speed, labour, other, ingredient.amount, several);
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
 * @returns {{F: number, eff: number, perUnit: number, best: Array<object>, ingredients: Array<object>}|null} F is the
 *   input quality factor, eff the efficiency, perUnit the material cost per unit of output, best each ingredient's
 *   cheapest source; null if some ingredient has no source
 */
export function bestMaterial(town, recipe, good, speed, labour, other) {
  const entries = ingredientSources(town, recipe, good, speed, labour, other);
  const best = entries.map(entry => entry.sources[0]);
  if (best.some(source => !source)) return null;
  const factor = worstIngredient(best.map(source => source.qualityYield));
  const eff = (speed || 1) * factor;
  const materialCost = entries.reduce((total, entry, i) => total + entry.ingredient.amount * best[i].price, 0);
  const ingredients = entries.map(entry => entry.ingredient);
  return { F: factor, eff: eff, perUnit: materialCost / eff, best: best, ingredients: ingredients };
}

/**
 * The factor an ingredient would get from its cheapest source, or 0 if it has none.
 *
 * @param {{ingredient: object, sources: Array<object>}} entry - one ingredient and its ranked sources
 * @returns {number} the cheapest source's quality factor
 */
function firstSourceYield(entry) {
  if (entry.sources[0]) {
    return entry.sources[0].qualityYield;
  }
  return 0;
}

/**
 * Fills every ingredient for some units of output at an input quality factor, taking from each ingredient's ranked
 * sources in turn, from a copy of what each source has left. Returns what each ingredient got and its blended factor;
 * when commit is true it also takes what was used off each local source's `left`.
 *
 * @param {Array<{ingredient: object, sources: Array<object>}>} entries - each ingredient and its ranked sources
 * @param {number} speed - the buyer's staff speed
 * @param {number} units - units of output to fill for
 * @param {number} factor - the input quality factor to fill at (a worse factor needs more material)
 * @param {boolean} commit - true to reserve the material from local sources
 * @returns {Array<{entry: object, need: number, got: number, factor: number, used: Array<object>}>} per ingredient:
 *   what it needed and got, its blended factor, and the {source, amount} it took from each source
 */
function fillIngredients(entries, speed, units, factor, commit) {
  const left = new Map();
  const results = [];
  for (const entry of entries) {
    const need = units * entry.ingredient.amount / (speed * factor);
    let got = 0;
    let yieldSum = 0;
    const used = [];
    for (const source of entry.sources) {
      if (got >= need - 1e-9) break;
      let key;
      if (source.supplier) {
        key = source.supplier.id;
      } else if (source.held !== undefined) {
        key = 'stock|' + source.quality;
      } else {
        key = 'world|' + source.quality;
      }
      let available;
      if (left.has(key)) {
        available = left.get(key);
      } else if (source.supplier) {
        available = source.supplier.left;
      } else if (source.held !== undefined) {
        available = source.held;
      } else {
        available = Infinity;
      }
      const amount = Math.max(0, Math.min(need - got, available));
      if (amount <= 1e-9) continue;
      left.set(key, available - amount);
      got += amount;
      yieldSum += amount * source.qualityYield;
      used.push({ source: source, amount: amount });
    }
    let ingredientFactor;
    if (got > 0) {
      ingredientFactor = yieldSum / got;
    } else {
      ingredientFactor = firstSourceYield(entry);
    }
    results.push({ entry: entry, need: need, got: got, factor: ingredientFactor, used: used });
  }
  if (commit) {
    for (const result of results) {
      for (const { source, amount } of result.used) {
        if (source.supplier) source.supplier.left -= amount;
      }
    }
  }
  return results;
}

/**
 * A buyer's ranked sources without the suppliers it has replaced for bad deliveries (step 2c-4b, deliveries.js:
 * buyer.replacedSources, by supplier line id or 'world'). If that would leave none, all of them.
 *
 * @param {ProductionLine} buyer - the production line buying
 * @param {Array<object>} sources - its ranked sources (materialSources)
 * @returns {Array<object>} the sources it still uses, in the same order
 */
function sourcesStillUsed(buyer, sources) {
  const replaced = buyer.replacedSources;
  if (!replaced) {
    return sources;
  }
  const kept = sources.filter(function (source) {
    if (source.held !== undefined) {
      return true;
    }
    let key = 'world';
    if (source.supplier) {
      key = source.supplier.id;
    }
    return !replaced[key];
  });
  if (kept.length) {
    return kept;
  }
  return sources;
}

/**
 * What a buyer already holds of a material, as sources for one ingredient that come before any seller (step 2c-4b:
 * stock is used first, so nothing it has paid for is left stranded): one for each quality it holds of the ingredient's
 * own quality or better (worse would cut its efficiency), at the price it last paid for it (or today's outside
 * price), its own quality first.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} buyer - the production line buying
 * @param {string} good - the material
 * @param {string} expect - the quality the ingredient expects
 * @param {number} labour - the buyer's labour cost per unit at 100% efficiency
 * @param {number} other - the buyer's other input cost per unit at 100% efficiency
 * @param {number} speed - the buyer's staff speed
 * @returns {Array<object>} sources like materialSources', with held (the units it holds) and id 'stock'
 */
function stockSources(town, buyer, good, expect, labour, other, speed) {
  const sources = [];
  for (const part of listByQuality(buyer.inputStock, good)) {
    if (part.units <= 1e-9) {
      continue;
    }
    const qualityYield = inputYield(qualityIndex(part.quality) - qualityIndex(expect));
    if (qualityYield < 1) {
      continue;
    }
    const paid = (buyer.inputPrices || {})[good + '|' + (part.quality || '')];
    const price = paid ?? importPrice(town, good, part.quality) ?? 0;
    sources.push({
      id: 'stock', quality: part.quality, price, held: part.units, qualityYield, yield: (speed || 1) * qualityYield,
      unitCost: (labour + other) / ((speed || 1) * qualityYield),
    });
  }
  sources.sort((a, b) => a.qualityYield - b.qualityYield);
  return sources;
}

/**
 * Local materials: each buyer (a production line) reserves material for as much output as its output cap and staff allow.
 * Every ingredient is filled from its own ranked sources (cheapest first); an ingredient's factor is the blend of what
 * filled it, and the buyer's input quality factor is its worst ingredient. Efficiency (staff speed × that factor)
 * divides every input of the recipe, so a worse factor means more material and more staff time per unit. A shortfall
 * on any ingredient lowers what it can make. Sets each buyer's from, capT, qualityF, eff, inputScale,
 * ingredientFactors, limitBy and inputs[good].
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the material, e.g. 'timber'
 * @returns {void}
 */
export function reserveMaterial(town, good) {
  const material = LOCAL_MATERIALS[good];
  // a supplier has the whole units it can make today and any it kept from before
  for (const supplier of linesMaking(town, good)) {
    supplier.left = (supplier.capT || 0) + currentStock(supplier);
  }
  const buyers = material.usedFor.flatMap(product => linesMaking(town, product));
  for (const buyer of buyers) {
    const recipe = recipeOf(buyer);
    const speed = buyer.speed || 1;
    const outputCap = buyer.profile.maxOutput;
    const labour = labourCostAtFullEfficiency(buyer, recipe);
    const other = otherInputsPerUnit(town, recipe);
    const entries = ingredientSources(town, recipe, good, speed, labour, other);
    for (const entry of entries) {
      entry.sources = [...stockSources(town, buyer, good, entry.ingredient.quality, labour, other, speed),
        ...sourcesStillUsed(buyer, entry.sources)];
    }

    // the factor depends on which sources fill each ingredient, and how much each needs depends on the factor: settle it
    let factor = worstIngredient(entries.map(firstSourceYield));
    let units = 0;
    let results = [];
    let progress = 0;
    if (buyer.staffCap > 0) {
      progress = carriedProgress(buyer);
    }
    for (let round = 0; round < 4 && factor > 0; round++) {
      units = Math.min(outputCap, buyer.staffCap * factor + progress);
      results = fillIngredients(entries, speed, units, factor, false);
      const newFactor = worstIngredient(results.map(result => result.factor));
      if (Math.abs(newFactor - factor) < 1e-6 || newFactor <= 0) break;
      factor = newFactor;
    }

    // what the ingredients can support at that factor, then reserve for it
    if (factor > 0) {
      const supported = results.map(function (result) {
        if (result.need > 1e-12) {
          return units * result.got / result.need;
        }
        return Infinity;
      });
      units = Math.min(units, ...supported);
    } else {
      units = 0;
    }
    if (units > 1e-9) {
      results = fillIngredients(entries, speed, units, factor, true);
    } else {
      results = [];
    }

    // the quality each ingredient would be bought at today (its best source that isn't stock), for topping up
    buyer.buyQualities = [];
    for (const entry of entries) {
      const seller = entry.sources.find(source => source.held === undefined);
      if (seller && !buyer.buyQualities.includes(seller.quality)) {
        buyer.buyQualities.push(seller.quality);
      }
    }
    buyer.from = [];
    for (const result of results) {
      for (const { source, amount } of result.used) {
        buyer.from.push({
          ingredient: result.entry.ingredient.quality,
          id: source.id,
          quality: source.quality,
          price: source.price,
          qualityYield: source.qualityYield,
          amount: amount,
        });
      }
    }
    buyer.capWork = units;
    buyer.capT = wholeUnitsIn(units);
    if (factor > 0) {
      buyer.qualityF = factor;
    } else if (entries[0] && entries[0].sources[0]) {
      buyer.qualityF = entries[0].sources[0].qualityYield;
    } else {
      buyer.qualityF = 1;
    }
    buyer.eff = speed * buyer.qualityF;
    buyer.inputScale = 1 / Math.max(1e-9, buyer.eff);
    buyer.ingredientFactors = results.map(result => ({ quality: result.entry.ingredient.quality, y: result.factor }));

    const roomUnderCap = outputCap - units;
    const roomStaff = buyer.staffCap * buyer.qualityF - units;
    if (roomUnderCap > 1e-6 && roomStaff > 1e-6 && buyer.staffCap > 0) {
      buyer.limitBy = good;
    } else if (roomUnderCap <= 1e-6) {
      buyer.limitBy = 'outputCap';
    } else if (buyer.limitBy === 'outputCap') {
      buyer.limitBy = 'labour';
    }

    // what it wanted and got, ingredient by ingredient (for the inspector)
    const wantedUnits = Math.min(outputCap, buyer.staffCap * buyer.qualityF);
    const ingredients = ingredientsOf(recipe, good).map(function (ingredient) {
      const forThisIngredient = buyer.from.filter(reservation => reservation.ingredient === ingredient.quality);
      return {
        quality: ingredient.quality,
        amount: ingredient.amount,
        wanted: wantedUnits * ingredient.amount / Math.max(1e-9, buyer.eff),
        got: forThisIngredient.reduce((total, reservation) => total + reservation.amount, 0),
      };
    });
    buyer.inputs[good] = { need: recipe.inputs[good], ingredients: ingredients };
    buyer.inputs[good].got = ingredients.reduce((total, ingredient) => total + ingredient.got, 0);
  }
}

/**
 * Lines that sell to households (shops, restaurants, coffee bars) decide each morning how much to make, before
 * customers arrive (the "newsvendor" choice). Make the forecast (a week's average of customers, served or turned away) plus a nudge set by the margin: a
 * missed sale costs the margin (price − input cost), a wasted unit costs its inputs (wages are paid either way). So a
 * high-margin line makes a little extra and a low-margin one a little less. Nothing carries over: leftovers are
 * wasted. The plan is whole units. Sets cr, plan and atCap.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line (a shop's, restaurant's or coffee bar's)
 * @returns {void}
 */
export function planProduction(town, line) {
  const cost = line.cost;
  const price = line.price || 1;
  let inputs;
  if (cost) {
    inputs = Math.max(0, cost.total - (cost.parts.labour || 0));
  } else {
    inputs = price * 0.5;
  }
  // the share of days it should cover demand
  const coverRatio = Math.min(0.95, Math.max(0.05, (price - inputs) / price));
  if (line.demEMA == null) {
    line.demEMA = line.capT * 0.6;
    line.demVar = Math.pow(line.capT * 0.15, 2);
  }
  // ≈ the normal quantile for the cover ratio
  const z = 4.91 * (Math.pow(coverRatio, 0.14) - Math.pow(1 - coverRatio, 0.14));
  line.cr = coverRatio;
  // in whole units: the target rounded to the nearest unit, at most the whole units it can make
  const target = line.demEMA + z * Math.sqrt(Math.max(0, line.demVar));
  line.plan = Math.max(0, Math.min(line.capT, Math.round(target)));
  line.atCap = line.plan >= line.capT - 1e-6;
  line.onHand = line.plan;
}

/**
 * A line selling a storable good to households (a grocery) plans to a target stock rather than making fresh each day:
 * the forecast (a week's average of customers, served or turned away) plus a margin for the day's ups and downs,
 * chosen to cover demand on stock.cover of days (leftovers are kept, so it aims high), at most its storage cap. Each
 * morning it makes what tops its stock up to the target, as far as it can. Sets cr, stockStart, targetStock, plan
 * (what it makes today), onHand (what it can sell today) and atCap.
 *
 * @param {ProductionLine} line - the production line (a grocery's)
 * @returns {void}
 */
export function planStockedProduction(line) {
  const coverRatio = SETTINGS.stock.cover;
  if (line.demEMA == null) {
    line.demEMA = line.capT * 0.6;
    line.demVar = Math.pow(line.capT * 0.15, 2);
  }
  const z = 4.91 * (Math.pow(coverRatio, 0.14) - Math.pow(1 - coverRatio, 0.14));
  // older stock of another quality (after a change of quality) takes room too, until it is sold
  const room = storageCap(line.profile, productOf(line)) - oldStockUnits(line);
  const target = Math.min(room, Math.round(line.demEMA + z * Math.sqrt(Math.max(0, line.demVar))));
  const stock = currentStock(line);
  line.cr = coverRatio;
  line.stockStart = stock;
  line.targetStock = target;
  line.plan = Math.max(0, Math.min(line.capT, target - stock));
  line.onHand = stock + line.plan;
  line.atCap = line.plan >= line.capT - 1e-6;
}

/**
 * What a line means to make today, in whole units: a shop its morning plan; an exporter (not a utility) that finds
 * exporting doesn't pay only what was ordered from it this morning less what it holds; anything else all it can
 * (capT). Called once
 * its orders are in (deliveries.js placeOrders: an order counts as served when it's placed).
 *
 * @param {ProductionLine} line - the production line (its day planned)
 * @returns {number} whole units
 */
export function dayTarget(line) {
  if (SHOP_GOODS.includes(productOf(line))) {
    return line.plan || 0;
  }
  if (!isUtility(line) && isExporter(line) && line.exportPays === false) {
    const ordered = Math.ceil((line.servedT || 0) - 1e-9);
    return Math.min(line.capT || 0, Math.max(0, ordered - currentStock(line)));
  }
  return line.capT || 0;
}

/**
 * A line's output stock of its current quality: what it sells as its own (stock of an older quality, from before a
 * change of quality, is sold apart: see oldStockOf).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} whole units
 */
export function currentStock(line) {
  return unitsHeld(line.outputStock, productOf(line), line.quality);
}

/**
 * A line's output stock of qualities other than its current one: made before it changed quality, and kept at the
 * quality it was made at until it is sold (at the price it had then: line.oldStockPrices).
 *
 * @param {ProductionLine} line - the production line
 * @returns {Array<{quality: string|null, units: number}>} each older quality it holds, and how many units of it
 */
export function oldStockOf(line) {
  const held = listByQuality(line.outputStock, productOf(line));
  return held.filter(part => part.quality !== line.quality);
}

/**
 * How many units of older qualities a line holds, all together (see oldStockOf).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} whole units
 */
export function oldStockUnits(line) {
  let units = 0;
  for (const part of oldStockOf(line)) {
    units += part.units;
  }
  return units;
}

/**
 * The price a line asks for its older stock of one quality: the price it had when it changed quality (its current
 * price if none was noted).
 *
 * @param {ProductionLine} line - the production line
 * @param {string|null} quality - the older quality
 * @returns {number} $ a unit
 */
export function oldStockPrice(line, quality) {
  const prices = line.oldStockPrices || {};
  return prices[quality || ''] ?? line.price;
}

/**
 * Sells units of a line's older stock (from before a change of quality) at their own quality and a price: paid for,
 * taken out of its output stock, and counted as its revenue and as old stock sold (oldStockSoldT), not as served, so
 * the forecast for what it makes now isn't moved. Once a quality's old stock is all sold, its noted price goes.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line selling it
 * @param {string} buyerId - who buys it (a household's id, or 'world')
 * @param {string|null} quality - the older quality
 * @param {number} units - whole units (no more than it holds)
 * @param {number} price - $ a unit
 * @returns {number} what the buyer paid, in $
 */
export function sellOldStock(town, line, buyerId, quality, units, price) {
  const good = productOf(line);
  const paid = trade(town, line.id, buyerId, good, units, price, quality);
  removeUnits(line.outputStock, good, quality, units);
  line.revT = (line.revT || 0) + units * price;
  line.oldStockSoldT = (line.oldStockSoldT || 0) + units;
  if (unitsHeld(line.outputStock, good, quality) <= 0) {
    dropEmpty(line.outputStock);
    if (line.oldStockPrices) {
      delete line.oldStockPrices[quality || ''];
    }
  }
  return paid;
}

/**
 * An exporter sells any older stock (from before a change of quality) to the outside world at the rollover, at its
 * own quality's world price (if the outside world buys that quality), before anything else.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - an exporting production line
 * @returns {void}
 */
export function sellOldStockAbroad(town, line) {
  const good = productOf(line);
  for (const part of oldStockOf(line)) {
    const price = exportPrice(town, good, part.quality);
    if (price == null) {
      continue;
    }
    sellOldStock(town, line, 'world', part.quality, part.units, price);
    line.exportT = (line.exportT || 0) + part.units;
  }
}

/**
 * Keeps a line's unsold output of its current quality as stock for tomorrow, up to its storage cap (less any older
 * stock still waiting to be sold); anything above the cap is thrown away (added to wasteT). A service keeps nothing.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} unsold - whole units of its current quality left unsold today (its stock included)
 * @returns {void}
 */
export function keepUnsold(line, unsold) {
  const product = productOf(line);
  let kept = 0;
  if (isStorable(product)) {
    const room = storageCap(line.profile, product) - oldStockUnits(line);
    kept = Math.min(room, Math.max(0, unsold));
  }
  setUnits(line.outputStock, product, line.quality, kept);
  dropEmpty(line.outputStock);
  line.wasteT = (line.wasteT || 0) + Math.max(0, unsold - kept);
}

/**
 * Uses some of an input from a line's input stock and works out the whole units to buy for the rest (rounded up).
 * Whatever is bought beyond what's needed is kept as input stock for tomorrow.
 *
 * @param {ProductionLine} line - the production line using the input
 * @param {string} good - the input, e.g. 'produce'
 * @param {string|null} quality - its quality (null for a good without one)
 * @param {number} needed - units of the input used today
 * @returns {number} whole units to buy, 0 or more
 */
function wholeUnitsToBuy(line, good, quality, needed) {
  const fromStock = removeUnits(line.inputStock, good, quality, needed);
  const toBuy = Math.ceil(needed - fromStock - 1e-9);
  return Math.max(0, toBuy);
}

/**
 * Adds what was bought of an input, less what of it was still needed after the stock, to the line's input stock.
 *
 * @param {ProductionLine} line - the production line
 * @param {string} good - the input, e.g. 'produce'
 * @param {string|null} quality - its quality (null for a good without one)
 * @param {number} bought - whole units bought
 * @param {number} stillNeeded - units of today's use that the stock didn't cover
 * @returns {void}
 */
function keepLeftover(line, good, quality, bought, stillNeeded) {
  addUnits(line.inputStock, good, quality, bought);
  removeUnits(line.inputStock, good, quality, stillNeeded);
  capInputStock(line, good);
}

/**
 * Keeps a line's input stock of a good (all its qualities together) within its storage cap: anything above it is
 * thrown away, the qualities first kept most recently first (recorded in inputWasteT, by good).
 *
 * @param {ProductionLine} line - the production line
 * @param {string} good - the input, e.g. 'produce'
 * @returns {void}
 */
export function capInputStock(line, good) {
  const thrown = trimGoodToCap(line.inputStock, good, storageCap(line.profile, good), 'newestFirst');
  if (thrown <= 0) {
    return;
  }
  if (!line.inputWasteT) {
    line.inputWasteT = {};
  }
  line.inputWasteT[good] = (line.inputWasteT[good] || 0) + thrown;
}

/**
 * Does exporting pay? Only if the outside price (less haulage) covers what a unit's inputs cost; wages are paid anyway,
 * so they don't count today. When it doesn't pay, the line makes only what the town buys: idle staff, losses, and in
 * time layoffs. So flooding the outside market (which pushes its price down) stops paying. Sets exportPays and
 * exportInputs, and logs a decision when exportPays changes.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line that can export
 * @returns {void}
 */
export function noteExportPays(town, line) {
  const cost = line.cost;
  let inputs;
  if (cost) {
    inputs = cost.total - (cost.parts.labour || 0);
  } else {
    inputs = 0;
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
 * A line that can export makes all it can; the outside world buys whatever the town didn't (its stock included, so
 * an exporter keeps none), at the world price less haulage.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the exporting production line
 * @param {number} made - units it made today
 * @returns {void}
 */
export function exportOutput(town, line, made) {
  const good = productOf(line);
  const toWorld = Math.max(0, currentStock(line) + made - (line.servedT || 0));
  setUnits(line.outputStock, good, line.quality, 0);
  dropEmpty(line.outputStock);
  line.made = made;
  if (toWorld > 0) {
    sell(town, line, 'world', good, toWorld, exportPrice(town, good, line.quality), line.quality);
    line.exportT = (line.exportT || 0) + toWorld;
  }
}

/**
 * Buying a utility, in whole units: from the cheapest local utility with room, then the outside world, then dearer
 * local ones, taking whole units from each. A household asks for its home's whole amount and gets the town's share of
 * it today (rounded down in a shortage), as much as it can pay for. A business (its building's meter) asks for whole
 * units already within today's share (its lines planned their output on it), so it gets them all; its demand counts
 * as what it would have asked for without the shortage.
 *
 * @param {Town} town - the simulation state
 * @param {string} buyerId - id of the household or business buying
 * @param {string} good - the utility, e.g. 'power'
 * @param {number} units - how much it asks for: whole units
 * @returns {{units: number, cost: number, local: number, localCost: number}} units got, what they cost, and how many
 *   came from local utilities and what those cost
 */
export function buyService(town, buyerId, good, units) {
  const buyer = town.byId[buyerId];
  const worldPrice = importPrice(town, good) ?? Infinity;
  const isHousehold = buyer.kind === 'household';
  const localSellers = town.svcSellers[good] || [];
  let want;
  if (isHousehold) {
    town.svcDemandT[good] += units;
    want = Math.floor(units * town.avail[good] + 1e-6);
  } else {
    town.svcDemandT[good] += units / Math.max(1e-9, town.avail[good]);
    want = units;
  }
  let got = 0;
  let cost = 0;
  let local = 0;
  let localCost = 0;

  /**
   * How much of an offer the buyer takes: whole units, no more than it still wants and, for a household, can pay for.
   *
   * @param {number} offered - units on offer
   * @param {number} price - unit price
   * @returns {number} units to take (never negative)
   */
  function amountToTake(offered, price) {
    let amount = Math.min(offered, want);
    if (isHousehold) {
      amount = Math.min(amount, Math.max(0, buyer.cash) / price);
    }
    return Math.max(0, Math.floor(amount + 1e-9));
  }

  /**
   * Buys what it can from one local utility, at its price, out of what it has left.
   *
   * @param {ProductionLine} seller - the local utility's production line
   * @returns {void}
   */
  function buyFromLocal(seller) {
    const amount = amountToTake(seller.left, seller.price);
    if (amount > 0) {
      sell(town, seller, buyerId, good, amount, seller.price, null);
      seller.left -= amount;
      want -= amount;
      got += amount;
      cost += amount * seller.price;
      local += amount;
      localCost += amount * seller.price;
    }
  }

  for (const seller of localSellers.filter(utility => utility.price <= worldPrice)) {
    buyFromLocal(seller);
  }
  if (isFinite(worldPrice)) {
    const amount = amountToTake(units, worldPrice);
    if (amount > 0) {
      trade(town, 'world', buyerId, good, amount, worldPrice, null);
      want -= amount;
      got += amount;
      cost += amount * worldPrice;
    }
  }
  for (const seller of localSellers.filter(utility => utility.price > worldPrice)) {
    buyFromLocal(seller);
  }
  return { units: got, cost: cost, local: local, localCost: localCost };
}

// --- The building's meter. A business's power and water come through one meter for the whole building: each day its
// lines' use is added up, rounded up once to whole units and bought (billMeter, which can be called again later in the
// day: it buys only what the meter is still short of), and the bill is split between the lines by their use
// (splitMeterBills). The part billed but not used is rounding waste.

/**
 * Adds a line's use of a utility today to its building's meter.
 *
 * @param {ProductionLine} line - the production line using it
 * @param {string} good - the utility, e.g. 'power'
 * @param {number} units - units used, possibly fractional
 * @returns {void}
 */
export function meterUse(line, good, units) {
  const business = line.business;
  if (!business.meterT) {
    business.meterT = {};
  }
  if (!business.meterT[good]) {
    business.meterT[good] = { used: 0, billed: 0, cost: 0, local: 0, localCost: 0, byLine: {} };
  }
  const meter = business.meterT[good];
  meter.used += units;
  meter.byLine[line.id] = (meter.byLine[line.id] || 0) + units;
}

/**
 * Bills a building's meters: for each utility, the whole units its use so far rounds up to, less what's already been
 * billed today, bought as one purchase (buyService).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {void}
 */
export function billMeter(town, business) {
  for (const good in business.meterT || {}) {
    const meter = business.meterT[good];
    const toBill = Math.ceil(meter.used - 1e-9) - meter.billed;
    if (toBill <= 0) {
      continue;
    }
    const bought = buyService(town, business.id, good, toBill);
    meter.billed += bought.units;
    meter.cost += bought.cost;
    meter.local += bought.local;
    meter.localCost += bought.localCost;
  }
}

/**
 * Splits each of a building's meter bills between its lines by their use today: each line's share of the units
 * billed and of the cost (line.meterT, for the line's ledger and its rounding), and the cost on its own tally of
 * money paid out (the purchase itself was the business's).
 *
 * @param {Business} business - the business
 * @returns {void}
 */
export function splitMeterBills(business) {
  for (const line of business.lines) {
    line.meterT = {};
  }
  for (const good in business.meterT || {}) {
    const meter = business.meterT[good];
    for (const line of business.lines) {
      const used = meter.byLine[line.id] || 0;
      let share = 0;
      if (meter.used > 1e-12) {
        share = used / meter.used;
      }
      line.meterT[good] = {
        used, billed: meter.billed * share, cost: meter.cost * share, local: meter.local * share,
        localCost: meter.localCost * share,
      };
      line.paidOutT += meter.cost * share;
    }
  }
}

/**
 * Every production line uses the rest of its recipe for what it made, divided by its efficiency: utility units go on
 * its building's meter (billed by billMeter), and qualityless imports (oil, a storable good) come from its input stock
 * (brought by this morning's van, deliveries.js); if a utility sold more than it ordered for and its stock runs short,
 * the rest is bought from the outside world in whole units there and then (rounded up, the part not used kept), so the
 * network never stalls.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} made - units it made today
 * @returns {void}
 */
export function buyRecipe(town, line, made) {
  const recipe = recipeOf(line);
  for (const good in recipe.inputs) {
    if (isMaterial(good)) continue;
    const units = made * recipe.inputs[good] * line.inputScale;
    if (isUtilityGood(good)) {
      meterUse(line, good, units);
    } else if (units > 1e-12) {
      const stockBefore = unitsHeld(line.inputStock, good, null);
      const toBuy = wholeUnitsToBuy(line, good, null, units);
      const stillNeeded = units - Math.min(stockBefore, units);
      trade(town, 'world', line.id, good, toBuy, importPrice(town, good), null);
      keepLeftover(line, good, null, toBuy, stillNeeded);
    }
  }
}
