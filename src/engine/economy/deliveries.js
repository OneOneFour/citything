// deliveries.js: Orders and haulage vans (step 2c-4b). Goods travel with the van:
//   - ORDERING. Each morning at the rollover, every line that uses a material (produce, timber) or another storable
//     input (oil) orders what today's plan needs, less what it holds, plus a top-up towards its INPUT COVER (a number
//     of days of inputs it aims to keep on hand: coverDaysOf), never past its storage cap, the top-up only as far as the
//     cash allows. Each material and quality is ordered from the best-value sources that can still supply it (the
//     cheapest local makers with room in today's making, then the outside world), leaving out any it has replaced for
//     bad deliveries. THE ORDER IS PAID WHEN IT'S PLACED, so money always adds up.
//   - VANS. The outside world's van sets off from the road out at once. A local seller fills its orders in turn (the
//     one needed soonest first) as it makes the goods, and each van leaves at the first fast step the seller has the
//     whole order; whatever it can't fill by its closing time it sends as it is, and pays back the rest. Vans are
//     traffic: the economy asks for them through town.tripRequests and hears back VAN ARRIVED (the clock carries both
//     ways), and the goods go into the buyer's input stock only then (making.js settles the buyer up to that minute
//     first, so a line that ran out stalls until the van comes).
//   - EXPORTS. At closing an exporter loads what the town didn't buy, is paid for it there and then, and its van takes
//     it to the road out (the goods are off its books once loaded; the van only shows them going).
//   - DELIVERY SATISFACTION. Each delivery scores how late it was (after the buyer needed it) and the share of the order
//     that came; each buyer line keeps a figure per supplier, and a supplier under switchBelow has a daily chance of
//     being replaced by the next best source (reviewSuppliers).
//   - STOCK IS NOT A COST. Inputs paid for but not yet used (in stock or on a van) are worth what they cost, so a day's
//     profit, which hiring, layoffs, pay and pricing read, counts the change in their value (stockValueChangeT): a line
//     building up its cover isn't losing money, and one using up its stock isn't making it.
// Power and water stay on the network. Late vans never move prices.

import { SETTINGS, isExporter, isMaterial, isStorable, isUtilityGood, materialOf, productOf, recipeOf, storageCap }
  from '../core/config.js';
import { hashText } from '../core/util.js';
import { decide, isUtility, linesMaking, productionLines } from '../core/queries.js';
import { pay, sell, trade } from '../core/ledger.js';
import { exportPrice, importPrice } from './market.js';
import { addUnits, dropEmpty, goodsHeld, setUnits, stockKey, unitsHeld } from './inventory.js';
import { capInputStock, currentStock, dayTarget } from './production.js';
import { closeStall, endStall, makingToday, openingHours, settleMaking } from './making.js';
import { OUTSIDE_PLACE } from '../world/routes.js';

// minutes in a game day
const MINUTES_A_DAY = 1440;

/**
 * One delivery: an order and the van that carries it (town.deliveries.orders).
 *
 * @typedef {object} Delivery
 * @property {string} id - e.g. 'v12' (also the van's id in the traffic)
 * @property {string} kind - 'supply' (an order for a line's inputs) or 'export' (a load for the road out)
 * @property {number} day - the economic day it was placed on
 * @property {string} buyer - the buying line's id, or 'world' for an export
 * @property {string} seller - the selling line's id, or 'world' for an import
 * @property {string} from - where the van sets off: the seller's building, or OUTSIDE_PLACE
 * @property {string} to - where it goes: the buyer's building, or OUTSIDE_PLACE
 * @property {string} good - e.g. 'produce'
 * @property {string|null} quality - e.g. 'standard' (null for oil)
 * @property {number} units - whole units ordered (paid for when placed)
 * @property {number} price - $ a unit
 * @property {number} placedAt - when it was placed, as a clock reading
 * @property {number} neededBy - when the buyer would run out without it (lateness counts from then)
 * @property {string} status - 'waiting' (for the seller to have the goods), 'onTheWay', 'arrived' or 'cancelled'
 *   (nothing sent, all paid back)
 * @property {number} sent - whole units the van carries
 * @property {number} refunded - whole units paid back (the seller ran short)
 * @property {number|null} setOffAt - when the van set off
 * @property {number|null} arriveAt - when it arrived
 * @property {number|null} late - minutes after it was needed that it arrived (0 if in time)
 * @property {number|null} score - how the delivery felt to the buyer, 0 to 1
 */

