// config.js: Configuration: reads TOWN_CONFIG (the config/*.jsonc files and the building files), normalises recipes
// to per-unit amounts, checks the business catalogue and the home types, and builds the derived tables (qualities,
// utilities, local materials, each home type's list of units).

// The config files, parsed: {economy, settings, needs, town, behaviour, traffic, zoning, buildings}, where buildings holds each
// building file of config/buildings, {homes: {...}, businesses: {...}} by key, in the order economy.jsonc lists them.
// In the page, build-page.js puts them in at build time; in Node, tests/engine-node.js reads them (src/config-files.js) and
// sets globalThis.TOWN_CONFIG before this module loads.
export const CONFIG = globalThis.TOWN_CONFIG;
if (!CONFIG) {
  throw new Error('No config: in Node, import tests/engine-node.js rather than src/engine/index.js');
}
export const ECONOMY = CONFIG.economy;
export const SETTINGS = CONFIG.settings;
export const NEEDS_CONFIG = CONFIG.needs;
export const STARTING_TOWNS = CONFIG.town;
// how people behave (step 2c-4c): stockpiling at home, people's days, waits and retries
export const BEHAVIOUR = CONFIG.behaviour;
// the traffic engine's numbers (traffic.jsonc): lanes, vehicles, junctions, walking
export const TRAFFIC = CONFIG.traffic;
// the conditions a player can paint on zoned land (zoning.jsonc), in the order the map's layer keeps them
export const CONDITIONS = CONFIG.zoning.conditions;
export const GOODS = ECONOMY.goods;
export const RECIPES = ECONOMY.recipes;
// the business catalogue: one entry per business file (config/buildings), by key
export const BUSINESS_TYPES = CONFIG.buildings.businesses;
export const ROLES = ECONOMY.roles;
export const WORLD = ECONOMY.world;
export const HOMES = ECONOMY.homes;
// the home types: one entry per home file (config/buildings), by key
export const HOME_TYPES = CONFIG.buildings.homes;
// the buildings the town owns and the player places (stage 3c: transformers)
export const CIVIC_TYPES = CONFIG.buildings.civic || {};
export const QUALITIES = ECONOMY.qualities;

// --- recipes
// A recipe in the config is a batch: 'labour' worker-rounds and 'inputs' make 'output' units (1 if not given), e.g. one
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
 * @param {string} recipeKey - the recipe's name in economy.jsonc, e.g. 'meal' (for error messages)
 * @param {string|null} recipeQuality - the quality this recipe is for, e.g. 'good'; null if there is one recipe for all
 * @param {object} recipe - the recipe from economy.jsonc, changed in place
 * @returns {void}
 */
