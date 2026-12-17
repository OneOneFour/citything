// day.js: One day: step() runs the day's phases in order, then slowLayer() makes the decisions.

import { FOOD_SECTORS, LOCAL_MATERIALS, SERVICES, SETTINGS, isExporter, materialOf, recipeOf } from './config.js';
import { updateWorld } from './world.js';
import { updateCulture } from './town.js';
import { businesses, households, isOpen, isService, residences, sellers, staffOf, townMoney } from './queries.js';
import { pay, ship, updateAverages } from './ledger.js';
import {
  buyRecipe, deliverMaterial, exportOutput, noteExportPays, planCapacity, planProduction, reserveMaterial,
  settleUtilities,
} from './production.js';
import { maintainHomes, renovations } from './homes.js';
import { arrivals, householdDay, householdDecisions } from './households.js';
import { setPrice } from './pricing.js';
import { businessDecisions, openNewBusinesses } from './business.js';
import { recordHistory } from './history.js';

/**
 * Runs one day of the town: the day's phases in order (planning, wages, making, shopping, deliveries, exports, inputs,
 * upkeep, dividends and savings), then the slow layer's decisions, then a row of history.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function step(town) {
  town.day++;
  town.transfers = [];
  town.goods = [];
  town.worldToday = { in: {}, out: {} };
  const moneyBefore = townMoney(town);
  updateWorld(town);
  updateCulture(town);
  for (const good of SERVICES) {
    town.svcDemandT[good] = 0;
  }
  const allHouseholds = households(town);
  const openBusinesses = businesses(town).filter(isOpen);
  resetDailyCounters([...openBusinesses, ...residences(town)]);

  // 1. what each producer can make today (size, staff × speed, inputs × yield), and its yield
  planToday(town, allHouseholds, openBusinesses);

  // 2. wages: the price of labour
  for (const business of openBusinesses) {
    for (const household of staffOf(town, business)) {
      pay(town, business.id, household.id, business.wage, 'wages');
    }
  }

  // 3. businesses that can export make all they can, if the outside price covers what a unit's inputs cost (otherwise
  // they make only what the town buys); those that use a local material take delivery of it first
  const exporters = openBusinesses.filter(business => !isService(business) && isExporter(business));
  startExports(town, exporters);

  // 4. households buy shelter, services and food; shops sell up to their capacity
  const room = {};
  for (const business of openBusinesses) {
    if (FOOD_SECTORS.includes(business.sector)) room[business.id] = business.plan;
  }
  const shuffled = [...allHouseholds].sort(() => town.rng() - 0.5);
  for (const household of shuffled) {
    householdDay(town, household, room);
  }

  // 5. businesses that sell in town take delivery of the materials they actually used; then their suppliers know what
  // they sold. Exporters send whatever the town didn't buy to the outside world.
  const sellsInTown = openBusinesses.filter(business => !isService(business) && !isExporter(business));
  finishMaking(town, sellsInTown, exporters);

  // 6. every producer buys the rest of its recipe for what it made: utility units, and qualityless imports
  buyRestOfRecipes(town, openBusinesses);
  for (const good of SERVICES) {
    town.svcDemand[good] += (town.svcDemandT[good] - town.svcDemand[good]) / SETTINGS.utilities.demandSmoothingDays;
  }
  maintainHomes(town);

  // 7. profits to owners; big savings to banks out of town
  payDividendsAndSavings(town, openBusinesses, allHouseholds);

  // 8. fold today into the 30-day averages, then the slow layer decides
  for (const node of town.nodes) {
    updateAverages(town, node);
  }
  slowLayer(town);
  recordHistory(town, moneyBefore);
}

/**
 * Starts today's counters (served, exported, unmet, wasted, capacity, made, revenue, inputs...) afresh on each node.
 *
 * @param {Array<Business|Home>} nodes - open businesses and homes
 * @returns {void}
 */
function resetDailyCounters(nodes) {
  for (const node of nodes) {
    node.servedT = 0;
    node.exportT = 0;
    node.unmetT = 0;
    node.wasteT = 0;
    node.capT = 0;
    node.made = 0;
    node.revT = 0;
    node.inputs = {};
    node.atCap = true;
    node.secondaryY = node.secondaryT || 0;
    node.secondaryT = 0;
  }
}

