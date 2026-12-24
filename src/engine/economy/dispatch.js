// dispatch.js: Each grid solved at a flow (stage 3i; flows.js runs it every street hour). In order:
//   1. DEMAND for the hour, per grid: its homes' day of load × the home profile's share of the hour (grid-till.js keeps
//      each grid's homes' load), and its businesses' draws: what each line makes in this flow (a farm, a grocery) or
//      offers in it (a café, over its open hours) × its recipe's power and water;
//   2. WATER'S PLAN: each water network takes its works' offers (a 24th of each one's day, round the clock) cheapest
//      first; what each works plans to pump needs power (its recipe), which joins its power grid's demand;
//   3. POWER, per grid: its plants' offers (a 24th of each one's day, as far as its oil goes) and its transformers' kW
//      at the import price, cheapest first until the hour's demand is met. Each supplier is paid its own price;
//      everyone on the grid pays the hour's average and gets the same satisfaction (supplied ÷ demand, at most 1).
//      Spare local power priced at or below the export price then goes out through the transformers' unused kW;
//   4. WATER, per network: each works pumps its plan × its power grid's satisfaction (a works at half power pumps at
//      most half), then the same average price and satisfaction;
//   5. MONEY AND GOODS: each business pays the till for what it got at its grid's average price and makes its goods ×
//      the lower of its power and water satisfactions (a café's offer is cut by the rest); the till pays each plant
//      its own price for what it supplied and the outside world for imports; the outside world pays for exports;
//      plants use their inputs; homes' share is taken from what the till holds for them;
//   6. THE RECORD: each grid's figures for the flow join town.grid.hours (the last time.flowsKept kept), and each grid's
//      and plant's busiest hour of the day is noted for the plants' decisions (plants.js).
// Figures in the record are units in the flow (a flow is an hour with six a check-in, so units are kW and litres an
// hour ÷ 100).

import { SETTINGS, UTILITIES, isUtilityGood, productOf, recipeOf } from '../core/config.js';
import { businesses, isUtility, staffOf } from '../core/queries.js';
import { flowMinutes } from '../core/time.js';
import { pay, sell, trade } from '../core/ledger.js';
import { exportPrice, importPrice } from './market.js';
import {
  countUse, emptyByGood, flowHours, gridKeyOf, gridOf, homeShareOfStep, keysVersion, plantPerHour, transformerCapacity,
  transformers,
} from './grid.js';
import { TILL_ID, ensureHomeLoad } from './grid-till.js';
import {
  cutServiceOffer, flowDue, inputFactor, makeDue, serviceUnitsInFlow, unitsInputsSupport, useInputs,
} from './production.js';
import { notePeaks } from './plants.js';
import { drawKindOf, rekeyGridRecord } from './grid-now.js';
import { staffPresence } from './travel.js';

/**
 * One flow on the grids (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {number} step - the flow step (time.js flowStepOf)
 * @returns {void}
 */
