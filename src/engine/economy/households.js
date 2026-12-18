// households.js: Households: a day's needs and wellbeing, and their slow decisions (jobs, shops, homes, leaving town),
// plus newcomers. A household is one or two people; each person may work at a business's production line (person.job
// is the line's id), and the household's income is the sum of its members' wages. Decisions about a person's job are
// written to their household's decision log, under the person's name. The household is the economic unit (one purse,
// one decision-maker), but each person has their own needs and their own wellbeing; the household's wellbeing is its
// people's mean.

import { formatPrice, hashText } from '../core/util.js';
import {
  BEHAVIOUR, SETTINGS, STOCKPILED_GOODS, qualityGoodLabel, qualityLabel, satisfaction, stockpileRuleOf,
} from '../core/config.js';
import { NEEDS, NEED_BY_KEY, hasRoomFor, homeNeedAmounts, scoreMetNeed, wellbeingParts } from './needs.js';
import { drawHouseholdMakeup, newHousehold } from '../town.js';
import {
  decide, freeHomes, hasWork, householdOf, householdWages, households, isOpen, isOwner, log, membersOf, occupants,
  placeName, rentals, staffOf, unitOf, unitRent, vacancies, wealth,
} from '../core/queries.js';
import { categoryTotal, pay, withdraw } from '../core/ledger.js';
import { appeal, choose, placeTripScore } from './choice.js';
import { buyService } from './production.js';
import { affordableHomes, distinctPlaces, homeCostADay, takeShelter, vacantPlaces } from './homes.js';
import { finishShoppingDay, householdScore, planShoppingDay } from './shopping.js';
import {
  addUnits, dropEmpty, goodTotal, inventoryTotal, pickUnits, removeUnits, stockKeyParts, trimToTotalCap,
} from './inventory.js';
import { coverAfterCalmDay, coverAfterShortage, coverDaysAt, coverUnits, unitsToReachCover } from './cover.js';
import { affordableWage } from './business.js';
import { noteChosenPrice, noteHomeFreed, noteJobOpened } from './events.js';

// ----- A household's day: its home and utilities and its plan at the rollover, then wellbeing at the next ----------

/**
 * The start of a household's day, at the rollover (needs.jsonc): it keeps some cash in hand, has its home (needs met
 * by the home: a night's rent) and buys its utilities (each must-meet utility need's amount for its unit). Utilities
 * have no quality, so they count fully. Its shopping is planned later, in the morning (planHouseholdShopping).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household starting its day
 * @returns {void}
 */
export function startHouseholdDay(town, household) {
  const home = town.byId[household.home];
  const rough = sleepingRough(town, household);
  const met = {};
  // keep some cash in hand while there are savings in the bank
  if (household.cash < SETTINGS.savings.cashInHand) {
    withdraw(town, household, SETTINGS.savings.cashInHand - household.cash);
  }

  // first the home, then the utilities, in need order (sleeping rough: no night, no rent and no power or water)
  const amounts = homeNeedAmounts(home, unitOf(town, household));
  if (rough) {
    for (const key in amounts) {
      amounts[key] = 0;
    }
  }
  const utilities = [];
  for (const need of NEEDS) {
    if (need.buying === 'home' && rough) {
      met[need.key] = { units: 0, level: 0, quality: unitOf(town, household).quality, from: home.id };
    } else if (need.buying === 'home') {
      met[need.key] = takeShelter(town, household, home);
    } else if (need.buying === 'utility') {
      const good = need.goods[0];
      const bought = buyService(town, household.id, good, amounts[need.key]);
      utilities.push({ good, amount: amounts[need.key] });
      met[need.key] = {
        units: bought.units,
        level: bought.units,
        price: bought.units > 0 ? bought.cost / bought.units : 0,
        localShare: bought.units > 0 ? bought.local / bought.units : 0,
      };
    }
  }
  const wage = householdWages(town, household);
  const dividends = categoryTotal(household.inByCategory, 'dividends');
  const rentIncome = categoryTotal(household.inByCategory, 'shelter');
  household.incomeEMA += (wage + dividends + rentIncome - household.incomeEMA) / SETTINGS.pricing.averagingDays;
  household.needs = met;
  household.dayStart = { day: town.day, utilities, homeAmounts: amounts };
}

/**
 * A household's morning plan (step 2c-3: at the fast step before its first member has to set off): its shopping for
 * everyone (planShoppingDay), counting what's in the pantry; its people then go out for it on errands.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household (its day started at the rollover)
 * @returns {object|null} the day's basket, or null if its day didn't start today (it arrived since the rollover)
 */
export function planHouseholdShopping(town, household) {
  const started = household.dayStart;
  const home = town.byId[household.home];
  if (!started || started.day !== town.day || !home) {
    return null;
  }
  household.basket = planShoppingDay(town, household, home, started.utilities);
  household.basket.homeAmounts = started.homeAmounts;
  return household.basket;
}

/**
 * The end of a household's day, at the next rollover: its shopping is scored (finishShoppingDay) and everyone's
 * wellbeing updated. Each unit counts by its quality's satisfaction. A person's wellbeing is a smoothed average of
 * their basic needs (the home's, shared, and their own food), blended with a share of their contentment (their other
 * wants, and a share for how their trips have felt: travel satisfaction); the household's wellbeing and contentment
 * are its people's means. If anyone went short of a stockpiled good's need (food), everyone in the household keeps
 * more of it at home from then on (raiseStockpile); otherwise, after a calm day, a little less
 * (easeStockpilesAfterCalmDay).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household ending its day (it planned its day at the last rollover)
 * @returns {void}
 */
