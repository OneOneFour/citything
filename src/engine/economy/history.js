// history.js: The money check and the history for the charts, once a round; and, once a day, each good's prices for
// the price trends (stage 3b).

import { sum } from '../core/util.js';
import { TOWN_FUND_ID } from '../core/ledger.js';
import { GOODS, QUALITY_KEYS, WORLD, productOf } from '../core/config.js';
import { households, householdsOutOfWork, outOfWorkCount, people, sellers, townMoney } from '../core/queries.js';
import { exportPrice, importPrice } from './market.js';

// how many days of prices the trends keep
export const PRICE_DAYS_KEPT = 30;

/**
 * The cheapest price any seller in town asks for a good at a quality today.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'; null for goods without a quality
 * @returns {number|null} the price, or null if nobody in town sells it
 */
export function cheapestInTown(town, good, quality) {
  let cheapest = null;
  for (const seller of sellers(town)) {
    if (productOf(seller) !== good || (seller.quality || null) !== quality || !(seller.price > 0)) {
      continue;
    }
    if (cheapest == null || seller.price < cheapest) {
      cheapest = seller.price;
    }
  }
  return cheapest;
}

/**
 * The key a good and quality's prices are kept under in the price history, e.g. 'produce|good' or 'power|'.
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality, or null
 * @returns {string} the key
 */
export function priceKey(good, quality) {
  return good + '|' + (quality || '');
}

/**
 * Records today's prices for the trends, at the day's last check-in: for every good and quality someone in town sells
 * or the outside world trades, the cheapest price in town, the import price and the export price (null where there is
 * none). The last PRICE_DAYS_KEPT days are kept in town.priceDays, oldest first.
 *
 * @param {Town} town - the simulation state
 * @param {number} day - today's day number
 * @returns {void}
 */
export function recordPriceDay(town, day) {
  const prices = {};
  for (const good of Object.keys(GOODS)) {
    if (good === 'labour') continue;
    let qualities = [null];
    if (GOODS[good].hasQuality) qualities = QUALITY_KEYS;
    for (const quality of qualities) {
      const local = cheapestInTown(town, good, quality);
      const imports = importPrice(town, good, quality) ?? null;
      const exports = exportPrice(town, good, quality) ?? null;
      if (local === null && imports === null && exports === null) continue;
      prices[priceKey(good, quality)] = [local, imports, exports];
    }
  }
  if (!town.priceDays) town.priceDays = [];
  town.priceDays.push({ day, prices });
  if (town.priceDays.length > PRICE_DAYS_KEPT) town.priceDays.shift();
}

/**
 * A good and quality's prices over the days kept, for its trend line: one entry a day, oldest first, each
 * {day, local, imports, exports} (null where there was none that day).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the good
 * @param {string|null} quality - its quality, or null
 * @returns {Array<{day: number, local: (number|null), imports: (number|null), exports: (number|null)}>} the days
 */
export function priceTrend(town, good, quality) {
  const key = priceKey(good, quality);
  return (town.priceDays || []).map(function (entry) {
    const row = entry.prices[key] || [null, null, null];
    return { day: entry.day, local: row[0], imports: row[1], exports: row[2] };
  });
}

/**
 * A good's usual price at a quality, for a maker deciding whether an input is cheap enough to fill its store (stage
 * 3j): the cheapest a buyer could get it each day (the cheapest seller in town or the import price, whichever is lower)
 * averaged over the days the price history keeps; before the history has any day with a price for it, today's
 * cheapest offer (so a town's first day finds nothing cheap); null when nobody sells it.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the good
 * @param {string|null} quality - its quality, or null
 * @returns {number|null} $ a unit, or null
 */
export function usualPrice(town, good, quality) {
  let total = 0;
  let days = 0;
  for (const day of priceTrend(town, good, quality)) {
    const offers = [day.local, day.imports].filter(price => price !== null && price > 0);
    if (!offers.length) {
      continue;
    }
    total += Math.min(...offers);
    days++;
  }
  if (days > 0) {
    return total / days;
  }
  // no history yet (a town's first day): today's cheapest offer
  const offers = [cheapestInTown(town, good, quality), importPrice(town, good, quality) ?? null];
  const known = offers.filter(price => price !== null && price > 0);
  if (!known.length) {
    return null;
  }
  return Math.min(...known);
}

// --- the money check and the history used by the charts

/**
 * The end of the round's bookkeeping: checks that money inside the town was neither made nor lost (only what came in
 * from or went out to the outside world changed the total), and adds the round's row to the charts' history.
 *
 * @param {Town} town - the simulation state
 * @param {number} moneyBefore - the money held inside the town at the start of the round, from townMoney()
 * @returns {void}
 */
export function recordHistory(town, moneyBefore) {
  const moneyAfter = townMoney(town);
  town.conservationError = (moneyAfter - moneyBefore) - (sum(town.worldThisRound.in) - sum(town.worldThisRound.out));

  const allHouseholds = households(town);
  let receipts = 0;
  for (const transfer of town.transfers) {
    if (transfer.to !== 'world' && transfer.cat !== 'arrives') {
      receipts += transfer.amt;
    }
  }

  let exports = 0;
  for (const good of Object.keys(WORLD.buys)) {
    exports = exports + (town.worldThisRound.in[good] || 0);
  }

  let totalWellbeing = 0;
  for (const household of allHouseholds) {
    totalWellbeing = totalWellbeing + household.wb;
  }

  town.history.push({
    round: town.round,
    money: moneyAfter,
    pop: allHouseholds.length,
    people: people(town).length,
    unemp: outOfWorkCount(town),
    unempHouseholds: householdsOutOfWork(town).length,
    wIn: sum(town.worldThisRound.in),
    wOut: sum(town.worldThisRound.out),
    exports,
    receipts,
    wb: totalWellbeing / Math.max(1, allHouseholds.length),
    fund: town.byId[TOWN_FUND_ID].cash,
  });
  if (town.history.length > 1000) {
    town.history.shift();
  }

  town.worldHist.push({ ...town.world.idx });
  if (town.worldHist.length > 540) {
    town.worldHist.shift();
  }
}
