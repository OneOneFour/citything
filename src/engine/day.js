// day.js: The economy's day, in the pieces the clock (clock.js) runs at their times: the ROLLOVER closes one day
// (finishDay) and opens the next (startDay); the FAST STEP has the households due to plan their day plan it, wakes
// the people whose time to think has come (people.js) and settles what lines have made so far (fastStep); and the
// SLOW STEP runs each agent's daily decisions at its own minute, and the tendencies (slowStep). Making and selling are
// done by production lines (each business's lines, in business order); money paid out to owners is the business's.

import { hashText } from './core/util.js';
import { LOCAL_MATERIALS, SETTINGS, UTILITIES, isExporter, isStorable, materialOf, productOf, recipeOf } from './core/config.js';
import { SHOP_GOODS } from './economy/needs.js';
import { updateWorld } from './economy/market.js';
import { updateCulture } from './town.js';
import {
  businesses, households, isOpen, isUtility, people, productionLines, residences, staffOf, townMoney,
} from './core/queries.js';
import { pay, ship, updateAverages } from './core/ledger.js';
import {
  buyRecipe, currentStock, deliverMaterial, exportOutput, keepUnsold, noteExportPays, planCapacity, planProduction,
  planStockedProduction, reserveMaterial, settleUtilities, settleWholeUnits, billMeter,
  splitMeterBills,
} from './economy/production.js';
import { settleMaking, startMaking } from './economy/making.js';
import { morningPlanMinute, planDueHouseholds, wakeDuePeople } from './economy/people.js';
import { cookFromPantry, driftStockpile } from './economy/pantry.js';
import { maintainHomes, renovations } from './economy/homes.js';
import { arrivals, finishHouseholdDay, householdDecisions, startHouseholdDay } from './economy/households.js';
import { setPrice } from './economy/pricing.js';
import { businessDecisions, openNewBusinesses } from './economy/business.js';
import { recordHistory } from './economy/history.js';
import { handleEvents, notePriceSet } from './economy/events.js';

// minutes in a game day (clock.js has the same; this file can't import the clock, which imports it)
const MINUTES_A_DAY = 1440;

/**
 * The day being lived: town.today, from one rollover to the next.
 *
 * @typedef {object} EconomicDay
 * @property {number} day - the economic day (town.day)
 * @property {number} midnight - the clock reading of the midnight its minutes count from
 * @property {number} moneyBefore - the money held inside the town when it began (for the money check)
 * @property {Array<ProductionLine>} lines - the lines open at its start (only they make and sell today)
 * @property {Set<string>} openAtStart - the ids of the businesses open at its start
 * @property {Array<Household>} households - the households whose day started at the rollover, in the day's order
 * @property {Array<{at: number, household: string}>} plans - when each of them plans its shopping, in order of time
 * @property {number} nextPlan - the first of those not yet planned
 */

/**
 * Opens a new day, the second half of the rollover: the day's counters start afresh, the outside world's prices move,
 * each line plans what it can make (output cap, staff × speed, inputs × yield) and shops plan how much to make, wages
 * are paid, exporters start, every line starts making through its hours, and each household (in a shuffled order)
 * pays its rent and utilities; each will plan its shopping in the morning, at its own fast step (people.js).
 *
 * @param {Town} town - the simulation state
 * @param {number} midnight - the clock reading of the midnight the day's minutes count from
 * @returns {void}
 */
