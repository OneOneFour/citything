// homes.js: Homes: what living in one costs, choosing among empty units, a round's shelter, repairs and demolition.
// The home building's own review (upkeep, condition, repairs, rent) is in home-review.js.
//
// A home building (a house, small flats or a block) holds units (flats), one household each. It is built to one
// quality and keeps ONE condition, from 0 to 1: unpaid upkeep lowers it, and below each threshold (economy.jsonc
// homes.qualityDrops) the whole building drops a quality level, so every flat in it uses less power and water and
// rents for less. A unit's rent is its building's rent scaled by its bedrooms.

import { SETTINGS, fullRepairCost, satisfaction } from '../core/config.js';
import { NEED_BY_KEY, goodsCountedBy, hasRoomFor, homeAmounts } from './needs.js';
import { OPTIONS_LOOKED_AT, decide, log, residentsOf, sampleOf, unitOf, unitRent, vacantUnits } from '../core/queries.js';
import { pay, ship } from '../core/ledger.js';
import { clearLot } from '../world/space.js';

/**
 * A place to live: one unit of a home building. Homes are chosen as places.
 *
 * @typedef {object} HomePlace
 * @property {Home} home - the building
 * @property {HomeUnit} unit - the unit
 */

/**
 * What repairing a building from its condition now back to 100% costs: its home file's repairCost (a repair from 0%),
 * less the condition it still has.
 *
 * @param {Home} home - a home building
 * @returns {number} in $ (not rounded)
 */
export function repairCost(home) {
  return fullRepairCost(home) * (1 - home.condition);
}

/**
 * What living in one unit of a building costs a round: its rent (if it's rented) plus the power and water it uses at
 * its quality now, at each one's price for planning (town.svcPrice).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {number} $ a round
 */
export function homeCostARound(town, home, unit) {
  let cost = 0;
  if (home.tenure === 'rent') {
    cost = unitRent(home, unit);
  }
  const amounts = homeAmounts(home, unit);
  for (const needKey in amounts) {
    const goods = goodsCountedBy(NEED_BY_KEY[needKey].counts);
    let cheapest = Infinity;
    for (const good of goods) {
      const price = town.svcPrice[good];
      if (price != null && price < cheapest) {
        cheapest = price;
      }
    }
    if (cheapest < Infinity) {
      cost += amounts[needKey] * cheapest;
    }
  }
  return cost;
}

/**
 * What living where a household lives costs it a round (homeCostARound for its unit).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} $ a round (0 with no home)
 */
export function householdHomeCost(town, household) {
  const home = town.byId[household.home];
  const unit = unitOf(town, household);
  if (!home || !unit) {
    return 0;
  }
  return homeCostARound(town, home, unit);
}

/**
 * The rent a household pays a round for its unit: 0 if it owns its home (or has none).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} $ a round
 */
export function householdRent(town, household) {
  const home = town.byId[household.home];
  const unit = unitOf(town, household);
  if (!home || !unit || home.tenure !== 'rent') {
    return 0;
  }
  return unitRent(home, unit);
}

/**
 * One place for each different kind of unit among some of a building's units: the first (lowest-numbered) of each
 * kind. Units of one kind cost the same and use the same, so choosing among them is choosing one of them.
 *
 * @param {Home} home - a home building
 * @param {Array<HomeUnit>} units - some of its units, in order
 * @returns {Array<HomePlace>} one place per kind, in order
 */
export function distinctPlaces(home, units) {
  const seen = new Set();
  const places = [];
  for (const unit of units) {
    if (seen.has(unit.kind)) {
      continue;
    }
    seen.add(unit.kind);
    places.push({ home, unit });
  }
  return places;
}

/**
 * The empty units of some buildings, as places to choose from: one for each different kind of unit in each building,
 * buildings in the order given.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Home>} homes - the buildings
 * @returns {Array<HomePlace>} the places
 */
export function vacantPlaces(town, homes) {
  const places = [];
  for (const home of homes) {
    for (const place of distinctPlaces(home, vacantUnits(town, home))) {
      places.push(place);
    }
  }
  return places;
}

