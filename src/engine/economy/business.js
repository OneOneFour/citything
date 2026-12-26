// business.js: Businesses' decisions: each production line's wage (one rule: raise while a job stays open, cut while
// losing money), hiring, layoffs, pausing a line; the business closing through debt; and new businesses opening. A
// business's lines decide separately, but share one till: a line that loses money cuts pay and lays off, while only the
// business as a whole closes, by a chance each round once in debt. The business's review (business-review.js) calls
// these in order, once a round.

import { considerClosingPlant, considerPlantOpening, decidePlantStaff } from './plants.js';
import { formatPrice, percent } from '../core/util.js';
import {
  BUSINESS_TYPES, GOODS, RECIPES, ROLES, SETTINGS, canExport, educationOf, isExporter, isUtilityGood, maxOutputOf,
  maxWorkersOf, productOf, qualityLabel, scaledCaps,
  recipeOf, selfOpeningQualities, typeMakesLabel, typeProducts, typeQualities, UTILITIES,
} from '../core/config.js';
import { exportPrice } from './market.js';
import { newBusiness, openingPrice } from '../town.js';
import {
  decide, businesses, householdOf, households, isUtility, linesMaking, localInvestor, log, openJobCount,
  outOfWorkCount, people, productionLines, roomForNewcomers, roundCached, staffCount, staffOf,
} from '../core/queries.js';
import { averagingCheckIns, pay, spend } from '../core/ledger.js';
import { chanceThisBuildPass, chanceThisCheckIn, checkInsIn, checkInsInDays, checkInsPerDay } from '../core/time.js';
import { NEED_BY_KEY, SHOP_NEEDS, countsInWords, goodsCountedBy, needPhrase } from './needs.js';
import { developerRoom, isEarlyGame, recordWant } from './developers.js';
import { bestQuality, expectedLineProfit, expectedProfit } from './pricing.js';
import { clearLot, graphPosition, placeBuilding } from '../world/space.js';
import { endFitCache, fitFor, startFitCache } from '../world/fit.js';
import { claimRules, spreadClaim } from '../world/claims.js';
import { goodsHeld, listByQuality } from './inventory.js';
import { wealth } from '../core/queries.js';
import { isTownOwned } from './town-works.js';
import { tradesOutside } from './grid.js';
import { townDemand } from './production.js';

// --- wages

/**
 * The typical (median) wage a worker in town earns, or null if nobody works here (worked out once a round).
 *
 * @param {Town} town - the simulation state
 * @returns {number|null} the median wage a round over every worker (each person with a job), in $, or null if nobody
 *   works here
 */
export function typicalWage(town) {
  return roundCached(town, 'typicalWage', function () {
    const wages = [];
    for (const person of people(town)) {
      const employer = person.job && town.byId[person.job];
      if (employer) wages.push(employer.wage);
    }
    if (!wages.length) return null;
    wages.sort((a, b) => a - b);
    return wages[Math.floor(wages.length / 2)];
  });
}

/**
 * The typical (median) wage paid to workers whose role needs a given education level, or null if nobody at that level
 * works here (worked out once a round).
 *
 * @param {Town} town - the simulation state
 * @param {number} education - the education level (0 = no qualifications)
 * @returns {number|null} the median wage a round over those workers, in $, or null if there are none
 */
export function medianWage(town, education) {
  return roundCached(town, 'medianWage|' + education, function () {
    const wages = [];
    for (const person of people(town)) {
      const employer = person.job && town.byId[person.job];
      if (employer && educationOf(employer) === education) wages.push(employer.wage);
    }
    if (!wages.length) return null;
    wages.sort((a, b) => a - b);
    return wages[Math.floor(wages.length / 2)];
  });
}

/**
 * The outside wage for a line's job: what the same job pays in the next town, after the commute
 * (wages.outsideShareOfBaseWage of its catalogue base wage). Nobody in town works for less, as no good sells for less
 * than its export price.
 *
 * @param {ProductionLine|object} line - the production line (or anything with its catalogue profile)
 * @returns {number} $ a day
 */
export function outsideWage(line) {
  return SETTINGS.wages.outsideShareOfBaseWage * line.profile.baseWage;
}

/**
 * Is anyone in town out of work and looking? While someone is, a job fills at a lower offer and a losing line can cut
 * its wage; with nobody looking, its staff would leave instead. (Everyone has the same education for now, so it is one
 * count for every job.)
 *
 * @param {Town} town - the simulation state
 * @returns {boolean} true if someone is out of work
 */
export function someoneLookingForWork(town) {
  return outOfWorkCount(town) > 0;
}

/**
 * What a new production line offers at first: the median wage paid in town to workers whose role needs the same
 * education, or startBelowMedian under it while someone is out of work (they'd take it); never under the outside wage.
 * When nobody takes the job, the offer rises in steps.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the new line
 * @returns {number|null} the starting wage a day, in $, or null if nobody at that level works here yet
 */
export function startingOffer(town, line) {
  const median = medianWage(town, educationOf(line));
  if (median == null) return null;
  let offer = median;
  if (someoneLookingForWork(town)) {
    offer = median * (1 - SETTINGS.wages.startBelowMedian);
  }
  return Math.max(outsideWage(line), offer);
}

/**
 * An education level in plain words: 0 is "no qualifications".
 *
 * @param {number} education - the education level
 * @returns {string} e.g. 'no qualifications'
 */
export function educationLabel(education) {
  if (education === 0) return 'no qualifications';
  return `education level ${education}`;
}

/**
 * Sets a new production line's first wage offer and records why: the starting offer (startingOffer: the median wage
 * paid in town to workers with its role's education, less startBelowMedian while someone is out of work, never under the
 * outside wage), or, if nobody at that level works here, its base wage from the catalogue.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the new line
 * @returns {void}
 */
export function setFirstOffer(town, line) {
  const education = educationOf(line);
  const offer = startingOffer(town, line);
  const workers = `workers with ${educationLabel(education)}`;
  const role = ROLES[line.profile.role].label.toLowerCase();
  if (offer == null) {
    line.wage = line.profile.baseWage;
    decide(town, line, `${line.profile.label}: offers a ${role} its base wage of $${Math.round(line.wage)} a day, ` +
      `since no ${workers} work in town yet`);
    return;
  }
  line.wage = offer;
  const median = Math.round(medianWage(town, education));
  let why;
  if (offer === outsideWage(line)) {
    why = `the outside wage: what a ${role} earns in the next town, after the commute`;
  } else if (someoneLookingForWork(town)) {
    why = `${percent(SETTINGS.wages.startBelowMedian)} under the median wage paid in town to ${workers} ($${median}), ` +
      'since people are out of work';
  } else {
    why = `the median wage paid in town to ${workers}, since nobody is out of work`;
  }
  decide(town, line, `${line.profile.label}: offers a ${role} $${Math.round(offer)} a day, ${why}`);
}

/**
 * What a new production line expects to end up paying: the town's typical wage (its own base wage until anyone works
 * here).
 *
 * @param {Town} town - the simulation state
 * @param {object} profile - the line's set-up from the business catalogue; its baseWage is the fallback
 * @returns {number} the expected wage a round, in $
 */
export function expectedWage(town, profile) {
  return typicalWage(town) ?? profile.baseWage;
}

