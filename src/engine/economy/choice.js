// choice.js: Choosing a place: appeal (price, quality, taste, how trips there feel), and each household's usual shop
// or restaurant.

import { BEHAVIOUR, SETTINGS, satisfaction } from '../core/config.js';
import { isOpen, linesMaking } from '../core/queries.js';
import { walkMinutes } from '../world/routes.js';
import { noteChosenPrice } from './events.js';

/**
 * How a trip felt, from 0 to 1 (settings.jsonc travel): e^(−minutes waiting ÷ waitScaleMinutes) × e^(−minutes walking
 * beyond walkFreeMinutes ÷ walkScaleMinutes). A long wait or a long walk makes it very low.
 *
 * @param {number} waited - minutes spent waiting: for room where they were, and in the queue on arrival
 * @param {number} walked - minutes spent walking
 * @returns {number} the trip's satisfaction, 0 to 1
 */
export function tripSatisfaction(waited, walked) {
  const travel = BEHAVIOUR.travel;
  const waitFactor = Math.exp(-Math.max(0, waited) / travel.waitScaleMinutes);
  const walkFactor = Math.exp(-Math.max(0, walked - travel.walkFreeMinutes) / travel.walkScaleMinutes);
  return waitFactor * walkFactor;
}

/**
 * How trips to a place feel to a household: its own running figure for places it has been to (household.tripScore,
 * by business id), otherwise what the walk from home alone would give.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {ProductionLine} line - the place (a business's production line)
 * @returns {number} 0 to 1
 */
export function placeTripScore(town, household, line) {
  const placeId = line.business.id;
  const known = household.tripScore ? household.tripScore[placeId] : undefined;
  if (known !== undefined) {
    return known;
  }
  const walk = walkMinutes(town, household.home, placeId);
  if (!Number.isFinite(walk)) {
    return 0;
  }
  return tripSatisfaction(0, walk);
}

/**
 * A household's lasting personal taste for a place, drawn the first time it is asked for and kept. It is a Gumbel
 * draw, so choices between similar places look like a logit. A taste is for the place, so a business's production
 * lines share one (kept under the business's id).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - whose taste
 * @param {Entity|ProductionLine} node - the place: a home, or a business's production line
 * @returns {number} the taste, added to the place's appeal for this household
 */
export function tasteOf(town, household, node) {
  let placeId = node.id;
  if (node.business) placeId = node.business.id;
  household.tastes = household.tastes || {};
  if (household.tastes[placeId] === undefined) {
    const gumbel = -Math.log(-Math.log(town.rng() + 1e-9) + 1e-9);
    household.tastes[placeId] = gumbel * SETTINGS.choice.personalTasteSpread;
  }
  return household.tastes[placeId];
}

/**
 * How appealing a place is to a household: −k·log(price) + w·satisfaction + the place's general taste + this
 * household's taste − b·(how often it was sold out) − t·(1 − how trips there feel) (for a shop or eatery).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is choosing
 * @param {Entity|ProductionLine} node - the place: a home, or a business's production line
 * @param {number} sat - how much of the need one unit meets there (its quality's satisfaction)
 * @param {number} [awayFrac] - the share of recent days the place was sold out when the household came to buy
 * @param {number} [cost] - what it costs, if not its price (a home: rent + bills, see homeCostADay)
 * @returns {number} the appeal; higher is better
 */
export function appeal(town, household, node, sat, awayFrac, cost) {
  const choice = SETTINGS.choice;
  let price = node.price;
  if (cost != null) {
    price = cost;
  }
  const priceTerm = -choice.priceWeight * Math.log(price);
  const satisfactionTerm = choice.satisfactionWeight * sat;
  const placeTaste = node.taste || 0;
  const personalTaste = tasteOf(town, household, node);
  const busyTerm = choice.busyWeight * (awayFrac || 0);
  let travelTerm = 0;
  if (node.business && household.home) {
    travelTerm = BEHAVIOUR.travel.appealWeight * (1 - placeTripScore(town, household, node));
  }
  return priceTerm + satisfactionTerm + placeTaste + personalTaste - busyTerm - travelTerm;
}

// For each kind of good households shop for (a good at a quality, with the properties its maker added, such as a
// cuisine), a household has a usual place: a business's production line making that kind (household.usual holds the
// line's id). How much it buys there is planShopping's job. A kind's properties are written as their propertiesKey
// (config.js), e.g. 'cuisine=french', or '' for none.

/**
 * The key a household's usual place (and how often it was sold out) is stored under.
 *
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'
 * @param {string} addsKey - the properties its maker added, as their propertiesKey, e.g. 'cuisine=french'; '' for none
 * @returns {string} e.g. 'meals:good:cuisine=french'
 */
export function usualKey(good, quality, addsKey) {
  return good + ':' + quality + ':' + (addsKey || '');
}

/**
 * Whether a production line makes this quality, with these properties.
 *
 * @param {ProductionLine} line - the production line
 * @param {string|null} quality - e.g. 'good'
 * @param {string} addsKey - the properties, as their propertiesKey, e.g. 'cuisine=french'; '' for none
 * @returns {boolean} true if it matches both
 */
export function sameKind(line, quality, addsKey) {
  return line.quality === quality && line.addsKey === (addsKey || '');
}

/**
 * The most appealing open production line making one kind of good (a quality and properties), for a household. The
 * household's current place gets a bonus (the cost of switching), so people don't hop between near-identical shops.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is choosing
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {ProductionLine|null} current - the household's current place, if any
 * @param {string} addsKey - the properties, as their propertiesKey, e.g. 'cuisine=french'; '' for none
 * @returns {ProductionLine|null} the chosen line, or null if none is open
 */
export function choose(town, household, good, quality, current, addsKey) {
  const key = usualKey(good, quality, addsKey);
  const options = linesMaking(town, good).filter(line => sameKind(line, quality, addsKey));
  if (!options.length) {
    return null;
  }
  let best = null;
  let bestAppeal = -1e9;
  for (const line of options) {
    const isCurrent = line === current;
    let awayShare = 0;
    let switchBonus = 0;
    if (isCurrent) {
      awayShare = household.away[key] || 0;
      switchBonus = SETTINGS.choice.switchCost;
    }
    const lineAppeal = appeal(town, household, line, satisfaction(quality), awayShare) + switchBonus;
    if (lineAppeal > bestAppeal) {
      bestAppeal = lineAppeal;
      best = line;
    }
  }
  return best;
}

/**
 * A household's usual place for one kind of good (a quality and properties). It keeps its usual place while that is open and still
 * sells the same kind; otherwise it chooses a new one and starts afresh on how often it was sold out.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - whose usual place
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'
 * @param {string} addsKey - the properties, as their propertiesKey, e.g. 'cuisine=french'; '' for none
 * @returns {ProductionLine|null} the usual place's production line, or null if none is open
 */
export function usualFirm(town, household, good, quality, addsKey) {
  const key = usualKey(good, quality, addsKey);
  const current = town.byId[household.usual[key]];
  if (isOpen(current) && sameKind(current, quality, addsKey)) {
    return current;
  }
  const place = choose(town, household, good, quality, null, addsKey);
  if (place) {
    household.usual[key] = place.id;
    noteChosenPrice(household, key, place);
  } else {
    household.usual[key] = null;
  }
  household.away[key] = 0;
  return place;
}
