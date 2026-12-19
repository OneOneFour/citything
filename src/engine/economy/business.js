// business.js: Businesses' decisions: each production line's wage (one rule: raise while a job stays open, cut while
// losing money), hiring, layoffs, pausing a line; the business closing through debt; and new businesses opening. A
// business's lines decide separately, but share one till: a line that loses money cuts pay and lays off, while only the
// business as a whole closes, by a chance each round once in debt. The business's review (business-review.js) calls
// these in order, once a round.

import { formatPrice, percent } from '../core/util.js';
import {
  BUSINESS_TYPES, GOODS, RECIPES, ROLES, SETTINGS, canExport, educationOf, isExporter, isUtilityGood, maxWorkersOf,
  productOf, qualityLabel,
  recipeOf, selfOpeningQualities, typeMakesLabel, typeProducts, typeQualities, UTILITIES,
} from '../core/config.js';
import { exportPrice } from './market.js';
import { newBusiness, openingPrice } from '../town.js';
import {
  decide, businesses, householdOf, households, isUtility, linesMaking, localInvestor, log, openJobCount,
  outOfWorkCount, people, roomForNewcomers, roundCached, staffCount, staffOf,
} from '../core/queries.js';
import { averagingCheckIns, pay, spend } from '../core/ledger.js';
import { chanceThisBuildPass, chanceThisCheckIn, checkInsIn, checkInsInDays, checkInsPerDay } from '../core/time.js';
import { NEED_BY_KEY, SHOP_NEEDS, countsInWords, goodsCountedBy, needPhrase } from './needs.js';
import { developerRoom, isEarlyGame, recordWant } from './developers.js';
import { isReachable } from './travel.js';
import { bestQuality, expectedLineProfit, expectedProfit } from './pricing.js';
import { clearLot, graphPosition, placeBuilding } from '../world/space.js';
import { fitFor } from '../world/fit.js';
import { goodsHeld, listByQuality } from './inventory.js';
import { removeFreightRows } from './trip-table.js';
import { wealth } from '../core/queries.js';
import { coverFromTownFund, isTownOwned } from './town-water.js';
import { gridCapacity, tradesOutside } from './grid.js';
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
  const canMake = Math.min(line.profile.maxOutput, workers * perWorker);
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
 * Hiring: when labour is what limits it, it isn't losing money, and the extra output would sell: a line selling in town
 * hires only while it keeps selling out; one that can export (the outside world takes any amount) while it makes good
 * money. A utility hires ahead of demand when nearly full. And only if it could pay one more worker its wage (so a line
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
  const nearFull = isUtility(line) && line.servedEMA > hiring.utilityFullAbove * (line.capEMA || Infinity);
  const wouldSellMore = busy || nearFull || (isExporter(line) && tradesOutside(town, line) && earning);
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
    } else if (nearFull) {
      reason = `it sells ${percent(line.servedEMA / line.capEMA)} of what it can make`;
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
 * Whether a business has run out of money while losing it: its money is gone (cash, counting the inputs it holds at
 * what they cost), it has lost money on average over the last closing.lossDays (its profit average), and it has been
 * open at least that long. No chance is involved, and a run of bad days with money in hand never closes a business.
 *
 * @param {Business} business - the business
 * @returns {boolean} true if it should close
 */
export function shouldClose(business) {
  const lossDays = SETTINGS.closing.lossDays;
  const oldEnough = (business.age || 0) >= checkInsInDays(lossDays);
  return oldEnough && moneyToDrawOn(business) <= 0 && business.profitEMA < 0;
}

/**
 * Closing (the business as a whole, with all its lines) when it has run out of money while losing it (shouldClose),
 * with the reason in numbers. A closed utility's customers buy from outside instead. A business the town owns never
 * closes: the town fund covers its till when it is below zero.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business deciding
 * @returns {void}
 */
export function considerClosing(town, business) {
  // a business the town owns never closes for losses: the fund tops its till back up to zero (stage 3d)
  if (isTownOwned(business)) {
    coverFromTownFund(town, business);
    return;
  }
  if (!shouldClose(business)) {
    return;
  }
  const lossDays = SETTINGS.closing.lossDays;
  const loss = Math.round(-business.profitEMA);
  const daysText = lossDays === 1 ? 'day' : `${lossDays} days`;
  closeBusiness(town, business, `lost $${loss} a day on average over the last ${daysText}, and ran out of money`);
}

/**
 * The one-line status the inspector shows for a production line.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {Array<Person>} staff - its staff
 * @returns {string} the status text
 */
export function statusOf(town, line, staff) {
  if (!line.open) return 'Closed';
  if (staff.length === 0) return 'No staff, so it can’t make anything';
  if (line.wanted > staff.length) {
    if (outOfWorkCount(town) > 0 || roomForNewcomers(town) > 0) return 'Hiring';
    return 'Wants to hire, but no one is free and there are no empty homes';
  }
  if (line.profitEMA < 0) return 'Losing money';
  return 'Making money';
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

/**
 * A business's situation in one line, numbers first, for the top of its card: why it is closed, cut off, losing money,
 * can't hire, or how it is doing. Each reason is the town's own figure (its averages a day).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {string} the line
 */
export function businessWhy(town, business) {
  if (!business.open) {
    const closing = (business.decisions || []).find(entry => entry.text.startsWith('Closed: '));
    if (closing) {
      return closing.text;
    }
    return 'Closed';
  }
  const gateway = town.gateways[0];
  if (gateway && !isReachable(town, gateway.id, business.id)) {
    return 'Cut off from the road: nobody can get here and nothing is delivered';
  }
  if (!business.days || business.days < checkInsPerDay()) {
    return 'Opened today: its first figures come once it has had a day';
  }
  const unfilled = business.lines.filter(line => line.wanted > staffCount(town, line));
  const noOneToHire = outOfWorkCount(town) === 0 && roomForNewcomers(town) === 0;
  if (business.profitEMA < 0) {
    return `Losing $${Math.round(-business.profitEMA)} a day: ${lossReason(town, business, unfilled, noOneToHire)}`;
  }
  if (unfilled.length && noOneToHire) {
    return `Making $${Math.round(business.profitEMA)} a day, but can't hire: nobody is out of work and there's no free home`;
  }
  const overcharger = business.lines.find(line => overcharging(town, line));
  if (overcharger) {
    return `Making $${Math.round(business.profitEMA)} a day. ${overchargeText(town, overcharger)}`;
  }
  const soldOut = business.lines.find(line => line.unmetEMA > SETTINGS.pricing.soldOutAbove * Math.max(line.capEMA || 0, 1));
  if (soldOut) {
    return `Making $${Math.round(business.profitEMA)} a day, and selling out: ${roundForText(soldOut.unmetEMA)} ` +
      `${unitsOf(soldOut)} a day turned away`;
  }
  return `Making $${Math.round(business.profitEMA)} a day`;
}

/**
 * Why a business loses money, from its worst line: no staff, sales well under what it could make, or a price under its
 * cost.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business, losing money
 * @param {Array<ProductionLine>} unfilled - its lines with jobs open
 * @param {boolean} noOneToHire - nobody out of work and no free home
 * @returns {string} the reason
 */
function lossReason(town, business, unfilled, noOneToHire) {
  const worst = [...business.lines].sort((a, b) => (a.profitEMA || 0) - (b.profitEMA || 0))[0];
  if (staffCount(town, worst) === 0) {
    if (noOneToHire) {
      return `its ${worst.label ? worst.label.toLowerCase() : 'line'} has no staff, and nobody is out of work and there's no free home`;
    }
    return `its ${worst.label ? worst.label.toLowerCase() : 'line'} has no staff yet`;
  }
  const capacity = worst.capEMA || 0;
  const sold = worst.servedEMA || 0;
  if (capacity > 0 && sold < 0.6 * capacity) {
    return `sold ${roundForText(sold)} of the ${roundForText(capacity)} ${unitsOf(worst)} a day it could make`;
  }
  if (worst.cost && worst.price < worst.cost.total) {
    return `its price ($${worst.price.toFixed(2)}) is below what a ${GOODS[productOf(worst)].unit} costs it to make ` +
      `($${worst.cost.total.toFixed(2)})`;
  }
  return `its takings don't cover its wages and inputs`;
}

/**
 * The plural unit of what a line makes, e.g. 'meals', 'baskets'.
 *
 * @param {ProductionLine} line - the line
 * @returns {string} the unit
 */
function unitsOf(line) {
  return GOODS[productOf(line)].unit + 's';
}

// --- closed businesses (the town's review looks after them: they are no longer in the queue)

/**
 * A closed business, at each check-in: a closed logging camp can be reopened by outside money once timber prices
 * recover; any other closed business is gone after goneAfterDays, its lot free for a new building.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the closed business
 * @returns {void}
 */
export function closedBusinessRound(town, business) {
  business.closedRounds = (business.closedRounds || 0) + 1;
  const reopen = SETTINGS.world.loggingReopen;
  const logging = business.type === 'logging';
  if (
    logging &&
    business.closedRounds > checkInsInDays(reopen.afterClosedDays) &&
    town.world.idx.timber > reopen.timberIndexAbove &&
    town.rng() < chanceThisCheckIn(reopen.chancePerDay)
  ) {
    business.open = true;
    business.closedRounds = 0;
    business.age = 0;
    business.profitEMA = 0;
    for (const line of business.lines) {
      line.profitEMA = 0;
      line.wanted = reopen.workers;
      line.paused = false;
    }
    business.owner = 'world';
    pay(town, 'world', business.id, reopen.investment, 'investment');
    decide(town, business, 'Reopened by an outside company: timber prices have recovered');
    log(town, 'Timber prices have recovered, and an outside company reopens the logging operation.', 'good');
    return;
  }
  if (!logging && business.closedRounds > checkInsInDays(SETTINGS.closing.goneAfterDays)) {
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
  // the town pays a town business's debts itself rather than leave them to be written off
  if (isTownOwned(business)) {
    coverFromTownFund(town, business);
  }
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
//   - every business of a kind and quality keeps selling out at full crew: another opens;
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

  // must-meet needs nobody sells anything for (as it was before any opened in this pass)
  const unsoldNeeds = MUST_MEET_SHOP_NEEDS.filter(need => !need.goods.some(good => linesMaking(town, good).length));
  const unsoldGoods = unsoldNeeds.flatMap(need => need.goods);
  for (const need of unsoldNeeds) {
    openWhereNeedUnsold(town, need);
  }
  for (const type of SELF_OPENING_TYPES) {
    // a kind that would sell an unsold need's goods is left to openWhereNeedUnsold this round
    if (typeProducts(type).some(good => unsoldGoods.includes(good))) continue;
    const existing = businesses(town).filter(business => business.open && business.type === type);
    openWhereSoldOut(town, type, existing);
    openMoreExporters(town, type, existing);
  }
  for (const good of SELF_OPENED_GOODS) {
    if (unsoldGoods.includes(good)) continue;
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
function wantAndMaybeOpen(town, type, quality, why, chancePerDay, estimate) {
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
 * output cap, within its crew cap.
 *
 * @param {object} estimate - an expectedProfit result
 * @param {object} lineSetup - the line's set-up in the business catalogue
 * @returns {number} workers, at least 1
 */
export function lineCrew(estimate, lineSetup) {
  const lineEstimate = estimate.lines[lineSetup.key];
  const product = RECIPES[lineSetup.recipe].makes;
  const exporter = canExport(product, estimate.quality) && !isUtilityGood(product);
  if (exporter && lineEstimate.profit > 0 && lineEstimate.units > 0) {
    return Math.max(1, Math.min(lineSetup.maxCrew, Math.ceil(lineSetup.maxOutput / lineEstimate.units - 1e-9)));
  }
  return Math.max(1, Math.min(lineSetup.maxCrew, lineEstimate.workers || 1));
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
      const fullCrews = lines.every(line => line.wanted >= maxWorkersOf(line));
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
  if (existing.length && existing.every(business => business.lines.every(line => isUtility(line)))) {
    openMoreUtilities(town, type);
    return;
  }
  const exporters = existing.filter(business => business.lines.some(isExporter));
  const qualities = new Set(exporters.map(business => business.quality));
  for (const quality of qualities) {
    const sameKind = exporters.filter(business => business.quality === quality);
    const fullCrews = sameKind.every(business => business.lines.every(line => line.wanted >= maxWorkersOf(line)));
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
 * Power and water: another plant is wanted only when the plants running are fully staffed and the town still uses (asks
 * for) more than they can make (more than hiring.utilityFullAbove of it), the town's own (a town water works) counted
 * with the rest (stage 3d), never because exporting the surplus pays (stage 3b: Riverside had 4 power plants by day 20
 * when it needed about 1.5). A plant with room for more staff counts its full output: it should hire, not have a rival
 * open beside it (stage 3d: the bot's village had five power plants of one worker each, all losing money). For power,
 * the transformers' capacity counts with the plants'.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - the kind of business that would open ('power' or 'water')
 * @returns {void}
 */
function openMoreUtilities(town, type) {
  const lineSetup = BUSINESS_TYPES[type].lines[0];
  const good = RECIPES[lineSetup.recipe].makes;
  // what the plants running could make, short of nothing (a plant that went without power or water still counts what
  // its staff could make: another plant wouldn't help it)
  let capacity = 0;
  for (const line of linesMaking(town, good)) {
    // a plant in its first day, or with room for more staff, counts its full output: its crew is on its way, or it
    // should hire
    const firstDay = (line.business.days || 0) < checkInsPerDay();
    const roomForStaff = staffCount(town, line) < maxWorkersOf(line);
    if (firstDay || roomForStaff) {
      capacity += line.profile.maxOutput;
    } else {
      capacity += line.capDay || 0;
    }
  }
  // power through the transformers counts too: a plant is wanted when plants and transformers together fall short
  if (good === 'power') {
    capacity += gridCapacity(town);
  }
  const used = town.svcDemand[good] || 0;
  if (used > SETTINGS.hiring.utilityFullAbove * capacity) {
    const why = `because the town uses about ${Math.round(used)} ${GOODS[good].unit}s of ${GOODS[good].label.toLowerCase()} ` +
      `a day and its plants${good === 'power' ? ' and transformers' : ''} can supply ${Math.round(capacity)}`;
    wantAndMaybeOpen(town, type, null, why, SETTINGS.entry.chancePerDay);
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
      if (!running) missing.push({ type, quality });
    }
  }
  if (!missing.length) return;
  // a utility the town already makes in its own works (a town water works) is wanted again only when everything
  // running is near full, like any other plant (stage 3d)
  if (isUtilityGood(good) && linesMaking(town, good).length) {
    openMoreUtilities(town, missing[0].type);
    return;
  }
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
  removeFreightRows(town, business);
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