/**
 * The town's deliveries, made the first time they're needed: today's orders and any still on their way, an index by
 * id, the next id to give, and the last full day's finished ones (for the card).
 *
 * @param {Town} town - the simulation state
 * @returns {{orders: Array<Delivery>, byId: Object<string, Delivery>, nextId: number, lastDay: Array<Delivery>}} them
 */
export function deliveriesOf(town) {
  if (!town.deliveries) {
    town.deliveries = { orders: [], byId: {}, nextId: 1, lastDay: [] };
  }
  return town.deliveries;
}

// ----- input cover -----------------------------------------------------------------------------------------------

/**
 * The days of inputs a line aims to keep on hand (deliveries.cover in settings): drawn evenly between cover.from and
 * cover.to the first time it's asked for (from the line's id, so the town's random draws are untouched), then moved by
 * coverAfterDay.
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} days
 */
export function coverDaysOf(line) {
  if (line.coverDays === undefined || line.coverDays === null) {
    const cover = SETTINGS.deliveries.cover;
    const fraction = (hashText('cover|' + line.id) % 10000) / 10000;
    line.coverBase = cover.from + fraction * (cover.to - cover.from);
    line.coverDays = line.coverBase;
  }
  return line.coverDays;
}

/**
 * Moves a line's input cover after its day: up riseAfterTrouble after a day with a stall or a late or short van (at
 * most cover.most), otherwise down fallPerWeek ÷ 7, never below the days it drew.
 *
 * @param {ProductionLine} line - the production line
 * @param {boolean} trouble - whether today had a stall, or a late or short van
 * @returns {void}
 */
function coverAfterDay(line, trouble) {
  const cover = SETTINGS.deliveries.cover;
  const days = coverDaysOf(line);
  if (trouble) {
    line.coverDays = Math.min(cover.most, days + cover.riseAfterTrouble);
  } else {
    line.coverDays = Math.max(line.coverBase, days - cover.fallPerWeek / 7);
  }
}

// ----- delivery satisfaction and replacing suppliers -----------------------------------------------------------

/**
 * The key a buyer keeps a supplier's delivery satisfaction under: its line's id, or 'world' for the road out.
 *
 * @param {string} sellerId - the seller's id ('world' for imports)
 * @returns {string} the key
 */
function supplierKey(sellerId) {
  return sellerId;
}

/**
 * A buyer line's delivery satisfaction with a supplier: its running figure, or 1 for one it has never had a delivery
 * from.
 *
 * @param {ProductionLine} line - the buying line
 * @param {string} sellerId - the supplier's line id, or 'world'
 * @returns {number} 0 to 1
 */
export function supplierScore(line, sellerId) {
  const scores = line.supplierScores || {};
  const known = scores[supplierKey(sellerId)];
  if (known === undefined) {
    return 1;
  }
  return known;
}

/**
 * How a delivery felt to the buyer, from 0 to 1: e^(−minutes late ÷ lateScaleMinutes) × the share of the order that
 * came.
 *
 * @param {number} late - minutes after it was needed that it arrived (0 if in time)
 * @param {number} share - the share of the order that came, 0 to 1
 * @returns {number} the delivery's score
 */
export function deliveryScore(late, share) {
  const satisfaction = SETTINGS.deliveries.satisfaction;
  return Math.exp(-Math.max(0, late) / satisfaction.lateScaleMinutes) * Math.max(0, Math.min(1, share));
}

/**
 * Notes a finished delivery in the buyer's figure for its supplier (moving 1 ÷ smoothingDeliveries of the way) and,
 * if it was late or short, marks the buyer's day as troubled (its input cover rises at the rollover).
 *
 * @param {ProductionLine} buyer - the buying line
 * @param {Delivery} delivery - the delivery (late and the units sent set)
 * @returns {void}
 */
function noteDelivery(buyer, delivery) {
  const smoothing = SETTINGS.deliveries.satisfaction.smoothingDeliveries;
  let share = 0;
  if (delivery.units > 0) {
    share = delivery.sent / delivery.units;
  }
  const score = deliveryScore(delivery.late || 0, share);
  delivery.score = score;
  if (!buyer.supplierScores) {
    buyer.supplierScores = {};
  }
  const key = supplierKey(delivery.seller);
  const before = supplierScore(buyer, delivery.seller);
  buyer.supplierScores[key] = before + (score - before) / smoothing;
  if ((delivery.late || 0) > 0 || share < 1) {
    buyer.deliveryTroubleT = true;
  }
}

