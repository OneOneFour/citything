// status.js: What holds a building back, from one function (stage 3f, proposal 5; the owner, 19 Dec 2026: "it's hard
// to identify ... what is working or what is not working"). causesOf(town, building) gives every cause that holds a
// business, home or transformer back, most pressing first, each with its numbers; householdCauses(town, household) the
// same for one household. The map's icon above each building, a card's status pill and why line, and the economy
// graph's warning all read them, so they always agree. It replaces the four "why" systems before it (the map badges, the
// card's status sentences, the graph's own warning and businessWhy).
//
// It sits beside town.js, not in economy/, because it reads the road links (cut off), the power grids and the staff's
// commutes as well as the economy. It is read-only and keeps no state: every cause reads smoothed figures (profitEMA,
// util, speed) or the day's tallies (power and water asked and got today and yesterday), so none flickers and nothing
// new is saved. Thresholds are in settings.jsonc "status".
//
// The causes, in priority order (the first is the building's icon; a card lists them all):
//   closed          a business that has closed (its closing reason)
//   cutOff          no route to the road out
//   powerShort      it got less power than it asked for, over today and yesterday, and its grid is still short now: its
//                   latest hour's satisfaction is under status.okShare (stage 3i: fixing the grid clears it within the
//                   hour); the numbers name the grid, and whether it has no
//                   supply at all
//   waterShort      the same, for water
//   cantAfford      a home's household couldn't pay for power or water
//   noStaff         nobody employed (a transformer: none of its operators)
//   staffLimit      labour limits a line's output and one of its jobs has been open over status.vacantDays
//   staffSlow       a line's staff work at under status.slowBelow speed (their happiness)
//   staffLate       its staff got to work late (stage 5: by real commutes on the streets), costing a line more than
//                   status.lateLostShareAbove of its staff's hours; the numbers say how many were late today and by how
//                   long
//   heldUp          deliveries held up (stage 5): loads to it, or its exports to the road out, on the way more than
//                   status.heldUpMinutes longer than a clear road takes (economy/loads.js); the numbers name the loads,
//                   so the page can show where their trucks are waiting
//   inputsShort     a line's inputs held it to less than its staff could make and it planned (line.inputShort); since
//                   stage 3j the numbers say how many units of the input it couldn't afford, if its cash ran out
//   fewCustomers    a line selling in town is under status.fewCustomersBelow busy, with staff, inputs, power and water
//                   fine (not cut short by its grid in the last day)
//   overcharging    a private power plant or water works charging over 2× its cost (stage 3e)
//   losingMoney     losing money on its average, open status.losingDays or more (never a public utility, whose costs
//                   the town fund pays: stage 3j)
//   openedToday     open less than a day: no figures yet
//   outOfWork       (homes and households) nobody in a household has had a job for status.outOfWorkDays
//   sellingOut      not a problem: a sign of opportunity (customers turned away), always listed last
// Red ("block") causes stop a building working: closed, cut off, power, water, no staff, short of inputs. The rest are
// amber ("warn"); selling out is "opportunity".

import { GOODS, SETTINGS, isExporter, isUtilityGood, maxOutputOf, productOf, recipeOf } from './core/config.js';
import { isOwner, residentsOf, staffCount, staffOf } from './core/queries.js';
import { checkInsInDays, checkInsPerDay } from './core/time.js';
import { TOWN_FUND_ID, averagingCheckIns } from './core/ledger.js';
import { isCutOff } from './world/roadgraph.js';
import {
  gridKeyOf, gridNumber, hasSupply, townHasSupply, transformerCapacity,
} from './economy/grid.js';
import { connectionOf } from './economy/grid-now.js';
import { moneyToDrawOn, overchargeText, overcharging } from './economy/business.js';
import { expectedSales, scarcestInput } from './economy/production.js';
import { clockMinute, loadsFor, minutesLate } from './economy/loads.js';
import { lateToday } from './economy/travel.js';

