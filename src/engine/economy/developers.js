// developers.js: The town building by itself (stage 3), the early game's settlers (stage 3b), and the record of what
// the town wants.
//
// THE EARLY GAME (stage 3b): while the town has fewer than earlyGame.untilHouseholds households, newcomers and
// businesses are artificially eager. SETTLERS arrive at each of the town's building passes (up to earlyGame.settlersPerPass) while there
// is free land that takes a house with a road and work in prospect (fewer people out of work than the jobs open plus the jobs
// of the businesses the town wanted at its last check-in); each builds its own house (one of three sizes, at random
// from those that fit: stage 5b) on the free residential lot nearest the centre, for earlyGame.housePrice, and owns it. They take the best-paid open job, or look for work like
// anyone else. Developers wait for the early game to end.
//
// DEVELOPERS build homes on residential land: when homes are short (a job is open and every rented home is full), one
// home building goes up at a building pass (developers.mostPerPass), the biggest home type that a free residential lot
// fits; where land painted for a lower density is free too, a building of that density as often (developerChoices). It is built
// at developers.quality, to be let. A local household with developers.investorWealthMultiple × its value pays and
// becomes the landlord; otherwise an outside developer pays and the rent leaves town. Lots are free until stage 9.
//
// WHAT THE TOWN WANTS (town.wants, plain data, made afresh at each check-in by the town's review): one entry for homes
// and one for each kind of business an entry rule wanted this check-in, each with the reason in plain words and whether
// what stopped it was having no zoned land to build on. The "What the town wants" panel and the alerts read it.

import { BUSINESS_TYPES, DENSITIES, HOME_TYPES, SETTINGS } from '../core/config.js';
import { bestPaid, jobsForNewcomers } from './households.js';
import { decide, households, linesMaking, localInvestor, log, openJobCount, outOfWorkCount, roomForNewcomers, vacancies } from '../core/queries.js';
import { flowHours, gridKeys, gridName, shortHoursRunning, townHasSupply } from './grid.js';
import { gridNow } from './grid-now.js';
import { pay, spend } from '../core/ledger.js';
import { newHome, newHousehold } from '../town.js';
import { unitCost } from './pricing.js';
import { writePeopleRows } from './trip-table.js';
import { graphPosition, placeBuilding } from '../world/space.js';
import { findLot, findLots, fitFor, lotRules } from '../world/fit.js';
import { ZONE_LABELS } from '../world/zones.js';
import { buildingValue } from './treasury.js';
import { isTownOwned } from './town-works.js';

// the densities from the densest: developers build the densest homes that fit
const DENSEST_FIRST = DENSITIES.slice().reverse();

/**
 * Builds one home building to let, on a free lot (that takes a use, if given) nearest the town centre: a local investor with
 * the wealth pays its value and becomes the landlord, otherwise an outside developer does.
 *
 * @param {Town} town - the simulation state
 * @param {string} homeType - a home file in config/buildings, e.g. 'smallFlats'
 * @param {string} quality - how well it is built, e.g. 'standard'
 * @param {object|null} use - what its land must take (zones.js landCheck), or null for any land (debug tools)
 * @param {number} investorWealthMultiple - how many times its value a local investor must have to pay for it
 * @returns {Home|null} the new building, or null if there's no lot for it
 */