/**
 * The name of a supplier, for the log: its business's name, or 'the outside world'.
 *
 * @param {Town} town - the simulation state
 * @param {string} sellerId - the supplier's line id, or 'world'
 * @returns {string} the name
 */
function supplierName(town, sellerId) {
  if (sellerId === 'world') {
    return 'the outside world';
  }
  const seller = town.byId[sellerId];
  if (seller) {
    return seller.name;
  }
  return sellerId;
}

/**
 * Each morning, before sources are chosen: a replaced supplier's figure creeps back up (recoverPerDay), and once it's
 * back to switchBelow the line will buy from it again; and each supplier a line still uses whose figure is under
 * switchBelow is replaced with chance switchChance (the line then buys from the next best source). Logged on the
 * business.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} lines - the open production lines, in order
 * @returns {void}
 */
export function reviewSuppliers(town, lines) {
  const satisfaction = SETTINGS.deliveries.satisfaction;
  for (const line of lines) {
    if (!line.supplierScores) {
      continue;
    }
    if (!line.replacedSources) {
      line.replacedSources = {};
    }
    for (const key of Object.keys(line.replacedSources)) {
      const recovered = Math.min(1, supplierScore(line, key) + satisfaction.recoverPerDay);
      line.supplierScores[key] = recovered;
      if (recovered >= satisfaction.switchBelow - 1e-9) {
        delete line.replacedSources[key];
        decide(town, line, `Will buy from ${supplierName(town, key)} again: it's had time to sort out its deliveries`);
      }
    }
    for (const key of Object.keys(line.supplierScores)) {
      if (line.replacedSources[key]) {
        continue;
      }
      const score = line.supplierScores[key];
      if (score >= satisfaction.switchBelow || town.rng() >= satisfaction.switchChance) {
        continue;
      }
      line.replacedSources[key] = true;
      const percent = Math.round(score * 100);
      decide(town, line,
        `Stopped buying from ${supplierName(town, key)}: its vans came late or short (delivery satisfaction ${percent}%)`);
    }
  }
}

/**
 * Whether a line has replaced a supplier for bad deliveries (reviewSuppliers).
 *
 * @param {ProductionLine} line - the buying line
 * @param {string} sellerId - the supplier's line id, or 'world'
 * @returns {boolean} true if it no longer buys from it
 */
export function hasReplaced(line, sellerId) {
  return Boolean(line.replacedSources && line.replacedSources[supplierKey(sellerId)]);
}

// ----- placing the morning's orders -------------------------------------------------------------------------------

/**
 * What a line expects to make today, for its orders: what it means to make (dayTarget); a utility, what it expects to
 * sell through the network (its recent average, at most what it can make).
 *
 * @param {ProductionLine} line - the production line (its day planned)
 * @returns {number} units
 */
function plannedOutput(line) {
  if (isUtility(line)) {
    const capacity = line.capT || 0;
    if (line.servedEMA === undefined || line.servedEMA === null) {
      return capacity;
    }
    return Math.min(capacity, Math.ceil(line.servedEMA - 1e-9));
  }
  return dayTarget(line);
}

/**
 * What a line will use today of each storable input it orders, by good and quality: each material at the qualities
 * this morning's sources give it (line.from, reserved for all its work today, capWork, scaled down if it means to make
 * less than it can: a line that can do only part of a unit today still needs the inputs for that part), and each other
 * storable input (oil) at its recipe's amount ÷ efficiency.
 *
 * @param {ProductionLine} line - the production line (its day planned)
 * @returns {Array<{good: string, quality: string|null, use: number, bought: boolean}>} today's use of each, in a
 *   fixed order, and whether it's bought today (from a seller, or the quality it would buy: a quality it holds and
 *   uses up without buying more isn't topped up)
 */
