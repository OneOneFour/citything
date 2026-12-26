// household-review.js: A household's review, at each check-in (a round: round.js). In order:
//   1. fold its travel messages into its smoothed travel minutes (travel.js);
//   2. collect the check-in's share of each working member's daily wage from their employer (whose cash may go below
//      zero);
//   3. pay the check-in's share of the rent (or it moves or leaves: never a debt);
//   4. work out what is due now, in whole units (core/time.js: the due rule turns each daily want into whole units at
//      particular check-ins);
//   5. settle power and water for the hours since its last review and pay ahead for the coming check-in (stage 3i:
//      grid-till.js), then plan and buy everything else from shops in town (shopping.js);
//   6. score needs over the last day (units due and had), then wellbeing and contentment (long trips lower contentment
//      a little);
//   7. decide: look for work or a better job, move home, leave town; at the day's last check-in, write its people's rows
//      of the trip table from the day's purchases.

import { householdUtilities } from './grid-till.js';
import { SETTINGS } from '../core/config.js';
import { NEEDS, NEED_BY_KEY, homeNeedAmounts, needPoints, scoreMetNeed, wellbeingParts } from './needs.js';
import { hasWork, isOpen, membersOf, unitOf } from '../core/queries.js';
import { movingAverage, pay, ship, updateAverages, withdraw } from '../core/ledger.js';
import { takeShelter } from './homes.js';
import { householdScore, shopForRound } from './shopping.js';
import {
  leaveUnaffordableHome, lookForWork, maybeLeaveForWork, reconsiderHome, reconsiderJob, reconsiderShops,
  justArrived, rehouseOrLeave,
} from './households.js';
import { tallyMissed } from './goods.js';
import { canReachWork, foldTravelMessages, tripFeel } from './travel.js';
import { updateHomeAndWork, writePeopleRows } from './trip-table.js';
import { averagingCheckIns } from '../core/ledger.js';
import { chanceThisCheckIn, checkInOfDay, checkInsInDays, checkInsPerDay, dayShare } from '../core/time.js';

/**
 * A household's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
export function reviewHousehold(town, household) {
  // 1. the round just ended folds into its averages; travel messages into its travel minutes
  updateAverages(town, household);
  foldTravelMessages(town, household);

  // 2. wages
  collectWages(town, household);
  if (household.cash < SETTINGS.savings.cashInHand) {
    withdraw(town, household, SETTINGS.savings.cashInHand - household.cash);
  }

  // 3. rent
  let home = town.byId[household.home];
  let shelter = takeShelter(town, household, home);
  // (one that has just arrived stays its first day whatever happens, and owes nothing for it)
  if (!shelter.paid && !justArrived(town, household)) {
    const moved = rehouseOrLeave(town, household, "couldn't pay the rent");
    if (!moved) {
      return;
    }
    home = town.byId[household.home];
    shelter = takeShelter(town, household, home);
  }

  // 4 and 5. wants, utilities and shopping. The home's needs are a day's: at this check-in, shelter is its share of a
  // day; power and water count what it drew over the hours since its last review (its grid's satisfaction each hour),
  // and it pays ahead for the coming check-in (grid-till.js)
  const dayAmounts = homeNeedAmounts(home, unitOf(town, household));
  const amounts = {};
  const met = {};
  const utilities = [];
  const utilityNeeds = [];
  for (const need of NEEDS) {
    if (need.buying === 'home') {
      amounts[need.key] = dayAmounts[need.key] * dayShare();
      met[need.key] = { units: shelter.units, level: shelter.level };
    } else if (need.buying === 'utility') {
      utilityNeeds.push(need);
      utilities.push({ good: need.goods[0], amount: dayAmounts[need.key] });
    }
  }
  const drawn = householdUtilities(town, household, dayAmounts, utilityNeeds);
  for (const need of utilityNeeds) {
    amounts[need.key] = drawn[need.key].wanted;
    met[need.key] = { units: drawn[need.key].drew, level: drawn[need.key].drew };
  }
  household.needs = met;
  const shopping = shopForRound(town, household, home, utilities);
  household.shopping = shopping;

  // 6. needs, wellbeing and contentment
  scoreRound(town, household, amounts, met, shopping);

  // savings: big savings go to the bank out of town
  const savings = SETTINGS.savings;
  if (household.cash > savings.bankAbove) {
    const share = chanceThisCheckIn(savings.bankSharePerDay);
    const banked = pay(town, household.id, 'world', (household.cash - savings.bankAbove) * share, 'savings');
    household.bank = (household.bank || 0) + banked;
  }

  // 7. decisions
  decide(town, household);
  if (household.gone) {
    return;
  }
  // the trip table's rows are the day's visits: written at the day's last check-in (or the first time, from what
  // it bought so far), so the street day after shows what the household bought in the day just gone
  if (!household.dayPurchases) {
    household.dayPurchases = [];
  }
  for (const purchase of shopping.bought) {
    household.dayPurchases.push(purchase);
  }
  const lastOfDay = checkInOfDay(town.round) === checkInsPerDay() - 1;
  const noRowsYet = !town.tripTable.people[household.members[0]];
  if (lastOfDay || noRowsYet) {
    writePeopleRows(town, household, household.dayPurchases);
  } else {
    updateHomeAndWork(town, household);
  }
  if (lastOfDay) {
    household.dayPurchases = [];
  }
}

/**
 * Collects the check-in's share of each working member's daily wage from their employer's till (the employer's cash
 * may go below zero), and folds it into the household's income average, a day's worth. Each worker's labour is
 * recorded as shipped to their line (their share of a worker-day; none if they can't get to work), for the Economy graph.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} the wages collected
 */
