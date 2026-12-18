// trips.js: The movers of the street day (stage 2): people and trucks follow their routes along the road graph at a
// steady speed and don't affect each other (lanes, junctions and jams come with stages 4 and 5).
//
// At the start of each street day (or the first time the street runs) every person's stops are worked out for the day
// (demand.js), and every truck trip from the trip table's freight rows. Nothing more is decided until the next day:
// where someone is at any moment comes from their stops and the time (movement.js). The traffic step for each street
// minute only handles arrivals: each one writes a TRAVEL MESSAGE (economy/travel.js) with the trip's free-flow
// minutes, a person's trip or a truck's delivery, and hands them back; street.js posts each to the inbox of the agent
// it concerns. Traffic never reads or changes the economy, and trips never move money.
//
// The state is plain data on the town (town.traffic): today's stops by person, today's trucks, and the arrivals due
// in each street minute. It can always be worked out again for the current day.

import { people } from '../core/queries.js';
import { planStreetDay } from './demand.js';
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
 * @property {Object<string, Array<Array>>} arrivals - by street minute: ['person', personId, stop index] or
 *   ['truck', truck index], the arrivals that fall in that minute
 */

/**
 * The town's traffic state.
 *
 * @param {Town} town - the simulation state
 * @returns {TrafficState} the state
 */
export function trafficOf(town) {
  if (!town.traffic) {
    town.traffic = { day: null, stops: {}, trucks: [], arrivals: {} };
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
  const dayStart = day * DAY_MINUTES;
  for (const person of people(town)) {
    const stops = planStreetDay(town, person.id, day);
    if (!stops.length) continue;
    for (let index = 0; index < stops.length; index++) {
      const stop = stops[index];
      stop.setOffAt += dayStart;
      stop.arriveAt += dayStart;
      if (stop.leaveAt !== null) {
        stop.leaveAt += dayStart;
      }
      addArrival(traffic, stop.arriveAt, ['person', person.id, index]);
    }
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
  const messages = [];
  const due = traffic.arrivals[minute];
  if (!due) {
    return messages;
  }
  delete traffic.arrivals[minute];
  for (const entry of due) {
    if (entry[0] === 'person') {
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