function plannedUse(line) {
  const recipe = recipeOf(line);
  const planned = plannedOutput(line);
  const uses = [];
  const material = materialOf(recipe);
  if (material && (line.capWork || 0) > 1e-9) {
    // making all it can, it works all its capacity (the part of a unit it won't finish today carries over, so it needs
    // the inputs for that too); making less, only its share
    let share = 1;
    if (planned < (line.capT || 0)) {
      share = planned / line.capWork;
    }
    for (const reservation of line.from || []) {
      let entry = uses.find(use => use.good === material && use.quality === reservation.quality);
      if (!entry) {
        entry = { good: material, quality: reservation.quality, use: 0, bought: false };
        uses.push(entry);
      }
      entry.use += reservation.amount * share;
      if (reservation.id !== 'stock' || (line.buyQualities || []).includes(reservation.quality)) {
        entry.bought = true;
      }
    }
  }
  for (const good in recipe.inputs) {
    if (isMaterial(good) || isUtilityGood(good) || !isStorable(good)) {
      continue;
    }
    uses.push({ good, quality: null, use: planned * recipe.inputs[good] * (line.inputScale ?? 1), bought: true });
  }
  return uses.filter(use => use.use > 1e-9);
}

/**
 * The sources a line can order a good of one quality from now, cheapest first: local lines making it at that quality
 * with room left in today's making (orderRoom), then (in price order) the outside world if it sells that quality,
 * leaving out any the line has replaced (unless that leaves none).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} buyer - the buying line
 * @param {string} good - e.g. 'produce'
 * @param {string|null} quality - e.g. 'standard'
 * @returns {Array<{id: string, supplier: ProductionLine|null, price: number}>} the sources
 */
function orderSources(town, buyer, good, quality) {
  const all = [];
  if (isMaterial(good)) {
    for (const supplier of linesMaking(town, good)) {
      if (supplier.quality !== quality || !(supplier.price > 0) || !(supplier.orderRoom > 0)) {
        continue;
      }
      all.push({ id: supplier.id, supplier, price: supplier.price });
    }
  }
  const worldPrice = importPrice(town, good, quality || undefined);
  if (worldPrice !== null && worldPrice !== undefined && Number.isFinite(worldPrice)) {
    all.push({ id: 'world', supplier: null, price: worldPrice });
  }
  all.sort((a, b) => a.price - b.price);
  const kept = all.filter(source => !hasReplaced(buyer, source.id));
  if (kept.length) {
    return kept;
  }
  return all;
}

/**
 * When a line would run out of an input without today's delivery: at today's planned pace through its opening hours,
 * from what it holds now; if what it holds covers the whole day, not until it opens tomorrow.
 *
 * @param {ProductionLine} line - the buying line
 * @param {number} held - units of the input it holds
 * @param {number} use - units it plans to use today
 * @param {number} midnight - the clock reading of the day's midnight
 * @returns {number} the clock reading
 */
function neededByFor(line, held, use, midnight) {
  const hours = openingHours(line);
  const openAt = midnight + hours.open;
  const closeAt = midnight + hours.close;
  if (held >= use - 1e-9) {
    return openAt + MINUTES_A_DAY;
  }
  return openAt + (held / use) * (closeAt - openAt);
}

/**
 * Places one order, pays for it, and (from the outside world) sends the van at once.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} buyer - the buying line
 * @param {{id: string, supplier: ProductionLine|null, price: number}} source - where from
 * @param {string} good - e.g. 'produce'
 * @param {string|null} quality - e.g. 'standard'
 * @param {number} units - whole units
 * @param {number} clock - now
 * @param {number} neededBy - when the buyer would run out without it
 * @returns {Delivery} the order
 */
function placeOrder(town, buyer, source, good, quality, units, clock, neededBy) {
  const deliveries = deliveriesOf(town);
  const id = 'v' + deliveries.nextId;
  deliveries.nextId++;
  let from = OUTSIDE_PLACE;
  let seller = 'world';
  if (source.supplier) {
    from = source.supplier.business.id;
    seller = source.supplier.id;
    sell(town, source.supplier, buyer.id, good, units, source.price, quality);
    source.supplier.orderRoom -= units;
  } else {
    trade(town, 'world', buyer.id, good, units, source.price, quality);
  }
  const delivery = {
    id, kind: 'supply', day: town.day, buyer: buyer.id, seller, from, to: buyer.business.id, good, quality, units,
    price: source.price, placedAt: clock, neededBy, status: 'waiting', sent: 0, refunded: 0, setOffAt: null,
    arriveAt: null, late: null, score: null,
  };
  if (!buyer.inputPrices) {
    buyer.inputPrices = {};
  }
  buyer.inputPrices[stockKey(good, quality)] = source.price;
  deliveries.orders.push(delivery);
  deliveries.byId[id] = delivery;
  if (!source.supplier) {
    sendVan(town, delivery, units, clock);
  }
  return delivery;
}