export function collectWages(town, household) {
  let wages = 0;
  for (const person of membersOf(town, household)) {
    if (!person.job) {
      continue;
    }
    const line = town.byId[person.job];
    // a transformer's operators hold town jobs; it is no business, so it is never "open"
    if (!isOpen(line) && line.business.kind !== 'civic') {
      continue;
    }
    wages += pay(town, line.id, household.id, line.wage * dayShare(), 'wages');
    ship(town, household.id, line.id, 'labour', canReachWork(town, person) ? dayShare() : 0, null);
  }
  household.wagesT = wages;
  const rounds = Math.min(averagingCheckIns(), (household.roundsHere || 0) + 1);
  household.roundsHere = (household.roundsHere || 0) + 1;
  // income a day
  household.incomeEMA = movingAverage(household.incomeEMA || 0, wages / dayShare(), rounds);
  return wages;
}

/**
 * Scores the round: the home's needs once (everyone living there shares them), each person's own needs from the
 * shopping, then each person's wellbeing: a smoothed blend of their basic needs and a share of their contentment (their
 * other wants, and a share for how their household's trips feel: tripFeel over the places it bought from this round).
 * The household's figures are its people's means; how well each level of needs is met is smoothed, for unlocks.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {Object<string, number>} amounts - its home's needs' amounts for the round
 * @param {Object<string, {units: number, level: number}>} met - what the home and utilities gave it
 * @param {object} shopping - the round's shopping (shopForRound)
 * @returns {void}
 */
function scoreRound(town, household, amounts, met, shopping) {
  const homeScores = {};
  for (const need of NEEDS) {
    if (need.buying !== 'shop') {
      homeScores[need.key] = scoreMetNeed(need, amounts[need.key], met[need.key]);
    }
  }
  const rowsByPerson = {};
  tallyMissed(town, shopping.wants);
  for (const row of shopping.wants) {
    if (!rowsByPerson[row.person]) {
      rowsByPerson[row.person] = {};
    }
    rowsByPerson[row.person][row.key] = row;
  }

  // how the household's trips feel: over the places it bought from this round (1 if it went nowhere)
  const places = [...new Set(shopping.bought.map(purchase => town.byId[purchase.id].business.id))];
  let travelFeel = 1;
  if (places.length) {
    let total = 0;
    for (const place of places) {
      total += tripFeel(town, household, place);
    }
    travelFeel = total / places.length;
  }
  household.travelFeel = travelFeel;

  const members = membersOf(town, household).filter(person => rowsByPerson[person.id]);
  const contentmentShare = SETTINGS.wellbeing.contentmentShare;
  const smoothing = checkInsInDays(SETTINGS.wellbeing.smoothingDays);
  const travelShare = SETTINGS.travel.contentmentShare;
  const dayRowsByPerson = {};
  for (const person of members) {
    const scoredNow = NEEDS.map(function (need) {
      if (need.buying === 'shop') {
        return rowsByPerson[person.id][need.key];
      }
      return homeScores[need.key];
    });
    // each need judged over the last day: its units due and had at each check-in, averaged over a day's check-ins
    const scored = scoredNow.map(entry => overTheDay(person, entry));
    dayRowsByPerson[person.id] = {};
    for (const entry of scored) {
      dayRowsByPerson[person.id][entry.key] = entry;
    }
    person.needsToday = scored;
    const parts = wellbeingParts(scored);
    parts.contentment = (1 - travelShare) * parts.contentment + travelShare * travelFeel;
    person.basicToday = parts.basic;
    person.contentmentToday = parts.contentment;
    person.today = (1 - contentmentShare) * parts.basic + contentmentShare * parts.contentment;
    person.wb += (person.today - person.wb) / smoothing;
    person.contentment += (parts.contentment - person.contentment) / smoothing;
  }

  household.basicToday = meanOver(members, person => person.basicToday);
  household.contentmentToday = meanOver(members, person => person.contentmentToday);
  household.today = meanOver(members, person => person.today);
  household.wb = meanOver(members, person => person.wb);
  household.contentment = meanOver(members, person => person.contentment);
  household.needsToday = NEEDS.map(function (need) {
    if (need.buying === 'shop') {
      return householdScore(need, members.map(person => dayRowsByPerson[person.id][need.key]));
    }
    if (members.length) {
      return dayRowsByPerson[members[0].id][need.key];
    }
    return homeScores[need.key];
  });

  // how well each level of needs is met (each person's own, averaged over the household, smoothed), which gates the
  // unlocking of the levels above (only the always-on needs count)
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
    household.levelFill[level] = previous + (fill - previous) / smoothing;
  }
}

