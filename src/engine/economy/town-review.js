// town-review.js: The town's own review, last at each check-in (a round: round.js). In order:
//   1. the outside prices drift, and now and then a world event happens (market.js); once a day the outside culture
//      newcomers draw their tastes from drifts too;
//   2. closed businesses disappear or reopen (business.js);
//   3. the check-in's last building pass (buildPass): settlers, developers, newcomers, new businesses. The others are
//      spread through the queue (round.js), time.buildPassesPerCheckIn a check-in in all;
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
 * One of the town's building passes (time.buildPassesPerCheckIn a check-in, spread through the queue by round.js, the
 * last at the town's own review): what the town wants is recorded afresh, settlers come, developers build, newcomers
 * arrive, and new businesses open by the entry rules. Their chances a day are shared out over the passes.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function buildPass(town) {
  startWants(town);
  settle(town);
  developHomes(town);
  arrivals(town);
  openNewBusinesses(town);
}

/**
 * The town's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {number} [roadTiles] - how many road tiles the town has (round.js counts them; 0 if not given)
 * @param {number} [pylons] - how many pylons it has (likewise)
 * @returns {void}
 */
export function reviewTown(town, roadTiles, pylons) {
  // 1. the outside world
  updateWorld(town);
  maybeWorldEvent(town);
  if (checkInOfDay(town.round) === checkInsPerDay() - 1) {
    updateCulture(town, CULTURE.stepsADay);
  }
  updateUtilityPrices(town);
  // utility demand a day: what was asked for (grid.js), not what could be bought, so a short town still shows its need
  for (const good of UTILITIES) {
    const askedADay = (town.utilityAskedThisRound[good] || 0) / dayShare();
    const window = checkInsInDays(SETTINGS.production.utilityDemandAveragingDays);
    town.svcDemand[good] = movingAverage(town.svcDemand[good] || 0, askedADay, window);
  }

  // 2 and 3. closed businesses going, then the check-in's last building pass
  for (const business of businesses(town).filter(each => !each.open)) {
    closedBusinessRound(town, business);
  }
  buildPass(town);

  // 4. the treasury
  reviewTreasury(town, roadTiles || 0, pylons || 0);

  // 5. history and the money check; at the day's last check-in, the day's prices for the trends
  recordHistory(town, town.moneyAtRoundStart);
  if (checkInOfDay(town.round) === checkInsPerDay() - 1) {
    recordPriceDay(town, dayOfRound(town.round));
  }
}
