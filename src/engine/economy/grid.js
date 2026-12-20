// grid.js: Power and water as the town's own to build (stages 3c and 3d, owner 19 Dec 2026). There is no grid link to
// the outside until the player builds a TRANSFORMER: power then comes from local plants first and from outside through
// the transformers, up to their capacity a day (imports and exports together: a day's allowance, like a road out's
// trucks). Water never comes from outside: only local water works make it.
//
// GRIDS (stage 3d): power flows across developed land and along pylons (world/coverage.js), so a town may have several
// grids. Power stays within its grid: a home or business gets it only from plants on its grid, and from outside only
// through transformers on its grid; a plant's surplus goes out only through them. Water is one town-wide network (its
// grid key is always WATER_GRID).
//
// When a grid hasn't enough, it is shared out at random. At every check-in (and whenever the map's layout changes)
// each grid's SHARE is worked out for each utility: what it could supply in a day (its plants' output, a plant in its
// first day at its full output, and for power its transformers') ÷ what its homes and businesses asked for in the last
// day, at most 1 (1 with nothing asked and some supply, 0 with no supply). Each time a home or a business asks, it gets
// its turn with its grid's share as the chance (the town's random numbers); otherwise it goes without this time: a home
// goes without its units due, a business makes nothing that check-in.
//
// Every ask is COUNTED on the home or business that asked (node.gridTally[good], today's and yesterday's): units asked,
// refused (its grid was short), bought from local plants, imported, ran out (granted, but the plants had sold out and
// the transformers' allowance was used up), couldn't pay (a household short of cash), and what it paid. gridReport adds
// them up by grid, for the page. Each grid's units delivered and gone short are also counted by the hour (stage 3h:
// town.grid.hourNow, moved into town.grid.hours at each flow, the last time.flowsKept kept), for the page's kW and
// litres an hour.
//
// A GRID THAT LOSES ITS SUPPLY IS NEVER SILENT (stage 3f, owner 19 Dec 2026): whenever the shares are worked out, the
// homes and open businesses on a grid with no supply that were on a supplied grid the last time get a news line ("Grid
// 2 lost its power: 14 homes and 3 businesses are cut off from supply").
//
// TRANSFORMERS are civic buildings the town owns (config/buildings/transformer.jsonc). The first is cheap, small and
// needs no staff; later ones cost more, on a rising scale, and need operators, town jobs paid from the town fund. A
// staffed transformer brings in its capacity × the share of its operators at work; one with no route to the road out
// brings nothing. Each keeps its own allowance used today.

import { CIVIC_TYPES, SETTINGS, UTILITIES, isUtilityGood, productOf } from '../core/config.js';
import { cachedQuery, decide, linesMaking, log, staffCount, staffOf } from '../core/queries.js';
import { addProductionLine } from '../town.js';
import { clearLot, graphPosition, placeBuilding } from '../world/space.js';
import { gridMap, gridOfPlace } from '../world/coverage.js';
import { pay } from '../core/ledger.js';
import { isReachable, placeOfAgent } from './travel.js';
import { checkInsPerDay, dayShare } from '../core/time.js';
import { TOWN_FUND_ID } from './treasury.js';
import { importPrice } from './market.js';

/** The grid key of the town's one water network. */
export const WATER_GRID = 'water';
/** The grid key of a place on no power grid (no lot on the map). */
export const NO_GRID = 'none';

/**
 * The town's grid record (plain data on the town): each grid's share of each utility now (shares[good][key]), the
 * town-wide share and asks (for a quick look), how many transformers have been built, each grid's units delivered and
 * gone short since the last flow (hourNow: [good][key] = {got, short}) and in each of the last flows (hours: {step,
 * power, water}, oldest first; stage 3h), and the
 * homes and businesses on a supplied power grid when the shares were last worked out (supplied, ids; null before the
 * first time).
 *
 * @param {Town} town - the simulation state
 * @returns {{shares: Object<string, Object<string, number>>, share: Object<string, number>,
 *   askedToday: Object<string, number>, askedYesterday: Object<string, number>, usedToday: number,
 *   transformersBuilt: number, sharesVersion: number, hourNow: object, hours: Array<object>, supplied: (Array<string>|null)}}
 *   the record
 */