/**
 * A number for a sentence: whole above 10, otherwise to one decimal place ("12", "2.5").
 *
 * @param {number} x - the number to show
 * @returns {string} the rounded number as text
 */
export function roundForText(x) {
  if (x >= 10) return Math.round(x).toString();
  return (Math.round(x * 10) / 10).toString();
}

/**
 * The most a production line will pay each worker: (1 − keepShare) of what each brings in, so it keeps a margin for bad
 * days. What they bring in = what it expects to sell a round × its margin before wages, shared over the staff it wants.
 * An exporter expects to sell all it makes at the export price; anything else (power and water included) what its
 * customers in town want, at its own price.
 * An exporter can sell everything they make (at the export price). A line selling in town sells only what its
 * customers want (served + sold out); a new one goes by the demand it expected when it opened until it has
 * averagingDays of its own figures.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line employing them
 * @param {number} [workerCount] - how many staff to share it over (default: the staff it has or wants, at least 1)
 * @returns {number} the highest wage a round it can afford, in $ (Infinity if it has no costs yet or needs no labour)
 */
export function affordableWage(town, line, workerCount) {
  const recipe = recipeOf(line);
  const cost = line.cost;
  if (!cost || !(recipe.labour > 0)) return Infinity;
  const nonLabourCost = cost.total - (cost.parts.labour || 0);
  const perWorker = (line.eff || line.speed || 1) / recipe.labour;
  const workers = workerCount || Math.max(1, line.wanted, staffOf(town, line).length);
  const canMake = Math.min(maxOutputOf(line), workers * perWorker);
  let sells;
  let price = line.price;
  // an exporter sells all it makes at the gateway; a power plant or water works sells to the town first, at the town's
  // price (stage 3e: valued at the export price, a sold-out plant on a grid with a transformer could never afford to
  // hire, with 195 a day turned away)
  if (isExporter(line) && !isUtility(line) && tradesOutside(town, line)) {
    sells = canMake;
    price = Math.min(line.price, exportPrice(town, productOf(line), line.quality) ?? line.price);
  } else {
    const customersWant = townDemand(line);
    const isNew = (line.days || 0) < averagingCheckIns();
    if (isNew) {
      sells = Math.min(canMake, Math.max(customersWant, line.expectUnits || 0));
    } else {
      sells = Math.min(canMake, customersWant);
    }
  }
  return Math.max(0, (price - nonLabourCost) * sells / workers * (1 - SETTINGS.wages.keepShare));
}

// --- a line's decisions at each check-in

/**
 * The most a line will raise its offer to while a job stays open: what it can afford (affordableWage), or for a
 * business the town owns, whose losses the fund covers, the town's typical wage (stage 3d).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {number} $ a day
 */
function highestOffer(town, line) {
  if (isTownOwned(line)) {
    return Math.max(line.wage, expectedWage(town, line.profile));
  }
  return affordableWage(town, line);
}

/**
 * The wage rule, in one sentence: raise while a job stays open; cut only while someone is out of work and the line is
 * losing money; never below the outside wage.
 *   - A wage under the outside wage (a save from before stage 3e) goes up to it: nobody works for less.
 *   - While the line wants more staff than it has, every raiseAfterVacantHours it raises its offer by raiseStep, but
 *     never above what it can afford (affordableWage); a line with some staff withdraws a job nobody takes for
 *     giveUpAfterHours.
 *   - With all the staff it wants, a line losing money (on its average) cuts its wage by cutShare, at most once every
 *     cutEveryHours, only while someone in town is out of work (with nobody looking, its staff would leave: it lays off
 *     or closes instead), and never below the outside wage.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {Array<Person>} staff - its staff now
 * @returns {void}
 */
export function setWage(town, line, staff) {
  const wages = SETTINGS.wages;
  const outside = outsideWage(line);
  if (line.wage < outside) {
    const oldWage = line.wage;
    line.wage = outside;
    decide(town, line, `Raised the wage $${oldWage.toFixed(2)} → $${outside.toFixed(0)} a day: nobody works for less ` +
      'than the outside wage (what the job pays in the next town, after the commute)');
  }
  // a new business's opening crew is still on its way in its first day: its offer isn't raised for jobs open that long
  const newlyOpened = (line.business.age || 0) <= checkInsPerDay();
  if (line.wanted > staff.length && newlyOpened) {
    return;
  }
  if (line.wanted > staff.length) {
    // vacantRounds counts the check-ins a job has stayed open
    line.vacantRounds = (line.vacantRounds || 0) + 1;
    if (line.vacantRounds % checkInsIn(wages.raiseAfterVacantHours) === 0) {
      const nextWage = line.wage * (1 + wages.raiseStep);
      if (nextWage <= highestOffer(town, line)) {
        line.wage = nextWage;
        decide(town, line, `Raised its offer to $${line.wage.toFixed(0)} a day: nobody took the job in ` +
          `${wages.raiseAfterVacantHours} hours`);
      }
    }
    if (staff.length > 0 && line.vacantRounds > checkInsIn(wages.giveUpAfterHours)) {
      line.wanted = staff.length;
      line.vacantRounds = 0;
      decide(town, line, `Stopped trying to hire: the job went unfilled for ${wages.giveUpAfterHours} hours`);
    }
    return;
  }
  line.vacantRounds = 0;
  if (
    someoneLookingForWork(town) &&
    !shortOfPowerOrWaterLately(town, line) &&
    !isTownOwned(line) &&
    !isUtility(line) &&
    staff.length &&
    (line.days || 0) > averagingCheckIns() &&
    line.profitEMA < 0 &&
    town.round - (line.lastCut ?? -1e9) >= checkInsIn(wages.cutEveryHours) &&
    line.wage * (1 - wages.cutShare) >= outside
  ) {
    const oldWage = line.wage;
    line.wage *= 1 - wages.cutShare;
    line.lastCut = town.round;
    const change = `$${oldWage.toFixed(0)} → $${line.wage.toFixed(0)} a day`;
    decide(town, line, `Cut the wage ${percent(wages.cutShare)}, ${change}: losing $${Math.round(-line.profitEMA)} a day`);
    for (const person of staff) {
      decide(town, householdOf(town, person), `${person.name}'s pay cut at ${line.name}: ${change}`);
    }
  }
}

/**
 * A line's staffing decisions for the round, in order: a paused line checks whether to resume; otherwise it hires,
 * makes less (lets its last worker go when their output isn't worth their wage) and lays off when losing money. A line
 * with no staff at all starts again from wanting one worker.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {void}
 */
export function decideStaff(town, line) {
  if (line.paused) {
    considerResuming(town, line);
    return;
  }
  const staff = staffOf(town, line);
  // a power plant or water works hires and lays off by its own rules (stage 3i: plants.js)
  if (isUtility(line)) {
    decidePlantStaff(town, line, staff, letLastWorkerGo);
    if (staff.length === 0 && (line.business.age || 0) > checkInsPerDay()) {
      line.wanted = Math.max(1, line.wanted);
    }
    return;
  }
  considerShrinkingToCap(town, line, staff);
  considerHiring(town, line, staff);
  // a line with nobody wants one worker; a new business keeps its opening crew through its first day, while it comes
  const newlyOpened = (line.business.age || 0) <= checkInsPerDay();
  if (staff.length === 0 && !newlyOpened) {
    line.wanted = 1;
  }
  considerMakingLess(town, line, staff);
  considerLayoff(town, line, staff);
}

