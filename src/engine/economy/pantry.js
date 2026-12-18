// pantry.js: Groceries at home (step 2c-3), the household's own rules for its pantry. A household keeps the storable
// goods it buys (groceries) in its pantry, up to its home's cap (its home file in config/buildings, pantry), and cooking at
// home uses them up at the end of the day. Each morning the planner's home cooking comes out of the pantry first; what
// it lacks is bought on a grocery run, which also tops the pantry up when it runs low (settings.jsonc pantry): to the
// shopper's own stockpiling preference (step 2c-4a), a number of days of home cooking each person likes to keep at
// home, which rises after a sell-out or a hungry day and drifts back down while the shop keeps its shelves full.
//
// household.pantry is an inventory (inventory.js: whole units by good and quality, 'groceries|standard' → 6), the same
// kind of store as a business's stock; this file holds only what is particular to a home: its cap, when to restock,
// setting aside for the morning's plan, cooking each night and a new household's first groceries. A unit counts for
// whoever it is set aside for (basket.setAside, an inventory of the same keys) once it's in the pantry, and leaves the
// pantry when it's cooked.

import { hashText } from '../core/util.js';
import { HOME_TYPES, SETTINGS, homeTypeUnits } from '../core/config.js';
import {
  addUnits, dropEmpty, inventoryTotal, pickUnits, removeUnits, stockKeyParts, trimToTotalCap,
} from './inventory.js';

/**
 * The most units a household can keep at home: its home's pantry, from its home file (0 with no home).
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
  return homeTypeUnits(home.homeType)[0].pantry;
}

/**
 * How many units a household has at home, all goods and qualities together.
 *
 * @param {Household} household - the household
 * @returns {number} whole units
 */
export function pantryUnits(household) {
  return inventoryTotal(household.pantry);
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
    setAside = inventoryTotal(basket.setAside);
  }
  return pantryUnits(household) - setAside;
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
  if (!basket.setAside) {
    basket.setAside = {};
  }
  const options = { otherQualities: true, spokenFor: basket.setAside };
  const picked = pickUnits(household.pantry, good, quality, units, options);
  for (const part of picked) {
    addUnits(basket.setAside, good, part.quality, part.units);
  }
  return picked;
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
  const basket = household.basket;
  let cooked = 0;
  if (basket && basket.setAside) {
    for (const key in basket.setAside) {
      const parts = stockKeyParts(key);
      cooked += removeUnits(household.pantry, parts.good, parts.quality, basket.setAside[key]);
    }
    basket.setAside = {};
  }
  trimPantryToCap(town, household);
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
  const basket = household.basket;
  let setAside = {};
  if (basket && basket.day === town.day && basket.setAside) {
    setAside = basket.setAside;
  }
  const thrownAway = trimToTotalCap(household.pantry, pantryCap(town, household), 'worstFirst', setAside);
  dropEmpty(household.pantry);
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
  addUnits(household.pantry, 'groceries', quality, units);
}

// ----- Personal stockpiling (step 2c-4a) -----------------------------------------------------------------------------

/**
 * A new person's stockpiling preference: how many days of home cooking they like to keep at home beyond today, drawn
 * evenly between pantry.stockpile.daysFrom and daysTo. The draw comes from the person's id and the town's seed (like a
 * household's morning-plan minute), not the town's random numbers, so adding it left every other draw as it was.
 *
 * @param {Town} town - the simulation state (its seed)
 * @param {string} personId - the person's id
 * @returns {number} days, possibly fractional
 */
export function drawStockpileDays(town, personId) {
  const stockpile = SETTINGS.pantry.stockpile;
  const fraction = (hashText('stockpile|' + town.seed + '|' + personId) % 10000) / 10000;
  return stockpile.daysFrom + fraction * (stockpile.daysTo - stockpile.daysFrom);
}

/**
 * How many units a shopper wants free in the pantry after today's cooking: their stockpiling preference × today's
 * home cooking (at least a unit a day), rounded to whole units, never past the pantry's cap.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Person|undefined} shopper - who does today's grocery run (their own preference counts)
 * @param {number} cookingToday - the units of home cooking planned today
 * @returns {number} whole units
 */
export function stockpileTarget(town, household, shopper, cookingToday) {
  let days = SETTINGS.pantry.stockpile.daysFrom;
  if (shopper && shopper.stockpileDays != null) {
    days = shopper.stockpileDays;
  }
  const wanted = Math.round(days * Math.max(1, cookingToday));
  return Math.min(pantryCap(town, household), wanted);
}

/**
 * A person's stockpiling preference rises by pantry.stockpile.raiseDays (at most once a day, never past daysTo): they
 * found the grocery sold out, or someone in their household went without food. The day and the reason are kept for
 * the household's card (stockpileRaisedDay, stockpileWhy).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {string} why - what happened, in plain words, e.g. 'Market Hall was sold out'
 * @returns {boolean} true if it rose today (false if it already had, or is at the top)
 */
export function raiseStockpile(town, person, why) {
  const stockpile = SETTINGS.pantry.stockpile;
  if (!person || person.gone || person.stockpileRaisedDay === town.day) {
    return false;
  }
  person.stockpileRaisedDay = town.day;
  person.stockpileWhy = why;
  const before = person.stockpileDays ?? stockpile.daysFrom;
  const after = Math.min(stockpile.daysTo, before + stockpile.raiseDays);
  if (after <= before + 1e-9) {
    return false;
  }
  person.stockpileDays = after;
  return true;
}

/**
 * A person's weekly drift (their tendency, about weekly): if nothing has made their stockpiling preference rise for
 * a whole week (the shop always had stock for them and nobody at home went hungry), it falls by
 * pantry.stockpile.dropDaysAWeek, never below daysFrom.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {void}
 */
export function driftStockpile(town, person) {
  const stockpile = SETTINGS.pantry.stockpile;
  const week = Math.max(1, SETTINGS.clock.tendenciesEveryDays);
  if (person.gone || person.stockpileDays == null) {
    return;
  }
  if (person.stockpileRaisedDay != null && town.day - person.stockpileRaisedDay < week) {
    return;
  }
  person.stockpileDays = Math.max(stockpile.daysFrom, person.stockpileDays - stockpile.dropDaysAWeek);
}

/**
 * Days as plain words, to one decimal place: "1 day", "2.5 days".
 *
 * @param {number} days - the days
 * @returns {string} the text
 */
export function daysText(days) {
  const rounded = Math.round(days * 10) / 10;
  if (rounded === 1) {
    return '1 day';
  }
  return `${rounded} days`;
}
