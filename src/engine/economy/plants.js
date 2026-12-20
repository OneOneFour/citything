// plants.js: Power plants' and water works' decisions (stage 3i), at check-ins, with a gap between opening and closing
// so plants don't pop in and out (settings.jsonc utilities):
//   - HIRE when a plant supplied all it could offer at its grid's busiest hour hireAfterFullDays days running (its
//     staff set how much it makes, not when). No wage cuts for losses;
//   - LAY OFF one worker at a time while losing money and not used to the full at the busiest hour;
//   - A NEW PRIVATE PLANT opens on a grid only when every plant on it is fully staffed and either yesterday's hours
//     would have paid a new one entryMargin over its costs (offering at the price the pricing rule would set it, at the
//     town's actual staff speed, behind the cheaper offers), or the grid's busiest hour was short peakShortDays days
//     running and a new one would at least cover its costs (a water network with no works at all: whatever its costs,
//     since water comes from nowhere else). At most one opening of a kind per grid every daysBetweenOpenings days
//     (kept by place, since grid numbers change with the layout);
//   - CLOSE after closeAfterDays days running at a loss, never in the first graceDays days (laying its staff off).
// The flows note each grid's and each plant's busiest hour of the day (notePeaks).

import { BUSINESS_TYPES, RECIPES, SETTINGS, maxWorkersOf, qualityRecipe, staffSpeed } from '../core/config.js';
import { decide, people, staffCount } from '../core/queries.js';
import { chanceThisCheckIn, checkInsInDays } from '../core/time.js';
import { emptyByGood, flowHours, gridName, gridOf, gridHours, gridKeyOf, plantPerHour, plantsOn, gridCapacity } from './grid.js';
import { importPrice } from './market.js';
import { otherInputsPerUnit } from './production.js';
import { closeBusiness, expectedWage, wantAndMaybeOpen } from './business.js';
import { fitFor } from '../world/fit.js';
import { coverTiles, gridOfTile } from '../world/coverage.js';
import { waterNetworkTouching } from '../world/water-networks.js';
import { formatPrice } from '../core/util.js';
import { isTownOwned } from './town-water.js';

// --- the busiest hours

/**
 * Notes, at each flow, each grid's busiest hour of the day so far and whether it was short, and each plant's: whether
 * it supplied all it could offer in its grid's busiest hour. A new day starts each count again, keeping how many days
 * running a grid's busiest hour was short (shortDays) and a plant was used to the full in it (fullAtPeakDays). Grid
 * keys renumber with the layout, so the grids' counts start again then.
 *
 * @param {Town} town - the simulation state
 * @param {number} step - the flow step
 * @param {object} hour - the flow's record entry ({version, power: {key: figures}, water: ...})
 * @param {object} solved - each grid's result (dispatch.js solveGrid), by utility and key
 * @returns {void}
 */
export function notePeaks(town, step, hour, solved) {
  const day = Math.floor(step * flowHours() / 24);
  const grid = gridOf(town);
  if (grid.peaksVersion !== hour.version) {
    grid.peaks = emptyByGood();
    grid.peaksVersion = hour.version;
  }
  for (const good in solved) {
    for (const key in solved[good]) {
      const figures = hour[good][key];
      let entry = grid.peaks[good][key];
      if (!entry || entry.day !== day) {
        let shortDays = 0;
        if (entry && entry.day === day - 1 && entry.short) {
          shortDays = entry.shortDays + 1;
        }
        entry = { day, demand: -1, short: false, shortDays };
        grid.peaks[good][key] = entry;
      }
      if (figures.asked >= entry.demand) {
        entry.demand = figures.asked;
        entry.short = figures.asked > 0 && figures.s < SETTINGS.status.okShare;
      }
      for (const offer of solved[good][key].offers) {
        if (offer.line) {
          notePlantPeak(offer.line, day, figures.asked, offer);
        }
      }
    }
  }
}

/**
 * A plant's busiest hour of the day so far: whether it supplied (and exported) all its staff could make in its grid's
 * busiest hour. A new day keeps how many days running it was.
 *
 * @param {ProductionLine} line - the plant
 * @param {number} day - the day of the flow
 * @param {number} asked - its grid's demand in the flow
 * @param {object} offer - its offer in the flow (dispatch.js)
 * @returns {void}
 */
