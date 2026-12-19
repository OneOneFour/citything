// developers.js: The town building by itself (stage 3), and the record of what the town wants.
//
// DEVELOPERS build homes on residential land: when homes are short (a job is open and every rented home is full), one
// home building goes up at a check-in (developers.mostPerCheckIn), the biggest home type that a free residential lot
// fits, at developers.quality, to be let. A local household with developers.investorWealthMultiple × its value pays and
// becomes the landlord; otherwise an outside developer pays and the rent leaves town. Lots are free until stage 9.
//
// WHAT THE TOWN WANTS (town.wants, plain data, made afresh at each check-in by the town's review): one entry for homes
// and one for each kind of business an entry rule wanted this check-in, each with the reason in plain words and whether
// what stopped it was having no zoned land to build on. The "What the town wants" panel and the alerts read it.

import { BUSINESS_TYPES, HOME_TYPES, SETTINGS } from '../core/config.js';
import { decide, localInvestor, log, openJobCount, roomForNewcomers } from '../core/queries.js';
import { spend } from '../core/ledger.js';
import { newHome } from '../town.js';
import { unitCost } from './pricing.js';
import { findLot, graphPosition, placeBuilding } from '../world/space.js';
import { ZONE_LABELS } from '../world/zones.js';
import { buildingValue } from './treasury.js';

// home types from the most homes to the fewest: developers build the biggest that fits
const HOME_TYPES_BIGGEST_FIRST = Object.keys(HOME_TYPES).sort(function (a, b) {
  return HOME_TYPES[b].homes - HOME_TYPES[a].homes;
});

/**
 * Builds one home building to let, on a free lot (of a zone, if given) nearest the town centre: a local investor with
 * the wealth pays its value and becomes the landlord, otherwise an outside developer does.
 *
 * @param {Town} town - the simulation state
 * @param {string} homeType - a home file in config/buildings, e.g. 'smallFlats'
 * @param {string} quality - how well it is built, e.g. 'standard'
 * @param {string|null} zone - the zone its lot must be in, or null for any land (debug tools)
 * @param {number} investorWealthMultiple - how many times its value a local investor must have to pay for it
 * @returns {Home|null} the new building, or null if there's no lot for it
 */
export function buildHomeBuilding(town, homeType, quality, zone, investorWealthMultiple) {
  const typeEntry = HOME_TYPES[homeType];
  if (!typeEntry) {
    throw new Error(`"${homeType}" isn't a home type (a home file in config/buildings)`);
  }
  const spot = findLot(town, typeEntry.footprint, zone || undefined);
  if (!spot) {
    return null;
  }
  town.homeBuildings = (town.homeBuildings || 0) + 1;
  const place = graphPosition(town, spot.x, spot.y, typeEntry.footprint);
  const building = newHome(town, {
    name: 'New ' + typeEntry.label.toLowerCase() + ' ' + town.homeBuildings,
    homeType,
    x: place.x,
    y: place.y,
    tenure: 'rent',
    built: quality,
    condition: 1,
  });
  placeBuilding(town, building, spot.x, spot.y);
  const cost = buildingValue(building);
  const investor = localInvestor(town, cost * investorWealthMultiple);
  building.landlord = investor ? investor.id : 'world';
  const rent = unitCost(town, building).total * (1 + building.profile.markup);
  building.priceLogged = rent;
  building.price = rent;
  let homesText = `${typeEntry.homes} homes`;
  if (typeEntry.homes === 1) {
    homesText = 'one home';
  }
  if (investor) {
    spend(town, investor, 'world', cost, 'construction');
    decide(town, investor, `Built ${building.name} (${homesText}) for $${Math.round(cost)}, to let`);
    log(town, `${investor.name} builds ${building.name}: ${homesText} for $${Math.round(cost)}, with a local landlord.`, 'good');
  } else {
    log(town, `An outside developer builds ${building.name}: ${homesText}, rent paid out of town.`, 'good');
  }
  decide(town, building, `Built because homes were short: jobs open and every home full`);
  return building;
}

/**
 * The home type developers would build next: the one with the most homes that a free residential lot fits.
 *
 * @param {Town} town - the simulation state
 * @returns {string|null} the home type, or null if no residential lot is free
 */
export function nextHomeType(town) {
  for (const homeType of HOME_TYPES_BIGGEST_FIRST) {
    const typeEntry = HOME_TYPES[homeType];
    if (findLot(town, typeEntry.footprint, typeEntry.zone)) {
      return homeType;
    }
  }
  return null;
}

/**
 * How many households developers could house next: the homes in the building they would build, or 0 with no free
 * residential lot. Business entry counts it as room for newcomers.
 *
 * @param {Town} town - the simulation state
 * @returns {number} homes
 */
export function developerRoom(town) {
  const homeType = nextHomeType(town);
  if (!homeType) {
    return 0;
  }
  return HOME_TYPES[homeType].homes;
}

/**
 * Developers at a check-in: while a job is open and every rented home is full, build the biggest home building a
 * free residential lot fits (up to developers.mostPerCheckIn of them). Records what the town wants of homes.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Home>} the buildings built
 */
export function developHomes(town) {
  const settings = SETTINGS.developers;
  const built = [];
  for (let count = 0; count < settings.mostPerCheckIn; count++) {
    const openJobs = openJobCount(town);
    if (openJobs === 0 || roomForNewcomers(town) > 0) {
      break;
    }
    const homeType = nextHomeType(town);
    if (!homeType) {
      recordWant(town, 'homes', `${openJobs} jobs open and every home is full`, 'residential');
      break;
    }
    recordWant(town, 'homes', `${openJobs} jobs open and every home is full`, null);
    built.push(buildHomeBuilding(town, homeType, settings.quality, HOME_TYPES[homeType].zone, settings.investorWealthMultiple));
  }
  return built;
}

/**
 * Starts the check-in's record of what the town wants (called at the start of the town's review), keeping the last
 * one to compare with (so an alert is given once, when something becomes stuck).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function startWants(town) {
  town.wantsBefore = town.wants || {};
  town.wants = {};
}

/**
 * Records that the town wants something this check-in: homes, or a kind of business. With a zone given, what stopped
 * it is having no free land of that zone with a road beside it; the news says so the first time.
 *
 * @param {Town} town - the simulation state
 * @param {string} key - 'homes', or a kind of business (its catalogue key)
 * @param {string} why - why it's wanted, in plain words
 * @param {string|null} noLandZone - the zone it found no lot in, or null if it found one
 * @returns {void}
 */
export function recordWant(town, key, why, noLandZone) {
  if (!town.wants) {
    town.wants = {};
  }
  town.wants[key] = { why, noLand: noLandZone };
  const before = town.wantsBefore && town.wantsBefore[key];
  if (noLandZone && !(before && before.noLand)) {
    const what = key === 'homes' ? 'New homes are' : `A new ${labelOf(key)} is`;
    log(town, `${what} wanted (${why}), but there's no free ${ZONE_LABELS[noLandZone].toLowerCase()} land with a road.`, 'warn');
  }
}

/**
 * A kind of business's label in lower case, e.g. 'grocery'.
 *
 * @param {string} type - its catalogue key
 * @returns {string} the label
 */
function labelOf(type) {
  return BUSINESS_TYPES[type].label.toLowerCase();
}