/**
 * The places a household could afford to live in: those whose cost a round (homeCostARound) is at most
 * choice.homeCostShareMax of its income. If none is, just the cheapest one to live in, so it can still find a home.
 *
 * @param {Town} town - the simulation state
 * @param {Array<HomePlace>} places - the places to choose from
 * @param {number} income - the household's income a round, in $
 * @returns {Array<HomePlace>} the affordable places (empty only if places is empty)
 */
export function affordableHomes(town, places, income) {
  const limit = SETTINGS.choice.homeCostShareMax * income;
  const affordable = places.filter(place => homeCostARound(town, place.home, place.unit) <= limit);
  if (affordable.length || !places.length) {
    return affordable;
  }
  const cheapestFirst = places.slice().sort(function (a, b) {
    return homeCostARound(town, a.home, a.unit) - homeCostARound(town, b.home, b.unit);
  });
  return [cheapestFirst[0]];
}

/**
 * The places with enough bedrooms for a household, among the empty units of up to OPTIONS_LOOKED_AT rented homes with
 * room that it looks at, other than one it leaves.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Home>} homes - rented homes with room
 * @param {Household} household - the household
 * @param {Home|null} leaving - a home to leave out (where it lives now), or null
 * @returns {Array<HomePlace>} the places
 */
export function roomyPlaces(town, homes, household, leaving) {
  const looked = sampleOf(homes, OPTIONS_LOOKED_AT, (household.id || household.makeup) + '|' + town.round);
  return vacantPlaces(town, looked).filter(function (place) {
    return place.home !== leaving && !place.home.gone && hasRoomFor(place.unit, household.makeup);
  });
}

/**
 * A round's shelter: owners just live there; renters pay a whole round's rent for their unit (to a landlord in town,
 * or onto the building's balance for an outside owner), or, if they can't, pay nothing (and must move or leave: there
 * is no debt for rent). The shelter is at the building's quality now.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who lives there
 * @param {Home} home - the household's home building
 * @returns {{units: number, level: number, quality: string, paid: boolean}} rounds of shelter had, how much of the
 *   shelter need they met (rounds × quality), at what quality, and whether the rent was paid
 */
export function takeShelter(town, household, home) {
  const unit = unitOf(town, household);
  const homeSatisfaction = satisfaction(home.quality);
  if (home.tenure !== 'rent') {
    ship(town, home.id, household.id, 'shelter', 1, home.quality);
    home.servedT = (home.servedT || 0) + 1;
    return { units: 1, level: homeSatisfaction, quality: home.quality, paid: true };
  }
  const rent = unitRent(home, unit);
  if (household.cash < rent) {
    return { units: 0, level: 0, quality: home.quality, paid: false };
  }
  pay(town, household.id, home.landlord, rent, 'shelter');
  if (home.landlord === 'world') {
    home.balance = (home.balance || 0) + rent;
  }
  ship(town, home.id, household.id, 'shelter', 1, home.quality);
  home.servedT = (home.servedT || 0) + 1;
  home.revT = (home.revT || 0) + rent;
  return { units: 1, level: homeSatisfaction, quality: home.quality, paid: true };
}

/**
 * A home building is demolished (for now only by the debug action actions.demolish): it is gone and its lot is free.
 * The households living there are returned; each moves at once to the best home with room that it can afford, or
 * leaves town (households.js rehouseOrLeave, called by the action). No money moves.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @param {string} why - what happened, in plain words, e.g. 'Elm block was demolished'
 * @returns {Array<Household>} the households that lived there
 */
export function demolishHome(town, home, why) {
  const residents = residentsOf(town, home);
  decide(town, home, `Demolished: ${why}`);
  home.gone = true;
  clearLot(town, home);
  let residentsText = 'nobody lived there';
  if (residents.length === 1) {
    residentsText = 'one household has to move';
  } else if (residents.length > 1) {
    residentsText = `${residents.length} households have to move`;
  }
  log(town, `${home.name} is demolished: ${residentsText}.`, 'bad');
  return residents;
}
