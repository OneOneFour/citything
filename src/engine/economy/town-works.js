// town-works.js: The town's own works (stage 3d, the town water works; since stage 5b, wind turbines and an oil power
// plant too). The player places one in a project (build.js: a draft kind for each file that says "builtByTown") on a
// lot beside a road, where zoning doesn't matter; a water works needs fresh water beside it as well. It costs its file's
// "cost" from the town fund (config/buildings).
//
// Each is an ordinary business, so making, hiring, and selling to homes and businesses are the same code as for any
// works. What differs, because it is a PUBLIC UTILITY owned by the town fund (TOWN_FUND_ID; stage 3j, owner, 20 Dec 2026:
// "It has no internal cash, its tied to public funding ... dont show it losing money publicly and it will NEVER close
// down unless the player closes it"):
//   - it has NO CASH OF ITS OWN: every payment to or from it moves the town fund's cash at the moment it happens
//     (ledger.js purseOf), while its flows are still recorded on it, so its takings and costs can be read
//     (publicUtilityDay) and the Budget page shows them as their own line; it has no reserve and pays no dividends;
//   - it never closes (business.js considerClosing) and never shows as losing money (status.js);
//   - ITS PRICE HAS TWO MODES, one for all the town's power and one for all its water (town.treasury):
//       "market" (Follow the market, the default): each review its price is set by the pricing rule every private
//         works uses (pricing.js setPrice, the same function), with the markup of the private works that makes the same
//         thing the same way (marketMarkup);
//       "set" (Set price): the player's price (town.treasury.townPrices), charged as it is (chargeTownPrice);
//     the first one built starts at its cost price (townCostPrice);
//   - it pays no property tax (the town would pay itself), and demolishing it costs nothing;
//   - its staffing doesn't follow its profit: it hires when nearly full, and never cuts wages or lays off for losses;
//     a raised offer is held to the town's typical wage rather than to its own takings.
// Private works still open by themselves on a grid by the plants' entry rule (stage 3i: plants.js).

import { BUSINESS_TYPES, RECIPES, TOWN_BUILT_TYPES, maxWorkersOf, productOf } from '../core/config.js';
import { businesses, decide, log } from '../core/queries.js';
import { newBusiness } from '../town.js';
import { graphPosition, placeBuilding } from '../world/space.js';
import { TOWN_FUND_ID } from '../core/ledger.js';
import { estimateCost, expectedProfit } from './pricing.js';
import { lineCrew, setFirstOffer } from './business.js';
import { formatPrice } from '../core/util.js';
import { townDemandADay } from './grid.js';

/** The town's prices' two modes: the private works' pricing rule, or the player's price. */
export const TOWN_PRICE_MODES = ['market', 'set'];

/**
 * Whether a business (or one of its production lines) is owned by the town fund.
 *
 * @param {Business|ProductionLine} node - a business or production line
 * @returns {boolean} true if the town owns it
 */
export function isTownOwned(node) {
  return Boolean(node) && node.kind === 'firm' && node.owner === TOWN_FUND_ID;
}

/**
 * Whether a kind of business is one the town builds (its file says "builtByTown": placed by the player in a project).
 *
 * @param {string} type - an entry of the business catalogue
 * @returns {boolean} true if the town builds it
 */
export function isTownBuiltType(type) {
  return TOWN_BUILT_TYPES.includes(type);
}

/**
 * The town's own works standing (open; a town business never closes, only demolition takes it away).
 *
 * @param {Town} town - the simulation state
 * @param {string} [good] - only those making this ('power' or 'water')
 * @returns {Array<Business>} the works
 */
export function townWorks(town, good) {
  return businesses(town).filter(business => business.open && isTownBuiltType(business.type) &&
    (good === undefined || goodOfWorks(business.type) === good));
}

/**
 * What a kind of town works makes.
 *
 * @param {string} type - an entry of the business catalogue
 * @returns {string} 'power' or 'water'
 */
export function goodOfWorks(type) {
  return RECIPES[BUSINESS_TYPES[type].lines[0].recipe].makes;
}

/**
 * The price the player has set for the town's power or water (the Set price mode's price), or null before the first
 * works making it is built.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number|null} $ a unit
 */
export function townPrice(town, good) {
  const prices = town.treasury.townPrices || {};
  return prices[good] === undefined ? null : prices[good];
}