export function runGridFlow(town, step) {
  ensureHomeLoad(town);
  const grid = gridOf(town);
  rekeyGridRecord(town);
  const demand = emptyByGood();
  grid.draws = emptyByGood();

  /**
   * Adds to a grid's demand in this flow.
   *
   * @param {string} good - 'power' or 'water'
   * @param {string} key - the grid's key
   * @param {number} units - units asked for
   * @param {string} kind - who asked: one of DRAW_KINDS
   * @param {string} [businessId] - the business that asked, if one did
   * @returns {void}
   */
  function addDemand(good, key, units, kind, businessId) {
    if (!demand[good][key]) {
      demand[good][key] = { asked: 0, homes: 0, shops: 0, farms: 0, industry: 0 };
    }
    demand[good][key].asked += units;
    demand[good][key][kind] += units;
    if (businessId) {
      grid.draws[good][businessId] = (grid.draws[good][businessId] || 0) + units;
    }
  }

  // 1. demand: homes, then businesses
  const homeShare = homeShareOfStep(step);
  for (const good of UTILITIES) {
    for (const key in grid.homeLoad[good]) {
      const units = Math.max(0, grid.homeLoad[good][key]) * homeShare;
      if (units > 1e-12) {
        addDemand(good, key, units, 'homes');
      }
    }
  }
  const users = [];
  const plants = emptyByGood();
  for (const business of businesses(town)) {
    if (!business.open) continue;
    for (const line of business.lines) {
      if (isUtility(line)) {
        plants[productOf(line)][line.id] = line;
        continue;
      }
      const user = lineDraws(town, line, step);
      if (!user) continue;
      users.push(user);
      for (const good in user.wants) {
        addDemand(good, user.keys[good], user.wants[good], drawKindOf(business), business.id);
      }
    }
  }

  // 2. water's plan, and the power it needs
  const waterOffers = plantOffers(town, plants.water, 'water', step);
  const waterPlan = {};
  for (const key of new Set([...Object.keys(waterOffers), ...Object.keys(demand.water)])) {
    const asked = demand.water[key] ? demand.water[key].asked : 0;
    takeCheapestFirst(waterOffers[key] || [], asked);
    for (const offer of waterOffers[key] || []) {
      waterPlan[offer.line.id] = offer.supplied;
    }
  }
  const pumping = [];
  for (const id in plants.water) {
    const line = plants.water[id];
    const planned = waterPlan[id] || 0;
    const perUnit = recipeOf(line).inputs.power || 0;
    if (planned > 0 && perUnit > 0) {
      const user = {
        line, kind: 'works', units: planned, wants: { power: planned * perUnit / inputFactor(line) },
        keys: { power: gridKeyOf(town, 'power', line.business.id) },
      };
      pumping.push(user);
      addDemand('power', user.keys.power, user.wants.power, 'industry', line.business.id);
    }
  }

  // 3. power, per grid
  const solved = emptyByGood();
  const powerOffers = plantOffers(town, plants.power, 'power', step);
  addImportOffers(town, powerOffers);
  for (const key of new Set([...Object.keys(powerOffers), ...Object.keys(demand.power)])) {
    solved.power[key] = solveGrid(powerOffers[key] || [], demand.power[key]);
    exportSpare(town, powerOffers[key] || [], solved.power[key]);
  }

  // 4. water, per network: each works held to its power grid's satisfaction
  for (const user of pumping) {
    const power = solved.power[user.keys.power];
    user.powerShare = power ? power.s : 0;
  }
  const powerShareOf = {};
  for (const user of pumping) {
    powerShareOf[user.line.id] = user.powerShare;
  }
  for (const key in waterOffers) {
    for (const offer of waterOffers[key]) {
      const share = powerShareOf[offer.line.id] ?? (recipeOf(offer.line).inputs.power ? 0 : 1);
      offer.units = offer.units * share;
    }
  }
  for (const key of new Set([...Object.keys(waterOffers), ...Object.keys(demand.water)])) {
    solved.water[key] = solveGrid(waterOffers[key] || [], demand.water[key]);
  }

  // 5. money and goods
  for (const user of [...pumping, ...users]) {
    settleUser(town, user, solved);
  }
  for (const good of UTILITIES) {
    for (const key in solved[good]) {
      payPlants(town, good, solved[good][key]);
      const result = solved[good][key];
      // homes draw now what they paid ahead for: the till's hold for them goes down by it
      const homes = demand[good][key] ? demand[good][key].homes : 0;
      grid.tillOwed -= homes * result.s * (result.price || 0);
    }
  }

  // 6. the record, and the busiest hours
  const hour = { step, version: keysVersion(town) };
  for (const good of UTILITIES) {
    hour[good] = {};
    for (const key in solved[good]) {
      const result = solved[good][key];
      const wanted = demand[good][key] || {};
      hour[good][key] = {
        asked: result.asked, homes: wanted.homes || 0, shops: wanted.shops || 0, farms: wanted.farms || 0,
        industry: wanted.industry || 0, got: result.got,
        supply: result.supply, price: result.price, s: result.s, imported: result.imported,
        exported: result.exported,
      };
    }
  }
  grid.hours.push(hour);
  grid.solvedVersion = hour.version;
  while (grid.hours.length > SETTINGS.time.flowsKept) {
    grid.hours.shift();
  }
  notePeaks(town, step, hour, solved);
}

/**
 * What a line (not a plant) draws in a flow: a line making a storable good, what it makes in this flow (production.js
 * flowDue: the next part of its plan); a café or diner, its plan's share for the flow's open hours; × its recipe's
 * power and water. Null if it draws nothing.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line
 * @param {number} step - the flow step
 * @returns {object|null} {line, kind ('goods' or 'service'), units, wants: {good: units}, keys: {good: key}}
 */
export function lineDraws(town, line, step) {
  let kind = 'goods';
  let units = flowDue(town, line);
  if (units === null) {
    kind = 'service';
    units = serviceUnitsInFlow(line, step);
  }
  if (!(units > 0)) {
    return null;
  }
  const inputs = recipeOf(line).inputs || {};
  const wants = {};
  const keys = {};
  for (const good in inputs) {
    if (!isUtilityGood(good)) continue;
    wants[good] = units * inputs[good] / inputFactor(line);
    keys[good] = gridKeyOf(town, good, line.business.id);
  }
  return { line, kind, units, wants, keys, step };
}