export function gridOf(town) {
  if (!town.grid) {
    town.grid = {
      shares: {}, share: {}, askedToday: {}, askedYesterday: {}, usedToday: 0, transformersBuilt: 0, sharesVersion: -1,
      hourNow: emptyStep(), hours: [], supplied: null,
    };
    for (const good of UTILITIES) {
      town.grid.shares[good] = {};
      town.grid.share[good] = 0;
      town.grid.askedToday[good] = 0;
      town.grid.askedYesterday[good] = 0;
    }
  }
  if (!town.grid.hourNow) {
    town.grid.hourNow = emptyStep();
    town.grid.hours = [];
  }
  if (!town.grid.shares) {
    town.grid.shares = {};
    for (const good of UTILITIES) {
      town.grid.shares[good] = {};
    }
    town.grid.sharesVersion = -1;
  }
  return town.grid;
}

/**
 * An empty count of each grid's units delivered and gone short in an hour, by utility: {power: {}, water: {}}.
 *
 * @returns {Object<string, Object<string, {got: number, short: number}>>} the count
 */
function emptyStep() {
  const step = {};
  for (const good of UTILITIES) {
    step[good] = {};
  }
  return step;
}

/**
 * Adds to a grid's count for the hour now running (town.grid.hourNow).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - who asked or bought (a household, a business or a line)
 * @param {number} got - units delivered
 * @param {number} short - units gone short (refused, or granted but run out)
 * @returns {void}
 */
function countStep(town, good, id, got, short) {
  const step = gridOf(town).hourNow;
  const key = gridKeyOf(town, good, id);
  if (!step[good][key]) {
    step[good][key] = { got: 0, short: 0 };
  }
  step[good][key].got += got;
  step[good][key].short += short;
}

/**
 * A flow on the grid (stage 3h: flows.js): what each grid delivered and went short since the last flow joins its
 * record (town.grid.hours, the last time.flowsKept kept), and the next hour's count starts.
 *
 * @param {Town} town - the simulation state
 * @param {number} step - the flow step it covers (time.js flowStepOf)
 * @returns {void}
 */
export function closeGridHour(town, step) {
  const grid = gridOf(town);
  const hour = { step };
  for (const good of UTILITIES) {
    hour[good] = grid.hourNow[good];
  }
  grid.hours.push(hour);
  while (grid.hours.length > SETTINGS.time.flowsKept) {
    grid.hours.shift();
  }
  grid.hourNow = emptyStep();
}

/**
 * What a grid delivered and went short of a utility over its record (town.grid.hours: the last time.flowsKept flows),
 * and how many street hours the record covers: its flows, rounded up to whole check-ins while it is younger than a
 * day, since a home buys a check-in's power at once (so the first flows' deliveries cover hours still to come).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {{got: number, short: number, hours: number}} units delivered and gone short, and the street hours they
 *   cover (0 before the first flow)
 */
export function gridRecord(town, good, key) {
  const grid = gridOf(town);
  let got = 0;
  let short = 0;
  for (const hour of grid.hours) {
    const count = hour[good] && hour[good][key];
    if (count) {
      got += count.got;
      short += count.short;
    }
  }
  const flowHours = SETTINGS.time.checkInMinutes / SETTINGS.time.flowsPerCheckIn / 60;
  const flowsInCheckIn = SETTINGS.time.flowsPerCheckIn;
  const flows = Math.ceil(grid.hours.length / flowsInCheckIn) * flowsInCheckIn;
  const covered = Math.min(SETTINGS.time.flowsKept, Math.max(grid.hours.length, flows));
  return { got, short, hours: covered * flowHours };
}