export function startDay(town, midnight) {
  town.day++;
  town.transfers = [];
  town.goods = [];
  town.worldToday = { in: {}, out: {} };
  const moneyBefore = townMoney(town);
  updateWorld(town);
  for (const good of UTILITIES) {
    town.svcDemandT[good] = 0;
  }
  const openBusinesses = businesses(town).filter(isOpen);
  const openLines = productionLines(town).filter(isOpen);
  resetDailyCounters([...openLines, ...residences(town)]);

  // 1. what each line can make today (output cap, staff × speed, inputs × yield), and its yield
  planToday(town, openLines);

  // 2. wages: the price of labour, each line paying its own staff its own wage (from the business's till), into each
  // worker's household's budget
  for (const line of openLines) {
    for (const person of staffOf(town, line)) {
      pay(town, line.id, person.household, line.wage, 'wages');
    }
  }

  // 3. lines that can export make all they can, if the outside price covers what a unit's inputs cost (otherwise they
  // make only what the town buys); those that use a local material take delivery of it first
  const exporters = openLines.filter(line => !isUtility(line) && isExporter(line));
  startExports(town, exporters);
  startMaking(town, openLines, midnight);

  // 4. households pay for shelter and utilities; each plans its shopping in the morning, at its own fast step
  const dayHouseholds = [...households(town)].sort(() => town.rng() - 0.5);
  const rolloverClock = midnight + SETTINGS.clock.rolloverAtHour * 60;
  const plans = [];
  dayHouseholds.forEach(function (household, order) {
    startHouseholdDay(town, household);
    plans.push({ at: morningPlanMinute(town, household, rolloverClock), household: household.id, order });
  });
  plans.sort((a, b) => a.at - b.at || a.order - b.order);

  town.today = {
    day: town.day,
    midnight,
    moneyBefore,
    lines: openLines,
    openAtStart: new Set(openBusinesses.map(business => business.id)),
    households: dayHouseholds,
    plans,
    nextPlan: 0,
    reviews: [],
    nextReview: 0,
    tendencies: [],
    nextTendency: 0,
  };
  town.today.reviews = slowReviewsFor(town, midnight);
  town.today.tendencies = tendenciesFor(town, midnight);
}

/**
 * The fast step: first the events queued since the last one are handled (events.js: only the agents each affects
 * review the decision it touches, in the order they happened); then the households due to plan their day plan it
 * (and their people think what to do), the people whose time to think has come think (buying what they set off for,
 * there and then), then what every line has made up to now is settled.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the step's moment, as a clock reading
 * @returns {void}
 */
export function fastStep(town, clock) {
  if (!town.today) {
    return;
  }
  handleEvents(town, clock);
  planDueHouseholds(town, clock);
  wakeDuePeople(town, clock);
  for (const line of town.today.lines) {
    settleMaking(town, line, clock);
  }
}

/**
 * Closes the day, the first half of the rollover: households' days are scored and tonight's home cooking leaves their
 * pantries, lines finish what they made (stock
 * kept up to its cap, services' leftovers wasted, materials delivered, exports sent), buy the rest of their recipes
 * (power and water billed in whole units on each building's meter), part-made units carry over or are lost, homes are
 * kept up, profits go to owners and savings to banks, the day folds into the 30-day averages, and a row of history is
 * written with the day's money check.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function finishDay(town) {
  const today = town.today;
  for (const household of today.households) {
    if (!household.gone && household.basket && household.basket.day === today.day) {
      finishHouseholdDay(town, household);
    }
  }
  for (const household of households(town)) {
    cookFromPantry(town, household);
  }
  const openLines = today.lines.filter(isOpen);
  for (const line of openLines) {
    settleMaking(town, line, Infinity);
  }
  const openBusinesses = [];
  for (const line of openLines) {
    if (!openBusinesses.includes(line.business)) {
      openBusinesses.push(line.business);
    }
  }

  // 5. lines that sell in town take delivery of the materials they actually used; then their suppliers know what they
  // sold. Exporters send whatever the town didn't buy to the outside world.
  const sellsInTown = openLines.filter(line => !isUtility(line) && !isExporter(line));
  const exporters = openLines.filter(line => !isUtility(line) && isExporter(line));
  finishMaking(town, sellsInTown, exporters);

  // 6. every line buys the rest of its recipe for what it made: utility units, and qualityless imports
  buyRestOfRecipes(town, openLines);
  for (const good of UTILITIES) {
    town.svcDemand[good] += (town.svcDemandT[good] - town.svcDemand[good]) / SETTINGS.utilities.demandSmoothingDays;
  }
  // what's left of each line's work: a storable good's unfinished unit carries over, a service's part-made unit is lost
  settleWholeUnits(openLines);
  maintainHomes(town);

  // 7. profits to owners; big savings to banks out of town
  payDividendsAndSavings(town, openBusinesses, households(town));

  // 8. fold today into the 30-day averages (a business that opened during the day starts its averages tomorrow)
  for (const node of town.nodes) {
    if (node.kind === 'firm' && isOpen(node) && !today.openAtStart.has(node.id)) {
      continue;
    }
    updateAverages(town, node);
  }
  recordHistory(town, today.moneyBefore);
  keepLastDay(today.lines);
  // the day's payments and shipments, for the card's ledgers (the next day starts them afresh)
  town.lastDayGoods = town.goods;
  town.lastDayTransfers = town.transfers;
  town.today = null;
}

// a line's figures for its day, kept at the rollover as its last full day (line.lastDay), since the next day starts
// them afresh: the card shows the last full day next to what's happened so far today
const LAST_DAY_FIELDS = [
  'made', 'servedT', 'unmetT', 'wasteT', 'partLostT', 'inputWasteT', 'exportT', 'revT', 'atCap', 'capT', 'capWork',
  'capPlan', 'staffCap', 'speed', 'eff', 'qualityF', 'inputScale', 'ingredientFactors', 'limitBy', 'from', 'inputs',
  'meterT', 'plan', 'onHand', 'cr', 'stockStart', 'targetStock', 'outputStock', 'exportPays',
  'exportInputs',
];

/**
 * Keeps each line's figures for the day just closed (line.lastDay), for the card.
 *
 * @param {Array<ProductionLine>} lines - the lines that made and sold today
 * @returns {void}
 */
