// needs.js: What people and homes need and want, read from config/needs.jsonc: the mix of households (singles and
// couples), each need (what counts towards it, how much, how it's valued, what it feeds, and whether it is each
// person's or the home's), people's traits and attitudes (each person's own), and the rules that turn them into today's
// wants.
//
// A household is the economic unit (one purse, one home, one decision-maker), but needs belong to people: each person
// has their own amount of every personal need ("for": "person": food, meals out, coffee...), from their own traits and
// attitudes, and their own unlocks and strengths. Home needs ("for": "home": shelter, power, water) are one amount for
// the home, shared by everyone living there.
//
// A NEED counts units of goods: those with a tag (goods carry tags in economy.jsonc), one good, or those whose
// production line added a property (the catalogue's 'adds', e.g. a bistro kitchen's cuisine). Each unit counts by its
// quality's satisfaction. A need is met in one of three ways, worked out from what it counts:
//   home      metBy "home": the home the household lives in (shelter)
//   utility   a must-meet need for a utility good (power, water): bought each day, before shopping
//   shop      everything else: bought day to day with one planner (shopping.js), must-meet needs first
//
// Words used below:
//   need      one entry of NEEDS: its config entry plus key, buying ('home', 'utility' or 'shop') and goods (counted)
//   want      one entry (row) of todaysWants(): {key, need, person, rowKey, on, strength, amount, rate}, one personal
//             need as it is for one person (key: the need's key; person: the person's id; rowKey: both, unique);
//             amount is per the need's period and rate a day. drawTodaysWants() turns the rates into today's wants in
//             whole units (a need's amount is a rate: coffee 1.3 a day is 1 cup and a 30% chance of a 2nd).

import {
  BUSINESS_TYPES, GOODS, HOME_TYPES, NEEDS_CONFIG, QUALITY_KEYS, RECIPES, isLocalOnly, isUtilityGood, lineAdds,
  propertiesLabel, qualityIndex, qualityLabel, unitSpecOf,
} from '../core/config.js';

export const HOUSEHOLD_MIX = NEEDS_CONFIG.households.mix;
export const HOUSEHOLD_KINDS = Object.keys(HOUSEHOLD_MIX);
export const TRAITS = NEEDS_CONFIG.traits;
export const TRAIT_KEYS = Object.keys(TRAITS);
export const ATTITUDES = NEEDS_CONFIG.attitudes;
export const ATTITUDE_KEYS = Object.keys(ATTITUDES);
export const CULTURE = NEEDS_CONFIG.culture;
export const UNLOCKING = NEEDS_CONFIG.unlocking;
// whose a need is: each person's own, or one amount for the home
export const FOR_PERSON = 'person';
export const FOR_HOME = 'home';
export const EXPOSURE = UNLOCKING.exposure;

/**
 * Whether a good carries a tag (economy.jsonc goods' tags).
 *
 * @param {string} good - e.g. 'meals'
 * @param {string} tag - e.g. 'food'
 * @returns {boolean} true if it has the tag
 */
export function goodHasTag(good, tag) {
  const tags = GOODS[good] && GOODS[good].tags;
  return Boolean(tags && tags.includes(tag));
}

/**
 * Whether a set of properties includes every one asked for.
 *
 * @param {Object<string, string>} properties - what a production line added, e.g. {cuisine: 'french'}
 * @param {Object<string, string>} wanted - the properties asked for, e.g. {cuisine: 'french'}
 * @returns {boolean} true if each wanted property has the wanted value
 */
export function hasProperties(properties, wanted) {
  for (const name of Object.keys(wanted)) {
    if (!properties || properties[name] !== wanted[name]) {
      return false;
    }
  }
  return true;
}

/**
 * Whether units of a good, at a quality, with the properties its maker added, count towards a need's 'counts': every
 * condition given (tag, good, property, minQuality) must hold.
 *
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {Object<string, string>} properties - what its production line added; {} for none
 * @param {object} counts - a need's counts, e.g. {tag: 'food', minQuality: 'good'}
 * @returns {boolean} true if they count
 */
export function matchesCounts(good, quality, properties, counts) {
  if (counts.good != null && good !== counts.good) {
    return false;
  }
  if (counts.tag != null && !goodHasTag(good, counts.tag)) {
    return false;
  }
  if (counts.property != null && !hasProperties(properties, counts.property)) {
    return false;
  }
  if (counts.minQuality != null && qualityIndex(quality) < qualityIndex(counts.minQuality)) {
    return false;
  }
  return true;
}

/**
 * What one unit of an option gives towards a need, before its quality is counted.
 *
 * @param {object} option - something to buy: at least good, quality and adds (the properties its maker added)
 * @param {object} need - one of NEEDS
 * @returns {number} 1 if the option counts towards the need, otherwise 0
 */
export function countsTowards(option, need) {
  if (matchesCounts(option.good, option.quality, option.adds, need.counts)) {
    return 1;
  }
  return 0;
}

// every line of the business catalogue, for working out which goods carry a property
const CATALOGUE_LINES = [];
for (const type in BUSINESS_TYPES) {
  for (const lineSetup of BUSINESS_TYPES[type].lines) {
    CATALOGUE_LINES.push(lineSetup);
  }
}