/** Each cause's severity and its short label (for the map's key and the card's pill), in priority order. */
export const CAUSES = {
  closed: { severity: 'block', label: 'closed' },
  cutOff: { severity: 'block', label: 'cut off: no road out' },
  powerShort: { severity: 'block', label: 'power short' },
  waterShort: { severity: 'block', label: 'water short' },
  cantAfford: { severity: 'warn', label: 'can’t afford power or water' },
  noStaff: { severity: 'block', label: 'no staff' },
  staffLimit: { severity: 'warn', label: 'staff are the limit' },
  staffSlow: { severity: 'warn', label: 'staff slow' },
  staffLate: { severity: 'warn', label: 'staff late' },
  heldUp: { severity: 'warn', label: 'deliveries held up' },
  inputsShort: { severity: 'block', label: 'short of inputs' },
  fewCustomers: { severity: 'warn', label: 'few customers' },
  overcharging: { severity: 'warn', label: 'overcharging' },
  losingMoney: { severity: 'warn', label: 'losing money' },
  openedToday: { severity: 'warn', label: 'opened today' },
  outOfWork: { severity: 'warn', label: 'out of work' },
  sellingOut: { severity: 'opportunity', label: 'selling out' },
};

/** The causes in priority order. */
export const CAUSE_ORDER = Object.keys(CAUSES);

/**
 * One cause, with its severity and numbers.
 *
 * @param {string} cause - a key of CAUSES
 * @param {object} [numbers] - its figures
 * @returns {{cause: string, severity: string, numbers: object}} the entry
 */
function entry(cause, numbers) {
  return { cause, severity: CAUSES[cause].severity, numbers: numbers || {} };
}

/**
 * Sorts entries into priority order (CAUSE_ORDER).
 *
 * @param {Array<{cause: string}>} entries - the entries (sorted in place)
 * @returns {Array<{cause: string}>} the same list
 */
function inPriorityOrder(entries) {
  return entries.sort(function (a, b) {
    return CAUSE_ORDER.indexOf(a.cause) - CAUSE_ORDER.indexOf(b.cause);
  });
}

/**
 * What holds a building back: every cause, most pressing first (empty when it is running well).
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a business, home or transformer
 * @returns {Array<{cause: string, severity: string, numbers: object}>} the causes
 */
export function causesOf(town, building) {
  if (!building || building.gone) {
    return [];
  }
  if (building.kind === 'firm') {
    return businessCauses(town, building);
  }
  if (building.kind === 'residence') {
    return homeCauses(town, building);
  }
  if (building.kind === 'civic' && building.type === 'transformer') {
    return transformerCauses(town, building);
  }
  return [];
}

/**
 * The building's main cause (its icon and pill): the first that isn't an opportunity, or null when it runs well.
 *
 * @param {Array<{cause: string, severity: string}>} causes - from causesOf
 * @returns {{cause: string, severity: string, numbers: object}|null} the entry
 */
export function mainCause(causes) {
  for (const found of causes) {
    if (found.severity !== 'opportunity') {
      return found;
    }
  }
  return null;
}

/**
 * Whether a building stands on the map but no road leads from it to the road out.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a building
 * @returns {boolean} true if cut off
 */
function cutOff(town, building) {
  return Boolean(building.lot) && isCutOff(town, building);
}

// --- power and water

/**
 * What some askers asked for of a utility over today and yesterday, and what became of it (grid.js countUse): asked,
 * got, short (their grid was short) and couldn't pay.
 *
 * @param {Array<object>} askers - the households or business whose tallies count
 * @param {string} good - 'power' or 'water'
 * @returns {{asked: number, got: number, short: number, cantPay: number}} units
 */
export function utilityTally(askers, good) {
  const total = { asked: 0, got: 0, short: 0, cantPay: 0 };
  for (const asker of askers) {
    const tally = asker.gridTally && asker.gridTally[good];
    if (!tally) {
      continue;
    }
    for (const day of [tally.today, tally.yesterday]) {
      if (!day) continue;
      total.asked += day.asked || 0;
      total.got += day.got || 0;
      total.short += day.short || 0;
      total.cantPay += day.cantPay || 0;
    }
  }
  return total;
}

/**
 * Who asks for power and water for a building: a home's households, or the business itself.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a home or business
 * @returns {Array<object>} the askers
 */
function askersOf(town, building) {
  if (building.kind === 'residence') {
    return residentsOf(town, building);
  }
  return [building];
}

