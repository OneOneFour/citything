// households.js: A household's decisions (jobs, shops, homes, leaving town) and newcomers. A household is one or two
// people; each person may work at a business's production line (person.job is the line's id), and the household's
// income is its members' wages. Decisions about a person's job are written to their household's decision log, under
// the person's name. The household's review (household-review.js) calls these in order, once a round.

import { dropHouseholdUtilities } from './grid-till.js';
import { writePeopleRows } from './trip-table.js';
import { formatPrice } from '../core/util.js';
import { HOMES, SETTINGS, qualityGoodLabel, qualityLabel, satisfaction } from '../core/config.js';
import { hasRoomFor } from './needs.js';
import { drawHouseholdMakeup, newHousehold } from '../town.js';
import {
  OPTIONS_LOOKED_AT, businesses, decide, freeHomes, hasWork, householdOf, isOpen, isOwner, log, membersOf, occupants, placeName, rentals,
  openJobCount, outOfWorkCount, residences, sampleOf, unitOf, unitRent, vacancies, wealth,
} from '../core/queries.js';
import { pay } from '../core/ledger.js';
import { appeal, choose } from './choice.js';
import { affordableHomes, distinctPlaces, homeCostARound, roomyPlaces } from './homes.js';
import { removePeopleRows } from './trip-table.js';
import { tripFeel, tripMinutes } from './travel.js';
import { chanceThisBuildPass, chanceThisCheckIn, checkInsIn, checkInsPerDay, dayShare } from '../core/time.js';

// --- the cost of living, and leaving town

/**
 * A household's cost of living a round: rent, its utilities and the cheapest way to meet its must-meet wants (as of
 * its last review). Before it has shopped once, a stand-in of 40.
 *
 * @param {Household} household - the household
 * @returns {number} its cost of living a round, at least 1
 */
export function livingCost(household) {
  const budget = household.shopping && household.shopping.budget;
  if (budget) {
    // rent and bills are a day's; the must-meet shopping was for one check-in
    return Math.max(1, budget.fixed + budget.basic / dayShare());
  }
  return 40;
}

/**
 * The chance at a check-in that an out-of-work household leaves town: the check-in's share of migration.leaving
 * chancePerDay × (savings shortfall)^power, where the shortfall is 1 − savings ÷ (cushionDays of living), never less
 * than minChancePerDay, and higher if it's discontented. So it stays small while savings last and rises quickly as they
 * run out.
 *
 * @param {Household} household - an out-of-work household
 * @returns {number} the chance of leaving at this check-in
 */
export function leaveChance(household) {
  const leaving = SETTINGS.migration.leaving;
  // a discontented household (contentment under 50%) is up to discontentBoost more likely to go
  const discontent = leaving.discontentBoost * Math.max(0, 0.5 - (household.contentment ?? 1)) / 0.5;
  const savingsCover = wealth(household) / (leaving.cushionDays * livingCost(household));
  const shortfall = Math.min(1, Math.max(0, 1 - savingsCover));
  const chancePerDay = Math.max(leaving.minChancePerDay, leaving.chancePerDay * Math.pow(shortfall, leaving.power));
  return Math.min(1, chanceThisCheckIn(chancePerDay) * (1 + discontent));
}

/**
 * Whether a household is still in its first migration.leaving.settleHours in town. It never leaves in them (owner, 24
 * Dec 2026: "a new person should never leave on their first day"), unless its home is demolished and it has nowhere to
 * go.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if it has just come
 */
export function justArrived(town, household) {
  return town.round - household.since < checkInsIn(SETTINGS.migration.leaving.settleHours);
}

/**
 * How many open jobs are left for people from outside: the jobs open beyond the people in town looking for work, who
 * come first (stage 5b).
 *
 * @param {Town} town - the simulation state
 * @returns {number} jobs, at least 0
 */
export function jobsForNewcomers(town) {
  return Math.max(0, openJobCount(town) - outOfWorkCount(town));
}

/**
 * Whether a household may leave town for want of work this round: nobody in it has a job, it owns nothing that keeps
 * it (an open business, homes it rents out), it has been out of work for more than graceRounds, and the round's chance
 * (leaveChance) comes up. If so it leaves.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if it left
 */
