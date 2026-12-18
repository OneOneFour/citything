// household-review.js: A household's review, once a round (round.js). In order:
//   1. fold its travel messages into its smoothed travel minutes (travel.js);
//   2. collect one round's wage for each working member from their employer (whose cash may go below zero);
//   3. pay the rent (a whole round, or it moves or leaves: never a debt);
//   4. draw this round's wants, in whole units (a want of 0.5 is a 50% chance of 1);
//   5. buy power and water, then plan and buy everything else from shops in town (shopping.js);
//   6. score needs, wellbeing and contentment for the round (long trips lower contentment a little);
//   7. decide: look for work or a better job, move home, leave town; then write its people's rows of the trip table.

import { SETTINGS, satisfaction } from '../core/config.js';
import { NEEDS, NEED_BY_KEY, homeNeedAmounts, scoreMetNeed, wellbeingParts } from './needs.js';
import { hasWork, isOpen, membersOf, unitOf } from '../core/queries.js';
import { movingAverage, pay, ship, withdraw } from '../core/ledger.js';
import { buyService } from './production.js';
import { takeShelter } from './homes.js';
import { householdScore, shopForRound } from './shopping.js';
import {
  leaveUnaffordableHome, lookForWork, maybeLeaveForWork, reconsiderHome, reconsiderJob, reconsiderShops,
  rehouseOrLeave,
} from './households.js';
import { foldTravelMessages, lateness, tripFeel } from './travel.js';
import { writePeopleRows } from './trip-table.js';

/**
 * A household's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
export function reviewHousehold(town, household) {
  // 1. travel
  foldTravelMessages(town, household);

  // 2. wages
  collectWages(town, household);
  if (household.cash < SETTINGS.savings.cashInHand) {
    withdraw(town, household, SETTINGS.savings.cashInHand - household.cash);
  }

  // 3. rent
  let home = town.byId[household.home];
  let shelter = takeShelter(town, household, home);
  if (!shelter.paid) {
    const moved = rehouseOrLeave(town, household, "couldn't pay the rent");
    if (!moved) {
      return;
    }
    home = town.byId[household.home];
    shelter = takeShelter(town, household, home);
  }

  // 4 and 5. wants, utilities and shopping
  const amounts = homeNeedAmounts(home, unitOf(town, household));
  const met = { shelter: { units: shelter.units, level: shelter.level } };
  const utilities = [];
  for (const need of NEEDS) {
    if (need.buying === 'home') {
      met[need.key] = { units: shelter.units, level: shelter.level };
    } else if (need.buying === 'utility') {
      const good = need.goods[0];
      const wanted = Math.ceil(amounts[need.key] - 1e-9);
      const bought = buyService(town, household.id, good, wanted);
      met[need.key] = { units: bought.units, level: bought.units };
      utilities.push({ good, amount: amounts[need.key] });
    }
  }
  household.needs = met;
  const shopping = shopForRound(town, household, home, utilities);
  household.shopping = shopping;

  // 6. needs, wellbeing and contentment
  scoreRound(town, household, amounts, met, shopping);

  // savings: big savings go to the bank out of town
  const savings = SETTINGS.savings;
  if (household.cash > savings.bankAbove) {
    const banked = pay(town, household.id, 'world', (household.cash - savings.bankAbove) * savings.bankShare, 'savings');
    household.bank = (household.bank || 0) + banked;
  }

  // 7. decisions
  decide(town, household);
  if (household.gone) {
    return;
  }
  writePeopleRows(town, household, shopping.bought);
}

/**
 * Collects one round's wage for each working member from their employer's till (the employer's cash may go below
 * zero), and folds the round's wages into the household's income average. Each worker's labour is recorded as
 * shipped to their line (as much of a worker-round as they worked, after lateness), for the Economy graph.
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
    if (!isOpen(line)) {
      continue;
    }
    wages += pay(town, line.id, household.id, line.wage, 'wages');
    ship(town, household.id, line.id, 'labour', lateness(town, person), null);
  }
  household.wagesT = wages;
  const rounds = Math.min(SETTINGS.pricing.averagingRounds, (household.roundsHere || 0) + 1);
  household.roundsHere = (household.roundsHere || 0) + 1;
  household.incomeEMA = movingAverage(household.incomeEMA || 0, wages, rounds);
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
  const smoothing = SETTINGS.wellbeing.smoothingRounds;
  const travelShare = SETTINGS.travel.contentmentShare;
  for (const person of members) {
    const scored = NEEDS.map(function (need) {
      if (need.buying === 'shop') {
        return rowsByPerson[person.id][need.key];
      }
      return homeScores[need.key];
    });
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
      return householdScore(need, members.map(person => rowsByPerson[person.id][need.key]));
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
  if (town.rng() < SETTINGS.choice.reconsiderShare) {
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

/**
 * The quality factor of a home, for display (its building's quality's satisfaction).
 *
 * @param {Home} home - a home building
 * @returns {number} 0 to 1
 */
export function homeSatisfaction(home) {
  return satisfaction(home.quality);
}