/**
 * The "power short" or "water short" cause for some askers: at once when nothing supplies their grid (not connected);
 * otherwise when they got under status.okShare of what they asked for over today and yesterday because their grid was
 * short (what couldn't be paid for is its own cause) and it is short now too. Now is this minute (grid-now.js
 * connectionOf), so building what it needs clears it as soon as Build is pressed (stage 5b). The grid is named, and
 * whether it has no supply at all.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} askers - households or a business
 * @param {string} placeId - the building (or household) whose grid counts
 * @param {string} good - 'power' or 'water'
 * @returns {object|null} the entry, or null
 */
function utilityCause(town, askers, placeId, good) {
  if (!askers.length) {
    return null;
  }
  const standing = connectionOf(town, good, placeId);
  if (standing === 'on') {
    return null;
  }
  const tally = utilityTally(askers, good);
  const short = tally.short;
  let share = 0;
  if (tally.asked > 0) {
    share = 1 - short / tally.asked;
  }
  if (standing === 'short' && (!(tally.asked > 0) || share >= SETTINGS.status.okShare)) {
    return null;
  }
  const key = gridKeyOf(town, good, placeId);
  const grid = gridNumber(key);
  const noSupply = !hasSupply(town, good, key);
  let townHasNone = false;
  if (noSupply) {
    townHasNone = !townHasSupply(town, good);
  }
  let cause = 'waterShort';
  if (good === 'power') {
    cause = 'powerShort';
  }
  return entry(cause, { good, asked: tally.asked, short, share, grid, noSupply, townHasNone });
}

/**
 * The "can't afford power or water" cause for some households, if any couldn't pay for some of either over today and
 * yesterday.
 *
 * @param {Array<object>} households - the households
 * @returns {object|null} the entry, or null
 */
function affordCause(households) {
  let units = 0;
  let who = 0;
  const goods = [];
  for (const good of ['power', 'water']) {
    const tally = utilityTally(households, good);
    if (tally.cantPay > 0) {
      units += tally.cantPay;
      goods.push(good);
    }
  }
  for (const household of households) {
    const power = utilityTally([household], 'power');
    const water = utilityTally([household], 'water');
    if (power.cantPay > 0 || water.cantPay > 0) {
      who++;
    }
  }
  if (!who) {
    return null;
  }
  return entry('cantAfford', { households: who, of: households.length, goods, units });
}

// --- homes and households

/**
 * Whether a household counts as out of work: nobody in it has had a job for status.outOfWorkDays, and it isn't an
 * owner living off a business's profits or rent.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if out of work that long
 */
export function isLongOutOfWork(town, household) {
  if ((household.unempRounds || 0) < checkInsInDays(SETTINGS.status.outOfWorkDays)) {
    return false;
  }
  return !isOwner(town, household);
}

/**
 * What holds a home back: cut off, power or water short, a household that can't pay its bills, households out of work.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @returns {Array<object>} the causes
 */
function homeCauses(town, home) {
  const found = [];
  if (cutOff(town, home)) {
    found.push(entry('cutOff'));
  }
  const living = residentsOf(town, home);
  if (!living.length) {
    return found;
  }
  for (const good of ['power', 'water']) {
    const short = utilityCause(town, living, home.id, good);
    if (short) {
      short.numbers.households = living.length;
      found.push(short);
    }
  }
  const afford = affordCause(living);
  if (afford) {
    found.push(afford);
  }
  const outOfWork = living.filter(household => isLongOutOfWork(town, household));
  if (outOfWork.length) {
    let longest = 0;
    for (const household of outOfWork) {
      longest = Math.max(longest, household.unempRounds || 0);
    }
    found.push(entry('outOfWork', { households: outOfWork.length, of: living.length, longestCheckIns: longest }));
  }
  return inPriorityOrder(found);
}

/**
 * What holds a household back, for its own card: power or water short, can't pay its bills, out of work.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {Array<object>} the causes
 */
export function householdCauses(town, household) {
  const found = [];
  for (const good of ['power', 'water']) {
    const short = utilityCause(town, [household], household.id, good);
    if (short) {
      short.numbers.households = 1;
      found.push(short);
    }
  }
  const afford = affordCause([household]);
  if (afford) {
    found.push(afford);
  }
  if (isLongOutOfWork(town, household)) {
    found.push(entry('outOfWork', { households: 1, of: 1, longestCheckIns: household.unempRounds || 0 }));
  }
  return inPriorityOrder(found);
}