function keepLastDay(lines) {
  for (const line of lines) {
    const kept = {};
    for (const field of LAST_DAY_FIELDS) {
      kept[field] = line[field];
    }
    // the output stock changes in place through the next day, so it is kept as a copy; and the quality it was made at
    // (a line's quality is its business's, which can change)
    kept.outputStock = { ...(line.outputStock || {}) };
    kept.madeQuality = line.quality;
    line.lastDay = kept;
  }
}

/**
 * Starts today's counters (served, exported, unmet, wasted, capacity, made, revenue, inputs...) afresh on each seller,
 * and a production line's power and water meters (its own share and its building's).
 *
 * @param {Array<ProductionLine|Home>} sellers - open businesses' production lines, and homes
 * @returns {void}
 */
function resetDailyCounters(sellers) {
  for (const seller of sellers) {
    if (seller.business) {
      seller.business.meterT = {};
      seller.meterT = {};
    }
    seller.servedT = 0;
    seller.exportT = 0;
    seller.unmetT = 0;
    seller.wasteT = 0;
    seller.inputWasteT = {};
    seller.capT = 0;
    seller.made = 0;
    seller.revT = 0;
    seller.inputs = {};
    seller.atCap = true;
  }
}

/**
 * Phase 1: workers turn up (a worker-day of labour from each person with a job at an open business, drawn as coming
 * from their household), utilities are settled together, every other line plans its capacity, local materials are
 * reserved, and shops' and restaurants' lines plan how much to make.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} openLines - the open businesses' production lines
 * @returns {void}
 */
function planToday(town, openLines) {
  for (const person of people(town)) {
    if (person.job && isOpen(town.byId[person.job])) {
      ship(town, person.household, person.job, 'labour', 1, null);
    }
  }
  settleUtilities(town);
  for (const line of openLines) {
    if (!isUtility(line)) planCapacity(town, line);
  }
  for (const good in LOCAL_MATERIALS) {
    reserveMaterial(town, good);
  }
  for (const line of openLines) {
    if (!SHOP_GOODS.includes(productOf(line))) continue;
    if (isStorable(productOf(line))) {
      planStockedProduction(line);
    } else {
      planProduction(town, line);
    }
  }
}

/**
 * Phase 3: each exporting line checks whether exporting pays; those that use a local material make all they can (or
 * nothing, if exporting doesn't pay) and take delivery of the material for it.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} exporters - open lines (not utilities) that can export
 * @returns {void}
 */