function notePlantPeak(line, day, asked, offer) {
  if (line.peakDay !== day) {
    let running = 0;
    if (line.peakDay === day - 1 && line.peakFull) {
      running = (line.fullAtPeakDays || 0) + 1;
    }
    line.fullAtPeakDays = running;
    line.peakDay = day;
    line.peakDemand = -1;
    line.peakFull = false;
  }
  if (asked >= line.peakDemand) {
    line.peakDemand = asked;
    line.peakFull = offer.full > 0 && offer.supplied + offer.exported >= offer.full - 1e-9;
  }
}

// --- hiring and laying off

/**
 * A plant's hiring and laying off at its review (business.js decideStaff, instead of the usual rules): it hires one
 * when it gave all it could at its grid's busiest hour hireAfterFullDays days running; while losing money and not
 * used to the full at the busiest hour, it lets one go (never its last; never the town's own works).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the plant's line
 * @param {Array<Person>} staff - its staff now; a worker let go is removed from the end
 * @param {function(Town, ProductionLine, Array<Person>): Person} letGo - lets its last worker go (business.js)
 * @returns {void}
 */
export function decidePlantStaff(town, line, staff, letGo) {
  const rules = SETTINGS.utilities;
  const full = (line.fullAtPeakDays || 0) >= rules.hireAfterFullDays;
  if (full && line.wanted < maxWorkersOf(line) && staff.length >= line.wanted &&
    town.rng() < chanceThisCheckIn(SETTINGS.hiring.chancePerDay)) {
    line.wanted++;
    line.fullAtPeakDays = 0;
    decide(town, line, `Decided to hire: it gave all it could at its grid's busiest hour ${rules.hireAfterFullDays} days running`);
    return;
  }
  const losing = (line.business.lossDays || 0) >= 1;
  const usedToTheFull = (line.fullAtPeakDays || 0) > 0 || line.peakFull;
  if (losing && !usedToTheFull && staff.length > 1 && !isTownOwned(line) &&
    town.rng() < chanceThisCheckIn(SETTINGS.layoffs.chancePerDay)) {
    const worker = letGo(town, line, staff);
    decide(town, line, `Let ${worker.name} go: losing money, and not needed to the full even at its grid's busiest hour`);
  }
}

// --- closing

/**
 * Notes, at the end of each day, how many days running a plant has lost money (business.lossDays), from yesterday's
 * profit of its lines.
 *
 * @param {Business} business - a power plant or water works
 * @returns {void}
 */
export function notePlantDay(business) {
  let profit = 0;
  for (const line of business.lines) {
    profit += (line.lastRound && line.lastRound.profitT) || 0;
  }
  if (profit < 0) {
    business.lossDays = (business.lossDays || 0) + 1;
  } else {
    business.lossDays = 0;
  }
}

/**
 * Whether a private plant should close: closeAfterDays days running at a loss, and open at least graceDays.
 *
 * @param {Business} business - a power plant or water works
 * @returns {boolean} true if it should
 */
export function plantShouldClose(business) {
  const rules = SETTINGS.utilities;
  const oldEnough = (business.age || 0) >= checkInsInDays(rules.graceDays);
  return oldEnough && (business.lossDays || 0) >= rules.closeAfterDays;
}

/**
 * Closes a private plant that has lost money closeAfterDays days running (plantShouldClose), saying why in numbers:
 * how much of what it could make it sold, and that cheaper supply on its grid comes first when that is why.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the plant
 * @returns {boolean} true if it closed
 */
export function considerClosingPlant(town, business) {
  if (!plantShouldClose(business)) {
    return false;
  }
  const line = business.lines[0];
  const good = RECIPES[line.recipeKey].makes;
  const days = business.lossDays;
  let why = `lost money ${days} days running`;
  if (line.capEMA > 0) {
    const share = Math.round(100 * Math.min(1, (line.servedEMA || 0) / line.capEMA));
    why += `, selling ${share}% of what it could make`;
    const cheaper = plantsOn(town, good, gridKeyOf(town, good, business.id))
      .some(other => other !== line && other.price < line.price);
    const imports = good === 'power' && gridCapacity(town, gridKeyOf(town, good, business.id)) > 0 &&
      importPrice(town, good) < line.price;
    if (share < 50 && (cheaper || imports)) {
      why += `: cheaper supply on ${gridName(good, gridKeyOf(town, good, business.id))} comes first`;
    }
  }
  closeBusiness(town, business, why);
  return true;
}

