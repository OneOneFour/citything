// business-review.js: A business's review, at each check-in (a round: round.js). In order:
//   1. close the books on the check-in just ended: power and water billed, what the town left unsold exported (if
//      exporting pays and the gateway's trucks have room; a utility's allowance only at the day's end; a meal or coffee
//      line's unsold offer is lost at each check-in), stocks kept
//      within their caps overnight (at the day's end), and the check-in folded into
//      the averages, per day (inputs bought and not yet used count as stock, not as a cost); a day's tallies become
//      yesterday's (line.lastRound) when its last check-in is folded; what each line made and sold since its last review
//      joins its record of recent steps (line.steps, for the card's bars);
//   2. pay the property tax on its building (treasury.js); set each line's price and wage (one rule each); a farm's or
//      logging camp's claimed land re-spreads from its yard (claims.js: cut-off tiles released, grown back where land
//      allows), which sets its caps;
//   3. hire or lay off (staff above a shrunk crew cap are let go); pause or resume a line;
//   4. buy inputs for the coming check-in (its plan, plus a top-up to its stock target);
//   5. make the check-in's output (a storable good: its share of the day's capacity), put a meal or coffee line's
//      share of its day by its opening hours on sale, or the rest of the day's allowance of power or water;
//   6. pay dividends from cash above its reserve; close if its cash is gone and it has been losing money.
// A business's lines do each step in turn; they share one till.

import { SETTINGS, UTILITIES, recipeOf } from '../core/config.js';
import { chanceThisCheckIn, checkInOfDay, checkInsPerDay } from '../core/time.js';
import { staffOf } from '../core/queries.js';
import { pay, updateAverages } from '../core/ledger.js';
import { setPrice } from './pricing.js';
import { considerClosing, decideStaff, runningCostPerDay, setWage } from './business.js';
import {
  billMeters, buyInputs, exportLeftover, makeOutput, planCapacity, planOutput, sellsByOpeningHours, trimStocks,
} from './production.js';
import { foldTravelMessages } from './travel.js';
import { writeFreightRows } from './trip-table.js';
import { payPropertyTax } from './treasury.js';
import { askGrid } from './grid.js';
import { spreadClaim } from '../world/claims.js';

// a line's tallies for a check-in that add up over a day into yesterday's (line.lastRound, for the card)
const DAY_TOTAL_FIELDS = ['servedT', 'unmetT', 'exportT', 'revT', 'wasteT', 'made', 'plan', 'unsoldT', 'profitT'];
// a line's figures that yesterday's keeps as they stood at the day's last check-in
const DAY_LAST_FIELDS = [
  'offered', 'capT', 'capDay', 'speed', 'eff', 'qualityF', 'limitBy', 'atCap', 'supplyShare', 'ingredientFactors',
  'onSaleStart', 'staffCap', 'workers',
];
// how many of a line's recent steps (from one review to the next: 6 hours) its record keeps, for the card's bars
// (stage 3f; stage 3h makes them hourly)
export const STEPS_KEPT = 4;

/**
 * A business's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business (open)
 * @returns {void}
 */