/**
 * A farm or logging camp whose claimed land shrank (a road across its fields, its zone painted away) below what its
 * staff need: its crew cap falls with the land (config.js scaledCaps), and the staff above it are let go at once, the
 * most recently listed first.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff now; those let go are removed from the end
 * @returns {void}
 */
function considerShrinkingToCap(town, line, staff) {
  if (line.claimShare === undefined) {
    return;
  }
  const cap = maxWorkersOf(line);
  if (line.wanted > cap) {
    line.wanted = cap;
  }
  while (staff.length > cap) {
    const worker = letLastWorkerGo(town, line, staff);
    line.wanted = Math.min(cap, staff.length);
    const tiles = (line.business.claim || []).length;
    decide(town, line, `Let ${worker.name} go: its land shrank to ${tiles} tiles, work for ${cap}`);
    decide(town, householdOf(town, worker), `${worker.name} was let go by ${line.name}: its land shrank`);
  }
}

/**
 * Hiring: when labour is what limits it, it isn't losing money, and the extra output would sell: a line selling in town
 * hires only while it keeps selling out; one that can export (the outside world takes any amount) while it makes good
 * money. (A power plant or water works hires by its own rule: plants.js.) And only if it could pay one more worker its wage (so a line
 * that pays over the odds doesn't grow on it), and the business has minCashDays of running costs in cash. A chance
 * (hiring.chancePerDay).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff now
 * @returns {void}
 */
function considerHiring(town, line, staff) {
  const hiring = SETTINGS.hiring;
  const labourBound = line.limitBy === 'labour';
  const busy = line.unmetEMA > SETTINGS.pricing.soldOutAbove * (line.capEMA || 1);
  const earning = line.profitEMA > hiring.profitShareOfWage * line.wage && (line.util ?? 1) > hiring.minUse;
  const wouldSellMore = busy || (isExporter(line) && tradesOutside(town, line) && earning);
  const notLosingMoney = line.profitEMA >= 0 || (busy && line.cost && line.price > line.cost.total);
  // a business the town owns hires on demand alone: the fund covers its wages (stage 3d)
  const townOwned = isTownOwned(line);
  if (
    labourBound &&
    wouldSellMore &&
    (notLosingMoney || townOwned) &&
    (townOwned || line.wage <= affordableWage(town, line, line.wanted + 1)) &&
    (townOwned || line.cash > hiring.minCashDays * runningCostPerDay(town, line.business)) &&
    line.wanted < maxWorkersOf(line) &&
    staff.length >= line.wanted &&
    town.rng() < chanceThisCheckIn(hiring.chancePerDay)
  ) {
    line.wanted++;
    let reason;
    if (busy) {
      reason = 'it keeps selling out';
    } else {
      reason = `making $${Math.round(line.profitEMA)} a day with its staff fully used`;
    }
    decide(town, line, `Decided to hire: ${reason}`);
  }
}

/**
 * Why a production line would let its last worker go to make less, if it would. For a line that sells only in town:
 * one fewer worker could still make everything its customers buy (with spareShare to spare). For one that also exports
 * (utilities included): one fewer could still cover the town, so the last worker's output would only be exported, and
 * at the outside price less a unit's inputs it's worth less than the wage.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff this round
 * @returns {string|null} the reason, for its decision log, or null if it should keep everyone
 */
function reasonToMakeLess(town, line, staff) {
  const recipe = recipeOf(line);
  const perWorker = recipe.labour > 0 ? (line.eff || line.speed || 1) / recipe.labour : 0;
  const townBuys = townDemand(line);
  const fewerCanCover = (staff.length - 1) * perWorker >= townBuys * (1 + SETTINGS.layoffs.spareShare);
  if (!(perWorker && staff.length > 1 && line.wanted <= staff.length && fewerCanCover)) return null;
  if (!isExporter(line) || !tradesOutside(town, line)) {
    return `${staff.length - 1} staff can make the ${Math.round(townBuys)} a day customers buy`;
  }
  const outsidePays = exportPrice(town, productOf(line), line.quality) ?? 0;
  const inputs = line.exportInputs ?? 0;
  const worth = Math.max(0, outsidePays - inputs) * perWorker;
  if (worth < line.wage) {
    return `the last worker's ${roundForText(perWorker)} a day would only be exported, worth $${Math.round(worth)} ` +
      `after inputs, less than the $${Math.round(line.wage)} wage`;
  }
  return null;
}

/**
 * Let the most recently listed worker go: they lose the job, the line wants one fewer, and they leave this round's staff
 * list, so the rest of this round's decisions (and the status line) count only the staff who are left.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line employing them
 * @param {Array<Person>} staff - this round's staff list for this line; edited in place
 * @returns {Person} the worker who was let go
 */
function letLastWorkerGo(town, line, staff) {
  const worker = staff[staff.length - 1];
  worker.job = null;
  line.wanted = staff.length - 1;
  staff.pop();
  return worker;
}

/**
 * Making less: a line lets its last worker go when that worker's output isn't worth their wage (reasonToMakeLess).
 * One at a time, gently: only on a chance each round (layoffs.chance).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff this round; the worker let go is removed from the end
 * @returns {void}
 */
function considerMakingLess(town, line, staff) {
  const why = reasonToMakeLess(town, line, staff);
  if (why && town.rng() < chanceThisCheckIn(SETTINGS.layoffs.chancePerDay)) {
    const worker = letLastWorkerGo(town, line, staff);
    decide(town, line, `Let ${worker.name} go: ${why}`);
    decide(town, householdOf(town, worker), `${worker.name} was let go by ${line.name}: it is making less`);
    log(town, `${line.name} lets ${worker.name} go to make less.`, 'warn');
  }
}

/**
 * Layoffs: one worker, on a chance each round, when the line is losing more than lossShareOfWage of a wage a round.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff now; the worker laid off is removed from the end
 * @returns {void}
 */
function considerLayoff(town, line, staff) {
  const layoffs = SETTINGS.layoffs;
  const canLoseOne = staff.length > 1 || (staff.length === 1 && otherLinesStaffed(town, line));
  if (
    !shortOfPowerOrWaterLately(town, line) &&
    !isTownOwned(line) &&
    line.profitEMA < -layoffs.lossShareOfWage * line.wage &&
    canLoseOne &&
    town.rng() < chanceThisCheckIn(layoffs.chancePerDay)
  ) {
    const worker = letLastWorkerGo(town, line, staff);
    decide(town, line, `Laid off ${worker.name}: losing $${Math.round(-line.profitEMA)} a day`);
    decide(town, householdOf(town, worker), `${worker.name} was laid off by ${line.name}, which was losing money`);
    log(town, `${line.name} lays off ${worker.name}.`, 'warn');
    if (staff.length === 0) pauseLine(town, line);
  }
}

/**
 * Whether any other line of the same business has staff (so this line can let its last worker go and the business
 * carries on).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true if another of its business's lines has at least one worker
 */
function otherLinesStaffed(town, line) {
  return line.business.lines.some(other => other !== line && staffCount(town, other) > 0);
}

/**
 * Pause a line that has just let its last worker go while losing money: it stops hiring (an unstaffed line otherwise
 * keeps trying) until one worker would pay for themselves again (considerResuming).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line, now without staff
 * @returns {void}
 */