function startExports(town, exporters) {
  for (const line of exporters) {
    noteExportPays(town, line);
  }
  for (const line of exporters) {
    if (materialOf(recipeOf(line))) {
      if (line.exportPays) {
        line.made = line.capT;
      } else {
        line.made = 0;
      }
      deliverMaterial(town, line, line.made);
    }
  }
}

/**
 * Phase 5: what each line that sells in town made (shops made their plan; others made what they sold), with delivery
 * of the material used. What a shop didn't sell is kept as stock if it's storable (up to its cap), otherwise wasted.
 * Then exporters send what the town didn't buy abroad (or, when exporting doesn't pay, keep it).
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} sellsInTown - open lines (not utilities) that can't export
 * @param {Array<ProductionLine>} exporters - open lines (not utilities) that can export
 * @returns {void}
 */
function finishMaking(town, sellsInTown, exporters) {
  for (const line of sellsInTown) {
    if (materialOf(recipeOf(line))) {
      if (SHOP_GOODS.includes(productOf(line))) {
        line.made = line.plan;
      } else {
        line.made = line.servedT;
      }
      // what's left: a storable good is kept up to the cap; a service's leftovers are thrown away at closing
      keepUnsold(line, (line.onHand ?? line.made) - line.servedT);
      deliverMaterial(town, line, line.made);
    }
  }
  for (const line of sellsInTown) {
    if (!materialOf(recipeOf(line))) line.made = line.servedT;
  }
  for (const line of exporters) {
    if (line.exportPays) {
      exportOutput(town, line, line.capT);
    } else {
      // exporting doesn't pay: it sells from its stock first and makes only the rest of what the town bought
      const stock = currentStock(line);
      const made = Math.min(line.capT, Math.max(0, Math.ceil((line.servedT || 0) - 1e-9) - stock));
      line.made = made;
      keepUnsold(line, stock + made - (line.servedT || 0));
    }
  }
}

/**
 * Phase 6: every line buys the rest of its recipe for what it made: its power and water go on its building's meter,
 * billed in whole units once the day's use is known (rounded up once per building) and split between its lines by
 * use. Utilities made what they sold; a utility that can export (e.g. spare power) sells what it has left abroad when
 * that pays, and uses the inputs for that too.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} openLines - the open businesses' production lines
 * @returns {void}
 */
function buyRestOfRecipes(town, openLines) {
  const openBusinesses = [];
  for (const line of openLines) {
    if (!openBusinesses.includes(line.business)) {
      openBusinesses.push(line.business);
    }
  }
  for (const line of openLines) {
    if (!isUtility(line)) buyRecipe(town, line, line.made || 0);
  }
  // each building's meter, rounded up once: the businesses that aren't utilities first, so the utilities know what
  // they sold
  for (const business of openBusinesses) {
    if (!business.lines.some(isUtility)) {
      billMeter(town, business);
    }
  }
  for (const line of openLines) {
    if (isUtility(line)) {
      line.made = line.servedT;
      buyRecipe(town, line, line.made);
      billMeter(town, line.business);
    }
  }
  for (const line of openLines) {
    if (isUtility(line) && isExporter(line)) {
      noteExportPays(town, line);
      if (line.exportPays && line.left > 1e-6) {
        const spare = line.left;
        line.left = 0;
        exportOutput(town, line, line.servedT + spare);
        buyRecipe(town, line, spare);
        billMeter(town, line.business);
      }
    }
  }
  for (const business of openBusinesses) {
    splitMeterBills(business);
  }
}

/**
 * Phase 7: businesses pay a share of their cash above a buffer to their owners, and households bank a share of their
 * cash above a threshold out of town.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Business>} openBusinesses - the open businesses
 * @param {Array<Household>} allHouseholds - the town's households
 * @returns {void}
 */