export function reviewBusiness(town, business) {
  foldTravelMessages(town, business);
  business.age = (business.age || 0) + 1;
  // whether the check-in just ended was the last of its day
  const endOfDay = checkInOfDay(town.round - 1) === checkInsPerDay() - 1;

  // 1. close the books on the round just ended (nothing to close at its first review)
  const shipments = [];
  if (business.reviewed) {
    billMeters(town, business);
    for (const line of business.lines) {
      for (const shipment of exportLeftover(town, line, endOfDay)) {
        shipments.push(shipment);
      }
      // what a meal or coffee line offered and didn't sell is lost at the end of each check-in (stage 3g: by opening
      // hours); power and water's allowance left unsold only when the day ends
      line.unsoldT = 0;
      if (endOfDay || sellsByOpeningHours(line)) {
        line.unsoldT = line.onSale || 0;
      }
      line.onSale = 0;
      // storage caps are what it keeps overnight: through the day it holds what it bought for the day
      if (endOfDay) {
        trimStocks(town, line);
      }
    }
    updateAverages(town, business);
    for (const line of business.lines) {
      addToDayTally(line, endOfDay);
      noteStep(line, business.lastReviewRound ?? town.round - 1);
    }
  }
  business.reviewed = true;
  business.lastReviewRound = town.round;
  for (const line of business.lines) {
    line.servedT = 0;
    line.unmetT = 0;
    line.exportT = 0;
    line.revT = 0;
    line.wasteT = 0;
    line.inputWasteT = {};
    line.made = 0;
  }

  // 2. property tax, the claimed land re-spread (a farm or logging camp), then price and wage
  payPropertyTax(town, business);
  spreadClaim(town, business);
  for (const line of business.lines) {
    setPrice(town, line);
    if (!line.ph) {
      line.ph = [];
    }
    line.ph.push(line.price);
    if (line.ph.length > 31) {
      line.ph.shift();
    }
    setWage(town, line, staffOf(town, line));
  }

  // 3. hire or lay off
  for (const line of business.lines) {
    decideStaff(town, line);
  }

  // 4. its turn for power and water (shared out at random when the town is short: grid.js), buy inputs for the round,
  // and 5. make its output; a line that went without one its recipe uses makes nothing this check-in
  const short = gridTurn(town, business);
  business.gridShort = short;
  for (const line of business.lines) {
    const inputs = recipeOf(line).inputs || {};
    line.gridShort = short.find(good => good in inputs) || null;
    if (line.gridShort) {
      line.lastGridShort = town.round;
    }
    planCapacity(town, line);
    planOutput(line);
    for (const delivery of buyInputs(town, line)) {
      shipments.push(delivery);
    }
    planCapacity(town, line);
    makeOutput(town, line);
  }
  writeFreightRows(town, business, shipments);

  // 6. dividends from cash above its reserve (days of running costs), then closing
  const dividends = SETTINGS.dividends;
  const reserve = dividends.reserveDays * runningCostPerDay(town, business);
  business.reserve = reserve;
  if (business.owner && business.cash > reserve) {
    const paid = (business.cash - reserve) * chanceThisCheckIn(dividends.sharePerDay);
    pay(town, business.id, business.owner, paid, 'dividends');
  }
  considerClosing(town, business);
}

/**
 * Adds what a line made and sold since its last review to its record of recent steps (line.steps, oldest first; the
 * last STEPS_KEPT kept): the check-in that step began in, units made and units sold (exports included).
 *
 * @param {ProductionLine} line - the line
 * @param {number} round - the check-in its last review was in
 * @returns {void}
 */
function noteStep(line, round) {
  if (!line.steps) {
    line.steps = [];
  }
  line.steps.push({ round, made: line.made || 0, sold: line.servedT || 0 });
  while (line.steps.length > STEPS_KEPT) {
    line.steps.shift();
  }
}

/**
 * A business's turn for power and water at its review: for each one its lines' recipes use, it asks the grid for about
 * what it used at its last check-in (its meter), and gets it with its grid's share as the chance (grid.js).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {Array<string>} the utilities it goes without this check-in
 */
function gridTurn(town, business) {
  const short = [];
  for (const good of UTILITIES) {
    const uses = business.lines.some(line => good in (recipeOf(line).inputs || {}));
    if (!uses) continue;
    const lastUse = business.lastMeter && business.lastMeter[good] ? business.lastMeter[good].used : 0;
    if (!askGrid(town, good, Math.max(1, Math.round(lastUse)), business.id)) {
      short.push(good);
    }
  }
  return short;
}

/**
 * Adds a line's check-in tallies to its day's, and when the day's last check-in is in, makes them yesterday's
 * (line.lastRound, for the card): the totals of what adds up (sold, made, exported, revenue, waste), and the figures as
 * they stood at the end of the day for the rest.
 *
 * @param {ProductionLine} line - the line
 * @param {boolean} endOfDay - whether the check-in just folded was the day's last
 * @returns {void}
 */
function addToDayTally(line, endOfDay) {
  if (!line.dayTally) {
    line.dayTally = {};
  }
  const tally = line.dayTally;
  for (const field of DAY_TOTAL_FIELDS) {
    tally[field] = (tally[field] || 0) + (line[field] || 0);
  }
  tally.inputWasteT = tally.inputWasteT || {};
  for (const key in line.inputWasteT || {}) {
    tally.inputWasteT[key] = (tally.inputWasteT[key] || 0) + line.inputWasteT[key];
  }
  for (const field of DAY_LAST_FIELDS) {
    tally[field] = line[field];
  }
  tally.outputStock = { ...line.outputStock };
  if (endOfDay) {
    line.lastRound = tally;
    line.dayTally = {};
  }
}
