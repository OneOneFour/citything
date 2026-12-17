// households.js: Households: a day's needs and wellbeing, and their slow decisions (jobs, shops, homes, leaving town),
// plus newcomers. A household works at a business's production line: household.job is the line's id.

import { formatPrice } from './util.js';
import { SETTINGS, UTILITIES, qualityGoodLabel, qualityLabel, satisfaction } from './config.js';
import { newHousehold } from './town.js';
import { decide, freeHomes, isOpen, isOwner, log, occupants, rentals, staffOf, vacancies, wealth } from './queries.js';
import { categoryTotal, pay, withdraw } from './ledger.js';
import { appeal, choose } from './choice.js';
import { buyService } from './production.js';
import { takeShelter } from './homes.js';
import { WANTS, eat } from './food.js';
import { affordableWage } from './business.js';

// ----- A household's day: shelter, services, food, then wellbeing ----------------------------------

/**
 * A household's day: it keeps some cash in hand, takes shelter, buys one of each service and eats, then updates its
 * wellbeing. Each need is met by units × quality satisfaction (services, which have no quality, count fully).
 * Wellbeing is a smoothed average of the five basic needs, blended with a share of contentment (the other wants).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household living its day
 * @param {Object<string, number>} room - what each line selling to households can still serve today, by line id (eating uses it up)
 * @returns {void}
 */
export function householdDay(town, household, room) {
  const home = town.byId[household.home];
  const needs = {};
  // keep some cash in hand while there are savings in the bank
  if (household.cash < SETTINGS.savings.cashInHand) {
    withdraw(town, household, SETTINGS.savings.cashInHand - household.cash);
  }
  needs.shelter = takeShelter(town, household, home);
  for (const utility of UTILITIES) {
    const bought = buyService(town, household.id, utility, 1);
    needs[utility] = {
      units: bought.units,
      level: bought.units,
      price: bought.units > 0 ? bought.cost / bought.units : 0,
      localShare: bought.units > 0 ? bought.local / bought.units : 0,
    };
  }
  const wage = household.job ? town.byId[household.job].wage : 0;
  const dividends = categoryTotal(household.inByCategory, 'dividends');
  const rentIncome = categoryTotal(household.inByCategory, 'shelter');
  household.incomeEMA += (wage + dividends + rentIncome - household.incomeEMA) / SETTINGS.pricing.averagingDays;
  needs.food = eat(town, household, home, room);
  household.needs = needs;

  // basic wellbeing: the five basic needs (food = its portions, by quality); then a share of contentment (the other
  // wants)
  const basicLevels = [needs.shelter.level, needs.food.basic, ...UTILITIES.map(utility => needs[utility].level)];
  household.basicToday = basicLevels.reduce((total, level) => total + level, 0) / basicLevels.length;
  const contentmentShare = SETTINGS.wellbeing.contentmentShare;
  household.today = (1 - contentmentShare) * household.basicToday + contentmentShare * needs.food.contentment;
  household.wb += (household.today - household.wb) / SETTINGS.wellbeing.smoothingDays;
  household.contentment += (needs.food.contentment - household.contentment) / SETTINGS.wellbeing.smoothingDays;

  // how well each level of wants is met (smoothed), which gates the unlocking of the levels above
  // (only the always-on wants count: wanting Asian food shouldn't wait on drinking coffee)
  const byLevel = {};
  for (const want of needs.food.wants) {
    if (want.on && want.amount > 1e-9 && !WANTS[want.key].unlock) {
      if (!byLevel[want.level]) byLevel[want.level] = { filled: 0, count: 0 };
      const levelTotals = byLevel[want.level];
      levelTotals.filled += Math.min(1, want.n / want.amount);   // units had, whatever their quality
      levelTotals.count++;
    }
  }
  // level 0: shelter and services
  byLevel[0] = { filled: household.basicToday, count: 1 };
  for (const level in byLevel) {
    const fill = byLevel[level].filled / byLevel[level].count;
    const previous = household.levelFill[level] ?? fill;
    household.levelFill[level] = previous + (fill - previous) / SETTINGS.wellbeing.smoothingDays;
  }
}

/**
 * A household's daily cost of living: rent, one of each service and its cheapest diet cooked at home (as of yesterday).
 * Before it has eaten once, a stand-in of 40.
 *
 * @param {Household} household - the household
 * @returns {number} its daily cost of living, at least 1
 */