/**
 * The grid a place is on for a utility: for power, its power grid's key ('g' and its number, or NO_GRID); for water,
 * WATER_GRID.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id (a household counts its home, a line its business)
 * @returns {string} the grid key
 */
export function gridKeyOf(town, good, id) {
  if (good !== 'power') {
    return WATER_GRID;
  }
  const grid = gridOfPlace(town, placeOfAgent(town, id));
  if (grid < 0) {
    return NO_GRID;
  }
  return 'g' + grid;
}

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
 * What one transformer brings in a day: its tier's capacity, × the share of its operators at work if it needs any; 0
 * if it has no route to the road out.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {number} power units a day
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
 * What the transformers bring in a day: on one power grid, or all of the town's without a key.
 *
 * @param {Town} town - the simulation state
 * @param {string} [key] - a power grid's key
 * @returns {number} power units a day
 */
export function gridCapacity(town, key) {
  let total = 0;
  for (const transformer of transformersOn(town, key)) {
    total += transformerCapacity(town, transformer);
  }
  return total;
}

/**
 * The transformers' allowance left today on a power grid, for imports and exports together (all the town's without a
 * key).
 *
 * @param {Town} town - the simulation state
 * @param {string} [key] - a power grid's key
 * @returns {number} whole power units
 */
export function gridRoomToday(town, key) {
  let room = 0;
  for (const transformer of transformersOn(town, key)) {
    room += Math.max(0, transformerCapacity(town, transformer) - (transformer.usedToday || 0));
  }
  return Math.max(0, Math.floor(room + 1e-9));
}

/**
 * Notes power that went through a grid's transformers (in or out), each taking what it has room for in turn.
 *
 * @param {Town} town - the simulation state
 * @param {string} key - the power grid's key
 * @param {number} units - units imported or exported
 * @returns {void}
 */
export function useGrid(town, key, units) {
  gridOf(town).usedToday += units;
  let left = units;
  for (const transformer of transformersOn(town, key)) {
    if (left <= 0) break;
    const room = Math.max(0, transformerCapacity(town, transformer) - (transformer.usedToday || 0));
    const taken = Math.min(room, left);
    transformer.usedToday = (transformer.usedToday || 0) + taken;
    left -= taken;
  }
}

/**
 * Whether what a line makes can go in and out of town: water never can, power only through a transformer on its own
 * grid (grid.js), anything else through a gateway.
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

/**
 * What a plant could make in a day: its output a day (its averages), or its full output in its first day (its crew is
 * on its way).
 *
 * @param {ProductionLine} line - a line making power or water
 * @returns {number} units a day
 */
export function plantADay(line) {
  if ((line.business.days || 0) < checkInsPerDay()) {
    return Math.max(line.profile.maxOutput, line.capEMA || 0, line.capT || 0);
  }
  return Math.max(line.capEMA || 0, line.capT || 0);
}

/**
 * What a grid could supply of a utility in a day: its plants' output and, for power, its transformers' (the whole
 * town's without a key).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} [key] - the grid's key
 * @returns {number} units a day
 */
export function supplyADay(town, good, key) {
  let total = 0;
  for (const line of linesMaking(town, good)) {
    if (key !== undefined && gridKeyOf(town, good, line.business.id) !== key) continue;
    total += plantADay(line);
  }
  if (good === 'power') {
    total += gridCapacity(town, key);
  }
  return total;
}

/**
 * An empty day's count of asks for one utility.
 *
 * @returns {{asked: number, refused: number, local: number, imported: number, ranOut: number, cantPay: number,
 *   cost: number}} the count
 */
