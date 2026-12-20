// ledger.js: Money and goods. pay() is the only place money moves, so money is conserved. Also each node's averages of
// its flows, as rates a DAY (stage 2b), and its totals for yesterday.
//
// Each node records the flows of its current check-in (a round: from its last review to its next) twice:
//   inT / outT                   keyed 'category|counterparty' ('wages|n12'), for the inspector's ledger
//   inByCategory / outByCategory category → counterparty → amount, so the total of one category is quick to find
// At its review they fold into its averages (inE / outE: each check-in's flow ÷ the share of a day it covers, averaged
// over pricing.averagingDays), and are added to the day's totals; when the day's last check-in is folded, those become
// yesterday's (yIn / yOut). Then the check-in's flows start again.
//
// A production line has no flows of its own: its flows are its business's (entities.js), with the line's id as the
// counterparty. It keeps two tallies for the round instead, paidInT and paidOutT, which give its own profit.

import { sum } from './util.js';
import { SETTINGS } from './config.js';
import { ProductionLine } from './entities.js';
import { checkInOfDay, checkInsInDays, checkInsPerDay, dayShare } from './time.js';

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

/** The town's own id: its fund, and the agent at the end of each round's queue (economy/treasury.js). */
export const TOWN_FUND_ID = 'town';

/**
 * Whose cash a payment to or from a node moves: the node's own, or for a business the town owns (a public utility, such
 * as the town water works: stage 3j) the town fund's, since it has no till of its own. Its flows are still recorded on
 * the business, so its takings and costs can be read there.
 *
 * @param {Town} town - the simulation state
 * @param {Entity} node - the payer or payee (a production line forwards kind and owner to its business)
 * @returns {Entity} the node whose cash moves
 */
export function purseOf(town, node) {
  if (node.kind === 'firm' && node.owner === TOWN_FUND_ID) {
    return town.byId[TOWN_FUND_ID];
  }
  return node;
}

/**
 * The only place money moves. The outside world ('world') has unlimited cash, so only town nodes' cash changes. A
 * production line pays and is paid from its business's till (and the flows are recorded on the business); the amount
 * also goes on the line's own tally of money in or out this round. A business the town owns has no till: its money
 * moves in and out of the town fund at once (purseOf), and only its flows are recorded on it.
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
  const payerPurse = purseOf(town, payer);
  const payeePurse = purseOf(town, payee);
  if (payerPurse.kind !== 'world') payerPurse.cash -= amount;
  if (payeePurse.kind !== 'world') payeePurse.cash += amount;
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
  // a production line's hourly record (stage 3h: flows.js) counts what it sold in the hour
  if (seller.business) {
    seller.soldThisHour = (seller.soldThisHour || 0) + units;
  }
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
 * Fold the check-in just ended into a node's averages, as rates a day (over pricing.averagingDays): of every flow; for a rented home,
 * of its profit and sales; for an open business, of its profit, and for each of its production lines, of the line's
 * profit and sales. While a node is younger than the window these are plain averages of the rounds so far, so nothing
 * starts out at zero. Then the round's flows (and each line's money tallies) start again.
 *
 * @param {Town} town - the simulation state
 * @param {Entity} node - any node
 */
export function updateAverages(town, node) {
  // node.days counts the check-ins it has been reviewed at
  node.days = (node.days || 0) + 1;
  const rounds = Math.min(averagingCheckIns(), node.days);
  const share = dayShare();

  for (const side of ['in', 'out']) {
    const averages = node[side + 'E'];
    const thisRound = node[side + 'T'];
    const keys = new Set([...Object.keys(averages), ...Object.keys(thisRound)]);
    for (const key of keys) {
      const average = movingAverage(averages[key] || 0, (thisRound[key] || 0) / share, rounds);
      // a flow that has stopped fades out; once under half a cent a round it's dropped, so the lists don't grow forever
      if (!(key in thisRound) && Math.abs(average) < FADED_FLOW) delete averages[key];
      else averages[key] = average;
    }
  }

  if (node.kind === 'residence' && node.tenure === 'rent') {
    const profit = (node.revT || 0) - (node.upkeepT || 0);
    node.profitEMA = movingAverage(node.profitEMA, profit / share, rounds);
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
    node.profitEMA = movingAverage(node.profitEMA, profit / share, rounds);
    // what a day costs it to run: money out, less what goes to its owner, plus inputs used from stock
    const costs = sum(node.outT) - categoryTotal(node.outByCategory, 'dividends') - (node.stockValueChangeT || 0);
    node.costEMA = movingAverage(node.costEMA || 0, Math.max(0, costs) / share, rounds);
    for (const line of node.lines) {
      averageLineProfit(line, rounds);
      averageSales(line, rounds);
    }
  }

  // the day's totals, for the inspector's ledger: yesterday's once the day's last check-in is folded
  addInto(node, 'dayIn', node.inT);
  addInto(node, 'dayOut', node.outT);
  if (checkInOfDay(town.round - 1) === checkInsPerDay() - 1) {
    node.yIn = node.dayIn;
    node.yOut = node.dayOut;
    node.dayIn = {};
    node.dayOut = {};
  }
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
    line.profitEMA = movingAverage(line.profitEMA, line.profitT / dayShare(), rounds);
  }
}

/**
 * How many check-ins the averages run over: pricing.averagingDays of them.
 *
 * @returns {number} check-ins
 */
export function averagingCheckIns() {
  return checkInsInDays(SETTINGS.pricing.averagingDays);
}

/**
 * Adds a check-in's flows into a node's running totals for the day.
 *
 * @param {Entity} node - any node
 * @param {string} field - 'dayIn' or 'dayOut'
 * @param {Object<string, number>} flows - the check-in's flows, by key
 * @returns {void}
 */
function addInto(node, field, flows) {
  if (!node[field]) {
    node[field] = {};
  }
  for (const key in flows) {
    node[field][key] = (node[field][key] || 0) + flows[key];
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
  const share = dayShare();
  // a home's units let (and households it had no room for) are counts at each check-in, not flows: they aren't scaled
  let unitShare = share;
  if (seller.kind === 'residence') unitShare = 1;
  seller.revEMA = movingAverage(seller.revEMA || 0, (seller.revT || 0) / share, rounds);
  seller.servedEMA = movingAverage(seller.servedEMA || 0, (seller.servedT || 0) / unitShare, rounds);
  // the part of servedEMA that went abroad
  seller.exportEMA = movingAverage(seller.exportEMA || 0, (seller.exportT || 0) / unitShare, rounds);

  // what it could make or let in a day: a line's day capacity; a home's units (nights a day)
  let capacity;
  if (seller.kind === 'residence') capacity = seller.cap;
  else capacity = seller.capDay || 0;
  seller.capEMA = movingAverage(seller.capEMA || 0, capacity, rounds);

  // sold out = customers turned away while offering all it could make (a line short of the inputs it planned isn't)
  const soldOut = seller.atCap !== false ? (seller.unmetT || 0) : 0;
  seller.unmetEMA = movingAverage(seller.unmetEMA || 0, soldOut / unitShare, rounds);
  // asked = every customer turned away, whatever it was offering: what it plans for (expectedSales), not "sold out"
  seller.askedEMA = movingAverage(seller.askedEMA || 0, (seller.unmetT || 0) / unitShare, rounds);
  seller.wasteEMA = movingAverage(seller.wasteEMA || 0, (seller.wasteT || 0) / unitShare, rounds);
}
