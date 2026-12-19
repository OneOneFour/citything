// history.js: The money check and the history for the charts, once a round.

import { sum } from '../core/util.js';
import { WORLD } from '../core/config.js';
import { households, householdsOutOfWork, outOfWorkCount, people, townMoney } from '../core/queries.js';

// --- the money check and the history used by the charts

/**
 * The end of the round's bookkeeping: checks that money inside the town was neither made nor lost (only what came in
 * from or went out to the outside world changed the total), and adds the round's row to the charts' history.
 *
 * @param {Town} town - the simulation state
 * @param {number} moneyBefore - the money held inside the town at the start of the round, from townMoney()
 * @returns {void}
 */
export function recordHistory(town, moneyBefore) {
  const moneyAfter = townMoney(town);
  town.conservationError = (moneyAfter - moneyBefore) - (sum(town.worldThisRound.in) - sum(town.worldThisRound.out));

  const allHouseholds = households(town);
  let receipts = 0;
  for (const transfer of town.transfers) {
    if (transfer.to !== 'world' && transfer.cat !== 'arrives') {
      receipts += transfer.amt;
    }
  }

  let exports = 0;
  for (const good of Object.keys(WORLD.buys)) {
    exports = exports + (town.worldThisRound.in[good] || 0);
  }

  let totalWellbeing = 0;
  for (const household of allHouseholds) {
    totalWellbeing = totalWellbeing + household.wb;
  }

  town.history.push({
    round: town.round,
    money: moneyAfter,
    pop: allHouseholds.length,
    people: people(town).length,
    unemp: outOfWorkCount(town),
    unempHouseholds: householdsOutOfWork(town).length,
    wIn: sum(town.worldThisRound.in),
    wOut: sum(town.worldThisRound.out),
    exports,
    receipts,
    wb: totalWellbeing / Math.max(1, allHouseholds.length),
  });
  if (town.history.length > 1000) {
    town.history.shift();
  }

  town.worldHist.push({ ...town.world.idx });
  if (town.worldHist.length > 540) {
    town.worldHist.shift();
  }
}
