// grid-now.js: Each grid as it stands this minute (stage 5b; owner, 24 Dec 2026: "you connect the grid and places still
// moan"). The grids are solved at each flow, once an hour. Between flows the latest hour's figures hold; but once
// something has been built that changes a grid (a plant, a transformer, pylons, pipes, a road, a demolition), they no
// longer do, so each grid is worked out afresh from what its homes and businesses are drawing this hour and what its
// plants and transformers can supply now. It is only a reading: no money moves and nothing about the town changes.
//
// A layout change also renumbers the grids, so what the record keeps by grid (the last day's hours, for the chart) is
// carried over to each grid's new number (rekeyGridRecord, when a draft is built and at each flow).

import { BUSINESS_TYPES, SETTINGS, UTILITIES } from '../core/config.js';
import { businesses, households, linesMaking } from '../core/queries.js';
import { stepNow } from './wind.js';
import {
  NO_GRID, emptyByGood, flowHours, gridCapacity, gridKeyOf, gridOf, hasSupply, homeShareOfStep, keysVersion,
  lastHourOf, plantPerHour, plantsOn,
} from './grid.js';

/** Who draws power and water, for the day's chart: homes, then businesses by the kind of land they stand on. */
export const DRAW_KINDS = ['homes', 'shops', 'farms', 'industry'];

/**
 * Which of DRAW_KINDS a business counts in, by its zone (the town's own works are industry).
 *
 * @param {Business} business - the business
 * @returns {string} 'shops', 'farms' or 'industry'
 */
export function drawKindOf(business) {
  const zone = BUSINESS_TYPES[business.type].zone;
  if (zone === 'commercial') {
    return 'shops';
  }
  if (zone === 'agricultural') {
    return 'farms';
  }
  return 'industry';
}

// the readings worked out afresh, by town
const freshReadings = new WeakMap();

/**
 * Whether the latest flow's figures still describe the grids: nothing has changed the layout since.
 *
 * @param {Town} town - the simulation state
 * @returns {boolean} true if they do
 */
function lastHourHolds(town) {
  const grid = gridOf(town);
  return grid.hours.length > 0 && grid.solvedVersion === keysVersion(town);
}

/**
 * A grid's figures now: what is asked of it this hour, what it can supply, what it delivers and the share everyone on
 * it gets; from the latest flow while that still holds, or worked out afresh once something has been built.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {{asked: number, supply: number, got: number, s: number, fresh: boolean}} units an hour's flow, the share
 *   (from 0 to 1), and whether it was worked out afresh
 */
export function gridNow(town, good, key) {
  if (key === NO_GRID) {
    return { asked: 0, supply: 0, got: 0, s: 0, fresh: false };
  }
  if (lastHourHolds(town)) {
    const last = lastHourOf(town, good, key);
    if (last) {
      return { asked: last.asked, supply: last.supply, got: last.got, s: last.s, fresh: false };
    }
  }
  // worked out once for every building on the grid, until the town moves on (a cache, kept apart from the town's state)
  const moment = `${keysVersion(town)}|${town.nodes.length}|${town.round}|${town.queue ? town.queue.next : 0}`;
  let readings = freshReadings.get(town);
  if (!readings || readings.moment !== moment) {
    readings = { moment, byKey: new Map() };
    freshReadings.set(town, readings);
  }
  const id = good + '|' + key;
  if (!readings.byKey.has(id)) {
    readings.byKey.set(id, readFresh(town, good, key));
  }
  return readings.byKey.get(id);
}

/**
 * A grid's figures worked out afresh: this hour's draw of its homes and what its businesses drew in the latest hour,
 * against what its plants and transformers can supply now.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {object} the figures (see gridNow)
 */
function readFresh(town, good, key) {
  const step = stepNow(town);
  let asked = 0;
  for (const household of households(town)) {
    const load = household.utilityLoad && household.utilityLoad[good];
    if (load && gridKeyOf(town, good, household.id) === key) {
      asked += load.daily * homeShareOfStep(step);
    }
  }
  const drew = (gridOf(town).draws || {})[good] || {};
  for (const id in drew) {
    const business = town.byId[id];
    if (business && business.open && gridKeyOf(town, good, id) === key) {
      asked += drew[id];
    }
  }
  let supply = 0;
  for (const line of plantsOn(town, good, key)) {
    let share = 1;
    if (good === 'water') {
      // a water works pumps no more than its power allows
      share = gridNow(town, 'power', gridKeyOf(town, 'power', line.business.id)).s;
    }
    supply += plantPerHour(town, line, step) * flowHours() * share;
  }
  if (good === 'power') {
    supply += gridCapacity(town, key) * flowHours();
  }
  const got = Math.min(asked, supply);
  let s = supply > 0 ? 1 : 0;
  if (asked > 0) {
    s = Math.min(1, supply / asked);
  }
  return { asked, supply, got, s, fresh: true };
}

/**
 * The share of what it asks for that a place gets now: its grid's (gridNow), the same for every building on it; 0 on no
 * grid, or one with no supply.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's or agent's id
 * @returns {number} from 0 to 1
 */
export function currentShare(town, good, id) {
  return gridNow(town, good, gridKeyOf(town, good, id)).s;
}

/**
 * How a place stands for a utility, in one word: 'none' (on no grid, or one nothing supplies: not connected), 'short'
 * (its grid can't meet this hour) or 'on'.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a building's id
 * @returns {string} 'none', 'short' or 'on'
 */