/**
 * Whether some line of the business catalogue makes a good and adds these properties to it.
 *
 * @param {string} good - e.g. 'meals'
 * @param {Object<string, string>} properties - e.g. {cuisine: 'french'}
 * @returns {boolean} true if one does
 */
function someLineAdds(good, properties) {
  return CATALOGUE_LINES.some(function (lineSetup) {
    return RECIPES[lineSetup.recipe].makes === good && hasProperties(lineAdds(lineSetup), properties);
  });
}

/**
 * The goods that can count towards a need, in economy.jsonc order: those with its tag, its good, or made by a
 * catalogue line that adds its property.
 *
 * @param {object} counts - a need's counts
 * @returns {Array<string>} the goods
 */
export function goodsCountedBy(counts) {
  return Object.keys(GOODS).filter(function (good) {
    if (counts.good != null && good !== counts.good) {
      return false;
    }
    if (counts.tag != null && !goodHasTag(good, counts.tag)) {
      return false;
    }
    if (counts.property != null && !someLineAdds(good, counts.property)) {
      return false;
    }
    return true;
  });
}

/**
 * How a need is met, from its entry and what it counts: 'home' (metBy home), 'utility' (it counts only utility goods)
 * or 'shop' (bought with the planner).
 *
 * @param {object} need - a need's config entry, with its goods
 * @returns {string} 'home', 'utility' or 'shop'
 */
function buyingOf(need) {
  if (need.metBy === 'home') {
    return 'home';
  }
  if (need.goods.length && need.goods.every(isUtilityGood)) {
    return 'utility';
  }
  return 'shop';
}

// NEEDS, in config order, each its config entry plus key, goods (what can count towards it) and buying
export const NEEDS = Object.keys(NEEDS_CONFIG.needs).map(function (key) {
  const need = { key, ...NEEDS_CONFIG.needs[key] };
  need.goods = goodsCountedBy(need.counts || {});
  need.buying = buyingOf(need);
  return need;
});
export const NEED_KEYS = NEEDS.map(need => need.key);
export const NEED_BY_KEY = Object.fromEntries(NEEDS.map(need => [need.key, need]));

// the needs bought day to day with the planner, in order (each person's own)
export const SHOP_NEEDS = NEEDS.filter(need => need.buying === 'shop');
// the needs each person has, and those the home has, in order
export const PERSON_NEEDS = NEEDS.filter(need => need.for === FOR_PERSON);
export const HOME_NEEDS = NEEDS.filter(need => need.for === FOR_HOME);

/**
 * The goods counted by some of a list of needs, in economy.jsonc order.
 *
 * @param {Array<object>} needs - some of NEEDS
 * @returns {Array<string>} the goods
 */
function goodsOf(needs) {
  return Object.keys(GOODS).filter(good => needs.some(need => need.goods.includes(good)));
}

// the goods households buy day to day from shops, restaurants and cafés (groceries, meals, coffee). Lines making these
// plan each morning and sell until they run out.
export const SHOP_GOODS = goodsOf(SHOP_NEEDS);

// the goods that meet a must-meet need bought in the planner (groceries and meals: food): any one of them can stand in
// for another, so each has rivals
export const STAPLE_GOODS = goodsOf(SHOP_NEEDS.filter(need => need.mustMeet));

// staple goods that can't be imported (meals): when nobody in town sells one, someone soon steps in
export const NEEDED_LOCAL_GOODS = STAPLE_GOODS.filter(isLocalOnly);

/**
 * The goods a household can buy towards a need, for display: each good's label in lower case, joined with "or".
 *
 * @param {object} need - one of NEEDS
 * @returns {string} e.g. 'groceries or meals'
 */
function goodsText(need) {
  const labels = need.goods.map(good => GOODS[good].label.toLowerCase());
  return labels.join(' or ') || 'nothing on sale yet';
}

// ----- checking needs.jsonc --------------------------------------------------------------------------------------

/**
 * Throws a clear error about needs.jsonc.
 *
 * @param {string} message - what's wrong
 * @returns {never}
 */
function configError(message) {
  throw new Error('needs.jsonc: ' + message);
}

/**
 * The other needs a need's amount is worked out from.
 *
 * @param {object} need - one of NEEDS
 * @returns {Array<string>} their keys
 */
function amountDependsOn(need) {
  const amount = need.amount;
  if (typeof amount !== 'object' || amount === null) {
    return [];
  }
  if (amount.shareOf != null) {
    return [amount.shareOf];
  }
  if (amount.need != null) {
    return [amount.need, amount.minus];
  }
  return [];
}

/**
 * Checks a need's amount is one of the allowed forms, naming things that exist.
 *
 * @param {object} need - one of NEEDS
 * @returns {void}
 */
