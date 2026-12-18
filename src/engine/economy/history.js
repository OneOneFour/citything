// history.js: The money check, history for the charts, the price board's history, and the needs report, once a round.

import { sum } from '../core/util.js';
import { GOODS, QUALITY_KEYS, WORLD, productOf } from '../core/config.js';
import { exportPrice, importPrice } from './market.js';
import { households, householdsOutOfWork, outOfWorkCount, people, sellers, townMoney } from '../core/queries.js';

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
  });
  if (town.history.length > 1000) {
    town.history.shift();
  }

  town.worldHist.push({ ...town.world.idx });
  if (town.worldHist.length > 540) {
    town.worldHist.shift();
  }

  recordPrices(town);
}

/**
 * The price board's history: for every good and quality, the cheapest seller in town, the outside world's prices at
 * the gateway, and net imports this round in units (negative = the town exported more than it imported).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function recordPrices(town) {
  // net imports this round, by 'good|quality'
  const netImports = {};
  for (const shipment of town.goods) {
    if (shipment.good === 'labour') {
      continue;
    }
    const key = shipment.good + '|' + (shipment.quality || '');
    if (shipment.from === 'world' && shipment.to !== 'world') {
      netImports[key] = (netImports[key] || 0) + shipment.units;
    } else if (shipment.to === 'world' && shipment.from !== 'world') {
      netImports[key] = (netImports[key] || 0) - shipment.units;
    }
  }

  // the cheapest price in town, by 'good|quality'
  const cheapestLocal = {};
  for (const seller of sellers(town)) {
    const key = productOf(seller) + '|' + (seller.quality || '');
    if (seller.price > 0 && !(cheapestLocal[key] <= seller.price)) {
      cheapestLocal[key] = seller.price;
    }
  }

  const row = { round: town.round };
  for (const good in GOODS) {
    if (good === 'labour') {
      continue;
    }
    let qualities = [null];
    if (GOODS[good].hasQuality) {
      qualities = QUALITY_KEYS;
    }
    for (const quality of qualities) {
      const key = good + '|' + (quality || '');
      const worldSell = importPrice(town, good, quality);
      const worldBuy = exportPrice(town, good, quality);
      if (cheapestLocal[key] == null && worldSell == null && worldBuy == null && !netImports[key]) {
        continue;
      }
      row[key] = { local: cheapestLocal[key] ?? null, sell: worldSell, buy: worldBuy, net: netImports[key] || 0 };
    }
  }
  town.priceHist.push(row);
  if (town.priceHist.length > 540) {
    town.priceHist.shift();
  }
}
