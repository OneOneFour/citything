// town-review.js: The town's own review, last at each check-in (a round: round.js). In order:
//   1. the outside prices drift, and now and then a world event happens (market.js); once a day the outside culture
//      newcomers draw their tastes from drifts too;
//   2. newcomers arrive for open jobs with a free home (households.js);
//   3. new businesses open by the entry rules, and closed ones disappear or reopen (business.js);
//   4. the round's history is recorded and the money check run (history.js).
// It is the one review that looks over the whole town (the money check adds up every node's cash), once a check-in.

import { UTILITIES } from '../core/config.js';
import { businesses } from '../core/queries.js';
import { movingAverage } from '../core/ledger.js';
import { updateCulture } from '../town.js';
import { maybeWorldEvent, updateWorld } from './market.js';
import { updateUtilityPrices } from './production.js';
import { arrivals } from './households.js';
import { closedBusinessRound, openNewBusinesses } from './business.js';
import { recordHistory } from './history.js';
import { checkInOfDay, checkInsPerDay, dayShare } from '../core/time.js';

// the outside culture drifts once a day, this many steps' worth at once (needs.jsonc culture: a step's drift each; the
// pace of the stage 1 rounds, 12 a street day)
export const CULTURE_STEPS_A_DAY = 12;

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
  if (checkInOfDay(town.round) === checkInsPerDay() - 1) {
    updateCulture(town, CULTURE_STEPS_A_DAY);
  }
  updateUtilityPrices(town);
  // utility demand a day
  for (const good of UTILITIES) {
    const boughtADay = (town.utilityBoughtThisRound[good] || 0) / dayShare();
    town.svcDemand[good] = movingAverage(town.svcDemand[good] || 0, boughtADay, checkInsPerDay());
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
