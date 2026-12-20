// grid-till.js: The grid till and the homes' side of power and water (stage 3i).
//
// THE TILL is a node of its own (id TILL_ID, kind 'till'), so its money counts in the money check. Into it: what
// households pay ahead and top up, and what businesses pay as they draw (dispatch.js). Out of it: each plant's own
// price for what it supplied, the outside world's import price, and households' refunds. What it is left with at the
// end of a day, beyond what it holds for households' hours still to come (town.grid.tillOwed), goes to the town fund
// (or comes from it when short): "grid settlement" on the treasury.
//
// THE HOMES' LOAD. A household draws its home's power and water a day (needs.jsonc: by its home's type and quality),
// spread over the day by the home profile (grid.js homeShareOfStep). Each grid keeps what its homes draw a day
// (town.grid.homeLoad[good][key]), updated as each household is reviewed (its old load out, its new one in) and when
// it leaves; grid keys renumber after layout changes, so the totals are worked out afresh then (ensureHomeLoad).
//
// PAID AHEAD, SETTLED AT THE NEXT REVIEW. At its review a household:
//   1. settles the hours since its last review: what it drew in each (its load × the home profile × its grid's
//      satisfaction that hour) at that hour's average price, against what it paid ahead: a refund, or a top-up within
//      its means (what it can't pay the till absorbs, and the household counts it as couldn't pay);
//   2. pays ahead for the coming check-in: its expected draw (its day's load × the home profile over the check-in's
//      hours) × its grid's last average price, capped by its cash. A household that can't afford all of it gets that
//      share: its load is that share of its need, and the rest counts as "couldn't pay".

import { pay } from '../core/ledger.js';
import { households } from '../core/queries.js';
import { flowStepOf, flowsPerCheckIn } from '../core/time.js';
import { countUse, gridKeyOf, gridOf, gridPrice, homeShareOfStep, hourFigures, keysVersion } from './grid.js';
import { TOWN_FUND_ID } from './treasury.js';

/** The grid till's id. */
export const TILL_ID = 'gridTill';

/** What the till's end-of-day remainder is called in the ledger. */
export const GRID_SETTLEMENT_CATEGORY = 'grid settlement';

/**
 * Adds the grid till to a new town (createTown).
 *
 * @param {Town} town - the simulation state
 * @returns {Entity} the till's node
 */
export function addGridTill(town) {
  return town.add({ id: TILL_ID, kind: 'till', name: 'Grid till', emoji: '🧾', x: 0.86, y: 0.9, cash: 0 });
}

/**
 * The grid till's node.
 *
 * @param {Town} town - the simulation state
 * @returns {Entity} the node (its cash is the till)
 */
export function gridTill(town) {
  return town.byId[TILL_ID];
}

// --- the homes' load

/**
 * Makes sure each grid's homes' load (town.grid.homeLoad) is keyed by the grids as they are now: when the layout or the
 * roads have changed since, every household's load is moved to its grid's key now and the totals worked out afresh.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function ensureHomeLoad(town) {
  const grid = gridOf(town);
  const version = keysVersion(town);
  if (grid.loadVersion === version) {
    return;
  }
  const load = {};
  for (const good in grid.homeLoad) {
    load[good] = {};
  }
  for (const household of households(town)) {
    if (!household.utilityLoad) continue;
    for (const good in household.utilityLoad) {
      const entry = household.utilityLoad[good];
      entry.key = gridKeyOf(town, good, household.id);
      if (!load[good]) {
        load[good] = {};
      }
      load[good][entry.key] = (load[good][entry.key] || 0) + entry.daily;
    }
  }
  grid.homeLoad = load;
  grid.loadVersion = version;
}

/**
 * Sets what a household draws of a utility a day on its grid: its old load comes out of its grid's total, the new one
 * goes in (on its grid now).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} good - 'power' or 'water'
 * @param {number} daily - units a day it will draw (its need × the share it paid for)
 * @returns {void}
 */
function setLoad(town, household, good, daily) {
  ensureHomeLoad(town);
  const grid = gridOf(town);
  if (!household.utilityLoad) {
    household.utilityLoad = {};
  }
  const old = household.utilityLoad[good];
  if (old) {
    grid.homeLoad[good][old.key] = (grid.homeLoad[good][old.key] || 0) - old.daily;
  }
  const key = gridKeyOf(town, good, household.id);
  grid.homeLoad[good][key] = (grid.homeLoad[good][key] || 0) + daily;
  household.utilityLoad[good] = { key, daily };
}

/**
 * What a household drew of a utility since it last paid ahead, and what it cost: its load in each flow since (from its
 * grid's record: that flow's satisfaction and average price), with what it would have drawn at its full need.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} good - 'power' or 'water'
 * @returns {{drew: number, cost: number, wanted: number, paidFor: number}} units drawn, their cost in $, units its full
 *   need came to, and units its paid share came to
 */
function drawnSince(town, household, good) {
  const account = household.gridAccount && household.gridAccount[good];
  const result = { drew: 0, cost: 0, wanted: 0, paidFor: 0 };
  if (!account) {
    return result;
  }
  for (const hour of gridOf(town).hours) {
    if (hour.step < account.fromStep) continue;
    const figures = hourFigures(hour, good, account.key);
    const share = homeShareOfStep(hour.step);
    const paidFor = account.daily * share;
    const drew = paidFor * figures.s;
    result.wanted += account.need * share;
    result.paidFor += paidFor;
    result.drew += drew;
    result.cost += drew * (figures.price || 0);
  }
  return result;
}

