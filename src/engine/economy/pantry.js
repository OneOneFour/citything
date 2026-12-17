// pantry.js: Groceries at home (step 2c-3). A household keeps the storable goods it buys (groceries) in its pantry,
// up to its home type's cap (economy.jsonc homeTypes, pantry), and cooking at home uses them up at the end of the
// day. Each morning the planner's home cooking comes out of the pantry first; what it lacks is bought on a grocery
// run, which also fills the pantry up to its cap when it runs low (settings.jsonc pantry).
//
// household.pantry holds whole units by good and quality ('groceries:standard' → 6). A unit counts for whoever it is
// set aside for (basket.setAside, by the same keys) once it's in the pantry, and leaves the pantry when it's cooked.

import { hashText } from '../core/util.js';
import { HOME_TYPES, SETTINGS, qualityIndex } from '../core/config.js';

/**
 * The key a pantry keeps a good of one quality under.
 *
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'
 * @returns {string} e.g. 'groceries:standard'
 */
export function pantryKey(good, quality) {
  return good + ':' + (quality || '');
}

/**
 * The good and quality a pantry key names.
 *
 * @param {string} key - e.g. 'groceries:standard'
 * @returns {{good: string, quality: string|null}} its parts
 */
function pantryKeyParts(key) {
  const [good, quality] = key.split(':');
  return { good, quality: quality || null };
}

/**
 * The most units a household can keep at home: its home type's pantry (0 with no home).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} whole units
 */
export function pantryCap(town, household) {
  const home = town.byId[household.home];
  if (!home || !HOME_TYPES[home.homeType]) {
    return 0;
  }
  return HOME_TYPES[home.homeType].pantry || 0;
}

/**
 * How many units a household has at home, all goods and qualities together.
 *
 * @param {Household} household - the household
 * @returns {number} whole units
 */
export function pantryUnits(household) {
  let total = 0;
  for (const key in household.pantry || {}) {
    total += household.pantry[key];
  }
  return total;
}

/**
 * How many units at home are not yet set aside for today's cooking.
 *
 * @param {Household} household - the household
 * @param {object|null} basket - today's basket (its setAside), or null
 * @returns {number} whole units
 */
export function pantryFree(household, basket) {
  let setAside = 0;
  if (basket && basket.setAside) {
    for (const key in basket.setAside) {
      setAside += basket.setAside[key];
    }
  }
  return pantryUnits(household) - setAside;
}

/**
 * Puts units into the pantry (the caller keeps within the cap).
 *
 * @param {Household} household - the household
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'
 * @param {number} units - whole units
 * @returns {void}
 */
export function addToPantry(household, good, quality, units) {
  if (!(units > 0)) {
    return;
  }
  if (!household.pantry) {
    household.pantry = {};
  }
  const key = pantryKey(good, quality);
  household.pantry[key] = (household.pantry[key] || 0) + units;
}

/**
 * Sets units of a good aside for today's cooking from what's free in the pantry: the quality asked for first, then
 * the other qualities, best first. Nothing leaves the pantry until it's cooked.
 *
 * @param {Household} household - the household
 * @param {object} basket - today's basket (its setAside is added to)
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - the quality wanted
 * @param {number} units - how many units are wanted
 * @returns {Array<{quality: string|null, units: number}>} what was set aside, by quality (may come to fewer units)
 */
export function setAsideFromPantry(household, basket, good, quality, units) {
  const pantry = household.pantry || {};
  if (!basket.setAside) {
    basket.setAside = {};
  }
  const keys = Object.keys(pantry).filter(key => pantryKeyParts(key).good === good);
  keys.sort(function (a, b) {
    const wantedFirst = Number(pantryKeyParts(b).quality === quality) - Number(pantryKeyParts(a).quality === quality);
    if (wantedFirst) {
      return wantedFirst;
    }
    return qualityIndex(pantryKeyParts(b).quality) - qualityIndex(pantryKeyParts(a).quality);
  });
  const taken = [];
  let wanted = units;
  for (const key of keys) {
    if (wanted <= 0) {
      break;
    }
    const free = pantry[key] - (basket.setAside[key] || 0);
    const take = Math.min(free, wanted);
    if (take > 0) {
      basket.setAside[key] = (basket.setAside[key] || 0) + take;
      taken.push({ quality: pantryKeyParts(key).quality, units: take });
      wanted -= take;
    }
  }
  return taken;
}

