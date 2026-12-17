// day.js: The economy's day, in the pieces the clock (clock.js) runs at their times: the ROLLOVER closes one day
// (finishDay) and opens the next (startDay); the FAST STEP settles the visits that have come due and what lines have
// made so far (fastStep); and the slow layer makes the decisions (slowLayer). Making and selling are done by
// production lines (each business's lines, in business order); money paid out to owners is the business's.

import { LOCAL_MATERIALS, SETTINGS, UTILITIES, isExporter, isStorable, materialOf, productOf, recipeOf } from './core/config.js';
import { SHOP_GOODS } from './economy/needs.js';
import { updateWorld } from './economy/market.js';
import { updateCulture } from './town.js';
import {
  businesses, households, isOpen, isUtility, people, productionLines, residences, sellers, staffOf, townMoney,
} from './core/queries.js';
import { pay, ship, updateAverages } from './core/ledger.js';
import {
  buyRecipe, deliverMaterial, exportOutput, keepUnsold, noteExportPays, planCapacity, planProduction,
  planStockedProduction, reserveMaterial, settleUtilities, settleWholeUnits, billMeter, splitMeterBills,
} from './economy/production.js';
import { settleMaking, startMaking } from './economy/making.js';
import { settleVisitsBefore } from './economy/visits.js';
import { maintainHomes, renovations } from './economy/homes.js';
import { arrivals, finishHouseholdDay, householdDecisions, startHouseholdDay } from './economy/households.js';
import { setPrice } from './economy/pricing.js';
import { businessDecisions, openNewBusinesses } from './economy/business.js';
import { recordHistory } from './economy/history.js';

/**
 * The day being lived: town.today, from one rollover to the next.
 *
 * @typedef {object} EconomicDay
 * @property {number} day - the economic day (town.day)
 * @property {number} midnight - the clock reading of the midnight its minutes count from
 * @property {number} moneyBefore - the money held inside the town when it began (for the money check)
 * @property {Array<ProductionLine>} lines - the lines open at its start (only they make and sell today)
 * @property {Set<string>} openAtStart - the ids of the businesses open at its start
 * @property {Array<Household>} households - the households that planned their day at its start, in the day's order
 * @property {Array<Visit>} visits - the day's visits in order of time (visits.js)
 * @property {number} nextVisit - the first visit not yet settled
 */

/**
 * Opens a new day, the second half of the rollover: the day's counters start afresh, the outside world's prices move,
 * each line plans what it can make (output cap, staff × speed, inputs × yield) and shops plan how much to make, wages
 * are paid, exporters start, every line starts making through its hours, and each household (in a shuffled order)
 * pays its rent and utilities and plans its shopping, which is bought on visits through the day.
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
  updateCulture(town);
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

  // 4. households pay for shelter and utilities and plan their shopping (bought on visits through the day)
  const dayHouseholds = [...households(town)].sort(() => town.rng() - 0.5);
  for (const household of dayHouseholds) {
    startHouseholdDay(town, household);
  }

  town.today = {
    day: town.day,
    midnight,
    moneyBefore,
    lines: openLines,
    openAtStart: new Set(openBusinesses.map(business => business.id)),
    households: dayHouseholds,
    visits: [],
    nextVisit: 0,
  };
}

/**
 * The fast step: settles every visit that has come due (in order of time, each at its own minute), then what every
 * line has made up to now.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the step's moment, as a clock reading
 * @returns {void}
 */
export function fastStep(town, clock) {
  if (!town.today) {
    return;
  }
  settleVisitsBefore(town, clock);
  for (const line of town.today.lines) {
    settleMaking(town, line, clock);
  }
}

/**
 * Closes the day, the first half of the rollover: households' days are scored, lines finish what they made (stock
 * kept up to its cap, services' leftovers wasted, materials delivered, exports sent), buy the rest of their recipes
 * (power and water billed in whole units on each building's meter), part-made units carry over or are lost, homes are
 * kept up, profits go to owners and savings to banks, the day folds into the 30-day averages, the slow layer decides,
 * and a row of history is written with the day's money check.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function finishDay(town) {
  const today = town.today;
  // any visit left (none should be: every place shuts before the rollover)
  settleVisitsBefore(town, Infinity);
  for (const household of today.households) {
    if (!household.gone && household.basket && household.basket.day === today.day) {
      finishHouseholdDay(town, household);
    }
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

  // 8. fold today into the 30-day averages (a business that opened during the day starts its averages tomorrow),
  // then the slow layer decides
  for (const node of town.nodes) {
    if (node.kind === 'firm' && isOpen(node) && !today.openAtStart.has(node.id)) {
      continue;
    }
    updateAverages(town, node);
  }
  slowLayer(town);
  recordHistory(town, today.moneyBefore);
  town.today = null;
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
      const stock = line.stock || 0;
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

// Every decision has the same shape: a condition on smoothed numbers, often gated by a small daily chance
// so that agents don't all act on the same day. Each one is written to the actor's decision log with its reason.

/**
 * The day's decisions, in order: prices, then businesses (each line's wages, hiring and layoffs; closing), home
 * repairs, households (jobs, shops, homes, leaving), newcomers, and new businesses.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function slowLayer(town) {
  // prices: one rule for everyone who sells, each production line and rented home (and 30 days of history)
  for (const seller of sellers(town)) {
    setPrice(town, seller);
    if (!seller.ph) seller.ph = [];
    seller.ph.push(seller.price);
    if (seller.ph.length > 31) seller.ph.shift();
  }
  for (const business of businesses(town)) {
    businessDecisions(town, business);    // each line's wages, hiring and layoffs; the business closing
  }
  renovations(town);                  // owners fix up homes when it pays
  for (const household of households(town)) {
    householdDecisions(town, household);   // jobs, shops, homes, leaving
  }
  arrivals(town);                     // jobs pull people in
  openNewBusinesses(town);                  // full shops and missing qualities attract new businesses
}