function payDividendsAndSavings(town, openBusinesses, allHouseholds) {
  const dividends = SETTINGS.dividends;
  const savings = SETTINGS.savings;
  for (const business of openBusinesses) {
    if (business.owner && business.cash > dividends.buffer) {
      pay(town, business.id, business.owner, (business.cash - dividends.buffer) * dividends.share, 'dividends');
    }
  }
  for (const household of allHouseholds) {
    if (household.cash > savings.bankAbove) {
      const amount = (household.cash - savings.bankAbove) * savings.bankShare;
      const banked = pay(town, household.id, 'world', amount, 'savings');
      household.bank = (household.bank || 0) + banked;
    }
  }
}

// THE SLOW ECONOMY. Every decision has the same shape: a condition on smoothed numbers (the 30-day averages, and the
// last full day's totals), often gated by a small daily chance so that agents don't all act on the same day. Each one
// is written to the actor's decision log with its reason. Each household, business and rented home decides once a day
// at its own minute (slowMinuteOf, from its id), spread over the day so nothing stops for one big settle, and the
// town has a minute of its own for what belongs to nobody in particular (newcomers, new businesses, repairs). Nothing
// is decided on a town's first day: there is no full day to read yet.

// the id the town's own review and tendency are scheduled by
const TOWN_AGENT = 'town';

/**
 * The minute of the day (from midnight) an agent makes its slow decisions: fixed for its id, and spread over the day.
 *
 * @param {string} id - the agent's id (a household's, business's or home's, or 'town')
 * @returns {number} a whole minute, 0 to 1439
 */
export function slowMinuteOf(id) {
  return hashText(id) % MINUTES_A_DAY;
}

/**
 * An agent's slot for its tendencies (about weekly): which day of the cycle (from its id) and at what minute.
 *
 * @param {string} id - the agent's id
 * @returns {{day: number, minute: number}} its day of the cycle (0 to tendenciesEveryDays − 1) and minute of that day
 */
export function tendencySlotOf(id) {
  const every = Math.max(1, SETTINGS.clock.tendenciesEveryDays);
  return { day: hashText('tendencies|' + id) % every, minute: hashText('tendency minute|' + id) % MINUTES_A_DAY };
}

/**
 * When a minute of the day falls within the economic day that began at a midnight: the economic day runs from its
 * rollover to the next, so a minute before the rollover hour falls on the next calendar day.
 *
 * @param {number} midnight - the clock reading of the day's midnight
 * @param {number} minute - a minute of the day, 0 to 1439
 * @returns {number} the clock reading
 */
function clockInDay(midnight, minute) {
  const rollover = SETTINGS.clock.rolloverAtHour * 60;
  if (minute >= rollover) {
    return midnight + minute;
  }
  return midnight + MINUTES_A_DAY + minute;
}

/**
 * The day's slow reviews, in order of time (ties: the town first, then in the order the town's nodes were made): the
 * town's own, each business (open or closed but not gone), each rented home and each household. Agents who appear
 * during the day wait for tomorrow's list. Empty on a town's first day.
 *
 * @param {Town} town - the simulation state
 * @param {number} midnight - the clock reading of the day's midnight
 * @returns {Array<{at: number, id: string, order: number}>} the reviews
 */
function slowReviewsFor(town, midnight) {
  const reviews = [];
  if (town.day <= 1) {
    return reviews;
  }
  reviews.push({ at: clockInDay(midnight, slowMinuteOf(TOWN_AGENT)), id: TOWN_AGENT, order: -1 });
  town.nodes.forEach(function (node, order) {
    if (node.gone) return;
    const isBusiness = node.kind === 'firm';
    const isRental = node.kind === 'residence' && node.tenure === 'rent';
    if (isBusiness || isRental || node.kind === 'household') {
      reviews.push({ at: clockInDay(midnight, slowMinuteOf(node.id)), id: node.id, order });
    }
  });
  reviews.sort((a, b) => a.at - b.at || a.order - b.order);
  return reviews;
}

/**
 * The day's tendencies, in order of time (ties: the town first, then in the order the town's nodes were made): each
 * agent whose day of the cycle it is (tendencySlotOf): the outside culture's drift (the town's), and each person's own
 * slow drift (step 2c-4a: their stockpiling preference, driftStockpile).
 *
 * @param {Town} town - the simulation state
 * @param {number} midnight - the clock reading of the day's midnight
 * @returns {Array<{at: number, id: string, order: number}>} the tendencies due today
 */
