// business-review.js: A business's review, once a round (round.js). In order:
//   1. close the books on the round just ended: power and water billed, what the town left unsold exported (if
//      exporting pays and the gateway's trucks have room), unsold services lost, stocks kept within their caps, and the
//      round folded into the averages (inputs bought and not yet used count as stock, not as a cost);
//   2. set each line's price and wage (one rule each);
//   3. hire or lay off; pause or resume a line;
//   4. buy inputs for the coming round (its plan, plus a top-up to its stock target);
//   5. make the round's output (staff × their speed × lateness), which is on sale until its next review;
//   6. pay dividends; while in debt, roll the chance of closing.
// A business's lines do each step in turn; they share one till.

import { SETTINGS } from '../core/config.js';
import { staffOf } from '../core/queries.js';
import { pay, updateAverages } from '../core/ledger.js';
import { setPrice } from './pricing.js';
import { considerClosing, decideStaff, setWage, statusOf } from './business.js';
import {
  billMeters, buyInputs, exportLeftover, makeOutput, planCapacity, planOutput, trimStocks,
} from './production.js';
import { foldTravelMessages } from './travel.js';
import { writeFreightRows } from './trip-table.js';

// a line's tallies for the round, kept as its last round (line.lastRound) for the card when the next round starts
const ROUND_FIELDS = [
  'servedT', 'unmetT', 'exportT', 'revT', 'wasteT', 'made', 'offered', 'capT', 'plan', 'speed', 'eff', 'qualityF',
  'limitBy', 'atCap', 'inputWasteT', 'unsoldT', 'profitT', 'supplyShare', 'ingredientFactors', 'onSaleStart', 'staffCap',
  'workers',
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

  // 1. close the books on the round just ended (nothing to close at its first review)
  const shipments = [];
  if (business.reviewed) {
    billMeters(town, business);
    for (const line of business.lines) {
      for (const shipment of exportLeftover(town, line)) {
        shipments.push(shipment);
      }
      line.unsoldT = line.onSale || 0;
      line.onSale = 0;
      trimStocks(town, line);
    }
    updateAverages(town, business);
    for (const line of business.lines) {
      const kept = {};
      for (const field of ROUND_FIELDS) {
        kept[field] = line[field];
      }
      kept.outputStock = { ...line.outputStock };
      line.lastRound = kept;
    }
  }
  business.reviewed = true;
  for (const line of business.lines) {
    line.servedT = 0;
    line.unmetT = 0;
    line.exportT = 0;
    line.revT = 0;
    line.wasteT = 0;
    line.inputWasteT = {};
    line.made = 0;
  }

  // 2. price and wage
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

  // 4. buy inputs for the round, and 5. make its output
  for (const line of business.lines) {
    planCapacity(town, line);
    planOutput(line);
    for (const delivery of buyInputs(town, line)) {
      shipments.push(delivery);
    }
    planCapacity(town, line);
    makeOutput(town, line);
  }
  writeFreightRows(town, business, shipments);

  // 6. dividends, then closing
  const dividends = SETTINGS.dividends;
  if (business.owner && business.cash > dividends.buffer) {
    pay(town, business.id, business.owner, (business.cash - dividends.buffer) * dividends.share, 'dividends');
  }
  considerClosing(town, business);
  for (const line of business.lines) {
    line.status = statusOf(town, line, staffOf(town, line));
  }
}