export function buildHomeBuilding(town, homeType, quality, use, investorWealthMultiple) {
  const typeEntry = HOME_TYPES[homeType];
  if (!typeEntry) {
    throw new Error(`"${homeType}" isn't a home type (a home file in config/buildings)`);
  }
  const spot = findLot(town, typeEntry.footprint, use || undefined);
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
 * The home types of one density that fit a free lot now.
 *
 * @param {Town} town - the simulation state
 * @param {string} density - 'low', 'medium' or 'high'
 * @param {boolean} [paintedForIt] - true to look only on land painted with that density (any land that takes them if
 *   not given)
 * @returns {Array<{homeType: string, use: object, lot: {x: number, y: number}}>} what could be built and where, in the
 *   order economy.jsonc lists them
 */
export function homesThatFit(town, density, paintedForIt) {
  const homeTypes = Object.keys(HOME_TYPES).filter(homeType => HOME_TYPES[homeType].density === density);
  if (!homeTypes.length) {
    return [];
  }
  // home types of one density ask the same of the land, so one pass over the map finds a lot for each
  const use = Object.assign({ paintedForIt: Boolean(paintedForIt) }, lotRules(homeTypes[0]).use);
  const lots = findLots(town, homeTypes.map(homeType => HOME_TYPES[homeType].footprint), use);
  const found = [];
  homeTypes.forEach(function (homeType, index) {
    if (lots[index]) {
      found.push({ homeType, use, lot: lots[index] });
    }
  });
  return found;
}

/**
 * The houses a settler could build now: those of earlyGame.houseTypes that fit a free lot.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{homeType: string, use: object, lot: {x: number, y: number}}>} the houses (homesThatFit)
 */
function settlerHouses(town) {
  return homesThatFit(town, 'low').filter(home => SETTINGS.earlyGame.houseTypes.includes(home.homeType));
}

/**
 * What developers could build next: homes of the highest density that any free lot takes, and homes of each lower density
 * that free land is painted for. On land with no density painted, that is blocks of flats while they fit, then small
 * flats, then houses.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Array<{homeType: string, use: object}>>} each choice, as the types to draw one from; empty with no
 *   free lot for a home
 */
export function developerChoices(town) {
  const choices = [];
  for (const density of DENSEST_FIRST) {
    const homes = homesThatFit(town, density, choices.length > 0);
    if (homes.length) {
      choices.push(homes);
    }
  }
  return choices;
}

/**
 * One of a list's items, drawn with the town's random numbers (none drawn for a list of one).
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} items - the items, at least one
 * @returns {object} one of them
 */
function drawOne(town, items) {
  if (items.length === 1) {
    return items[0];
  }
  return items[Math.floor(town.rng() * items.length)];
}

/**
 * How many households could be housed next: in the early game, the settlers the early game still has room for (if a
 * house lot is free); after it, the most homes in a building developers could build. 0 with no free residential lot.
 * Business entry counts it as room for newcomers.
 *
 * @param {Town} town - the simulation state
 * @returns {number} homes
 */
export function developerRoom(town) {
  if (isEarlyGame(town)) {
    // settlers build their own houses: as many households as the early game still has room for, if a lot is free
    if (!settlerHouses(town).length) {
      return 0;
    }
    return SETTINGS.earlyGame.untilHouseholds - households(town).length;
  }
  let most = 0;
  for (const choice of developerChoices(town)) {
    for (const option of choice) {
      most = Math.max(most, HOME_TYPES[option.homeType].homes);
    }
  }
  return most;
}

/**
 * Developers at a building pass, once the early game is over: while a job is left for a newcomer and every rented home is full, build the
 * biggest home building a free residential lot fits (up to developers.mostPerPass of them). Records what the town
 * wants of homes.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Home>} the buildings built
 */
export function developHomes(town) {
  const settings = SETTINGS.developers;
  const built = [];
  if (isEarlyGame(town)) {
    return built;
  }
  for (let count = 0; count < settings.mostPerPass; count++) {
    // homes are short when jobs are left over for newcomers and there is nowhere for them to live
    const openJobs = jobsForNewcomers(town);
    if (openJobs === 0 || roomForNewcomers(town) > 0) {
      break;
    }
    const choices = developerChoices(town);
    if (!choices.length) {
      recordWant(town, 'homes', `${openJobs} jobs open and every home is full`, 'residential', 0,
        fitFor(town, SETTINGS.earlyGame.houseTypes[0]));
      break;
    }
    recordWant(town, 'homes', `${openJobs} jobs open and every home is full`, null);
    const choice = drawOne(town, drawOne(town, choices));
    built.push(buildHomeBuilding(town, choice.homeType, settings.quality, choice.use, settings.investorWealthMultiple));
  }
  return built;
}

/**
 * Whether the town is in its early game: fewer than earlyGame.untilHouseholds households.
 *
 * @param {Town} town - the simulation state
 * @returns {boolean} true in the early game
 */
export function isEarlyGame(town) {
  return households(town).length < SETTINGS.earlyGame.untilHouseholds;
}

/**
 * The jobs in prospect: the jobs open now plus the jobs of the businesses the town wanted at its last check-in that had
 * a lot to go on.
 *
 * @param {Town} town - the simulation state
 * @returns {number} jobs
 */
export function jobsInProspect(town) {
  let jobs = openJobCount(town);
  const wanted = town.wantsBefore || {};
  for (const key in wanted) {
    if (key !== 'homes' && !wanted[key].noLand) {
      jobs += wanted[key].jobs || 0;
    }
  }
  return jobs;
}

/**
 * The early game's settlers at a building pass (see the top of this file): while there is free residential land with a road
 * and work in prospect, up to earlyGame.settlersPerPass households arrive, each building its own house.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Household>} the settlers who came
 */
export function settle(town) {
  const early = SETTINGS.earlyGame;
  const came = [];
  for (let count = 0; count < early.settlersPerPass; count++) {
    if (!isEarlyGame(town) || outOfWorkCount(town) >= jobsInProspect(town)) {
      break;
    }
    const houses = settlerHouses(town);
    if (!houses.length) {
      const smallest = early.houseTypes[0];
      recordWant(town, 'homes', 'settlers would come for the work in prospect', HOME_TYPES[smallest].zone, 0,
        fitFor(town, smallest));
      break;
    }
    const house = drawOne(town, houses);
    came.push(settleOne(town, house.homeType, house.lot));
  }
  return came;
}

/**
 * One settler household: arrives with migration.arriveCash, builds a house on the lot for earlyGame.housePrice and owns
 * it, and takes the best-paid open job if there is one.
 *
 * @param {Town} town - the simulation state
 * @param {string} houseType - which of the three houses it builds
 * @param {{x: number, y: number}} spot - the house's lot
 * @returns {Household} the settler
 */
function settleOne(town, houseType, spot) {
  const early = SETTINGS.earlyGame;
  const house = HOME_TYPES[houseType];
  town.homeBuildings = (town.homeBuildings || 0) + 1;
  const place = graphPosition(town, spot.x, spot.y, house.footprint);
  const home = newHome(town, {
    name: 'New house ' + town.homeBuildings, homeType: houseType, x: place.x, y: place.y, tenure: 'own',
    built: early.houseQuality, condition: 1,
  });
  placeBuilding(town, home, spot.x, spot.y);
  const openJobs = vacancies(town);
  let jobId = null;
  if (openJobs.length) {
    jobId = bestPaid(openJobs).id;
  }
  const settler = newHousehold(town, home.id, jobId, 0);
  home.landlord = settler.id;
  home.name = `${settler.name}'s house`;
  // what living there costs, as for any home (an owner pays no rent, but the figure is its cost for the cards)
  const cost = unitCost(town, home).total * (1 + home.profile.markup);
  home.priceLogged = cost;
  home.price = cost;
  // their home and work in the trip table now, so their first street day has its commute
  writePeopleRows(town, settler, []);
  pay(town, 'world', settler.id, SETTINGS.migration.arriveCash, 'arrives');
  pay(town, settler.id, 'world', early.housePrice, 'construction');
  const workText = jobId ? `for a job at ${town.byId[jobId].name}` : 'to look for work';
  decide(town, settler, `Settled in town ${workText}, and built ${home.name} for $${early.housePrice}`);
  decide(town, home, `Built by ${settler.name}, who lives in it`);
  log(town, `${settler.name} settles in town ${workText}, and builds a house.`, 'good');
  return settler;
}

/**
 * What is holding the town back, in plain sentences, the most pressing first (stage 3b): no power at all (stage 3c), no
 * zoned land where something is wanted (for a water works, no industrial land beside the river or the lake: stage 3d),
 * no newcomers for want of work, jobs open with nowhere to live, people out of work, power or water short (stage 3c),
 * the fund below zero.
 * From the town's state and its last record of wants; an empty list when nothing is.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<string>} the reasons
 */
export function whatHoldsTownBack(town) {
  const reasons = [];
  const wants = town.wants || {};
  const stuckByZone = {};
  for (const key in wants) {
    const zone = wants[key].noLand;
    if (!zone) continue;
    // the fit check's sentence, with sizes (stage 3e)
    if (wants[key].landText) {
      reasons.push(wants[key].landText);
      continue;
    }
    // a water works needs its land beside fresh water (stage 3d): said on its own, as what to zone
    if (wants[key].freshWater) {
      reasons.push(`Zone ${ZONE_LABELS[zone].toLowerCase()} land beside the river or the lake for a ${labelOf(key)}`);
      continue;
    }
    if (!stuckByZone[zone]) stuckByZone[zone] = [];
    stuckByZone[zone].push(key === 'homes' ? 'homes' : labelOf(key));
  }
  for (const zone in stuckByZone) {
    reasons.push(`${capitalise(stuckByZone[zone].join(', '))} wanted, but there's no free ${ZONE_LABELS[zone].toLowerCase()} land with a road`);
  }
  const openJobs = openJobCount(town);
  const prospect = jobsInProspect(town);
  const outOfWork = outOfWorkCount(town);
  const everyone = households(town).length;
  if (town.waitingForWorkers) {
    reasons.push(town.waitingForWorkers);
  }
  if (!everyone && prospect === 0) {
    reasons.push('No one has come yet: there is no work in prospect (no business wants to open on the zoned land)');
  } else if (openJobs === 0 && prospect === 0 && outOfWork === 0) {
    reasons.push('No newcomers: no jobs are open and no business is wanted');
  }
  if (openJobs > 0 && roomForNewcomers(town) === 0 && developerRoom(town) === 0) {
    reasons.push(`${openJobs} jobs are open, but every home is full and there's no free residential land`);
  }
  if (outOfWork > 0 && outOfWork >= prospect) {
    reasons.push(`${outOfWork} ${outOfWork === 1 ? 'person is' : 'people are'} out of work: the town needs more jobs`);
  }
  // power and water (stage 3c; by the hour since stage 3i): none at all, or a grid short now, as it has been for hours
  // (stage 5b: so building what it needs ends it at once), and what would end it
  if (town.grid && everyone > 0) {
    const power = shortNow(town, 'power');
    const water = shortNow(town, 'water');
    if (!townHasSupply(town, 'power')) {
      reasons.unshift('No power: build a transformer, a wind farm or an oil power plant beside a road (Build)');
    } else if (power) {
      reasons.push(`Short of power: ${power.name} is asked for ${power.asked} and can supply ${power.supply}; build a transformer, a wind farm or an oil power plant on it (Build), or zone industrial land for a private one`);
    }
    if (!townHasSupply(town, 'water')) {
      reasons.push('No water: water never comes from outside; a water works needs power, then opens on industrial land beside the river or the lake, or the town can build its own (Build)');
    } else if (water) {
      let townWorks = 'a town water works';
      if (linesMaking(town, 'water').some(line => isTownOwned(line))) {
        townWorks = 'another town water works';
      }
      reasons.push(`Short of water: ${water.name} is asked for ${water.asked} and can supply ${water.supply}; zone industrial land beside the river or the lake for another water works, build ${townWorks} (Build), or lay pipes to a network that has one`);
    }
  }
  if (town.byId.town && town.byId.town.cash < 0) {
    reasons.push('The town fund is below zero: nothing new can be built until it recovers');
  }
  return reasons;
}

/**
 * The grid most short of power or water now, if one is and has been for utilities.shortHoursToWarn hours running.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {{name: string, asked: string, supply: string}|null} the grid, and what it is asked for and can supply an
 *   hour, in kW or litres an hour
 */
function shortNow(town, good) {
  let worst = null;
  for (const key of gridKeys(town, good)) {
    if (shortHoursRunning(town, good, key) < SETTINGS.utilities.shortHoursToWarn) continue;
    const now = gridNow(town, good, key);
    if (!(now.supply > 0) || now.s >= SETTINGS.status.okShare) continue;
    if (!worst || now.asked - now.supply > worst.gap) {
      worst = { key, gap: now.asked - now.supply, now };
    }
  }
  if (!worst) {
    return null;
  }
  const inWords = function (units) {
    const anHour = units / flowHours();
    if (good === 'power') {
      return `${(anHour * SETTINGS.display.kWhPerPowerUnit).toFixed(1)} kW`;
    }
    return `${Math.round(anHour * SETTINGS.display.litresPerWaterUnit)} litres an hour`;
  };
  return { name: gridName(good, worst.key), asked: inWords(worst.now.asked), supply: inWords(worst.now.supply) };
}

/**
 * A text with its first letter in capitals.
 *
 * @param {string} text - the text
 * @returns {string} the text, capitalised
 */
function capitalise(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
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
  // why no new business could open this check-in for want of workers (business.js openNewBusinesses), afresh too
  town.waitingForWorkers = null;
  // kinds considered but that wouldn't pay enough to open (business.js recordConsidered), afresh too
  town.considered = {};
}

/**
 * Records that the town wants something this check-in: homes, or a kind of business. With a zone given, what stopped
 * it is having no free land of that zone with a road beside it (and, for a kind that needs fresh water, beside the
 * river or a lake: the want is marked freshWater); the news says so the first time. The fit check's answer (fit.js
 * fitFor) gives the sentence with sizes ("A grocery needs 3×3 of commercial land beside a road; your largest is 1×1")
 * and the largest patch's place, for Show me.
 *
 * @param {Town} town - the simulation state
 * @param {string} key - 'homes', or a kind of business (its catalogue key)
 * @param {string} why - why it's wanted, in plain words
 * @param {string|null} noLandZone - the zone it found no lot in, or null if it found one
 * @param {number} [jobs] - for a business, the jobs it would bring (its expected crew)
 * @param {object} [fit] - the fit check's answer for it (fitFor), if it was asked
 * @returns {void}
 */
export function recordWant(town, key, why, noLandZone, jobs, fit) {
  if (!town.wants) {
    town.wants = {};
  }
  town.wants[key] = { why, noLand: noLandZone, jobs: jobs || 0 };
  if (noLandZone && fit) {
    town.wants[key].landText = fit.text;
    town.wants[key].place = fit.place;
  }
  // a kind whose lot must touch fresh water (a water works) was stopped by having no such land (stage 3d)
  const freshWater = Boolean(noLandZone && BUSINESS_TYPES[key] && BUSINESS_TYPES[key].needsFreshWater);
  if (freshWater) {
    town.wants[key].freshWater = true;
  }
  const before = town.wantsBefore && town.wantsBefore[key];
  if (noLandZone && !(before && before.noLand)) {
    const what = key === 'homes' ? 'New homes are' : `A new ${labelOf(key)} is`;
    let where = 'with a road';
    if (freshWater) {
      where = 'with a road beside the river or the lake';
    }
    let landText = `there's no free ${ZONE_LABELS[noLandZone].toLowerCase()} land ${where}`;
    if (fit) {
      landText = fit.text.charAt(0).toLowerCase() + fit.text.slice(1);
    }
    log(town, `${what} wanted (${why}), but ${landText}.`, 'warn');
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
