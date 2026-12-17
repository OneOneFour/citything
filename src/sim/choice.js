// choice.js: Choosing a place: appeal (price, quality, taste), and each household's usual shop or restaurant.

import { SETTINGS, satisfaction } from './config.js';
import { isOpen, sectorBusinesses } from './queries.js';

/**
 * A household's lasting personal taste for a place, drawn the first time it is asked for and kept. It is a Gumbel
 * draw, so choices between similar places look like a logit.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - whose taste
 * @param {Entity} node - the place
 * @returns {number} the taste, added to the place's appeal for this household
 */
export function tasteOf(town, household, node) {
  household.tastes = household.tastes || {};
  if (household.tastes[node.id] === undefined) {
    const gumbel = -Math.log(-Math.log(town.rng() + 1e-9) + 1e-9);
    household.tastes[node.id] = gumbel * SETTINGS.choice.personalTasteSpread;
  }
  return household.tastes[node.id];
}

/**
 * How appealing a place is to a household: −k·log(price) + w·satisfaction + the place's general taste + this
 * household's taste − b·(how often it was too busy).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is choosing
 * @param {Entity} node - the place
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

// For each kind of food, quality and speciality, a household has a usual place. How much it buys there is planFood's
// job.

/**
 * The key a household's usual place (and how often it was too busy) is stored under.
 *
 * @param {string} sector - e.g. 'restaurant'
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} spec - the speciality, e.g. 'bistro', or null
 * @returns {string} e.g. 'restaurant:good:bistro'
 */
export function usualKey(sector, quality, spec) {
  return sector + ':' + quality + ':' + (spec || '');
}

/**
 * Whether a business sells this quality and speciality.
 *
 * @param {Business} business - the business
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} spec - the speciality, e.g. 'bistro', or null
 * @returns {boolean} true if it matches both
 */
export function sameKind(business, quality, spec) {
  return business.quality === quality && (business.spec || null) === (spec || null);
}

/**
 * The most appealing open business of one sector, quality and speciality for a household. The household's current
 * place gets a bonus (the cost of switching), so people don't hop between near-identical shops.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is choosing
 * @param {string} sector - e.g. 'restaurant'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @param {Business|null} current - the household's current place, if any
 * @param {string|null} spec - the speciality, e.g. 'bistro', or null
 * @returns {Business|null} the chosen business, or null if none is open
 */
export function choose(town, household, sector, quality, current, spec) {
  const key = usualKey(sector, quality, spec);
  const options = sectorBusinesses(town, sector).filter(business => sameKind(business, quality, spec));
  if (!options.length) {
    return null;
  }
  let best = null;
  let bestAppeal = -1e9;
  for (const business of options) {
    const isCurrent = business === current;
    let awayShare = 0;
    let switchBonus = 0;
    if (isCurrent) {
      awayShare = household.away[key] || 0;
      switchBonus = SETTINGS.choice.switchCost;
    }
    const businessAppeal = appeal(town, household, business, satisfaction(quality), awayShare) + switchBonus;
    if (businessAppeal > bestAppeal) {
      bestAppeal = businessAppeal;
      best = business;
    }
  }
  return best;
}

/**
 * A household's usual place for one sector, quality and speciality. It keeps its usual place while that is open and
 * still sells the same kind; otherwise it chooses a new one and starts afresh on how often it was too busy.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - whose usual place
 * @param {string} sector - e.g. 'restaurant'
 * @param {string|null} quality - e.g. 'good'
 * @param {string|null} spec - the speciality, e.g. 'bistro', or null
 * @returns {Business|null} the usual place, or null if none is open
 */
export function usualFirm(town, household, sector, quality, spec) {
  const key = usualKey(sector, quality, spec);
  const current = town.byId[household.usual[key]];
  if (isOpen(current) && sameKind(current, quality, spec)) {
    return current;
  }
  const business = choose(town, household, sector, quality, null, spec);
  if (business) {
    household.usual[key] = business.id;
  } else {
    household.usual[key] = null;
  }
  household.away[key] = 0;
  return business;
}