// --- transformers

/**
 * What holds a transformer back: cut off from the road out, or none of its operators at work.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {Array<object>} the causes
 */
function transformerCauses(town, transformer) {
  if (transformerCapacity(town, transformer) > 0) {
    return [];
  }
  if (cutOff(town, transformer)) {
    return [entry('cutOff')];
  }
  let wage = null;
  if (transformer.lines.length) {
    wage = transformer.lines[0].wage;
  }
  return [entry('noStaff', { jobs: transformer.jobs || 0, wage, transformer: true })];
}

// --- businesses

/**
 * What holds a business back: every cause from closed to selling out (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {Array<object>} the causes, most pressing first
 */
function businessCauses(town, business) {
  if (!business.open) {
    const closing = (business.decisions || []).find(decision => decision.text.startsWith('Closed'));
    let text = 'Closed';
    let round = null;
    if (closing) {
      text = closing.text;
      round = closing.round;
    }
    return [entry('closed', { text, round })];
  }
  const found = [];
  if (cutOff(town, business)) {
    found.push(entry('cutOff'));
  }
  for (const good of ['power', 'water']) {
    const short = utilityCause(town, [business], business.id, good);
    if (short) {
      found.push(short);
    }
  }
  let staff = 0;
  let jobs = 0;
  for (const line of business.lines) {
    staff += staffCount(town, line);
    jobs += line.wanted || 0;
  }
  if (!staff) {
    let wage = null;
    if (business.lines.length) {
      wage = business.lines[0].wage;
    }
    found.push(entry('noStaff', { jobs, wage }));
  }
  const reviewedADay = (business.days || 0) >= checkInsPerDay();
  for (const line of business.lines) {
    lineCauses(town, business, line, reviewedADay, found);
  }
  heldUpCause(town, business, found);
  // a public utility (the town water works) never shows as losing money: the town fund pays its costs (stage 3j)
  const publicUtility = business.owner === TOWN_FUND_ID;
  if (!publicUtility && (business.days || 0) >= checkInsInDays(SETTINGS.status.losingDays) &&
    (business.profitEMA || 0) < 0) {
    const loss = -business.profitEMA;
    const money = moneyADay(business);
    found.push(entry('losingMoney', {
      loss, drawOn: moneyToDrawOn(business), overDays: Math.min(business.days, averagingCheckIns()) / checkInsPerDay(),
      sales: money.sales, biggestCost: money.biggestCost,
    }));
  }
  if (!reviewedADay) {
    found.push(entry('openedToday'));
  }
  return inPriorityOrder(onePerCause(found));
}

/**
 * A business's money a day, on its averages (stage 3j, for "losing money" in numbers): its sales a day (money in for
 * the goods it sells) and its biggest cost a day by what for (an input, wages, tax, power, water, haulage; never what
 * it pays its owner).
 *
 * @param {Business} business - the business
 * @returns {{sales: number, biggestCost: ({what: string, amount: number}|null)}} $ a day
 */
export function moneyADay(business) {
  let sales = 0;
  for (const key in business.inE || {}) {
    const category = key.split('|')[0];
    if (GOODS[category]) {
      sales += business.inE[key];
    }
  }
  const costs = {};
  for (const key in business.outE || {}) {
    const category = key.split('|')[0];
    if (category === 'dividends') {
      continue;
    }
    costs[category] = (costs[category] || 0) + business.outE[key];
  }
  let biggestCost = null;
  for (const category in costs) {
    if (!biggestCost || costs[category] > biggestCost.amount) {
      biggestCost = { what: category, amount: costs[category] };
    }
  }
  return { sales, biggestCost };
}

/**
 * Keeps the first entry of each cause (a business with several lines can have a cause on more than one; the first
 * line's, which its card names, stands for it).
 *
 * @param {Array<{cause: string}>} entries - the entries
 * @returns {Array<{cause: string}>} one per cause
 */