/**
 * How the town's power or water is priced: 'market' (Follow the market: the private works' pricing rule) or 'set' (the
 * player's price). Follow the market until the player sets a price.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {string} 'market' or 'set'
 */
export function townPriceMode(town, good) {
  return (town.treasury.townPriceModes || {})[good] || 'market';
}

/**
 * Keeps a price (or a price mode) for one of the town's utilities.
 *
 * @param {Town} town - the simulation state
 * @param {string} field - 'townPrices' or 'townPriceModes'
 * @param {string} good - 'power' or 'water'
 * @param {number|string} value - the price or the mode
 * @returns {void}
 */
function keepForGood(town, field, good, value) {
  if (!town.treasury[field]) {
    town.treasury[field] = {};
  }
  town.treasury[field][good] = value;
}

/**
 * What the town's works charge now for power or water: the average of their prices (they share one price in Set price
 * mode; each follows its own costs in Follow the market mode), or the price set when none stands.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number|null} $ a unit, or null before the first is built
 */
export function townCharged(town, good) {
  let total = 0;
  let count = 0;
  for (const works of townWorks(town, good)) {
    for (const line of works.lines) {
      total += line.price;
      count++;
    }
  }
  if (count) {
    return total / count;
  }
  return townPrice(town, good);
}

/**
 * The player sets the price of the town's power or water: every town works making it charges that, from now on (the Set
 * price mode).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {number} price - $ a unit, more than 0
 * @returns {void}
 */
export function setTownPrice(town, good, price) {
  if (!(price > 0) || !Number.isFinite(price)) {
    throw new Error(`A ${good} price must be more than $0, not ${price}`);
  }
  const before = townPrice(town, good);
  const modeBefore = townPriceMode(town, good);
  keepForGood(town, 'townPrices', good, price);
  keepForGood(town, 'townPriceModes', good, 'set');
  for (const works of townWorks(town, good)) {
    for (const line of works.lines) {
      line.price = price;
    }
  }
  if (before !== price || modeBefore !== 'set') {
    log(town, `The town's ${good} price is set to ${formatPrice(price)} a unit.`, 'note');
  }
}

/**
 * The player chooses how the town's power or water is priced: 'market' (each review, the pricing rule private works
 * use) or 'set' (the player's price, starting from what the works charge now).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} mode - 'market' or 'set'
 * @returns {void}
 */
export function setTownPriceMode(town, good, mode) {
  if (!TOWN_PRICE_MODES.includes(mode)) {
    throw new Error(`"${mode}" isn't a price mode; use one of ${TOWN_PRICE_MODES.join(', ')}`);
  }
  if (mode === 'set') {
    const charged = townCharged(town, good);
    if (charged !== null && charged > 0) {
      setTownPrice(town, good, Math.round(charged * 100) / 100);
    } else {
      keepForGood(town, 'townPriceModes', good, 'set');
    }
    return;
  }
  if (townPriceMode(town, good) !== 'market') {
    log(town, `The town's ${good} now follows the market: priced each review by the rule private works use.`, 'note');
  }
  keepForGood(town, 'townPriceModes', good, 'market');
}

/**
 * The markup a town business's line charges when it follows the market (stage 3j): the markup of the line of a private
 * business making the same thing to the same recipe (for the town water works, the private water works').
 *
 * @param {ProductionLine} line - a line of a town business
 * @returns {number} the markup, e.g. 0.25
 */
export function marketMarkup(line) {
  for (const type in BUSINESS_TYPES) {
    const entry = BUSINESS_TYPES[type];
    if (entry.builtByTown) {
      continue;
    }
    for (const setup of entry.lines) {
      if (setup.recipe === line.profile.recipe) {
        return setup.markup;
      }
    }
  }
  return line.profile.markup;
}

/**
 * Whether a town business's line follows the market (its price set by the private pricing rule) rather than charging
 * the player's price.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a line of a town business
 * @returns {boolean} true in Follow the market mode
 */
export function followsMarket(town, line) {
  return isTownOwned(line) && townPriceMode(town, productOf(line)) === 'market';
}

/**
 * The price a town business's line charges at its review in Set price mode (pricing.js setPrice, instead of its own
 * rule): the town's price for what it makes, with the reason for its card.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a line of a town business
 * @returns {void}
 */
export function chargeTownPrice(town, line) {
  const price = townPrice(town, productOf(line));
  if (price !== null) {
    line.price = price;
  }
  line.priceWhy = 'The town sets this price (the Budget page, or its card)';
}

