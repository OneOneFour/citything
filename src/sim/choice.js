// choice.js: Choosing a place: appeal (price, quality, taste), and each household's usual shop or restaurant.

import { SETTINGS, satisfaction } from './config.js';
import { isOpen, linesMaking } from './queries.js';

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
 * household's taste − b·(how often it was too busy).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is choosing
 * @param {Entity|ProductionLine} node - the place: a home, or a business's production line
 * @param {number} sat - how much of the need one unit meets there (its quality's satisfaction)
 * @param {number} [awayFrac] - the share of recent visits the place was too busy to serve the household
 * @returns {number} the appeal; higher is better
 */
export function appeal(town, household, node, sat, awayFrac) {
  const choice = SETTINGS.choice;
  const priceTerm = -choice.priceWeight * Math.log(node.price);
  const satisfactionTerm = choice.satisfactionWeight * sat;
  const placeTaste = node.taste || 0;
  const personalTaste = tasteOf(town, household, node);
  const busyTerm = choice.busyWeight * (awayFrac || 0);
  return priceTerm + satisfactionTerm + placeTaste + personalTaste - busyTerm;
}

// For each kind of food (or coffee), quality and cuisine, a household has a usual place: a business's production line
// making that kind (household.usual holds the line's id). How much it buys there is planFood's job.

/**
 * The key a household's usual place (and how often it was too busy) is stored under.
 *
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} cuisine - e.g. 'french', or null for goods without one
 * @returns {string} e.g. 'meals:good:french'
 */
export function usualKey(good, quality, cuisine) {
  return good + ':' + quality + ':' + (cuisine || '');
}

/**
 * Whether a production line makes this quality and cuisine.
 *
 * @param {ProductionLine} line - the production line
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} cuisine - e.g. 'french', or null
 * @returns {boolean} true if it matches both
 */
export function sameKind(line, quality, cuisine) {
  return line.quality === quality && (line.cuisine || null) === (cuisine || null);
}

/**
 * The most appealing open production line making one good, at one quality and cuisine, for a household. The
 * household's current place gets a bonus (the cost of switching), so people don't hop between near-identical shops.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is choosing
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {ProductionLine|null} current - the household's current place, if any
 * @param {string|null} cuisine - e.g. 'french', or null
 * @returns {ProductionLine|null} the chosen line, or null if none is open
 */
export function choose(town, household, good, quality, current, cuisine) {
  const key = usualKey(good, quality, cuisine);
  const options = linesMaking(town, good).filter(line => sameKind(line, quality, cuisine));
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
 * A household's usual place for one good, quality and cuisine. It keeps its usual place while that is open and still
 * sells the same kind; otherwise it chooses a new one and starts afresh on how often it was too busy.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - whose usual place
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} cuisine - e.g. 'french', or null
 * @returns {ProductionLine|null} the usual place's production line, or null if none is open
 */
export function usualFirm(town, household, good, quality, cuisine) {
  const key = usualKey(good, quality, cuisine);
  const current = town.byId[household.usual[key]];
  if (isOpen(current) && sameKind(current, quality, cuisine)) {
    return current;
  }
  const place = choose(town, household, good, quality, null, cuisine);
  if (place) {
    household.usual[key] = place.id;
  } else {
    household.usual[key] = null;
  }
  household.away[key] = 0;
  return place;
}
