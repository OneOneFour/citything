// town-water.js: The town water works (stage 3d, owner 19 Dec 2026): a water works the town owns. The player places one
// in build mode (build.js, a draft kind) on a lot beside a road that touches fresh water (the river or a lake); zoning
// doesn't matter. It costs its file's "cost" from the town fund (config/buildings/townWater.jsonc).
//
// It is an ordinary business, so producing, hiring, and selling water to homes and businesses are the same code as for
// any water works. What differs, because its owner is the town fund (TOWN_FUND_ID):
//   - its profit goes to the fund as dividends, like any owner's; when its cash is below zero at its review, the fund
//     tops it back up to zero ('town cover'), so it never closes for losses (business.js considerClosing);
//   - THE PLAYER SETS ITS PRICE (a lever on the treasury panel): one price for every town water works, kept on the town
//     (town.treasury.townWaterPrice); pricing.js setPrice charges it and makes no pricing decisions of its own. The
//     first one built starts at its cost price (townWaterCostPrice);
//   - it pays no property tax (the town would pay itself), and demolishing it costs nothing;
//   - its staffing doesn't follow its profit: it hires when nearly full, and never cuts wages or lays off for losses
//     (the fund covers them); a raised offer is held to the town's typical wage rather than to its own takings.
// Private water works still open by themselves on a network by the plants' entry rule (stage 3i: plants.js).

import { BUSINESS_TYPES, TOWN_BUILT_TYPES, maxWorkersOf } from '../core/config.js';
import { businesses, decide, log } from '../core/queries.js';
import { pay } from '../core/ledger.js';
import { newBusiness } from '../town.js';
import { graphPosition, placeBuilding } from '../world/space.js';
import { TOWN_FUND_ID } from './treasury.js';
import { estimateCost, expectedProfit } from './pricing.js';
import { lineCrew, setFirstOffer } from './business.js';
import { formatPrice } from '../core/util.js';
import { townDemandADay } from './grid.js';

/** The business file of the town water works (config/buildings/townWater.jsonc). */
export const TOWN_WATER_TYPE = 'townWater';

// what the fund's top-up of a town business's till is called in the ledger
export const TOWN_COVER_CATEGORY = 'town cover';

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
 * The price the player has set for the town's water, or null before the first town water works is built.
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
 * The player sets the price of the town's water: every town water works charges it, from now on.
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
  town.treasury.townWaterPrice = price;
  for (const works of townWaterWorks(town)) {
    for (const line of works.lines) {
      line.price = price;
    }
  }
  if (before !== price) {
    log(town, `The town's water price is set to ${formatPrice(price)} a unit.`, 'note');
  }
}

/**
 * The price a town business's line charges at its review (pricing.js setPrice, instead of its own rule): the town's
 * water price, with the reason for its card.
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
  line.priceWhy = 'The town sets this price (Treasury, Power and water)';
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
  decide(town, works, `Built by the town for $${typeEntry.cost}: sells water at ${price} a unit, the price the town sets`);
  log(town, `${works.name} is built by the town: it sells water at ${price} a unit (set it in the Treasury).`, 'good');
  return works;
}

/**
 * The town fund tops up a town business's till to zero when it is below (at its review, instead of it closing), so it
 * never closes for losses.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - a business the town owns
 * @returns {number} what the fund paid, in $
 */
export function coverFromTownFund(town, business) {
  if (!(business.cash < 0)) {
    return 0;
  }
  return pay(town, TOWN_FUND_ID, business.id, -business.cash, TOWN_COVER_CATEGORY);
}

/**
 * What a town business gave the fund and took from it yesterday: its profit paid to the fund, and the fund's top-ups
 * of its till.
 *
 * @param {Business} business - a business the town owns
 * @returns {{paidToFund: number, coveredByFund: number}} $ yesterday, each
 */
export function townBusinessYesterday(business) {
  const paidOut = business.yOut || {};
  const paidIn = business.yIn || {};
  return {
    paidToFund: paidOut['dividends|' + TOWN_FUND_ID] || 0,
    coveredByFund: paidIn[TOWN_COVER_CATEGORY + '|' + TOWN_FUND_ID] || 0,
  };
}
