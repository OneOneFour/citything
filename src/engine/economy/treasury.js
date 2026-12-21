// treasury.js: The town's one fund (stage 3). The town is a node of its own (id 'town', kind 'town') with cash, so the
// money check covers it like everyone else. Money comes in as PROPERTY TAX and goes out on roads:
//   - property tax: at each building's own review (a home building's, or a business's), its owner pays the tax rate ×
//     the building's value (its building file's "value", by the quality it was built to or makes; no wear), a day's
//     worth spread over the check-ins, occupied or empty. An outside owner of a home building pays from that building's
//     own balance, which may go below zero (the tax is always paid; the building then gets no repairs until rent
//     brings its balance back up). A landlord's rent base includes the tax (pricing.js unitCost).
//   - road upkeep: every road tile costs treasury.roadUpkeepPerTilePerDay, paid at the town's review to the outside
//     world. The economy never reads the map, so round.js hands over the count of road tiles.
//   - building roads and demolishing are paid when a draft is committed (build.js).
// The player sets the tax rate. A fund below zero can't commit a draft; nothing else stops.

import { reviewTransformers } from './grid.js';
import { BUSINESS_TYPES, HOME_TYPES, SETTINGS } from '../core/config.js';
import { TOWN_FUND_ID, pay, spend, updateAverages } from '../core/ledger.js';
import { decide, log } from '../core/queries.js';
import { dayShare } from '../core/time.js';
import { publicUtilitiesDay } from './town-water.js';

// the town's own id (its fund) is kept with pay() in ledger.js, which moves a public utility's money in and out of it
export { TOWN_FUND_ID };

/**
 * The treasury's settings (settings.jsonc treasury).
 *
 * @returns {object} the settings
 */
function treasurySettings() {
  return SETTINGS.treasury;
}

/**
 * Adds the town's fund to a new town: a node with the starting money, and the town's treasury record (the tax rate
 * the player sets, and what the fund was owed and paid). Called once, by createTown.
 *
 * @param {Town} town - the simulation state
 * @returns {Entity} the fund's node
 */
export function addTownFund(town) {
  const settings = treasurySettings();
  town.treasury = { taxRatePerDay: settings.taxRatePerDay, roadTiles: 0, wentBelowZeroRound: null };
  return town.add({
    id: TOWN_FUND_ID, kind: 'town', name: 'Town fund', emoji: '🏛️', x: 0.93, y: 0.9, cash: settings.startingFund,
  });
}

/**
 * The town's fund node.
 *
 * @param {Town} town - the simulation state
 * @returns {Entity} the node (its cash is the fund)
 */
export function townFund(town) {
  return town.byId[TOWN_FUND_ID];
}

/**
 * What a building is worth: its building file's "value" at the quality it was built to (a home) or makes (a business;
 * a plain amount for power and water). No wear.
 *
 * @param {Business|Home} building - a business or home building
 * @returns {number} $
 */
export function buildingValue(building) {
  if (building.kind === 'residence') {
    return HOME_TYPES[building.homeType].value[building.built || building.quality];
  }
  const value = BUSINESS_TYPES[building.type].value;
  if (typeof value === 'number') {
    return value;
  }
  return value[building.quality];
}

/**
 * The property tax rate the player has set: a share of a building's value, a day.
 *
 * @param {Town} town - the simulation state
 * @returns {number} e.g. 0.001 for 0.1% a day
 */
export function taxRate(town) {
  return town.treasury.taxRatePerDay;
}

/**
 * The player sets the property tax rate. It applies from each building's next review.
 *
 * @param {Town} town - the simulation state
 * @param {number} ratePerDay - a share of value a day, 0 or more (e.g. 0.001 for 0.1%)
 * @returns {void}
 */
export function setTaxRate(town, ratePerDay) {
  if (!(ratePerDay >= 0)) {
    throw new Error(`A tax rate must be 0 or more, not ${ratePerDay}`);
  }
  const before = town.treasury.taxRatePerDay;
  town.treasury.taxRatePerDay = ratePerDay;
  if (before !== ratePerDay) {
    log(town, `Property tax set to ${percentText(ratePerDay)} of value a day.`, 'note');
  }
}

