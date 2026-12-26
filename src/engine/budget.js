// budget.js: The town's money as it runs now (stage 5c): what the fund takes in and pays out a day at today's rates, what
// each of the player's levers brings, and where the fund is heading. The Budget page draws it.
//
// These are RUNNING figures, worked out from the town as it stands: the tax every standing building pays at today's rate,
// the upkeep of the roads, pylons, pipes and transformers there are, the town's operators at today's wages, and each
// public utility's takings and costs over its last whole day. What was spent once (projects, buy-backs) is left out: it
// says nothing about tomorrow. So a road built this minute counts at once, and the figures can differ from yesterday's
// (treasury.js treasuryYesterday).
//
// It sits above the engines, like build.js, because upkeep needs the map and the economy never reads it.

import { SETTINGS } from './core/config.js';
import { staffCount } from './core/queries.js';
import { lastFlows } from './economy/flows.js';
import { flowHours, transformers } from './economy/grid.js';
import { buildingValue, roadUpkeepPerDay, taxRate, townFund } from './economy/treasury.js';
import { isTownOwned, publicUtilityDay, townCharged, townPriceMode, townWorks } from './economy/town-works.js';
import { countPylons } from './world/coverage.js';
import { buildings } from './world/space.js';
import { countPipes } from './world/water-networks.js';
import { roadKindCounts } from './world/road-kinds.js';

/** The utilities the town can run, each with a price the player can set. */
export const TOWN_UTILITIES = ['power', 'water'];

/**
 * What the property tax is levied on: every standing building but the town's own, by what it is worth.
 *
 * @param {Town} town - the simulation state
 * @returns {{value: number, count: number, homes: number, homesValue: number, businesses: number,
 *   businessesValue: number}} their value in all ($) and how many; the homes (flats, not buildings) and what their
 *   buildings are worth; the businesses and what they are worth
 */
export function taxBase(town) {
  const base = { value: 0, count: 0, homes: 0, homesValue: 0, businesses: 0, businessesValue: 0 };
  for (const building of buildings(town)) {
    if (building.gone || !building.lot || isTownOwned(building)) {
      continue;
    }
    const value = buildingValue(building);
    base.value += value;
    base.count++;
    if (building.kind === 'residence') {
      base.homes += building.units.length;
      base.homesValue += value;
    } else {
      base.businesses++;
      base.businessesValue += value;
    }
  }
  return base;
}

/**
 * How much power or water the town's own works sold in the last 24 hours.
 *
 * @param {Array<Business>} works - the works
 * @returns {number} units
 */
function soldLastDay(works) {
  const flowsADay = 24 / flowHours();
  let sold = 0;
  for (const business of works) {
    for (const line of business.lines) {
      sold += lastFlows(line, flowsADay).sold;
    }
  }
  return sold;
}

/**
 * One of the town's utilities as the budget sees it.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {object|null} null with no town works making it; otherwise {good, works (how many), mode: 'market' or 'set',
 *   price ($ a unit now), sold (units over the last 24 hours), takings, costs ($ a day, over the last whole day),
 *   wholeDay (false: only today so far), breakEvenPrice ($ a unit that would cover its costs at the same sales, or null
 *   when it sells nothing)}
 */
export function utilityBudget(town, good) {
  const works = townWorks(town, good);
  if (!works.length) {
    return null;
  }
  let takings = 0;
  let costs = 0;
  let wholeDay = true;
  for (const business of works) {
    const day = publicUtilityDay(business);
    takings += day.takings;
    costs += day.costs;
    if (!day.wholeDay) {
      wholeDay = false;
    }
  }
  const sold = soldLastDay(works);
  let breakEvenPrice = null;
  if (sold > 0) {
    breakEvenPrice = costs / sold;
  }
  return {
    good, works: works.length, mode: townPriceMode(town, good), price: townCharged(town, good), sold, takings, costs,
    wholeDay, breakEvenPrice,
  };
}

/**
 * What the town's transformers cost a day: their upkeep, and their operators at today's wages.
 *
 * @param {Town} town - the simulation state
 * @returns {{upkeep: number, wages: number}} $ a day each
 */
function transformerCosts(town) {
  let upkeep = 0;
  let wages = 0;
  for (const transformer of transformers(town)) {
    upkeep += transformer.upkeep;
    for (const line of transformer.lines || []) {
      wages += staffCount(town, line) * line.wage;
    }
  }
  return { upkeep, wages };
}