function pauseLine(town, line) {
  line.paused = true;
  line.wanted = 0;
  decide(town, line, `Paused the ${line.profile.label.toLowerCase()}: it was losing money; it reopens when one ${ROLES[line.profile.role].label.toLowerCase()} would pay for themselves`);
}

/**
 * A paused line checks now and then (newQualityChance a round, like a new kind of business) whether one worker
 * would now pay for themselves, using the same estimate as a business that doesn't exist yet; if so, it starts hiring
 * again.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the paused production line
 * @returns {void}
 */
function considerResuming(town, line) {
  const entry = SETTINGS.entry;
  if (town.rng() >= chanceThisCheckIn(entry.newQualityChancePerDay)) return;
  const estimate = expectedLineProfit(town, line.profile, line.quality);
  if (estimate.profit > entry.newQualityMinProfitShareOfWage * expectedWage(town, line.profile)) {
    line.paused = false;
    line.wanted = 1;
    const sales = `about ${roundForText(estimate.units)} a day would sell at ${formatPrice(estimate.price)}`;
    decide(town, line, `Reopened the ${line.profile.label.toLowerCase()}: ${sales}`);
  }
}

/**
 * What a day costs a business to run: wages, inputs, power, water and haulage, less what goes to its owner. Its own
 * average once it has a day of figures; before that, what it expected when it opened (business.expectedCost), or its
 * wages for the staff it wants.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {number} $ a day
 */
export function runningCostPerDay(town, business) {
  if ((business.days || 0) >= checkInsPerDay() && business.costEMA > 0) {
    return business.costEMA;
  }
  if (business.expectedCost > 0) {
    return business.expectedCost;
  }
  let wages = 0;
  for (const line of business.lines) {
    wages += (line.wage || 0) * Math.max(1, line.wanted || 0);
  }
  return Math.max(business.costEMA || 0, wages);
}

/**
 * What a would-be business expects a day to cost it: for each line, what it expects to take in less what it expects
 * to make (expectedProfit), or its staff's wages if that comes out less.
 *
 * @param {object} estimate - an expectedProfit result
 * @returns {number} $ a day
 */
export function expectedDailyCost(estimate) {
  let total = 0;
  for (const key in estimate.lines) {
    const line = estimate.lines[key];
    const takings = (line.units || 0) * (line.price || 0);
    const wages = (line.workers || 1) * (line.wage || 0);
    total += Math.max(takings - (line.profit || 0), wages);
  }
  return total;
}

/**
 * What a business has to draw on: its cash and what the inputs it holds cost it.
 *
 * @param {Business} business - the business
 * @returns {number} $
 */
export function moneyToDrawOn(business) {
  return business.cash + (business.inputStockValue || 0);
}

/**
 * Notes, at the end of each day, how many days running a business has lost money (business.lossDays), from the day's
 * profit of its lines. A day without a loss starts the count again.
 *
 * @param {Business} business - the business
 * @returns {void}
 */
