// grid.js: Power and water, one grid each, by the hour (stage 3i; before it, stages 3c and 3d sold them like goods).
// There is no grid link to the outside until the player builds a TRANSFORMER; water never comes from outside.
//
// GRIDS. Power flows across developed land and along pylons (world/coverage.js), so a town may have several power
// grids ('g' and a number). Water flows along joined-up roads and pipes (world/water-networks.js), so a town may have
// several water networks ('w' and a number). Every building is on one of each (or NO_GRID).
//
// EACH GRID IS SOLVED AT EVERY FLOW (every street hour; dispatch.js): its homes' demand for the hour (their day's load
// × the home profile: settings.jsonc utilities.homeProfile) and its businesses' (what each makes in that hour) against
// its plants' offers (each a 24th of its day's capacity, round the clock, at its own price) and, for power, its
// transformers' (their kW, at the import price), cheapest first. Each supplier is paid its own price; everyone on the
// grid pays the hour's AVERAGE price and gets the same SATISFACTION (supplied ÷ demand, at most 1). Power is solved
// first, then water, with each water works held to its power grid's satisfaction.
//
// MONEY goes through the GRID TILL (a node of its own, so the money check counts it; grid-till.js): households pay
// ahead at their review and settle at the next; businesses pay as they draw, at each flow; the till pays the plants and
// the outside world; what it is left with at the end of a day goes to or from the town fund ("grid settlement").
//
// This file keeps the grid's record (plain data on the town: town.grid), the keys, the transformers, what the page
// reads (gridReport, the prices and satisfactions), and the news when a grid loses its supply.
//
// A GRID THAT LOSES ITS SUPPLY IS NEVER SILENT (stage 3f; water networks too since stage 3i): the homes and open
// businesses on a grid with no supply that were on a supplied grid the last time get a news line ("Grid 2 lost its
// power: 14 homes and 3 businesses are cut off from supply").
//
// TRANSFORMERS are civic buildings the town owns (config/buildings/transformer.jsonc). The first is cheap, small and
// needs no staff; later ones cost more, on a rising scale, and need operators, town jobs paid from the town fund. A
// staffed transformer brings in its kW × the share of its operators at work; one with no route to the road out brings
// nothing.

import { CIVIC_TYPES, SETTINGS, UTILITIES, isUtilityGood, productOf } from '../core/config.js';
import { cachedQuery, decide, households, linesMaking, log, staffCount, staffOf, unitOf } from '../core/queries.js';
import { NEEDS, homeNeedAmounts } from './needs.js';
import { addProductionLine } from '../town.js';
import { clearLot, graphPosition, placeBuilding } from '../world/space.js';
import { gridMap, gridOfPlace } from '../world/coverage.js';
import { waterNetworkMap, waterNetworkOfPlace } from '../world/water-networks.js';
import { pay } from '../core/ledger.js';
import { isReachable, placeOfAgent } from './travel.js';
import { dayShare, flowMinutes } from '../core/time.js';
import { TOWN_FUND_ID } from './treasury.js';
import { importPrice } from './market.js';

/** The grid key of a place on no power grid or water network (no lot, or touching no road or pipe). */
export const NO_GRID = 'none';

/**
 * The town's grid record (plain data on the town; see the top of this file):
 *   transformersBuilt  how many transformers have been built (for their names)
 *   hours              each grid's figures in each of the last time.flowsKept flows, oldest first: {step, power: {key:
 *                      figures}, water: {key: figures}}, figures = {asked, homes, got, supply, price, s, imported,
 *                      exported} (units, and $ a unit; homes is the part of asked that homes asked)
 *   homeLoad           what the homes on each grid draw a day ({power: {key: units}, water: ...}), kept as each
 *                      household is reviewed (grid-till.js)
 *   loadVersion        the map's layout and roads when homeLoad's keys were last worked out (keys renumber)
 *   tillOwed           what the till holds for households' hours still to come (paid ahead, not yet drawn)
 *   supplied           the homes and businesses on a supplied grid when supply was last checked ({power: ids|null,
 *                      water: ids|null}; null before the first time)
 *   openings           private plants opened lately by the grid's entry rule, by place ({good, x, y, round})
 *   peaks              each grid's busiest hour today and whether it was short ({power: {key: {day, demand, short,
 *                      shortDays}}, water: ...}), for the entry rule
 *
 * @param {Town} town - the simulation state
 * @returns {object} the record
 */