function checkAmount(need) {
  const amount = need.amount;
  const where = `need "${need.key}", amount`;
  if (typeof amount === 'number') {
    return;
  }
  if (typeof amount !== 'object' || amount === null) {
    configError(`${where}: must be a number or one of the forms listed at the top of the file`);
  }
  if (amount.trait != null) {
    if (!TRAITS[amount.trait]) configError(`${where}: "${amount.trait}" isn't a trait`);
    if (need.for !== FOR_PERSON) configError(`${where}: a trait is a person's, so the need must be "for": "person"`);
    return;
  }
  if (amount.attitude != null) {
    if (!ATTITUDES[amount.attitude]) configError(`${where}: "${amount.attitude}" isn't an attitude`);
    if (need.for !== FOR_PERSON) configError(`${where}: an attitude is a person's, so the need must be "for": "person"`);
    if (amount.perPerson != null) {
      configError(`${where}: "perPerson" is gone; a need "for": "person" is already each person's own amount`);
    }
    if (amount.shareOf != null) {
      if (!NEED_BY_KEY[amount.shareOf]) configError(`${where}: "${amount.shareOf}" isn't a need`);
      return;
    }
    if (typeof amount.max !== 'number') configError(`${where}: an attitude needs a "max" or a "shareOf"`);
    return;
  }
  if (amount.need != null) {
    if (!NEED_BY_KEY[amount.need]) configError(`${where}: "${amount.need}" isn't a need`);
    if (!NEED_BY_KEY[amount.minus]) configError(`${where}: "minus" must name a need`);
    return;
  }
  if (amount.fromHome != null) {
    if (need.for !== FOR_HOME) configError(`${where}: "fromHome" goes by the home, so the need must be "for": "home"`);
    // every unit of every home type must write it out for every quality
    for (const homeType in HOME_TYPES) {
      HOME_TYPES[homeType].units.forEach(function (unitKind, kindIndex) {
        const byQuality = unitKind[amount.fromHome];
        for (const quality of QUALITY_KEYS) {
          const fromUnit = byQuality && byQuality[quality];
          if (typeof fromUnit !== 'number' || fromUnit < 0) {
            configError(`${where}: takes "${amount.fromHome}" from the home, but config/buildings/${homeType}.jsonc ` +
              `units[${kindIndex}] has no amount (0 or more) for "${quality}"`);
          }
        }
      });
    }
    return;
  }
  configError(`${where}: must be a number or one of the forms listed at the top of the file`);
}

/**
 * Checks a 'counts' (or budgetFloor) names tags, goods and qualities that exist, and properties that can be keys.
 *
 * @param {object} counts - what counts
 * @param {string} where - where it is, for the error message
 * @returns {void}
 */
function checkCounts(counts, where) {
  if (!counts || (counts.tag == null && counts.good == null && counts.property == null)) {
    configError(`${where}: needs a "tag", a "good" or a "property"`);
  }
  if (counts.tag != null && !Object.keys(GOODS).some(good => goodHasTag(good, counts.tag))) {
    configError(`${where}: no good in economy.jsonc has the tag "${counts.tag}"`);
  }
  if (counts.good != null && !GOODS[counts.good]) {
    configError(`${where}: "${counts.good}" isn't a good in economy.jsonc`);
  }
  if (counts.minQuality != null && !QUALITY_KEYS.includes(counts.minQuality)) {
    configError(`${where}: "${counts.minQuality}" isn't a quality`);
  }
}

for (const need of NEEDS) {
  const where = `need "${need.key}"`;
  checkCounts(need.counts, where + ', counts');
  if (need.for !== FOR_PERSON && need.for !== FOR_HOME) configError(`${where}: "for" must be "person" or "home"`);
  checkAmount(need);
  if (need.per !== 'round' && need.per !== 'week') configError(`${where}: per must be "round" or "week"`);
  if (need.feeds !== 'basic' && need.feeds !== 'contentment') configError(`${where}: feeds must be "basic" or "contentment"`);
  if (typeof need.level !== 'number') configError(`${where}: needs a level`);
  if (need.metBy != null && need.metBy !== 'home') configError(`${where}: metBy can only be "home"`);
  if (need.unit != null && typeof need.unit !== 'string') configError(`${where}: unit must be a word, e.g. "portion"`);
  if (need.buying !== 'shop' && need.for !== FOR_HOME) {
    configError(`${where}: a need met by the home or by a utility is the home's: "for": "home"`);
  }
  if (need.buying === 'shop' && need.for !== FOR_PERSON) {
    configError(`${where}: needs bought in the planner are each person's for now: "for": "person"`);
  }
  const valued = need.buying === 'shop' || need.feeds === 'contentment';
  if (valued && (typeof need.weight !== 'number' || typeof need.curve !== 'number')) {
    configError(`${where}: needs a weight and a curve (it's bought in the planner or feeds contentment)`);
  }
  if (need.unlock && need.buying !== 'shop') configError(`${where}: only needs bought in the planner can unlock`);
  if (need.buying === 'utility' && (!need.mustMeet || need.goods.length !== 1)) {
    configError(`${where}: a need for a utility must be mustMeet and count exactly one good`);
  }
  if (need.buying === 'shop' && need.goods.some(isUtilityGood)) {
    configError(`${where}: counts both utilities and other goods`);
  }
  if (need.budgetFloor != null) {
    if (!need.mustMeet || need.buying !== 'shop') configError(`${where}: budgetFloor is only for must-meet needs bought in the planner`);
    checkCounts(need.budgetFloor, where + ', budgetFloor');
  }
}