export function maybeLeaveForWork(town, household) {
  const leaving = SETTINGS.migration.leaving;
  const outOfWork = !hasWork(town, household) && !isOwner(town, household);
  if (!outOfWork || justArrived(town, household) || household.unempRounds <= checkInsIn(leaving.graceHours)) {
    return false;
  }
  if (town.rng() >= leaveChance(household)) {
    return false;
  }
  const savingsDays = Math.round(wealth(household) / livingCost(household));
  const hoursOut = Math.round(household.unempRounds * 24 / checkInsPerDay());
  const outFor = hoursOut >= 48 ? `${Math.round(hoursOut / 24)} days` : `${hoursOut} hours`;
  leaveTown(town, household, `out of work for ${outFor}, with ${savingsDays} days of savings`,
    'to look for work elsewhere');
  return true;
}

/**
 * A household leaves town: its people go too, it takes its cash (or the outside world writes off its debt), anything
 * it owned passes to the outside world, and its rows of the trip table go.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household leaving
 * @param {string} why - the reason, for its decision log ("Left town: ...")
 * @param {string} [logWhy] - the reason for the town's news ("... leaves town to look for work elsewhere.")
 * @returns {void}
 */
export function leaveTown(town, household, why, logWhy) {
  const members = membersOf(town, household);
  for (const person of members) {
    person.job = null;
    person.gone = true;
  }
  // its power and water load comes off its grid (what the till held for its hours to come goes to the fund: stage 3i)
  dropHouseholdUtilities(town, household);
  household.gone = true;
  if (household.cash > 0) {
    pay(town, household.id, 'world', household.cash, 'leaves');
  } else if (household.cash < 0) {
    pay(town, 'world', household.id, -household.cash, 'debt written off');
  }
  decide(town, household, `Left town: ${why}`);
  let newsWhy = '';
  if (logWhy) {
    newsWhy = ' ' + logWhy;
  }
  log(town, `${household.name} leaves town${newsWhy}.`, 'bad');
  // what it owned passes to the outside world (leaving is rare, so looking through the buildings is fine)
  for (const business of businesses(town)) {
    if (business.owner === household.id) business.owner = 'world';
  }
  for (const home of residences(town)) {
    if (home.landlord === household.id) {
      home.landlord = 'world';
      // a home its owner lived in is let from now on
      if (home.tenure !== 'rent') {
        home.tenure = 'rent';
        home.profile.markup = HOMES.markupFlat;
      }
    }
  }
  removePeopleRows(town, household);
}

// --- jobs

/**
 * A person out of work looks for a job: with jobFindChancePerDay (its share at each check-in), they take the best of
 * the open jobs they look at (up to OPTIONS_LOOKED_AT) by pay and the trip there (jobValue; ties: the first listed).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person looking for work
 * @returns {boolean} true if they took a job
 */
export function lookForWork(town, person) {
  const openJobs = jobsLookedAt(town, person);
  if (!openJobs.length || town.rng() >= chanceThisCheckIn(SETTINGS.migration.jobFindChancePerDay)) {
    return false;
  }
  const employer = bestJob(town, householdOf(town, person), openJobs);
  if (!employer) {
    return false;
  }
  takeJob(town, person, employer,
    `${person.name} started at ${employer.name}: the best open job for pay and the trip, $${employer.wage.toFixed(0)} a day`);
  return true;
}

/**
 * The open jobs a person looks at: up to OPTIONS_LOOKED_AT of the town's open jobs (all of them in a small town).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person looking
 * @returns {Array<ProductionLine>} lines with open jobs
 */
function jobsLookedAt(town, person) {
  return sampleOf(vacancies(town), OPTIONS_LOOKED_AT, person.id + '|' + town.round);
}

/**
 * The best-paid of some lines (ties: the one listed first).
 *
 * @param {Array<ProductionLine>} lines - lines with open jobs
 * @returns {ProductionLine} the best-paid
 */
export function bestPaid(lines) {
  let best = lines[0];
  for (const line of lines) {
    if (line.wage > best.wage) {
      best = line;
    }
  }
  return best;
}