export function finishHouseholdDay(town, household) {
  const met = household.needs;
  const amounts = household.basket.homeAmounts;
  const shopping = finishShoppingDay(town, household);
  household.shopping = shopping;
  raiseStockpilesAfterGoingShort(town, household, shopping.wentWithout);
  easeStockpilesAfterCalmDay(town, household);

  // the home's needs, scored once: everyone living there shares them
  const homeScores = {};
  for (const need of NEEDS) {
    if (need.buying !== 'shop') {
      homeScores[need.key] = scoreMetNeed(need, amounts[need.key], met[need.key]);
    }
  }
  // each person's rows, by person id then need key
  const rowsByPerson = {};
  for (const row of shopping.wants) {
    if (!rowsByPerson[row.person]) {
      rowsByPerson[row.person] = {};
    }
    rowsByPerson[row.person][row.key] = row;
  }

  // each person: every need scored, in order (the home's and their own), then their wellbeing: basic wellbeing (the
  // needs that feed it: food by their portions × quality) and a share of contentment (the needs that feed it)
  const members = membersOf(town, household).filter(person => rowsByPerson[person.id]);
  const contentmentShare = SETTINGS.wellbeing.contentmentShare;
  const smoothingDays = SETTINGS.wellbeing.smoothingDays;
  for (const person of members) {
    const scored = NEEDS.map(function (need) {
      if (need.buying === 'shop') {
        return rowsByPerson[person.id][need.key];
      }
      return homeScores[need.key];
    });
    person.needsToday = scored;
    const parts = wellbeingParts(scored);
    // travel satisfaction (step 2c-3) makes up a share of contentment
    const travelShare = BEHAVIOUR.travel.contentmentShare;
    parts.contentment = (1 - travelShare) * parts.contentment + travelShare * (person.travel ?? 1);
    person.basicToday = parts.basic;
    person.contentmentToday = parts.contentment;
    person.today = (1 - contentmentShare) * parts.basic + contentmentShare * parts.contentment;
    person.wb += (person.today - person.wb) / smoothingDays;
    person.contentment += (parts.contentment - person.contentment) / smoothingDays;
  }

  // the household's figures: its people's means; and each need scored for the household as a whole (its people's
  // rows added up), for reports and its overall bars
  household.basicToday = meanOver(members, person => person.basicToday);
  household.contentmentToday = meanOver(members, person => person.contentmentToday);
  household.today = meanOver(members, person => person.today);
  household.wb = meanOver(members, person => person.wb);
  household.contentment = meanOver(members, person => person.contentment);
  household.needsToday = NEEDS.map(function (need) {
    if (need.buying === 'shop') {
      return householdScore(need, members.map(person => rowsByPerson[person.id][need.key]));
    }
    return homeScores[need.key];
  });

  // how well each level of needs is met (each person's own, averaged over the household, smoothed), which gates the
  // unlocking of the levels above (only the always-on needs count: wanting Asian food shouldn't wait on drinking
  // coffee)
  const fillByLevel = {};
  for (const person of members) {
    const personByLevel = levelFills(person);
    for (const level in personByLevel) {
      if (!fillByLevel[level]) fillByLevel[level] = { filled: 0, count: 0 };
      fillByLevel[level].filled += personByLevel[level];
      fillByLevel[level].count++;
    }
  }
  for (const level in fillByLevel) {
    const fill = fillByLevel[level].filled / fillByLevel[level].count;
    const previous = household.levelFill[level] ?? fill;
    household.levelFill[level] = previous + (fill - previous) / smoothingDays;
  }
}

/**
 * The mean of a figure over a household's people.
 *
 * @param {Array<Person>} members - the people
 * @param {function(Person): number} figureOf - the figure for one person
 * @returns {number} the mean (0 with nobody)
 */
function meanOver(members, figureOf) {
  if (!members.length) {
    return 0;
  }
  let total = 0;
  for (const person of members) {
    total += figureOf(person);
  }
  return total / members.length;
}

/**
 * How well each level of a person's needs was met today: for levels 1 and up, the mean of units had ÷ wanted over
 * their always-on needs on that level (whatever the quality, at most 1 each); level 0 is their basic wellbeing.
 *
 * @param {Person} person - a person, after today's needs are scored (needsToday, basicToday)
 * @returns {Object<string, number>} each level's fill, 0 to 1, by level
 */
function levelFills(person) {
  const byLevel = {};
  for (const entry of person.needsToday) {
    if (entry.level >= 1 && entry.on && entry.amount > 1e-9 && !NEED_BY_KEY[entry.key].unlock) {
      if (!byLevel[entry.level]) byLevel[entry.level] = { filled: 0, count: 0 };
      byLevel[entry.level].filled += Math.min(1, entry.n / entry.amount);
      byLevel[entry.level].count++;
    }
  }
  const fills = { 0: person.basicToday };
  for (const level in byLevel) {
    fills[level] = byLevel[level].filled / byLevel[level].count;
  }
  return fills;
}

/**
 * A household's daily cost of living: rent, its utilities and the cheapest way to meet its must-meet wants (as of
 * yesterday). Before it has shopped once, a stand-in of 40.
 *
 * @param {Household} household - the household
 * @returns {number} its daily cost of living, at least 1
 */
export function livingCost(household) {
  const budget = household.shopping && household.shopping.budget;
  if (budget) {
    return Math.max(1, budget.fixed + budget.basic);
  }
  return Math.max(1, 40);
}

/**
 * The daily chance an unemployed household leaves town: dailyChance when broke, falling as its savings cover more days
 * of living (never below minDailyChance), and higher if it's discontented. The fall follows the leaving shape: "linear"
 * (in proportion to the savings shortfall) or "power" (the shortfall raised to a power, so the chance stays small while
 * savings last and rises quickly as they run out).
 *
 * @param {Household} household - an out-of-work household
 * @returns {number} the chance of leaving today
 */
export function leaveChance(household) {
  const leaving = SETTINGS.migration.leaving;
  // a discontented household (contentment under 50%) is up to discontentBoost more likely to go
  const discontent = leaving.discontentBoost * Math.max(0, 0.5 - (household.contentment ?? 1)) / 0.5;
  const savingsCover = wealth(household) / (leaving.cushionDays * livingCost(household));
  let chance;
  if (leaving.shape === 'power') {
    const shortfall = Math.min(1, Math.max(0, 1 - savingsCover));
    chance = leaving.dailyChance * Math.pow(shortfall, leaving.power);
  } else {
    chance = leaving.dailyChance * (1 - savingsCover);
  }
  return Math.max(leaving.minDailyChance, chance) * (1 + discontent);
}