// a need's amount may only be worked out from needs for the same (a person's from a person's, the home's from the home's)
for (const need of NEEDS) {
  for (const other of amountDependsOn(need)) {
    if (NEED_BY_KEY[other] && NEED_BY_KEY[other].for !== need.for) {
      configError(`need "${need.key}": its amount comes from "${other}", which is for the ${NEED_BY_KEY[other].for}, not the ${need.for}`);
    }
  }
}

// no need's amount may depend on itself, through any chain of others
for (const need of NEEDS) {
  const visiting = new Set();

  /**
   * Walks the needs an amount depends on, throwing if it comes back to one it's still working out.
   *
   * @param {string} key - a need's key
   * @returns {void}
   */
  function walk(key) {
    if (visiting.has(key)) configError(`need "${need.key}": its amount depends on itself`);
    visiting.add(key);
    for (const other of amountDependsOn(NEED_BY_KEY[key])) {
      walk(other);
    }
    visiting.delete(key);
  }
  walk(need.key);
}

// the needs that take a share of each need, in order (their amounts are scaled down together)
const SHARES_OF = {};
for (const need of NEEDS) {
  const amount = need.amount;
  if (typeof amount === 'object' && amount !== null && amount.shareOf != null) {
    if (!SHARES_OF[amount.shareOf]) {
      SHARES_OF[amount.shareOf] = [];
    }
    SHARES_OF[amount.shareOf].push(need);
  }
}
for (const baseKey in SHARES_OF) {
  const shares = SHARES_OF[baseKey];
  if (shares.some(need => need.per !== shares[0].per)) {
    configError(`the shares of "${baseKey}" (${shares.map(need => need.key).join(', ')}) must all be per round or all per week`);
  }
}

// traits: known draws, and 'of' naming an earlier trait
TRAIT_KEYS.forEach(function (key, index) {
  const trait = TRAITS[key];
  const where = `trait "${key}"`;
  if (trait.draw === 'wholeNumber' || trait.draw === 'logUniform') {
    if (!Array.isArray(trait.range) || trait.range.length !== 2) configError(`${where}: needs a range [lowest, highest]`);
  } else if (trait.draw === 'count') {
    if (!TRAIT_KEYS.slice(0, index).includes(trait.of)) configError(`${where}: "of" must name a trait listed before it`);
    if (!trait.chance || !ATTITUDES[trait.chance.attitude]) configError(`${where}: "chance" must name an attitude`);
  } else {
    configError(`${where}: draw must be "wholeNumber", "count" or "logUniform"`);
  }
  if (trait.combine !== 'sum' && trait.combine !== 'average') {
    configError(`${where}: combine must be "sum" or "average" (how a household combines its members' traits)`);
  }
});

// the household mix: each kind has 1 or 2 adults, the bedrooms it needs and a share, and the shares add up to 1
let householdShares = 0;
for (const kind of HOUSEHOLD_KINDS) {
  const entry = HOUSEHOLD_MIX[kind];
  const where = `households.mix "${kind}"`;
  if (entry.adults !== 1 && entry.adults !== 2) configError(`${where}: adults must be 1 or 2`);
  if (!Number.isInteger(entry.bedroomsNeeded) || entry.bedroomsNeeded < 1) {
    configError(`${where}: bedroomsNeeded must be a whole number of at least 1`);
  }
  if (!(entry.share >= 0)) configError(`${where}: needs a share (its chance, 0 to 1)`);
  householdShares += entry.share;
}
if (Math.abs(householdShares - 1) > 1e-9) {
  configError(`households.mix: the shares add up to ${householdShares}, not 1`);
}
if (!TRAITS.moneyValue) {
  configError('traits must include moneyValue (the planner uses it)');
}

// property names and values become part of the key a household's usual place is stored under
for (const lineSetup of CATALOGUE_LINES) {
  for (const [name, value] of Object.entries(lineAdds(lineSetup))) {
    if (/[:,=]/.test(name + value)) {
      throw new Error(`economy.jsonc: a line's adds can't use ":", "," or "=" ("${name}": "${value}")`);
    }
  }
}

// the business catalogue's 'fills' names the need a kind of business opens to serve
for (const type in BUSINESS_TYPES) {
  const fills = BUSINESS_TYPES[type].fills;
  if (fills != null && !NEED_BY_KEY[fills]) {
    throw new Error(`economy.jsonc: business "${type}" fills "${fills}", which isn't a need in needs.jsonc`);
  }
}

// ----- people and their households ---------------------------------------------------------------------------------

/**
 * Whether a unit (flat) has enough bedrooms for a household of a makeup (a kind in households.mix).
 *
 * @param {HomeUnit} unit - a unit of a home building
 * @param {string} makeup - e.g. 'couple'
 * @returns {boolean} true if it has at least the bedrooms that makeup needs
 */