// --- opening

/**
 * The town's staff speed now: the average speed of everyone with a job (1 with nobody working).
 *
 * @param {Town} town - the simulation state
 * @returns {number} the speed
 */
export function townStaffSpeed(town) {
  let total = 0;
  let count = 0;
  for (const person of people(town)) {
    if (person.job) {
      total += staffSpeed(person.wb);
      count++;
    }
  }
  return count ? total / count : 1;
}

/**
 * What a new private plant of a kind would have earned on a grid over yesterday's hours (the grid's record): staff at
 * the town's actual speed and wage, offering a 24th of its day each hour behind the cheaper offers on the grid now
 * (plants, and for power the transformers' kW when importing is cheaper), at the price the pricing rule would set it:
 * cost plus its markup, its labour a unit counting idle staff as a utility's does (pricing.js unitCost: its staff over
 * what it sells, never fewer units than utilities.idleSalesFloorShare of what they can make). The price and what it sells settle in a few rounds
 * (a dearer price can put imports ahead of it). The crew from 1 to its crew cap that would have made the most. Null
 * before the grid has a record.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of plant ('power' or 'water')
 * @param {string} key - the grid's key
 * @returns {{crew: number, units: number, price: number, revenue: number, cost: number}|null} units a day it would
 *   have sold, its price, and its revenue and costs a day in $
 */
export function entryEstimate(town, type, key) {
  const lineSetup = BUSINESS_TYPES[type].lines[0];
  const good = RECIPES[lineSetup.recipe].makes;
  const hours = gridHours(town, good, key);
  if (!hours.length) {
    return null;
  }
  const recipe = qualityRecipe(lineSetup.recipe, null);
  const speed = townStaffSpeed(town);
  const wage = expectedWage(town, lineSetup);
  const nonLabour = otherInputsPerUnit(town, recipe);
  const perWorker = speed / recipe.labour;
  const scale = 24 / (hours.length * flowHours());

  /**
   * What the plant would sell a day at a price, with a crew's capacity, behind the cheaper offers.
   *
   * @param {number} price - its price, $ a unit
   * @param {number} perFlow - what it offers in a flow
   * @returns {number} units a day
   */
  function unitsAt(price, perFlow) {
    let cheaper = 0;
    for (const line of plantsOn(town, good, key)) {
      if (line.price < price) {
        cheaper += plantPerHour(line) * flowHours();
      }
    }
    if (good === 'power' && importPrice(town, good) < price) {
      cheaper += gridCapacity(town, key) * flowHours();
    }
    let units = 0;
    for (const hour of hours) {
      units += Math.max(0, Math.min(perFlow, hour.asked - cheaper));
    }
    return units * scale;
  }

  let best = null;
  for (let crew = 1; crew <= lineSetup.maxCrew; crew++) {
    const capacity = Math.min(lineSetup.maxOutput, crew * perWorker);
    const perFlow = capacity / 24 * flowHours();
    let price = (wage * recipe.labour / speed + nonLabour) * (1 + lineSetup.markup);
    let units = unitsAt(price, perFlow);
    for (let round = 0; round < 3; round++) {
      const floor = SETTINGS.utilities.idleSalesFloorShare * capacity;
      const labourPerUnit = wage * Math.max(recipe.labour / speed, crew / Math.max(units, floor, 1e-9));
      price = (labourPerUnit + nonLabour) * (1 + lineSetup.markup);
      units = unitsAt(price, perFlow);
    }
    const revenue = units * price;
    const cost = crew * wage + units * nonLabour;
    if (!best || revenue - cost > best.revenue - best.cost) {
      best = { crew, units, price, revenue, cost };
    }
  }
  return best;
}

/**
 * Whether a private plant of a kind opened lately (within daysBetweenOpenings) at a place now on a grid.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {boolean} true if one did
 */
function openedLately(town, good, key) {
  const since = town.round - checkInsInDays(SETTINGS.utilities.daysBetweenOpenings);
  for (const opening of gridOf(town).openings || []) {
    if (opening.good !== good || opening.round <= since) continue;
    if (lotKeys(town, good, opening).includes(key)) {
      return true;
    }
  }
  return false;
}

/**
 * The grids a lot is (or would be) on: for power, every grid within the cover's reach of it (a new lot's cover joins
 * any grid it touches); for water, the network touching it.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {{x: number, y: number, w: number, h: number}} lot - the lot
 * @returns {Array<string>} grid keys
 */
