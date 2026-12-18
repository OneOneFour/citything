// errands.js: The day's errands (step 2c-3): what each person goes out to buy, and buying it when they decide to go.
// Each morning a household's basket (shopping.js) is turned into errands: each person's meals at their meal place and
// cups at their coffee bar, and the household's stockpiled goods (groceries) on a run by its shopper (one run to each
// place: the grocery, or the road out for groceries from out of town). Stockpiled goods come out of the pantry first
// (households.js, stockpiles at home), so a run is only needed for today's shortfall, or to top the stock up when it
// runs low: to the shopper's own stockpiling preference (step 2c-4a). A shopper who finds the shop sold out on a run
// keeps more at home from then on (raiseStockpile).
//
// An errand is bought when its person decides to go (buyErrand, from people.js), at that moment, against what the
// place has then; the walk there comes after (the traffic's). A place that can't serve everything turns the rest away
// and the household plans again (planAgain), and the new items become new errands (errandsForItems).

import { STOCKPILED_GOODS, activityForGood, isStockpiled } from '../core/config.js';
import { OUTSIDE_PLACE } from '../world/routes.js';
import { buyOption, handOutToItems, optionAtQuality, planAgain, stillToCome } from './shopping.js';
import { raiseStockpile, setAsideFromPantry, stockRunningLow, stockpileRoom, stockpileTarget } from './households.js';
import { addUnits } from './inventory.js';

/**
 * One errand: someone going out to buy something.
 *
 * @typedef {object} Errand
 * @property {string} id - unique in the household's day
 * @property {string} household - the household's id
 * @property {string} person - who goes
 * @property {string} good - what it's for: 'meals', 'coffee' or 'groceries'
 * @property {boolean} run - true for a run for a stockpiled good (groceries: bags carried home to the pantry)
 * @property {string|null} line - the production line it buys from (null: out of town)
 * @property {string} place - where they go: the line's business's id, or OUTSIDE_PLACE
 * @property {Array<object>} items - the basket's items it buys
 * @property {{key: string, units: number, target: number}|null} restock - a run that also tops the stock up: the
 *   option, the units planned, and the units of its good the shopper wants free after today's use
 * @property {string} status - 'todo' (not bought yet), 'bought' (paid for, still to go), 'done' (been there),
 *   'turnedAway' (nothing could be bought there) or 'noTime' (no time to go today)
 * @property {number|null} arrivedAt - when they got there, as a clock reading
 */

/**
 * The activity an errand is (behaviour.jsonc activities): when and how its person goes, how long they stay.
 *
 * @param {Errand} errand - the errand
 * @returns {object} the activity
 */
export function activityOf(errand) {
  return activityForGood(errand.good);
}

/**
 * The kind of trip an errand is, for the map: what the walk and the stay count as, and how long they stay (its
 * activity's).
 *
 * @param {Errand} errand - the errand
 * @returns {{walkActivity: string, stayActivity: string, stayMinutes: number}} the activities and minutes there
 */
export function errandTrip(errand) {
  const activity = activityOf(errand);
  return { walkActivity: activity.walk, stayActivity: activity.stay, stayMinutes: activity.stayMinutes };
}

/**
 * Turns the morning's basket into errands: stockpiled goods out of the pantry first, everything else an errand for
 * whoever it's for (stockpiled goods for the shopper); and, for each stockpiled good, when its stock runs low (or
 * there's a shortfall to buy anyway) the run tops it up to the shopper's stockpiling preference (stockpileTarget).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {object} basket - its basket, just planned
 * @param {string} shopperId - who does the household's runs
 * @returns {Array<Errand>} the errands (also in basket.errands)
 */
export function startErrands(town, household, basket, shopperId) {
  basket.shopper = shopperId;
  const plannedToday = {};
  for (const item of basket.items) {
    const good = basket.optionsByKey[item.key].good;
    if (isStockpiled(good)) {
      plannedToday[good] = (plannedToday[good] || 0) + item.units;
    }
  }
  const errands = errandsForItems(town, household, basket, basket.items);
  const shortfall = {};
  for (const errand of errands) {
    if (errand.run) {
      for (const item of errand.items) {
        shortfall[errand.good] = (shortfall[errand.good] || 0) + item.units - (item.got || 0);
      }
    }
  }
  let comingHome = 0;
  for (const good in shortfall) {
    comingHome += shortfall[good];
  }
  for (const good of STOCKPILED_GOODS) {
    const goodShortfall = shortfall[good] || 0;
    const planned = plannedToday[good] || 0;
    if (goodShortfall > 0 || stockRunningLow(household, basket, good, planned)) {
      addRestock(town, household, basket, good, comingHome, planned);
    }
  }
  return basket.errands;
}