export function hasRoomFor(unit, makeup) {
  return unit.bedrooms >= HOUSEHOLD_MIX[makeup].bedroomsNeeded;
}

/**
 * A household's traits, from its members' (each person draws their own): each trait summed or averaged over the
 * members, as its "combine" in needs.jsonc says. Needs use each person's own traits; this is only for the figures the
 * household needs as one (its value of money, for its one budget) and for display.
 *
 * @param {Array<object>} members - the household's people (each with their traits)
 * @returns {Object<string, number>} the household's traits, by trait key
 */
export function combinedTraits(members) {
  const traits = {};
  for (const key of TRAIT_KEYS) {
    let total = 0;
    for (const person of members) {
      total += person.traits[key];
    }
    if (TRAITS[key].combine === 'average') {
      traits[key] = total / Math.max(1, members.length);
    } else {
      traits[key] = total;
    }
  }
  return traits;
}

// ----- amounts, unlocks and values --------------------------------------------------------------------------------

/**
 * The want curve: how much of a need's value a fill gives. It flattens as the need fills, so the first units are worth
 * the most: (1 − e^(−c·fill)) ÷ (1 − e^(−c)), or a straight line when c is about 0.
 *
 * @param {number} curve - the need's curve, c (0 = straight line, bigger = flattens sooner)
 * @param {number} fill - units got ÷ units wanted; clamped to 0..1
 * @returns {number} the share of the need's full value, 0..1
 */
export function curveOf(curve, fill) {
  fill = Math.max(0, Math.min(1, fill));
  if (curve > 1e-6) {
    return (1 - Math.exp(-curve * fill)) / (1 - Math.exp(-curve));
  }
  return fill;
}

/**
 * How many rounds a need's amount is counted over.
 *
 * @param {object} need - one of NEEDS
 * @returns {number} 7 for a weekly need, otherwise 1
 */
export function periodDays(need) {
  if (need.per === 'week') {
    return 7;
  }
  return 1;
}

/**
 * What one of a home's units uses of a need it writes out (needs.jsonc "fromHome": power and water), at a quality.
 *
 * @param {object} unitSpec - the unit's entry in its home file (config/buildings)
 * @param {string} quality - the unit's quality now
 * @param {string} name - what the need takes from it, e.g. 'power'
 * @returns {number} the amount a day
 */
function unitAmount(unitSpec, quality, name) {
  return unitSpec[name][quality];
}

/**
 * What one kind of unit uses at a quality of each need whose amount comes from the home (needs.jsonc "fromHome":
 * power and water), as its home file writes it out.
 *
 * @param {object} unitSpec - the unit's entry in its home file (config/buildings)
 * @param {string} quality - the quality, e.g. 'standard'
 * @returns {Object<string, number>} the amount a day, by need key (only those needs)
 */
export function unitSpecAmounts(unitSpec, quality) {
  const amounts = {};
  for (const need of NEEDS) {
    const amount = need.amount;
    if (typeof amount === 'object' && amount !== null && amount.fromHome != null) {
      amounts[need.key] = unitAmount(unitSpec, quality, amount.fromHome);
    }
  }
  return amounts;
}

/**
 * What one unit of a home uses of each need whose amount comes from the home (needs.jsonc "fromHome": power and
 * water): what its home file writes out for the unit's quality now.
 *
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {Object<string, number>} the amount a day, by need key (only those needs)
 */
export function homeAmounts(home, unit) {
  return unitSpecAmounts(unitSpecOf(home, unit), unit.quality);
}

/**
 * The full amount of each of a set of needs (before unlocks and strength), from its amount in needs.jsonc: a number, a
 * trait or an attitude × a maximum (the person's own), a share of another need (shares of one need scaled down
 * together if they add up to more than it), one need less another, or what the home's unit writes out for its
 * quality now. The needs are all a person's (with person given) or all the home's (with home and unit given); an
 * amount is only ever worked out from needs for the same (checked when needs.jsonc is read).
 *
 * @param {Array<object>} needs - the needs to work out, all for a person or all for the home
 * @param {Person|null} person - whose traits and attitudes count (for a person's needs)
 * @param {Home|null} home - the home building (for the home's needs)
 * @param {HomeUnit|null} unit - the unit whose kind and quality count (for the home's needs)
 * @returns {Object<string, number>} each need's full amount per its period, by need key
 */
