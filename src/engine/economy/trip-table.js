// trip-table.js: The trip table, the one thing the economy hands to traffic (from stage 2): who goes where and how
// often, and what is shipped where, all per day. Each agent's review writes its own rows, so the table is always up to
// date and nothing rebuilds it whole (no review scans every agent).
//   town.tripTable.people[personId] = {home, work: {place, line, hours} or null, visits: [{place, purpose, perDay}]}
//   town.tripTable.freight[businessId] = [{from, to, good, unitsPerDay}]
// A household's review writes its members' rows at the day's last check-in, from the day's purchases; a business's
// review writes its freight rows after buying its inputs (its deliveries in) and exporting (its exports out), each a
// day's worth averaged over its last few days.
// Leaving town and closing remove the rows.
//
// The street plans each person's day once, at midnight, from their row. So that a change can't wait for the next day,
// a row whose home or work changes (a new job, a lost job, a move) or that is new (someone just arrived) leaves a
// notice for traffic in town.streetInbox, by person id: 'arrived' for a newcomer, 'changed' otherwise. Traffic
// re-plans the rest of that person's day when it reads the notice (traffic/trips.js). A change to visits alone leaves
// no notice: the next day's plan has it.

import { BEHAVIOUR, SETTINGS } from '../core/config.js';
import { averagingCheckIns, movingAverage } from '../core/ledger.js';
import { dayShare } from '../core/time.js';
import { eatingTimeOfCheckIn } from './needs.js';
import { drivePreferenceOf } from './travel.js';

/**
 * An empty trip table.
 *
 * @returns {{people: Object<string, object>, freight: Object<string, Array<object>>}} the table
 */
export function newTripTable() {
  return { people: {}, freight: {} };
}

/**
 * A row's work, from a person's job: the place, the line and its hours, or null without a job.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {{place: string, line: string, hours: Array<number>|null}|null} the work
 */
function workOf(town, person) {
  if (!person.job) {
    return null;
  }
  const line = town.byId[person.job];
  return { place: line.business.id, line: line.id, hours: line.profile.hours || null };
}

/**
 * Whether two rows send someone to the same home and the same work.
 *
 * @param {object|undefined} before - the row before (undefined if there was none)
 * @param {string} home - the home now
 * @param {object|null} work - the work now
 * @returns {boolean} true if nothing about home or work changed
 */
function sameHomeAndWork(before, home, work) {
  if (!before || before.home !== home) {
    return false;
  }
  if (before.work === null || work === null) {
    return before.work === work;
  }
  return before.work.line === work.line && before.work.place === work.place;
}

/**
 * Leaves a notice for traffic that a person's home or work changed, or that they just arrived (see the top of this
 * file). An 'arrived' notice stays 'arrived' if the row changes again before traffic reads it.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {string} what - 'arrived' or 'changed'
 * @returns {void}
 */
function noticeForStreet(town, personId, what) {
  if (!town.streetInbox) {
    town.streetInbox = {};
  }
  if (town.streetInbox[personId] === 'arrived') {
    return;
  }
  town.streetInbox[personId] = what;
}

/**
 * The purpose of a visit to buy a good, from the activities in behaviour.jsonc ('breakfast', 'lunch' or 'dinner' for
 * meals, 'coffee' for coffee, 'groceries' for groceries), or 'shopping' for a good no activity names. A meal is a trip
 * for the eating time of the check-in it was bought in (stage 3g: needs.js eatingTimeOfCheckIn).
 *
 * @param {string} good - the good bought
 * @param {number} [checkIn] - the check-in of the day it was bought in (meals only)
 * @returns {string} the purpose
 */
export function purposeOfGood(good, checkIn) {
  let eatingTime = null;
  if (checkIn !== undefined && checkIn !== null) {
    const time = eatingTimeOfCheckIn(checkIn);
    eatingTime = time ? time.key : null;
  }
  let first = null;
  for (const key in BEHAVIOUR.activities) {
    const activity = BEHAVIOUR.activities[key];
    if (activity.for && activity.for.good === good) {
      if (!activity.for.eatingTime || activity.for.eatingTime === eatingTime) {
        return key;
      }
      if (first === null) {
        first = key;
      }
    }
    if (activity.for && activity.for.stockpiled && good === 'groceries') {
      return key;
    }
  }
  return first || 'shopping';
}