export function gridOf(town) {
  if (!town.grid) {
    town.grid = {
      transformersBuilt: 0, hours: [], homeLoad: emptyByGood(), loadVersion: null, tillOwed: 0,
      supplied: { power: null, water: null }, openings: [], peaks: emptyByGood(), peaksVersion: null,
    };
  }
  return town.grid;
}

/**
 * An empty object for each utility: {power: {}, water: {}}.
 *
 * @returns {Object<string, object>} the object
 */
export function emptyByGood() {
  const result = {};
  for (const good of UTILITIES) {
    result[good] = {};
  }
  return result;
}

/**
 * The map's layout and roads now, as one string: grid keys (power grids and water networks) are numbered afresh when
 * either changes.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the version
 */
export function keysVersion(town) {
  if (!town.map) {
    return '0|0';
  }
  return (town.map.layoutVersion || 0) + '|' + (town.map.roadsVersion || 0);
}

// --- keys

/**
 * The grid a place is on for a utility: its power grid ('g' and its number) or its water network ('w' and its
 * number), or NO_GRID.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id (a household counts its home, a line its business)
 * @returns {string} the grid key
 */
export function gridKeyOf(town, good, id) {
  const place = placeOfAgent(town, id);
  if (good === 'power') {
    const grid = gridOfPlace(town, place);
    if (grid < 0) {
      return NO_GRID;
    }
    return 'g' + grid;
  }
  const network = waterNetworkOfPlace(town, place);
  if (network < 0) {
    return NO_GRID;
  }
  return 'w' + network;
}

/**
 * A grid's number as the page shows it, from 1 ("Grid 2", "Water network 2"), or null for NO_GRID.
 *
 * @param {string} key - a grid key
 * @returns {number|null} the number
 */
export function gridNumber(key) {
  if (!key || key === NO_GRID) {
    return null;
  }
  return Number(key.slice(1)) + 1;
}

/**
 * A grid's name in plain words: "Grid 2" for power, "Water network 2" for water.
 *
 * @param {string} good - 'power' or 'water'
 * @param {string} key - its key
 * @returns {string} the name
 */
export function gridName(good, key) {
  const number = gridNumber(key);
  if (good === 'power') {
    return number === null ? 'no grid' : `Grid ${number}`;
  }
  return number === null ? 'no water network' : `Water network ${number}`;
}

/**
 * Every grid key of a utility on the map now (power grids or water networks), in number order.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {Array<string>} the keys
 */
export function gridKeys(town, good) {
  const keys = [];
  const count = good === 'power' ? gridMap(town).count : waterNetworkMap(town).count;
  const prefix = good === 'power' ? 'g' : 'w';
  for (let number = 0; number < count; number++) {
    keys.push(prefix + number);
  }
  return keys;
}

/**
 * A grid's size in tiles (covered tiles for power; road and pipe tiles for water).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - its key
 * @returns {number} tiles
 */
export function gridTiles(town, good, key) {
  if (key === NO_GRID) {
    return 0;
  }
  const number = Number(key.slice(1));
  if (good === 'power') {
    return gridMap(town).tiles[number] || 0;
  }
  return waterNetworkMap(town).tiles[number] || 0;
}

// --- transformers

/**
 * The town's transformers standing (a list kept until a node comes or goes: core/town-index.js).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<object>} the transformer nodes (shared; don't edit)
 */
export function transformers(town) {
  return cachedQuery(town, 'transformers', function () {
    return town.nodes.filter(node => node.kind === 'civic' && node.type === 'transformer' && !node.gone);
  });
}

/**
 * What one transformer can bring in (or let out) an hour: its tier's kW, × the share of its operators at work if it
 * needs any; 0 if it has no route to the road out.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {number} power units an hour (kW)
 */
export function transformerCapacity(town, transformer) {
  const gateway = town.gateways[0];
  if (!gateway || !isReachable(town, gateway.id, transformer.id)) {
    return 0;
  }
  if (!transformer.jobs) {
    return transformer.capacity;
  }
  const line = transformer.lines[0];
  return transformer.capacity * Math.min(1, staffCount(town, line) / transformer.jobs);
}

