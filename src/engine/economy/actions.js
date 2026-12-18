// actions.js: Player actions (shocks, opening businesses, building flats) and debug actions.

import { HOME_TYPES, SETTINGS, buildCost, qualityLabel, typeHasQuality } from '../core/config.js';
import { drawHouseholdMakeup, newHome, newHousehold } from '../town.js';
import { hasRoomFor } from './needs.js';
import { affordableHomes, demolishHome, vacantPlaces } from './homes.js';
import { valueForMoney } from './households.js';
import { noteHomeFreed } from './events.js';
import { decide, freeHomes, isOpen, localInvestor, log, staffOf } from '../core/queries.js';
import { pay, spend } from '../core/ledger.js';
import { unitCost } from './pricing.js';
import { changeQuality, closeBusiness, openBusiness } from './business.js';
import { findLot, graphPosition, placeBuilding } from '../world/space.js';

export const actions = {
  /**
   * Shock: world timber prices collapse (the level they drift around drops, and recovers slowly).
   *
   * @param {Town} town - the simulation state
   * @returns {void}
   */
  crash(town) {
    town.world.mean.timber *= SETTINGS.shocks.timberCrash;
    log(town, 'World timber prices collapse. Logging Co.’s accountants reach for the antacids.', 'bad');
  },

  /**
   * Shock: world oil prices spike (the energy index's level jumps, up to a cap, and recovers slowly).
   *
   * @param {Town} town - the simulation state
   * @returns {void}
   */
  energy(town) {
    const shocks = SETTINGS.shocks;
    town.world.mean.energy = Math.min(shocks.oilSpikeCap, town.world.mean.energy * shocks.oilSpike);
    log(town, 'World oil prices spike. Power, which runs on imported oil, sees its costs jump.', 'bad');
  },

  /**
   * Opens a logging company.
   *
   * @param {Town} town - the simulation state
   * @returns {void}
   */
  logging(town) {
    openBusiness(town, 'logging', 'to cut timber for the outside world');
  },

  /**
   * Opens a power company.
   *
   * @param {Town} town - the simulation state
   * @returns {void}
   */
  power(town) {
    openBusiness(town, 'power', 'to sell power to the town');
  },

  /**
   * Opens a water company.
   *
   * @param {Town} town - the simulation state
   * @returns {void}
   */
  water(town) {
    openBusiness(town, 'water', 'to sell water to the town');
  },

  /**
   * Opens any kind of business in the catalogue, at any quality all its lines have a recipe for. With no quality it
   * picks the most profitable of those it opens at by itself (utilities have no quality).
   *
   * @param {Town} town - the simulation state
   * @param {string} type - its entry in the business catalogue, e.g. 'cafe'
   * @param {string} [quality] - e.g. 'good'; leave out to let the business pick
   * @returns {Business|null} the new business, or null if there's no space for it
   */
  open(town, type, quality) {
    let chosenQuality = quality;
    if (!chosenQuality) {
      // utilities have no quality (null); for others, undefined asks openBusiness to pick the most profitable
      if (typeHasQuality(type)) {
        chosenQuality = undefined;
      } else {
        chosenQuality = null;
      }
    }
    return openBusiness(town, type, 'opened by the player', chosenQuality);
  },

  /**
   * Debug: changes the quality a business makes, throwing away all its stock, output and input (see changeQuality). In
   * the game a change of quality will be the business's own choice, its way to upgrade; for now only this debug action
   * makes one.
   *
   * @param {Town} town - the simulation state
   * @param {string} businessId - the business's id
   * @param {string} quality - e.g. 'good'
   * @returns {boolean} true if it changed
   */
  changeQuality(town, businessId, quality) {
    const business = town.byId[businessId];
    if (!business || business.kind !== 'firm' || !business.open) {
      return false;
    }
    return changeQuality(town, business, quality);
  },

  /**
   * Opens a furniture workshop.
   *
   * @param {Town} town - the simulation state
   * @param {string} [quality] - e.g. 'good'; leave out to let the business pick
   * @returns {Business|null} the new business, or null if there's no space for it
   */
  workshop(town, quality) {
    return actions.open(town, 'workshop', quality);
  },

  /**
   * Opens a farm.
   *
   * @param {Town} town - the simulation state
   * @param {string} [quality] - e.g. 'good'; leave out to let the business pick
   * @returns {Business|null} the new business, or null if there's no space for it
   */
  farm(town, quality) {
    return actions.open(town, 'farm', quality);
  },

  /**
   * Opens a grocery.
   *
   * @param {Town} town - the simulation state
   * @param {string} [quality] - e.g. 'good'; leave out to let the business pick
   * @returns {Business|null} the new business, or null if there's no space for it
   */
  grocery(town, quality) {
    return actions.open(town, 'grocery', quality);
  },

  /**
   * Opens a café (a kitchen and a coffee bar).
   *
   * @param {Town} town - the simulation state
   * @param {string} [quality] - e.g. 'good'; leave out to let the business pick
   * @returns {Business|null} the new business, or null if there's no space for it
   */
  cafe(town, quality) {
    return actions.open(town, 'cafe', quality);
  },

  /**
   * Opens a restaurant (a diner).
   *
   * @param {Town} town - the simulation state
   * @param {string} [quality] - e.g. 'good'; leave out to let the business pick
   * @returns {Business|null} the new business, or null if there's no space for it
   */
  restaurant(town, quality) {
    return actions.open(town, 'diner', quality);
  },

  /**
   * Builds homes to rent out: one building of a home type (a home file in config/buildings) at a quality, on the free lot
   * nearest the town centre that fits it (findLot). A local investor pays for it (and becomes the landlord) if one is rich enough; otherwise an outside
   * developer builds it and the rent goes out of town.
   *
   * @param {Town} town - the simulation state
   * @param {string} [quality='standard'] - how well the homes are built, e.g. 'good'
   * @param {string} [homeType='smallFlats'] - which kind of building, e.g. 'block'
   * @returns {Home|undefined} the new building, or undefined if there's no land left
   */
  housing(town, quality = 'standard', homeType = 'smallFlats') {
    const typeEntry = HOME_TYPES[homeType];
    if (!typeEntry) {
      throw new Error(`"${homeType}" isn't a home type (a home file in config/buildings)`);
    }
    const spot = findLot(town, typeEntry.footprint);
    if (!spot) {
      log(town, `There’s no room left for new ${typeEntry.label.toLowerCase()}.`, 'warn');
      return;
    }
    town.homeBuildings = (town.homeBuildings || 0) + 1;
    const cost = buildCost(quality, homeType);
    const investor = localInvestor(town, cost * SETTINGS.housingAction.investorWealthMultiple);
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
    if (investor) {
      building.landlord = investor.id;
    } else {
      building.landlord = 'world';
    }
    const rent = unitCost(town, building).total * (1 + building.profile.markup);
    building.priceLogged = rent;
    building.price = rent;
    let homesText = `${typeEntry.homes} ${qualityLabel(quality)} homes`;
    if (typeEntry.homes === 1) {
      homesText = `one ${qualityLabel(quality)} home`;
    }
    if (investor) {
      spend(town, investor, 'world', cost, 'construction');
      log(town, `${investor.name} builds ${building.name}: ${homesText} for $${cost}, with a local landlord.`, 'good');
    } else {
      log(town, `An outside developer builds ${building.name}: ${homesText}, rent paid out of town.`, 'good');
    }
    // new homes are free homes: households that want to move get a look at the next fast step
    noteHomeFreed(town, building, `${building.name} was just built`);
    return building;
  },

  /**
   * Debug: demolishes a home building now; the households living there rehouse at once at the next fast step, as a
   * forced move (or leave town if no home has room for them).
   *
   * @param {Town} town - the simulation state
   * @param {string} id - the home building's id
   * @returns {boolean} true if it was demolished
   */
  demolish(town, id) {
    const home = town.byId[id];
    if (!home || home.kind !== 'residence' || home.gone) {
      return false;
    }
    demolishHome(town, home, `${home.name} was demolished`);
    return true;
  },

  /**
   * Debug: shuts a business now.
   *
   * @param {Town} town - the simulation state
   * @param {string} id - the business's id
   * @returns {void}
   */
  close(town, id) {
    const business = town.byId[id];
    if (isOpen(business)) {
      closeBusiness(town, business, 'closed by the player');
    }
  },

  /**
   * Debug: brings in a new household from outside (a single or a couple, drawn from the mix), one of whom works on one
   * of a business's production lines. They move into the free home with the best quality for its rent + bills (among
   * those the wage can afford) and arrive
   * with some cash.
   *
   * @param {Town} town - the simulation state
   * @param {string} id - a production line's id, or a business's (for its first line)
   * @returns {void}
   */
  addWorker(town, id) {
    const named = town.byId[id];
    if (!isOpen(named)) {
      return;
    }
    let line = named;
    if (named.lines) {
      line = named.lines[0];
    }
    const business = line.business;
    const makeup = drawHouseholdMakeup(town);
    const roomy = vacantPlaces(town, freeHomes(town)).filter(place => hasRoomFor(place.unit, makeup));
    const bestValueFirst = affordableHomes(town, roomy, line.wage).sort(function (a, b) {
      return valueForMoney(town, b) - valueForMoney(town, a);
    });
    const place = bestValueFirst[0];   // only an empty unit: never squeeze them into a full one
    if (!place) {
      log(town, 'There’s nowhere for a new worker to live.', 'warn');
      return;
    }
    const home = place.home;
    const household = newHousehold(town, home.id, line.id, 0, makeup, place.unit.index);
    pay(town, 'world', household.id, SETTINGS.migration.arriveCash, 'arrives');
    line.wanted = Math.max(line.wanted, staffOf(town, line).length);
    decide(town, household, `Moved to ${home.name} to work at ${business.name} (added by the player)`);
    decide(town, business, `${household.name} joined (added by the player)`);
    log(town, `${household.name} moves into ${home.name} to work at ${business.name}.`, 'good');
  },
};