/**
 * The typical cost of living for one adult in town: the median, over households, of each household's daily cost of
 * living shared over its adults. A stand-in of 40 with nobody in town.
 *
 * @param {Town} town - the simulation state
 * @returns {number} daily cost of living per adult, in $
 */
export function typicalLivingPerAdult(town) {
  const perAdult = [];
  for (const household of households(town)) {
    const adults = Math.max(1, membersOf(town, household).length);
    perAdult.push(livingCost(household) / adults);
  }
  if (!perAdult.length) {
    return 40;
  }
  perAdult.sort((a, b) => a - b);
  return perAdult[Math.floor(perAdult.length / 2)];
}

/**
 * A person's share of their household's daily cost of living: their own cheapest full diet (as of yesterday) plus an
 * equal share of the home's costs (rent and utilities). Before the household has shopped once, an equal share of its
 * stand-in cost of living.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {number} their share, in $ a day
 */
export function livingShare(town, person) {
  const household = householdOf(town, person);
  const adults = Math.max(1, membersOf(town, household).length);
  const budget = household.shopping && household.shopping.budget;
  if (!budget || !budget.basicByPerson || budget.basicByPerson[person.id] == null) {
    return livingCost(household) / adults;
  }
  return budget.basicByPerson[person.id] + budget.fixed / adults;
}

/**
 * The least a person out of work will take a job for (their reservation wage), when reservation wages are on
 * (migration.reservation.enabled; otherwise 0, any job will do). It is a share of their part of the household's cost
 * of living (livingShare): topShare when their household's savings cover cushionDays of living and they have only
 * just started looking, falling in a straight line to floorShare as the savings run out or as the days out of work
 * reach patienceDays. Below floorShare they would rather leave town than work.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person looking for work
 * @returns {number} the lowest daily wage they'll accept, in $
 */
export function reservationWage(town, person) {
  const reservation = SETTINGS.migration.reservation;
  if (!reservation || !reservation.enabled) {
    return 0;
  }
  const household = householdOf(town, person);
  const cushion = SETTINGS.migration.leaving.cushionDays * livingCost(household);
  const savingsCover = Math.min(1, Math.max(0, wealth(household) / cushion));
  const daysLooking = person.daysLooking || 0;
  const patience = Math.max(0, 1 - daysLooking / reservation.patienceDays);
  // a broke person who has looked past their patience grows desperate: their floor falls to nothing over desperateDays
  let floorShare = reservation.floorShare;
  if (savingsCover === 0 && daysLooking > reservation.patienceDays) {
    const desperation = Math.min(1, (daysLooking - reservation.patienceDays) / reservation.desperateDays);
    floorShare = reservation.floorShare * (1 - desperation);
  }
  const share = floorShare + (reservation.topShare - floorShare) * savingsCover * patience;
  return livingShare(town, person) * share;
}

/**
 * The least a person will keep working for, when reservation wages are on: floorShare of their part of the
 * household's cost of living (below that they'd rather leave town than work). 0 when reservation wages are off.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a person with a job
 * @returns {number} the lowest daily wage they'll stay for, in $
 */
export function stayingWage(town, person) {
  const reservation = SETTINGS.migration.reservation;
  if (!reservation || !reservation.enabled) {
    return 0;
  }
  // a household with no savings left keeps whatever work it has: quitting would leave it with nothing
  if (wealth(householdOf(town, person)) <= livingCost(householdOf(town, person))) return 0;
  return livingShare(town, person) * reservation.floorShare;
}

/**
 * The least a household moving to town will come for, when reservation wages are on: newcomerShare of the town's
 * typical cost of living per adult (typicalLivingPerAdult). 0 when reservation wages are off.
 *
 * @param {Town} town - the simulation state
 * @returns {number} the lowest daily wage a newcomer will move for, in $
 */
export function newcomerWage(town) {
  const reservation = SETTINGS.migration.reservation;
  if (!reservation || !reservation.enabled) {
    return 0;
  }
  return typicalLivingPerAdult(town) * reservation.newcomerShare;
}

/**
 * A person out of work looks for a job: with jobFindChance a day, they take the best-paid open job (a production line
 * with a vacancy; ties: the first listed), if it pays at least their reservation wage (reservationWage; any job when
 * reservation wages are off). Looking because something just happened (step 2c-4a: an event, e.g. their workplace
 * closed) they look at once, with no chance involved, and the decision says why.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person looking for work
 * @param {string} [trigger] - what made them look at once, in plain words (e.g. 'Oak Workshop closed'); none for the
 *   daily look
 * @returns {boolean} true if they took a job
 */
export function lookForWork(town, person, trigger) {
  const openJobs = vacancies(town);
  if (!trigger && (!openJobs.length || town.rng() >= SETTINGS.migration.jobFindChance)) {
    return false;
  }
  const household = householdOf(town, person);
  if (!openJobs.length) {
    decide(town, household, `${person.name} looked for work at once (${trigger}): no job is open`);
    return false;
  }
  const employer = openJobs.sort((a, b) => b.wage - a.wage)[0];
  const lowestAccepted = reservationWage(town, person);
  if (employer.wage < lowestAccepted) {
    if (trigger) {
      decide(town, household, `${person.name} looked for work at once (${trigger}): the best open job pays ` +
        `$${employer.wage.toFixed(0)} a day, less than the $${lowestAccepted.toFixed(0)} they'd take`);
    }
    return false;
  }
  let why = 'the best-paid open job';
  if (trigger) {
    why = `looked for work at once (${trigger}); the best-paid open job`;
  }
  takeJob(town, person, employer, `${person.name} started at ${employer.name}: ${why}, $${employer.wage.toFixed(0)} a day`);
  return true;
}

/**
 * A person out of work takes a job on a production line: their decision is written to their household's log (with
 * its reason) and the town's.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {ProductionLine} line - the line hiring them
 * @param {string} text - the decision and its reason, for their household's log
 * @returns {void}
 */
export function takeJob(town, person, line, text) {
  person.job = line.id;
  person.jobSince = town.day;
  person.daysLooking = 0;
  decide(town, householdOf(town, person), text);
  log(town, `${person.name} starts work at ${line.name}.`, 'good');
}

