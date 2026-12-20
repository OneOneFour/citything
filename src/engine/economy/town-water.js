// town-water.js: The town water works (stage 3d, owner 19 Dec 2026): a water works the town owns. The player places one
// in build mode (build.js, a draft kind) on a lot beside a road that touches fresh water (the river or a lake); zoning
// doesn't matter. It costs its file's "cost" from the town fund (config/buildings/townWater.jsonc).
//
// It is an ordinary business, so producing, hiring, and selling water to homes and businesses are the same code as for
// any water works. What differs, because it is a PUBLIC UTILITY owned by the town fund (TOWN_FUND_ID; stage 3j, owner
// 20 Dec 2026: "It has no internal cash, its tied to public funding ... dont show it losing money publicly and it will
// NEVER close down unless the player closes it"):
//   - it has NO CASH OF ITS OWN: every payment to or from it moves the town fund's cash at the moment it happens
//     (ledger.js purseOf), while its flows are still recorded on it, so its takings and costs can be read
//     (publicUtilityDay) and the Town screen shows them as their own line; it has no reserve and pays no dividends;
//   - it never closes (business.js considerClosing) and never shows as losing money (status.js);
//   - ITS PRICE HAS TWO MODES, one for every town water works, kept on the town (town.treasury):
//       "market" (Follow the market, the default): each review its price is set by the pricing rule every private
//         works uses (pricing.js setPrice, the same function), with the markup of the private works that makes the same
//         thing (marketMarkup: water.jsonc's);
//       "set" (Set price): the player's price (town.treasury.townWaterPrice), charged as it is (chargeTownPrice);
//     the first one built starts at its cost price (townWaterCostPrice);
//   - it pays no property tax (the town would pay itself), and demolishing it costs nothing;
//   - its staffing doesn't follow its profit: it hires when nearly full, and never cuts wages or lays off for losses;
//     a raised offer is held to the town's typical wage rather than to its own takings.
// Private water works still open by themselves on a network by the plants' entry rule (stage 3i: plants.js).

import { BUSINESS_TYPES, TOWN_BUILT_TYPES, maxWorkersOf } from '../core/config.js';
import { businesses, decide, log } from '../core/queries.js';
import { newBusiness } from '../town.js';
import { graphPosition, placeBuilding } from '../world/space.js';
import { TOWN_FUND_ID } from '../core/ledger.js';
import { estimateCost, expectedProfit } from './pricing.js';
import { lineCrew, setFirstOffer } from './business.js';
import { formatPrice } from '../core/util.js';
import { townDemandADay } from './grid.js';

/** The business file of the town water works (config/buildings/townWater.jsonc). */
export const TOWN_WATER_TYPE = 'townWater';

/** The town water price's two modes: the private works' pricing rule, or the player's price. */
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
 * Whether a kind of business is one the town builds (its file says "builtByTown": placed by the player in build mode).
 *
 * @param {string} type - an entry of the business catalogue
 * @returns {boolean} true if the town builds it
 */
export function isTownBuiltType(type) {
  return TOWN_BUILT_TYPES.includes(type);
}

/**
 * The town water works standing (open; a town business never closes, only demolition takes it away).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Business>} the town water works
 */
export function townWaterWorks(town) {
  return businesses(town).filter(business => business.open && business.type === TOWN_WATER_TYPE);
}

/**
 * The price the player has set for the town's water (the Set price mode's price), or null before the first town water
 * works is built.
 *
 * @param {Town} town - the simulation state
 * @returns {number|null} $ a unit
 */
export function townWaterPrice(town) {
  const price = town.treasury.townWaterPrice;
  if (price === undefined) {
    return null;
  }
  return price;
}

/**
 * How the town's water is priced: 'market' (Follow the market: the private works' pricing rule) or 'set' (the
 * player's price). Follow the market until the player sets a price.
 *
 * @param {Town} town - the simulation state
 * @returns {string} 'market' or 'set'
 */
export function townWaterPriceMode(town) {
  return town.treasury.townWaterPriceMode || 'market';
}

/**
 * What the town water works charge now: the average of their prices (they share one price in Set price mode; each
 * follows its own costs in Follow the market mode), or the price set when none stands.
 *
 * @param {Town} town - the simulation state
 * @returns {number|null} $ a unit, or null before the first is built
 */
export function townWaterCharged(town) {
  let total = 0;
  let count = 0;
  for (const works of townWaterWorks(town)) {
    for (const line of works.lines) {
      total += line.price;
      count++;
    }
  }
  if (count) {
    return total / count;
  }
  return townWaterPrice(town);
}

/**
 * The player sets the price of the town's water: every town water works charges it, from now on (the Set price mode).
 *
 * @param {Town} town - the simulation state
 * @param {number} price - $ a unit, more than 0
 * @returns {void}
 */
