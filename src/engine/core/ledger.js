// ledger.js: Money and goods. pay() is the only place money moves, so money is conserved. Also each node's 30-day
// averages of its flows.
//
// Each node records today's flows twice:
//   inT / outT                   keyed 'category|counterparty' ('wages|n12'), for the inspector's ledger
//   inByCategory / outByCategory category → counterparty → amount, so the total of one category is quick to find
// At the end of the day they fold into the 30-day averages (inE / outE) and start again.
//
// A production line has no flows of its own: its flows are its business's (entities.js), with the line's id as the
// counterparty. It keeps two daily tallies instead, paidInT and paidOutT, which give its own profit.

import { sum } from './util.js';
import { SETTINGS } from './config.js';
import { ProductionLine } from './entities.js';
import { isOpen } from './queries.js';

/**
 * Start a node's flows for a new day.
 *
 * @param {Entity} node - any node
 */
export function resetFlows(node) {
  node.inT = {};
  node.outT = {};
  node.inByCategory = {};
  node.outByCategory = {};
}

/**
 * Record one payment in a node's flows for today, in both forms.
 *
 * @param {Object<string, number>} flows - today's flows keyed 'category|counterparty'
 * @param {Object<string, Object<string, number>>} byCategory - today's flows by category, then counterparty
 * @param {string} category - what the money is for: a good's key, or e.g. 'wages', 'dividends'
 * @param {string} counterparty - the other side's id
 * @param {number} amount - an amount of money, in $
 */
export function addFlow(flows, byCategory, category, counterparty, amount) {
  const key = category + '|' + counterparty;
  flows[key] = (flows[key] || 0) + amount;
  if (!byCategory[category]) byCategory[category] = {};
  const counterparties = byCategory[category];
  counterparties[counterparty] = (counterparties[counterparty] || 0) + amount;
}

/**
 * The total of one category of today's flows, e.g. categoryTotal(household.inByCategory, 'dividends').
 *
 * @param {Object<string, Object<string, number>>} byCategory - today's flows by category, then counterparty
 * @param {string} category - what the money is for: a good's key, or e.g. 'wages', 'dividends'
 * @returns {number} the total, in $
 */
export function categoryTotal(byCategory, category) {
  const counterparties = byCategory[category];
  if (!counterparties) return 0;
  let total = 0;
  for (const counterparty in counterparties) total += counterparties[counterparty];
  return total;
}

/**
 * The only place money moves. The outside world ('world') has unlimited cash, so only town nodes' cash changes. A
 * production line pays and is paid from its business's till (and the flows are recorded on the business); the amount
 * also goes on the line's own tally of money in or out today.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - the payer's id ('world' for the outside world); may be a production line's
 * @param {string} toId - the payee's id ('world' for the outside world); may be a production line's
 * @param {number} amount - an amount of money, in $
 * @param {string} category - what the money is for: a good's key, or e.g. 'wages', 'dividends'
 * @returns {number} the amount paid (0 if the amount wasn't positive)
 */
export function pay(town, fromId, toId, amount, category) {
  if (!(amount > 0)) return 0;
  const payer = town.byId[fromId];
  const payee = town.byId[toId];
  if (payer.kind !== 'world') payer.cash -= amount;
  if (payee.kind !== 'world') payee.cash += amount;
  if (payer instanceof ProductionLine) payer.paidOutT += amount;
  if (payee instanceof ProductionLine) payee.paidInT += amount;
  addFlow(payee.inT, payee.inByCategory, category, fromId, amount);
  addFlow(payer.outT, payer.outByCategory, category, toId, amount);
  if (fromId === 'world') town.worldToday.in[category] = (town.worldToday.in[category] || 0) + amount;
  if (toId === 'world') town.worldToday.out[category] = (town.worldToday.out[category] || 0) + amount;
  town.transfers.push({ from: fromId, to: toId, amt: amount, cat: category });
  return amount;
}

/**
 * Bring savings back from the bank out of town (that money re-enters the town).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @param {number} amount - an amount of money, in $
 */
export function withdraw(town, household, amount) {
  const taken = Math.min(household.bank || 0, amount);
  if (taken > 0) {
    household.bank -= taken;
    pay(town, 'world', household.id, taken, 'savings withdrawn');
  }
}

/**
 * Spend from cash, drawing on bank savings if needed.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @param {string} toId - the payee's id ('world' for the outside world)
 * @param {number} amount - an amount of money, in $
 * @param {string} category - what the money is for: a good's key, or e.g. 'wages', 'dividends'
 * @returns {number} the amount paid
 */