/**
 * What a job is worth to a household: its wage, counting for less the worse the trip there feels (stage 5: choosing):
 * wage × (1 − travel.commuteWeight × (1 − tripFeel)). A household with no home yet (a newcomer) looks at the wage
 * alone.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {ProductionLine} line - a line with a job
 * @returns {number} the job's worth, in dollars a day
 */
export function jobValue(town, household, line) {
  if (!household || !household.home) {
    return line.wage;
  }
  const feel = tripFeel(town, household, line.business.id);
  return line.wage * (1 - SETTINGS.travel.commuteWeight * (1 - feel));
}

/**
 * The best of some jobs for a household by jobValue, leaving out any it can't get to (ties: the one listed first).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Array<ProductionLine>} lines - lines with open jobs
 * @returns {ProductionLine|null} the best, or null if none can be reached
 */
export function bestJob(town, household, lines) {
  let best = null;
  let bestValue = -Infinity;
  for (const line of lines) {
    if (household && household.home && !Number.isFinite(tripMinutes(town, household, line.business.id))) continue;
    const value = jobValue(town, household, line);
    if (value > bestValue) {
      best = line;
      bestValue = value;
    }
  }
  return best;
}

/**
 * A person takes a job on a production line: their decision is written to their household's log (with its reason)
 * and the town's.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {ProductionLine} line - the line hiring them
 * @param {string} text - the decision and its reason, for their household's log
 * @returns {void}
 */
export function takeJob(town, person, line, text) {
  person.job = line.id;
  person.jobSince = town.round;
  person.roundsLooking = 0;
  person.commuteMinutes = undefined;
  decide(town, householdOf(town, person), text);
  log(town, `${person.name} starts work at ${line.name}.`, 'good');
}

/**
 * A person with a job takes an open job at another line (of those they look at) worth enough more (by
 * betterJobPremium), by pay and the trip there (jobValue).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person reconsidering their job
 * @returns {void}
 */
export function reconsiderJob(town, person) {
  if (!person.job) return;
  const household = householdOf(town, person);
  const employer = town.byId[person.job];
  const now = jobValue(town, household, employer);
  const better = jobsLookedAt(town, person)
    .filter(line => jobValue(town, household, line) >= (1 + SETTINGS.migration.betterJobPremium) * now);
  if (!better.length) return;
  const next = bestJob(town, household, better);
  if (!next) return;
  decide(town, household,
    `${person.name} left ${employer.name} for ${next.name}: $${next.wage.toFixed(0)} a day instead of ` +
    `$${employer.wage.toFixed(0)}`);
  decide(town, employer, `${person.name} left for better pay at ${next.name}`);
  person.job = next.id;
  person.jobSince = town.round;
  person.commuteMinutes = undefined;
}

// --- shops

/**
 * Switch usual place (per kind of good: its quality and the properties its maker added) when another is more
 * appealing by more than the switching cost.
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
    } else if (tripFeel(town, household, current.business.id) < 0.5) {
      why = `the trip to ${current.name} is long`;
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

// --- homes

/**
 * How appealing a place (a unit of a building) is to a household: the appeal rule with its cost a round (rent +
 * bills), its quality now and the household's taste for the building.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {HomePlace} place - a building and one of its units
 * @returns {number} its appeal (higher is better)
 */
export function placeAppeal(town, household, place) {
  const cost = homeCostARound(town, place.home, place.unit);
  return appeal(town, household, place.home, satisfaction(place.home.quality), 0, cost);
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
 * The most appealing of some places for a household (ties: the first listed).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Array<HomePlace>} places - the places
 * @returns {HomePlace|null} the best, or null if there are none
 */
function mostAppealing(town, household, places) {
  let best = null;
  let bestAppeal = -Infinity;
  for (const place of places) {
    const placeAppealNow = placeAppeal(town, household, place);
    if (placeAppealNow > bestAppeal) {
      bestAppeal = placeAppealNow;
      best = place;
    }
  }
  return best;
}