/**
 * A new town works' cost price, where the town's price starts: what a unit costs it to make (labour at the typical wage
 * and its inputs, as for any would-be business) with its starting crew's wages spread over what it expects to sell:
 * what the town uses a day, up to what its crew can make, and never fewer units than one worker makes (so a town that
 * uses little yet doesn't start at a wage's worth of dollars a unit).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the new works' line, with its crew wanted and its wage set
 * @returns {number} $ a unit
 */
export function townCostPrice(town, line) {
  const crew = Math.max(1, line.wanted);
  const estimate = estimateCost(town, line.recipeKey, null, line.profile, crew);
  const uses = townDemandADay(town, productOf(line));
  const units = Math.max(estimate.perWorker, Math.min(estimate.capacity, uses));
  const idle = Math.max(0, crew * line.wage / units - estimate.labour);
  return estimate.unit + idle;
}

/**
 * Builds a town works with its top-left tile at a position (build.js, when a draft is committed): a business of its
 * file, owned by the town fund, wanting the crew its expected sales need, at its first wage offer. If the town has no
 * works making the same thing, the town's price for it starts at this one's cost price; otherwise it charges the price
 * already set.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its file: 'townWater', 'townWind' or 'townPower'
 * @param {number} x - the column of its top-left tile
 * @param {number} y - the row of its top-left tile
 * @returns {Business} the new works
 */
export function addTownWorks(town, type, x, y) {
  const typeEntry = BUSINESS_TYPES[type];
  const good = goodOfWorks(type);
  const firstStanding = townWorks(town, good).length === 0;
  const estimate = expectedProfit(town, type, null);
  const place = graphPosition(town, x, y, typeEntry.footprint);
  const works = newBusiness(town, type, { x: place.x, y: place.y, cash: 0, quality: null });
  works.owner = TOWN_FUND_ID;
  placeBuilding(town, works, x, y);
  for (const line of works.lines) {
    setFirstOffer(town, line);
    const lineSetup = typeEntry.lines.find(setup => setup.key === line.key);
    line.wanted = Math.max(1, Math.min(maxWorkersOf(line), lineCrew(estimate, lineSetup)));
    line.expectUnits = estimate.lines[line.key].units;
    const cost = townCostPrice(town, line);
    if (firstStanding || townPrice(town, good) === null) {
      keepForGood(town, 'townPrices', good, cost);
    }
    // following the market, each works starts at its own cost (wind and oil cost different amounts to run)
    line.price = townPriceMode(town, good) === 'set' ? townPrice(town, good) : cost;
    line.priceLogged = line.price;
  }
  const price = formatPrice(works.lines[0].price);
  let how = 'following the market from its cost price';
  if (townPriceMode(town, good) === 'set') {
    how = 'the price the town sets';
  }
  decide(town, works, `Built by the town for $${typeEntry.cost}: a public utility run by the town fund, selling ${good} at ${price} a unit, ${how}`);
  log(town, `${works.name} is built by the town: a public utility selling ${good} at ${price} a unit (${how}).`, 'good');
  return works;
}

/**
 * A public utility's money for a day, all of it the town fund's (stage 3j): what it took (its sales), what it cost
 * (wages, power, haulage and the rest) and the net to the fund, yesterday; or, before its first whole day, today's so
 * far.
 *
 * @param {Business} business - a business the town owns
 * @returns {{takings: number, costs: number, net: number, wholeDay: boolean}} $ a day each, and whether it is yesterday's
 */
export function publicUtilityDay(business) {
  let flowsIn = business.yIn;
  let flowsOut = business.yOut;
  let wholeDay = true;
  if (!flowsIn && !flowsOut) {
    flowsIn = business.dayIn || {};
    flowsOut = business.dayOut || {};
    wholeDay = false;
  }
  let takings = 0;
  for (const key in flowsIn || {}) {
    takings += flowsIn[key];
  }
  let costs = 0;
  for (const key in flowsOut || {}) {
    costs += flowsOut[key];
  }
  return { takings, costs, net: takings - costs, wholeDay };
}

/**
 * Each public utility's day, for the Budget page's line per utility (stage 3j).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{id: string, name: string, takings: number, costs: number, net: number, wholeDay: boolean}>} one
 *   per town business standing
 */
export function publicUtilitiesDay(town) {
  return townWorks(town).map(function (works) {
    return Object.assign({ id: works.id, name: works.name }, publicUtilityDay(works));
  });
}