/**
 * Each grid's plant offers for a flow: each open plant's day ÷ 24 × the flow's hours (plantPerHour), as far as its
 * inputs other than power go (a power plant's oil), at its own price.
 *
 * @param {Town} town - the simulation state
 * @param {Object<string, ProductionLine>} lines - the plants of one utility, by id
 * @param {string} good - 'power' or 'water'
 * @param {number} step - the flow step (for the wind)
 * @returns {Object<string, Array<object>>} by grid key: offers {line, transformer: null, units, full, price, id}
 */
function plantOffers(town, lines, good, step) {
  const offers = {};
  for (const id in lines) {
    const line = lines[id];
    const full = plantPerHour(town, line, step) * flowHours();
    const units = Math.max(0, Math.min(full, unitsInputsSupport(line)));
    const key = gridKeyOf(town, good, line.business.id);
    if (!offers[key]) {
      offers[key] = [];
    }
    offers[key].push({ line, transformer: null, units, full, price: line.price, id: line.id, supplied: 0, exported: 0 });
  }
  return offers;
}

/**
 * Adds each transformer's offer to its power grid's: its kW × the flow's hours, at the import price.
 *
 * @param {Town} town - the simulation state
 * @param {Object<string, Array<object>>} offers - the power offers by grid key; added to
 * @returns {void}
 */
function addImportOffers(town, offers) {
  const price = importPrice(town, 'power');
  if (price === null) {
    return;
  }
  for (const transformer of transformers(town)) {
    const units = transformerCapacity(town, transformer) * flowHours();
    if (!(units > 0)) continue;
    const key = gridKeyOf(town, 'power', transformer.id);
    if (!offers[key]) {
      offers[key] = [];
    }
    offers[key].push({ line: null, transformer, units, full: units, price, id: transformer.id, supplied: 0, exported: 0 });
  }
}

/**
 * Takes offers cheapest first (ties by id) until a demand is met: sets each offer's supplied.
 *
 * @param {Array<object>} offers - the grid's offers; sorted and changed in place
 * @param {number} asked - units asked for
 * @returns {number} units supplied
 */
export function takeCheapestFirst(offers, asked) {
  offers.sort((a, b) => a.price - b.price || (a.id < b.id ? -1 : 1));
  let remaining = asked;
  for (const offer of offers) {
    offer.supplied = Math.max(0, Math.min(offer.units, remaining));
    remaining -= offer.supplied;
  }
  return asked - Math.max(0, remaining);
}

/**
 * Solves one grid for a flow: offers cheapest first against the demand; its satisfaction (supplied ÷ demand, at most
 * 1; with nothing asked, 1 with supply and 0 without), the average price of what was supplied (with nothing supplied,
 * the cheapest offer's, or null), and what was imported.
 *
 * @param {Array<object>} offers - the grid's offers
 * @param {{asked: number, homes: number}|undefined} wanted - the grid's demand
 * @returns {{offers: Array<object>, asked: number, got: number, supply: number, s: number, price: (number|null),
 *   imported: number, exported: number}} the result
 */
export function solveGrid(offers, wanted) {
  const asked = wanted ? wanted.asked : 0;
  const got = takeCheapestFirst(offers, asked);
  let supply = 0;
  let cost = 0;
  let imported = 0;
  for (const offer of offers) {
    supply += offer.units;
    cost += offer.supplied * offer.price;
    if (offer.transformer) {
      imported += offer.supplied;
    }
  }
  let s;
  if (asked > 0) {
    s = Math.min(1, got / asked);
  } else {
    s = supply > 0 ? 1 : 0;
  }
  let price = null;
  if (got > 0) {
    price = cost / got;
  } else if (offers.length) {
    price = offers[0].price;
  }
  return { offers, asked, got, supply, s, price, imported, exported: 0 };
}

/**
 * Exports from a power grid after its demand is met: each local plant's spare offer, if its price is at or below the
 * export price, cheapest first, through its transformers' kW left unused this flow (imports and exports share them).
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} offers - the grid's offers, solved
 * @param {object} result - the grid's result (solveGrid); its exported is set
 * @returns {void}
 */
export function exportSpare(town, offers, result) {
  const price = exportPrice(town, 'power');
  if (price === null) {
    return;
  }
  let room = 0;
  for (const offer of offers) {
    if (offer.transformer) {
      room += offer.units - offer.supplied;
    }
  }
  for (const offer of offers) {
    if (room <= 1e-12) break;
    if (!offer.line || offer.price > price) continue;
    const spare = offer.units - offer.supplied;
    const out = Math.max(0, Math.min(spare, room));
    offer.exported = out;
    room -= out;
    result.exported += out;
  }
}

/**
 * The share of a flow's hour a line's staff were at work (travel.js staffPresence: lateness by hours missed, on the
 * streets only), added to its tally for its next review's lateShare. 1 where it doesn't apply.
 *
 * @param {Town} town - the simulation state
 * @param {object} user - from lineDraws (a water works' pumping has no step: 1)
 * @returns {number} from 0 to 1
 */
