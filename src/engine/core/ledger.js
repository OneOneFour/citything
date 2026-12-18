// ledger.js: Money and goods. pay() is the only place money moves, so money is conserved. Also each node's averages of
// its flows over recent rounds.
//
// Each node records the flows of its current round (from its last review to its next) twice:
//   inT / outT                   keyed 'category|counterparty' ('wages|n12'), for the inspector's ledger
//   inByCategory / outByCategory category → counterparty → amount, so the total of one category is quick to find
// At its review they fold into its averages (inE / outE, over pricing.averagingRounds) and start again.
//
// A production line has no flows of its own: its flows are its business's (entities.js), with the line's id as the
// counterparty. It keeps two tallies for the round instead, paidInT and paidOutT, which give its own profit.

import { sum } from './util.js';
import { SETTINGS } from './config.js';
import { ProductionLine } from './entities.js';

/**
 * Start a node's flows for a new round.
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
 * Record one payment in a node's flows for its current round, in both forms.
 *
 * @param {Object<string, number>} flows - the round's flows keyed 'category|counterparty'
 * @param {Object<string, Object<string, number>>} byCategory - the round's flows by category, then counterparty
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
 * The total of one category of a round's flows, e.g. categoryTotal(household.inByCategory, 'dividends').
 *
 * @param {Object<string, Object<string, number>>} byCategory - the round's flows by category, then counterparty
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
 * also goes on the line's own tally of money in or out this round.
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
  if (fromId === 'world') town.worldThisRound.in[category] = (town.worldThisRound.in[category] || 0) + amount;
  if (toId === 'world') town.worldThisRound.out[category] = (town.worldThisRound.out[category] || 0) + amount;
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
 * @param {string} fromId - the sender's id ('world' for the outside world)
 * @param {string} toId - the receiver's id ('world' for the outside world)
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
 * A sale by a town seller: the trade, plus the seller's tallies for the round of units served and revenue.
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
  seller.servedT = (seller.servedT || 0) + units;
  seller.revT = (seller.revT || 0) + units * price;
  return paid;
}

// A flow's average (in $ a round) below this, with no flow this round, is dropped. Only the inspector reads these.
export const FADED_FLOW = 0.005;

/**
 * One round's step of a moving average over some rounds.
 *
 * @param {number} average - the average so far
 * @param {number} value - this round's value
 * @param {number} rounds - how many rounds it averages over
 * @returns {number} the new average
 */
export function movingAverage(average, value, rounds) {
  return average + (value - average) / rounds;
}

/**
 * Fold the round just ended into a node's averages (over pricing.averagingRounds): of every flow; for a rented home,
 * of its profit and sales; for an open business, of its profit, and for each of its production lines, of the line's
 * profit and sales. While a node is younger than the window these are plain averages of the rounds so far, so nothing
 * starts out at zero. Then the round's flows (and each line's money tallies) start again.
 *
 * @param {Town} town - the simulation state
 * @param {Entity} node - any node
 */
export function updateAverages(town, node) {
  node.days = (node.days || 0) + 1;
  const rounds = Math.min(SETTINGS.pricing.averagingRounds, node.days);

  for (const side of ['in', 'out']) {
    const averages = node[side + 'E'];
    const thisRound = node[side + 'T'];
    const keys = new Set([...Object.keys(averages), ...Object.keys(thisRound)]);
    for (const key of keys) {
      const average = movingAverage(averages[key] || 0, thisRound[key] || 0, rounds);
      // a flow that has stopped fades out; once under half a cent a round it's dropped, so the lists don't grow forever
      if (!(key in thisRound) && Math.abs(average) < FADED_FLOW) delete averages[key];
      else averages[key] = average;
    }
  }

  if (node.kind === 'residence' && node.tenure === 'rent') {
    const profit = (node.revT || 0) - (node.upkeepT || 0);
    node.profitEMA = movingAverage(node.profitEMA, profit, rounds);
    averageSales(node, rounds);
  } else if (node.kind === 'firm' && node.open) {
    // money in minus money out, leaving out what goes to or comes from the owner (dividends, investment, debts); inputs
    // paid for but not used yet are stock, not a cost, so the change in their value counts too (production.js)
    const profit = sum(node.inT) - sum(node.outT)
      + categoryTotal(node.outByCategory, 'dividends')
      - categoryTotal(node.inByCategory, 'investment')
      - categoryTotal(node.inByCategory, 'debt written off')
      - categoryTotal(node.inByCategory, 'debts paid')
      + (node.stockValueChangeT || 0);
    node.profitT = profit;
    node.profitEMA = movingAverage(node.profitEMA, profit, rounds);
    for (const line of node.lines) {
      averageLineProfit(line, rounds);
      averageSales(line, rounds);
    }
  }

  // the last round's flows, for the inspector's ledger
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
 * Fold the round into a production line's average profit: the money it was paid less the money it paid, plus the
 * change in the value of the inputs it has paid for and not used (stockValueChangeT). With one line, the line's profit
 * IS its business's profit, so the line takes the business's average as it is.
 *
 * @param {ProductionLine} line - a production line of an open business (whose profitEMA is already up to date)
 * @param {number} rounds - how many rounds the averages run over now
 * @returns {void}
 */
function averageLineProfit(line, rounds) {
  if (line.business.lines.length === 1) {
    line.profitT = line.business.profitT;
    line.profitEMA = line.business.profitEMA;
  } else {
    line.profitT = line.paidInT - line.paidOutT + (line.stockValueChangeT || 0);
    line.profitEMA = movingAverage(line.profitEMA, line.profitT, rounds);
  }
}

/**
 * Fold the round into a seller's averages of its sales: revenue, units served (and the part exported), what it had
 * on sale, customers it turned away while sold out, and waste.
 *
 * @param {ProductionLine|Home} seller - a production line of an open business, or a rented home
 * @param {number} rounds - how many rounds the averages run over now
 * @returns {void}
 */
function averageSales(seller, rounds) {
  seller.revEMA = movingAverage(seller.revEMA || 0, seller.revT || 0, rounds);
  seller.servedEMA = movingAverage(seller.servedEMA || 0, seller.servedT || 0, rounds);
  // the part of servedEMA that went abroad
  seller.exportEMA = movingAverage(seller.exportEMA || 0, seller.exportT || 0, rounds);

  let capacity;
  if (seller.kind === 'residence') capacity = seller.cap;
  else capacity = seller.capT || 0;
  seller.capEMA = movingAverage(seller.capEMA || 0, capacity, rounds);

  // sold out = customers turned away while offering all it could make (a line short of the inputs it planned isn't)
  const soldOut = seller.atCap !== false ? (seller.unmetT || 0) : 0;
  seller.unmetEMA = movingAverage(seller.unmetEMA || 0, soldOut, rounds);
  seller.wasteEMA = movingAverage(seller.wasteEMA || 0, seller.wasteT || 0, rounds);
}