export function livingCost(household) {
  const budget = household.needs.food && household.needs.food.budget;
  if (budget) {
    return Math.max(1, budget.fixed + budget.basic);
  }
  return Math.max(1, 40);
}

/**
 * The daily chance an unemployed household leaves town: dailyChance when broke, falling as its savings cover more days
 * of living (never below minDailyChance), and higher if it's discontented.
 *
 * @param {Household} household - an out-of-work household
 * @returns {number} the chance of leaving today
 */
export function leaveChance(household) {
  const leaving = SETTINGS.migration.leaving;
  // a discontented household (contentment under 50%) is up to discontentBoost more likely to go
  const discontent = leaving.discontentBoost * Math.max(0, 0.5 - (household.contentment ?? 1)) / 0.5;
  const savingsCover = wealth(household) / (leaving.cushionDays * livingCost(household));
  return Math.max(leaving.minDailyChance, leaving.dailyChance * (1 - savingsCover)) * (1 + discontent);
}

/**
 * A household's slow decisions for the day: the unemployed look for work, a few reconsider where they shop, work and
 * live, and those out of work for a while may leave town.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household deciding
 * @returns {void}
 */
export function householdDecisions(town, household) {
  const rng = town.rng;
  const migration = SETTINGS.migration;

  // the unemployed take the best-paid open job (a production line with a vacancy)
  if (!household.job) {
    household.unempDays++;
    const openJobs = vacancies(town).sort((a, b) => b.wage - a.wage);
    if (openJobs.length && rng() < migration.jobFindChance) {
      // like anyone looking for work, they take the best-paid open job (ties: the first listed)
    const employer = openJobs.slice().sort((a, b) => b.wage - a.wage)[0];
      household.job = employer.id;
      household.jobSince = town.day;
      household.unempDays = 0;
      decide(town, household,
        `Started at ${employer.name}: the best-paid open job, $${employer.wage.toFixed(0)} a day`);
      log(town, `${household.name} starts work at ${employer.name}.`, 'good');
    }
  }

  // a few households a day reconsider where they shop, eat, work and live
  if (rng() < SETTINGS.choice.reconsiderShare) {
    reconsiderShops(town, household);
    reconsiderJob(town, household);
    reconsiderHome(town, household);
  }

  // out of work for a while: each day a chance to leave town (taking any cash and leaving any debt), higher the less
  // of a cushion their savings give them. Owners (of an open business, or of homes they rent out) live off that and
  // stay.
  const outOfWork = !household.job && !isOwner(town, household);
  if (outOfWork && household.unempDays > migration.leaving.graceDays && rng() < leaveChance(household)) {
    household.gone = true;
    if (household.cash > 0) {
      pay(town, household.id, 'world', household.cash, 'leaves');
    } else {
      pay(town, 'world', household.id, -household.cash, 'debt written off');
    }
    const savingsDays = Math.round(wealth(household) / livingCost(household));
    decide(town, household,
      `Left town: out of work for ${household.unempDays} days, with ${savingsDays} days of savings`);
    log(town, `${household.name} leaves town to look for work elsewhere.`, 'bad');
    for (const node of town.nodes) {
      if (node.owner === household.id) node.owner = 'world';
      if (node.landlord === household.id) node.landlord = 'world';
    }
  }
}

/**
 * Switch usual place (per kind, quality and cuisine of food) when another is more appealing by more than the switching
 * cost.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household reconsidering
 * @returns {void}
 */
export function reconsiderShops(town, household) {
  for (const key in household.usual) {
    const [good, quality, cuisine] = key.split(':');
    const current = town.byId[household.usual[key]];
    if (!isOpen(current)) continue;
    const next = choose(town, household, good, quality, current, cuisine || null);
    if (!next || next === current) continue;
    let why;
    if ((household.away[key] || 0) > 0.2) {
      why = `${current.name} was often too busy`;
    } else if (next.price < current.price * 0.97) {
      why = `cheaper (${formatPrice(next.price)} against ${formatPrice(current.price)})`;
    } else {
      why = 'they like it better';
    }
    decide(town, household,
      `Switched from ${current.name} to ${next.name} for ${qualityGoodLabel(quality, good)}: ${why}`);
    household.usual[key] = next.id;
    household.away[key] = 0;
  }
}