function tendenciesFor(town, midnight) {
  const every = Math.max(1, SETTINGS.clock.tendenciesEveryDays);
  const due = [];
  const slot = tendencySlotOf(TOWN_AGENT);
  if (town.day % every === slot.day) {
    due.push({ at: clockInDay(midnight, slot.minute), id: TOWN_AGENT, order: -1 });
  }
  town.nodes.forEach(function (node, order) {
    if (node.kind !== 'person' || node.gone) {
      return;
    }
    const personSlot = tendencySlotOf(node.id);
    if (town.day % every === personSlot.day) {
      due.push({ at: clockInDay(midnight, personSlot.minute), id: node.id, order });
    }
  });
  due.sort((a, b) => a.at - b.at || a.order - b.order);
  return due;
}

/**
 * Runs the slow reviews and tendencies due by a minute, in order.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the minute, as a clock reading
 * @returns {void}
 */
export function slowStep(town, clock) {
  const today = town.today;
  if (!today) {
    return;
  }
  while (today.nextReview < today.reviews.length && today.reviews[today.nextReview].at <= clock) {
    const review = today.reviews[today.nextReview];
    today.nextReview++;
    slowReview(town, review.id);
  }
  while (today.nextTendency < today.tendencies.length && today.tendencies[today.nextTendency].at <= clock) {
    const tendency = today.tendencies[today.nextTendency];
    today.nextTendency++;
    tendencyOf(town, tendency.id);
  }
}

/**
 * One agent's tendency (about weekly): the town's is the outside culture's drift, a whole cycle's worth at once; a
 * person's is their stockpiling preference drifting back down after a week without a shortage (driftStockpile).
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the agent's id, or 'town'
 * @returns {void}
 */
function tendencyOf(town, id) {
  if (id === TOWN_AGENT) {
    updateCulture(town, Math.max(1, SETTINGS.clock.tendenciesEveryDays));
    return;
  }
  const node = town.byId[id];
  if (node && !node.gone && node.kind === 'person') {
    driftStockpile(town, node);
  }
}

/**
 * One agent's slow decisions for the day:
 *   - a business: each open line sets its price (and keeps 30 days of price history), then its wages, hiring and
 *     layoffs, and the business closing (businessDecisions);
 *   - a rented home: its rent (the same pricing rule);
 *   - a household: jobs, shops, homes, leaving (householdDecisions);
 *   - the town: owners fix up homes (renovations), jobs pull people in (arrivals), and full shops and missing
 *     qualities attract new businesses (openNewBusinesses).
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the agent's id, or 'town'
 * @returns {void}
 */
function slowReview(town, id) {
  if (id === TOWN_AGENT) {
    renovations(town);
    arrivals(town);
    openNewBusinesses(town);
    return;
  }
  const node = town.byId[id];
  if (!node || node.gone) {
    return;
  }
  if (node.kind === 'firm') {
    if (isOpen(node)) {
      for (const line of node.lines) {
        setDailyPrice(town, line);
      }
    }
    businessDecisions(town, node);
  } else if (node.kind === 'residence') {
    if (node.tenure === 'rent') {
      setDailyPrice(town, node);
    }
  } else if (node.kind === 'household') {
    householdDecisions(town, node);
  }
}

/**
 * A seller's price for the day (one rule for everyone who sells: each production line and rented home), and its last
 * 31 days of prices. A line households shop at then queues a priceSet event, so its regulars can see how far its price
 * has moved since they chose it (events.js).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|Home} seller - the seller
 * @returns {void}
 */
function setDailyPrice(town, seller) {
  setPrice(town, seller);
  if (!seller.ph) seller.ph = [];
  seller.ph.push(seller.price);
  if (seller.ph.length > 31) seller.ph.shift();
  if (seller.business && SHOP_GOODS.includes(productOf(seller))) {
    notePriceSet(town, seller);
  }
}