/**
 * The transformers on a power grid (all of them without a key).
 *
 * @param {Town} town - the simulation state
 * @param {string} [key] - a power grid's key
 * @returns {Array<object>} the transformer nodes
 */
export function transformersOn(town, key) {
  const all = transformers(town);
  if (key === undefined) {
    return all;
  }
  return all.filter(transformer => gridKeyOf(town, 'power', transformer.id) === key);
}

/**
 * What the transformers can bring in an hour: on one power grid, or all of the town's without a key.
 *
 * @param {Town} town - the simulation state
 * @param {string} [key] - a power grid's key
 * @returns {number} kW
 */
export function gridCapacity(town, key) {
  let total = 0;
  for (const transformer of transformersOn(town, key)) {
    total += transformerCapacity(town, transformer);
  }
  return total;
}

/**
 * Whether what a line makes can go in and out of town: water never can, power only through a transformer on its own
 * grid, anything else through a gateway.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} seller - the line
 * @returns {boolean} true if it can be imported and exported
 */
export function tradesOutside(town, seller) {
  const good = productOf(seller);
  if (!isUtilityGood(good)) {
    return true;
  }
  if (good !== 'power') {
    return false;
  }
  return gridCapacity(town, gridKeyOf(town, good, seller.id)) > 0;
}

// --- supply

/**
 * The plants making a utility on a grid (open lines; all of them without a key).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} [key] - the grid's key
 * @returns {Array<ProductionLine>} the lines
 */
export function plantsOn(town, good, key) {
  const lines = linesMaking(town, good).filter(line => line.business.open);
  if (key === undefined) {
    return lines;
  }
  return lines.filter(line => gridKeyOf(town, good, line.business.id) === key);
}

/**
 * What a plant can offer its grid in an hour: its day's capacity (its staff's work, at most its output cap) ÷ 24,
 * round the clock (stage 3i: its staff set how much, not when).
 *
 * @param {ProductionLine} line - a line making power or water
 * @returns {number} units an hour
 */
export function plantPerHour(line) {
  return (line.capDay || 0) / 24;
}

/**
 * What a grid can supply an hour now: its plants' offers and, for power, its transformers' kW (the whole town's
 * without a key). A water works' offer counts in full here, whatever its power.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} [key] - the grid's key
 * @returns {number} units an hour
 */
export function supplyPerHour(town, good, key) {
  let total = 0;
  for (const line of plantsOn(town, good, key)) {
    total += plantPerHour(line);
  }
  if (good === 'power') {
    total += gridCapacity(town, key);
  }
  return total;
}

/**
 * Whether a grid has any supply standing: an open plant (staffed or on its way to being) or, for power, a transformer
 * able to bring power in.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {boolean} true if it has
 */
export function hasSupply(town, good, key) {
  if (key === NO_GRID) {
    return false;
  }
  if (plantsOn(town, good, key).length) {
    return true;
  }
  return good === 'power' && gridCapacity(town, key) > 0;
}

/**
 * Whether the town has any supply of a utility anywhere (a plant, or for power a transformer).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {boolean} true if it has
 */
export function townHasSupply(town, good) {
  if (plantsOn(town, good).length) {
    return true;
  }
  return good === 'power' && transformers(town).length > 0;
}

// --- the home profile

/**
 * The home profile's weights (settings.jsonc utilities.homeProfile), each as a share of the day: they add up to 1.
 *
 * @returns {Array<number>} 24 shares, from midnight
 */
export function homeProfileShares() {
  const weights = SETTINGS.utilities.homeProfile;
  let total = 0;
  for (const weight of weights) {
    total += weight;
  }
  return weights.map(weight => weight / total);
}

/**
 * The share of a home's day of power or water it draws in a flow step: the home profile over the step's street hours
 * (a step of two hours takes two hours' shares; a part hour its part).
 *
 * @param {number} step - a flow step (time.js flowStepOf)
 * @returns {number} the share, from 0 to 1
 */