function onePerCause(entries) {
  const seen = new Set();
  const kept = [];
  for (const found of entries) {
    if (seen.has(found.cause)) {
      continue;
    }
    seen.add(found.cause);
    kept.push(found);
  }
  return kept;
}

/**
 * "Deliveries held up" (stage 5): the loads to a business, or its exports, on the way more than status.heldUpMinutes
 * longer than their trucks take on a clear road (economy/loads.js minutesLate). The numbers count them, give the oldest's age and its good, and list their ids (the page finds
 * their trucks, and the junction they wait at, for Show me).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @param {Array<object>} found - the causes so far (added to)
 * @returns {void}
 */
function heldUpCause(town, business, found) {
  const now = clockMinute(town);
  const late = loadsFor(town, business).filter(load => minutesLate(town, load) > SETTINGS.status.heldUpMinutes);
  if (!late.length) {
    return;
  }
  const oldest = late[0];
  found.push(entry('heldUp', {
    loads: late.length, oldestMinutes: now - oldest.orderedMinute, clearMinutes: oldest.clearMinutes || 0,
    good: oldest.good, outgoing: oldest.buyer === 'world', loadIds: late.map(load => load.id),
  }));
}

/**
 * The causes one production line adds to its business's: staff the limit, slow or late, short of inputs, few
 * customers, overcharging, selling out.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - its business
 * @param {ProductionLine} line - the line
 * @param {boolean} reviewedADay - whether the business has been open a day (its averages mean something)
 * @param {Array<object>} found - the causes so far (added to)
 * @returns {void}
 */
function lineCauses(town, business, line, reviewedADay, found) {
  const status = SETTINGS.status;
  const staff = staffCount(town, line);
  const label = line.profile.label;
  const open = (line.wanted || 0) - staff;
  if (staff && open > 0 && line.limitBy === 'labour' && (line.vacantRounds || 0) >= checkInsInDays(status.vacantDays)) {
    found.push(entry('staffLimit', { line: label, open, hours: line.vacantRounds * 24 / checkInsPerDay(), wage: line.wage }));
  }
  if (staff && (line.speed ?? 1) < status.slowBelow) {
    found.push(entry('staffSlow', { line: label, speed: line.speed }));
  }
  if (staff && (line.lateShare || 0) > status.lateLostShareAbove) {
    // who got in late today, and by how long
    let late = 0;
    let minutes = 0;
    for (const person of staffOf(town, line)) {
      const lateBy = lateToday(town, person, line);
      if (lateBy !== null && lateBy >= 1) {
        late++;
        minutes += lateBy;
      }
    }
    found.push(entry('staffLate', { line: label, lost: line.lateShare, late, staff, averageMinutes: late ? minutes / late : 0 }));
  }
  if (staff && line.inputShort) {
    const good = scarcestInput(line);
    // stage 3j: a line buys no more than its cash covers, so "short of inputs" may mean short of cash
    let unaffordable = 0;
    if (good && line.inputsUnaffordable) {
      unaffordable = line.inputsUnaffordable[good] || 0;
    }
    found.push(entry('inputsShort', { line: label, good, unaffordable }));
  }
  const sellsInTown = !isExporter(line);
  // a line the grid cut short in the last day (stage 3i) sold less for want of power or water, not of customers
  const gridCutLately = line.lastGridShort !== undefined && town.round - line.lastGridShort < checkInsPerDay();
  if (reviewedADay && staff && !line.inputShort && !gridCutLately && sellsInTown && line.util != null &&
    line.util < status.fewCustomersBelow) {
    found.push(entry('fewCustomers', {
      line: label, util: line.util, sold: line.servedEMA || 0, couldMake: line.capEMA || 0, good: productOf(line),
    }));
  }
  if (overcharging(town, line)) {
    found.push(entry('overcharging', { line: label, text: overchargeText(town, line) }));
  }
  if (reviewedADay && line.unmetEMA > SETTINGS.pricing.soldOutAbove * Math.max(1, line.capEMA || 0)) {
    found.push(entry('sellingOut', { line: label, turnedAway: line.unmetEMA, good: productOf(line) }));
  }
}

// --- in words

// the causes that say nothing about how much a line makes: money, prices, and signs of opportunity
const NOT_A_LINE_LIMIT = ['losingMoney', 'overcharging', 'openedToday', 'sellingOut'];