function resolveAmounts(needs, person, home, unit) {
  const amounts = {};

  /**
   * Works out one need's amount (and those it depends on), once.
   *
   * @param {string} key - the need's key
   * @returns {number} its amount
   */
  function resolve(key) {
    if (key in amounts) {
      return amounts[key];
    }
    const amount = NEED_BY_KEY[key].amount;
    if (typeof amount === 'number') {
      amounts[key] = amount;
    } else if (amount.trait != null) {
      amounts[key] = person.traits[amount.trait];
    } else if (amount.shareOf != null) {
      resolveShares(amount.shareOf);
    } else if (amount.attitude != null) {
      amounts[key] = person.att[amount.attitude] * amount.max;
    } else if (amount.fromHome != null) {
      amounts[key] = unitAmount(unitSpecOf(home, unit), unit.quality, amount.fromHome);
    } else {
      amounts[key] = Math.max(0, resolve(amount.need) - resolve(amount.minus));
    }
    return amounts[key];
  }

  /**
   * Works out every share of one need: each liking × the need's amount (counted over the shares' period), then all
   * scaled down together if they add up to more than the need.
   *
   * @param {string} baseKey - the need they're shares of
   * @returns {void}
   */
  function resolveShares(baseKey) {
    const shares = SHARES_OF[baseKey];
    const base = resolve(baseKey);
    const daysOfBase = periodDays(shares[0]) / periodDays(NEED_BY_KEY[baseKey]);
    let total = 0;
    for (const need of shares) {
      amounts[need.key] = person.att[need.amount.attitude] * base * daysOfBase;
      total += amounts[need.key];
    }
    const limit = base * daysOfBase;
    if (total > limit) {
      for (const need of shares) {
        amounts[need.key] *= limit / total;
      }
    }
  }

  for (const need of needs) {
    resolve(need.key);
  }
  return amounts;
}

/**
 * The full amount of each of a person's needs ("for": "person"), from their own traits and attitudes.
 *
 * @param {Person} person - the person (their traits and att)
 * @returns {Object<string, number>} each personal need's full amount per its period, by need key
 */
export function personAmounts(person) {
  return resolveAmounts(PERSON_NEEDS, person, null, null);
}

/**
 * The amount of each of a home's needs ("for": "home": shelter, power, water), shared by everyone living in one of its
 * units.
 *
 * @param {Home} home - the home building
 * @param {HomeUnit} unit - the unit
 * @returns {Object<string, number>} each home need's amount per its period, for that unit, by need key
 */
export function homeNeedAmounts(home, unit) {
  return resolveAmounts(HOME_NEEDS, null, home, unit);
}

/**
 * The rates of a household's wants: for each of its people in turn, each need bought in the planner, with its amount for
 * that person per its period (and as a rate a day). What they actually want today is drawn from these
 * (drawTodaysWants). Needs without an unlock are always on; the rest unlock and grow, person by person:
 *   a need becomes POSSIBLE for a person once the household has lived here afterDays, earns at least minIncome a day
 *   (30-day average), and the always-on needs on the levels below are met: units had ÷ wanted ≥ levelsMetAt, smoothed
 *   and averaged over its people (level 0 by basic wellbeing). It then stays possible for that person (this records
 *   the unlock day on the person).
 *   Its STRENGTH starts at exposure.start (people in starting households: 1) and grows by exposure.perUnit for each
 *   unit that person consumes, up to 1: you come to want what you've tried. Amount = strength × the person's full
 *   amount for it.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @returns {Array<{key: string, need: object, person: string, rowKey: string, on: boolean, strength: number,
 *   amount: number, rate: number}>} one row per person and need bought in the planner, person by person and in need
 *   order: the need's key and definition, the person's id, the row's own key (person and need), whether it's
 *   unlocked, its strength, its amount per its period (0 when off) and that as a rate a day
 */
export function todaysWants(town, household) {
  const levelFill = Object.entries(household.levelFill || {});
  const livedHere = town.round - household.since;
  const income = household.incomeEMA || 0;
  const list = [];
  for (const personId of household.members) {
    const person = town.byId[personId];
    const amounts = personAmounts(person);
    for (const need of SHOP_NEEDS) {
      const unlock = need.unlock;

      if (unlock && person.unlocked[need.key] == null) {
        const levelsBelowMet = levelFill.every(function ([level, fill]) {
          return +level >= need.level || fill >= UNLOCKING.levelsMetAt;
        });
        if (livedHere >= unlock.afterRounds && income >= unlock.minIncome && levelsBelowMet) {
          person.unlocked[need.key] = town.round;
        }
      }

      const on = !unlock || person.unlocked[need.key] != null;
      let strength = 1;
      if (unlock) {
        strength = Math.min(1, person.strength[need.key] ?? EXPOSURE.start);
      }
      let amount = 0;
      if (on) {
        amount = amounts[need.key] * strength;
      }
      list.push({
        key: need.key, need, person: personId, rowKey: wantRowKey(personId, need.key), on, strength,
        amount, rate: amount / periodDays(need),
      });
    }
  }
  return list;
}

/**
 * The key of one person's row for one need (in todaysWants and everything keyed by row).
 *
 * @param {string} personId - the person's id
 * @param {string} needKey - the need's key
 * @returns {string} e.g. 'n14|hunger'
 */
export function wantRowKey(personId, needKey) {
  return personId + '|' + needKey;
}

/**
 * A whole number drawn from a rate: the whole part always, plus one more with the fraction as its chance (1.3 is 1,
 * or 2 three times in ten). A whole rate draws nothing from the random numbers.
 *
 * @param {number} rate - the rate, 0 or more
 * @param {function(): number} rng - random numbers in [0, 1)
 * @returns {number} a whole number
 */