export function homeShareOfStep(step) {
  const shares = homeProfileShares();
  const length = flowMinutes() / 60;
  const start = (step * length) % 24;
  let share = 0;
  for (let hour = 0; hour < 24; hour++) {
    const overlap = Math.max(0, Math.min(start + length, hour + 1) - Math.max(start, hour));
    share += shares[hour] * overlap;
  }
  return share;
}

// --- the record

/**
 * A grid's figures in one flow of the record, or zeros when it had none.
 *
 * @param {object} hour - an entry of town.grid.hours
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {{asked: number, homes: number, got: number, supply: number, price: (number|null), s: number,
 *   imported: number, exported: number}} the figures
 */
export function hourFigures(hour, good, key) {
  const figures = hour && hour[good] && hour[good][key];
  if (figures) {
    return figures;
  }
  return { asked: 0, homes: 0, got: 0, supply: 0, price: null, s: 0, imported: 0, exported: 0 };
}

/**
 * A grid's figures in each flow of its record (town.grid.hours, oldest first), with each flow's step.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {Array<object>} {step, asked, homes, got, supply, price, s, imported, exported}, oldest first
 */
export function gridHours(town, good, key) {
  return gridOf(town).hours.map(hour => ({ step: hour.step, ...hourFigures(hour, good, key) }));
}

/**
 * A grid's figures in the latest flow, or null before the first (or when the grid didn't exist then).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {object|null} the figures (hourFigures), with the step
 */
export function lastHourOf(town, good, key) {
  const hours = gridOf(town).hours;
  if (!hours.length) {
    return null;
  }
  const hour = hours[hours.length - 1];
  if (!hour[good] || !hour[good][key]) {
    return null;
  }
  return { step: hour.step, ...hour[good][key] };
}

/**
 * How many street hours a flow covers.
 *
 * @returns {number} hours
 */
export function flowHours() {
  return flowMinutes() / 60;
}

/**
 * What a grid was asked for and delivered over its record, a day: its totals scaled to 24 hours (the record covers
 * time.flowsKept flows, fewer while the town is young).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {{asked: number, got: number, hours: number}} units a day, and the street hours the record covers
 */
export function gridDay(town, good, key) {
  const hours = gridOf(town).hours;
  let asked = 0;
  let got = 0;
  for (const hour of hours) {
    const figures = hourFigures(hour, good, key);
    asked += figures.asked;
    got += figures.got;
  }
  const covered = hours.length * flowHours();
  if (covered <= 0) {
    return { asked: 0, got: 0, hours: 0 };
  }
  return { asked: asked * 24 / covered, got: got * 24 / covered, hours: covered };
}

/**
 * What the whole town asks for of a utility a day: every grid's record (gridDay) added up; before the first flow, what
 * its households' homes use a day (a starting town's first guess).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number} units a day
 */
export function townDemandADay(town, good) {
  const grid = gridOf(town);
  if (!grid.hours.length) {
    let total = 0;
    for (const household of households(town)) {
      const home = town.byId[household.home];
      if (!home) continue;
      const amounts = homeNeedAmounts(home, unitOf(town, household));
      for (const need of NEEDS) {
        if (need.buying === 'utility' && need.goods[0] === good) {
          total += amounts[need.key] || 0;
        }
      }
    }
    return total;
  }
  let asked = 0;
  for (const hour of grid.hours) {
    for (const key in hour[good] || {}) {
      asked += hour[good][key].asked;
    }
  }
  return asked * 24 / (grid.hours.length * flowHours());
}

/**
 * The share of what the town asked for of a utility over the last day that it got (every grid together), or null
 * when nothing was asked.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number|null} from 0 to 1
 */
export function townSatisfaction(town, good) {
  let asked = 0;
  let got = 0;
  for (const hour of gridOf(town).hours) {
    for (const key in hour[good] || {}) {
      asked += hour[good][key].asked;
      got += hour[good][key].got;
    }
  }
  if (!(asked > 0)) {
    return null;
  }
  return Math.min(1, got / asked);
}

/**
 * A grid's satisfaction now: its latest flow's (the same for every building on it); for a grid not yet solved, 1 if it
 * has supply and 0 if not. Null when the layout has changed since the latest flow (keys may have been renumbered),
 * so a read never changes the town.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id
 * @returns {number|null} from 0 to 1, or null
 */
