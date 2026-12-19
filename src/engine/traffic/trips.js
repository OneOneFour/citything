// trips.js: The movers of the street day (stage 2): people and trucks follow their routes along the road graph at a
// steady speed and don't affect each other (lanes, junctions and jams come with stages 4 and 5).
//
// At the start of each street day (or the first time the street runs) every person's stops are worked out for the day
// (demand.js), and every truck trip from the trip table's freight rows. After that, only the people the economy leaves
// a notice about (town.streetInbox: their home or work changed, or they just arrived) have the rest of their day worked
// out again, each as soon as they aren't on the move: a newcomer walks in from the road out, someone hired goes to
// work. Where someone is at any moment comes from their stops and the time (movement.js). The traffic step for each street
// minute only handles arrivals: each one writes a TRAVEL MESSAGE (economy/travel.js) with the trip's free-flow
// minutes, a person's trip or a truck's delivery, and hands them back; street.js posts each to the inbox of the agent
// it concerns. Traffic never reads or changes the economy, and trips never move money.
//
// The state is plain data on the town (town.traffic): today's stops by person, today's trucks, and the arrivals due
// in each street minute. It can always be worked out again for the current day.

import { people } from '../core/queries.js';
import { arrivalStop, planRestOfDay, planStreetDay } from './demand.js';
import { truckDay } from './trucks.js';

// a street day, in street minutes
const DAY_MINUTES = 1440;

/**
 * The traffic state kept on the town.
 *
 * @typedef {object} TrafficState
 * @property {number|null} day - the street day the stops and trucks are for (null: none worked out)
 * @property {Object<string, Array<Stop>>} stops - each person's stops today, by person id, times in street minutes
 *   since the town began
 * @property {Array<Truck>} trucks - today's truck trips
 * @property {Object<string, Array<Array>>} arrivals - by street minute: ['person', personId, stop index, plan] or
 *   ['truck', truck index], the arrivals that fall in that minute
 * @property {Object<string, number>} plans - how many times each person's day has been worked out again today (an
 *   arrival from an older plan is skipped)
 */

/**
 * The town's traffic state.
 *
 * @param {Town} town - the simulation state
 * @returns {TrafficState} the state
 */
export function trafficOf(town) {
  if (!town.traffic) {
    town.traffic = { day: null, stops: {}, trucks: [], arrivals: {}, plans: {} };
  }
  if (!town.traffic.plans) {
    town.traffic.plans = {};
  }
  return town.traffic;
}

/**
 * Adds an arrival to the minute it falls in.
 *
 * @param {TrafficState} traffic - the traffic state
 * @param {number} at - when, in street minutes since the town began
 * @param {Array} entry - what arrives
 * @returns {void}
 */
function addArrival(traffic, at, entry) {
  const minute = Math.floor(at);
  if (!traffic.arrivals[minute]) {
    traffic.arrivals[minute] = [];
  }
  traffic.arrivals[minute].push(entry);
}

/**
 * Works out a street day: every person's stops and every truck trip, and the arrivals they make.
 *
 * @param {Town} town - the simulation state
 * @param {number} day - the street day
 * @returns {void}
 */
export function startStreetDay(town, day) {
  const traffic = trafficOf(town);
  traffic.day = day;
  traffic.stops = {};
  traffic.arrivals = {};
  traffic.plans = {};
  // everyone's day is worked out fresh, from the rows as they are now
  town.streetInbox = {};
  const dayStart = day * DAY_MINUTES;
  for (const person of people(town)) {
    const stops = planStreetDay(town, person.id, day);
    if (!stops.length) continue;
    addPersonStops(traffic, person.id, stops, 0, dayStart);
    traffic.stops[person.id] = stops;
  }
  traffic.trucks = truckDay(town, day);
  for (let index = 0; index < traffic.trucks.length; index++) {
    const truck = traffic.trucks[index];
    truck.setOffAt += dayStart;
    truck.arriveAt += dayStart;
    truck.backAt += dayStart;
    addArrival(traffic, truck.arriveAt, ['truck', index]);
  }
}

/**
 * Moves a person's stops from minutes of the day to minutes since the town began, and adds their arrivals.
 *
 * @param {TrafficState} traffic - the traffic state
 * @param {string} personId - the person
 * @param {Array<Stop>} stops - all their stops today
 * @param {number} from - the index of the first stop to move and add
 * @param {number} dayStart - the street minute the day starts at
 * @returns {void}
 */
function addPersonStops(traffic, personId, stops, from, dayStart) {
  const plan = traffic.plans[personId] || 0;
  for (let index = from; index < stops.length; index++) {
    const stop = stops[index];
    stop.setOffAt += dayStart;
    stop.arriveAt += dayStart;
    if (stop.leaveAt !== null) {
      stop.leaveAt += dayStart;
    }
    addArrival(traffic, stop.arriveAt, ['person', personId, index, plan]);
  }
}