/**
 * Phase 1: workers turn up, utilities are settled together, every other producer plans its capacity, local materials
 * are reserved, and shops and restaurants plan how much to make.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Household>} allHouseholds - the town's households
 * @param {Array<Business>} openBusinesses - the open businesses
 * @returns {void}
 */
function planToday(town, allHouseholds, openBusinesses) {
  for (const household of allHouseholds) {
    if (household.job && isOpen(town.byId[household.job])) {
      ship(town, household.id, household.job, 'labour', 1, null);
    }
  }
  settleUtilities(town);
  for (const business of openBusinesses) {
    if (!isService(business)) planCapacity(town, business);
  }
  for (const good in LOCAL_MATERIALS) {
    reserveMaterial(town, good);
  }
  for (const business of openBusinesses) {
    if (FOOD_SECTORS.includes(business.sector)) planProduction(town, business);
  }
}

/**
 * Phase 3: each exporter checks whether exporting pays; those that use a local material make all they can (or nothing,
 * if exporting doesn't pay) and take delivery of the material for it.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Business>} exporters - open businesses (not utilities) that can export
 * @returns {void}
 */
function startExports(town, exporters) {
  for (const business of exporters) {
    noteExportPays(town, business);
  }
  for (const business of exporters) {
    if (materialOf(recipeOf(business))) {
      if (business.exportPays) {
        business.made = business.capT;
      } else {
        business.made = 0;
      }
      deliverMaterial(town, business, business.made);
    }
  }
}

/**
 * Phase 5: what each business that sells in town made (shops made their plan, and what didn't sell is wasted; others
 * made what they sold), with delivery of the material used; then exporters send what the town didn't buy abroad.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Business>} sellsInTown - open businesses (not utilities) that can't export
 * @param {Array<Business>} exporters - open businesses (not utilities) that can export
 * @returns {void}
 */
function finishMaking(town, sellsInTown, exporters) {
  for (const business of sellsInTown) {
    if (materialOf(recipeOf(business))) {
      if (FOOD_SECTORS.includes(business.sector)) {
        business.made = business.plan;
      } else {
        business.made = business.servedT;
      }
      business.wasteT = Math.max(0, business.made - business.servedT);
      deliverMaterial(town, business, business.made);
    }
  }
  for (const business of sellsInTown) {
    if (!materialOf(recipeOf(business))) business.made = business.servedT;
  }
  for (const business of exporters) {
    let made;
    if (business.exportPays) {
      made = business.capT;
    } else {
      made = Math.min(business.capT, business.servedT || 0);
    }
    exportOutput(town, business, made);
  }
}

/**
 * Phase 6: every producer buys the rest of its recipe for what it made. Utilities made what they sold; a utility that
 * can export (e.g. spare power) sells what it has left abroad when that pays, and buys the inputs for that too.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Business>} openBusinesses - the open businesses
 * @returns {void}
 */
function buyRestOfRecipes(town, openBusinesses) {
  for (const business of openBusinesses) {
    if (!isService(business)) buyRecipe(town, business, business.made || 0);
  }
  for (const business of openBusinesses) {
    if (isService(business)) {
      business.made = business.servedT;
      buyRecipe(town, business, business.made);
    }
  }
  for (const business of openBusinesses) {
    if (isService(business) && isExporter(business)) {
      noteExportPays(town, business);
      if (business.exportPays && business.left > 1e-6) {
        const spare = business.left;
        business.left = 0;
        exportOutput(town, business, business.servedT + spare);
        buyRecipe(town, business, spare);
      }
    }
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
 * The day's decisions, in order: prices, then businesses (wages, hiring, layoffs, closing), home repairs, households
 * (jobs, shops, homes, leaving), newcomers, and new businesses.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function slowLayer(town) {
  // prices: one rule for everyone who sells (and 30 days of history)
  for (const seller of sellers(town)) {
    setPrice(town, seller);
    if (!seller.ph) seller.ph = [];
    seller.ph.push(seller.price);
    if (seller.ph.length > 31) seller.ph.shift();
  }
  for (const business of businesses(town)) {
    businessDecisions(town, business);    // wages, hiring, layoffs, closing
  }
  renovations(town);                  // owners fix up homes when it pays
  for (const household of households(town)) {
    householdDecisions(town, household);   // jobs, shops, homes, leaving
  }
  arrivals(town);                     // jobs pull people in
  openNewBusinesses(town);                  // full shops and missing qualities attract new businesses
}
