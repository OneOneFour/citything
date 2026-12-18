// business.js: Businesses' slow decisions: each production line's wage, hiring, pay cuts and layoffs; the business's
// closing (and reopening); and new businesses opening. A business's lines decide separately, but share one till: a line
// that loses money cuts pay and lays off, while only the business as a whole closes, by a daily chance once in debt.

import { formatPrice, percent } from '../core/util.js';
import {
  BUSINESS_TYPES, GOODS, RECIPES, ROLES, SETTINGS, educationOf, isExporter, maxWorkersOf, productOf, qualityLabel,
  recipeOf, selfOpeningQualities, typeMakesLabel, typeProducts, typeQualities,
} from '../core/config.js';
import { exportPrice } from './market.js';
import { newBusiness, openingPrice } from '../town.js';
import {
  cachedQuery, decide, businesses, freeHomes, householdOf, households, isOpen, isUtility, linesMaking, localInvestor, log,
  occupants, people, peopleOutOfWork, productionLines, staffCount, staffOf, vacancies, wealth,
} from '../core/queries.js';
import { pay, spend } from '../core/ledger.js';
import { newcomerWage, reconsiderJob, reservationWage, typicalLivingPerAdult } from './households.js';
import { NEEDED_LOCAL_GOODS, NEED_BY_KEY, needPhrase } from './needs.js';
import { bestQuality, expectedLineProfit, expectedProfit } from './pricing.js';
import { clearLot, findLot, graphPosition, placeBuilding } from '../world/space.js';
import { settleMaking } from './making.js';
import { goodsHeld, listByQuality } from './inventory.js';
import { noteBusinessClosed, noteBusinessOpened, noteJobOpened, noteQualityChanged } from './events.js';

// --- wages

/**
 * The lowest wage paid in town to workers whose role needs a given education level (counting only open lines with
 * staff), or null if nobody at that level works here.
 *
 * @param {Town} town - the simulation state
 * @param {number} education - the education level (0 = no qualifications)
 * @returns {number|null} the lowest daily wage, in $, or null if nobody at that level works here
 */
export function lowestWage(town, education) {
  return cachedQuery(town, 'lowestWage|' + education, function () {
    let lowest = Infinity;
    for (const line of productionLines(town)) {
      if (isOpen(line) && staffCount(town, line) > 0 && educationOf(line) === education) {
        lowest = Math.min(lowest, line.wage);
      }
    }
    return isFinite(lowest) ? lowest : null;
  });
}

/**
 * The typical (median) wage a worker in town earns, or null if nobody works here.
 *
 * @param {Town} town - the simulation state
 * @returns {number|null} the median daily wage over every worker (each person with a job), in $, or null if nobody
 *   works here
 */