/**
 * A person has just left a job (quit, or left for another): if the line still wants as many staff as before, the job
 * they left is open, and out-of-work people get a look at it at the next fast step (an event: noteJobOpened).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person who left
 * @param {ProductionLine} line - the line they left
 * @returns {void}
 */
function noteJobLeft(town, person, line) {
  if (isOpen(line) && line.wanted > staffOf(town, line).length) {
    noteJobOpened(town, line, `${person.name} left ${line.name}`);
  }
}

/**
 * When reservation wages are on, a person whose wage has fallen below what they'll stay for (stayingWage) quits:
 * they would rather look for something else, or leave town, than work for that.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a person with a job
 * @returns {boolean} true if they quit
 */
export function quitIfUnderpaid(town, person) {
  if (!person.job) return false;
  const employer = town.byId[person.job];
  const lowest = stayingWage(town, person);
  if (employer.wage >= lowest) return false;
  person.job = null;
  person.daysLooking = 0;
  decide(town, householdOf(town, person),
    `${person.name} quit ${employer.name}: $${employer.wage.toFixed(0)} a day doesn't cover their share of the ` +
    `cost of living ($${lowest.toFixed(0)} at least)`);
  decide(town, employer, `${person.name} quit: the wage no longer covers their cost of living`);
  noteJobLeft(town, person, employer);
  return true;
}

/**
 * A household's slow decisions for the day: each member out of work looks for work, a few households reconsider where
 * they shop, work and live, and those where nobody has worked for a while may leave town.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household deciding
 * @returns {void}
 */
export function householdDecisions(town, household) {
  const rng = town.rng;
  const migration = SETTINGS.migration;
  const members = membersOf(town, household);

  // each member out of work looks for a job; the household counts the days nobody in it has had one
  for (const person of members) {
    if (!person.job) {
      person.daysLooking = (person.daysLooking || 0) + 1;
      lookForWork(town, person);
    }
  }
  if (hasWork(town, household)) {
    household.unempDays = 0;
  } else {
    household.unempDays++;
  }

  // sleeping rough: take a home if one has room, or leave once the money has run out; nothing else to decide
  if (sleepingRough(town, household)) {
    roughSleeperDecides(town, household);
    return;
  }

  // a few households a day reconsider where they shop, eat, work and live; and a household whose trips to one of its
  // usual places have been bad (long waits, long walks) is much more likely to reconsider where it shops and eats
  if (rng() < SETTINGS.choice.reconsiderShare) {
    reconsiderShops(town, household);
    for (const person of members) {
      reconsiderJob(town, person);
    }
    reconsiderHome(town, household);
  } else {
    if (hasBadTrips(town, household) && rng() < BEHAVIOUR.travel.switchChance) {
      reconsiderShops(town, household);
    }
    leaveUnaffordableHome(town, household);
  }

  // nobody working for a while: each day a chance to leave town (taking any cash and leaving any debt), higher the
  // less of a cushion their savings give them. Owners (of an open business, or of homes they rent out) live off that
  // and stay.
  const outOfWork = !hasWork(town, household) && !isOwner(town, household);
  if (outOfWork && household.unempDays > migration.leaving.graceDays && rng() < leaveChance(household)) {
    // their savings as they leave (before their cash goes with them)
    const savingsDays = Math.round(wealth(household) / livingCost(household));
    leaveTown(town, household, `out of work for ${household.unempDays} days, with ${savingsDays} days of savings`,
      'to look for work elsewhere');
  }
}

/**
 * Whether a household is sleeping rough: its home was lost (demolished) and no home in town had room for it, so it
 * stays where its home stood, with no night's shelter, rent, power or water, until it finds a home or its money runs
 * out (step 2c-4e).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if it is sleeping rough
 */
export function sleepingRough(town, household) {
  const home = town.byId[household.home];
  return Boolean(home && home.gone);
}

/**
 * The home a household without one would move to: the most appealing empty unit with room for it that it can afford
 * (or the cheapest to live in, if none is that cheap), or null if no home in town has room.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {HomePlace|null} where it would move
 */
export function bestHomeForHomeless(town, household) {
  const lost = town.byId[household.home];
  const elsewhere = freeHomes(town).filter(home => home !== lost && !home.gone);
  const roomy = vacantPlaces(town, elsewhere).filter(place => hasRoomFor(place.unit, household.makeup));
  const choices = affordableHomes(town, roomy, household.incomeEMA);
  if (!choices.length) {
    return null;
  }
  return choices.sort((a, b) => placeAppeal(town, household, b) - placeAppeal(town, household, a))[0];
}

/**
 * A household sleeping rough, at its daily review: it moves into a home if one has room (bestHomeForHomeless), or
 * leaves town once its money has run out (less than a day's cost of living left).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household sleeping rough
 * @returns {void}
 */
function roughSleeperDecides(town, household) {
  const best = bestHomeForHomeless(town, household);
  if (best) {
    const cost = formatPrice(homeCostADay(town, best.home, best.unit));
    moveHome(town, household, best,
      `Moved to ${placeName(best.home, best.unit)} after sleeping rough (${qualityLabel(best.unit.quality)}, ${cost} a day with bills)`,
      `${household.name} moved in after sleeping rough`);
    return;
  }
  if (wealth(household) < livingCost(household)) {
    leaveTown(town, household, 'sleeping rough with no home in town free, and their money has run out',
      'with nowhere to live and no money left');
  }
}

/**
 * A household leaves town: its people go too, it takes its cash (or the outside world writes off its debt), anything
 * it owned passes to the outside world, and the home and any jobs it leaves are open for others at the next fast step
 * (events: noteHomeFreed, noteJobOpened).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household leaving
 * @param {string} why - the reason, for its decision log ("Left town: ...")
 * @param {string} [logWhy] - the reason for the town's news ("... leaves town to look for work elsewhere.")
 * @returns {void}
 */