/**
 * A rate as a percentage for the page and the news: 0.001 is "0.1%".
 *
 * @param {number} rate - a share
 * @returns {string} the text
 */
export function percentText(rate) {
  return `${Number((rate * 100).toFixed(3))}%`;
}

/**
 * A building's property tax for a day: the tax rate × its value.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} building - a business or home building
 * @returns {number} $ a day
 */
export function propertyTaxPerDay(town, building) {
  return taxRate(town) * buildingValue(building);
}

/**
 * A building's owner pays its property tax for the check-in (a day's tax × the check-in's share of the day), at the
 * building's own review. A business pays from its till. A home building's owner pays: a household in town from its
 * cash and savings (always paid), the outside world from the building's own balance (which may go below zero), and a
 * building with no owner, or one the town owns, pays nothing.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} building - a business or home building
 * @returns {number} the tax paid, in $
 */
export function payPropertyTax(town, building) {
  const tax = propertyTaxPerDay(town, building) * dayShare();
  // a business the town owns pays no tax: the town would pay itself (stage 3d)
  if (!(tax > 0) || building.owner === TOWN_FUND_ID) {
    building.taxT = 0;
    return 0;
  }
  if (building.kind === 'firm') {
    pay(town, building.id, TOWN_FUND_ID, tax, 'property tax');
    building.taxT = tax;
    return tax;
  }
  const owner = building.landlord && town.byId[building.landlord];
  if (!owner || owner.gone) {
    building.taxT = 0;
    return 0;
  }
  if (owner.kind === 'world') {
    building.balance = (building.balance || 0) - tax;
    pay(town, 'world', TOWN_FUND_ID, tax, 'property tax');
  } else {
    spend(town, owner, TOWN_FUND_ID, tax, 'property tax');
  }
  building.taxT = tax;
  return tax;
}

/**
 * A day's road upkeep for some road tiles: each tile at its type's upkeep (treasury.roadUpkeepPerTilePerDay for a
 * street, roadTypes for the others), and each junction control set at its upkeep (junctionControls).
 *
 * @param {number|{tiles: Object<string, number>, controls: Object<string, number>}} roads - the road tiles (a number:
 *   all streets), or their counts by type and control (road-kinds.js roadKindCounts)
 * @returns {number} $ a day
 */
export function roadUpkeepPerDay(roads) {
  const settings = treasurySettings();
  if (typeof roads === 'number') {
    return roads * settings.roadUpkeepPerTilePerDay;
  }
  let upkeep = 0;
  for (const type in roads.tiles) {
    const perTile = type === 'street' ? settings.roadUpkeepPerTilePerDay : settings.roadTypes[type].upkeepPerTilePerDay;
    upkeep += roads.tiles[type] * perTile;
  }
  for (const control in roads.controls || {}) {
    upkeep += roads.controls[control] * settings.junctionControls[control].upkeepPerDay;
  }
  return upkeep;
}

/**
 * The town pays the check-in's share of a day's road upkeep to the outside world (roadUpkeepPerDay). Called at the
 * town's review; round.js hands over the counts.
 *
 * @param {Town} town - the simulation state
 * @param {number|object} roads - how many road tiles the town has, or their counts by type and control
 * @returns {number} the upkeep paid, in $
 */
export function payRoadUpkeep(town, roads) {
  let total = roads;
  if (typeof roads !== 'number') {
    total = 0;
    for (const type in roads.tiles) {
      total += roads.tiles[type];
    }
  }
  town.treasury.roadTiles = total;
  town.treasury.roadUpkeepPerDay = roadUpkeepPerDay(roads);
  const upkeep = town.treasury.roadUpkeepPerDay * dayShare();
  pay(town, TOWN_FUND_ID, 'world', upkeep, 'road upkeep');
  return upkeep;
}

/**
 * The town pays the check-in's share of a day's pylon upkeep to the outside world: every pylon × settings.jsonc
 * grid.pylonUpkeepPerDay. Called at the town's review; round.js hands over the count.
 *
 * @param {Town} town - the simulation state
 * @param {number} pylons - how many pylons the town has
 * @returns {number} the upkeep paid, in $
 */