/**
 * Writes the rows of a household's people: where they live, where and when they work, and the places they visit a day
 * with how often, from a day's purchases (each meal or cup is a visit of its own; a household's groceries are one
 * visit a day to each grocery by its first member, whoever they were bought for).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household, after its review's decisions
 * @param {Array<{id: string, good: string, units: number, person: string}>} purchases - what it bought in the day
 *   from places in town, each for one person
 * @returns {void}
 */
export function writePeopleRows(town, household, purchases) {
  const firstMember = household.members[0];
  for (const personId of household.members) {
    const person = town.byId[personId];
    const work = workOf(town, person);
    const visits = [];
    for (const purchase of purchases) {
      const purpose = purposeOfGood(purchase.good, purchase.checkIn);
      const place = town.byId[purchase.id].business.id;
      let visitor = purchase.person;
      let count = purchase.units;
      if (purpose === 'groceries') {
        visitor = firstMember;
        count = 1;
      }
      if (visitor !== personId) {
        continue;
      }
      const same = visits.find(visit => visit.place === place && visit.purpose === purpose);
      if (same) {
        if (purpose !== 'groceries') {
          same.perDay += count;
        }
      } else {
        visits.push({ place, purpose, perDay: count });
      }
    }
    const before = town.tripTable.people[personId];
    if (!before) {
      noticeForStreet(town, personId, 'arrived');
    } else if (!sameHomeAndWork(before, household.home, work)) {
      noticeForStreet(town, personId, 'changed');
    }
    town.tripTable.people[personId] = { home: household.home, work, visits, drivePreference: drivePreferenceOf(household) };
  }
}

/**
 * Keeps a household's rows up to date with where its people live and work, between the day's writes of their visits
 * (a move or a new job leaves a notice for traffic, which re-plans the rest of their day). People without a row yet are
 * left for writePeopleRows.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household, after its review's decisions
 * @returns {void}
 */
export function updateHomeAndWork(town, household) {
  for (const personId of household.members) {
    const row = town.tripTable.people[personId];
    if (!row) {
      continue;
    }
    const person = town.byId[personId];
    const work = workOf(town, person);
    if (!sameHomeAndWork(row, household.home, work)) {
      noticeForStreet(town, personId, 'changed');
    }
    row.home = household.home;
    row.work = work;
    row.drivePreference = drivePreferenceOf(household);
  }
}

/**
 * Removes the rows of a household's people (it has left town).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {void}
 */
export function removePeopleRows(town, household) {
  for (const personId of household.members) {
    delete town.tripTable.people[personId];
    if (town.streetInbox) {
      delete town.streetInbox[personId];
    }
  }
}

/**
 * Writes a business's freight rows from this check-in's deliveries in and exports out, each a day's worth folded into
 * a moving average over pricing.averagingDays (business.freightAverage, by 'from>to>good'); a flow that has stopped
 * fades out and is dropped below a hundredth of a unit a day.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business, after buying its inputs and exporting
 * @param {Array<{from: string, to: string, good: string, units: number}>} shipments - this round's shipments in and out
 * @returns {void}
 */
export function writeFreightRows(town, business, shipments) {
  if (!business.freightAverage) {
    business.freightAverage = {};
  }
  const rounds = averagingCheckIns();
  const thisRound = {};
  for (const shipment of shipments) {
    const key = shipment.from + '>' + shipment.to + '>' + shipment.good;
    thisRound[key] = (thisRound[key] || 0) + shipment.units;
  }
  const keys = new Set([...Object.keys(business.freightAverage), ...Object.keys(thisRound)]);
  const rows = [];
  for (const key of [...keys].sort()) {
    const average = movingAverage(business.freightAverage[key] || 0, (thisRound[key] || 0) / dayShare(), rounds);
    if (!(key in thisRound) && average < 0.01) {
      delete business.freightAverage[key];
      continue;
    }
    business.freightAverage[key] = average;
    const [from, to, good] = key.split('>');
    rows.push({ from, to, good, unitsPerDay: average });
  }
  town.tripTable.freight[business.id] = rows;
}

/**
 * Removes a business's freight rows (it has closed).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {void}
 */
export function removeFreightRows(town, business) {
  delete town.tripTable.freight[business.id];
}
