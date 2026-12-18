// trip-table.js: The trip table, the one thing the economy hands to traffic (from stage 2): who goes where and how
// often, and what is shipped where. Each agent's review writes its own rows, so the table is always up to date and
// nothing rebuilds it whole (no review scans every agent).
//   town.tripTable.people[personId] = {home, work: {place, line, hours} or null, visits: [{place, purpose, perRound}]}
//   town.tripTable.freight[businessId] = [{from, to, good, unitsPerRound}]
// A household's review writes its members' rows after its decisions; a business's review writes its freight rows
// after buying its inputs (its deliveries in) and exporting (its exports out), each averaged over its last few rounds.
// Leaving town and closing remove the rows.

import { BEHAVIOUR, SETTINGS } from '../core/config.js';
import { movingAverage } from '../core/ledger.js';

/**
 * An empty trip table.
 *
 * @returns {{people: Object<string, object>, freight: Object<string, Array<object>>}} the table
 */
export function newTripTable() {
  return { people: {}, freight: {} };
}

/**
 * The purpose of a visit to buy a good, from the activities in behaviour.jsonc ('lunch' for meals, 'coffee' for
 * coffee, 'groceries' for groceries), or 'shopping' for a good no activity names.
 *
 * @param {string} good - the good bought
 * @returns {string} the purpose
 */
export function purposeOfGood(good) {
  for (const key in BEHAVIOUR.activities) {
    const activity = BEHAVIOUR.activities[key];
    if (activity.for && activity.for.good === good) {
      return key;
    }
    if (activity.for && activity.for.stockpiled && good === 'groceries') {
      return key;
    }
  }
  return 'shopping';
}

/**
 * Writes the rows of a household's people: where they live, where and when they work, and the places they visit each
 * round with how often, from this round's purchases (each meal or cup is a visit of its own; a household's groceries
 * are one visit a round by its first member, whoever they were bought for).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household, after its review's decisions
 * @param {Array<{id: string, good: string, units: number, person: string}>} purchases - what it bought this round
 *   from places in town, each for one person
 * @returns {void}
 */
export function writePeopleRows(town, household, purchases) {
  const firstMember = household.members[0];
  for (const personId of household.members) {
    const person = town.byId[personId];
    let work = null;
    if (person.job) {
      const line = town.byId[person.job];
      work = { place: line.business.id, line: line.id, hours: line.profile.hours || null };
    }
    const visits = [];
    for (const purchase of purchases) {
      const purpose = purposeOfGood(purchase.good);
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
          same.perRound += count;
        }
      } else {
        visits.push({ place, purpose, perRound: count });
      }
    }
    town.tripTable.people[personId] = { home: household.home, work, visits };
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
  }
}

/**
 * Writes a business's freight rows from this round's deliveries in and exports out, each folded into a moving
 * average over the last pricing.averagingRounds rounds (business.freightAverage, by 'from>to>good'); a flow that has
 * stopped fades out and is dropped below a hundredth of a unit a round.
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
  const rounds = SETTINGS.pricing.averagingRounds;
  const thisRound = {};
  for (const shipment of shipments) {
    const key = shipment.from + '>' + shipment.to + '>' + shipment.good;
    thisRound[key] = (thisRound[key] || 0) + shipment.units;
  }
  const keys = new Set([...Object.keys(business.freightAverage), ...Object.keys(thisRound)]);
  const rows = [];
  for (const key of [...keys].sort()) {
    const average = movingAverage(business.freightAverage[key] || 0, thisRound[key] || 0, rounds);
    if (!(key in thisRound) && average < 0.01) {
      delete business.freightAverage[key];
      continue;
    }
    business.freightAverage[key] = average;
    const [from, to, good] = key.split('>');
    rows.push({ from, to, good, unitsPerRound: average });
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