/**
 * A need scored over the last day rather than one check-in: the units due (amount) and had (got, n) at each check-in
 * are folded into averages over wellbeing.needsOverDays of check-ins kept on the person (person.needDay), and the need
 * is scored on a day's worth of each. A check-in where nothing was due isn't a short one; one where something due went unbought is.
 * With nothing due all day the need counts as met.
 *
 * @param {Person} person - the person
 * @param {object} entry - the need scored for this check-in (amount, got, n, ...)
 * @returns {object} the same entry with amount, got, n, quality, points and max for a day
 */
function overTheDay(person, entry) {
  if (!person.needDay) {
    person.needDay = {};
  }
  const perDay = checkInsPerDay();
  const window = checkInsInDays(SETTINGS.wellbeing.needsOverDays);
  const before = person.needDay[entry.key];
  let averages;
  if (!before) {
    averages = { amount: entry.amount, got: entry.got, n: entry.n };
  } else {
    averages = {
      amount: movingAverage(before.amount, entry.amount, window),
      got: movingAverage(before.got, entry.got, window),
      n: movingAverage(before.n, entry.n, window),
    };
  }
  person.needDay[entry.key] = averages;
  let amount = averages.amount * perDay;
  let got = averages.got * perDay;
  let units = averages.n * perDay;
  if (amount <= 1e-6) {
    // nothing due all day: met
    amount = 1e-6;
    got = 1e-6;
    units = 1e-6;
  }
  const score = needPoints(NEED_BY_KEY[entry.key], amount, got);
  return {
    ...entry, amount, got, n: units, quality: units > 1e-9 ? got / units : 0, points: score.points, max: score.max,
  };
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
 * How well each level of a person's needs was met this round: for levels 1 and up, the mean of units had ÷ wanted
 * over their always-on needs on that level (whatever the quality, at most 1 each); level 0 is their basic wellbeing.
 *
 * @param {Person} person - a person, after the round's needs are scored (needsToday, basicToday)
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
 * The household's decisions for the round: each member out of work looks for work (and the household counts the
 * rounds nobody in it has had one); now and then (reconsiderShare) it reconsiders where it shops, works and lives,
 * and otherwise a household that can't afford its home moves somewhere cheaper; a household out of work long enough
 * may leave town.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
function decide(town, household) {
  const members = membersOf(town, household);
  for (const person of members) {
    if (!person.job) {
      person.roundsLooking = (person.roundsLooking || 0) + 1;
      lookForWork(town, person);
    }
  }
  if (hasWork(town, household)) {
    household.unempRounds = 0;
  } else {
    household.unempRounds = (household.unempRounds || 0) + 1;
  }
  if (town.rng() < chanceThisCheckIn(SETTINGS.choice.reconsiderChancePerDay)) {
    reconsiderShops(town, household);
    for (const person of members) {
      reconsiderJob(town, person);
    }
    reconsiderHome(town, household);
  } else {
    leaveUnaffordableHome(town, household);
  }
  maybeLeaveForWork(town, household);
}