/**
 * Adds topping up a stockpiled good to the household's run (making one if there's none): its usual option (the one
 * planned most, in town first, else the cheapest in town, else the cheapest out of town), until what's free after
 * today's use reaches the shopper's target (their stockpiling preference × today's use), never past the pantry's cap
 * once everything still coming home today is in.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {object} basket - its basket
 * @param {string} good - the stockpiled good, e.g. 'groceries'
 * @param {number} comingHome - units of today's use still to buy on runs
 * @param {number} plannedToday - the units of the good planned today
 * @returns {void}
 */
function addRestock(town, household, basket, good, comingHome, plannedToday) {
  const target = stockpileTarget(town, household, town.byId[basket.shopper], good, plannedToday);
  const room = stockpileRoom(town, household, basket, good, target, comingHome);
  if (room <= 0) {
    return;
  }
  const option = restockOption(basket, good);
  if (!option) {
    return;
  }
  let errand = basket.errands.find(candidate => candidate.run && candidate.status === 'todo' && candidate.line === (option.firm ? option.firm.id : null));
  if (!errand) {
    errand = newErrand(household, basket, basket.shopper, option, true);
  }
  errand.restock = { key: option.key, units: room, target };
}

/**
 * The option a household tops its stock of a good up with: the one planned most today (in town first), else the
 * cheapest on sale in town, else the cheapest out of town.
 *
 * @param {object} basket - the household's basket
 * @param {string} good - the stockpiled good, e.g. 'groceries'
 * @returns {object|null} the option, or null if none is on sale
 */
function restockOption(basket, good) {
  const unitsByKey = new Map();
  for (const item of basket.items) {
    const option = basket.optionsByKey[item.key];
    if (option.good === good && !basket.unavailable[option.key]) {
      unitsByKey.set(item.key, (unitsByKey.get(item.key) || 0) + item.units);
    }
  }
  let best = null;
  let bestScore = -Infinity;
  for (const [key, units] of unitsByKey) {
    const option = basket.optionsByKey[key];
    const score = units + (option.firm ? 1000 : 0);
    if (score > bestScore) {
      best = option;
      bestScore = score;
    }
  }
  if (best) {
    return best;
  }
  const onSale = basket.options.filter(option => option.good === good && !basket.unavailable[option.key]);
  onSale.sort(function (a, b) {
    const inTownFirst = Number(Boolean(b.firm)) - Number(Boolean(a.firm));
    if (inTownFirst) {
      return inTownFirst;
    }
    return a.price - b.price;
  });
  return onSale[0] || null;
}

/**
 * A new errand for one person to one place, added to the basket's errands.
 *
 * @param {Household} household - the household
 * @param {object} basket - its basket
 * @param {string} personId - who goes
 * @param {object} option - what it buys (its firm says where; none: out of town)
 * @param {boolean} run - whether it's a grocery run
 * @returns {Errand} the errand
 */
function newErrand(household, basket, personId, option, run) {
  let line = null;
  let place = OUTSIDE_PLACE;
  if (option.firm) {
    line = option.firm.id;
    place = option.firm.business.id;
  }
  const errand = {
    id: household.id + '|' + basket.day + '|' + basket.errands.length, household: household.id, person: personId,
    good: option.good, run, line, place, items: [], restock: null, status: 'todo', arrivedAt: null,
  };
  basket.errands.push(errand);
  return errand;
}

/**
 * Turns planned items into errands: a stockpiled good (groceries) comes out of the pantry first, and what's left goes
 * on a run to its place; anything else goes on an errand to its place. Who goes is the activity's (behaviour.jsonc
 * activities, who): the household's shopper, or the person it's for. Items join an errand
 * not yet bought to the same place where there is one.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {object} basket - its basket
 * @param {Array<object>} items - the items to place
 * @returns {Array<Errand>} the errands made or added to
 */