/**
 * Orders a good of one quality from its sources in turn, cheapest first, as far as each has room: first the units
 * today needs (whatever they cost), then a top-up as far as a budget allows; one order to each source used.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} buyer - the buying line
 * @param {string} good - e.g. 'produce'
 * @param {string|null} quality - e.g. 'standard'
 * @param {number} needUnits - whole units today needs
 * @param {number} topUpUnits - whole units more for its cover
 * @param {number} budget - the most to spend on the top-up ($)
 * @param {number} clock - now
 * @param {number} neededBy - when the buyer would run out without it
 * @returns {number} what the top-up cost ($)
 */
function orderFromSources(town, buyer, good, quality, needUnits, topUpUnits, budget, clock, neededBy) {
  let need = needUnits;
  let topUp = topUpUnits;
  let money = budget;
  for (const source of orderSources(town, buyer, good, quality)) {
    if (need <= 0 && topUp <= 0) {
      break;
    }
    let room = Infinity;
    if (source.supplier) {
      room = source.supplier.orderRoom;
    }
    const forNeed = Math.min(need, room);
    const affordable = Math.floor(Math.max(0, money) / source.price + 1e-9);
    const forTopUp = Math.min(topUp, room - forNeed, affordable);
    const take = forNeed + Math.max(0, forTopUp);
    if (take <= 0) {
      continue;
    }
    placeOrder(town, buyer, source, good, quality, take, clock, neededBy);
    need -= forNeed;
    topUp -= Math.max(0, forTopUp);
    money -= Math.max(0, forTopUp) * source.price;
  }
  return budget - money;
}

/**
 * The morning's orders, at the rollover, for every open line that uses a storable input: for each good and quality it
 * will use today (plannedUse), what today needs less what it holds (always ordered), plus a top-up towards its input
 * cover (coverDaysOf × today's use, at most its share of the storage cap), the top-up only as far as the business's
 * cash allows once today's needs are paid, keeping cover.keepCash in hand. Local sellers' room is what they hold plus
 * what they'll make today.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} lines - the open production lines, in order
 * @param {number} midnight - the clock reading of the day's midnight
 * @param {number} clock - now (the rollover)
 * @returns {void}
 */
export function placeOrders(town, lines, midnight, clock) {
  const heldAtStart = inputsHeld(town);
  for (const line of lines) {
    if (isMaterial(productOf(line))) {
      line.orderRoom = (line.capT || 0) + currentStock(line);
      line.shippedT = 0;
    }
    line.deliveryTroubleT = false;
    line.inputsHeldAtStart = heldAtStart.get(line.id) || {};
    line.plannedUseT = {};
  }
  for (const line of lines) {
    const uses = plannedUse(line);
    if (!uses.length) {
      continue;
    }
    const cover = coverDaysOf(line);
    const useByGood = {};
    for (const entry of uses) {
      useByGood[entry.good] = (useByGood[entry.good] || 0) + entry.use;
    }
    line.plannedUseT = useByGood;
    // what today needs is ordered first for every input, so a top-up never leaves today short
    const wanted = [];
    let needCost = 0;
    for (const entry of uses) {
      const held = unitsHeld(line.inputStock, entry.good, entry.quality);
      const capShare = storageCap(line.profile, entry.good) * entry.use / useByGood[entry.good];
      let target = 0;
      if (entry.bought) {
        target = Math.min(cover * entry.use, capShare);
      }
      const needUnits = Math.max(0, Math.ceil(entry.use - held - 1e-9));
      const wantUnits = Math.max(needUnits, Math.floor(entry.use + target - held + 1e-9));
      const neededBy = neededByFor(line, held, entry.use, midnight);
      const cheapest = orderSources(town, line, entry.good, entry.quality)[0];
      if (cheapest) {
        needCost += needUnits * cheapest.price;
      }
      wanted.push({ entry, needUnits, topUpUnits: wantUnits - needUnits, neededBy });
    }
    let budget = Math.max(0, line.cash - needCost - SETTINGS.deliveries.cover.keepCash);
    for (const want of wanted) {
      const topUpCost = orderFromSources(town, line, want.entry.good, want.entry.quality, want.needUnits,
        want.topUpUnits, budget, clock, want.neededBy);
      budget = Math.max(0, budget - topUpCost);
    }
  }
}

