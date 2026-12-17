// config.js: Configuration: reads TOWN_CONFIG (the three config/*.jsonc files), normalises recipes to per-unit amounts
// and builds the derived tables (qualities, services, local materials, specialities).

// The three config files, parsed: {economy, settings, town}. In the page, build.js puts them in at build time; in Node,
// src/sim-node.js reads config/*.jsonc and sets globalThis.TOWN_CONFIG before this module loads.
export const CONFIG = globalThis.TOWN_CONFIG;
if (!CONFIG) {
  throw new Error('No config: in Node, import src/sim-node.js rather than src/sim/index.js');
}
export const ECONOMY = CONFIG.economy;
export const SETTINGS = CONFIG.settings;
export const STARTING_TOWNS = CONFIG.town;
export const GOODS = ECONOMY.goods;
export const RECIPES = ECONOMY.recipes;
export const SECTORS = ECONOMY.sectors;
export const WORLD = ECONOMY.world;
export const HOMES = ECONOMY.homes;
export const QUALITIES = ECONOMY.qualities;

// --- recipes
// A recipe in the config is a batch: 'labour' worker-days and 'inputs' make 'output' units (1 if not given), e.g. one
// worker's day. The simulation works per unit, so each batch is divided through; the batch itself is kept
// (recipe.batch) for display.
// An input with a quality lists an amount per quality, e.g. "produce": {"standard": 6, "good": 4}; each is an
// INGREDIENT (one good at one quality, e.g. "6 Standard baskets"), sourced on its own. A plain number means the recipe's
// own quality. recipe.inputs[good] holds the total; recipe.ingredients the ingredients.
export const QUALITY_KEYS0 = ECONOMY.qualities.map(quality => quality.key);

/**
 * Turns one recipe from the config's batch form into per-unit amounts, in place, checking its inputs as it goes. It
 * keeps the original batch in recipe.batch and lists the inputs with a quality in recipe.ingredients.
 *
 * @param {string} sector - the sector the recipe belongs to, e.g. 'restaurant' (for error messages)
 * @param {string|null} recipeQuality - the quality this recipe is for, e.g. 'good'; null if the sector has one recipe
 * @param {object} recipe - the recipe from economy.jsonc, changed in place
 * @returns {void}
 */
function normaliseRecipe(sector, recipeQuality, recipe) {
  let recipeName = sector;
  if (recipeQuality) {
    recipeName = sector + ' / ' + recipeQuality;
  }
  const unitsPerBatch = recipe.output || 1;
  recipe.batch = {
    output: unitsPerBatch,
    labour: recipe.labour,
    inputs: JSON.parse(JSON.stringify(recipe.inputs)),
  };
  recipe.ingredients = [];
  for (const good in recipe.inputs) {
    const amount = recipe.inputs[good];
    if (!GOODS[good]) {
      throw new Error(`Recipe "${recipeName}" uses "${good}", which isn't a good in economy.jsonc`);
    }
    if (typeof amount === 'object') {
      // an amount per quality: one ingredient each
      if (!GOODS[good].hasQuality) {
        throw new Error(`Recipe "${recipeName}" gives ${good} a quality, but ${good} has none`);
      }
      for (const quality in amount) {
        if (!QUALITY_KEYS0.includes(quality)) {
          throw new Error(`Recipe "${recipeName}": "${quality}" isn't a quality`);
        }
        recipe.ingredients.push({ good: good, quality: quality, amount: amount[quality] / unitsPerBatch });
      }
      const batchTotal = Object.values(amount).reduce((total, ingredientAmount) => total + ingredientAmount, 0);
      recipe.inputs[good] = batchTotal / unitsPerBatch;
    } else {
      if (GOODS[good].hasQuality) {
        recipe.ingredients.push({ good: good, quality: recipeQuality, amount: amount / unitsPerBatch });
      }
      recipe.inputs[good] = amount / unitsPerBatch;
    }
  }
  recipe.labour /= unitsPerBatch;
  delete recipe.output;
}

for (const sector in RECIPES) {
  const sectorRecipe = RECIPES[sector];
  if (sectorRecipe.qualities) {
    for (const [recipeQuality, recipe] of Object.entries(sectorRecipe.qualities)) {
      normaliseRecipe(sector, recipeQuality, recipe);
    }
  } else {
    normaliseRecipe(sector, null, sectorRecipe);
  }
}