export function spend(town, household, toId, amount, category) {
  if (household.cash < amount) withdraw(town, household, amount - household.cash);
  return pay(town, household.id, toId, amount, category);
}

/**
 * Goods movements are only recorded (for drawing); they carry no money. quality is null for goods without a quality.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - the payer's id ('world' for the outside world)
 * @param {string} toId - the payee's id ('world' for the outside world)
 * @param {string} good - a good's key, e.g. 'groceries'
 * @param {number} units - how many units
 * @param {string|null} quality - the units' quality; null for goods without one
 */
export function ship(town, fromId, toId, good, units, quality) {
  if (units > 0.001) town.goods.push({ from: fromId, to: toId, good: good, units: units, quality: quality });
}

/**
 * One purchase: units of a good at a unit price, money one way and goods the other.
 *
 * @param {Town} town - the simulation state
 * @param {string} sellerId - the seller's id
 * @param {string} buyerId - the buyer's id
 * @param {string} good - a good's key, e.g. 'groceries'
 * @param {number} units - how many units
 * @param {number} price - the price per unit, in $
 * @param {string|null} quality - the units' quality; null for goods without one
 * @returns {number} the amount paid
 */
export function trade(town, sellerId, buyerId, good, units, price, quality) {
  if (units <= 0) return 0;
  const paid = pay(town, buyerId, sellerId, units * price, good);
  ship(town, sellerId, buyerId, good, units, quality);
  return paid;
}

/**
 * A sale by a town seller: the trade, plus the seller's daily tallies of units served and revenue.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|Home} seller - the production line or rented home selling
 * @param {string} buyerId - the buyer's id
 * @param {string} good - a good's key, e.g. 'groceries'
 * @param {number} units - how many units
 * @param {number} price - the price per unit, in $
 * @param {string|null} quality - the units' quality; null for goods without one
 * @returns {number} the amount paid
 */
export function sell(town, seller, buyerId, good, units, price, quality) {
  const paid = trade(town, seller.id, buyerId, good, units, price, quality);
  seller.servedT += units;
  seller.revT += units * price;
  return paid;
}

// A 30-day flow average (in $ a day) below this, with no flow today, is dropped. Only the inspector reads these averages.
export const FADED_FLOW = 0.005;

/**
 * One day's step of a moving average over `days` days.
 *
 * @param {number} average - the average so far
 * @param {number} today - today's value
 * @param {number} days - how many days it averages over
 * @returns {number} the new average
 */
export function movingAverage(average, today, days) {
  return average + (today - average) / days;
}

/**
 * Fold today into the node's 30-day averages: of every flow; for a rented home, of its profit and sales; for an open
 * business, of its profit, and for each of its production lines, of the line's profit and sales (averageLineProfit,
 * averageSales). While a node is younger than the window these are plain averages of the days so far, so nothing
 * starts out at zero. Then today's flows (and each line's money tallies) start again.
 *
 * @param {Town} town - the simulation state
 * @param {Entity} node - any node
 */
export function updateAverages(town, node) {
  node.days = (node.days || 0) + 1;
  const days = Math.min(SETTINGS.pricing.averagingDays, node.days);

  for (const side of ['in', 'out']) {
    const averages = node[side + 'E'];
    const today = node[side + 'T'];
    const keys = new Set([...Object.keys(averages), ...Object.keys(today)]);
    for (const key of keys) {
      const average = movingAverage(averages[key] || 0, today[key] || 0, days);
      // a flow that has stopped fades out; once under half a cent a day it's dropped, so the lists don't grow forever
      if (!(key in today) && Math.abs(average) < FADED_FLOW) delete averages[key];
      else averages[key] = average;
    }
  }

  if (node.kind === 'residence' && node.tenure === 'rent') {
    const profit = (node.revT || 0) - (node.upkeepT || 0);
    node.profitEMA = movingAverage(node.profitEMA, profit, days);
    averageSales(node, days);
  } else if (isOpen(node)) {
    // money in minus money out, leaving out what goes to or comes from the owner (dividends, investment, debts); inputs
    // paid for but not used yet are stock, not a cost, so the change in their value counts too (deliveries.js)
    const profit = sum(node.inT) - sum(node.outT)
      + categoryTotal(node.outByCategory, 'dividends')
      - categoryTotal(node.inByCategory, 'investment')
      - categoryTotal(node.inByCategory, 'debt written off')
      - categoryTotal(node.inByCategory, 'debts paid')
      + (node.stockValueChangeT || 0);
    node.profitEMA = movingAverage(node.profitEMA, profit, days);
    for (const line of node.lines) {
      averageLineProfit(line, days);
      averageSales(line, days);
      averageMeters(line, days);
    }
  }

  // yesterday's flows, for the inspector's ledger
  node.yIn = node.inT;
  node.yOut = node.outT;
  resetFlows(node);
  node.stockValueChangeT = 0;
  if (node.lines) {
    for (const line of node.lines) {
      line.paidInT = 0;
      line.paidOutT = 0;
      line.stockValueChangeT = 0;
    }
  }
}