export function noteLossDay(business) {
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
 * Whether a business has run out of money while losing it: its money is gone (cash, counting the inputs it holds at
 * what they cost), it has lost money closing.lossDays days running, and it has been open at least that long (so never on
 * its first day: owner, 24 Dec 2026). No chance is involved, and a run of bad days with money in hand never closes a
 * business.
 *
 * @param {Business} business - the business
 * @returns {boolean} true if it should close
 */
export function shouldClose(business) {
  const lossDays = SETTINGS.closing.lossDays;
  const oldEnough = (business.age || 0) >= checkInsInDays(lossDays);
  return oldEnough && moneyToDrawOn(business) <= 0 && (business.lossDays || 0) >= lossDays;
}

/**
 * Closing (the business as a whole, with all its lines) when it has run out of money while losing it (shouldClose),
 * with the reason in numbers. A closed utility's customers buy from outside instead. A business the town owns (a public
 * utility) never closes: it has no till of its own, and the town fund pays its costs (stage 3j: ledger.js purseOf).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business deciding
 * @returns {void}
 */
export function considerClosing(town, business) {
  // a public utility never closes for losses: its money is the town fund's (stage 3j)
  if (isTownOwned(business)) {
    return;
  }
  // a private power plant or water works closes by its own rule: days running at a loss, never in its first days
  // (stage 3i: plants.js)
  if (business.lines.every(line => isUtility(line))) {
    considerClosingPlant(town, business);
    return;
  }
  if (!shouldClose(business)) {
    return;
  }
  const loss = Math.round(-business.profitEMA);
  let lately = '';
  if (loss > 0) {
    lately = ` (lately $${loss} a day)`;
  }
  closeBusiness(town, business, `lost money ${business.lossDays} days running${lately}, and ran out of money`);
}

// --- saying why (stage 3b)

/**
 * Whether a private power plant or water works is overcharging: its price is more than utilities.warnAboveCostShare ×
 * its cost a unit. Its figures, if so.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line
 * @returns {{price: number, cost: number, times: number, sellers: number}|null} its price and cost a unit in $, how
 *   many times its cost it charges, and how many places sell that good in town; null if it isn't overcharging
 */
export function overcharging(town, line) {
  if (!line.open || !isUtility(line) || isTownOwned(line) || !line.cost || !(line.cost.total > 0)) return null;
  const times = line.price / line.cost.total;
  if (!(times > SETTINGS.utilities.warnAboveCostShare)) return null;
  const sellers = linesMaking(town, productOf(line)).filter(other => other.open).length;
  return { price: line.price, cost: line.cost.total, times, sellers };
}

/**
 * The private power plants and water works overcharging now (overcharging), for the warnings.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<ProductionLine>} their lines
 */
export function overchargingLines(town) {
  const found = [];
  for (const good of UTILITIES) {
    for (const line of linesMaking(town, good)) {
      if (overcharging(town, line)) found.push(line);
    }
  }
  return found;
}

/**
 * An overcharging works in plain words, numbers first: "Charging $10.91 a unit, 2.9× its cost of $3.82: the only one
 * selling water in town".
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line that is overcharging
 * @returns {string} the sentence
 */
export function overchargeText(town, line) {
  const figures = overcharging(town, line);
  const good = GOODS[productOf(line)].label.toLowerCase();
  let who = `one of ${figures.sellers} selling ${good} in town`;
  if (figures.sellers === 1) {
    who = `the only one selling ${good} in town`;
  }
  return `Charging ${formatPrice(figures.price)} a ${GOODS[productOf(line)].unit}, ${figures.times.toFixed(1)}× its ` +
    `cost of ${formatPrice(figures.cost)}: ${who}`;
}

// --- closed businesses (the town's review looks after them: they are no longer in the queue)

/**
 * A closed business, at each check-in: it is gone after goneAfterDays, its lot free for a new building (a farm or
 * logging camp keeps its claimed land until then: clearLot releases it). (Before stage 3g an outside company could
 * reopen a closed logging camp; owner, 19 Dec 2026: no longer.)
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the closed business
 * @returns {void}
 */
export function closedBusinessRound(town, business) {
  business.closedRounds = (business.closedRounds || 0) + 1;
  if (business.closedRounds > checkInsInDays(SETTINGS.closing.goneAfterDays)) {
    settleLeftoverCash(town, business);
    business.gone = true;
    clearLot(town, business);
  }
}

/**
 * A business demolished (by the player's bulldozer): it closes if it is open (its staff lose their jobs), any money
 * left with it goes to its owner (a debt is written off), and it is gone, its lot free.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @param {string} why - what happened, in plain words, for its decision log
 * @returns {void}
 */
export function demolishBusiness(town, business, why) {
  if (business.open) {
    closeBusiness(town, business, why);
  }
  settleLeftoverCash(town, business);
  business.gone = true;
  clearLot(town, business);
}

/**
 * A closed business that is about to disappear hands over any money left with it: to its owner, or the outside world;
 * a debt is written off by the outside world. Without this the money would vanish with it and the money check would
 * fail.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the closed business
 * @returns {void}
 */
function settleLeftoverCash(town, business) {
  if (business.cash > 0) {
    let ownerId = 'world';
    const owner = business.owner && town.byId[business.owner];
    if (owner && !owner.gone) {
      ownerId = owner.id;
    }
    pay(town, business.id, ownerId, business.cash, 'dividends');
  } else if (business.cash < 0) {
    pay(town, 'world', business.id, -business.cash, 'debt written off');
  }
}

// --- new businesses
//
// Kinds of business marked opensBySelf in the catalogue open by themselves, on a free lot of their own zone, only if
// someone could work there. The entry rules are the town's DEMAND for each kind (owner, 19 Dec 2026), gauged from the
// needs, goods and services people want and can't get:
//   - a must-meet need nobody in town sells anything for (food): the kind selling its cheapest form opens (a grocery:
//     groceries are the budget floor of hunger), once households are here or on their way (the open jobs will draw
//     them), so an early town wants a grocery;
//   - every business of a kind and quality keeps selling out, fully staffed (fullyStaffed): another opens;
//   - a kind and quality nobody runs would make a profit (households' own rules say what they'd buy; exporters sell
//     all they make at the gateway): it opens;
//   - every exporter of a kind and quality is fully staffed and exporting still pays: another opens.
// Each rule records what it wants in town.wants (developers.js) before its chance of opening is rolled, so the "What
// the town wants" panel shows it even on a check-in when nothing opens, and says when no zoned land is what's stopping
// it.

// the kinds of business that open by themselves
export const SELF_OPENING_TYPES = Object.keys(BUSINESS_TYPES).filter(type => BUSINESS_TYPES[type].opensBySelf);

// every product a self-opening kind makes: the town tries a missing kind of each now and then (openMissingKind)
export const SELF_OPENED_GOODS = [...new Set(SELF_OPENING_TYPES.flatMap(type => typeProducts(type)))];

// the needs households must meet that are bought in shops (food): nobody selling one is the strongest demand there is
const MUST_MEET_SHOP_NEEDS = SHOP_NEEDS.filter(need => need.mustMeet);

/**
 * Opens new businesses where the town wants them (see the top of this section). Only if someone could work there:
 * people out of work, empty homes and the homes developers could build on free residential land, beyond the jobs
 * already open.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function openNewBusinesses(town) {
  const free = outOfWorkCount(town) + roomForNewcomers(town) + developerRoom(town);
  const openJobs = openJobCount(town);
  if (free <= openJobs) {
    // nobody could work at a new business: say why, and what would end it (stage 3e)
    if (roomForNewcomers(town) === 0 && developerRoom(town) === 0) {
      town.waitingForWorkers = 'New businesses wait for workers, and there\'s nowhere for them to live: zone residential land';
    } else {
      const jobsText = openJobs === 1 ? 'the open job is' : `the ${openJobs} open jobs are`;
      town.waitingForWorkers = `New businesses wait until ${jobsText} filled: newcomers come for them`;
    }
    return;
  }

  // the fit check's answers are kept through the pass, until something is built (fit.js)
  startFitCache();
  try {
    openWhereWanted(town);
  } finally {
    endFitCache();
  }
}

/**
 * The entry rules, in order (see the top of this section), once someone could work at a new business.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function openWhereWanted(town) {
  // must-meet needs nobody sells anything for (as it was before any opened in this pass)
  const unsoldNeeds = MUST_MEET_SHOP_NEEDS.filter(need => !need.goods.some(good => linesMaking(town, good).length));
  const unsoldGoods = unsoldNeeds.flatMap(need => need.goods);
  for (const need of unsoldNeeds) {
    openWhereNeedUnsold(town, need);
  }
  for (const type of SELF_OPENING_TYPES) {
    // a kind that would sell an unsold need's goods is left to openWhereNeedUnsold this round
    if (typeProducts(type).some(good => unsoldGoods.includes(good))) continue;
    // power plants and water works open by the grid's entry rule, grid by grid (stage 3i: plants.js)
    if (typeProducts(type).some(good => isUtilityGood(good))) {
      considerPlantOpening(town, type);
      continue;
    }
    const existing = businesses(town).filter(business => business.open && business.type === type);
    openWhereSoldOut(town, type, existing);
    openMoreExporters(town, type, existing);
  }
  for (const good of SELF_OPENED_GOODS) {
    if (unsoldGoods.includes(good) || isUtilityGood(good)) continue;
    openMissingKind(town, good);
  }
}

/**
 * Whether a line has gone without power or water in the last day (grid.js). Its losses then come from the shortage,
 * not from what it pays, so it neither cuts its wage nor lays anyone off for them (stage 3c: otherwise a power cut sent
 * the town's wages, and every new business's first offer with them, towards nothing).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line
 * @returns {boolean} true if it went short in the last day
 */
export function shortOfPowerOrWaterLately(town, line) {
  return line.lastGridShort !== undefined && town.round - line.lastGridShort < checkInsPerDay();
}

/**
 * Records a kind of business the town considered but that wouldn't pay enough to open (for the "What the town wants"
 * panel, so a kind that is missing says why): its expected profit a day against what it needs.
 *
 * @param {Town} town - the simulation state
 * @param {object} estimate - its expectedProfit result
 * @param {number} needed - the profit a day it would need, in $
 * @param {string} situation - why it was considered, e.g. 'nobody in town runs one'
 * @returns {void}
 */
function recordConsidered(town, estimate, needed, situation) {
  if (!town.considered) {
    town.considered = {};
  }
  const label = BUSINESS_TYPES[estimate.type].label;
  const what = estimate.quality ? `${qualityLabel(estimate.quality)} ${label.toLowerCase()}` : label.toLowerCase();
  const expects = estimate.profit >= 0 ? `would make about $${Math.round(estimate.profit)} a day` :
    `would lose about $${Math.round(-estimate.profit)} a day`;
  town.considered[estimate.type] = {
    quality: estimate.quality, profit: estimate.profit, needed,
    why: `A ${what} ${expects} (${expectedSalesText(estimate)}); it needs $${Math.round(needed)} to open. Considered because ${situation}`,
  };
}

/**
 * Records an exporter the town would have considered, but for the exports already stuck on the road out (stage 5b).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business
 * @param {string|null} quality - the quality it would make
 * @returns {void}
 */
function recordStuck(town, type, quality) {
  if (!town.considered) {
    town.considered = {};
  }
  town.considered[type] = {
    quality, stuck: true,
    why: `No new ${BUSINESS_TYPES[type].label.toLowerCase()} while the town's exports are stuck on the way to the road out`,
  };
}

/**
 * Whether exports are stuck: an exporter in town is holding back because a day's worth of what it sent is still on the
 * way (stage 5b: production.js noteExportsHeld). Another exporter would only join the queue, so none opens (once a
 * check-in).
 *
 * @param {Town} town - the simulation state
 * @returns {boolean} true if one is
 */
export function exportsStuck(town) {
  return roundCached(town, 'exportsStuck', function () {
    return productionLines(town).some(line => line.open && line.exportsHeld);
  });
}

/**
 * Whether a kind of business would sell abroad at a quality, power and water aside.
 *
 * @param {string} type - the kind of business
 * @param {string|null} quality - the quality it would make
 * @returns {boolean} true if one of its lines would
 */
function wouldExport(type, quality) {
  return BUSINESS_TYPES[type].lines.some(function (lineSetup) {
    const product = RECIPES[lineSetup.recipe].makes;
    return canExport(product, quality) && !isUtilityGood(product);
  });
}

/**
 * How much a would-be business must expect to make a day, as a share of a worker's wage, to open where nobody runs its
 * kind (or as another fully staffed exporter): entry.newQualityMinProfitShareOfWage, or in the early game
 * earlyGame.minProfitShareOfWage (0: any profit will do; businesses are eager then).
 *
 * @param {Town} town - the simulation state
 * @returns {number} the share
 */
function minProfitShareToOpen(town) {
  if (isEarlyGame(town)) {
    return SETTINGS.earlyGame.minProfitShareOfWage;
  }
  return SETTINGS.entry.newQualityMinProfitShareOfWage;
}

/**
 * The qualities a kind of business can open at by itself now: those it opens at (its file's qualities) that the town
 * is big enough for (entry.qualityFromHouseholds: Good from 30 households, Enhanced from 80).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business
 * @returns {Array<string|null>} the qualities (null for a business without one)
 */
export function qualitiesOpenNow(town, type) {
  const thresholds = SETTINGS.entry.qualityFromHouseholds;
  const householdCount = households(town).length;
  return selfOpeningQualities(type).filter(function (quality) {
    return quality === null || householdCount >= (thresholds[quality] ?? 0);
  });
}

/**
 * Records that the town wants a kind of business (with the jobs it would bring), and opens one now and then: if a free
 * lot of its zone has a road beside it (fit.js fitFor), with chancePerDay (a building pass's share of it: round.js); in
 * the early game at once (the owner wants businesses artificially eager then), and at once when land was the only thing
 * stopping it (stage 3e: it was wanted, with no lot, earlier). Without a lot, the want is recorded as stopped by no
 * zoned land, with the fit check's sentence ("A grocery needs 3×3 of commercial land beside a road; your largest is
 * 1×1") and where the largest patch is.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business
 * @param {string|null} quality - the quality it would make
 * @param {string} why - why it's wanted ("because ..."), for the panel, the news and its decision log
 * @param {number} chancePerDay - the chance a day that one opens while it's wanted
 * @param {object} [estimate] - its expectedProfit, if the rule worked it out already
 * @returns {Business|null} the new business, if one opened
 */
export function wantAndMaybeOpen(town, type, quality, why, chancePerDay, estimate) {
  const typeEntry = BUSINESS_TYPES[type];
  const fit = fitFor(town, type);
  const expected = estimate || expectedProfit(town, type, quality);
  // wanted earlier (this check-in or the last) with no lot: land was what stopped it
  const before = (town.wants && town.wants[type]) || (town.wantsBefore && town.wantsBefore[type]);
  const landWasTheBlocker = Boolean(before && before.noLand);
  recordWant(town, type, why, fit.fits ? null : typeEntry.zone, crewOf(expected), fit);
  let chance = chanceThisBuildPass(chancePerDay);
  if (isEarlyGame(town) || landWasTheBlocker) {
    chance = 1;
  }
  if (!fit.fits || town.rng() >= chance) {
    return null;
  }
  return openBusiness(town, type, why, quality);
}

/**
 * The crew a would-be business expects to need: its lines' expected staff added up (lineCrew).
 *
 * @param {object} estimate - an expectedProfit result
 * @returns {number} workers
 */
export function crewOf(estimate) {
  let workers = 0;
  for (const lineSetup of BUSINESS_TYPES[estimate.type].lines) {
    workers += lineCrew(estimate, lineSetup);
  }
  return workers;
}

/**
 * The staff one line of a would-be business expects to need. A line selling in town: what its expected sales need. An
 * exporter (it sells everything it makes at the gateway) whose one worker would make a profit: enough to reach its
 * output cap, within its crew cap (both scaled by the land a farm or logging camp would claim).
 *
 * @param {object} estimate - an expectedProfit result
 * @param {object} lineSetup - the line's set-up in the business catalogue
 * @returns {number} workers, at least 1
 */
export function lineCrew(estimate, lineSetup) {
  const lineEstimate = estimate.lines[lineSetup.key];
  const product = RECIPES[lineSetup.recipe].makes;
  const exporter = canExport(product, estimate.quality) && !isUtilityGood(product);
  // a farm's or logging camp's caps follow the land it would claim (stage 3g)
  const caps = scaledCaps(lineSetup, estimate.claimShare);
  if (exporter && lineEstimate.profit > 0 && lineEstimate.units > 0) {
    return Math.max(1, Math.min(caps.maxCrew, Math.ceil(caps.maxOutput / lineEstimate.units - 1e-9)));
  }
  return Math.max(1, Math.min(caps.maxCrew, lineEstimate.workers || 1));
}

/**
 * A must-meet need nobody in town sells anything for (food): once households are here or on their way (each open job
 * will draw one) and number at least entry.minHouseholds, the kind that sells its cheapest form (the goods of the
 * need's budgetFloor: groceries for food) is wanted, at its most profitable quality (noneChancePerDay). If no kind sells
 * that form, any kind selling the need's goods.
 *
 * @param {Town} town - the simulation state
 * @param {object} need - the need nobody sells, one of NEEDS
 * @returns {void}
 */
function openWhereNeedUnsold(town, need) {
  const entry = SETTINGS.entry;
  const comingOrHere = households(town).length + openJobCount(town);
  if (comingOrHere < entry.minHouseholds) return;
  let goods = need.goods;
  if (need.budgetFloor) {
    const cheapest = goodsCountedBy(need.budgetFloor);
    if (SELF_OPENING_TYPES.some(type => typeProducts(type).some(good => cheapest.includes(good)))) {
      goods = cheapest;
    }
  }
  const estimates = [];
  for (const type of SELF_OPENING_TYPES) {
    if (!typeProducts(type).some(good => goods.includes(good))) continue;
    for (const quality of qualitiesOpenNow(town, type)) {
      estimates.push(expectedProfit(town, type, quality));
    }
  }
  if (!estimates.length) return;
  const best = estimates.sort((a, b) => b.profit - a.profit)[0];
  const householdsText = comingOrHere === 1 ? '1 household is' : `${comingOrHere} households are`;
  const why = `because nobody in town sells ${countsInWords(need)}, and ${householdsText} here or on the way`;
  wantAndMaybeOpen(town, best.type, best.quality, why, entry.noneChancePerDay, best);
}

/**
 * Whether a line is fully staffed: at its crew cap, or with staff who already make all its output cap allows (so it
 * would never hire more: a Standard farm makes its most with 3 of the 6 farm hands an Enhanced one needs).
 *
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true if another worker would make it no more
 */
function fullyStaffed(line) {
  return line.wanted >= maxWorkersOf(line) || line.limitBy === 'outputCap';
}

/**
 * Businesses that sell only in town: when, for one of its lines, every business of a kind and quality keeps selling
 * out on that line with a full crew, another business of that kind is wanted (chancePerDay).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business, e.g. 'cafe'
 * @param {Array<Business>} existing - the open businesses of that kind
 * @returns {void}
 */
function openWhereSoldOut(town, type, existing) {
  const entry = SETTINGS.entry;
  const qualities = new Set(existing.filter(business => !business.lines.some(isExporter))
    .map(business => business.quality));
  for (const quality of qualities) {
    const sameKind = existing.filter(business => business.quality === quality);
    const soldOut = BUSINESS_TYPES[type].lines.some(function (lineSetup) {
      const lines = sameKind.map(business => business.lines.find(line => line.key === lineSetup.key));
      const turnedAway = lines.reduce((total, line) => total + line.unmetEMA, 0);
      const capacity = lines.reduce((total, line) => total + line.capEMA, 0);
      const fullCrews = lines.every(fullyStaffed);
      return turnedAway > entry.soldOutShare * Math.max(capacity, 1) && fullCrews;
    });
    if (soldOut) {
      wantAndMaybeOpen(town, type, quality, 'because the existing ones keep selling out', entry.chancePerDay);
    }
  }
}

/**
 * Exporters: when every business of a kind and quality that exports is fully staffed and a new one would still make
 * enough (expectedProfit at today's gateway prices, compared with the wage), another is wanted (chancePerDay).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business, e.g. 'logging'
 * @param {Array<Business>} existing - the open businesses of that kind
 * @returns {void}
 */
function openMoreExporters(town, type, existing) {
  const entry = SETTINGS.entry;
  const exporters = existing.filter(business => business.lines.some(isExporter));
  if (exporters.length && exportsStuck(town)) {
    recordStuck(town, type, exporters[0].quality);
    return;
  }
  const qualities = new Set(exporters.map(business => business.quality));
  for (const quality of qualities) {
    const sameKind = exporters.filter(business => business.quality === quality);
    const fullCrews = sameKind.every(business => business.lines.every(fullyStaffed));
    if (!fullCrews) continue;
    const estimate = expectedProfit(town, type, quality);
    const firstLine = BUSINESS_TYPES[type].lines[0];
    const needed = minProfitShareToOpen(town) * expectedWage(town, firstLine);
    if (!(estimate.profit > needed)) {
      recordConsidered(town, estimate, needed, 'the existing ones are fully staffed');
    }
    if (estimate.profit > needed) {
      const why = `because the existing ones are fully staffed and exporting still pays: ${expectedSalesText(estimate)}`;
      wantAndMaybeOpen(town, type, quality, why, entry.chancePerDay, estimate);
    }
  }
}

/**
 * Kinds of business nobody in town runs, at the qualities they open at by themselves, among those that make one
 * product: the most profitable of them is wanted if it would earn enough compared with the wage, and opens now and then
 * (newQualityChancePerDay, once per product, so a bigger catalogue doesn't mean more tries).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the product, e.g. 'meals' (a café counts for both meals and coffee)
 * @returns {void}
 */
function openMissingKind(town, good) {
  const entry = SETTINGS.entry;
  const missing = [];
  for (const type of SELF_OPENING_TYPES) {
    if (!typeProducts(type).includes(good)) continue;
    for (const quality of qualitiesOpenNow(town, type)) {
      const running = businesses(town).some(business => business.open && business.type === type && business.quality === quality);
      if (running) continue;
      if (wouldExport(type, quality) && exportsStuck(town)) {
        recordStuck(town, type, quality);
        continue;
      }
      missing.push({ type, quality });
    }
  }
  if (!missing.length) return;
  const estimates = missing.map(kind => expectedProfit(town, kind.type, kind.quality));
  const best = estimates.sort((a, b) => b.profit - a.profit)[0];
  const firstLine = BUSINESS_TYPES[best.type].lines[0];
  const needed = minProfitShareToOpen(town) * expectedWage(town, firstLine);
  if (!(best.profit > needed)) {
    recordConsidered(town, best, needed, `no one in town makes ${typeMakesLabel(best.type, best.quality)}`);
  }
  if (best.profit > needed) {
    const why = wantReason(town, best.type) ||
      `because no one in town makes ${typeMakesLabel(best.type, best.quality)}: ${expectedSalesText(best)} would sell`;
    wantAndMaybeOpen(town, best.type, best.quality, why, entry.newQualityChancePerDay, best);
  }
}

/**
 * What a would-be business expects to sell, line by line: "about 12.5 meals a round at $20.10 and 30.0 cups a round
 * at $3.20".
 *
 * @param {object} estimate - an expectedProfit result
 * @returns {string} the text
 */
export function expectedSalesText(estimate) {
  const parts = [];
  for (const lineKey in estimate.lines) {
    const lineEstimate = estimate.lines[lineKey];
    const lineSetup = BUSINESS_TYPES[estimate.type].lines.find(setup => setup.key === lineKey);
    const good = RECIPES[lineSetup.recipe].makes;
    parts.push(`${lineEstimate.units.toFixed(1)} ${GOODS[good].unit}s a day at ${formatPrice(lineEstimate.price)}`);
  }
  return 'about ' + parts.join(' and ');
}

/**
 * A kind of business opens to serve a need: "because 8 households want Asian food and nobody sells it" (a household
 * counts once if any of its people wants it).
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business (its catalogue entry's fills names the need)
 * @returns {string|null} the reason, or null if it fills no need or nobody wants it this round
 */
export function wantReason(town, type) {
  const wantKey = BUSINESS_TYPES[type].fills;
  if (!wantKey) return null;
  const wanting = households(town).filter(household => (household.wantRates || [])
    .some(want => want.key === wantKey && want.rate > 1e-6)).length;
  if (!wanting) return null;
  return `because ${wanting} households want ${needPhrase(NEED_BY_KEY[wantKey])} and nobody sells it`;
}

// --- opening and closing

/**
 * Closing: the staff of every line lose their jobs, debts are written off (by the outside world), and the business's
 * remaining cash goes to its owner.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business that closes
 * @param {string} why - the reason, for its decision log ("Closed: ...")
 * @returns {void}
 */
export function closeBusiness(town, business, why) {
  const staff = staffOf(town, business);
  business.open = false;
  business.closedDays = 0;
  for (const line of business.lines) {
    line.wanted = 0;
  }
  for (const person of staff) {
    person.job = null;
    decide(town, householdOf(town, person), `${person.name} lost their job: ${business.name} closed`);
  }
  // debts: a local owner pays what they can (cash, then bank savings); outside creditors write off the rest
  let owner = null;
  if (business.owner && town.byId[business.owner] && !town.byId[business.owner].gone) owner = town.byId[business.owner];
  if (business.cash < 0) {
    const debt = -business.cash;
    let paidByOwner = 0;
    if (owner && owner.kind === 'household') paidByOwner = Math.min(debt, Math.max(0, wealth(owner)));
    if (paidByOwner > 0.005) {
      spend(town, owner, business.id, paidByOwner, 'debts paid');
      let writtenOff = '';
      if (paidByOwner < debt - 0.5) writtenOff = `; $${Math.round(debt - paidByOwner)} was written off`;
      decide(town, owner, `Paid $${Math.round(paidByOwner)} of ${business.name}'s debts when it closed${writtenOff}`);
    }
    if (business.cash < 0) pay(town, 'world', business.id, -business.cash, 'debt written off');
  } else if (business.cash > 0) {
    const ownerId = owner ? owner.id : 'world';
    pay(town, business.id, ownerId, business.cash, 'dividends');
  }
  decide(town, business, `Closed: ${why}`);
  const jobsText = staff.length === 1 ? 'job' : 'jobs';
  log(town, `${business.name} closes. ${staff.length} ${jobsText} lost.`, 'bad');
  for (const line of business.lines) {
    line.onSale = 0;
  }
}

/**
 * Opens a new business of one kind (with a production line for each line of its catalogue entry) on the free lot
 * nearest the town centre that fits its footprint (fit.js fitFor, which also asks for power once the town has some).
 * A local household invests the entry's opening cost if one is rich enough; otherwise an outside company does, and the
 * profits leave town. Unless told, a new business picks the quality with the best expected profit.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue, e.g. 'cafe'
 * @param {string} why - the reason, for the logs ("because no one in town sells meals")
 * @param {string|null} [quality] - the quality to make (undefined: pick the most profitable; null for a business
 *   without a quality)
 * @returns {Business|null} the new business, or null if there's no room for one
 */
export function openBusiness(town, type, why, quality) {
  const footprint = BUSINESS_TYPES[type].footprint;
  // the fit check's lot (fit.js): its zone, a road, fresh water if needed, and power once the town has some
  const fit = fitFor(town, type);
  const spot = fit.fits ? fit.place : null;
  if (!spot) {
    recordWant(town, type, why, BUSINESS_TYPES[type].zone);
    return null;
  }
  let estimate;
  if (quality !== undefined) {
    estimate = expectedProfit(town, type, quality);
  } else {
    estimate = bestQuality(town, type);
  }
  const place = graphPosition(town, spot.x, spot.y, footprint);
  const business = newBusiness(town, type, {
    x: place.x, y: place.y, cash: 0, wanted: 1, quality: estimate.quality,
  });
  placeBuilding(town, business, spot.x, spot.y);
  // a farm or logging camp claims its land at once (stage 3g: claims.js), which sets its caps
  if (claimRules(type)) {
    spreadClaim(town, business);
  }
  for (const line of business.lines) {
    setFirstOffer(town, line);   // it starts low: below the lowest wage paid in town at its education level
    line.price = openingPrice(town, line);
    line.priceLogged = line.price;
    line.expectUnits = estimate.lines[line.key].units;
    // it opens wanting the whole crew its expected sales need (stage 3b), not one worker at a time
    const lineSetup = BUSINESS_TYPES[type].lines.find(setup => setup.key === line.key);
    line.wanted = Math.max(1, Math.min(maxWorkersOf(line), lineCrew(estimate, lineSetup)));
  }

  // it opens with closing.openingStakeDays of what it expects a day to cost
  business.expectedCost = expectedDailyCost(estimate);
  const closing = SETTINGS.closing;
  const capital = Math.max(closing.openingStakeAtLeast, Math.round(closing.openingStakeDays * business.expectedCost / 10) * 10);
  business.openingCost = capital;
  const what = `making ${typeMakesLabel(type, business.quality)}`;
  const plan = `Expected ${expectedSalesText(estimate)}, $${Math.round(estimate.profit)} a day after costs`;
  const investor = localInvestor(town, capital * SETTINGS.entry.localInvestorWealthMultiple);
  if (investor) {
    spend(town, investor, business.id, capital, 'investment');
    business.owner = investor.id;
    log(town, `${investor.name} invests $${capital} and opens ${business.name}, ${what}, ${why}. Profits stay in town.`,
      'good');
    decide(town, business, `Opened with $${capital} from ${investor.name}, ${what}, ${why}. ${plan}`);
    decide(town, investor, `Invested $${capital} in ${business.name}`);
  } else {
    pay(town, 'world', business.id, capital, 'investment');
    business.owner = 'world';
    log(town, `An outside company opens ${business.name}, ${what}, ${why}. Profits will leave town.`, 'warn');
    decide(town, business, `Opened by an outside company, ${what}, ${why}. ${plan}`);
  }
  return business;
}

/**
 * Changes what quality a business makes. ALL its stock, output and input, is thrown away: a cost of the upgrade.
 * Nothing is paid for it and no money moves (the goods are just lost); what was thrown away is noted on the line
 * (qualityChangeLoss: when, from and to which quality, and each good and quality thrown away) for its card, and in
 * the business's decisions. From now on each line makes the new quality, at a new opening price for it, from its next
 * review (what it has on sale now goes).
 *
 * A change of quality is meant to be the business's own choice, its way to upgrade (as in SimCity), like people
 * gaining needs; for now only the debug action (actions.changeQuality) makes one. Owner-driven upgrades come later,
 * to be unified with how people upgrade.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @param {string} quality - the new quality: one every line of its kind has a recipe for
 * @returns {boolean} true if it changed (false if it already makes that quality, or can't make it)
 */
export function changeQuality(town, business, quality) {
  const oldQuality = business.quality;
  if (quality === oldQuality || !typeQualities(business.type).includes(quality)) {
    return false;
  }
  const thrownTexts = [];
  for (const line of business.lines) {
    const thrown = throwAwayAllStock(line);
    line.onSale = 0;
    line.qualityChangeLoss = { round: town.round, from: oldQuality, to: quality, parts: thrown.parts };
    for (const part of thrown.parts) {
      let unit = GOODS[part.good].unit + 's';
      if (part.units === 1) {
        unit = GOODS[part.good].unit;
      }
      const what = [qualityLabel(part.quality), GOODS[part.good].label.toLowerCase()].filter(Boolean).join(' ');
      thrownTexts.push(`${roundForText(part.units)} ${unit} of ${what}`);
    }
  }
  business.quality = quality;
  for (const line of business.lines) {
    line.price = openingPrice(town, line);
    line.priceLogged = line.price;
  }
  let thrownText = 'it had no stock to throw away';
  if (thrownTexts.length) {
    thrownText = `threw away all its stock (${thrownTexts.join(', ')}), a cost of the upgrade`;
  }
  decide(town, business, `Changed from ${qualityLabel(oldQuality)} to ${qualityLabel(quality)}; ${thrownText}`);
  return true;
}

/**
 * Throws away everything a line holds, its output stock and its input stock (part units of inputs included), and
 * says what went: each good and quality, the output first.
 *
 * @param {ProductionLine} line - the production line
 * @returns {{parts: Array<{good: string, quality: string|null, units: number, input: boolean}>, outputUnits: number}}
 *   what was thrown away, and how many units of it were its own output
 */
function throwAwayAllStock(line) {
  const parts = [];
  let outputUnits = 0;
  for (const good of goodsHeld(line.outputStock)) {
    for (const part of listByQuality(line.outputStock, good)) {
      parts.push({ good, quality: part.quality, units: part.units, input: false });
      if (good === productOf(line)) {
        outputUnits += part.units;
      }
    }
  }
  for (const good of goodsHeld(line.inputStock)) {
    for (const part of listByQuality(line.inputStock, good)) {
      if (part.units > 1e-9) {
        parts.push({ good, quality: part.quality, units: part.units, input: true });
      }
    }
  }
  line.outputStock = {};
  line.inputStock = {};
  return { parts, outputUnits };
}