export function connectionOf(town, good, id) {
  const key = gridKeyOf(town, good, id);
  if (!hasSupply(town, good, key)) {
    return 'none';
  }
  return gridNow(town, good, key).s >= SETTINGS.status.okShare ? 'on' : 'short';
}

// --- the record, kept by grid through changes of layout

/**
 * Which grid each building is on now, for both utilities (town.grid.keyOf), kept so a later change of layout can tell
 * where each grid went.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function noteGridKeys(town) {
  const grid = gridOf(town);
  grid.keyOf = emptyByGood();
  for (const node of town.nodes) {
    if (node.gone || !node.lot) continue;
    for (const good of UTILITIES) {
      grid.keyOf[good][node.id] = gridKeyOf(town, good, node.id);
    }
  }
  grid.keyOfVersion = keysVersion(town);
}

/**
 * Adds one grid's figures for an hour to another's (two grids joined into one): amounts add up, the price is what each
 * unit cost on average, the share what was got of what was asked.
 *
 * @param {object} into - the figures added to
 * @param {object} from - the figures to add
 * @returns {void}
 */
function addFigures(into, from) {
  const cost = into.got * (into.price || 0) + from.got * (from.price || 0);
  for (const field of ['asked', 'got', 'supply', 'imported', 'exported', ...DRAW_KINDS]) {
    into[field] = (into[field] || 0) + (from[field] || 0);
  }
  if (into.got > 0) {
    into.price = cost / into.got;
  }
  if (into.asked > 0) {
    into.s = Math.min(1, into.got / into.asked);
  }
}

/**
 * Carries the grids' record over a change of layout: each grid's hours go to the grid most of its buildings are on now
 * (grids joined together add up; a part split off starts a record of its own).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function rekeyGridRecord(town) {
  const grid = gridOf(town);
  if (grid.keyOfVersion === keysVersion(town)) {
    return;
  }
  if (grid.keyOf) {
    for (const good of UTILITIES) {
      const counts = {};
      for (const id in grid.keyOf[good]) {
        const node = town.byId[id];
        if (!node || node.gone || !node.lot) continue;
        const was = grid.keyOf[good][id];
        const now = gridKeyOf(town, good, id);
        if (!counts[was]) counts[was] = {};
        counts[was][now] = (counts[was][now] || 0) + 1;
      }
      const movedTo = {};
      for (const was in counts) {
        movedTo[was] = Object.keys(counts[was]).sort((a, b) => counts[was][b] - counts[was][a] || (a < b ? -1 : 1))[0];
      }
      for (const hour of grid.hours) {
        const moved = {};
        for (const was in hour[good] || {}) {
          const now = movedTo[was];
          if (!now) continue;
          if (moved[now]) {
            addFigures(moved[now], hour[good][was]);
          } else {
            moved[now] = { ...hour[good][was] };
          }
        }
        hour[good] = moved;
      }
    }
  }
  noteGridKeys(town);
}

// --- why a grid is asked for this much

/**
 * Why a grid is asked for as much, or as little, as it is this hour (owner: "when demand is low it's hard to figure
 * out why"): how it compares with its busiest hour of the last day, and the reasons, each a count the town bears out.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry of gridReport
 * @returns {{level: string, hourOfDay: number, reasons: Array<{key: string, count: number, of: number}>}|null} level:
 *   'low' (under half its busiest hour), 'busiest' (within a tenth of it) or 'usual'; the reasons: 'homesQuiet',
 *   'homesBusy', 'shut' (businesses closed at this hour), 'noStaff' (open hours, but nobody works there), 'idle' (staffed
 *   and open, but making nothing); null before the grid has a record
 */
export function whyDemand(town, entry) {
  const busiest = Math.max(0, ...entry.hours.map(hour => hour.asked));
  if (!(busiest > 0)) {
    return null;
  }
  const step = entry.now.fresh ? stepNow(town) : entry.hours[entry.hours.length - 1].step;
  const hourOfDay = step * flowHours() % 24;
  const share = entry.now.asked / busiest;
  let level = 'usual';
  if (share < 0.5) {
    level = 'low';
  } else if (share >= 0.9) {
    level = 'busiest';
  }
  const reasons = [];
  const onGrid = new Set(entry.buildings);
  const homes = households(town).filter(household => onGrid.has(household.home)).length;
  // the home profile's share of this hour against an even day's
  const homesDraw = homeShareOfStep(step) * 24 / flowHours();
  if (homes && homesDraw < 0.7) {
    reasons.push({ key: 'homesQuiet', count: homes, of: homes });
  } else if (homes && homesDraw > 1.3) {
    reasons.push({ key: 'homesBusy', count: homes, of: homes });
  }
  const counts = { shut: 0, noStaff: 0, idle: 0 };
  let total = 0;
  const drew = (gridOf(town).draws || {})[entry.good] || {};
  const plants = new Set(linesMaking(town, entry.good).map(line => line.business.id));
  for (const business of businesses(town)) {
    if (!business.open || !onGrid.has(business.id) || plants.has(business.id)) continue;
    total++;
    if (drew[business.id] > 0) continue;
    const openNow = business.lines.some(function (line) {
      const [from, to] = line.profile.hours || [0, 24];
      return hourOfDay >= from && hourOfDay < to;
    });
    if (!openNow) {
      counts.shut++;
    } else if (!business.lines.some(line => line.workers > 0)) {
      counts.noStaff++;
    } else {
      counts.idle++;
    }
  }
  for (const key of ['shut', 'noStaff', 'idle']) {
    if (counts[key]) {
      reasons.push({ key, count: counts[key], of: total });
    }
  }
  return { level, hourOfDay, reasons };
}
