// history.js: The money check, history for the charts, the price board's history, and the needs report.

import { sum } from '../core/util.js';
import { GOODS, QUALITY_KEYS, SETTINGS, WORLD, productOf } from '../core/config.js';
import { exportPrice, importPrice } from './market.js';
import { logistic, residentMeans } from '../town.js';
import { households, householdsOutOfWork, people, peopleOutOfWork, sellers, townMoney } from '../core/queries.js';
import { ATTITUDE_KEYS, NEED_BY_KEY, TRAIT_KEYS } from './needs.js';

// --- the money check and the history used by the charts

/**
 * The end of the day's bookkeeping: checks that money inside the town was neither made nor lost (only what came in
 * from or went out to the outside world changed the total), and adds today's row to the charts' history.
 *
 * @param {Town} town - the simulation state
 * @param {number} moneyBefore - the money held inside the town at the start of the day, from townMoney()
 * @returns {void}
 */
export function recordHistory(town, moneyBefore) {
  const moneyAfter = townMoney(town);
  town.conservationError = (moneyAfter - moneyBefore) - (sum(town.worldToday.in) - sum(town.worldToday.out));

  const allHouseholds = households(town);
  let receipts = 0;
  for (const transfer of town.transfers) {
    if (transfer.to !== 'world' && transfer.cat !== 'arrives') {
      receipts += transfer.amt;
    }
  }

  let exports = 0;
  for (const good of Object.keys(WORLD.buys)) {
    exports = exports + (town.worldToday.in[good] || 0);
  }

  let totalWellbeing = 0;
  for (const household of allHouseholds) {
    totalWellbeing = totalWellbeing + household.wb;
  }

  town.history.push({
    day: town.day,
    money: moneyAfter,
    pop: allHouseholds.length,
    people: people(town).length,
    unemp: peopleOutOfWork(town).length,
    unempHouseholds: householdsOutOfWork(town).length,
    wIn: sum(town.worldToday.in),
    wOut: sum(town.worldToday.out),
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
 * The price board's history: for every good and quality, the cheapest seller in town, the outside world's prices,
 * and net imports today in units (negative = the town exported more than it imported). Also moves each good's
 * running average of net imports, which pulls its outside price.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function recordPrices(town) {
  // net imports today, by 'good|quality'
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

  const row = { day: town.day };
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

  // the town's net imports of each good (all qualities), averaged, which pull its outside price
  const netImportsByGood = {};
  for (const key in netImports) {
    const good = key.split('|')[0];
    netImportsByGood[good] = (netImportsByGood[good] || 0) + netImports[key];
  }
  const averaged = town.world.netImports;
  for (const good in averaged) {
    averaged[good] += ((netImportsByGood[good] || 0) - averaged[good]) / SETTINGS.world.tradeDays;
  }
}

/**
 * For the harness and the town panel: how well each need is met on average (units had ÷ units wanted, over the
 * households that have it), what share of households have each unlockable need, the residents' mean attitudes (plus
 * the outside culture's mean, which newcomers half draw from) and people's mean traits (each person's own).
 *
 * @param {Town} town - the simulation state
 * @returns {{needs: Object<string, number>, attitudes: Object<string, number>}} average fill by need key (plus
 *   'basic', 'contentment' and 'on:<need>'), and mean attitudes by key (plus each trait's mean, by trait key, and
 *   'outside_<key>')
 */
export function wantsReport(town) {
  const allHouseholds = households(town);
  const totals = {};   // by key: [sum, count]

  /**
   * Adds one household's figure to a running average.
   *
   * @param {string} key - what the figure is of
   * @param {number} value - the figure
   * @returns {void}
   */
  function addToAverage(key, value) {
    if (!totals[key]) {
      totals[key] = [0, 0];
    }
    totals[key][0] += value;
    totals[key][1]++;
  }

  for (const household of allHouseholds) {
    const scored = household.needsToday;
    if (!scored) {
      continue;
    }
    addToAverage('basic', household.basicToday);
    addToAverage('contentment', household.contentmentToday);
    for (const entry of scored) {
      if (entry.on && entry.amount > 1e-9) {
        addToAverage(entry.key, Math.min(1, entry.n / entry.amount));   // units had ÷ wanted
      }
    }
    for (const entry of scored) {
      if (NEED_BY_KEY[entry.key].unlock) {
        addToAverage('on:' + entry.key, entry.on ? 1 : 0);
      }
    }
  }

  const needs = {};
  for (const key in totals) {
    needs[key] = totals[key][0] / totals[key][1];
  }

  // day 1 so residentMeans averages the residents (on day 0 it gives none: the starting town draws from outside)
  const residents = residentMeans(Object.assign({}, town, { day: 1 })) || {};
  const attitudes = {};
  for (const key of ATTITUDE_KEYS) {
    attitudes[key] = residents[key] ?? NaN;
  }
  const everyone = people(town);
  for (const traitKey of TRAIT_KEYS) {
    let total = 0;
    for (const person of everyone) {
      total = total + person.traits[traitKey];
    }
    attitudes[traitKey] = total / Math.max(1, everyone.length);
  }
  for (const key of ATTITUDE_KEYS) {
    attitudes['outside_' + key] = logistic(town.culture.outside[key]);
  }
  return { needs, attitudes };
}