/**
 * The one thing holding a production line back, for its recipe on the card (stage 5c): the first of the business's
 * causes that is this line's own or the whole building's (cut off, power, water, deliveries of what it uses or makes).
 * With none of those, what sets how much it makes: 'sales' (it could make more than it expects to sell), 'building'
 * (its output cap) or 'staff' (what its staff can make in a day).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - one of an open business's production lines
 * @returns {{cause: string|null, severity: string|null, limit: string|null, numbers: object}} a cause of CAUSES with its
 *   numbers, or a limit with {expects, couldMake, staff}, a day
 */
export function lineLimit(town, line) {
  const business = line.business;
  const staff = staffCount(town, line);
  const own = [];
  if (!staff) {
    own.push(entry('noStaff', { jobs: line.wanted || 0, wage: line.wage }));
  }
  lineCauses(town, business, line, (business.days || 0) >= checkInsPerDay(), own);
  const uses = Object.keys(recipeOf(line).inputs).concat(productOf(line));
  for (const found of businessCauses(town, business)) {
    const wholeBuilding = ['cutOff', 'powerShort', 'waterShort'].includes(found.cause);
    if (wholeBuilding || (found.cause === 'heldUp' && uses.includes(found.numbers.good))) {
      own.push(found);
    }
  }
  const holding = inPriorityOrder(own).find(found => !NOT_A_LINE_LIMIT.includes(found.cause));
  if (holding) {
    return { cause: holding.cause, severity: holding.severity, limit: null, numbers: holding.numbers };
  }
  const numbers = { expects: expectedSales(line), couldMake: line.capDay || 0, staff };
  let limit = 'staff';
  const makesAllItCan = isExporter(line) && line.exportPays !== false;
  if (!makesAllItCan && numbers.expects < numbers.couldMake) {
    limit = 'sales';
  } else if (numbers.couldMake >= maxOutputOf(line)) {
    limit = 'building';
  }
  return { cause: null, severity: null, limit, numbers };
}

/**
 * A utility amount in the units people feel: power in kWh, water in litres (settings.jsonc display).
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} units - units of it
 * @returns {string} the text, e.g. "12 kWh" or "1,200 L"
 */
export function utilityAmountText(good, units) {
  if (good === 'power') {
    return `${Math.round(units * SETTINGS.display.kWhPerPowerUnit).toLocaleString('en-US')} kWh`;
  }
  return `${Math.round(units * SETTINGS.display.litresPerWaterUnit).toLocaleString('en-US')} L`;
}

/**
 * A count with its word: "1 job", "3 jobs".
 *
 * @param {number} count - how many
 * @param {string} one - the word for one
 * @param {string} many - the word for more than one
 * @returns {string} the text
 */
function counted(count, one, many) {
  if (count === 1) {
    return `1 ${one}`;
  }
  return `${count} ${many}`;
}

/**
 * Street minutes, as a few words: "40 minutes", "2 h 15 min", "9 hours".
 *
 * @param {number} minutes - minutes
 * @returns {string} the text
 */
function minutesInWords(minutes) {
  if (minutes < 60) {
    return counted(Math.round(minutes), 'minute', 'minutes');
  }
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes - hours * 60);
  if (rest === 0 || hours >= 6) {
    return hoursInWords(minutes / 60);
  }
  return `${hours} h ${rest} min`;
}

/**
 * Hours, as a few words: "18 hours", "2 days".
 *
 * @param {number} hours - hours
 * @returns {string} the text
 */
function hoursInWords(hours) {
  if (hours >= 48) {
    return `${Math.round(hours / 24)} days`;
  }
  return counted(Math.round(hours), 'hour', 'hours');
}

/**
 * Money in whole dollars: "$142", "$1,820".
 *
 * @param {number} amount - $
 * @returns {string} the text
 */