export function setTownWaterPrice(town, price) {
  if (!(price > 0) || !Number.isFinite(price)) {
    throw new Error(`A water price must be more than $0, not ${price}`);
  }
  const before = townWaterPrice(town);
  const modeBefore = townWaterPriceMode(town);
  town.treasury.townWaterPrice = price;
  town.treasury.townWaterPriceMode = 'set';
  for (const works of townWaterWorks(town)) {
    for (const line of works.lines) {
      line.price = price;
    }
  }
  if (before !== price || modeBefore !== 'set') {
    log(town, `The town's water price is set to ${formatPrice(price)} a unit.`, 'note');
  }
}

/**
 * The player chooses how the town's water is priced: 'market' (each review, the pricing rule private works use) or
 * 'set' (the player's price, starting from what the works charge now).
 *
 * @param {Town} town - the simulation state
 * @param {string} mode - 'market' or 'set'
 * @returns {void}
 */
export function setTownWaterPriceMode(town, mode) {
  if (!TOWN_PRICE_MODES.includes(mode)) {
    throw new Error(`"${mode}" isn't a water price mode; use one of ${TOWN_PRICE_MODES.join(', ')}`);
  }
  if (mode === 'set') {
    const charged = townWaterCharged(town);
    if (charged !== null && charged > 0) {
      setTownWaterPrice(town, Math.round(charged * 100) / 100);
    } else {
      town.treasury.townWaterPriceMode = 'set';
    }
    return;
  }
  if (townWaterPriceMode(town) !== 'market') {
    log(town, 'The town\'s water now follows the market: priced each review by the rule private works use.', 'note');
  }
  town.treasury.townWaterPriceMode = 'market';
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
  return isTownOwned(line) && townWaterPriceMode(town) === 'market';
}

/**
 * The price a town business's line charges at its review in Set price mode (pricing.js setPrice, instead of its own
 * rule): the town's water price, with the reason for its card.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a line of a town business
 * @returns {void}
 */
export function chargeTownPrice(town, line) {
  const price = townWaterPrice(town);
  if (price !== null) {
    line.price = price;
  }
  line.priceWhy = 'The town sets this price (Town screen, or its card)';
}

/**
 * A new town water works' cost price, where the town's water price starts: what a unit costs it to make (labour at the
 * typical wage and its power, as for any would-be business) with its starting crew's wages spread over what it expects
 * to sell: the water the town uses a day, up to what its crew can make, and never fewer units than one worker makes (so
 * a town that uses little water yet doesn't start at a wage's worth of dollars a unit).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the new works' line, with its crew wanted and its wage set
 * @returns {number} $ a unit
 */
export function townWaterCostPrice(town, line) {
  const crew = Math.max(1, line.wanted);
  const estimate = estimateCost(town, line.recipeKey, null, line.profile, crew);
  const uses = townDemandADay(town, 'water');
  const units = Math.max(estimate.perWorker, Math.min(estimate.capacity, uses));
  const idle = Math.max(0, crew * line.wage / units - estimate.labour);
  return estimate.unit + idle;
}

/**
 * Builds a town water works with its top-left tile at a position (build.js, when a draft is committed): a business of
 * the town water works' file, owned by the town fund, wanting the crew its expected sales need, at its first wage
 * offer. If no town water works stands, the town's water price starts at this one's cost price; otherwise it charges the
 * price already set.
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the column of its top-left tile
 * @param {number} y - the row of its top-left tile
 * @returns {Business} the new town water works
 */
export function addTownWater(town, x, y) {
  const typeEntry = BUSINESS_TYPES[TOWN_WATER_TYPE];
  const firstStanding = townWaterWorks(town).length === 0;
  const estimate = expectedProfit(town, TOWN_WATER_TYPE, null);
  const place = graphPosition(town, x, y, typeEntry.footprint);
  const works = newBusiness(town, TOWN_WATER_TYPE, { x: place.x, y: place.y, cash: 0, quality: null });
  works.owner = TOWN_FUND_ID;
  placeBuilding(town, works, x, y);
  for (const line of works.lines) {
    setFirstOffer(town, line);
    const lineSetup = typeEntry.lines.find(setup => setup.key === line.key);
    line.wanted = Math.max(1, Math.min(maxWorkersOf(line), lineCrew(estimate, lineSetup)));
    line.expectUnits = estimate.lines[line.key].units;
    if (firstStanding || townWaterPrice(town) === null) {
      town.treasury.townWaterPrice = townWaterCostPrice(town, line);
    }
    line.price = townWaterPrice(town);
    line.priceLogged = line.price;
  }
  const price = formatPrice(townWaterPrice(town));
  let how = 'following the market from its cost price';
  if (townWaterPriceMode(town) === 'set') {
    how = 'the price the town sets';
  }
  decide(town, works, `Built by the town for $${typeEntry.cost}: a public utility run by the town fund, selling water at ${price} a unit, ${how}`);
  log(town, `${works.name} is built by the town: a public utility selling water at ${price} a unit (${how}).`, 'good');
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
 * Each public utility's day, for the Town screen's line per utility (stage 3j).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{id: string, name: string, takings: number, costs: number, net: number, wholeDay: boolean}>} one
 *   per town business standing
 */
export function publicUtilitiesDay(town) {
  return townWaterWorks(town).map(function (works) {
    return Object.assign({ id: works.id, name: works.name }, publicUtilityDay(works));
  });
}