/**
 * Works out the rest of a person's day again after a notice from the economy, if they aren't on the move: the stops
 * they've started stay, and new ones follow from where they are now. A newcomer ('arrived') first walks in from the
 * road out to their home.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {string} notice - 'arrived' or 'changed'
 * @param {number} now - the street minute now (since the town began), a whole minute
 * @returns {boolean} true if done; false if they're on the move (try again next minute)
 */
function replanPerson(town, personId, notice, now) {
  const traffic = trafficOf(town);
  const row = town.tripTable.people[personId];
  const person = town.byId[personId];
  if (!row || !person || person.gone) {
    return true;
  }
  const dayStart = traffic.day * DAY_MINUTES;
  const stops = traffic.stops[personId] || [];
  // the stops they've set off on stay; they must have arrived at the last of them, in an earlier minute (so its
  // travel message has gone)
  const kept = [];
  const done = {};
  for (const stop of stops) {
    if (stop.setOffAt > now) break;
    if (Math.floor(stop.arriveAt) >= now) {
      return false;
    }
    kept.push(stop);
    const key = stop.place + '|' + stop.purpose;
    done[key] = (done[key] || 0) + 1;
  }
  let here = row.home;
  if (kept.length) {
    here = kept[kept.length - 1].place;
  }
  const fresh = [];
  let freeFrom = now - dayStart;
  if (notice === 'arrived' && !kept.length) {
    const arrival = arrivalStop(town, row.home, freeFrom);
    if (arrival) {
      fresh.push(arrival);
      freeFrom = arrival.arriveAt;
    }
  }
  for (const stop of planRestOfDay(town, personId, traffic.day, { place: here, minute: Math.ceil(freeFrom), done })) {
    fresh.push(stop);
  }
  if (fresh.length > 1 && fresh[0].leaveAt === null) {
    fresh[0].leaveAt = fresh[1].setOffAt;
  }
  if (kept.length) {
    const last = kept[kept.length - 1];
    last.leaveAt = null;
    if (fresh.length) {
      last.leaveAt = fresh[0].setOffAt + dayStart;
    }
  }
  traffic.plans[personId] = (traffic.plans[personId] || 0) + 1;
  const all = kept.concat(fresh);
  addPersonStops(traffic, personId, all, kept.length, dayStart);
  traffic.stops[personId] = all;
  return true;
}

/**
 * Reads the economy's notices (town.streetInbox) and works out the rest of each person's day again; a notice about
 * someone on the move stays for the next minute.
 *
 * @param {Town} town - the simulation state
 * @param {number} now - the street minute now (since the town began)
 * @returns {void}
 */
function readStreetInbox(town, now) {
  const inbox = town.streetInbox;
  if (!inbox) {
    return;
  }
  for (const personId of Object.keys(inbox)) {
    if (replanPerson(town, personId, inbox[personId], now)) {
      delete inbox[personId];
    }
  }
}

/**
 * The traffic step for one street minute: a new street day's stops and trucks at its first minute, then every arrival
 * that falls in the minute, each writing its travel message.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the street minute that is ending (since the town began)
 * @returns {Array<object>} the travel messages written: {kind: 'trip', who: a person's id, ...} or
 *   {kind: 'delivery', who: the buyer's id, ...}
 */
export function stepTraffic(town, minute) {
  const traffic = trafficOf(town);
  const day = Math.floor(minute / DAY_MINUTES);
  if (traffic.day !== day) {
    startStreetDay(town, day);
  }
  readStreetInbox(town, minute);
  const messages = [];
  const due = traffic.arrivals[minute];
  if (!due) {
    return messages;
  }
  delete traffic.arrivals[minute];
  for (const entry of due) {
    if (entry[0] === 'person') {
      if (entry[3] !== (traffic.plans[entry[1]] || 0)) continue;
      const stop = traffic.stops[entry[1]][entry[2]];
      messages.push({
        kind: 'trip', who: entry[1], from: stop.from, to: stop.place, purpose: stop.purpose, minutes: stop.minutes,
        gotThrough: true,
      });
    } else {
      const truck = traffic.trucks[entry[1]];
      messages.push({
        kind: 'delivery', who: truck.to, from: truck.from, to: truck.to, purpose: truck.goods.join(','),
        minutes: truck.minutes, gotThrough: true,
      });
    }
  }
  return messages;
}

/**
 * Takes everyone off the streets (the Very fast speed): today's stops and trucks are forgotten, and worked out again
 * for the current street day when the street runs again.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function stopTraffic(town) {
  const traffic = trafficOf(town);
  traffic.day = null;
  traffic.stops = {};
  traffic.trucks = [];
  traffic.arrivals = {};
  traffic.plans = {};
}

/**
 * A person's stops today (times in street minutes since the town began).
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @returns {Array<Stop>} their stops (empty if they stay at home, or the day isn't worked out)
 */
export function stopsToday(town, personId) {
  return trafficOf(town).stops[personId] || [];
}

/**
 * Today's truck trips.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Truck>} the trucks
 */
export function trucksToday(town) {
  return trafficOf(town).trucks;
}