function dollars(amount) {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

/**
 * A share as a whole percent: "82%". (Never used for power or water: those are in kWh and litres.)
 *
 * @param {number} share - from 0 to 1
 * @returns {string} the text
 */
function percentOf(share) {
  return `${Math.round(share * 100)}%`;
}

/**
 * A cause in one sentence, numbers first, for the card's why line and the map's hover (no full stop).
 *
 * @param {{cause: string, numbers: object}} found - an entry from causesOf or householdCauses
 * @returns {string} the sentence
 */
export function causeText(found) {
  const numbers = found.numbers;
  if (found.cause === 'closed') {
    return numbers.text;
  }
  if (found.cause === 'cutOff') {
    return 'Cut off: no road leads from here to the road out, so nobody can get here and nothing is delivered';
  }
  if (found.cause === 'powerShort' || found.cause === 'waterShort') {
    return utilityShortText(numbers);
  }
  if (found.cause === 'cantAfford') {
    const goods = numbers.goods.join(' and ');
    if (numbers.of > 1) {
      return `Can’t afford power or water: ${numbers.households} of ${numbers.of} households couldn’t pay for all the ` +
        `${goods} they asked for`;
    }
    return `Can’t afford power or water: the household couldn’t pay for all the ${goods} it asked for`;
  }
  if (found.cause === 'noStaff') {
    let wage = '';
    if (numbers.wage) {
      wage = `, offering ${dollars(numbers.wage)} a day`;
    }
    if (numbers.transformer) {
      if (numbers.jobs === 1) {
        return `No staff: its operator’s job isn’t filled${wage} (paid from the town fund), so it brings no power`;
      }
      return `No staff: none of its ${numbers.jobs} operators’ jobs are filled${wage}, so it brings no power`;
    }
    if (numbers.jobs === 1) {
      return `No staff: its one job isn’t filled${wage}, so it makes nothing`;
    }
    if (numbers.jobs > 1) {
      return `No staff: none of its ${numbers.jobs} jobs are filled${wage}, so it makes nothing`;
    }
    return 'No staff: it has let everyone go, so it makes nothing';
  }
  if (found.cause === 'staffLimit') {
    return `Staff are the limit: ${counted(numbers.open, 'job', 'jobs')} open for ${hoursInWords(numbers.hours)}, ` +
      `offering ${dollars(numbers.wage)} a day`;
  }
  if (found.cause === 'staffSlow') {
    return `Staff slow: working at ${percentOf(numbers.speed)} speed, because they aren’t happy`;
  }
  if (found.cause === 'staffLate') {
    if (numbers.late > 0) {
      return `Staff late: ${numbers.late} of ${numbers.staff} got to work late today (${Math.round(numbers.averageMinutes)} ` +
        `minutes on average), costing ${percentOf(numbers.lost)} of their hours`;
    }
    return `Staff late: getting to work late cost ${percentOf(numbers.lost)} of their hours`;
  }
  if (found.cause === 'heldUp') {
    const what = GOODS[numbers.good] ? GOODS[numbers.good].label.toLowerCase() : 'goods';
    const where = numbers.outgoing ? ' to the road out' : '';
    return `Deliveries held up: ${counted(numbers.loads, 'load', 'loads')} of ${what} still on the way${where} after ` +
      `${minutesInWords(numbers.oldestMinutes)} (about ${minutesInWords(numbers.clearMinutes)} on a clear road)`;
  }
  if (found.cause === 'inputsShort') {
    if (numbers.good && numbers.unaffordable > 0) {
      const unit = GOODS[numbers.good].unit;
      return `Short of inputs: it couldn’t afford ${counted(Math.round(numbers.unaffordable), unit, unit + 's')} of ` +
        `${GOODS[numbers.good].label.toLowerCase()} it needed, so it made less than it could`;
    }
    if (numbers.good) {
      return `Short of inputs: it ran out of ${GOODS[numbers.good].label.toLowerCase()}, so it made less than it could`;
    }
    return 'Short of inputs: it made less than it could';
  }
  if (found.cause === 'fewCustomers') {
    if (isUtilityGood(numbers.good)) {
      return `Few customers: ${percentOf(numbers.util)} busy, selling about ${utilityAmountText(numbers.good, numbers.sold)} a day of the ` +
        `${utilityAmountText(numbers.good, numbers.couldMake)} it could make`;
    }
    const unit = GOODS[numbers.good].unit;
    return `Few customers: ${percentOf(numbers.util)} busy, selling about ${counted(Math.round(numbers.sold), unit, unit + 's')} ` +
      `a day of the ${Math.round(numbers.couldMake)} it could make`;
  }
  if (found.cause === 'overcharging') {
    return `Overcharging: ${numbers.text.charAt(0).toLowerCase()}${numbers.text.slice(1)}`;
  }
  if (found.cause === 'losingMoney') {
    return losingText(numbers);
  }
  if (found.cause === 'openedToday') {
    return 'Opened today: its first figures come once it has had a day';
  }
  if (found.cause === 'outOfWork') {
    const days = SETTINGS.status.outOfWorkDays;
    if (numbers.of > 1) {
      return `Out of work: ${numbers.households} of ${numbers.of} households have had nobody working for ${days} days or more`;
    }
    return `Out of work for ${hoursInWords(numbers.longestCheckIns * 24 / checkInsPerDay())}: nobody in the household has a job`;
  }
  if (found.cause === 'sellingOut') {
    const unit = GOODS[numbers.good].unit;
    return `Selling out: about ${counted(Math.max(1, Math.round(numbers.turnedAway)), unit, unit + 's')} a day turned away`;
  }
  return CAUSES[found.cause].label;
}

/**
 * "Power short" or "water short" in words: no supply on its grid or water network at all (and what to do), or what
 * went short since yesterday and why.
 *
 * @param {object} numbers - the cause's numbers
 * @returns {string} the sentence
 */
function utilityShortText(numbers) {
  const good = numbers.good;
  if (numbers.noSupply) {
    if (good === 'power' && numbers.townHasNone) {
      return 'No power: the town has none yet (build a transformer beside a road to bring it in from outside)';
    }
    if (good === 'power') {
      let which = 'its grid';
      if (numbers.grid !== null) {
        which = `grid ${numbers.grid}`;
      }
      return `No power: ${which} has no supply (lay pylons to a powered grid, or build a transformer on it)`;
    }
    if (numbers.townHasNone) {
      return 'No water: the town has no water works yet (water never comes from outside)';
    }
    let which = 'its water network';
    if (numbers.grid !== null) {
      which = `water network ${numbers.grid}`;
    }
    return `No water: ${which} has no water works (lay a road or pipes to one, or build a town water works on it)`;
  }
  let why = 'its grid was short at busy hours';
  let label = 'Power short';
  if (good === 'water') {
    why = 'its water network’s works can’t keep up';
    label = 'Water short';
  }
  return `${label}: ${utilityAmountText(good, numbers.short)} of the ${utilityAmountText(good, numbers.asked)} asked ` +
    `went without (${why})`;
}

/**
 * "Losing money" in words: the loss a day, and how long its money lasts.
 *
 * @param {object} numbers - the cause's numbers
 * @returns {string} the sentence
 */
function losingText(numbers) {
  let losing = `Losing ${dollars(numbers.loss)} a day`;
  // stage 3j: why, in figures: its biggest cost against its sales
  const cost = numbers.biggestCost;
  if (cost && cost.amount > 0.5) {
    const what = costName(cost.what);
    let verb = 'costs';
    if (what.endsWith('s')) {
      verb = 'cost';
    }
    if (numbers.sales > 0.5) {
      losing += `: ${what} ${verb} ${dollars(cost.amount)} a day for ${dollars(numbers.sales)} of sales`;
    } else {
      losing += `: no sales yet, and ${what} ${verb} ${dollars(cost.amount)} a day`;
    }
  }
  if (numbers.drawOn > 0) {
    const days = numbers.drawOn / numbers.loss;
    let lasts = `about ${Math.round(days)} days`;
    if (days < 1.5) {
      lasts = `about ${counted(Math.max(1, Math.round(days * 24)), 'hour', 'hours')}`;
    }
    return `${losing} (${dollars(numbers.drawOn)} left, ${lasts})`;
  }
  return `${losing}, with no money left: it closes unless it starts making money`;
}

/**
 * What a cost is called in a sentence: a good's name in lower case ("produce"), or the ledger's word ("wages").
 *
 * @param {string} category - the ledger's category
 * @returns {string} the name
 */
function costName(category) {
  if (GOODS[category]) {
    return GOODS[category].label.toLowerCase();
  }
  return category;
}