export function leaveTown(town, household, why, logWhy) {
  const members = membersOf(town, household);
  const home = town.byId[household.home];
  const jobsLeft = [];
  for (const person of members) {
    if (person.job) {
      jobsLeft.push({ person, line: town.byId[person.job] });
    }
  }
  household.gone = true;
  for (const person of members) {
    person.gone = true;
  }
  if (household.cash > 0) {
    pay(town, household.id, 'world', household.cash, 'leaves');
  } else {
    pay(town, 'world', household.id, -household.cash, 'debt written off');
  }
  decide(town, household, `Left town: ${why}`);
  let newsWhy = '';
  if (logWhy) {
    newsWhy = ' ' + logWhy;
  }
  log(town, `${household.name} leaves town${newsWhy}.`, 'bad');
  for (const node of town.nodes) {
    if (node.owner === household.id) node.owner = 'world';
    if (node.landlord === household.id) node.landlord = 'world';
  }
  if (home && !home.gone && home.tenure === 'rent') {
    noteHomeFreed(town, home, `${household.name} left town`);
  }
  for (const left of jobsLeft) {
    if (left.line) {
      noteJobLeft(town, left.person, left.line);
    }
  }
}

/**
 * A household moves to another home (a unit of a building): its pantry is trimmed to the new unit's cap, the decision
 * is written to its log and its old home's, and a rented home it leaves is open for others at the next fast step (an
 * event: noteHomeFreed).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household moving
 * @param {HomePlace} place - where it moves to: a building and one of its empty units
 * @param {string} text - the decision and its reason, for its log
 * @param {string} homeText - the decision as its old home sees it, for the home's log
 * @returns {void}
 */
export function moveHome(town, household, place, text, homeText) {
  const oldHome = town.byId[household.home];
  decide(town, household, text);
  if (oldHome) {
    decide(town, oldHome, homeText);
  }
  household.home = place.home.id;
  household.unit = place.unit.index;
  household.wantsToMoveTo = [];
  trimPantryToCap(town, household);
  if (oldHome && !oldHome.gone && oldHome.tenure === 'rent') {
    noteHomeFreed(town, oldHome, `${household.name} moved out`);
  }
}

/**
 * Whether trips to any of a household's usual places have been bad lately: its travel satisfaction for the place
 * (placeTripScore) under travel.switchBelow.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if one has
 */
function hasBadTrips(town, household) {
  for (const key in household.usual) {
    const place = town.byId[household.usual[key]];
    if (isOpen(place) && placeTripScore(town, household, place) < BEHAVIOUR.travel.switchBelow) {
      return true;
    }
  }
  return false;
}

/**
 * Switch usual place (per kind of good: its quality and the properties its maker added) when another is more appealing by more than the switching
 * cost.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household reconsidering
 * @returns {void}
 */
export function reconsiderShops(town, household) {
  for (const key in household.usual) {
    const [good, quality, addsKey] = key.split(':');
    const current = town.byId[household.usual[key]];
    if (!isOpen(current)) continue;
    const next = choose(town, household, good, quality, current, addsKey || '');
    if (!next || next === current) continue;
    let why;
    if ((household.away[key] || 0) > 0.2) {
      why = `${current.name} was often sold out`;
    } else if (placeTripScore(town, household, current) < BEHAVIOUR.travel.switchBelow) {
      why = `trips to ${current.name} were slow (long waits or a long walk)`;
    } else if (next.price < current.price * 0.97) {
      why = `cheaper (${formatPrice(next.price)} against ${formatPrice(current.price)})`;
    } else {
      why = 'they like it better';
    }
    decide(town, household,
      `Switched from ${current.name} to ${next.name} for ${qualityGoodLabel(quality, good)}: ${why}`);
    household.usual[key] = next.id;
    household.away[key] = 0;
    noteChosenPrice(household, key, next);
  }
}

/**
 * A person takes an open job (at another production line) that pays enough more (by betterJobPremium). First, when
 * reservation wages are on, they quit if their wage no longer covers what they'll stay for (quitIfUnderpaid). The
 * employer (the line they work at) counter-offers if it can pay everyone it employs or wants to the new wage and still make
 * money, unless it has just cut wages.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person reconsidering their job
 * @param {boolean} [justCut] - true when their employer has just cut wages (so it won't counter-offer)
 * @returns {void}
 */
export function reconsiderJob(town, person, justCut) {
  if (!person.job) return;
  if (quitIfUnderpaid(town, person)) return;
  const household = householdOf(town, person);
  const currentWage = town.byId[person.job].wage;
  const better = vacancies(town)
    .filter(line => line.wage >= (1 + SETTINGS.migration.betterJobPremium) * currentWage)
    .sort((a, b) => b.wage - a.wage)[0];
  if (!better) return;

  // the employer counter-offers if it can pay everyone it employs or wants to the new wage and still make money
  const employer = town.byId[person.job];
  const staff = Math.max(staffOf(town, employer).length, employer.wanted);
  const raise = (better.wage - employer.wage) * staff;
  if (!justCut && employer.profitEMA - raise >= 0 && better.wage <= affordableWage(town, employer)) {
    employer.wage = better.wage;
    decide(town, employer,
      `Matched ${person.name}'s offer from ${better.name}: wage now $${employer.wage.toFixed(0)}`);
    decide(town, household,
      `${person.name} stayed at ${employer.name}, which matched ${better.name}'s $${better.wage.toFixed(0)}`);
    return;
  }
  decide(town, household,
    `${person.name} left ${employer.name} for ${better.name}: $${better.wage.toFixed(0)} a day instead of ` +
    `$${currentWage.toFixed(0)}`);
  decide(town, employer, `${person.name} left for better pay at ${better.name}`);
  person.job = better.id;
  person.jobSince = town.day;
  noteJobLeft(town, person, employer);
}

/**
 * How appealing a place (a unit of a building) is to a household: the appeal rule with its cost a day (rent + bills:
 * homeCostADay), its quality now and the household's taste for the building.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {HomePlace} place - a building and one of its units
 * @returns {number} its appeal (higher is better)
 */
export function placeAppeal(town, household, place) {
  const cost = homeCostADay(town, place.home, place.unit);
  return appeal(town, household, place.home, satisfaction(place.unit.quality), 0, cost);
}

/**
 * Where a household lives, as a place (its building and its unit).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {HomePlace} its home and unit
 */
export function placeOf(town, household) {
  return { home: town.byId[household.home], unit: unitOf(town, household) };
}