// ----- vans ----------------------------------------------------------------------------------------------------

/**
 * Loads a delivery's van and asks the traffic for it (through town.tripRequests: the clock passes it on).
 *
 * @param {Town} town - the simulation state
 * @param {Delivery} delivery - the delivery
 * @param {number} units - whole units it carries
 * @param {number} clock - when it sets off
 * @returns {void}
 */
function sendVan(town, delivery, units, clock) {
  delivery.sent = units;
  delivery.status = 'onTheWay';
  delivery.setOffAt = clock;
  if (!town.tripRequests) {
    town.tripRequests = [];
  }
  town.tripRequests.push({ van: delivery.id, from: delivery.from, to: delivery.to, leaveAt: clock });
}

/**
 * A seller pays back the part of an order it couldn't fill (it ran short by its closing time, or shut): the money
 * goes back to the buyer and comes off the seller's sales for the day.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} seller - the selling line
 * @param {Delivery} delivery - the order
 * @param {number} units - whole units to pay back
 * @returns {void}
 */
function refund(town, seller, delivery, units) {
  if (units <= 0) {
    return;
  }
  pay(town, seller.id, delivery.buyer, units * delivery.price, delivery.good);
  seller.servedT = (seller.servedT || 0) - units;
  seller.revT = (seller.revT || 0) - units * delivery.price;
  delivery.refunded = units;
}

/**
 * How many whole units a local seller has for its vans now: what it held this morning plus what it has made today,
 * less what its vans have taken.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} seller - the selling line
 * @returns {number} whole units
 */
function unitsForVans(town, seller) {
  let made = 0;
  if (makingToday(town, seller)) {
    made = seller.madeSoFar || 0;
  }
  return Math.max(0, currentStock(seller) + made - (seller.shippedT || 0));
}

/**
 * The orders waiting for their sellers to have the goods, by seller, each seller's in the order it fills them: the
 * one needed soonest first, then in the order placed.
 *
 * @param {Town} town - the simulation state
 * @returns {Map<string, Array<Delivery>>} seller line id → its waiting orders
 */
function waitingBySeller(town) {
  const bySeller = new Map();
  for (const delivery of deliveriesOf(town).orders) {
    if (delivery.status !== 'waiting') {
      continue;
    }
    let list = bySeller.get(delivery.seller);
    if (!list) {
      list = [];
      bySeller.set(delivery.seller, list);
    }
    list.push(delivery);
  }
  for (const list of bySeller.values()) {
    list.sort((a, b) => a.neededBy - b.neededBy || orderNumber(a) - orderNumber(b));
  }
  return bySeller;
}

/**
 * The number in a delivery's id, the order it was placed in.
 *
 * @param {Delivery} delivery - the delivery
 * @returns {number} e.g. 12 for 'v12'
 */
function orderNumber(delivery) {
  return Number(delivery.id.slice(1));
}

/**
 * Sends the vans that are ready, at a fast step (after lines have settled what they've made): each local seller fills
 * its waiting orders in turn while it has the goods for the next whole order; at or after its closing time (or once
 * it has shut for good) it sends each order what it has left and pays back the rest. Then any exporter that has shut
 * for the day loads its exports.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the fast step's moment
 * @returns {void}
 */
export function dispatchVans(town, clock) {
  for (const [sellerId, waiting] of waitingBySeller(town)) {
    const seller = town.byId[sellerId];
    if (!seller) {
      continue;
    }
    settleMaking(town, seller, clock);
    const finished = !makingToday(town, seller) || clock >= seller.closeAt;
    let available = unitsForVans(town, seller);
    for (const delivery of waiting) {
      if (available >= delivery.units) {
        seller.shippedT = (seller.shippedT || 0) + delivery.units;
        available -= delivery.units;
        sendVan(town, delivery, delivery.units, clock);
        continue;
      }
      if (!finished) {
        break;
      }
      // short: what it has goes, the rest is paid back
      const sent = Math.max(0, Math.floor(available + 1e-9));
      refund(town, seller, delivery, delivery.units - sent);
      available -= sent;
      if (sent > 0) {
        seller.shippedT = (seller.shippedT || 0) + sent;
        sendVan(town, delivery, sent, clock);
      } else {
        cancel(town, delivery, clock);
      }
    }
  }
  if (!town.today) {
    return;
  }
  for (const line of town.today.lines) {
    if (line.exportedDay !== town.day && makingToday(town, line) && clock >= line.closeAt) {
      shipExports(town, line, clock);
    }
  }
}