export function wholeFromRate(rate, rng) {
  const whole = Math.floor(rate + 1e-9);
  const fraction = rate - whole;
  if (fraction > 1e-9 && rng() < fraction) {
    return whole + 1;
  }
  return whole;
}

/**
 * Draws one person's wants for today, in whole units, from their rates a day (needs.jsonc amounts are rates: a weekly
 * amount is spread over its 7 days). Each need is drawn once, in need order, except that a need worked out from others
 * waits for them: a share (each cuisine) is drawn after its base need (meals out), and if the shares drawn come to more
 * than the base drawn, the extra is dropped at random, a unit at a time; one need less another (home cooking) is
 * worked out from their draws.
 *
 * @param {Object<string, number>} rates - the person's rate a day for each need bought in the planner, by need key
 * @param {function(): number} rng - random numbers in [0, 1)
 * @returns {Object<string, number>} today's whole amount of each, by need key
 */
function drawPersonWants(rates, rng) {
  const drawn = {};

  /**
   * Draws (or works out) one need's amount today, once, with those it depends on first.
   *
   * @param {string} key - the need's key
   * @returns {number} today's whole amount
   */
  function draw(key) {
    if (key in drawn) {
      return drawn[key];
    }
    const amount = NEED_BY_KEY[key].amount;
    const isObject = typeof amount === 'object' && amount !== null;
    if (isObject && amount.shareOf != null) {
      drawShares(amount.shareOf);
    } else if (isObject && amount.need != null) {
      drawn[key] = Math.max(0, draw(amount.need) - draw(amount.minus));
    } else {
      drawn[key] = wholeFromRate(rates[key] || 0, rng);
    }
    return drawn[key];
  }

  /**
   * Draws every share of one need, after the need itself, then drops units at random while they come to more than it.
   *
   * @param {string} baseKey - the need they're shares of
   * @returns {void}
   */
  function drawShares(baseKey) {
    const base = draw(baseKey);
    const shares = SHARES_OF[baseKey];
    let total = 0;
    for (const need of shares) {
      drawn[need.key] = wholeFromRate(rates[need.key] || 0, rng);
      total += drawn[need.key];
    }
    while (total > base) {
      let pick = Math.floor(rng() * total);
      for (const need of shares) {
        if (pick < drawn[need.key]) {
          drawn[need.key]--;
          break;
        }
        pick -= drawn[need.key];
      }
      total--;
    }
  }

  for (const need of SHOP_NEEDS) {
    draw(need.key);
  }
  return drawn;
}

/**
 * What a household's people want today, in whole units: each person's wants drawn from their rates (the rows of
 * todaysWants), once a day per person, in member order, from the town's random numbers. The draw is kept on the
 * person (wantsToday, wantsDay), so asking again the same day gives the same wants and draws nothing more. Every row
 * is then a day's want: a weekly want missed today doesn't carry over.
 *
 * @param {Town} town - the simulation state
 * @param {object} household - the household
 * @param {Array<object>} rates - its rows from todaysWants()
 * @returns {Array<object>} the same rows with amount = today's whole amount (rate and the rest kept)
 */
export function drawTodaysWants(town, household, rates) {
  for (const personId of household.members) {
    const person = town.byId[personId];
    if (person.wantsRound === town.round && person.wantsToday) {
      continue;
    }
    const personRates = {};
    for (const row of rates) {
      if (row.person === personId) {
        personRates[row.key] = row.rate;
      }
    }
    person.wantsToday = drawPersonWants(personRates, town.rng);
    person.wantsRound = town.round;
  }
  return rates.map(function (row) {
    const person = town.byId[row.person];
    let amount = person.wantsToday[row.key] || 0;
    if (!row.on) {
      amount = 0;
    }
    return { ...row, amount };
  });
}

/**
 * A need's points today and the most they could be: weight × amount × curve(got ÷ amount), and weight × amount, where
 * amount is today's (a day's draw, so a weekly need's too). Needs without a weight score nothing.
 *
 * @param {object} need - one of NEEDS
 * @param {number} amount - today's amount
 * @param {number} got - quality-weighted units counted towards it
 * @returns {{points: number, max: number}} today's points and the most they could be
 */
export function needPoints(need, amount, got) {
  if (typeof need.weight !== 'number') {
    return { points: 0, max: 0 };
  }
  let points = 0;
  if (amount > 1e-9) {
    points = need.weight * amount * curveOf(need.curve, got / amount);
  }
  const max = need.weight * amount;
  return { points, max };
}

/**
 * A scored need met at home or by a utility, for wellbeing and the household panel: the units had and their
 * quality-weighted worth against the amount.
 *
 * @param {object} need - one of NEEDS (met at home or by a utility)
 * @param {number} amount - its amount today
 * @param {{units: number, level: number}} met - what was had: units, and their worth (units × quality)
 * @returns {object} the same fields as a scored want (key, label, level, per, feeds, buying, on, strength, unlocked,
 *   amount, got, n, quality, points, max, why)
 */