export function currentShare(town, good, id) {
  const grid = gridOf(town);
  if (grid.hours.length && grid.hours[grid.hours.length - 1].version !== keysVersion(town)) {
    return null;
  }
  const key = gridKeyOf(town, good, id);
  const last = lastHourOf(town, good, key);
  if (last) {
    return last.s;
  }
  return hasSupply(town, good, key) ? 1 : 0;
}

/**
 * How many of a grid's latest flows running it went short (satisfaction under status.okShare), counting back from the
 * latest.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {number} flows
 */
export function shortHoursRunning(town, good, key) {
  const hours = gridOf(town).hours;
  let count = 0;
  for (let index = hours.length - 1; index >= 0; index--) {
    const figures = hours[index][good] && hours[index][good][key];
    if (!figures || !(figures.asked > 0) || figures.s >= SETTINGS.status.okShare) {
      break;
    }
    count++;
  }
  return count;
}

// --- prices

/**
 * The cheapest offer on a grid now: its plants' prices and, for power, the import price if a transformer is on it;
 * null with no supply.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {number|null} $ a unit
 */
function cheapestOfferOn(town, good, key) {
  let cheapest = null;
  for (const line of plantsOn(town, good, key)) {
    if (line.price > 0 && (cheapest === null || line.price < cheapest)) {
      cheapest = line.price;
    }
  }
  if (good === 'power' && gridCapacity(town, key) > 0) {
    const imported = importPrice(town, good);
    if (imported !== null && (cheapest === null || imported < cheapest)) {
      cheapest = imported;
    }
  }
  return cheapest;
}

/**
 * The price a unit of a utility costs on a grid, for paying ahead and for planning (a home's bills, a business's unit
 * cost): the latest flow's average price on it; on a grid not solved yet (or that bought nothing), its cheapest offer;
 * with no supply at all, utilities.priceWithNoSupply.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {number} $ a unit
 */
export function gridPrice(town, good, key) {
  const last = lastHourOf(town, good, key);
  if (last && last.price !== null && last.price > 0) {
    return last.price;
  }
  const cheapest = cheapestOfferOn(town, good, key);
  if (cheapest !== null) {
    return cheapest;
  }
  return SETTINGS.utilities.priceWithNoSupply[good];
}

/**
 * The price a unit of a utility costs at a place (its grid's: gridPrice).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id
 * @returns {number} $ a unit
 */
export function placePrice(town, good, id) {
  return gridPrice(town, good, gridKeyOf(town, good, id));
}

/**
 * A utility's price for the town as a whole, for estimates with no place yet (a would-be business): the latest flow's
 * average price over every grid that bought any, weighted by what each delivered; otherwise the cheapest offer
 * anywhere; with no supply at all, utilities.priceWithNoSupply.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number} $ a unit
 */
export function townUtilityPrice(town, good) {
  const hours = gridOf(town).hours;
  if (hours.length) {
    const latest = hours[hours.length - 1][good] || {};
    let cost = 0;
    let got = 0;
    for (const key in latest) {
      if (latest[key].got > 0 && latest[key].price !== null) {
        cost += latest[key].got * latest[key].price;
        got += latest[key].got;
      }
    }
    if (got > 0) {
      return cost / got;
    }
  }
  let cheapest = null;
  for (const line of plantsOn(town, good)) {
    if (line.price > 0 && (cheapest === null || line.price < cheapest)) {
      cheapest = line.price;
    }
  }
  if (good === 'power' && transformers(town).length) {
    const imported = importPrice(town, good);
    if (imported !== null && (cheapest === null || imported < cheapest)) {
      cheapest = imported;
    }
  }
  if (cheapest !== null) {
    return cheapest;
  }
  return SETTINGS.utilities.priceWithNoSupply[good];
}

// --- each home's and business's count of what it asked for and got

/**
 * An empty day's count of a building's (or household's) asks for one utility.
 *
 * @returns {{asked: number, got: number, short: number, cantPay: number, cost: number}} the count
 */
function emptyTally() {
  return { asked: 0, got: 0, short: 0, cantPay: 0, cost: 0 };
}

/**
 * Who keeps the count of an asker's asks: a household or business itself, a line's business.
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the asker's id
 * @returns {object|null} the node, or null if there's no such node
 */