export function typicalWage(town) {
  return cachedQuery(town, 'typicalWage', function () {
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
 * works here.
 *
 * @param {Town} town - the simulation state
 * @param {number} education - the education level (0 = no qualifications)
 * @returns {number|null} the median daily wage over those workers, in $, or null if there are none
 */
export function medianWage(town, education) {
  const wages = [];
  for (const person of people(town)) {
    const employer = person.job && town.byId[person.job];
    if (employer && educationOf(employer) === education) wages.push(employer.wage);
  }
  if (!wages.length) return null;
  wages.sort((a, b) => a - b);
  return wages[Math.floor(wages.length / 2)];
}

/**
 * The lowest wage a line offers or cuts to, whatever the going rate: livingWageFloor (a share) of the town's typical
 * cost of living per adult. 0 when livingWageFloor is 0 (no such floor).
 *
 * @param {Town} town - the simulation state
 * @returns {number} the floor, in $ a day
 */
export function livingWageFloor(town) {
  const share = SETTINGS.wages.livingWageFloor || 0;
  if (share <= 0) return 0;
  return share * typicalLivingPerAdult(town);
}

/**
 * What a new production line offers at first, by the wages' startAnchor: "lowest" (the default) offers
 * startBelowLowest under the lowest wage paid in town to workers whose role needs the same education; "median" offers
 * startBelowMedian under their median wage. Never below the living-wage floor (livingWageFloor). When people are out
 * of work those jobs fill at that offer, so wages drift down; when nobody takes them, the offer rises in steps.
 * Pay cuts stop at the same offer.
 *
 * @param {Town} town - the simulation state
 * @param {number} education - the education level its role needs (0 = no qualifications)
 * @returns {number|null} the starting daily wage, in $, or null if nobody at that level works here yet
 */
export function startingOffer(town, education) {
  const wages = SETTINGS.wages;
  let offer;
  if (wages.startAnchor === 'median') {
    const median = medianWage(town, education);
    if (median == null) return null;
    offer = median * (1 - wages.startBelowMedian);
  } else {
    const lowest = lowestWage(town, education);
    if (lowest == null) return null;
    offer = lowest * (1 - wages.startBelowLowest);
  }
  return Math.max(offer, livingWageFloor(town));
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
 * Sets a new production line's first wage offer and records why: the starting offer (startingOffer: below the lowest
 * or the median wage paid in town to workers with its role's education, never below the living-wage floor), or, if
 * nobody at that level works here, its base wage from the catalogue.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the new line
 * @returns {void}
 */
function setFirstOffer(town, line) {
  const education = educationOf(line);
  const offer = startingOffer(town, education);
  const workers = `workers with ${educationLabel(education)}`;
  const role = ROLES[line.profile.role].label.toLowerCase();
  if (offer == null) {
    line.wage = line.profile.baseWage;
    decide(town, line, `${line.profile.label}: offers a ${role} its base wage of $${Math.round(line.wage)} a day, ` +
      `since no ${workers} work in town yet`);
    return;
  }
  line.wage = offer;
  const wages = SETTINGS.wages;
  let anchorText;
  if (wages.startAnchor === 'median') {
    const median = Math.round(medianWage(town, education));
    anchorText = `${percent(wages.startBelowMedian)} under the median wage paid in town to ${workers} ($${median})`;
  } else {
    const lowest = Math.round(lowestWage(town, education));
    anchorText = `${percent(wages.startBelowLowest)} under the lowest wage paid in town to ${workers} ($${lowest})`;
  }
  const floor = livingWageFloor(town);
  if (floor > 0 && offer <= floor + 1e-9) {
    anchorText = `the least any line pays: ${percent(wages.livingWageFloor)} of a typical adult's cost of living ` +
      `($${Math.round(floor)})`;
  }
  decide(town, line, `${line.profile.label}: offers a ${role} $${Math.round(offer)} a day, ${anchorText}`);
}

/**
 * What a new production line expects to end up paying: the town's typical wage (its own base wage until anyone works
 * here).
 *
 * @param {Town} town - the simulation state
 * @param {object} profile - the line's set-up from the business catalogue; its baseWage is the fallback
 * @returns {number} the expected daily wage, in $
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
 * days. What they bring in = what it expects to sell a day × its margin before wages, shared over the staff it wants.
 * An exporter can sell everything they make (at the export price). A line selling in town sells only what its
 * customers want (served + sold out); a new one goes by the demand it expected when it opened until it has a month of
 * its own figures.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line employing them
 * @param {number} [workerCount] - how many staff to share it over (default: the staff it has or wants, at least 1)
 * @returns {number} the highest daily wage it can afford, in $ (Infinity if it has no costs yet or needs no labour)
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
  if (isExporter(line)) {
    sells = canMake;
    price = Math.min(line.price, exportPrice(town, productOf(line), line.quality) ?? line.price);
  } else {
    const customersWant = (line.servedEMA || 0) + (line.unmetEMA || 0);
    const isNew = (line.days || 0) < SETTINGS.pricing.averagingDays;
    if (isNew) {
      sells = Math.min(canMake, Math.max(customersWant, line.expectUnits || 0));
    } else {
      sells = Math.min(canMake, customersWant);
    }
  }
  return Math.max(0, (price - nonLabourCost) * sells / workers * (1 - SETTINGS.wages.keepShare));
}

// --- a business's daily decisions

/**
 * A business's decisions for the day, in order: a closed one may reopen or disappear; an open one ages, lets each
 * production line make its own decisions (lineDecisions), may close if it is in debt (considerClosing), and records each
 * line's status.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business deciding
 * @returns {void}
 */
export function businessDecisions(town, business) {
  if (!business.open) {
    decideWhileClosed(town, business);
    return;
  }
  business.age++;

  // each line's staff today; lineDecisions edits these lists in place as people leave
  const staffByLine = new Map();
  for (const line of business.lines) {
    const staff = staffOf(town, line);
    staffByLine.set(line, staff);
    lineDecisions(town, line, staff);
  }
  considerClosing(town, business);
  for (const line of business.lines) {
    line.status = statusOf(town, line, staffByLine.get(line));
  }
}

/**
 * A production line's decisions for the day, in order: it sets its wage while hiring (or, with all the staff it wants,
 * cuts pay or gives a raise), hires, makes less and lays off.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff today; edited in place as people leave
 * @returns {void}
 */
export function lineDecisions(town, line, staff) {
  if (line.paused) {
    considerResuming(town, line);
    return;
  }
  if (line.wanted > staff.length) {
    setWageWhileHiring(town, line, staff);
  } else {
    line.vacantDays = 0;
    cutPayIfNeeded(town, line, staff);
    considerRaise(town, line, staff);
  }

  const short = townIsShortOf(town, line);
  considerHiring(town, line, staff, short);
  // with no staff at all, it starts again from one worker
  if (staff.length === 0) {
    const wasHiring = line.wanted >= 1;
    line.wanted = 1;
    if (!wasHiring) {
      noteJobOpened(town, line, `${line.name} is hiring again`);
    }
  }
  considerMakingLess(town, line, staff);
  considerLayoff(town, line, staff, short);
}

/**
 * A closed business: a closed sawmill can be reopened by outside money once timber prices recover; other closed
 * businesses disappear after a while.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the closed business
 * @returns {void}
 */
function decideWhileClosed(town, business) {
  business.closedDays = (business.closedDays || 0) + 1;
  const reopen = SETTINGS.world.loggingReopen;
  const logging = business.type === 'logging';
  if (
    logging &&
    business.closedDays > reopen.afterClosedDays &&
    town.world.idx.timber > reopen.timberIndexAbove &&
    town.rng() < reopen.dailyChance
  ) {
    business.open = true;
    business.closedDays = 0;
    business.age = 0;
    business.profitEMA = 0;
    // its lines start afresh too
    for (const line of business.lines) {
      line.profitEMA = 0;
      line.wanted = reopen.workers;
      line.paused = false;
    }
    business.owner = 'world';
    pay(town, 'world', business.id, reopen.investment, 'investment');
    decide(town, business, 'Reopened by an outside company: timber prices have recovered');
    log(town, 'Timber prices have recovered, and an outside company reopens the logging operation.', 'good');
    noteBusinessOpened(town, business);
  }
  // gone for good: its lot is free for a new building
  if (!logging && business.closedDays > SETTINGS.closing.goneAfterDays) {
    settleLeftoverCash(town, business);
    business.gone = true;
    clearLot(town, business);
  }
}

/**
 * A closed business that is about to disappear hands over any money that reached it after it closed (an order a
 * buyer placed with it that morning is still paid for at the rollover): to its owner, or the outside world; a debt
 * is written off by the outside world. Without this the money would vanish with it and the money check would fail.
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

/**
 * Wages while hiring: the pricing rule from the buyer's side. A job left unfilled means labour is scarce, so the
 * line's wage rises, up to what it can afford. A line with some staff withdraws a job nobody takes for long enough; a
 * line with none never gives up (and never closes its business): it keeps the job open.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line that wants more staff than it has
 * @param {Array<Person>} staff - its staff today
 * @returns {void}
 */
function setWageWhileHiring(town, line, staff) {
  const wages = SETTINGS.wages;
  line.vacantDays++;

  // nobody has taken the job for raiseAfterVacantDays: raise the offer by raiseStep, but never above what it can afford
  if (line.vacantDays % wages.raiseAfterVacantDays === 0) {
    const nextWage = line.wage * (1 + wages.raiseStep);
    const maxWage = affordableWage(town, line);
    if (nextWage <= maxWage) {
      line.wage = nextWage;
      const offerText = `$${line.wage.toFixed(0)} a day`;
      const days = wages.raiseAfterVacantDays;
      decide(town, line, `Raised its offer to ${offerText}: nobody took the job in ${days} days`);
    }
  }

  // a line with no staff at all, when the only way to find someone is to tempt them from another job (nobody is out of
  // work and there's no free home for a newcomer), offers a premium over the town's median wage, if it can afford it
  if (staff.length === 0 && peopleOutOfWork(town).length === 0 && !freeHomes(town).length) {
    const medianWage = typicalWage(town) ?? line.wage;
    const offer = Math.min(affordableWage(town, line), medianWage * (1 + wages.poachPremium));
    if (offer > line.wage * 1.001) {
      line.wage = offer;
      decide(town, line, `Offering $${line.wage.toFixed(0)} a worker-day to tempt someone from another job`);
    }
  }

  if (staff.length > 0 && line.vacantDays > wages.giveUpAfterDays) {
    line.wanted = staff.length;
    line.vacantDays = 0;
    decide(town, line, `Stopped trying to hire: the job went unfilled for ${wages.giveUpAfterDays} days`);
  }
}

/**
 * Pay cuts, in one step: a line that's losing money, or pays more than each worker brings in, cuts its wage by
 * cutShare (at most once every cutEveryDays, never below the starting offer). Every worker then checks the open jobs
 * at once, and anyone who can get betterJobPremium more leaves; it hires again at the lower wage. With one wage for
 * the whole line, that's what "letting people go and re-advertising cheaper" amounts to.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line with all the staff it wants
 * @param {Array<Person>} staff - its staff today; refilled in place with whoever stays after a cut
 * @returns {void}
 */
function cutPayIfNeeded(town, line, staff) {
  const wages = SETTINGS.wages;
  const breakEven = affordableWage(town, line) / (1 - wages.keepShare);
  const floor = startingOffer(town, educationOf(line)) ?? 0;
  const losingOrOverpaying = line.profitEMA < 0 || line.wage > breakEven;
  if (
    staff.length &&
    line.age > SETTINGS.pricing.averagingDays &&
    losingOrOverpaying &&
    town.day - (line.lastCut ?? -1e9) >= wages.cutEveryDays &&
    line.wage * (1 - wages.cutShare) >= floor
  ) {
    const oldWage = line.wage;
    line.wage *= 1 - wages.cutShare;
    line.lastCut = town.day;
    let reason;
    if (line.profitEMA < 0) {
      reason = `losing $${Math.round(-line.profitEMA)} a day`;
    } else {
      reason = `each worker brings in only about $${Math.round(breakEven)} a day`;
    }
    const change = `$${oldWage.toFixed(0)} → $${line.wage.toFixed(0)} a day`;
    decide(town, line, `Cut the wage ${percent(wages.cutShare)}, ${change}: ${reason}`);
    for (const person of staff) {
      decide(town, householdOf(town, person), `${person.name}'s pay cut at ${line.name}: ${change}`);
      reconsiderJob(town, person, true);
    }
    staff.splice(0, staff.length, ...staffOf(town, line));
  }
}

/**
 * Whether a line's staff would be hard to replace at its wage: the people out of work who would take the job at that
 * wage (with reservation wages off, everyone out of work) are no more than the jobs already open in town, so they'll
 * all be taken up anyway; and no newcomer could move in for it (no free home, or the wage is below what a newcomer
 * would move for).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true if a worker who left couldn't easily be replaced at today's wage
 */
function staffHardToReplace(town, line) {
  let wouldTakeIt = 0;
  for (const person of peopleOutOfWork(town)) {
    if (line.wage >= reservationWage(town, person)) wouldTakeIt++;
  }
  const openJobs = vacancies(town).reduce((total, other) => total + other.wanted - staffOf(town, other).length, 0);
  if (wouldTakeIt > openJobs) return false;
  if (freeHomes(town).length && line.wage >= newcomerWage(town)) return false;
  return true;
}

/**
 * Raises (when wages.raises.enabled): a line with all the staff it wants, making money (more than profitShareOfWage
 * of a wage a day for each worker), whose staff would be hard to replace (staffHardToReplace) and who are paid less
 * than upToMedian × the town's median wage for their education, raises their wage by step, at most once every
 * everyDays (and not within everyDays of a cut), never above what it can afford or that ceiling.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line with all the staff it wants
 * @param {Array<Person>} staff - its staff today
 * @returns {void}
 */
function considerRaise(town, line, staff) {
  const raises = SETTINGS.wages.raises;
  if (!raises || !raises.enabled || !staff.length) return;
  if (line.age <= SETTINGS.pricing.averagingDays) return;
  if (town.day - (line.lastRaise ?? -1e9) < raises.everyDays) return;
  if (town.day - (line.lastCut ?? -1e9) < raises.everyDays) return;
  if (line.profitEMA / staff.length <= raises.profitShareOfWage * line.wage) return;
  const median = medianWage(town, educationOf(line));
  if (median == null) return;
  const ceiling = Math.min(median * raises.upToMedian, affordableWage(town, line));
  if (line.wage >= ceiling) return;
  if (!staffHardToReplace(town, line)) return;
  const oldWage = line.wage;
  line.wage = Math.min(ceiling, line.wage * (1 + raises.step));
  line.lastRaise = town.day;
  const change = `$${oldWage.toFixed(0)} → $${line.wage.toFixed(0)} a day`;
  decide(town, line, `Gave a raise, ${change}: making money, and its staff would be hard to replace`);
  for (const person of staff) {
    decide(town, householdOf(town, person), `${person.name} got a raise at ${line.name}: ${change}`);
  }
}

/**
 * Is the town short of what this utility line makes? A shortage of power or water holds back every business
 * in town, so a utility then hires quickly and doesn't lay anyone off.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line to ask about
 * @returns {boolean} true for a utility's line whose good the town can't fully get today
 */
function townIsShortOf(town, line) {
  return isUtility(line) && (town.avail[productOf(line)] ?? 1) < 0.999;
}

/**
 * Hiring: when labour is what limits it, it isn't losing money, and the extra output would sell: a line selling in town
 * hires only while it keeps selling out; one that can export (the outside world takes any amount) while it makes good
 * money. A utility hires ahead of demand when nearly full, and quickly while the town is short of what it makes. And
 * only if it could pay one more worker today's wage (so a line that pays over the odds doesn't grow on it), and the
 * business has the cash.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff today
 * @param {boolean} short - whether the town is short of what it makes (townIsShortOf)
 * @returns {void}
 */
function considerHiring(town, line, staff, short) {
  const hiring = SETTINGS.hiring;
  const labourBound = line.limitBy === 'labour';
  const busy = line.unmetEMA > SETTINGS.pricing.soldOutAbove * (line.capEMA || 1);
  const earning = line.profitEMA > hiring.profitShareOfWage * line.wage && (line.util ?? 1) > hiring.minUse;
  const nearFull = isUtility(line) && line.servedEMA > hiring.utilityFullAbove * (line.capEMA || Infinity);
  const wouldSellMore = busy || nearFull || (isExporter(line) && earning);
  const notLosingMoney = line.profitEMA >= 0 || (busy && line.cost && line.price > line.cost.total);
  const chance = short ? hiring.shortageDailyChance : hiring.dailyChance;
  if (
    labourBound &&
    wouldSellMore &&
    notLosingMoney &&
    line.wage <= affordableWage(town, line, line.wanted + 1) &&
    line.cash > hiring.minCash &&
    line.wanted < maxWorkersOf(line) &&
    staff.length >= line.wanted &&
    town.rng() < chance
  ) {
    line.wanted++;
    noteJobOpened(town, line, `${line.name} is hiring`);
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
 * @param {Array<Person>} staff - its staff today
 * @returns {string|null} the reason, for its decision log, or null if it should keep everyone
 */
function reasonToMakeLess(town, line, staff) {
  const recipe = recipeOf(line);
  const perWorker = recipe.labour > 0 ? (line.eff || line.speed || 1) / recipe.labour : 0;
  const townBuys = Math.max(0, (line.servedEMA || 0) - (line.exportEMA || 0)) + (line.unmetEMA || 0);
  const fewerCanCover = (staff.length - 1) * perWorker >= townBuys * (1 + SETTINGS.layoffs.spareShare);
  if (!(perWorker && staff.length > 1 && line.wanted <= staff.length && fewerCanCover)) return null;
  if (!isExporter(line)) {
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
 * Let the most recently listed worker go: they lose the job, the line wants one fewer, and they leave today's staff
 * list, so the rest of today's decisions (and the status line) count only the staff who are left.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line employing them
 * @param {Array<Person>} staff - today's staff list for this line; edited in place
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
 * One at a time, gently: only on a dailyChance.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff today; the worker let go is removed from the end
 * @returns {void}
 */
function considerMakingLess(town, line, staff) {
  const why = reasonToMakeLess(town, line, staff);
  if (why && town.rng() < SETTINGS.layoffs.dailyChance) {
    const worker = letLastWorkerGo(town, line, staff);
    decide(town, line, `Let ${worker.name} go: ${why}`);
    decide(town, householdOf(town, worker), `${worker.name} was let go by ${line.name}: it is making less`);
    log(town, `${line.name} lets ${worker.name} go to make less.`, 'warn');
  }
}

/**
 * Layoffs: when the line is losing money; but not a utility while the town is short of what it makes (that would only
 * deepen the shortage, which holds back every business; its price is rising instead).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line deciding
 * @param {Array<Person>} staff - its staff today; the worker laid off is removed from the end
 * @param {boolean} short - whether the town is short of what it makes (townIsShortOf)
 * @returns {void}
 */
function considerLayoff(town, line, staff, short) {
  const layoffs = SETTINGS.layoffs;
  const canLoseOne = staff.length > 1 || (staff.length === 1 && otherLinesStaffed(town, line));
  if (
    line.profitEMA < -layoffs.lossShareOfWage * line.wage &&
    !short &&
    canLoseOne &&
    town.rng() < layoffs.dailyChance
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
 * A paused line checks now and then (newQualityDailyChance a day, like a new kind of business) whether one worker
 * would now pay for themselves, using the same estimate as a business that doesn't exist yet; if so, it starts hiring
 * again.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the paused production line
 * @returns {void}
 */
function considerResuming(town, line) {
  const entry = SETTINGS.entry;
  if (town.rng() >= entry.newQualityDailyChance) return;
  const estimate = expectedLineProfit(town, line.profile, line.quality);
  if (estimate.profit > entry.newQualityMinProfitShareOfWage * expectedWage(town, line.profile)) {
    line.paused = false;
    line.wanted = 1;
    noteJobOpened(town, line, `${line.name} reopened its ${line.profile.label.toLowerCase()}`);
    const sales = `about ${roundForText(estimate.units)} a day would sell at ${formatPrice(estimate.price)}`;
    decide(town, line, `Reopened the ${line.profile.label.toLowerCase()}: ${sales}`);
  }
}

/**
 * The daily chance a business closes: none while its cash is above zero; once in debt, perCapital × (debt ÷ the
 * capital it opened with), at most maxDaily. More capital at opening gives a longer cushion before it gets into debt,
 * and makes the same debt less of a risk.
 *
 * @param {Business} business - the business
 * @returns {number} the chance of closing today, from 0 to maxDaily
 */
export function closingChance(business) {
  const closing = SETTINGS.closing;
  if (!(business.cash < 0)) return 0;
  const debtShare = -business.cash / Math.max(1, business.openingCost);
  return Math.min(closing.maxDaily, closing.perCapital * debtShare);
}

/**
 * Closing (the business as a whole, with all its lines): once in debt, a daily chance that grows with the debt
 * (closingChance). A closed utility's customers buy from outside instead.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business deciding
 * @returns {void}
 */
function considerClosing(town, business) {
  const chance = closingChance(business);
  if (chance > 0 && town.rng() < chance) {
    const debt = -business.cash;
    const capital = business.openingCost;
    closeBusiness(town, business, `$${Math.round(debt)} in debt, ${percent(debt / capital)} of the $${capital} it opened with`);
  }
}

/**
 * The one-line status the inspector shows for a production line.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {Array<Person>} staff - its staff
 * @returns {string} the status text
 */
function statusOf(town, line, staff) {
  if (!line.open) return 'Closed';
  if (staff.length === 0) return 'No staff, so it can’t make anything';
  if (line.wanted > staff.length) {
    if (peopleOutOfWork(town).length > 0 || freeHomes(town).length) return 'Hiring';
    return 'Wants to hire, but no one is free and there are no empty homes';
  }
  if (line.profitEMA < 0) return 'Losing money';
  return 'Making money';
}

// --- new businesses
//
// Kinds of business marked opensBySelf in the catalogue open by themselves: when nobody in town sells meals (which
// can't be imported), when every business of a kind and quality keeps selling out at full crew, and, occasionally,
// when a quality of a kind nobody in town runs looks profitable: judged by expectedProfit (summed over the kind's
// lines), i.e. by asking the buyers' own rules what they'd buy.

// the kinds of business that open by themselves
export const SELF_OPENING_TYPES = Object.keys(BUSINESS_TYPES).filter(type => BUSINESS_TYPES[type].opensBySelf);

// every product a self-opening kind makes: the town tries a missing kind of each now and then (openMissingKind)
export const SELF_OPENED_GOODS = [...new Set(SELF_OPENING_TYPES.flatMap(type => typeProducts(type)))];

/**
 * Opens new businesses where the town needs them: a needed local-only good nobody sells, a kind whose businesses all
 * keep selling out, or a kind nobody runs that looks profitable. Only if someone could work there.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function openNewBusinesses(town) {
  // only if someone could work there: people out of work plus room for newcomers, beyond the jobs already open
  const outOfWork = peopleOutOfWork(town).length;
  const roomForNewcomers = freeHomes(town).reduce((total, home) => total + home.cap - occupants(town, home), 0);
  const free = outOfWork + roomForNewcomers;
  const openJobs = vacancies(town)
    .reduce((total, line) => total + line.wanted - staffOf(town, line).length, 0);
  if (free <= openJobs) return;

  // the goods households need that can't be imported (meals) and nobody sells yet (as it was before any opened in this
  // pass)
  const unsold = NEEDED_LOCAL_GOODS.filter(good => !linesMaking(town, good).length);
  for (const good of unsold) {
    openWhereNoneSold(town, good);
  }
  for (const type of SELF_OPENING_TYPES) {
    // a kind that would sell a needed good nobody sells is left to openWhereNoneSold today
    if (typeProducts(type).some(good => unsold.includes(good))) continue;
    const existing = businesses(town).filter(business => business.open && business.type === type);
    openWhereSoldOut(town, type, existing);
  }
  for (const good of SELF_OPENED_GOODS) {
    if (unsold.includes(good)) continue;
    openMissingKind(town, good);
  }
}

/**
 * A good households need that can't be imported (meals), and nobody in town sells: soon (noneDailyChance a day), the
 * most profitable kind and quality of business that sells it opens.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the good nobody sells, e.g. 'meals'
 * @returns {void}
 */
function openWhereNoneSold(town, good) {
  const entry = SETTINGS.entry;
  if (households(town).length <= entry.minHouseholds || town.rng() >= entry.noneDailyChance) return;
  const estimates = [];
  for (const type of SELF_OPENING_TYPES) {
    if (!typeProducts(type).includes(good)) continue;
    for (const quality of selfOpeningQualities(type)) {
      estimates.push(expectedProfit(town, type, quality));
    }
  }
  if (!estimates.length) return;
  const best = estimates.sort((a, b) => b.profit - a.profit)[0];
  openBusiness(town, best.type, `because no one in town sells ${GOODS[good].label.toLowerCase()}`, best.quality);
}

/**
 * Businesses that sell only in town: when, for one of its lines, every business of a kind and quality keeps selling
 * out on that line with a full crew, another business of that kind opens.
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
    if (soldOut && town.rng() < entry.dailyChance) {
      openBusiness(town, type, 'because the existing ones keep selling out', quality);
    }
  }
}

/**
 * Kinds of business nobody in town runs, at the qualities they open at by themselves, among those that make one product.
 * Now and then (newQualityDailyChance a day, once per product, so a bigger catalogue doesn't mean more tries), one of
 * them opens, if it would earn enough compared with the wage: the most profitable (entry.newQualityPick "best", the
 * default), or any that earns enough, each as likely ("any"), so a modest one such as a Poor noodle bar gets a turn.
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
    for (const quality of selfOpeningQualities(type)) {
      const running = businesses(town).some(business => business.open && business.type === type && business.quality === quality);
      if (!running) missing.push({ type, quality });
    }
  }
  if (!missing.length || town.rng() >= entry.newQualityDailyChance) return;
  const estimates = missing.map(kind => expectedProfit(town, kind.type, kind.quality));
  let best;
  if (entry.newQualityPick === 'any') {
    // any kind that clears the bar, each as likely as the next
    const clearing = estimates.filter(function (estimate) {
      const firstLineSetup = BUSINESS_TYPES[estimate.type].lines[0];
      return estimate.profit > entry.newQualityMinProfitShareOfWage * expectedWage(town, firstLineSetup);
    });
    if (!clearing.length) return;
    best = clearing[Math.floor(town.rng() * clearing.length)];
  } else {
    best = estimates.sort((a, b) => b.profit - a.profit)[0];
  }
  const firstLine = BUSINESS_TYPES[best.type].lines[0];
  if (best.profit > entry.newQualityMinProfitShareOfWage * expectedWage(town, firstLine)) {
    const why = wantReason(town, best.type) ||
      `because no one in town makes ${typeMakesLabel(best.type, best.quality)}: ${expectedSalesText(best)} would sell`;
    openBusiness(town, best.type, why, best.quality);
  }
}

/**
 * What a would-be business expects to sell, line by line: "about 12.5 meals a day at $20.10 and 30.0 cups a day at
 * $3.20".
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
 * @returns {string|null} the reason, or null if it fills no need or nobody wants it today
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
  noteBusinessClosed(town, business, staff);
}

/**
 * Opens a new business of one kind (with a production line for each line of its catalogue entry) on the free lot
 * nearest the town centre that fits its footprint (findLot). A local household invests the entry's opening cost if one is rich enough; otherwise an outside company
 * does, and the profits leave town. Unless told, a new business picks the quality with the best expected profit.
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
  const spot = findLot(town, footprint, BUSINESS_TYPES[type].rural ? 'edge' : 'centre');
  if (!spot) {
    log(town, `There’s no room left for another ${BUSINESS_TYPES[type].label.toLowerCase()}.`, 'warn');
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
  }

  const capital = business.openingCost;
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
  noteBusinessOpened(town, business);
  return business;
}

/**
 * Changes what quality a business makes (step 2c-4a: replaces 2c-3b's "old stock sold first"). Each line's making is
 * settled up to now, and then ALL its stock, output and input, is thrown away: a cost of the upgrade. Nothing is paid
 * for it and no money moves (the goods are just lost); what was thrown away is noted on the line
 * (qualityChangeLoss: when, from and to which quality, and each good and quality thrown away) for its card, and in
 * the business's decisions. From now on each line makes the new quality, at a new opening price for it. Orders
 * other businesses placed with it this morning are still delivered at the rollover as they were placed.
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
    settleMaking(town, line, town.clock);
    const thrown = throwAwayAllStock(line);
    // what it can sell today no longer includes the stock it threw away, so tonight it keeps only what it makes from
    // now on
    if (line.onHand != null) {
      line.onHand -= thrown.outputUnits;
    }
    line.qualityChangeLoss = { day: town.day, clock: town.clock, from: oldQuality, to: quality, parts: thrown.parts };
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
  town.index.invalidate();
  let thrownText = 'it had no stock to throw away';
  if (thrownTexts.length) {
    thrownText = `threw away all its stock (${thrownTexts.join(', ')}), a cost of the upgrade`;
  }
  decide(town, business, `Changed from ${qualityLabel(oldQuality)} to ${qualityLabel(quality)}; ${thrownText}`);
  noteQualityChanged(town, business, oldQuality);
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
