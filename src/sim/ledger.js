// ledger.js: Money and goods. pay() is the only place money moves, so money is conserved. Also each node's 30-day
// averages of its flows.
//
// Each node records today's flows twice:
//   inT / outT                   keyed 'category|counterparty' ('wages|n12'), for the inspector's ledger
//   inByCategory / outByCategory category → counterparty → amount, so the total of one category is quick to find
// At the end of the day they fold into the 30-day averages (inE / outE) and start again.

import { sum } from './util.js';
import { SETTINGS } from './config.js';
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
 * The only place money moves. The outside world ('world') has unlimited cash, so only town nodes' cash changes.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - the payer's id ('world' for the outside world)
 * @param {string} toId - the payee's id ('world' for the outside world)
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
 * @param {Entity} seller - the town business or landlord selling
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
 * Fold today into the node's 30-day averages: of every flow, and for a seller, of its profit, revenue, units served,
 * capacity and the demand it couldn't meet. While a node is younger than the window these are plain averages of the
 * days so far, so nothing starts out at zero.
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

  const isSeller = isOpen(node) || (node.kind === 'residence' && node.tenure === 'rent');
  if (isSeller) {
    let profit;
    if (node.kind === 'residence') {
      profit = (node.revT || 0) - (node.upkeepT || 0);
    } else {
      // money in minus money out, leaving out what goes to or comes from the owner (dividends, investment, debts)
      profit = sum(node.inT) - sum(node.outT)
        + categoryTotal(node.outByCategory, 'dividends')
        - categoryTotal(node.inByCategory, 'investment')
        - categoryTotal(node.inByCategory, 'debt written off')
        - categoryTotal(node.inByCategory, 'debts paid');
    }
    node.profitEMA = movingAverage(node.profitEMA, profit, days);
    node.revEMA = movingAverage(node.revEMA, node.revT || 0, days);
    node.servedEMA = movingAverage(node.servedEMA, node.servedT || 0, days);
    node.exportEMA = movingAverage(node.exportEMA || 0, node.exportT || 0, days);   // the part of servedEMA that went abroad

    let capacity;
    if (node.kind === 'residence') capacity = node.cap;
    else capacity = isFinite(node.capT) ? node.capT : Infinity;
    node.capEMA = isFinite(capacity) ? movingAverage(node.capEMA, capacity, days) : Infinity;

    // sold out = customers turned away while making all it could (a shop that planned too little isn't sold out)
    const soldOutToday = node.atCap !== false ? (node.unmetT || 0) : 0;
    node.unmetEMA = movingAverage(node.unmetEMA, soldOutToday, days);
    node.wasteEMA = movingAverage(node.wasteEMA || 0, node.wasteT || 0, days);

    // shops' demand forecast: a week's average of customers (served or turned away), and its spread
    if (node.demEMA != null) {
      const demand = (node.servedT || 0) + (node.unmetT || 0);
      node.demEMA = movingAverage(node.demEMA, demand, 7);
      node.demVar = movingAverage(node.demVar, (demand - node.demEMA) ** 2, 14);
    }
  }

  // yesterday's flows, for the inspector's ledger
  node.yIn = node.inT;
  node.yOut = node.outT;
  resetFlows(node);
}