export function errandsForItems(town, household, basket, items) {
  const touched = [];
  for (const item of items) {
    const option = basket.optionsByKey[item.key];
    const run = isStockpiled(option.good);
    if (run) {
      takeFromPantry(household, basket, option, item);
      if (item.done) {
        continue;
      }
    }
    let personId = item.person;
    if (activityForGood(option.good).who === 'shopper') {
      personId = basket.shopper;
    }
    const line = option.firm ? option.firm.id : null;
    let errand = basket.errands.find(function (candidate) {
      return candidate.status === 'todo' && candidate.person === personId && candidate.line === line
        && candidate.good === option.good && candidate.run === run;
    });
    if (!errand) {
      errand = newErrand(household, basket, personId, option, run);
    }
    errand.items.push(item);
    if (!touched.includes(errand)) {
      touched.push(errand);
    }
  }
  return touched;
}

/**
 * Covers as much of an item as the pantry's free units can: they're set aside for its person's use tonight (cooking)
 * and count for them now (at the quality they are). An item fully covered is done.
 *
 * @param {Household} household - the household
 * @param {object} basket - its basket
 * @param {object} option - the item's option (a stockpiled good)
 * @param {object} item - the item
 * @returns {void}
 */
function takeFromPantry(household, basket, option, item) {
  const wanted = Math.floor(item.units - (item.got || 0) + 1e-9);
  const taken = setAsideFromPantry(household, basket, option.good, option.quality, wanted);
  for (const part of taken) {
    handOutToItems(basket, optionAtQuality(option, part.quality), part.units, [item]);
  }
}

/**
 * Buys an errand, when its person decides to go: every item still to buy (each option all at once, from the place at
 * that moment), handed out to the people it's for; a run's units go into the pantry, set aside for tonight's use,
 * and a run that tops the stock up does so (with the cash left once the rest of today's shopping is allowed for;
 * units the place can't sell for that don't count as turned away). A shopper who finds the grocery sold out keeps
 * more at home from then on (raiseStockpile). Where a place couldn't serve everything, the household plans again and
 * the new items become errands. Bought from more than one place, the errand goes to the one it bought most from, and
 * the others become errands of their own (already paid for).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Errand} errand - the errand (status 'todo')
 * @param {number} clock - the moment, as a clock reading
 * @returns {Array<Errand>} new errands (from planning again, or other places bought from)
 */
export function buyErrand(town, household, errand, clock) {
  const basket = household.basket;
  if (!basket || errand.status !== 'todo' || basket.day !== town.day) {
    return [];
  }
  const byKey = new Map();
  for (const item of errand.items) {
    if (item.done || item.dropped) continue;
    if (!byKey.has(item.key)) {
      byKey.set(item.key, []);
    }
    byKey.get(item.key).push(item);
  }
  const unitsByPlace = new Map();
  let missing = false;
  for (const [key, items] of byKey) {
    const option = basket.optionsByKey[key];
    let wanted = 0;
    for (const item of items) {
      wanted += item.units - (item.got || 0);
    }
    const purchase = buyOption(town, household, basket, option, wanted, clock);
    if (errand.run && purchase.soldOut) {
      raiseStockpile(town, town.byId[errand.person], option.good, `${option.firm.business.name} was sold out`);
    }
    for (const part of purchase.from) {
      const asBought = optionAtQuality(option, part.quality);
      if (errand.run) {
        addUnits(household.pantry, option.good, part.quality, part.units);
        addUnits(basket.setAside, option.good, part.quality, part.units);
      }
      handOutToItems(basket, asBought, part.units, items);
      addUnitsAt(town, unitsByPlace, part);
    }
    if (purchase.units < wanted - 1e-6) {
      basket.unavailable[key] = true;
      missing = true;
      for (const item of items) {
        if (!item.done) {
          item.dropped = true;
        }
      }
    }
  }
  if (errand.restock) {
    topUpPantry(town, household, basket, errand, clock, unitsByPlace);
  }

  const newErrands = [];
  if (missing) {
    newErrands.push(...errandsForItems(town, household, basket, planAgain(household, basket)));
    // a run that was to fill the stock fills it wherever the household now goes for that good
    if (errand.run && errand.restock && unitsByPlace.size === 0) {
      const nextRun = newErrands.find(candidate => candidate.run && candidate.status === 'todo' && !candidate.restock);
      if (nextRun && nextRun.items.length) {
        nextRun.restock = { key: nextRun.items[0].key, units: errand.restock.units, target: errand.restock.target };
      }
    }
  }
  if (unitsByPlace.size === 0) {
    errand.status = 'turnedAway';
    return newErrands;
  }
  errand.status = 'bought';
  newErrands.push(...splitByPlace(household, basket, errand, unitsByPlace));
  return newErrands;
}