export function payPylonUpkeep(town, pylons) {
  town.treasury.pylons = pylons;
  const upkeep = pylons * SETTINGS.grid.pylonUpkeepPerDay * dayShare();
  if (upkeep > 0) {
    pay(town, TOWN_FUND_ID, 'world', upkeep, 'pylon upkeep');
  }
  return upkeep;
}

/**
 * The town pays the check-in's share of a day's pipe upkeep to the outside world (stage 3i): every pipe tile ×
 * settings.jsonc water.pipeUpkeepPerDay. Called at the town's review; round.js hands over the count.
 *
 * @param {Town} town - the simulation state
 * @param {number} pipes - how many pipe tiles the town has
 * @returns {void}
 */
export function payPipeUpkeep(town, pipes) {
  town.treasury.pipes = pipes;
  const upkeep = pipes * SETTINGS.water.pipeUpkeepPerDay * dayShare();
  if (upkeep > 0) {
    pay(town, TOWN_FUND_ID, 'world', upkeep, 'pipe upkeep');
  }
}

/**
 * The town's review of its fund, at the end of each check-in: road, pylon and pipe upkeep are paid, the transformers' upkeep and
 * operators' wages (grid.js), the fund's flows fold into its
 * averages and yesterday's totals (for the treasury panel), and the news says when the fund goes below zero.
 *
 * @param {Town} town - the simulation state
 * @param {number} roadTiles - how many road tiles the town has
 * @param {number} [pylons] - how many pylons it has
 * @param {number} [pipes] - how many pipe tiles it has
 * @returns {void}
 */
export function reviewTreasury(town, roadTiles, pylons, pipes) {
  const fund = townFund(town);
  payRoadUpkeep(town, roadTiles);
  payPylonUpkeep(town, pylons || 0);
  payPipeUpkeep(town, pipes || 0);
  reviewTransformers(town);
  updateAverages(town, fund);
  if (fund.cash < 0 && town.treasury.wentBelowZeroRound === null) {
    town.treasury.wentBelowZeroRound = town.round;
    decide(town, fund, `Went below zero: $${Math.round(fund.cash)}. No new building can be committed until it is back above.`);
    log(town, 'The town fund is below zero: nothing new can be built until it recovers. Raise the tax or build less road.', 'bad');
  } else if (fund.cash >= 0 && town.treasury.wentBelowZeroRound !== null) {
    town.treasury.wentBelowZeroRound = null;
    log(town, 'The town fund is back above zero.', 'good');
  }
}

/**
 * The fund's money a day, yesterday, by what for: property tax in; road building, road upkeep and demolition out; and
 * each public utility's takings and costs as its own line (stage 3j: a town water works has no till, so its money is
 * the fund's), counted in the totals.
 *
 * @param {Town} town - the simulation state
 * @returns {{income: Object<string, number>, spending: Object<string, number>, publicUtilities: Array<object>,
 *   incomeTotal: number, spendingTotal: number}} $ by category, each utility's {id, name, takings, costs, net,
 *   wholeDay}, and the totals
 */
export function treasuryYesterday(town) {
  const fund = townFund(town);
  const income = byCategory(fund.yIn || {});
  const spending = byCategory(fund.yOut || {});
  const publicUtilities = publicUtilitiesDay(town);
  let incomeTotal = total(income);
  let spendingTotal = total(spending);
  for (const utility of publicUtilities) {
    if (utility.wholeDay) {
      incomeTotal += utility.takings;
      spendingTotal += utility.costs;
    }
  }
  return { income, spending, publicUtilities, incomeTotal, spendingTotal };
}

/**
 * Adds up flows keyed 'category|counterparty' by category.
 *
 * @param {Object<string, number>} flows - the flows
 * @returns {Object<string, number>} $ by category
 */
function byCategory(flows) {
  const totals = {};
  for (const key in flows) {
    const category = key.split('|')[0];
    totals[category] = (totals[category] || 0) + flows[key];
  }
  return totals;
}

/**
 * The sum of an object's numbers.
 *
 * @param {Object<string, number>} amounts - the amounts
 * @returns {number} their total
 */
function total(amounts) {
  let sum = 0;
  for (const key in amounts) {
    sum += amounts[key];
  }
  return sum;
}
