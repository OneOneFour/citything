// town-review.js: The town's own review, last in each round (round.js). In order:
//   1. the outside prices drift, and now and then a world event happens (market.js); every 7 rounds the outside
//      culture newcomers draw their tastes from drifts too;
//   2. newcomers arrive for open jobs with a free home (households.js);
//   3. new businesses open by the entry rules, and closed ones disappear or reopen (business.js);
//   4. the round's history is recorded and the money check run (history.js).
// It is the one review that looks over the whole town (the money check adds up every node's cash), once a round.

import { UTILITIES } from '../core/config.js';
import { businesses } from '../core/queries.js';
import { movingAverage } from '../core/ledger.js';
import { updateCulture } from '../town.js';
import { maybeWorldEvent, updateWorld } from './market.js';
import { updateUtilityPrices } from './production.js';
import { arrivals } from './households.js';
import { closedBusinessRound, openNewBusinesses } from './business.js';
import { recordHistory } from './history.js';

// the outside culture drifts once every this many rounds, a whole step's worth at once (needs.jsonc culture)
export const CULTURE_EVERY_ROUNDS = 7;

/**
 * The town's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function reviewTown(town) {
  // 1. the outside world
  updateWorld(town);
  maybeWorldEvent(town);
  if (town.round % CULTURE_EVERY_ROUNDS === CULTURE_EVERY_ROUNDS - 1) {
    updateCulture(town, CULTURE_EVERY_ROUNDS);
  }
  updateUtilityPrices(town);
  for (const good of UTILITIES) {
    town.svcDemand[good] = movingAverage(town.svcDemand[good] || 0, town.utilityBoughtThisRound[good] || 0, 3);
  }

  // 2. newcomers
  arrivals(town);

  // 3. businesses opening and closed ones going
  for (const business of businesses(town).filter(each => !each.open)) {
    closedBusinessRound(town, business);
  }
  openNewBusinesses(town);

  // 4. history and the money check
  recordHistory(town, town.moneyAtRoundStart);
}