/**
 * An order nothing could be sent for: all paid back, and its buyer's figure for the seller takes a delivery of none.
 *
 * @param {Town} town - the simulation state
 * @param {Delivery} delivery - the order
 * @param {number} clock - now
 * @returns {void}
 */
function cancel(town, delivery, clock) {
  delivery.status = 'cancelled';
  delivery.sent = 0;
  delivery.arriveAt = clock;
  delivery.late = Math.max(0, clock - delivery.neededBy);
  const buyer = town.byId[delivery.buyer];
  if (buyer) {
    noteDelivery(buyer, delivery);
  }
}

/**
 * An exporter at closing (once its waiting orders are sent): what it holds and made today, less what its vans took,
 * goes abroad if exporting pays: paid for now at the world price, off its books, and its van drives it to the road out.
 * When exporting doesn't pay it keeps it (as stock, at the rollover).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - an exporting line (not a utility)
 * @param {number} clock - now
 * @returns {void}
 */
export function shipExports(town, line, clock) {
  if (isUtility(line) || !isExporter(line)) {
    return;
  }
  line.exportedDay = town.day;
  if (!line.exportPays) {
    return;
  }
  const good = productOf(line);
  let made = 0;
  if (makingToday(town, line)) {
    made = line.madeSoFar || 0;
  }
  const toWorld = Math.max(0, currentStock(line) + made - (line.servedT || 0));
  setUnits(line.outputStock, good, line.quality, 0);
  dropEmpty(line.outputStock);
  if (toWorld <= 0) {
    return;
  }
  const price = exportPrice(town, good, line.quality);
  sell(town, line, 'world', good, toWorld, price, line.quality);
  line.exportT = (line.exportT || 0) + toWorld;
  const deliveries = deliveriesOf(town);
  const id = 'v' + deliveries.nextId;
  deliveries.nextId++;
  const delivery = {
    id, kind: 'export', day: town.day, buyer: 'world', seller: line.id, from: line.business.id, to: OUTSIDE_PLACE, good,
    quality: line.quality, units: toWorld, price, placedAt: clock, neededBy: clock, status: 'waiting', sent: 0,
    refunded: 0, setOffAt: null, arriveAt: null, late: null, score: null,
  };
  deliveries.orders.push(delivery);
  deliveries.byId[id] = delivery;
  sendVan(town, delivery, toWorld, clock);
}

/**
 * What the traffic reports about vans: each VAN ARRIVED. An export is gone; an order's goods go into the buyer's input
 * stock, after its making is settled up to that minute (so it worked only with what it had until now), any stall it
 * ended goes on its record, and the delivery is scored (late after the buyer needed it; the share that came).
 *
 * @param {Town} town - the simulation state
 * @param {Array<TrafficEvent>} events - the traffic's events (those that aren't about vans are left alone)
 * @param {number} now - the minute
 * @returns {void}
 */
export function onVanEvents(town, events, now) {
  for (const event of events) {
    if (event.type !== 'vanArrived') {
      continue;
    }
    const delivery = deliveriesOf(town).byId[event.van];
    if (!delivery || delivery.status !== 'onTheWay') {
      continue;
    }
    delivery.status = 'arrived';
    delivery.arriveAt = event.minute;
    if (delivery.kind !== 'supply') {
      continue;
    }
    delivery.late = Math.max(0, event.minute - delivery.neededBy);
    const buyer = town.byId[delivery.buyer];
    if (!buyer) {
      continue;
    }
    settleMaking(town, buyer, event.minute);
    addUnits(buyer.inputStock, delivery.good, delivery.quality, delivery.sent);
    endStall(buyer, event.minute, delivery.id);
    noteDelivery(buyer, delivery);
  }
}

// ----- the end of the day --------------------------------------------------------------------------------------