// catch typos in the config early: every recipe must make a known product (inputs are checked as they're read, above)
for (const sector in RECIPES) {
  if (!GOODS[RECIPES[sector].makes]) {
    throw new Error(`Recipe "${sector}" makes "${RECIPES[sector].makes}", which isn't a good in economy.jsonc`);
  }
}

// the food eaten away from home (meals), which each household limits to its own mealsOut a day
export const EATEN_OUT = Object.keys(GOODS).find(good => GOODS[good].eatenOut);

// The outside market trades every good that isn't local-only (meals, homes), at one base price per good and quality;
// haulage is added to imports and taken off exports. importOnly goods (groceries) are sold to the town but never bought
// from it.
export const LOCAL_ONLY = new Set([...WORLD.localOnly, 'labour']);

/**
 * Whether a good is only ever traded inside the town (meals, homes, labour, ...), never with the outside world.
 *
 * @param {string} good - e.g. 'meals'
 * @returns {boolean} true if the outside world neither buys nor sells it
 */
export function isLocalOnly(good) {
  return LOCAL_ONLY.has(good);
}

WORLD.sells = Object.fromEntries(Object.entries(WORLD.prices).filter(([good]) => !isLocalOnly(good)));
const IMPORT_ONLY = WORLD.importOnly || [];
WORLD.buys = Object.fromEntries(Object.entries(WORLD.sells).filter(([good]) => !IMPORT_ONLY.includes(good)));

// --- qualities
export const QUALITY_KEYS = QUALITIES.map(quality => quality.key);

/**
 * Where a quality sits in the list of qualities, lowest first.
 *
 * @param {string} quality - e.g. 'good'
 * @returns {number} its index in QUALITIES, or -1 if it isn't one
 */
export function qualityIndex(quality) {
  return QUALITY_KEYS.indexOf(quality);
}

/**
 * How much of a need one unit of a quality meets. A unit without a quality meets its need fully.
 *
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @returns {number} the share of the need met, 1 = all of it
 */
export function satisfaction(quality) {
  if (quality == null) {
    return 1;
  }
  return QUALITIES[qualityIndex(quality)].satisfaction;
}

/**
 * The name of a quality for display.
 *
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @returns {string} e.g. 'Good', or '' for no quality
 */
export function qualityLabel(quality) {
  if (quality == null) {
    return '';
  }
  return QUALITIES[qualityIndex(quality)].label;
}

// the quality gaps (input minus expected) economy.jsonc gives a yield for, e.g. [-3, ..., 3]
export const INPUT_QUALITY_GAPS = Object.keys(ECONOMY.inputQualityYield).map(Number);

/**
 * The input quality factor: how much an input of a different quality than the recipe expects changes what a business
 * gets out of it. Gaps beyond the ones in the config are treated as the nearest one listed.
 *
 * @param {number} gap - the input's quality index minus the expected quality's index
 * @returns {number} the yield factor, 1 = as expected
 */
export function inputYield(gap) {
  const smallestGap = Math.min(...INPUT_QUALITY_GAPS);
  const largestGap = Math.max(...INPUT_QUALITY_GAPS);
  const clampedGap = Math.max(smallestGap, Math.min(largestGap, gap));
  return ECONOMY.inputQualityYield[String(clampedGap)];
}

// --- derived tables
export const SERVICES = Object.keys(SECTORS).filter(sector => SECTORS[sector].service);
export const FOOD_SECTORS = Object.keys(SECTORS).filter(sector => GOODS[RECIPES[sector].makes].meets === 'food');

/**
 * A sector's recipe at one quality (sectors without qualities have a single recipe).
 *
 * @param {string} sector - e.g. 'farm'
 * @param {string|null} quality - e.g. 'good'; ignored for sectors with one recipe
 * @returns {object|undefined} the per-unit recipe, or undefined if the sector has no recipe at that quality
 */
export function qualityRecipe(sector, quality) {
  const recipe = RECIPES[sector];
  if (recipe.qualities) {
    return recipe.qualities[quality];
  }
  return recipe;
}

// --- restaurant specialities (economy.jsonc specs): the quality's recipe with each batch making outputFactor as many
// meals, plus extraInputs a batch. Built once per (sector, quality, speciality) and cached.
export const SPECS = ECONOMY.specs || {};
export const specialityRecipeCache = {};