function emptyTally() {
  return { asked: 0, refused: 0, local: 0, imported: 0, ranOut: 0, cantPay: 0, cost: 0 };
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
 * A home's or business's count of its asks for a utility today (made if it has none).
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the asker's id (a household, a business, or a line for its business)
 * @param {string} good - 'power' or 'water'
 * @returns {object|null} today's count, or null if there's no such node
 */
function tallyToday(town, id, good) {
  const node = holderOf(town, id);
  if (!node) {
    return null;
  }
  if (!node.gridTally) {
    node.gridTally = {};
  }
  if (!node.gridTally[good]) {
    node.gridTally[good] = { today: emptyTally(), yesterday: emptyTally() };
  }
  return node.gridTally[good].today;
}

/**
 * Counts what a purchase of a utility came to (production.js buyService): units from local plants and from outside,
 * units a household couldn't pay for, the rest of what it wanted as ran out, and what it paid.
 *
 * @param {Town} town - the simulation state
 * @param {string} buyerId - the buyer (a household or a line)
 * @param {string} good - 'power' or 'water'
 * @param {{wanted: number, local: number, imported: number, cantPay: number, cost: number}} result - the purchase
 * @returns {void}
 */
export function countPurchase(town, buyerId, good, result) {
  const tally = tallyToday(town, buyerId, good);
  if (!tally) {
    return;
  }
  tally.local += result.local;
  tally.imported += result.imported;
  tally.cantPay += result.cantPay;
  tally.cost += result.cost;
  const ranOut = Math.max(0, result.wanted - result.local - result.imported - result.cantPay);
  tally.ranOut += ranOut;
  // whether its latest purchase ran out (stage 3h: "power short" clears once its grid can serve it again)
  holderOf(town, buyerId).gridTally[good].lastRanOut = ranOut > 1e-9;
  countStep(town, good, buyerId, result.local + result.imported, ranOut);
}

/**
 * The start of a day on the grid (round.js, at the day's first check-in): each home's and business's counts become
 * yesterday's, the transformers' allowances start again, and the shares are worked out.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function startGridDay(town) {
  const grid = gridOf(town);
  for (const node of town.nodes) {
    if (!node.gridTally) continue;
    for (const good in node.gridTally) {
      node.gridTally[good].yesterday = node.gridTally[good].today;
      node.gridTally[good].today = emptyTally();
    }
  }
  grid.usedToday = 0;
  for (const transformer of transformers(town)) {
    transformer.usedToday = 0;
  }
  refreshGridShare(town);
}

/**
 * Works out each grid's share of power and water from its supply now and its homes' and businesses' asks in the last
 * day (the larger of yesterday's and today's so far): at every check-in, and at once when the layout changes or a
 * transformer or pylon is built or taken down, so new supply helps straight away. Also keeps the town-wide share and
 * asks, for a quick look.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function refreshGridShare(town) {
  const grid = gridOf(town);
  const asked = {};
  // the homes and open businesses on each power grid, for the news when one loses its supply
  const onGrid = {};
  for (const good of UTILITIES) {
    asked[good] = { yesterday: {}, today: {} };
  }
  for (const node of town.nodes) {
    if (node.gone) continue;
    const standing = node.lot && (node.kind === 'residence' || (node.kind === 'firm' && node.open));
    if (standing) {
      const key = gridKeyOf(town, 'power', node.id);
      if (!onGrid[key]) {
        onGrid[key] = [];
      }
      onGrid[key].push(node);
    }
    if (!node.gridTally) continue;
    for (const good of UTILITIES) {
      const tally = node.gridTally[good];
      if (!tally) continue;
      const key = gridKeyOf(town, good, node.id);
      asked[good].yesterday[key] = (asked[good].yesterday[key] || 0) + tally.yesterday.asked;
      asked[good].today[key] = (asked[good].today[key] || 0) + tally.today.asked;
    }
  }
  for (const good of UTILITIES) {
    const supply = {};
    for (const line of linesMaking(town, good)) {
      const key = gridKeyOf(town, good, line.business.id);
      supply[key] = (supply[key] || 0) + plantADay(line);
    }
    if (good === 'power') {
      for (const transformer of transformers(town)) {
        const key = gridKeyOf(town, good, transformer.id);
        supply[key] = (supply[key] || 0) + transformerCapacity(town, transformer);
      }
    }
    const keys = new Set([...Object.keys(supply), ...Object.keys(asked[good].yesterday), ...Object.keys(asked[good].today)]);
    const shares = {};
    let totalSupply = 0;
    let totalAsked = 0;
    let totalYesterday = 0;
    let totalToday = 0;
    for (const key of keys) {
      const supplied = supply[key] || 0;
      const wanted = Math.max(asked[good].yesterday[key] || 0, asked[good].today[key] || 0);
      shares[key] = shareOf(supplied, wanted);
      totalSupply += supplied;
      totalAsked += wanted;
      totalYesterday += asked[good].yesterday[key] || 0;
      totalToday += asked[good].today[key] || 0;
    }
    // a place on no grid gets nothing
    shares[NO_GRID] = 0;
    grid.shares[good] = shares;
    grid.share[good] = shareOf(totalSupply, totalAsked);
    grid.askedYesterday[good] = totalYesterday;
    grid.askedToday[good] = totalToday;
    if (good === 'power') {
      noteSupplyLost(town, onGrid, supply);
    }
  }
  grid.sharesVersion = town.map ? (town.map.layoutVersion || 0) : 0;
}

/**
 * The news when a power grid loses its supply (a split, or its last plant or transformer gone or unable to supply):
 * the homes and open businesses now on a grid with no supply that were on a supplied grid the last time the shares
 * were worked out, one line for each such grid. Keeps who is on a supplied grid now, for next time.
 *
 * @param {Town} town - the simulation state
 * @param {Object<string, Array<object>>} onGrid - the homes and open businesses on each power grid, by its key
 * @param {Object<string, number>} supply - what each power grid could supply in a day, by its key
 * @returns {void}
 */
function noteSupplyLost(town, onGrid, supply) {
  const grid = gridOf(town);
  const before = new Set(grid.supplied || []);
  const now = [];
  for (const key in onGrid) {
    const supplied = key !== NO_GRID && (supply[key] || 0) > 0;
    if (supplied) {
      for (const node of onGrid[key]) {
        now.push(node.id);
      }
      continue;
    }
    if (grid.supplied === null || key === NO_GRID) {
      continue;
    }
    const lost = onGrid[key].filter(node => before.has(node.id));
    if (lost.length) {
      let verb = 'are';
      if (onGrid[key].length === 1) {
        verb = 'is';
      }
      log(town, `Grid ${Number(key.slice(1)) + 1} lost its power: ${buildingCountWords(onGrid[key])} ${verb} cut off ` +
        'from supply. Lay pylons to a powered grid, or build a transformer.', 'bad');
    }
  }
  grid.supplied = now;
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

/**
 * A share from supply and asks: supply ÷ asked, at most 1; with nothing asked, 1 if there's any supply and 0 if not.
 *
 * @param {number} supplied - units a day
 * @param {number} wanted - units asked for in a day
 * @returns {number} from 0 to 1
 */
function shareOf(supplied, wanted) {
  if (wanted > 0) {
    return Math.min(1, supplied / wanted);
  }
  return supplied > 0 ? 1 : 0;
}

/**
 * A place's share of a utility now: its grid's (worked out again first if the map's layout changed since). A grid
 * nobody has asked on yet and with supply gets 1; one with no supply 0.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id
 * @returns {number} from 0 to 1
 */
export function shareAt(town, good, id) {
  const grid = gridOf(town);
  const version = town.map ? (town.map.layoutVersion || 0) : 0;
  if (grid.sharesVersion !== version) {
    refreshGridShare(town);
  }
  const key = gridKeyOf(town, good, id);
  const share = grid.shares[good][key];
  if (share === undefined) {
    return supplyADay(town, good, key) > 0 ? 1 : 0;
  }
  return share;
}

/**
 * A place's grid's share of a utility as last worked out, without working it out again (for the page: a read never
 * changes the town); null when the map's layout has changed since and the shares are out of date.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id
 * @returns {number|null} from 0 to 1, or null
 */
export function currentShare(town, good, id) {
  const grid = gridOf(town);
  const version = town.map ? (town.map.layoutVersion || 0) : 0;
  if (grid.sharesVersion !== version) {
    return null;
  }
  const key = gridKeyOf(town, good, id);
  const share = grid.shares[good][key];
  if (share === undefined) {
    return supplyADay(town, good, key) > 0 ? 1 : 0;
  }
  return share;
}

/**
 * A home or business asks for a utility: the ask is counted, and it gets its turn with its grid's share as the chance
 * (always when the share is 1, never when it is 0).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {number} units - the units it asks for
 * @param {string} askerId - who asks: a household or a business
 * @returns {boolean} true if it gets its turn now
 */
export function askGrid(town, good, units, askerId) {
  if (!town.utilityAskedThisRound) {
    town.utilityAskedThisRound = {};
  }
  town.utilityAskedThisRound[good] = (town.utilityAskedThisRound[good] || 0) + units;
  const tally = tallyToday(town, askerId, good);
  if (tally) {
    tally.asked += units;
  }
  const share = shareAt(town, good, askerId);
  let granted = town.rng() < share;
  if (share >= 1) {
    granted = true;
  } else if (share <= 0) {
    granted = false;
  }
  if (!granted) {
    if (tally) {
      tally.refused += units;
    }
    countStep(town, good, askerId, 0, units);
    turnedAwayLocally(town, good, units, gridKeyOf(town, good, askerId));
  }
  return granted;
}

/**
 * A request the grid turned down counts as customers turned away at the plants of that utility on the same grid (the
 * cheapest first), so a plant that can't keep up sees the demand it isn't meeting: it raises its price and hires, and
 * the town wants another (stage 3c). With no plant, the town's use (svcDemand, from what's asked) shows the need.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {number} units - the units asked for and not given
 * @param {string} key - the asker's grid
 * @returns {void}
 */
function turnedAwayLocally(town, good, units, key) {
  const local = linesMaking(town, good).filter(line => gridKeyOf(town, good, line.business.id) === key);
  if (!local.length) {
    return;
  }
  let cheapest = local[0];
  for (const line of local) {
    if (line.price < cheapest.price) {
      cheapest = line;
    }
  }
  cheapest.unmetT = (cheapest.unmetT || 0) + units;
}

/**
 * Each grid's figures, for the page (the Power overlay and the cards): one entry per power grid that has any building,
 * plus the water network. For each: its key and size in tiles; its buildings, plants and transformers; the most it can
 * supply in a day (plants at full output + transformers' capacity) and what it can supply now; for each plant and
 * transformer, why it supplies what it does (plantRows: crew, the jobs it wants filled, crew cap, output a day, the
 * most a day, price, sold today, whether it went without power or water); its share; today's and yesterday's counts
 * of asks added up (asked, refused, local, imported, ranOut, cantPay, cost); and unit costs (the cheapest local price,
 * the import price for power, the average paid yesterday).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<object>} the grids, power grids in number order then water
 */
export function gridReport(town) {
  const map = gridMap(town);
  const grid = gridOf(town);
  const entries = {};
  /**
   * The entry for a grid key (made if new).
   *
   * @param {string} key - the grid's key
   * @param {string} good - 'power' or 'water'
   * @returns {object} the entry
   */
  function entryFor(key, good) {
    if (!entries[key]) {
      let tiles = 0;
      if (good === 'power' && key !== NO_GRID) {
        tiles = map.tiles[Number(key.slice(1))] || 0;
      }
      entries[key] = {
        key, good, tiles, buildings: [], plants: [], transformers: [], plantRows: [], mostADay: 0, supplyADay: 0,
        share: grid.shares[good][key] ?? 0, today: emptyTally(), yesterday: emptyTally(), cheapestLocal: null,
        importPrice: good === 'power' ? importPrice(town, good) : null, averagePaid: null,
      };
    }
    return entries[key];
  }
  for (const node of town.nodes) {
    if (node.gone || !node.lot) continue;
    entryFor(gridKeyOf(town, 'power', node.id), 'power').buildings.push(node.id);
  }
  for (const good of UTILITIES) {
    for (const line of linesMaking(town, good)) {
      const entry = entryFor(gridKeyOf(town, good, line.business.id), good);
      entry.plants.push(line.id);
      entry.mostADay += line.profile.maxOutput;
      entry.supplyADay += plantADay(line);
      entry.plantRows.push({
        id: line.business.id, name: line.business.name, crew: staffCount(town, line), wanted: line.wanted || 0,
        maxCrew: line.profile.maxCrew,
        aDay: plantADay(line), mostADay: line.profile.maxOutput, price: line.price, soldToday: line.servedToday || 0,
        wentWithout: line.gridShort || null,
      });
      if (entry.cheapestLocal === null || line.price < entry.cheapestLocal) {
        entry.cheapestLocal = line.price;
      }
    }
  }
  for (const transformer of transformers(town)) {
    const entry = entryFor(gridKeyOf(town, 'power', transformer.id), 'power');
    entry.transformers.push(transformer.id);
    entry.mostADay += transformer.capacity;
    entry.supplyADay += transformerCapacity(town, transformer);
    let crew = 0;
    let wanted = 0;
    if (transformer.lines.length) {
      crew = staffCount(town, transformer.lines[0]);
      wanted = transformer.lines[0].wanted || 0;
    }
    entry.plantRows.push({
      id: transformer.id, name: transformer.name, crew, wanted, maxCrew: transformer.jobs || 0,
      aDay: transformerCapacity(town, transformer), mostADay: transformer.capacity, price: importPrice(town, 'power'),
      soldToday: transformer.usedToday || 0, wentWithout: null,
    });
  }
  for (const node of town.nodes) {
    if (!node.gridTally || node.gone) continue;
    for (const good of UTILITIES) {
      const tally = node.gridTally[good];
      if (!tally) continue;
      const entry = entryFor(gridKeyOf(town, good, node.id), good);
      for (const field in tally.today) {
        entry.today[field] += tally.today[field];
        entry.yesterday[field] += tally.yesterday[field];
      }
    }
  }
  entryFor(WATER_GRID, 'water');
  for (const key in entries) {
    const entry = entries[key];
    const bought = entry.yesterday.local + entry.yesterday.imported;
    if (bought > 0) {
      entry.averagePaid = entry.yesterday.cost / bought;
    }
  }
  return Object.values(entries).sort(function (a, b) {
    if (a.good !== b.good) {
      return a.good === 'power' ? -1 : 1;
    }
    if (a.key === NO_GRID || b.key === NO_GRID) {
      return a.key === NO_GRID ? 1 : -1;
    }
    return Number(a.key.slice(1) || 0) - Number(b.key.slice(1) || 0);
  });
}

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
 * @returns {{cost: number, capacity: number, jobs: number, upkeep: number}} the tier
 */
export function transformerTier(built) {
  const tiers = CIVIC_TYPES.transformer.tiers;
  return tiers[Math.min(built, tiers.length - 1)];
}

/**
 * Builds a transformer with its top-left tile at a position (build.js, when a draft is committed; town.js for a
 * starting town's): the town's next tier (its capacity, jobs and upkeep), owned by the town, with a line of operator
 * jobs if its tier needs them (their wage from its file, paid from its till and covered by the town fund).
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
    x: place.x, y: place.y, tier: built + 1, capacity: tier.capacity, jobs: tier.jobs, upkeep: tier.upkeep, usedToday: 0,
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
  refreshGridShare(town);
  const staffText = tier.jobs ? `, run by ${tier.jobs} operator${tier.jobs === 1 ? '' : 's'}` : '';
  const most = `${tier.capacity * SETTINGS.display.kWhPerPowerUnit} kWh a day`;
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
  refreshGridShare(town);
  decide(town, transformer, `Demolished: ${why}`);
  log(town, `${transformer.name} is taken down: ${why}.`, 'bad');
}