/**
 * The town's budget as it runs now: money in and out a day, by what for, the net, and how long the fund lasts.
 *
 * @param {Town} town - the simulation state
 * @returns {object} the budget:
 *   fund: $ in the fund now;
 *   income, spending: [{key, amount}] $ a day, biggest first, only those above 0. Keys: 'property tax', 'power' and
 *     'water' (a utility's takings, or its costs), 'roads', 'pylons', 'pipes', 'transformers', 'operators';
 *   incomeTotal, spendingTotal, net: $ a day;
 *   daysLeft: days until the fund is empty at this rate, or null when it isn't falling (0 when it is empty already);
 *   tax: {rate, base (taxBase), breakEvenRate}: the rate that would make the net 0 (null with nothing to tax);
 *   utilities: {power, water}: utilityBudget for each;
 *   roads: {tiles, upkeep, valuePerTile, valueNeededPerTile}: road tiles, their upkeep a day, the taxed buildings' value
 *     for each tile of road, and the value whose tax at today's rate pays for one (null at a rate of 0)
 */
export function budgetNow(town) {
  const base = taxBase(town);
  const rate = taxRate(town);
  const counts = roadKindCounts(town.map);
  const roadUpkeep = roadUpkeepPerDay(counts);
  const transformerDay = transformerCosts(town);
  const utilities = {};
  const income = [{ key: 'property tax', amount: base.value * rate }];
  const spending = [
    { key: 'roads', amount: roadUpkeep },
    { key: 'pylons', amount: countPylons(town.map) * SETTINGS.grid.pylonUpkeepPerDay },
    { key: 'pipes', amount: countPipes(town.map) * SETTINGS.water.pipeUpkeepPerDay },
    { key: 'transformers', amount: transformerDay.upkeep },
    { key: 'operators', amount: transformerDay.wages },
  ];
  for (const good of TOWN_UTILITIES) {
    utilities[good] = utilityBudget(town, good);
    if (utilities[good]) {
      income.push({ key: good, amount: utilities[good].takings });
      spending.push({ key: good, amount: utilities[good].costs });
    }
  }
  const incomeTotal = totalOf(income);
  const spendingTotal = totalOf(spending);
  const net = incomeTotal - spendingTotal;
  const fund = townFund(town).cash;
  let tiles = 0;
  for (const type in counts.tiles) {
    tiles += counts.tiles[type];
  }
  let breakEvenRate = null;
  if (base.value > 0) {
    breakEvenRate = Math.max(0, rate - net / base.value);
  }
  return {
    fund, income: biggestFirst(income), spending: biggestFirst(spending), incomeTotal, spendingTotal, net,
    daysLeft: daysUntilEmpty(fund, net),
    tax: { rate, base, breakEvenRate },
    utilities,
    roads: {
      tiles, upkeep: roadUpkeep,
      valuePerTile: tiles > 0 ? base.value / tiles : 0,
      valueNeededPerTile: tiles > 0 && rate > 0 ? roadUpkeep / tiles / rate : null,
    },
  };
}

/**
 * How many days a fund lasts at a net a day.
 *
 * @param {number} fund - $ in it now
 * @param {number} net - $ a day (below 0: falling)
 * @returns {number|null} the days, 0 when it is empty already, or null when it isn't falling
 */
export function daysUntilEmpty(fund, net) {
  if (net >= 0) {
    return null;
  }
  return Math.max(0, fund / -net);
}

/**
 * The net a day if the player changed a lever, everything else as it is now (the same buildings, the same power and water
 * used): what a lever's preview shows.
 *
 * @param {object} budget - the budget now (budgetNow)
 * @param {{taxRate: (number|undefined), power: (number|undefined), water: (number|undefined)}} changes - a new tax rate
 *   (a share of value a day), and new prices for the town's power and water ($ a unit)
 * @returns {number} $ a day
 */
export function netIf(budget, changes) {
  let net = budget.net;
  if (changes.taxRate !== undefined) {
    net += budget.tax.base.value * (changes.taxRate - budget.tax.rate);
  }
  for (const good of TOWN_UTILITIES) {
    const utility = budget.utilities[good];
    if (utility && changes[good] !== undefined) {
      net += utility.sold * (changes[good] - utility.price);
    }
  }
  return net;
}

/**
 * The sum of a list of amounts.
 *
 * @param {Array<{amount: number}>} entries - the entries
 * @returns {number} $
 */
function totalOf(entries) {
  let total = 0;
  for (const entry of entries) {
    total += entry.amount;
  }
  return total;
}

/**
 * The entries above zero, the biggest first.
 *
 * @param {Array<{key: string, amount: number}>} entries - the entries
 * @returns {Array<{key: string, amount: number}>} the list
 */
function biggestFirst(entries) {
  return entries.filter(entry => entry.amount > 0).sort((a, b) => b.amount - a.amount);
}