/**
 * Fold today into a production line's average profit. A line's profit is the money it was paid less the money it paid
 * (its paidInT and paidOutT tallies), plus the change in the value of the inputs it has paid for and not used
 * (stockValueChangeT); what goes to or comes from the owner is the business's, so it never counts. With
 * one line, the line's profit IS its business's profit, so the line takes the business's average as it is (worked out
 * from the business's flows, it can differ from the line's own tallies in the last bit, from the order of the sums).
 * With several lines, each line averages its own tallies.
 *
 * @param {ProductionLine} line - a production line of an open business (whose profitEMA is already up to date for today)
 * @param {number} days - how many days the averages run over today
 * @returns {void}
 */
function averageLineProfit(line, days) {
  if (line.business.lines.length === 1) {
    line.profitEMA = line.business.profitEMA;
  } else {
    line.profitEMA = movingAverage(line.profitEMA, line.paidInT - line.paidOutT + (line.stockValueChangeT || 0), days);
  }
}

/**
 * Fold today into a production line's averages of its share of its building's power and water meters: units used and
 * units billed (whole units, rounded up once a day for the building). Billed ÷ used is the rounding in its unit cost.
 *
 * @param {ProductionLine} line - a production line of an open business (meterT: today's share, by utility)
 * @param {number} days - how many days the averages run over today
 * @returns {void}
 */
function averageMeters(line, days) {
  if (!line.meterE) {
    line.meterE = {};
  }
  const today = line.meterT || {};
  const goods = new Set([...Object.keys(line.meterE), ...Object.keys(today)]);
  for (const good of goods) {
    const average = line.meterE[good] || { used: 0, billed: 0 };
    const meter = today[good] || { used: 0, billed: 0 };
    line.meterE[good] = {
      used: movingAverage(average.used, meter.used, days),
      billed: movingAverage(average.billed, meter.billed, days),
    };
  }
}

/**
 * Fold today into a seller's averages of its sales: revenue, units served (and the part exported), capacity, demand it
 * couldn't meet while sold out, waste, and for shops the demand forecast.
 *
 * @param {ProductionLine|Home} seller - a production line of an open business, or a rented home
 * @param {number} days - how many days the averages run over today
 * @returns {void}
 */
function averageSales(seller, days) {
  seller.revEMA = movingAverage(seller.revEMA, seller.revT || 0, days);
  seller.servedEMA = movingAverage(seller.servedEMA, seller.servedT || 0, days);
  // the part of servedEMA that went abroad
  seller.exportEMA = movingAverage(seller.exportEMA || 0, seller.exportT || 0, days);

  let capacity;
  if (seller.kind === 'residence') capacity = seller.cap;
  else capacity = isFinite(seller.capT) ? seller.capT : Infinity;
  seller.capEMA = isFinite(capacity) ? movingAverage(seller.capEMA, capacity, days) : Infinity;

  // sold out = customers turned away while making all it could (a shop that planned too little isn't sold out)
  const soldOutToday = seller.atCap !== false ? (seller.unmetT || 0) : 0;
  seller.unmetEMA = movingAverage(seller.unmetEMA, soldOutToday, days);
  seller.wasteEMA = movingAverage(seller.wasteEMA || 0, seller.wasteT || 0, days);

  // shops' demand forecast: a week's average of customers (served or turned away), and its spread
  if (seller.demEMA != null) {
    const demand = (seller.servedT || 0) + (seller.unmetT || 0);
    seller.demEMA = movingAverage(seller.demEMA, demand, 7);
    seller.demVar = movingAverage(seller.demVar, (demand - seller.demEMA) ** 2, 14);
  }
}
