// town-review.js: The town's own review, last at each check-in (a round: round.js). In order:
//   1. the outside prices drift, and now and then a world event happens (market.js); once a day the outside culture
//      newcomers draw their tastes from drifts too;
//   2. developers build homes when homes are short, then newcomers arrive for open jobs with a free home
//      (developers.js, households.js);
//   3. new businesses open by the entry rules, and closed ones disappear or reopen (business.js);
//   4. the treasury: road upkeep is paid and the fund's day is folded (treasury.js);
//   5. the round's history is recorded and the money check run (history.js).
// It is the one review that looks over the whole town (the money check adds up every node's cash), once a check-in.

import { SETTINGS, UTILITIES } from '../core/config.js';
import { businesses } from '../core/queries.js';
import { movingAverage } from '../core/ledger.js';
import { updateCulture } from '../town.js';
import { maybeWorldEvent, updateWorld } from './market.js';
import { updateUtilityPrices } from './production.js';
import { arrivals } from './households.js';
import { closedBusinessRound, openNewBusinesses } from './business.js';
import { recordHistory, recordPriceDay } from './history.js';
import { reviewTreasury } from './treasury.js';
import { developHomes, settle, startWants } from './developers.js';
import { checkInOfDay, checkInsInDays, checkInsPerDay, dayOfRound, dayShare } from '../core/time.js';
import { CULTURE } from './needs.js';

/**
 * The town's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {number} [roadTiles] - how many road tiles the town has (round.js counts them; 0 if not given)
 * @returns {void}
 */
export function reviewTown(town, roadTiles) {
  // 1. the outside world
  updateWorld(town);
  maybeWorldEvent(town);
  if (checkInOfDay(town.round) === checkInsPerDay() - 1) {
    updateCulture(town, CULTURE.stepsADay);
  }
  updateUtilityPrices(town);
  // utility demand a day
  for (const good of UTILITIES) {
    const boughtADay = (town.utilityBoughtThisRound[good] || 0) / dayShare();
    const window = checkInsInDays(SETTINGS.production.utilityDemandAveragingDays);
    town.svcDemand[good] = movingAverage(town.svcDemand[good] || 0, boughtADay, window);
  }

  // 2. homes and newcomers (what the town wants is recorded afresh at each check-in, from here and the entry rules)
  startWants(town);
  settle(town);
  developHomes(town);
  arrivals(town);

  // 3. businesses opening and closed ones going
  for (const business of businesses(town).filter(each => !each.open)) {
    closedBusinessRound(town, business);
  }
  openNewBusinesses(town);

  // 4. the treasury
  reviewTreasury(town, roadTiles || 0);

  // 5. history and the money check; at the day's last check-in, the day's prices for the trends
  recordHistory(town, town.moneyAtRoundStart);
  if (checkInOfDay(town.round) === checkInsPerDay() - 1) {
    recordPriceDay(town, dayOfRound(town.round));
  }
}