function holderOf(town, id) {
  const node = town.byId[id];
  if (node && node.business) {
    return node.business;
  }
  return node || null;
}

/**
 * Adds to a home's or business's count of a utility today (node.gridTally[good].today; made if it has none): units it
 * asked for, got, went short of because its grid was short, couldn't pay for, and what it paid.
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the asker's id (a household, a business, or a line for its business)
 * @param {string} good - 'power' or 'water'
 * @param {{asked: number, got: number, short: number, cantPay: number, cost: number}} counts - what to add
 * @returns {void}
 */
export function countUse(town, id, good, counts) {
  const node = holderOf(town, id);
  if (!node) {
    return;
  }
  if (!node.gridTally) {
    node.gridTally = {};
  }
  if (!node.gridTally[good]) {
    node.gridTally[good] = { today: emptyTally(), yesterday: emptyTally() };
  }
  const today = node.gridTally[good].today;
  for (const field in counts) {
    today[field] += counts[field];
  }
}

/**
 * The start of a day on the grid (round.js, at the day's first check-in): each home's and business's counts become
 * yesterday's, and what the till is left with goes to or from the town fund (grid-till.js does the sweep).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function rollGridTallies(town) {
  for (const node of town.nodes) {
    if (!node.gridTally) continue;
    for (const good in node.gridTally) {
      node.gridTally[good].yesterday = node.gridTally[good].today;
      node.gridTally[good].today = emptyTally();
    }
  }
}

// --- the news when a grid loses its supply

/**
 * The news when a grid loses its supply (a split, or its last plant or transformer gone): the homes and open businesses
 * now on a grid with no supply that were on a supplied grid the last time this was checked, one line for each such
 * grid, for power and for water. Keeps who is on a supplied grid now, for next time. Called at each check-in and when
 * a draft is built.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function checkGridSupply(town) {
  const grid = gridOf(town);
  if (!grid.supplied || Array.isArray(grid.supplied)) {
    grid.supplied = { power: null, water: null };
  }
  for (const good of UTILITIES) {
    const onGrid = {};
    for (const node of town.nodes) {
      if (node.gone || !node.lot) continue;
      if (node.kind !== 'residence' && !(node.kind === 'firm' && node.open)) continue;
      const key = gridKeyOf(town, good, node.id);
      if (!onGrid[key]) {
        onGrid[key] = [];
      }
      onGrid[key].push(node);
    }
    const before = new Set(grid.supplied[good] || []);
    const now = [];
    for (const key in onGrid) {
      if (hasSupply(town, good, key)) {
        for (const node of onGrid[key]) {
          now.push(node.id);
        }
        continue;
      }
      if (grid.supplied[good] === null || key === NO_GRID) {
        continue;
      }
      const lost = onGrid[key].filter(node => before.has(node.id));
      if (lost.length) {
        let verb = 'are';
        if (onGrid[key].length === 1) {
          verb = 'is';
        }
        const what = good === 'power' ? 'power' : 'water';
        let fix = 'Lay pylons to a powered grid, or build a transformer.';
        if (good === 'water') {
          fix = 'Lay a road or pipes to a network with a water works, or build a town water works.';
        }
        log(town, `${gridName(good, key)} lost its ${what}: ${buildingCountWords(onGrid[key])} ${verb} cut off ` +
          `from supply. ${fix}`, 'bad');
      }
    }
    grid.supplied[good] = now;
  }
}

/**
 * Homes and businesses counted in words: "14 homes and 3 businesses", "1 home".
 *
 * @param {Array<object>} nodes - homes and businesses
 * @returns {string} the text
 */
export function buildingCountWords(nodes) {
  let homes = 0;
  let firms = 0;
  for (const node of nodes) {
    if (node.kind === 'residence') {
      homes++;
    } else {
      firms++;
    }
  }
  const parts = [];
  if (homes === 1) {
    parts.push('1 home');
  } else if (homes > 1) {
    parts.push(`${homes} homes`);
  }
  if (firms === 1) {
    parts.push('1 business');
  } else if (firms > 1) {
    parts.push(`${firms} businesses`);
  }
  return parts.join(' and ');
}

// --- the page's figures