/**
 * Tops the stock up on a run: as many units of its restock option as it takes for what's free of its good after
 * today's use to reach the shopper's target, as there's room for under the cap and as the cash allows once the rest of
 * today's shopping is paid for. What the place can't sell for this doesn't count as turned away (they try again on
 * another run, so counting it would count the same groceries day after day), it isn't part of the day's budget, and
 * nobody plans again for it; but a shopper who finds it sold out keeps more at home from then on.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {object} basket - its basket
 * @param {Errand} errand - the run
 * @param {number} clock - the moment
 * @param {Map<string, object>} unitsByPlace - units bought by place so far on this errand (added to)
 * @returns {void}
 */
function topUpPantry(town, household, basket, errand, clock, unitsByPlace) {
  const option = basket.optionsByKey[errand.restock.key];
  if (!option) {
    return;
  }
  const room = stockpileRoom(town, household, basket, option.good, errand.restock.target, 0);
  const units = Math.min(errand.restock.units, room);
  if (units <= 0) {
    return;
  }
  const maxSpend = Math.max(0, household.cash - stillToCome(basket).cost);
  const moneyLeftBefore = basket.moneyLeft;
  const purchase = buyOption(town, household, basket, option, units, clock, maxSpend, false);
  basket.moneyLeft = moneyLeftBefore;
  if (purchase.soldOut) {
    raiseStockpile(town, town.byId[errand.person], option.good, `${option.firm.business.name} was sold out`);
  }
  for (const part of purchase.from) {
    addUnits(household.pantry, option.good, part.quality, part.units);
    addUnitsAt(town, unitsByPlace, part);
  }
}

/**
 * Adds units bought at a place to a tally by place.
 *
 * @param {Town} town - the simulation state
 * @param {Map<string, object>} unitsByPlace - the tally, by place id (a business's, or OUTSIDE_PLACE)
 * @param {{id: string, units: number}} part - what was bought where (id: the line's, or 'world')
 * @returns {void}
 */
function addUnitsAt(town, unitsByPlace, part) {
  let place = OUTSIDE_PLACE;
  let line = null;
  if (part.id !== 'world') {
    line = part.id;
    place = town.byId[part.id].business.id;
  }
  if (!unitsByPlace.has(place)) {
    unitsByPlace.set(place, { place, line, units: 0 });
  }
  unitsByPlace.get(place).units += part.units;
}

/**
 * After an errand is bought: it goes to the place it bought most from, and any other place it bought from becomes an
 * errand of its own, already paid for.
 *
 * @param {Household} household - the household
 * @param {object} basket - its basket
 * @param {Errand} errand - the bought errand
 * @param {Map<string, object>} unitsByPlace - what it bought, by place
 * @returns {Array<Errand>} the other places' errands
 */
function splitByPlace(household, basket, errand, unitsByPlace) {
  const places = Array.from(unitsByPlace.values()).sort((a, b) => b.units - a.units);
  errand.place = places[0].place;
  errand.line = places[0].line;
  const others = [];
  for (const other of places.slice(1)) {
    const extra = {
      id: household.id + '|' + basket.day + '|' + basket.errands.length, household: household.id,
      person: errand.person, good: errand.good, run: errand.run, line: other.line, place: other.place, items: [],
      restock: null, status: 'bought', arrivedAt: null,
    };
    basket.errands.push(extra);
    others.push(extra);
  }
  return others;
}

/**
 * Gives up on an errand there's no time for today: nothing is bought there, its items count as "no time to get
 * there", and the household plans again without that option for what's still missing (cooking at home instead of a
 * meal out, say); the new items become errands.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Errand} errand - the errand
 * @returns {Array<Errand>} the new errands
 */
export function giveUpErrand(town, household, errand) {
  const basket = household.basket;
  errand.status = 'noTime';
  let dropped = false;
  for (const item of errand.items) {
    if (!item.done && !item.dropped) {
      item.dropped = true;
      basket.noTime[item.key] = true;
      basket.unavailable[item.key] = true;
      dropped = true;
    }
  }
  if (!dropped) {
    return [];
  }
  return errandsForItems(town, household, basket, planAgain(household, basket));
}