/**
 * Take an open job (at another production line) that pays enough more (by betterJobPremium). The employer (the line
 * they work at) counter-offers if it can pay everyone it employs or wants to the new wage and still make money, unless
 * it has just cut wages.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household reconsidering its job
 * @param {boolean} [justCut] - true when its employer has just cut wages (so it won't counter-offer)
 * @returns {void}
 */
export function reconsiderJob(town, household, justCut) {
  if (!household.job) return;
  const currentWage = town.byId[household.job].wage;
  const better = vacancies(town)
    .filter(line => line.wage >= (1 + SETTINGS.migration.betterJobPremium) * currentWage)
    .sort((a, b) => b.wage - a.wage)[0];
  if (!better) return;

  // the employer counter-offers if it can pay everyone it employs or wants to the new wage and still make money
  const employer = town.byId[household.job];
  const staff = Math.max(staffOf(town, employer).length, employer.wanted);
  const raise = (better.wage - employer.wage) * staff;
  if (!justCut && employer.profitEMA - raise >= 0 && better.wage <= affordableWage(town, employer)) {
    employer.wage = better.wage;
    decide(town, employer,
      `Matched ${household.name}'s offer from ${better.name}: wage now $${employer.wage.toFixed(0)}`);
    decide(town, household, `Stayed at ${employer.name}, which matched ${better.name}'s $${better.wage.toFixed(0)}`);
    return;
  }
  decide(town, household,
    `Left ${employer.name} for ${better.name}: $${better.wage.toFixed(0)} a day instead of $${currentWage.toFixed(0)}`);
  decide(town, employer, `${household.name} left for better pay at ${better.name}`);
  household.job = better.id;
  household.jobSince = town.day;
}

/**
 * Renters use the same appeal rule as for shops, with a bigger cost to move. A full home they would have preferred
 * counts as unmet demand, which lets its rent rise.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household reconsidering its home
 * @returns {void}
 */
export function reconsiderHome(town, household) {
  const home = town.byId[household.home];
  if (home.tenure !== 'rent') return;

  /**
   * How appealing a home is to this household, by its price, quality and the household's taste for it.
   *
   * @param {Home} candidate - a home
   * @returns {number} its appeal (higher is better)
   */
  function appealOf(candidate) {
    return appeal(town, household, candidate, satisfaction(candidate.quality), 0);
  }

  const best = freeHomes(town)
    .filter(other => other !== home)
    .sort((a, b) => appealOf(b) - appealOf(a))[0];
  const fullRentals = rentals(town).filter(other => other !== home && occupants(town, other) >= other.cap);
  for (const fullHome of fullRentals) {
    if (appealOf(fullHome) > appealOf(home) + SETTINGS.choice.moveCost) {
      fullHome.unmetT = (fullHome.unmetT || 0) + 1;
    }
  }
  if (best && appealOf(best) > appealOf(home) + SETTINGS.choice.moveCost) {
    const newPlace = `${qualityLabel(best.quality)} at ${formatPrice(best.price)} a night`;
    const oldPlace = `${qualityLabel(home.quality)} at ${formatPrice(home.price)}`;
    decide(town, household, `Moved from ${home.name} to ${best.name}: ${newPlace}, against ${oldPlace}`);
    decide(town, home, `${household.name} moved out to ${best.name}`);
    household.home = best.id;
  }
}

/**
 * Newcomers: jobs pull people in, at most one a day, into the free home with the best quality for its price. If every
 * home is full while there are jobs, landlords see that as unmet demand.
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

  // each open job has its own chance a day of drawing someone in (one newcomer a day at most)
  const jobCount = openJobs.reduce((total, line) => total + line.wanted - staffOf(town, line).length, 0);
  if (openJobs.length && emptyHomes.length && town.rng() < 1 - Math.pow(1 - migration.arriveChance, jobCount)) {
    const home = emptyHomes.sort((a, b) => satisfaction(b.quality) / b.price - satisfaction(a.quality) / a.price)[0];
    // like anyone looking for work, they take the best-paid open job (ties: the first listed)
    const employer = openJobs.slice().sort((a, b) => b.wage - a.wage)[0];
    const newcomer = newHousehold(town, home.id, employer.id, 0);
    pay(town, 'world', newcomer.id, migration.arriveCash, 'arrives');
    newcomer.jobSince = town.day;
    decide(town, newcomer, `Moved to ${home.name} from outside for a job at ${employer.name}`);
    log(town, `${newcomer.name} moves into ${home.name} for a job at ${employer.name}.`, 'good');
  }
}