/**
 * Renters use the same appeal rule as for shops, with a bigger cost to move, among empty units in other buildings
 * with enough bedrooms for them (extra bedrooms are no draw for now) that they can afford (affordableHomes). A unit's
 * cost is its rent plus its power and water (homeCostADay), so a cheap rent with big bills is no bargain. A full
 * building they would have preferred (its best unit for them) counts as unmet demand, which lets its rent rise, and
 * they note it (wantsToMoveTo): if a place there comes free, they get a look at it at once (an event, events.js).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household reconsidering its home
 * @returns {void}
 */
export function reconsiderHome(town, household) {
  const home = town.byId[household.home];
  if (home.tenure !== 'rent') return;
  const here = placeOf(town, household);
  // (appeals are worked out in this order, here's after the others', as each first look draws a taste)
  const roomy = vacantPlaces(town, freeHomes(town)).filter(function (place) {
    return place.home !== home && hasRoomFor(place.unit, household.makeup);
  });
  const best = affordableHomes(town, roomy, household.incomeEMA)
    .sort((a, b) => placeAppeal(town, household, b) - placeAppeal(town, household, a))[0];
  const fullRentals = rentals(town).filter(function (other) {
    return other !== home && occupants(town, other) >= other.cap && other.units.some(unit => hasRoomFor(unit, household.makeup));
  });
  household.wantsToMoveTo = [];
  for (const fullHome of fullRentals) {
    const withRoom = fullHome.units.filter(unit => hasRoomFor(unit, household.makeup));
    const appeals = distinctPlaces(fullHome, withRoom).map(place => placeAppeal(town, household, place));
    const bestThere = Math.max(...appeals);
    if (bestThere > placeAppeal(town, household, here) + SETTINGS.choice.moveCost) {
      fullHome.unmetT = (fullHome.unmetT || 0) + 1;
      household.wantsToMoveTo.push(fullHome.id);
    }
  }
  if (best && placeAppeal(town, household, best) > placeAppeal(town, household, here) + SETTINGS.choice.moveCost) {
    const newRent = formatPrice(unitRent(best.home, best.unit));
    const newPlace = `${qualityLabel(best.unit.quality)} at ${newRent} a night`;
    const oldPlace = `${qualityLabel(here.unit.quality)} at ${formatPrice(unitRent(home, here.unit))}`;
    moveHome(town, household, best,
      `Moved from ${placeName(home, here.unit)} to ${placeName(best.home, best.unit)}: ${newPlace}, against ${oldPlace}`,
      `${household.name} moved out to ${best.home.name}`);
  }
}

/**
 * A renter whose home costs more than it can afford (rent + bills over choice.homeCostShareMax of its income) looks
 * every day, not just now and then, and moves without weighing the cost of moving: to the most appealing empty unit
 * it can afford, or else to the cheapest empty unit if that's cheaper to live in than where it is.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
function leaveUnaffordableHome(town, household) {
  const home = town.byId[household.home];
  if (home.tenure !== 'rent') {
    return;
  }
  const here = placeOf(town, household);
  const costHere = homeCostADay(town, home, here.unit);
  if (costHere <= SETTINGS.choice.homeCostShareMax * household.incomeEMA) {
    return;
  }
  const roomy = vacantPlaces(town, freeHomes(town)).filter(function (place) {
    return place.home !== home && hasRoomFor(place.unit, household.makeup);
  });
  const candidates = affordableHomes(town, roomy, household.incomeEMA).filter(function (place) {
    return homeCostADay(town, place.home, place.unit) < costHere;
  });
  if (!candidates.length) {
    return;
  }
  const best = candidates.sort(function (a, b) {
    const appealA = placeAppeal(town, household, a);
    const appealB = placeAppeal(town, household, b);
    return appealB - appealA;
  })[0];
  const newCost = formatPrice(homeCostADay(town, best.home, best.unit));
  const oldCost = formatPrice(costHere);
  moveHome(town, household, best,
    `Moved from ${placeName(home, here.unit)} to ${placeName(best.home, best.unit)}: couldn't afford it (${oldCost} a ` +
    `day with bills), now ${newCost}`,
    `${household.name} moved out to ${best.home.name}: couldn't afford it`);
}

/**
 * Whether a household can't afford where it lives: a renter whose unit costs more a day (rent + bills) than
 * choice.homeCostShareMax of its income.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if it can't
 */
export function cannotAffordHome(town, household) {
  const home = town.byId[household.home];
  if (!home || home.tenure !== 'rent') {
    return false;
  }
  return homeCostADay(town, home, unitOf(town, household)) > SETTINGS.choice.homeCostShareMax * household.incomeEMA;
}

/**
 * A place's quality for what it costs to live there: its unit's satisfaction ÷ its cost a day (rent + bills).
 *
 * @param {Town} town - the simulation state
 * @param {HomePlace} place - a building and one of its units
 * @returns {number} satisfaction a dollar a day (higher is better value)
 */
export function valueForMoney(town, place) {
  return satisfaction(place.unit.quality) / homeCostADay(town, place.home, place.unit);
}