/**
 * The recipe of a sector at one quality, adjusted for a speciality if it has one: each batch makes outputFactor as
 * many units and takes the speciality's extraInputs on top. The result is cached.
 *
 * @param {string} sector - e.g. 'restaurant'
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} spec - the speciality, e.g. 'bistro', or null for none
 * @returns {object|undefined} the per-unit recipe ({labour, inputs, ingredients, batch}), or undefined if there's none
 */
export function specialityRecipe(sector, quality, spec) {
  const base = qualityRecipe(sector, quality);
  if (!spec || !base) {
    return base;
  }
  const key = sector + '|' + quality + '|' + spec;
  if (specialityRecipeCache[key]) {
    return specialityRecipeCache[key];
  }
  const speciality = SPECS[spec];
  if (!speciality) {
    throw new Error(`"${spec}" isn't a speciality in economy.jsonc`);
  }
  const extraInputs = speciality.extraInputs || {};
  const perUnitFactor = 1 / (speciality.outputFactor || 1);
  const perBatch = 1 / (base.batch.output * (speciality.outputFactor || 1));
  const inputs = {};
  for (const good in base.inputs) {
    inputs[good] = base.inputs[good] * perUnitFactor;
  }
  for (const good in extraInputs) {
    inputs[good] = (inputs[good] || 0) + speciality.extraInputs[good] * perBatch;
  }
  const batchInputs = { ...base.batch.inputs };
  for (const good in extraInputs) {
    batchInputs[good] = (batchInputs[good] || 0) + speciality.extraInputs[good];
  }
  const recipe = {
    labour: base.labour * perUnitFactor,
    inputs: inputs,
    ingredients: base.ingredients.map(ingredient => ({ ...ingredient, amount: ingredient.amount * perUnitFactor })),
    batch: {
      output: base.batch.output * (speciality.outputFactor || 1),
      labour: base.batch.labour,
      inputs: batchInputs,
    },
  };
  specialityRecipeCache[key] = recipe;
  return recipe;
}

/**
 * The cuisine a place serves: its speciality's, or plain home-style cooking.
 *
 * @param {Line|object|null} place - the place's production line (or a would-be one, with a spec), if any
 * @returns {string} e.g. 'homestyle'
 */
export function cuisineOf(place) {
  if (place && place.spec) {
    return SPECS[place.spec].cuisine;
  }
  return 'homestyle';
}

/**
 * A second product from the same kitchen (a café's cups of coffee), as {good, share}. A unit takes share of a main
 * unit's kitchen time and inputs and is priced at share of the main price, so one capacity and one pricing rule cover
 * both.
 *
 * @param {Line|object|null} place - the place's production line (or a would-be one, with a spec), if any
 * @returns {{good: string, share: number}|null} its second product, or null if it has none
 */
export function secondaryOf(place) {
  if (place && place.spec && SPECS[place.spec].secondary) {
    return SPECS[place.spec].secondary;
  }
  return null;
}

/**
 * The per-unit recipe a node works to: a home's by how it was built, a production line's by sector, quality and
 * speciality.
 *
 * @param {Line|Home} node - a production line or a home
 * @returns {object} the recipe
 */
export function recipeOf(node) {
  if (node.kind === 'residence') {
    return qualityRecipe('residence', node.built);
  }
  return specialityRecipe(node.sector, node.quality, node.spec);
}

/**
 * The good a node produces: shelter for a home, its sector's product for a production line.
 *
 * @param {Line|Home} node - a production line or a home
 * @returns {string} the good, e.g. 'produce'
 */
export function productOf(node) {
  if (node.kind === 'residence') {
    return 'shelter';
  }
  return RECIPES[node.sector].makes;
}

/**
 * The qualities a sector has a recipe for.
 *
 * @param {string} sector - e.g. 'farm'
 * @returns {Array<string|null>} the quality keys, or [null] for a sector with a single recipe
 */
export function recipeQualities(sector) {
  if (RECIPES[sector].qualities) {
    return Object.keys(RECIPES[sector].qualities);
  }
  return [null];
}

// local materials: goods with a quality a town business makes that other businesses use as an input (produce, timber)
export const LOCAL_MATERIALS = {};
for (const sector in SECTORS) {
  const good = RECIPES[sector].makes;
  if (SECTORS[sector].service || !GOODS[good].hasQuality) {
    continue;
  }
  const boughtBy = Object.keys(SECTORS).filter(function (buyer) {
    return recipeQualities(buyer).some(quality => good in qualityRecipe(buyer, quality).inputs);
  });
  if (boughtBy.length) {
    LOCAL_MATERIALS[good] = { madeBy: sector, boughtBy: boughtBy };
  }
}