/**
 * Cooking at home, at the end of the day: everything set aside today leaves the pantry; then anything still over the
 * cap is thrown away, the worst first.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} the units cooked
 */
export function cookFromPantry(town, household) {
  const pantry = household.pantry || {};
  const basket = household.basket;
  let cooked = 0;
  if (basket && basket.setAside) {
    for (const key in basket.setAside) {
      const units = Math.min(pantry[key] || 0, basket.setAside[key]);
      pantry[key] = (pantry[key] || 0) - units;
      cooked += units;
    }
    basket.setAside = {};
  }
  trimPantryToCap(town, household);
  household.pantry = pantry;
  return cooked;
}

/**
 * Throws away what a pantry holds over its cap (after a move to a smaller home), the worst first, leaving what's set
 * aside for today's cooking.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} the units thrown away
 */
export function trimPantryToCap(town, household) {
  const pantry = household.pantry || {};
  const basket = household.basket;
  let setAside = {};
  if (basket && basket.day === town.day && basket.setAside) {
    setAside = basket.setAside;
  }
  let over = pantryUnits(household) - pantryCap(town, household);
  let thrownAway = 0;
  const worstFirst = Object.keys(pantry).sort((a, b) => qualityIndex(pantryKeyParts(a).quality) - qualityIndex(pantryKeyParts(b).quality));
  for (const key of worstFirst) {
    if (over <= 0) {
      break;
    }
    const free = pantry[key] - (setAside[key] || 0);
    const thrown = Math.min(free, over);
    if (thrown > 0) {
      pantry[key] -= thrown;
      over -= thrown;
      thrownAway += thrown;
    }
  }
  for (const key of Object.keys(pantry)) {
    if (pantry[key] <= 0) {
      delete pantry[key];
    }
  }
  household.pantry = pantry;
  return thrownAway;
}

/**
 * Whether the pantry is running low: what's free after today's cooking would be less than restockBelowDays of
 * today's home cooking (at least a unit a day).
 *
 * @param {Household} household - the household
 * @param {object} basket - today's basket (its setAside)
 * @param {number} cookingToday - the units of home cooking planned today
 * @returns {boolean} true if it's time to fill it up
 */
export function pantryRunningLow(household, basket, cookingToday) {
  const enoughFor = SETTINGS.pantry.restockBelowDays * Math.max(1, cookingToday);
  return pantryFree(household, basket) < enoughFor - 1e-9;
}

/**
 * A new household's groceries at home: a share of its pantry's cap, between pantry.startShare.from and .to (fixed by
 * the household's id, so not everyone shops on the same day), and at least a day of its people's portions, of a
 * quality. A town's households start with their pantries stocked, as they would be in a town that has been going a
 * while: groceries made at the pace they're eaten could never fill them.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household (with its members and home)
 * @param {string} quality - the groceries' quality
 * @returns {void}
 */
export function stockNewPantry(town, household, quality) {
  let portions = 0;
  for (const personId of household.members) {
    const person = town.byId[personId];
    portions += (person && person.traits && person.traits.portions) || 0;
  }
  const share = SETTINGS.pantry.startShare;
  const fraction = (hashText('pantry|' + household.id) % 1000) / 1000;
  const cap = pantryCap(town, household);
  const units = Math.min(cap, Math.max(portions, Math.round(cap * (share.from + fraction * (share.to - share.from)))));
  household.pantry = {};
  addToPantry(household, 'groceries', quality, units);
}