/**
 * A household moves to another home (a unit of a building); the decision is written to its log and its old home's.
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
  // out of its unit first, so it is never indexed in someone else's unit on the way (which would make the town rebuild
  // its index of who lives where)
  household.unit = null;
  household.home = place.home.id;
  household.unit = place.unit.index;
  // its travel figures were from the old home: start again from the free-flow estimate
  household.tripMinutes = undefined;
  for (const personId of household.members) {
    town.byId[personId].commuteMinutes = undefined;
  }
}

/**
 * Renters use the same appeal rule as for shops, with a bigger cost to move, among empty units in other buildings
 * with enough bedrooms for them that they can afford. A unit's cost is its rent plus its power and water, so a cheap
 * rent with big bills is no bargain. A full building they would have preferred counts as unmet demand, which lets its
 * rent rise.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household reconsidering its home
 * @returns {void}
 */
export function reconsiderHome(town, household) {
  const home = town.byId[household.home];
  if (home.tenure !== 'rent') return;
  const here = placeOf(town, household);
  const hereAppeal = placeAppeal(town, household, here);
  const roomy = roomyPlaces(town, freeHomes(town), household, home);
  const best = mostAppealing(town, household, affordableHomes(town, roomy, household.incomeEMA));
  for (const fullHome of sampleOf(rentals(town), OPTIONS_LOOKED_AT, household.id + '|' + town.round)) {
    if (fullHome === home || occupants(town, fullHome) < fullHome.cap) {
      continue;
    }
    const withRoom = fullHome.units.filter(unit => hasRoomFor(unit, household.makeup));
    if (!withRoom.length) {
      continue;
    }
    const appeals = distinctPlaces(fullHome, withRoom).map(place => placeAppeal(town, household, place));
    if (Math.max(...appeals) > hereAppeal + SETTINGS.choice.moveCost) {
      fullHome.unmetT = (fullHome.unmetT || 0) + 1;
    }
  }
  if (best && placeAppeal(town, household, best) > hereAppeal + SETTINGS.choice.moveCost) {
    const newPlace = `${qualityLabel(best.home.quality)} at ${formatPrice(unitRent(best.home, best.unit))} a day`;
    const oldPlace = `${qualityLabel(home.quality)} at ${formatPrice(unitRent(home, here.unit))}`;
    moveHome(town, household, best,
      `Moved from ${placeName(home, here.unit)} to ${placeName(best.home, best.unit)}: ${newPlace}, against ${oldPlace}`,
      `${household.name} moved out to ${best.home.name}`);
  }
}

/**
 * Whether a household can't afford where it lives: a renter whose unit costs more a round (rent + bills) than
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
  return homeCostARound(town, home, unitOf(town, household)) > SETTINGS.choice.homeCostShareMax * household.incomeEMA;
}

/**
 * A renter whose home costs more than it can afford moves without weighing the cost of moving, to the most appealing
 * empty unit it can afford that is cheaper to live in than where it is.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {boolean} true if it moved
 */
export function leaveUnaffordableHome(town, household) {
  if (!cannotAffordHome(town, household)) {
    return false;
  }
  const home = town.byId[household.home];
  const here = placeOf(town, household);
  const costHere = homeCostARound(town, home, here.unit);
  const roomy = roomyPlaces(town, freeHomes(town), household, home);
  const cheaper = affordableHomes(town, roomy, household.incomeEMA)
    .filter(place => homeCostARound(town, place.home, place.unit) < costHere);
  const best = mostAppealing(town, household, cheaper);
  if (!best) {
    return false;
  }
  moveHome(town, household, best,
    `Moved from ${placeName(home, here.unit)} to ${placeName(best.home, best.unit)}: couldn't afford it ` +
    `(${formatPrice(costHere)} a day with bills), now ${formatPrice(homeCostARound(town, best.home, best.unit))}`,
    `${household.name} moved out to ${best.home.name}: couldn't afford it`);
  return true;
}

/**
 * A household that can't stay where it is (it couldn't pay the rent, or its home was demolished) moves to the
 * cheapest empty home with room for it that it can pay a round's rent for, or leaves town if there is none. There is
 * no debt for rent and nobody sleeps rough.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} why - why it has to go, in plain words ("couldn't pay the rent")
 * @returns {boolean} true if it moved (false: it left town)
 */