/**
 * Newcomers: jobs pull people in, at most one household a day (a single or a couple, drawn from the mix), into the
 * empty unit with enough bedrooms for it and the best quality for what it costs to live there (rent + bills: valueForMoney), among units
 * its new wage can afford (none with enough bedrooms: it doesn't come). One
 * adult takes the best-paid open job (when reservation wages are on, only jobs paying what a newcomer would move for
 * count: newcomerWage); a second adult looks for work like anyone else. If every home is full while there are jobs,
 * landlords see that as unmet demand.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function arrivals(town) {
  const migration = SETTINGS.migration;
  const openJobs = vacancies(town);
  const emptyHomes = freeHomes(town);
  if (openJobs.length && !emptyHomes.length) {
    for (const rental of rentals(town)) {
      rental.unmetT = (rental.unmetT || 0) + migration.fullHomesUnmet;
    }
  }

  // each open job paying what a newcomer would move for has its own chance a day of drawing someone in (one newcomer a
  // day at most)
  const lowestAccepted = newcomerWage(town);
  const acceptableJobs = openJobs.filter(line => line.wage >= lowestAccepted);
  const jobCount = acceptableJobs.reduce((total, line) => total + line.wanted - staffOf(town, line).length, 0);
  if (acceptableJobs.length && emptyHomes.length && town.rng() < 1 - Math.pow(1 - migration.arriveChance, jobCount)) {
    const makeup = drawHouseholdMakeup(town);
    const roomy = vacantPlaces(town, emptyHomes).filter(place => hasRoomFor(place.unit, makeup));
    if (!roomy.length) {
      return;
    }
    // like anyone looking for work, they take the best-paid open job (ties: the first listed)
    const employer = acceptableJobs.slice().sort((a, b) => b.wage - a.wage)[0];
    // the best quality for what it costs to live there (rent + bills), among units the new wage can afford
    const place = affordableHomes(town, roomy, employer.wage).sort(function (a, b) {
      return valueForMoney(town, b) - valueForMoney(town, a);
    })[0];
    const home = place.home;
    const newcomer = newHousehold(town, home.id, employer.id, 0, makeup, place.unit.index);
    pay(town, 'world', newcomer.id, migration.arriveCash, 'arrives');
    decide(town, newcomer, `Moved to ${placeName(home, place.unit)} from outside for a job at ${employer.name}`);
    log(town, `${newcomer.name} moves into ${home.name} for a job at ${employer.name}.`, 'good');
  }
}

// ----- Stockpiles at home (step 2c-4c; was pantry.js) -------------------------------------------------------------
// A household keeps the goods behaviour.jsonc stockpiling lists (groceries) at home, in its pantry, up to the pantry's
// cap (all those goods together). household.pantry is an inventory (inventory.js: whole units by good and quality,
// 'groceries|standard' → 6), the same kind of store as a business's stock. Each morning the planner's units of a
// stockpiled good come out of the pantry first (set aside: basket.setAside, an inventory of the same keys, counts for
// whoever it's set aside for at once), and at the rollover everything set aside is used up (groceries: cooked). What's
// missing is bought on a run by the household's shopper (errands.js), who also tops the stock up when it runs low: to
// the shopper's own stockpiling preference, in days of today's use (the days-of-cover rule, cover.js), which rises
// after a sell-out or a day someone at home went short of the good's need and eases back down on each calm day.
// Each person's preferences are person.stockpiles: good → {days, raisedDay} (raisedDay: the day it last rose, so it
// rises at most once a day and that day isn't calm).

/**
 * The most units a household can keep at home, all stockpiled goods together: its unit's pantry, from its home file
 * in config/buildings (0 with no home). Everything reads the pantry's cap through here.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} whole units
 */
export function pantryCap(town, household) {
  const unit = unitOf(town, household);
  if (!unit || sleepingRough(town, household)) {
    return 0;
  }
  return unit.pantry;
}

/**
 * How many units a household has at home, all goods and qualities together.
 *
 * @param {Household} household - the household
 * @returns {number} whole units
 */
export function pantryUnits(household) {
  return inventoryTotal(household.pantry);
}

/**
 * How many units of a good at home are not yet set aside for today's use.
 *
 * @param {Household} household - the household
 * @param {object|null} basket - today's basket (its setAside), or null
 * @param {string} good - e.g. 'groceries'
 * @returns {number} whole units
 */
export function pantryFree(household, basket, good) {
  let setAside = 0;
  if (basket && basket.setAside) {
    setAside = goodTotal(basket.setAside, good);
  }
  return goodTotal(household.pantry, good) - setAside;
}

/**
 * Sets units of a good aside for today's use from what's free in the pantry: the quality asked for first, then the
 * other qualities, best first. Nothing leaves the pantry until it's used up at the rollover.
 *
 * @param {Household} household - the household
 * @param {object} basket - today's basket (its setAside is added to)
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - the quality wanted
 * @param {number} units - how many units are wanted
 * @returns {Array<{quality: string|null, units: number}>} what was set aside, by quality (may come to fewer units)
 */
export function setAsideFromPantry(household, basket, good, quality, units) {
  if (!basket.setAside) {
    basket.setAside = {};
  }
  const options = { otherQualities: true, spokenFor: basket.setAside };
  const picked = pickUnits(household.pantry, good, quality, units, options);
  for (const part of picked) {
    addUnits(basket.setAside, good, part.quality, part.units);
  }
  return picked;
}

/**
 * Using up the day's stock, at the rollover: everything set aside today leaves the pantry (groceries: cooked); then
 * anything still over the cap is thrown away, the worst first.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} the units used up
 */
export function useUpSetAside(town, household) {
  const basket = household.basket;
  let usedUp = 0;
  if (basket && basket.setAside) {
    for (const key in basket.setAside) {
      const parts = stockKeyParts(key);
      usedUp += removeUnits(household.pantry, parts.good, parts.quality, basket.setAside[key]);
    }
    basket.setAside = {};
  }
  trimPantryToCap(town, household);
  return usedUp;
}

/**
 * Throws away what a pantry holds over its cap (after a move to a smaller home), the worst first, leaving what's set
 * aside for today.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} the units thrown away
 */
export function trimPantryToCap(town, household) {
  const basket = household.basket;
  let setAside = {};
  if (basket && basket.day === town.day && basket.setAside) {
    setAside = basket.setAside;
  }
  const thrownAway = trimToTotalCap(household.pantry, pantryCap(town, household), 'worstFirst', setAside);
  dropEmpty(household.pantry);
  return thrownAway;
}

/**
 * Today's use of a stockpiled good for its rules: the units planned today, never under its rule's leastUnitsADay.
 *
 * @param {string} good - e.g. 'groceries'
 * @param {number} plannedToday - the units of it planned today
 * @returns {number} units
 */
function dailyUseOf(good, plannedToday) {
  return Math.max(stockpileRuleOf(good).leastUnitsADay || 0, plannedToday);
}

/**
 * Whether a household's stock of a good is running low: what's free after today's use would be under the good's
 * restockBelowDays of today's use.
 *
 * @param {Household} household - the household
 * @param {object} basket - today's basket (its setAside)
 * @param {string} good - e.g. 'groceries'
 * @param {number} plannedToday - the units of it planned today
 * @returns {boolean} true if it's time to top it up
 */