/**
 * Each grid's figures, for the page (the Power and Water overlays and the cards): one entry per power grid and per
 * water network that has any building, plus any grid with supply. For each: its key, utility, name and size in tiles;
 * its buildings, plants and transformers; what it can supply an hour now (supplyPerHour) and the most (every plant at
 * its output cap, every transformer at its tier); its SOURCES, cheapest first (the offer stack: each plant's and
 * transformer's id, name, crew and the jobs it wants, crew cap, offer an hour now and at most, price, what it supplied
 * in the latest flow, and for a water works its power grid's satisfaction); its latest flow (lastHour) and its record
 * (hours); today's and yesterday's counts of its homes' and businesses' asks added up; and its price now (gridPrice).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<object>} the grids, power grids in number order, then water networks
 */
export function gridReport(town) {
  const entries = {};
  /**
   * The entry for a grid (made if new).
   *
   * @param {string} good - 'power' or 'water'
   * @param {string} key - the grid's key
   * @returns {object} the entry
   */
  function entryFor(good, key) {
    const id = good + '|' + key;
    if (!entries[id]) {
      entries[id] = {
        key, good, name: gridName(good, key), number: gridNumber(key), tiles: gridTiles(town, good, key),
        buildings: [], plants: [], transformers: [], sources: [], perHour: 0, mostPerHour: 0,
        today: emptyTally(), yesterday: emptyTally(), lastHour: lastHourOf(town, good, key),
        hours: gridHours(town, good, key), price: gridPrice(town, good, key),
        importPrice: good === 'power' ? importPrice(town, good) : null,
      };
    }
    return entries[id];
  }
  for (const node of town.nodes) {
    if (node.gone || !node.lot) continue;
    for (const good of UTILITIES) {
      entryFor(good, gridKeyOf(town, good, node.id)).buildings.push(node.id);
    }
  }
  for (const good of UTILITIES) {
    for (const line of plantsOn(town, good)) {
      const entry = entryFor(good, gridKeyOf(town, good, line.business.id));
      entry.plants.push(line.id);
      entry.perHour += plantPerHour(line);
      entry.mostPerHour += line.profile.maxOutput / 24;
      let powerShare = null;
      if (good === 'water') {
        powerShare = currentShare(town, 'power', line.business.id);
      }
      entry.sources.push({
        id: line.business.id, lineId: line.id, name: line.business.name, kind: 'plant', crew: staffCount(town, line),
        wanted: line.wanted || 0, maxCrew: line.profile.maxCrew, perHour: plantPerHour(line),
        mostPerHour: line.profile.maxOutput / 24, price: line.price, lastSupplied: line.lastHourSupplied || 0,
        lastExported: line.lastHourExported || 0, powerShare,
      });
    }
  }
  for (const transformer of transformers(town)) {
    const entry = entryFor('power', gridKeyOf(town, 'power', transformer.id));
    entry.transformers.push(transformer.id);
    entry.perHour += transformerCapacity(town, transformer);
    entry.mostPerHour += transformer.capacity;
    let crew = 0;
    let wanted = 0;
    if (transformer.lines.length) {
      crew = staffCount(town, transformer.lines[0]);
      wanted = transformer.lines[0].wanted || 0;
    }
    entry.sources.push({
      id: transformer.id, lineId: null, name: transformer.name, kind: 'transformer', crew, wanted,
      maxCrew: transformer.jobs || 0, perHour: transformerCapacity(town, transformer), mostPerHour: transformer.capacity,
      price: importPrice(town, 'power'), lastSupplied: transformer.lastHourImported || 0,
      lastExported: transformer.lastHourExported || 0, powerShare: null,
    });
  }
  for (const node of town.nodes) {
    if (!node.gridTally || node.gone) continue;
    for (const good of UTILITIES) {
      const tally = node.gridTally[good];
      if (!tally) continue;
      const entry = entryFor(good, gridKeyOf(town, good, node.id));
      for (const field in tally.today) {
        entry.today[field] += tally.today[field];
        entry.yesterday[field] += tally.yesterday[field] || 0;
      }
    }
  }
  for (const id in entries) {
    entries[id].sources.sort((a, b) => a.price - b.price || (a.id < b.id ? -1 : 1));
    entries[id].noSupply = !hasSupply(town, entries[id].good, entries[id].key);
  }
  return Object.values(entries).sort(function (a, b) {
    if (a.good !== b.good) {
      return a.good === 'power' ? -1 : 1;
    }
    if (a.key === NO_GRID || b.key === NO_GRID) {
      return a.key === NO_GRID ? 1 : -1;
    }
    return Number(a.key.slice(1)) - Number(b.key.slice(1));
  });
}