function normaliseRecipe(recipeKey, recipeQuality, recipe) {
  let recipeName = recipeKey;
  if (recipeQuality) {
    recipeName = recipeKey + ' / ' + recipeQuality;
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

for (const recipeKey in RECIPES) {
  const recipeEntry = RECIPES[recipeKey];
  if (recipeEntry.qualities) {
    for (const [recipeQuality, recipe] of Object.entries(recipeEntry.qualities)) {
      normaliseRecipe(recipeKey, recipeQuality, recipe);
    }
  } else {
    normaliseRecipe(recipeKey, null, recipeEntry);
  }
}

// catch typos in the config early: every recipe must make a known product (inputs are checked as they're read, above)
for (const recipeKey in RECIPES) {
  if (!GOODS[RECIPES[recipeKey].makes]) {
    throw new Error(`Recipe "${recipeKey}" makes "${RECIPES[recipeKey].makes}", which isn't a good in economy.jsonc`);
  }
}

// and every line in the business catalogue must have its own key and name a recipe and a role
for (const type in BUSINESS_TYPES) {
  const keys = new Set();
  for (const lineSetup of BUSINESS_TYPES[type].lines) {
    const where = `Business "${type}", line "${lineSetup.key}"`;
    if (!lineSetup.key || keys.has(lineSetup.key)) {
      throw new Error(`${where}: every line needs a key of its own`);
    }
    keys.add(lineSetup.key);
    if (!RECIPES[lineSetup.recipe]) {
      throw new Error(`${where}: "${lineSetup.recipe}" isn't a recipe in economy.jsonc`);
    }
    if (!ROLES[lineSetup.role]) {
      throw new Error(`${where}: "${lineSetup.role}" isn't a role in economy.jsonc`);
    }
    checkHours(lineSetup.hours, where);
  }
}

/**
 * The most of a good a line keeps overnight (its catalogue entry's storage), in units: 0 if it lists none.
 *
 * @param {object} lineSetup - a line of the business catalogue (a production line's profile)
 * @param {string} good - e.g. 'produce'
 * @returns {number} the cap, in units
 */
export function storageCap(lineSetup, good) {
  const storage = lineSetup.storage || {};
  return storage[good] || 0;
}

/**
 * Checks a line's opening hours from the config: [open, close] in hours of the day, with 0 ≤ open < close ≤ 24.
 *
 * @param {*} hours - the hours as written in the config
 * @param {string} where - which line, for the error message
 * @returns {void}
 */
function checkHours(hours, where) {
  const isPair = Array.isArray(hours) && hours.length === 2 && hours.every(Number.isFinite);
  if (!isPair || hours[0] < 0 || hours[1] > 24 || hours[0] >= hours[1]) {
    throw new Error(`${where}: "hours" must be [open, close], hours of the day from 0 to 24 with open before close`);
  }
}

/**
 * Checks a footprint from the config: [width, height] in map tiles, both whole numbers of at least 1.
 *
 * @param {*} footprint - the footprint as written in the config
 * @param {string} where - what it belongs to, for the error message
 * @returns {void}
 */
function checkFootprint(footprint, where) {
  const isPair = Array.isArray(footprint) && footprint.length === 2;
  if (!isPair || !footprint.every(size => Number.isInteger(size) && size >= 1)) {
    throw new Error(`${where}: footprint must be [width, height] in tiles, two whole numbers of at least 1`);
  }
}

// the zones a building file may name (world/zones.js has the same list; the config is read before the world)
const ZONE_NAMES_IN_CONFIG = ['residential', 'commercial', 'industrial', 'agricultural'];

// how densely a building uses its land, the least dense first. A home or shop file says which it is
export const DENSITIES = ['low', 'medium', 'high'];

// the most conditions the map's layer can hold: one bit each of a tile's whole number
const MOST_CONDITIONS = 31;

/**
 * Checks a building file's zone: the zone a new one of it is built on.
 *
 * @param {*} zone - the zone as written in the file
 * @param {string} where - which file, for the error message
 * @returns {void}
 */
function checkZone(zone, where) {
  if (!ZONE_NAMES_IN_CONFIG.includes(zone)) {
    throw new Error(`${where}: "zone" must be one of ${ZONE_NAMES_IN_CONFIG.join(', ')}, not ${JSON.stringify(zone)}`);
  }
}

/**
 * Checks a building file's density: one of DENSITIES, given by every building of a zone that conditions can be painted
 * on (so a density painted there is met or not, never unknown).
 *
 * @param {object} typeEntry - the building file
 * @param {string} where - which file, for the error message
 * @returns {void}
 */
function checkDensity(typeEntry, where) {
  const needed = CONDITIONS.some(condition => condition.density && condition.on.includes(typeEntry.zone));
  if (typeEntry.density === undefined && !needed) {
    return;
  }
  if (!DENSITIES.includes(typeEntry.density)) {
    throw new Error(`${where}: "density" must be one of ${DENSITIES.join(', ')}, not ${JSON.stringify(typeEntry.density)}`);
  }
}

/**
 * Checks the conditions of zoning.jsonc: no more than the map's layer holds, each with a key of its own, the zones it
 * can be painted on, and a density or uses that exist.
 *
 * @returns {void}
 */
function checkConditions() {
  if (CONDITIONS.length > MOST_CONDITIONS) {
    throw new Error(`zoning.jsonc: at most ${MOST_CONDITIONS} conditions, not ${CONDITIONS.length}`);
  }
  const keys = new Set();
  for (const condition of CONDITIONS) {
    const where = `Condition "${condition.key}" (config/zoning.jsonc)`;
    if (!condition.key || keys.has(condition.key)) {
      throw new Error(`${where}: every condition needs a "key" of its own`);
    }
    keys.add(condition.key);
    if (!Array.isArray(condition.on) || !condition.on.length) {
      throw new Error(`${where}: "on" must list the zones it can be painted on`);
    }
    for (const zone of condition.on) {
      checkZone(zone, where);
    }
    if (condition.density !== undefined && !DENSITIES.includes(condition.density)) {
      throw new Error(`${where}: "density" must be one of ${DENSITIES.join(', ')}, not ${JSON.stringify(condition.density)}`);
    }
    for (const zone in condition.alsoAllows || {}) {
      checkZone(zone, where);
      condition.alsoAllows[zone].forEach(use => checkZone(use, where));
    }
  }
}

checkConditions();

/**
 * Checks a business file's fields for where it may stand and who builds it (stage 3d): "needsFreshWater", if given,
 * is true or false; a business the town builds ("builtByTown": true, placed by the player in build mode) has a "cost"
 * of 0 or more, needs no zone and never opens by itself; any other business names its zone.
 *
 * @param {object} typeEntry - the business file
 * @param {string} where - which file, for the error message
 * @returns {void}
 */
function checkWhereItStands(typeEntry, where) {
  if (typeEntry.needsFreshWater !== undefined && typeof typeEntry.needsFreshWater !== 'boolean') {
    throw new Error(`${where}: "needsFreshWater" must be true or false, not ${JSON.stringify(typeEntry.needsFreshWater)}`);
  }
  if (typeEntry.standsInForest !== undefined && typeof typeEntry.standsInForest !== 'boolean') {
    throw new Error(`${where}: "standsInForest" must be true or false, not ${JSON.stringify(typeEntry.standsInForest)}`);
  }
  if (typeEntry.builtByTown !== undefined && typeof typeEntry.builtByTown !== 'boolean') {
    throw new Error(`${where}: "builtByTown" must be true or false, not ${JSON.stringify(typeEntry.builtByTown)}`);
  }
  if (!typeEntry.builtByTown) {
    checkZone(typeEntry.zone, where);
    checkDensity(typeEntry, where);
    return;
  }
  if (typeof typeEntry.cost !== 'number' || !(typeEntry.cost >= 0)) {
    throw new Error(`${where}: a business the town builds needs a "cost" ($, 0 or more)`);
  }
  if (typeEntry.opensBySelf) {
    throw new Error(`${where}: a business the town builds can't also open by itself ("opensBySelf")`);
  }
  if (typeEntry.zone !== undefined) {
    checkZone(typeEntry.zone, where);
  }
}

/**
 * Checks a business file's claim (stage 3g: a farm's fields, a logging camp's woods), if it has one: "claims" is
 * "land" or "forest", and "minClaimTiles" and "maxClaimTiles" are whole numbers, 1 or more, the first no more than the
 * second; a business that claims land names its zone.
 *
 * @param {object} typeEntry - the business file
 * @param {string} where - which file, for the error message
 * @returns {void}
 */
function checkClaim(typeEntry, where) {
  if (typeEntry.claims === undefined) {
    return;
  }
  if (typeEntry.claims !== 'land' && typeEntry.claims !== 'forest') {
    throw new Error(`${where}: "claims" must be "land" or "forest", not ${JSON.stringify(typeEntry.claims)}`);
  }
  const least = typeEntry.minClaimTiles;
  const most = typeEntry.maxClaimTiles;
  if (!Number.isInteger(least) || !Number.isInteger(most) || least < 1 || least > most) {
    throw new Error(`${where}: a business that claims land needs whole numbers "minClaimTiles" and "maxClaimTiles", ` +
      `1 or more, the first no more than the second`);
  }
  if (!typeEntry.zone) {
    throw new Error(`${where}: a business that claims land needs a "zone" (it claims tiles of that zone)`);
  }
}

// every business and home type takes a lot of the map (its footprint), in its zone unless the town builds it
for (const type in BUSINESS_TYPES) {
  checkFootprint(BUSINESS_TYPES[type].footprint, `Business "${type}" (config/buildings/${type}.jsonc)`);
  checkWhereItStands(BUSINESS_TYPES[type], `Business "${type}" (config/buildings/${type}.jsonc)`);
  checkClaim(BUSINESS_TYPES[type], `Business "${type}" (config/buildings/${type}.jsonc)`);
  checkValue(BUSINESS_TYPES[type], `Business "${type}" (config/buildings/${type}.jsonc)`);
}

// the kinds of business the town builds (stage 3d: the town water works), placed by the player in build mode
export const TOWN_BUILT_TYPES = Object.keys(BUSINESS_TYPES).filter(type => BUSINESS_TYPES[type].builtByTown);

/**
 * Checks an amount a home file gives for every quality (its upkeep, build cost or repair cost): a number of 0 or more
 * for each.
 *
 * @param {*} byQuality - the amounts as written in the file, e.g. {"poor": 1.375, "standard": 2.75, ...}
 * @param {string} where - which unit and field, for the error message
 * @returns {void}
 */
function checkAmountByQuality(byQuality, where) {
  for (const quality of QUALITY_KEYS0) {
    const amount = byQuality && byQuality[quality];
    if (typeof amount !== 'number' || amount < 0) {
      throw new Error(`${where}: needs an amount (0 or more) for "${quality}"`);
    }
  }
}

/**
 * Checks a business file's value: a plain amount for a business without a quality (power, water), or an amount for
 * each quality it can make.
 *
 * @param {object} typeEntry - the business file
 * @param {string} where - which file, for the error message
 * @returns {void}
 */
function checkValue(typeEntry, where) {
  const value = typeEntry.value;
  if (typeof value === 'number' && value >= 0) {
    return;
  }
  for (const quality of typeEntry.qualities || []) {
    if (!value || typeof value[quality] !== 'number' || value[quality] < 0) {
      throw new Error(`${where}: "value" needs an amount (0 or more) for "${quality}", or one plain amount`);
    }
  }
  if (!typeEntry.qualities) {
    throw new Error(`${where}: "value" must be a plain amount (0 or more) for a business without qualities`);
  }
}

/**
 * Checks one kind of unit in a home file: how many there are (count) and its bedrooms. (Its power and water, and
 * anything else the home needs take from it, are checked with the needs, in needs.js.)
 *
 * @param {object} unitKind - the entry in the file's units
 * @param {string} where - which file and entry, for the error message
 * @returns {void}
 */
function checkUnitKind(unitKind, where) {
  if (!Number.isInteger(unitKind.count) || unitKind.count < 1) {
    throw new Error(`${where}: count must be a whole number of at least 1`);
  }
  if (!Number.isInteger(unitKind.bedrooms) || unitKind.bedrooms < 1 || unitKind.bedrooms > 3) {
    throw new Error(`${where}: bedrooms must be a whole number from 1 to 3`);
  }
}

// every home type: its footprint and its units, each kind checked; then its layout, one entry per unit in the order
// written (a kind with count 3 is three units in a row), and homes, how many households it holds
for (const homeType in HOME_TYPES) {
  const typeEntry = HOME_TYPES[homeType];
  const where = `Home type "${homeType}" (config/buildings/${homeType}.jsonc)`;
  checkFootprint(typeEntry.footprint, where);
  checkZone(typeEntry.zone, where);
  checkDensity(typeEntry, where);
  checkAmountByQuality(typeEntry.upkeep, `${where}, upkeep`);
  checkAmountByQuality(typeEntry.buildCost, `${where}, buildCost`);
  checkAmountByQuality(typeEntry.value, `${where}, value`);
  checkAmountByQuality(typeEntry.repairCost, `${where}, repairCost`);
  if (!Array.isArray(typeEntry.units) || !typeEntry.units.length) {
    throw new Error(`${where}: needs a list of units, at least one`);
  }
  const layout = [];
  typeEntry.units.forEach(function (unitKind, kindIndex) {
    checkUnitKind(unitKind, `${where}, units[${kindIndex}]`);
    for (let copy = 0; copy < unitKind.count; copy++) {
      layout.push(unitKind);
    }
  });
  typeEntry.layout = layout;
  typeEntry.homes = layout.length;
}

for (const houseType of SETTINGS.earlyGame.houseTypes) {
  if (!HOME_TYPES[houseType] || HOME_TYPES[houseType].homes !== 1) {
    throw new Error(`settings.jsonc earlyGame.houseTypes: "${houseType}" isn't a home file of one home (config/buildings)`);
  }
}

/**
 * The properties a line of the business catalogue adds to what it makes (its 'adds'), e.g. a kitchen's cuisine.
 *
 * @param {object} lineSetup - a line of the business catalogue
 * @returns {Object<string, string>} e.g. {cuisine: 'french'}; {} if it adds none
 */
export function lineAdds(lineSetup) {
  return lineSetup.adds || {};
}

/**
 * A short text naming a set of properties, the same whatever order they're listed in: what makes one kind of a good
 * different from another (a household has a usual place for each kind).
 *
 * @param {Object<string, string>} properties - e.g. {cuisine: 'french'}
 * @returns {string} e.g. 'cuisine=french'; '' for none
 */
export function propertiesKey(properties) {
  const names = Object.keys(properties).sort();
  const parts = [];
  for (const name of names) {
    parts.push(name + '=' + properties[name]);
  }
  return parts.join(',');
}

/**
 * How a set of properties is written after a good's name (economy.jsonc propertyLabels): each value's label, joined
 * with commas, leaving out the ones labelled "". A value with no label is written as it is, with a capital letter.
 *
 * @param {Object<string, string>} properties - e.g. {cuisine: 'french'}
 * @returns {string} e.g. 'French'; '' if nothing is written
 */
export function propertiesLabel(properties) {
  const labels = ECONOMY.propertyLabels || {};
  const parts = [];
  for (const name of Object.keys(properties)) {
    const value = properties[name];
    let label = value.charAt(0).toUpperCase() + value.slice(1);
    if (labels[name] && labels[name][value] != null) {
      label = labels[name][value];
    }
    if (label) {
      parts.push(label);
    }
  }
  return parts.join(', ');
}

/**
 * The education level a production line's role needs (0 = no qualifications).
 *
 * @param {ProductionLine|object} line - a production line, or a line of the business catalogue
 * @returns {number} the education level
 */
export function educationOf(line) {
  const lineSetup = line.profile || line;
  return ROLES[lineSetup.role].education;
}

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

// --- utilities

// the utility goods (power, water): every household and business buys them each round
export const UTILITIES = Object.keys(GOODS).filter(good => GOODS[good].utility);

/**
 * Whether a good is a utility (power, water): bought by everyone each round, from local utilities first.
 *
 * @param {string} good - e.g. 'power'
 * @returns {boolean} true for a utility good
 */
export function isUtilityGood(good) {
  return Boolean(GOODS[good] && GOODS[good].utility);
}

/**
 * Whether a good is a service (power, water, meals, coffee): used where and when it's bought, so never stored or
 * carried. A buyer who needs part of a unit buys a whole one, and a maker's part-made unit is lost (services are drawn
 * as diamonds, goods as circles).
 *
 * @param {string} good - e.g. 'meals'
 * @returns {boolean} true for a service
 */
export function isService(good) {
  return Boolean(GOODS[good] && GOODS[good].service);
}

/**
 * Whether a good is made and kept as stock (produce, groceries, timber, furniture, oil): any good that isn't a
 * service, labour or a night's shelter. Leftovers carry over, and so does part of a unit's work.
 *
 * @param {string} good - e.g. 'timber'
 * @returns {boolean} true for a storable good
 */
export function isStorable(good) {
  return Boolean(GOODS[good]) && !isService(good) && good !== 'labour' && good !== 'shelter';
}

// --- people's activities (behaviour.jsonc activities): read by traffic's trip generation; each names a good it is for

// the activities in the order behaviour.jsonc lists them; each gets its key
export const ACTIVITY_KEYS = Object.keys(BEHAVIOUR.activities);
for (const key of ACTIVITY_KEYS) {
  const activity = BEHAVIOUR.activities[key];
  activity.key = key;
  if (activity.for.good && !GOODS[activity.for.good]) {
    throw new Error(`behaviour.jsonc activities "${key}": "${activity.for.good}" isn't a good in economy.jsonc`);
  }
}

// --- recipes and production lines

/**
 * A recipe at one quality (recipes without qualities have a single version).
 *
 * @param {string} recipeKey - the recipe's name in economy.jsonc, e.g. 'produce'
 * @param {string|null} quality - e.g. 'good'; ignored for a recipe with one version
 * @returns {object|undefined} the per-unit recipe, or undefined if there's none at that quality
 */
export function qualityRecipe(recipeKey, quality) {
  const recipe = RECIPES[recipeKey];
  if (recipe.qualities) {
    return recipe.qualities[quality];
  }
  return recipe;
}

/**
 * The per-unit recipe a production line works to: its recipe at its business's quality. (Homes have no recipe: their
 * cost is their upkeep, see buildingUpkeep.)
 *
 * @param {ProductionLine} line - a production line
 * @returns {object} the recipe
 */
export function recipeOf(line) {
  return qualityRecipe(line.recipeKey, line.quality);
}

/**
 * A unit's entry in its building's home file: its kind (bedrooms, and power and water by quality).
 *
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {object} the unit's kind, as its home file writes it
 */
export function unitSpecOf(home, unit) {
  return HOME_TYPES[home.homeType].units[unit.kind];
}

/**
 * What a home building costs its owner a round to keep up: its home file's upkeep, by the quality it was built to. A
 * plain cash cost, paid to the outside world whether or not anyone lives there.
 *
 * @param {Home} home - a home building (a house, small flats or a block)
 * @returns {number} its upkeep, in $ a round
 */
export function buildingUpkeep(home) {
  return HOME_TYPES[home.homeType].upkeep[home.built];
}

/**
 * What a full repair of a home building costs, from 0% condition: its home file's repairCost, by the quality it was
 * built to.
 *
 * @param {Home} home - a home building
 * @returns {number} in $
 */
export function fullRepairCost(home) {
  return HOME_TYPES[home.homeType].repairCost[home.built];
}

/**
 * What it costs to build a whole building of a home type at a quality: its home file's buildCost.
 *
 * @param {string} quality - the quality it is built to, e.g. 'standard'
 * @param {string} homeType - a home type, e.g. 'smallFlats'
 * @returns {number} the cost of the building, in $
 */
export function buildCost(quality, homeType) {
  return HOME_TYPES[homeType].buildCost[quality];
}

/**
 * The good a node produces: shelter for a home, its recipe's product for a production line.
 *
 * @param {ProductionLine|Home} node - a production line or a home
 * @returns {string} the good, e.g. 'produce'
 */
export function productOf(node) {
  if (node.kind === 'residence') {
    return 'shelter';
  }
  return RECIPES[node.recipeKey].makes;
}

/**
 * The qualities a recipe has a version for.
 *
 * @param {string} recipeKey - the recipe's name, e.g. 'produce'
 * @returns {Array<string|null>} the quality keys, or [null] for a recipe with a single version
 */
export function recipeQualities(recipeKey) {
  if (RECIPES[recipeKey].qualities) {
    return Object.keys(RECIPES[recipeKey].qualities);
  }
  return [null];
}

/**
 * The products a kind of business makes, one per production line, in line order.
 *
 * @param {string} type - an entry of the business catalogue, e.g. 'cafe'
 * @returns {Array<string>} the goods, e.g. ['meals', 'coffee']
 */
export function typeProducts(type) {
  return BUSINESS_TYPES[type].lines.map(lineSetup => RECIPES[lineSetup.recipe].makes);
}

/**
 * Whether a kind of business makes goods that come in qualities (utilities don't).
 *
 * @param {string} type - an entry of the business catalogue
 * @returns {boolean} true if its business has a quality
 */
export function typeHasQuality(type) {
  return typeProducts(type).some(good => GOODS[good].hasQuality);
}

/**
 * The qualities a kind of business can be opened at: those every one of its lines has a recipe for.
 *
 * @param {string} type - an entry of the business catalogue
 * @returns {Array<string|null>} the quality keys, or [null] for a business without a quality
 */
export function typeQualities(type) {
  if (!typeHasQuality(type)) {
    return [null];
  }
  const lineSetups = BUSINESS_TYPES[type].lines;
  return QUALITY_KEYS.filter(function (quality) {
    return lineSetups.every(lineSetup => qualityRecipe(lineSetup.recipe, quality));
  });
}

/**
 * The qualities a kind of business opens at by itself: its catalogue entry's list, or none for a business without a
 * quality.
 *
 * @param {string} type - an entry of the business catalogue
 * @returns {Array<string|null>} the quality keys, or [null] for a business without a quality
 */
export function selfOpeningQualities(type) {
  if (!typeHasQuality(type)) {
    return [null];
  }
  return BUSINESS_TYPES[type].qualities || [];
}

// local materials: goods with a quality that a business in the catalogue makes and another business's recipe uses as an
// input (produce, timber). usedFor lists the products whose recipes use it.
export const LOCAL_MATERIALS = {};
const CATALOGUE_RECIPES = new Set();
for (const type in BUSINESS_TYPES) {
  for (const lineSetup of BUSINESS_TYPES[type].lines) {
    CATALOGUE_RECIPES.add(lineSetup.recipe);
  }
}
for (const recipeKey of CATALOGUE_RECIPES) {
  const good = RECIPES[recipeKey].makes;
  if (!GOODS[good].hasQuality) {
    continue;
  }
  const usedFor = [];
  for (const buyerKey of CATALOGUE_RECIPES) {
    const usesIt = recipeQualities(buyerKey).some(quality => good in qualityRecipe(buyerKey, quality).inputs);
    if (usesIt) {
      usedFor.push(RECIPES[buyerKey].makes);
    }
  }
  if (usedFor.length) {
    LOCAL_MATERIALS[good] = { usedFor: usedFor };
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

for (const recipeKey in RECIPES) {
  for (const quality of recipeQualities(recipeKey)) {
    const materialCount = Object.keys(qualityRecipe(recipeKey, quality).inputs).filter(isMaterial).length;
    if (materialCount > 1) {
      throw new Error(`Recipe ${recipeKey}/${quality} uses ${materialCount} local materials; at most one is supported`);
    }
  }
}

// every storable good a line of the catalogue makes or uses (at any quality it has a recipe for) needs a storage cap,
// and a cap may only name a storable good it makes or uses, as a whole number of units
for (const type in BUSINESS_TYPES) {
  for (const lineSetup of BUSINESS_TYPES[type].lines) {
    const where = `Business "${type}", line "${lineSetup.key}"`;
    const handled = new Set([RECIPES[lineSetup.recipe].makes]);
    for (const quality of recipeQualities(lineSetup.recipe)) {
      for (const good in qualityRecipe(lineSetup.recipe, quality).inputs) {
        handled.add(good);
      }
    }
    const storage = lineSetup.storage || {};
    for (const good of handled) {
      if (isStorable(good) && storage[good] == null) {
        throw new Error(`${where}: needs a "storage" cap for ${good} (it makes or uses it, and it's storable)`);
      }
    }
    for (const good in storage) {
      if (!handled.has(good) || !isStorable(good)) {
        throw new Error(`${where}: "storage" names ${good}, which isn't a storable good it makes or uses`);
      }
      if (!Number.isInteger(storage[good]) || storage[good] < 0) {
        throw new Error(`${where}: the storage cap for ${good} must be a whole number of units, 0 or more`);
      }
    }
  }
}

// every storable good takes some whole number of a truck's spaces (truckSpace)
for (const good in GOODS) {
  if (isStorable(good) && !(Number.isInteger(GOODS[good].truckSpace) && GOODS[good].truckSpace >= 1)) {
    throw new Error(`economy.jsonc goods: ${good} is storable, so it needs a "truckSpace": a whole number of at least 1`);
  }
}

/**
 * How many of a truck's spaces one unit of a good takes (economy.jsonc goods' truckSpace); 0 for a good that isn't
 * carried (a service, labour, shelter).
 *
 * @param {string} good - e.g. 'timber'
 * @returns {number} spaces a unit
 */
export function truckSpaceOf(good) {
  return GOODS[good].truckSpace || 0;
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
 * Whether a good at a quality can be exported: the outside world buys it at that quality.
 *
 * @param {string} good - e.g. 'timber'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @returns {boolean} true if the outside world buys it
 */
export function canExport(good, quality) {
  const price = WORLD.buys[good];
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
 * @param {Entity|ProductionLine} node - any node or production line
 * @returns {boolean} true for an exporting line
 */
export function isExporter(node) {
  return node.kind === 'firm' && Boolean(node.recipeKey) && canExport(productOf(node), node.quality);
}

// --- a worker's speed follows their wellbeing, on a straight line from settings staff.speedAtWorstWellbeing (50%) to
// staff.speedAtBestWellbeing (125%): at 85% wellbeing they get 114% of a worker-day's work done
export const STARTING_WELLBEING = 0.85;                   // a starting household's wellbeing

/**
 * How fast a worker works: a straight line from staff.speedAtWorstWellbeing at 0% wellbeing to
 * staff.speedAtBestWellbeing at 100%.
 *
 * @param {number} wellbeing - the worker's wellbeing, 0 to 1
 * @returns {number} the share of a worker-day's work they get done in a day (0.5 to 1.25 by default)
 */
export function staffSpeed(wellbeing) {
  const worst = SETTINGS.staff.speedAtWorstWellbeing;
  const best = SETTINGS.staff.speedAtBestWellbeing;
  return worst + (best - worst) * wellbeing;
}

// --- EFFICIENCY = staff speed × the input quality factor (inputYield). The labour in a unit is divided by it; every
// other input only by the input quality factor (stage 3e: a slow worker takes longer, but uses the same materials).
// There are no economies of scale for now.
// --- CAPS: each production line has a crew cap (the most staff it hires) and an output cap (the most it makes a day),
// both set in the business catalogue, and scaled by the land a farm or logging camp claims (stage 3g).

/**
 * A line's caps scaled by the land its business claims (stage 3g): a farm's or logging camp's output cap is its file's
 * × its claim's share of the most it claims, and its crew cap that share of its file's, rounded up, at least 1. A line
 * without a claim (claimShare undefined) keeps its file's caps.
 *
 * @param {object} lineSetup - the line's set-up in the business catalogue (maxOutput, maxCrew)
 * @param {number|undefined} claimShare - tiles claimed ÷ maxClaimTiles, 0 to 1 (undefined for no claim)
 * @returns {{maxOutput: number, maxCrew: number}} the caps
 */
export function scaledCaps(lineSetup, claimShare) {
  if (claimShare === undefined || claimShare === null) {
    return { maxOutput: lineSetup.maxOutput, maxCrew: lineSetup.maxCrew };
  }
  const share = Math.max(0, Math.min(1, claimShare));
  return {
    maxOutput: lineSetup.maxOutput * share,
    maxCrew: Math.max(1, Math.ceil(lineSetup.maxCrew * share - 1e-9)),
  };
}

/**
 * The most workers a production line hires: its crew cap from the business catalogue (for a farm or logging camp,
 * scaled by the land it claims: scaledCaps).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} the most staff it hires
 */
export function maxWorkersOf(line) {
  return scaledCaps(line.profile, line.claimShare).maxCrew;
}

/**
 * The most a production line makes a day: its output cap from the business catalogue (for a farm or logging camp,
 * scaled by the land it claims: scaledCaps).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} units a day
 */
export function maxOutputOf(line) {
  return scaledCaps(line.profile, line.claimShare).maxOutput;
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
 * A good with its quality and the properties its maker added (those with a label), for display.
 *
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {string} good - e.g. 'meals'
 * @param {Object<string, string>} properties - what its production line adds, e.g. {cuisine: 'french'}
 * @returns {string} e.g. 'Good meals (French)'
 */
export function kindLabel(quality, good, properties) {
  const label = propertiesLabel(properties);
  if (label) {
    return `${qualityGoodLabel(quality, good)} (${label})`;
  }
  return qualityGoodLabel(quality, good);
}

/**
 * What a kind of business makes at a quality, for display: each line's product, joined with "and".
 *
 * @param {string} type - an entry of the business catalogue
 * @param {string|null} quality - the business's quality
 * @returns {string} e.g. 'Standard meals and Standard coffee'
 */
export function typeMakesLabel(type, quality) {
  const labels = BUSINESS_TYPES[type].lines.map(function (lineSetup) {
    return kindLabel(quality, RECIPES[lineSetup.recipe].makes, lineAdds(lineSetup));
  });
  return labels.join(' and ');
}
