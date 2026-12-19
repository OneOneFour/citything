// build.js: What the player builds, joined to the town: drafts priced and committed (stage 3), and demolition. It sits
// above the engines, like street.js: the world (world/draft.js, world/space.js) knows what a draft does to the map, the
// economy knows who pays and who moves out, and this file carries one to the other.

import { demolishBusiness } from './economy/business.js';
import { demolishHome } from './economy/homes.js';
import { rehouseOrLeave } from './economy/households.js';

/**
 * Demolishes a building now. A business closes (its staff lose their jobs) and is gone; the households living in a home
 * move to the best home with room they can afford, or leave town. Either way its lot is free.
 *
 * @param {Town} town - the simulation state
 * @param {string} buildingId - the business's or home's id
 * @param {string} [why] - what happened, in plain words (the player demolished it, if not given)
 * @returns {boolean} true if it was demolished (false if there's no such building standing)
 */
export function demolishBuilding(town, buildingId, why) {
  const building = town.byId[buildingId];
  if (!building || building.gone || !building.lot) {
    return false;
  }
  const reason = why || `${building.name} was demolished by the town`;
  if (building.kind === 'firm') {
    demolishBusiness(town, building, reason);
    return true;
  }
  if (building.kind === 'residence') {
    const residents = demolishHome(town, building, reason);
    for (const household of residents) {
      rehouseOrLeave(town, household, reason);
    }
    return true;
  }
  return false;
}