function linePresence(town, user) {
  if (user.step === undefined) {
    return 1;
  }
  const line = user.line;
  const start = user.step * flowMinutes();
  const presence = staffPresence(town, staffOf(town, line), line.profile.hours, start, start + flowMinutes());
  if (presence === null) {
    return 1;
  }
  line.presenceSum = (line.presenceSum || 0) + presence;
  line.presenceFlows = (line.presenceFlows || 0) + 1;
  return presence;
}

/**
 * A business's side of a flow: for each utility it draws, it pays the till for what it got (its draw × its grid's
 * satisfaction) at the grid's average price, and the count goes on its business's tally; then it makes its goods ×
 * the lower of its satisfactions (a café's offer is cut by the rest; a water works pumps what its water network took).
 *
 * @param {Town} town - the simulation state
 * @param {object} user - from lineDraws, or a water works' pumping
 * @param {object} solved - each grid's result, by utility and key
 * @returns {void}
 */
function settleUser(town, user, solved) {
  const line = user.line;
  let lowest = 1;
  let shortOf = null;
  for (const good in user.wants) {
    const result = solved[good][user.keys[good]];
    const share = result ? result.s : 0;
    const price = result && result.price !== null ? result.price : 0;
    const want = user.wants[good];
    const got = want * share;
    pay(town, line.id, TILL_ID, got * price, good);
    countUse(town, line.id, good, { asked: want, got, short: Math.max(0, want - got), cantPay: 0, cost: got * price });
    if (share < lowest) {
      lowest = share;
      shortOf = good;
    }
  }
  line.lastFlowShare = lowest;
  if (lowest < SETTINGS.status.okShare) {
    line.lastGridShort = town.round;
    line.gridShortNow = shortOf;
  } else {
    line.gridShortNow = null;
  }
  const presence = linePresence(town, user);
  if (user.kind === 'goods') {
    makeDue(town, line, user.units, lowest, presence);
  } else if (user.kind === 'service') {
    cutServiceOffer(line, user.units, lowest, presence);
  }
}

/**
 * The suppliers' side of a flow on one grid: the till pays each plant its own price for what it supplied, and the
 * outside world the import price for what the transformers brought in; the outside world pays the export price for
 * what went out. Plants use their inputs for what they made, and count it as made in the hour. A local plant that gave
 * all it could while the grid wanted more from beyond the local plants counts that as customers turned away (its
 * share by offer), so its price rises while it sells out.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {object} result - the grid's result (solveGrid)
 * @returns {void}
 */
function payPlants(town, good, result) {
  let localSupplied = 0;
  let fullOffers = 0;
  for (const offer of result.offers) {
    if (offer.line) {
      localSupplied += offer.supplied;
      if (offer.units > 0 && offer.supplied >= offer.units - 1e-9) {
        fullOffers += offer.units;
      }
    }
  }
  const localShort = Math.max(0, result.asked - localSupplied);
  const exportAt = good === 'power' ? exportPrice(town, good) : null;
  for (const offer of result.offers) {
    if (offer.transformer) {
      if (offer.supplied > 0) {
        trade(town, 'world', TILL_ID, good, offer.supplied, offer.price, null);
      }
      offer.transformer.lastHourImported = offer.supplied;
      offer.transformer.lastHourExported = 0;
      continue;
    }
    const line = offer.line;
    if (offer.supplied > 0) {
      sell(town, line, TILL_ID, good, offer.supplied, offer.price, null);
    }
    if (offer.exported > 0) {
      sell(town, line, 'world', good, offer.exported, exportAt, null);
      line.exportT = (line.exportT || 0) + offer.exported;
    }
    const made = offer.supplied + offer.exported;
    if (made > 0) {
      useInputs(town, line, made);
      line.made = (line.made || 0) + made;
      line.madeThisHour = (line.madeThisHour || 0) + made;
    }
    line.lastHourSupplied = offer.supplied;
    line.lastHourExported = offer.exported;
    line.lastHourOffer = offer.full;
    if (localShort > 1e-9 && fullOffers > 0 && offer.units > 0 && offer.supplied >= offer.units - 1e-9) {
      line.unmetT = (line.unmetT || 0) + localShort * offer.units / fullOffers;
    }
  }
  // exports through this grid's transformers, shared by their kW, for their cards
  if (result.exported > 0) {
    let room = 0;
    for (const offer of result.offers) {
      if (offer.transformer) {
        room += offer.units;
      }
    }
    for (const offer of result.offers) {
      if (offer.transformer && room > 0) {
        offer.transformer.lastHourExported = result.exported * offer.units / room;
      }
    }
  }
}