/**
 * A household settles a utility for the hours since its last review (see the top of this file): a refund of what it
 * paid ahead beyond what it drew, or a top-up within its means. Its counts for the day get what it asked for, got, went
 * short of (its grid was short) and couldn't pay for. The till's money held for households' hours to come goes down by
 * what this household's account held.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} good - 'power' or 'water'
 * @returns {{wanted: number, drew: number}} units its need came to over those hours, and units it drew
 */
export function settleUtility(town, household, good) {
  const account = household.gridAccount && household.gridAccount[good];
  if (!account) {
    return { wanted: 0, drew: 0 };
  }
  const drawn = drawnSince(town, household, good);
  const grid = gridOf(town);
  const balance = account.paid - drawn.cost;
  grid.tillOwed -= balance;
  let unpaid = 0;
  if (balance > 0) {
    pay(town, TILL_ID, household.id, balance, good);
  } else if (balance < 0) {
    const topUp = Math.min(-balance, Math.max(0, household.cash));
    pay(town, household.id, TILL_ID, topUp, good);
    unpaid = -balance - topUp;
  }
  // couldn't pay: the part of its need it didn't pay ahead for, and the units a top-up it couldn't make would cover
  let cantPay = Math.max(0, drawn.wanted - drawn.paidFor);
  if (unpaid > 0 && drawn.cost > 0) {
    cantPay += drawn.drew * unpaid / drawn.cost;
  }
  countUse(town, household.id, good, {
    asked: drawn.wanted, got: drawn.drew, short: Math.max(0, drawn.paidFor - drawn.drew), cantPay,
    cost: drawn.cost - unpaid,
  });
  household.gridAccount[good] = null;
  return { wanted: drawn.wanted, drew: drawn.drew };
}

/**
 * A household pays ahead for a utility for the coming check-in (see the top of this file), and its load on its grid
 * becomes its need × the share it could pay for.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} good - 'power' or 'water'
 * @param {number} need - units a day its home uses
 * @returns {number} the share of its need it paid for, from 0 to 1
 */
export function payAhead(town, household, good, need) {
  const fromStep = flowStepOf(town.round, ((town.queue && town.queue.flowsDone) || 0) + 1);
  let share = 0;
  for (let index = 0; index < flowsPerCheckIn(); index++) {
    share += homeShareOfStep(fromStep + index);
  }
  const key = gridKeyOf(town, good, household.id);
  const expected = need * share * gridPrice(town, good, key);
  let paid = 0;
  if (expected > 0) {
    paid = Math.min(expected, Math.max(0, household.cash));
    pay(town, household.id, TILL_ID, paid, good);
  }
  let paidShare = 1;
  if (expected > 0) {
    paidShare = paid / expected;
  }
  gridOf(town).tillOwed += paid;
  setLoad(town, household, good, need * paidShare);
  if (!household.gridAccount) {
    household.gridAccount = {};
  }
  household.gridAccount[good] = { paid, need, daily: need * paidShare, key, fromStep };
  return paidShare;
}

/**
 * A household's power and water at its review: for each, it settles the hours since its last review, then pays ahead
 * for the coming check-in. What it drew over the settled hours is what its needs score counts.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Object<string, number>} dayAmounts - its home's needs a day, by need key
 * @param {Array<object>} utilityNeeds - the needs bought as utilities (needs.js NEEDS with buying 'utility')
 * @returns {Object<string, {wanted: number, drew: number}>} by need key: units its need came to over the settled
 *   hours, and units it drew
 */
export function householdUtilities(town, household, dayAmounts, utilityNeeds) {
  const result = {};
  for (const need of utilityNeeds) {
    const good = need.goods[0];
    result[need.key] = settleUtility(town, household, good);
    payAhead(town, household, good, dayAmounts[need.key] || 0);
  }
  return result;
}

/**
 * A household leaving town (or gone): its load comes off its grid, and what the till held for its hours still to come
 * stays in the till (it goes to the fund at the end of the day).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
export function dropHouseholdUtilities(town, household) {
  ensureHomeLoad(town);
  const grid = gridOf(town);
  for (const good in household.utilityLoad || {}) {
    const old = household.utilityLoad[good];
    if (old) {
      grid.homeLoad[good][old.key] = (grid.homeLoad[good][old.key] || 0) - old.daily;
    }
  }
  household.utilityLoad = {};
  for (const good in household.gridAccount || {}) {
    const account = household.gridAccount[good];
    if (account) {
      grid.tillOwed -= account.paid - drawnSince(town, household, good).cost;
    }
  }
  household.gridAccount = {};
}

/**
 * The till at the end of a day (round.js, at the day's first check-in): what it holds beyond households' hours still
 * to come goes to the town fund, or the fund tops it up when short ("grid settlement").
 *
 * @param {Town} town - the simulation state
 * @returns {number} what went to the fund in $ (negative when the fund paid in)
 */
export function settleTill(town) {
  const till = gridTill(town);
  if (!till) {
    return 0;
  }
  const remainder = till.cash - gridOf(town).tillOwed;
  if (remainder > 0) {
    pay(town, TILL_ID, TOWN_FUND_ID, remainder, GRID_SETTLEMENT_CATEGORY);
  } else if (remainder < 0) {
    pay(town, TOWN_FUND_ID, TILL_ID, -remainder, GRID_SETTLEMENT_CATEGORY);
  }
  return remainder;
}
