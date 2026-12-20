// business-review.js: A business's review, at each check-in (a round: round.js). In order:
//   0. the catch-up (stage 3h): what each line planned to make at its last review and the flows since didn't make is
//      made now (production.js catchUpOutput), so a check-in's output is exactly what it planned;
//   1. close the books on the check-in just ended (power and water were paid for as they were drawn, at each flow:
//      dispatch.js): what the town left unsold exported (if exporting pays and the gateway's trucks have room; power
//      goes out at the flows; a meal or coffee line's unsold offer is lost at each check-in), stocks kept
//      within their caps overnight (at the day's end), and the check-in folded into
//      the averages, per day (inputs bought and not yet used count as stock, not as a cost); a day's tallies become
//      yesterday's (line.lastRound) when its last check-in is folded (each line's hourly record, for the card's bars,
//      moves on in the flows: flows.js);
//   2. pay the property tax on its building (treasury.js); set each line's price and wage (one rule each); a farm's or
//      logging camp's claimed land re-spreads from its yard (claims.js: cut-off tiles released, grown back where land
//      allows), which sets its caps;
//   3. hire or lay off (staff above a shrunk crew cap are let go); pause or resume a line;
//   4. buy inputs for the coming check-in (its plan, plus a top-up to its stock target);
//   5. plan the check-in's output (a storable good: its share of the day's capacity, made through the check-in's flows
//      and the next review's catch-up), put a meal or coffee line's share of its day by its opening hours on sale, or
//      (a power plant or water works) offer its staff's work to the grid round the clock (dispatch.js);
//   6. pay dividends from cash above its reserve; close if its cash is gone and it has been losing money.
// A business's lines do each step in turn; they share one till.

import { SETTINGS } from '../core/config.js';
import { chanceThisCheckIn, checkInOfDay, checkInsPerDay } from '../core/time.js';
import { isUtility, staffOf } from '../core/queries.js';
import { pay, updateAverages } from '../core/ledger.js';
import { setPrice } from './pricing.js';
import { considerClosing, decideStaff, runningCostPerDay, setWage } from './business.js';
import {
  buyInputs, catchUpOutput, exportLeftover, makeOutput, noteExportPays, planCapacity, planOutput, sellsByOpeningHours,
  trimStocks,
} from './production.js';
import { foldTravelMessages } from './travel.js';
import { writeFreightRows } from './trip-table.js';
import { payPropertyTax } from './treasury.js';
import { tradesOutside } from './grid.js';
import { isTownOwned } from './town-water.js';
import { notePlantDay } from './plants.js';
import { spreadClaim } from '../world/claims.js';

// a line's tallies for a check-in that add up over a day into yesterday's (line.lastRound, for the card)
const DAY_TOTAL_FIELDS = ['servedT', 'unmetT', 'exportT', 'revT', 'wasteT', 'made', 'plan', 'unsoldT', 'profitT', 'lostToGridT'];
// a line's figures that yesterday's keeps as they stood at the day's last check-in
const DAY_LAST_FIELDS = [
  'offered', 'capT', 'capDay', 'speed', 'eff', 'qualityF', 'limitBy', 'atCap', 'supplyShare', 'ingredientFactors',
  'onSaleStart', 'staffCap', 'workers',
];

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

  // 0. the catch-up, then 1. close the books on the round just ended (nothing to close at its first review)
  const shipments = [];
  if (business.reviewed) {
    for (const line of business.lines) {
      catchUpOutput(town, line);
    }
    for (const line of business.lines) {
      for (const shipment of exportLeftover(town, line)) {
        shipments.push(shipment);
      }
      // what a meal or coffee line offered and didn't sell is lost at the end of each check-in (stage 3g: by opening
      // hours)
      line.unsoldT = 0;
      if (sellsByOpeningHours(line)) {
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
    }
    // a power plant or water works counts the days running it has lost money (stage 3i: plants.js)
    if (endOfDay && business.lines.every(isUtility)) {
      notePlantDay(business);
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
    line.lostToGridT = 0;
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

  // 4. buy inputs for the round, and 5. plan its output (power and water are drawn at the flows: dispatch.js); a power
  // plant notes whether it can export and whether exporting pays
  for (const line of business.lines) {
    if (isUtility(line)) {
      line.exportsNow = tradesOutside(town, line);
      if (line.exportsNow) {
        noteExportPays(town, line);
      }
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
  // (a public utility has no till, so no reserve and no payouts: its money is the town fund's, stage 3j)
  const dividends = SETTINGS.dividends;
  let reserve = dividends.reserveDays * runningCostPerDay(town, business);
  if (isTownOwned(business)) {
    reserve = 0;
  }
  business.reserve = reserve;
  if (business.owner && !isTownOwned(business) && business.cash > reserve) {
    const paid = (business.cash - reserve) * chanceThisCheckIn(dividends.sharePerDay);
    pay(town, business.id, business.owner, paid, 'dividends');
  }
  considerClosing(town, business);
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