/**
 * At the rollover, after the lines have finished making: any order still waiting is settled as at closing (what the
 * seller has goes, the rest is paid back), any exporter that didn't load at closing does now, and stalls still going
 * on run to closing.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} lines - the lines that made and sold today (still open)
 * @param {number} clock - the rollover's moment
 * @returns {void}
 */
export function finishDeliveries(town, lines, clock) {
  dispatchVans(town, clock);
  for (const line of lines) {
    if (line.exportedDay !== town.day) {
      shipExports(town, line, clock);
    }
    closeStall(line);
  }
}

/**
 * At the rollover, once the day's inputs are used (oil too): each line's input stock is kept within its storage caps
 * (the rest thrown away), the change in the value of the inputs it has paid for and not used (stockValueChangeT, on
 * the line and its business, for the day's profit), and each line that orders moves its input cover (up after a day
 * with a stall, or a late or short van; otherwise down a little).
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} lines - the lines that made and sold today (still open)
 * @returns {void}
 */
export function keepInputs(town, lines) {
  for (const line of lines) {
    for (const good of goodsHeld(line.inputStock)) {
      capInputStock(line, good);
    }
    dropEmpty(line.inputStock);
  }
  const heldNow = inputsHeld(town);
  for (const line of lines) {
    line.business.stockValueChangeT = 0;
  }
  for (const line of lines) {
    const before = line.inputsHeldAtStart || {};
    const after = heldNow.get(line.id) || {};
    const prices = line.inputPrices || {};
    let change = 0;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      change += ((after[key] || 0) - (before[key] || 0)) * (prices[key] || 0);
    }
    line.stockValueChangeT = change;
    line.business.stockValueChangeT += change;
    const stalled = (line.stallsT || []).length > 0;
    if (plannedUse(line).length || line.deliveryTroubleT || stalled) {
      coverAfterDay(line, Boolean(line.deliveryTroubleT) || stalled);
    }
  }
}

/**
 * What every line holds of the inputs it has paid for: its input stock plus what's still to come on its orders
 * (waiting for the seller, or on a van), by stock key.
 *
 * @param {Town} town - the simulation state
 * @returns {Map<string, Object<string, number>>} line id → stock key → units
 */
function inputsHeld(town) {
  const held = new Map();
  for (const line of productionLines(town)) {
    held.set(line.id, { ...line.inputStock });
  }
  for (const delivery of deliveriesOf(town).orders) {
    if (delivery.kind !== 'supply') {
      continue;
    }
    let units = 0;
    if (delivery.status === 'waiting') {
      units = delivery.units - delivery.refunded;
    } else if (delivery.status === 'onTheWay') {
      units = delivery.sent;
    }
    if (units <= 0) {
      continue;
    }
    let lineHeld = held.get(delivery.buyer);
    if (!lineHeld) {
      lineHeld = {};
      held.set(delivery.buyer, lineHeld);
    }
    const key = stockKey(delivery.good, delivery.quality);
    lineHeld[key] = (lineHeld[key] || 0) + units;
  }
  return held;
}

/**
 * At the start of a day, before the new orders: the deliveries finished on the day just closed are kept as the last
 * full day's (for the card), and only those still waiting or on their way carry on.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function startDeliveriesDay(town) {
  const deliveries = deliveriesOf(town);
  const carryOn = [];
  const finished = [];
  for (const delivery of deliveries.orders) {
    if (delivery.status === 'waiting' || delivery.status === 'onTheWay') {
      carryOn.push(delivery);
    } else {
      finished.push(delivery);
      delete deliveries.byId[delivery.id];
    }
  }
  deliveries.orders = carryOn;
  deliveries.lastDay = finished;
}

/**
 * A line's deliveries for the card: those it is waiting for or that are on their way to it, those it has had today,
 * and those it sent today (as a seller), each newest last.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {{coming: Array<Delivery>, received: Array<Delivery>, sent: Array<Delivery>}} them
 */
export function deliveriesFor(town, line) {
  const coming = [];
  const received = [];
  const sent = [];
  for (const delivery of deliveriesOf(town).orders) {
    if (delivery.buyer === line.id) {
      if (delivery.status === 'waiting' || delivery.status === 'onTheWay') {
        coming.push(delivery);
      } else {
        received.push(delivery);
      }
    }
    if (delivery.seller === line.id && delivery.status !== 'waiting') {
      sent.push(delivery);
    }
  }
  return { coming, received, sent };
}