export function rehouseOrLeave(town, household, why) {
  const home = town.byId[household.home];
  const roomy = roomyPlaces(town, freeHomes(town), household, home);
  let best = null;
  let bestCost = Infinity;
  for (const place of roomy) {
    const rent = place.home.tenure === 'rent' ? unitRent(place.home, place.unit) : 0;
    const cost = homeCostARound(town, place.home, place.unit);
    if (rent <= household.cash && cost < bestCost) {
      best = place;
      bestCost = cost;
    }
  }
  if (best) {
    moveHome(town, household, best,
      `Moved to ${placeName(best.home, best.unit)}: ${why} (${formatPrice(bestCost)} a day with bills)`,
      `${household.name} moved out: ${why}`);
    return true;
  }
  leaveTown(town, household, `${why}, and no home in town they could afford had room`, 'with nowhere to live');
  return false;
}

/**
 * A place's quality for what it costs to live there: its satisfaction ÷ its cost a round (rent + bills).
 *
 * @param {Town} town - the simulation state
 * @param {HomePlace} place - a building and one of its units
 * @returns {number} satisfaction a dollar a round (higher is better value)
 */
export function valueForMoney(town, place) {
  return satisfaction(place.home.quality) / homeCostARound(town, place.home, place.unit);
}

// --- newcomers

/**
 * Newcomers: jobs pull people in (a single or a couple, drawn from the mix), only when there is a free home and more
 * open jobs than people in town looking for one (jobsForNewcomers). Each of those jobs has arriveChancePerDay of drawing one in (its share at
 * each building pass: round.js), up to mostPerPass newcomers at a pass. It moves
 * into the empty unit with enough bedrooms and the best quality for what it costs (rent + bills), among those its new
 * wage can afford; one adult takes the best-paid open job, a second looks for work like anyone else. If every home is
 * full while there are jobs, landlords see that as unmet demand.
 *
 * @param {Town} town - the simulation state
 * @returns {Household|null} the newcomer, if one came
 */
export function arrivals(town) {
  // jobs open and every rented home full: landlords see it as fullHomesUnmet nights a day of unmet demand, this pass's
  // share of it, once a pass however many newcomers would have tried (stage 3b: it was added in full at every try)
  if (vacancies(town).length && !freeHomes(town).length) {
    const share = dayShare() / SETTINGS.time.buildPassesPerCheckIn;
    for (const rental of rentals(town)) {
      rental.unmetT = (rental.unmetT || 0) + SETTINGS.migration.fullHomesUnmet * share;
    }
  }
  let last = null;
  for (let tries = 0; tries < SETTINGS.migration.mostPerPass; tries++) {
    const newcomer = arriveOne(town);
    if (!newcomer) {
      break;
    }
    last = newcomer;
  }
  return last;
}

/**
 * One try at a newcomer arriving (see arrivals).
 *
 * @param {Town} town - the simulation state
 * @returns {Household|null} the newcomer, if one came
 */
function arriveOne(town) {
  const migration = SETTINGS.migration;
  const openJobs = vacancies(town);
  if (!openJobs.length) {
    return null;
  }
  const emptyHomes = freeHomes(town);
  if (!emptyHomes.length) {
    return null;
  }
  const jobCount = jobsForNewcomers(town);
  if (town.rng() >= 1 - Math.pow(1 - chanceThisBuildPass(migration.arriveChancePerDay), jobCount)) {
    return null;
  }
  const makeup = drawHouseholdMakeup(town);
  const roomy = roomyPlaces(town, emptyHomes, { makeup }, null);
  if (!roomy.length) {
    return null;
  }
  const employer = bestPaid(openJobs);
  let place = null;
  let bestValue = -Infinity;
  for (const candidate of affordableHomes(town, roomy, employer.wage)) {
    const value = valueForMoney(town, candidate);
    if (value > bestValue) {
      bestValue = value;
      place = candidate;
    }
  }
  const home = place.home;
  const newcomer = newHousehold(town, home.id, employer.id, 0, makeup, place.unit.index);
  pay(town, 'world', newcomer.id, migration.arriveCash, 'arrives');
  // their home and work in the trip table now, so their first street day has its commute
  writePeopleRows(town, newcomer, []);
  decide(town, newcomer, `Moved to ${placeName(home, place.unit)} from outside for a job at ${employer.name}`);
  log(town, `${newcomer.name} moves into ${home.name} for a job at ${employer.name}.`, 'good');
  return newcomer;
}