/**
 * Whether a good is a local material: made by a town business and used as an input by others (produce, timber).
 *
 * @param {string} good - e.g. 'timber'
 * @returns {boolean} true if it is a local material
 */
export function isMaterial(good) {
  return good in LOCAL_MATERIALS;
}

/**
 * The local material a recipe uses, if any (a recipe uses at most one; this is checked below).
 *
 * @param {object} recipe - a per-unit recipe
 * @returns {string|undefined} the material, e.g. 'produce', or undefined if it uses none
 */
export function materialOf(recipe) {
  return Object.keys(recipe.inputs).find(isMaterial);
}

for (const sector in RECIPES) {
  for (const quality of recipeQualities(sector)) {
    const materialCount = Object.keys(qualityRecipe(sector, quality).inputs).filter(isMaterial).length;
    if (materialCount > 1) {
      throw new Error(`Recipe ${sector}/${quality} uses ${materialCount} local materials; at most one is supported`);
    }
  }
}

/**
 * The ingredients of a recipe for one material (produce or timber): what quality each expects, and how much per unit.
 *
 * @param {object} recipe - a per-unit recipe
 * @param {string} good - the material, e.g. 'produce'
 * @returns {Array<{good: string, quality: string, amount: number}>} the ingredients of that good
 */
export function ingredientsOf(recipe, good) {
  return recipe.ingredients.filter(ingredient => ingredient.good === good);
}

/**
 * Whether a business of this sector and quality can export: the outside world buys its good at its quality.
 *
 * @param {string} sector - e.g. 'logging'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @returns {boolean} true if the outside world buys it
 */
export function canExport(sector, quality) {
  const price = WORLD.buys[RECIPES[sector].makes];
  if (price == null) {
    return false;
  }
  if (typeof price === 'number') {
    return true;
  }
  return quality != null && price[quality] != null;
}

/**
 * Whether a node is a production line that can sell its product to the outside world.
 *
 * @param {Entity|Line} node - any node or production line
 * @returns {boolean} true for an exporting line
 */
export function isExporter(node) {
  return node.kind === 'firm' && canExport(node.sector, node.quality);
}

// --- a worker's speed is simply their wellbeing: at 86% wellbeing they get 86% of a worker-day's work done
export const STARTING_WELLBEING = 0.85;                   // a starting household's wellbeing

/**
 * How fast a worker works: simply their wellbeing.
 *
 * @param {number} wellbeing - the worker's wellbeing, 0 to 1
 * @returns {number} the share of a worker-day's work they get done in a day
 */
export function staffSpeed(wellbeing) {
  return wellbeing;
}

// --- EFFICIENCY = staff wellbeing (their speed) × the input quality factor (inputYield). Every input of the recipe,
// labour included, is divided by it. There are no economies of scale for now.
// --- SIZE caps output: the most units a day; with the recipe's labour line it sets how many workers a production line
// can use

/**
 * The most workers a production line can use: enough to make its size's worth of units a day by its recipe, or its
 * set maxWorkers if it has no size (or its recipe needs no labour).
 *
 * @param {Line} line - the production line
 * @returns {number} the most staff it can use, at least 1
 */
export function maxWorkersOf(line) {
  const recipe = recipeOf(line);
  if (line.profile.size && recipe.labour > 0) {
    return Math.max(1, Math.ceil(line.profile.size * recipe.labour - 1e-9));
  }
  return line.profile.maxWorkers || 1;
}

/**
 * A good with its quality, for display, in lower case after the quality.
 *
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {string} good - e.g. 'produce'
 * @returns {string} e.g. 'Good produce', or 'water' with no quality
 */
export function qualityGoodLabel(quality, good) {
  if (quality) {
    return `${qualityLabel(quality)} ${GOODS[good].label.toLowerCase()}`;
  }
  return GOODS[good].label.toLowerCase();
}

/**
 * A good with its quality and speciality, for display.
 *
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {string} good - e.g. 'meals'
 * @param {string|null} spec - the speciality, e.g. 'bistro', or null
 * @returns {string} e.g. 'Good meals (bistro)'
 */
export function kindLabel(quality, good, spec) {
  let speciality = '';
  if (spec) {
    speciality = ` (${SPECS[spec].label.toLowerCase()})`;
  }
  return qualityGoodLabel(quality, good) + speciality;
}