function lotKeys(town, good, lot) {
  if (good === 'water') {
    const network = waterNetworkTouching(town, lot.x, lot.y, lot.w, lot.h);
    return network < 0 ? [] : ['w' + network];
  }
  const keys = new Set();
  const reach = coverTiles() + 1;
  for (let y = lot.y - reach; y < lot.y + lot.h + reach; y++) {
    for (let x = lot.x - reach; x < lot.x + lot.w + reach; x++) {
      const grid = gridOfTile(town, x, y);
      if (grid >= 0) {
        keys.add('g' + grid);
      }
    }
  }
  return [...keys];
}

/**
 * The grids of a utility that want a new private plant of a kind (see the top of this file), with each one's estimate.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of plant
 * @returns {Array<{key: string, estimate: object, peakShort: boolean}>} the grids
 */
export function gridsWantingPlant(town, type) {
  const lineSetup = BUSINESS_TYPES[type].lines[0];
  const good = RECIPES[lineSetup.recipe].makes;
  const rules = SETTINGS.utilities;
  const grid = gridOf(town);
  const hours = grid.hours;
  if (!hours.length) {
    return [];
  }
  const wanting = [];
  for (const key in hours[hours.length - 1][good] || {}) {
    if (key === 'none') continue;
    const plants = plantsOn(town, good, key);
    const fullyStaffed = plants.every(line => staffCount(town, line) >= maxWorkersOf(line));
    if (!fullyStaffed || openedLately(town, good, key)) continue;
    const estimate = entryEstimate(town, type, key);
    if (!estimate || !(estimate.cost > 0)) continue;
    const peak = grid.peaks && grid.peaks[good] && grid.peaks[good][key];
    const peakShort = Boolean(peak) && peak.shortDays >= rules.peakShortDays;
    const pays = estimate.revenue >= (1 + rules.entryMargin) * estimate.cost;
    // a water network with no works at all can get water nowhere else (it never comes from outside), so its first
    // works opens once it has been short 2 days, before it would pay: its first days' grace (graceDays) is for the
    // town to grow into it; anywhere else a shortage wants a plant that would at least cover its costs
    const nothingElse = good === 'water' && plants.length === 0;
    const covers = estimate.revenue >= estimate.cost || nothingElse;
    if (pays || (peakShort && covers)) {
      wanting.push({ key, estimate, peakShort });
    }
  }
  return wanting;
}

/**
 * The entry rule for a kind of private plant (business.js openWhereWanted, for power plants and water works): if a
 * grid wants one (gridsWantingPlant), it is wanted, and opens where land fits only if that land is on such a grid; an
 * opening is remembered by place.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of plant ('power' or 'water')
 * @returns {void}
 */
export function considerPlantOpening(town, type) {
  const wanting = gridsWantingPlant(town, type);
  if (!wanting.length) {
    return;
  }
  const lineSetup = BUSINESS_TYPES[type].lines[0];
  const good = RECIPES[lineSetup.recipe].makes;
  const fit = fitFor(town, type);
  let chosen = wanting[0];
  if (fit.fits && fit.place) {
    const keys = lotKeys(town, good, fit.place);
    chosen = wanting.find(entry => keys.includes(entry.key));
    if (!chosen) {
      return;
    }
  }
  const estimate = chosen.estimate;
  const name = gridName(good, chosen.key);
  let why = `because ${name} would pay a new one: about ${Math.round(estimate.units)} a day at ` +
    `${formatPrice(estimate.price)}, ${Math.round(100 * (estimate.revenue / estimate.cost - 1))}% over its costs`;
  if (chosen.peakShort) {
    why = `because ${name} has been short at its busiest hour ${SETTINGS.utilities.peakShortDays} days running`;
  }
  const opened = wantAndMaybeOpen(town, type, null, why, SETTINGS.entry.chancePerDay);
  if (opened && opened.lot) {
    const grid = gridOf(town);
    if (!grid.openings) {
      grid.openings = [];
    }
    grid.openings.push({ good, x: opened.lot.x, y: opened.lot.y, w: opened.lot.w, h: opened.lot.h, round: town.round });
    const since = town.round - checkInsInDays(SETTINGS.utilities.daysBetweenOpenings);
    grid.openings = grid.openings.filter(opening => opening.round > since);
  }
}