export function scoreMetNeed(need, amount, met) {
  const score = needPoints(need, amount, met.level);
  return {
    key: need.key, label: need.label, level: need.level, per: need.per, feeds: need.feeds, buying: need.buying,
    on: true, strength: 1, unlocked: null, amount, got: met.level, n: met.units,
    quality: met.units > 1e-9 ? met.level / met.units : 0, points: score.points, max: score.max, why: '',
  };
}

/**
 * A need's part in basic wellbeing: its fill, units × quality ÷ amount, at most 1 (0 if it wants none).
 *
 * @param {object} scored - a scored need (got and amount)
 * @returns {number} its fill, 0 to 1
 */
export function basicLevel(scored) {
  if (scored.amount > 0) {
    return Math.min(1, scored.got / scored.amount);
  }
  return 0;
}

/**
 * Basic wellbeing and contentment from a day's scored needs: basic = the average fill of the needs that feed it;
 * contentment = the points of the needs that feed it ÷ the most they could be (1 if they could be none).
 *
 * @param {Array<object>} scored - every need, scored, in order
 * @returns {{basic: number, contentment: number}} both, 0 to 1
 */
export function wellbeingParts(scored) {
  const basicLevels = [];
  let contentmentPoints = 0;
  let contentmentMax = 0;
  for (const entry of scored) {
    if (entry.feeds === 'basic') {
      basicLevels.push(basicLevel(entry));
    } else {
      contentmentPoints += entry.points;
      contentmentMax += entry.max;
    }
  }
  let basic = 0;
  if (basicLevels.length) {
    basic = basicLevels.reduce((total, level) => total + level, 0) / basicLevels.length;
  }
  const contentment = contentmentMax > 1e-9 ? contentmentPoints / contentmentMax : 1;
  return { basic, contentment };
}

// ----- in plain words, for the page -------------------------------------------------------------------------------

/**
 * How a need reads in a sentence: its phrase, or its label in lower case.
 *
 * @param {object} need - one of NEEDS
 * @returns {string} e.g. 'French food', 'coffee'
 */
export function needPhrase(need) {
  return need.phrase || need.label.toLowerCase();
}

/**
 * What one unit of a need is called in a sentence: its unit in needs.jsonc, or "unit".
 *
 * @param {object} need - one of NEEDS
 * @returns {string} e.g. 'portion'
 */
export function needUnit(need) {
  return need.unit || 'unit';
}

/**
 * What counts towards a need, in plain words.
 *
 * @param {object} need - one of NEEDS
 * @returns {string} e.g. 'any Good-or-better groceries or meals', 'any meals (French)'
 */
export function countsInWords(need) {
  const counts = need.counts;
  let text = goodsText(need);
  if (counts.minQuality != null) {
    text = `${qualityLabel(counts.minQuality)}-or-better ${text}`;
  }
  if (counts.property != null) {
    const label = propertiesLabel(counts.property);
    if (label) {
      text = `${text} (${label})`;
    }
  }
  return 'any ' + text;
}

/**
 * How much of a need a person (or a home) wants, in plain words, e.g. "their liking for coffee × 2 a day".
 *
 * @param {object} need - one of NEEDS
 * @returns {string} the amount's rule, with its period
 */
export function amountInWords(need) {
  const amount = need.amount;
  const per = need.per === 'week' ? 'a week' : 'a round';
  if (typeof amount === 'number') {
    return `${amount} ${per}`;
  }
  if (amount.trait != null) {
    return `their ${TRAITS[amount.trait].label.toLowerCase()} (a trait)`;
  }
  if (amount.shareOf != null) {
    const base = NEED_BY_KEY[amount.shareOf];
    const weekly = need.per === 'week' && base.per === 'round' ? ' × 7' : '';
    const others = SHARES_OF[amount.shareOf].filter(other => other !== need).map(needPhrase);
    const shared = others.length ? ` (scaled down with ${others.join(', ')} if together they come to more)` : '';
    return `their liking for ${ATTITUDES[amount.attitude].label} × their ${needPhrase(base)}${weekly} ${per}${shared}`;
  }
  if (amount.attitude != null) {
    return `their liking for ${ATTITUDES[amount.attitude].label} × ${amount.max} ${per}`;
  }
  if (amount.fromHome != null) {
    return `what the home uses, as its building's file writes it out for its quality now, ${per}`;
  }
  let whose = 'their';
  if (need.for === FOR_HOME) {
    whose = "the home's";
  }
  return `${whose} ${needPhrase(NEED_BY_KEY[amount.need])} less ${whose} ${needPhrase(NEED_BY_KEY[amount.minus])} ${per}`;
}

/**
 * How a trait is drawn, in plain words.
 *
 * @param {string} key - the trait's key
 * @returns {string} e.g. '2–4, all equally likely'
 */
export function traitInWords(key) {
  const trait = TRAITS[key];
  if (trait.draw === 'wholeNumber') {
    return `${trait.range[0]}–${trait.range[1]}, all equally likely`;
  }
  if (trait.draw === 'count') {
    return `each of their ${TRAITS[trait.of].label.toLowerCase()} with a chance of their own liking for ${ATTITUDES[trait.chance.attitude].label}`;
  }
  return `${trait.range[0]}–${trait.range[1]}, log-uniform`;
}