export function stockRunningLow(household, basket, good, plannedToday) {
  const enoughFor = stockpileRuleOf(good).restockBelowDays * dailyUseOf(good, plannedToday);
  return pantryFree(household, basket, good) < enoughFor - 1e-9;
}

/**
 * How many units of a good a shopper wants free at home after today's use: their stockpiling preference × today's use,
 * in whole units, never past the pantry's cap (cover.js coverUnits).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Person|undefined} shopper - who does today's run (their own preference counts)
 * @param {string} good - e.g. 'groceries'
 * @param {number} plannedToday - the units of it planned today
 * @returns {number} whole units
 */
export function stockpileTarget(town, household, shopper, good, plannedToday) {
  const rule = stockpileRuleOf(good);
  let days = rule.preference.from;
  const preference = shopper && shopper.stockpiles ? shopper.stockpiles[good] : null;
  if (preference) {
    days = preference.days;
  }
  return Math.round(coverUnits(days, dailyUseOf(good, plannedToday), pantryCap(town, household)));
}

/**
 * How many more units of a good a run should bring home to reach the shopper's target (stockpileTarget), as there's
 * room for under the pantry's cap once anything else coming home is in.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {object} basket - today's basket (its setAside)
 * @param {string} good - e.g. 'groceries'
 * @param {number} target - the units wanted free after today's use
 * @param {number} comingHome - units already on their way home on runs (not yet in the pantry)
 * @returns {number} whole units (0 or less: none)
 */
export function stockpileRoom(town, household, basket, good, target, comingHome) {
  const roomUnderCap = pantryCap(town, household) - pantryUnits(household) - comingHome;
  return Math.min(roomUnderCap, unitsToReachCover(target, pantryFree(household, basket, good), 0));
}

/**
 * A new household's stock at home: for each stockpiled good, a share of its pantry's cap between the good's
 * start.shareFrom and .shareTo (fixed by the household's id, so not everyone shops on the same day), and at least its
 * people's start.atLeastTrait (a day of their portions), of start.quality. A town's households start stocked, as they
 * would be in a town that has been going a while: goods made at the pace they're used could never fill them.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household (with its members and home)
 * @returns {void}
 */
export function stockNewPantry(town, household) {
  const cap = pantryCap(town, household);
  const fraction = (hashText('pantry|' + household.id) % 1000) / 1000;
  household.pantry = {};
  for (const good of STOCKPILED_GOODS) {
    const start = stockpileRuleOf(good).start;
    let atLeast = 0;
    for (const personId of household.members) {
      const person = town.byId[personId];
      atLeast += (person && person.traits && person.traits[start.atLeastTrait]) || 0;
    }
    const share = Math.round(cap * (start.shareFrom + fraction * (start.shareTo - start.shareFrom)));
    const units = Math.min(cap, Math.max(atLeast, share));
    addUnits(household.pantry, good, start.quality, units);
  }
}

/**
 * A new person's stockpiling preferences, one for each stockpiled good: one draw a person (from their id and the
 * town's seed, not the town's random numbers, so adding it left every other draw as it was), the same share of each
 * good's range (someone who keeps a lot of one good keeps a lot of every good).
 *
 * @param {Town} town - the simulation state (its seed)
 * @param {string} personId - the person's id
 * @returns {Object<string, {days: number, raisedDay: number|null}>} by good
 */
export function drawStockpiles(town, personId) {
  const share = (hashText('stockpile|' + town.seed + '|' + personId) % 10000) / 10000;
  const stockpiles = {};
  for (const good of STOCKPILED_GOODS) {
    const days = coverDaysAt(stockpileRuleOf(good).preference, share);
    stockpiles[good] = { days, raisedDay: null };
  }
  return stockpiles;
}

/**
 * A person's stockpiling preference for a good rises (cover.js coverAfterShortage: by riseAfterShortage, never past
 * most), at most once a day: they found the shop sold out, or someone at home went short of the good's need. The day
 * is kept (once a day, and that day isn't calm).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {string} good - e.g. 'groceries'
 * @returns {boolean} true if it rose today (false if it already had, or is at the top)
 */
export function raiseStockpile(town, person, good) {
  if (!person || person.gone || !person.stockpiles || !person.stockpiles[good]) {
    return false;
  }
  const preference = person.stockpiles[good];
  if (preference.raisedDay === town.day) {
    return false;
  }
  preference.raisedDay = town.day;
  const before = preference.days;
  const after = coverAfterShortage(before, stockpileRuleOf(good).preference);
  if (after <= before + 1e-9) {
    return false;
  }
  preference.days = after;
  return true;
}

/**
 * When anyone in a household went short of a stockpiled good's need today (for whatever reason), each of its people's
 * preference for that good rises (raiseStockpile: at most once a day each).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Array<{person: string, need: string}>} wentWithout - who went without what today (shopping.wentWithout)
 * @returns {void}
 */
function raiseStockpilesAfterGoingShort(town, household, wentWithout) {
  for (const good of STOCKPILED_GOODS) {
    const rule = stockpileRuleOf(good);
    const short = (wentWithout || []).find(entry => entry.need === rule.need);
    if (!short) {
      continue;
    }
    for (const person of membersOf(town, household)) {
      raiseStockpile(town, person, good);
    }
  }
}

/**
 * At the end of a household's day, each of its people's preferences that didn't rise today (a calm day: the shop had
 * stock for them and nobody at home went short) eases back (cover.js coverAfterCalmDay: fallPerWeek ÷ 7, never below
 * from).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
export function easeStockpilesAfterCalmDay(town, household) {
  for (const person of membersOf(town, household)) {
    if (person.gone || !person.stockpiles) {
      continue;
    }
    for (const good in person.stockpiles) {
      const preference = person.stockpiles[good];
      if (preference.raisedDay === town.day) {
        continue;
      }
      preference.days = coverAfterCalmDay(preference.days, stockpileRuleOf(good).preference);
    }
  }
}

/**
 * Days as plain words, to one decimal place: "1 day", "2.5 days".
 *
 * @param {number} days - the days
 * @returns {string} the text
 */
export function daysText(days) {
  const rounded = Math.round(days * 10) / 10;
  if (rounded === 1) {
    return '1 day';
  }
  return `${rounded} days`;
}