// --- transformers built and taken down

/**
 * The transformers at the town's review: the fund pays each one's upkeep (its tier's, a check-in's share of a day) to
 * the outside world, and covers what its operators' wages took from its till.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function reviewTransformers(town) {
  for (const transformer of transformers(town)) {
    pay(town, TOWN_FUND_ID, 'world', transformer.upkeep * dayShare(), 'transformer upkeep');
    if (transformer.cash < 0) {
      pay(town, TOWN_FUND_ID, transformer.id, -transformer.cash, 'town wages');
    }
  }
}

/**
 * The tier the town's next transformer would be: the first is cheap with no staff, later ones dearer, with operators
 * (the file's tiers in turn; the last is repeated).
 *
 * @param {number} built - how many transformers the town has built before
 * @returns {{cost: number, capacity: number, jobs: number, upkeep: number}} the tier (capacity in kW)
 */
export function transformerTier(built) {
  const tiers = CIVIC_TYPES.transformer.tiers;
  return tiers[Math.min(built, tiers.length - 1)];
}

/**
 * Builds a transformer with its top-left tile at a position (build.js, when a draft is committed; town.js for a
 * starting town's): the town's next tier (its kW, jobs and upkeep), owned by the town, with a line of operator jobs if
 * its tier needs them (their wage from its file, paid from its till and covered by the town fund).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the column of its top-left tile
 * @param {number} y - the row of its top-left tile
 * @returns {object} the transformer node
 */
export function addTransformer(town, x, y) {
  const file = CIVIC_TYPES.transformer;
  const built = transformers(town).length;
  const tier = transformerTier(built);
  gridOf(town).transformersBuilt++;
  const place = graphPosition(town, x, y, file.footprint);
  const transformer = town.add({
    kind: 'civic', type: 'transformer', name: `Transformer ${gridOf(town).transformersBuilt}`, emoji: file.icon,
    x: place.x, y: place.y, tier: built + 1, capacity: tier.capacity, jobs: tier.jobs, upkeep: tier.upkeep,
    owner: TOWN_FUND_ID, open: true, lines: [],
  });
  placeBuilding(town, transformer, x, y);
  if (tier.jobs > 0) {
    const operators = file.operators;
    addProductionLine(town, transformer, operators.key, {
      label: operators.label, recipeKey: null, wage: operators.wage, wanted: tier.jobs,
      profile: { key: operators.key, label: operators.label, role: operators.role, hours: operators.hours, maxCrew: tier.jobs, maxOutput: 0 },
    });
  }
  const staffText = tier.jobs ? `, run by ${tier.jobs} operator${tier.jobs === 1 ? '' : 's'}` : '';
  const most = `${tier.capacity * SETTINGS.display.kWhPerPowerUnit} kW`;
  decide(town, transformer, `Built: brings up to ${most} from outside${staffText}`);
  log(town, `${transformer.name} is built: up to ${most} from outside${staffText}.`, 'good');
  return transformer;
}

/**
 * Takes a transformer down: its operators lose their jobs, its capacity goes, and its lot is free.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - the transformer node
 * @param {string} why - what happened, in plain words
 * @returns {void}
 */
export function removeTransformer(town, transformer, why) {
  for (const line of transformer.lines) {
    for (const person of staffOf(town, line)) {
      person.job = null;
    }
    line.wanted = 0;
  }
  if (transformer.cash < 0) {
    pay(town, TOWN_FUND_ID, transformer.id, -transformer.cash, 'town wages');
  } else if (transformer.cash > 0) {
    pay(town, transformer.id, TOWN_FUND_ID, transformer.cash, 'town wages');
  }
  transformer.open = false;
  transformer.gone = true;
  clearLot(town, transformer);
  decide(town, transformer, `Demolished: ${why}`);
  log(town, `${transformer.name} is taken down: ${why}.`, 'bad');
}
