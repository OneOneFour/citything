// trips.js: The traffic engine (step 2c-3): people's trips on request. The economy decides what everyone does and
// asks for a trip ("move this person to that place, setting off at this minute, and stay so long"); the clock passes
// the request here. Traffic then:
//   - holds the person where they are until the minute they set off;
//   - CHECKS BEFORE LEAVING, for a place customers come to (a line with space in the catalogue): if it would be full
//     when they got there (no room, or they'd queue longer than behaviour.jsonc waits.maxQueueMinutes to be served),
//     they wait where they are and ask again waits.retryMinutes later (after waits.maxWaitMinutes they go anyway);
//   - walks them along the roads (route + the minute they set off: where they are at any moment is worked out from
//     that, movement.js);
//   - queues them at the place, served one after another at the line's service rate (making.js serviceCapacity);
//   - and reports back, as events the clock hands to the economy: ARRIVED (with how long they waited, queued and
//     walked) and FINISHED (their stay is over).
// Traffic never changes anything economic: what is bought, and when, is the economy's; fullness only changes when
// people get there and how they feel about the trip. Everything happens at whole minutes, in a fixed order, so the
// result is the same however the clock is moved.
//
// VANS (step 2c-4b) are trips too: the economy asks for one ("drive delivery v12 from Hill Farm to the Grocery,
// setting off now"), traffic drives it along the roads at traffic.vanKmPerHour and reports VAN ARRIVED; the goods and
// the money are the economy's (deliveries.js). Vans never queue at a place.
//
// THE TRAFFIC CAP (traffic.maxTrafficAgents, 0 = none): once that many people and vans are on the roads, anyone due
// to set off waits where they are, in a line, first come first served; at the start of each minute as many as there
// is room for set off, in that order.

import { BEHAVIOUR, SETTINGS } from '../core/config.js';
import { minutesPerTile, placeTile, routeBetween, vanMinutesPerTile } from '../world/routes.js';
import { serviceCapacity } from '../economy/making.js';

/**
 * A trip the economy asks for (pushed onto town.tripRequests; the clock passes them here).
 *
 * @typedef {object} TripRequest
 * @property {string} person - the person's id
 * @property {number} seq - the request's number for that person (events name it, so stale ones can be told apart)
 * @property {string} to - where to: a building's id, or OUTSIDE_PLACE (routes.js)
 * @property {number} leaveAt - when to set off, as a clock reading (now or later)
 * @property {string} walkActivity - what the walk counts as: 'toWork', 'lunch', 'shopping' or 'walking'
 * @property {string} stayActivity - what they do there: 'working', 'lunch', 'shopping' or 'home'
 * @property {number|null} stayMinutes - how long they stay once served (null: see stayUntil)
 * @property {number|null} stayUntil - stay until this clock reading (a shift's end); null with stayMinutes null: stay
 *   until the next trip
 * @property {string|null} line - the production line that serves them there, for its space and queue (null: none)
 */

/**
 * A van the economy asks for (step 2c-4b), pushed onto town.tripRequests like a person's trip but with `van` set.
 *
 * @typedef {object} VanRequest
 * @property {string} van - the van's id (its delivery's id, deliveries.js)
 * @property {string} from - where it sets off: a building's id, or OUTSIDE_PLACE
 * @property {string} to - where it goes: a building's id, or OUTSIDE_PLACE
 * @property {number} leaveAt - when to set off, as a clock reading (now or later)
 */

/**
 * A van on its way, as traffic holds it (town.trafficState.vans, by id) until it arrives.
 *
 * @typedef {object} VanTrip
 * @property {string} van - its id
 * @property {string} from - where it set off from
 * @property {string} to - where it's going
 * @property {number} leaveAt - when it was due to set off
 * @property {number|null} setOffAt - when it set off (null until it does)
 * @property {Array<number>|null} route - the road tiles driven (null for no road)
 * @property {number} drive - minutes driving
 * @property {number|null} arriveAt - when it arrives (null until it sets off)
 */

/**
 * A person's latest trip, as traffic holds it (town.trafficState.trips, by person id).
 *
 * @typedef {object} Trip
 * @property {number} seq - the request's number
 * @property {string} person - the person's id
 * @property {string} from - where they set off from (a building's id, or OUTSIDE_PLACE)
 * @property {string} fromActivity - what they're doing there until they set off
 * @property {string|null} fromLine - the line they're working on there, if any
 * @property {string} to - where they're going
 * @property {string|null} line - the line that serves them there (capacity), if any
 * @property {string} walkActivity - what the walk counts as
 * @property {string} stayActivity - what they do there
 * @property {number|null} stayMinutes - how long they stay once served
 * @property {number|null} stayUntil - or until when
 * @property {number} leaveAt - when they meant to set off
 * @property {number|null} waitingSince - when they started waiting for room (null if they never had to)
 * @property {number|null} setOffAt - when they set off (null until they do)
 * @property {Array<number>|null} route - the road tiles walked (null for a stay in the same place or no road)
 * @property {number} walk - minutes walking
 * @property {number|null} arriveAt - when they arrive (null until they set off)
 * @property {number|null} serveAt - when they're served there (after any queue)
 * @property {number|null} finishAt - when their stay ends (null: until the next trip)
 */

/**
 * One customer booked in at a place: in from arriveAt, served from serveAt for serviceMinutes, out at leaveAt.
 *
 * @typedef {object} Booking
 * @property {string} person - the person's id
 * @property {number} seq - their trip's number
 * @property {number} arriveAt - clock reading
 * @property {number} serveAt - clock reading
 * @property {number} serviceMinutes - how long serving them takes
 * @property {number} leaveAt - clock reading
 */

/**
 * What traffic reports back: ARRIVED at a place, or FINISHED a stay there; or VAN ARRIVED.
 *
 * @typedef {object} TrafficEvent
 * @property {string} type - 'arrived', 'finished' or 'vanArrived'
 * @property {string} [person] - the person's id (not for a van)
 * @property {string} [van] - vanArrived: the van's id
 * @property {number} seq - the trip's number
 * @property {string} place - where
 * @property {number} minute - when it happened (a whole clock reading)
 * @property {number} [waited] - arrived: minutes waited where they were for room
 * @property {number} [queued] - arrived: minutes they'll queue there before being served
 * @property {number} [walked] - arrived: minutes walking
 */

/**
 * The traffic engine's state, kept on the town (town.trafficState), made the first time it's needed.
 *
 * @param {Town} town - the simulation state
 * @returns {{trips: Map<string, Trip>, vans: Map<string, VanTrip>, due: Map<number, Array<object>>,
 *   queues: Map<string, Array<Booking>>, waiting: Map<string, Set<string>>, roadQueue: Array<object>,
 *   onRoad: Map<string, number>, offRoadAt: Map<number, Array<string>>, roadsCountedTo: number, minuteDone: number}}
 *   the state: each person's latest trip; each van on its way; what's due at each minute (set-offs, arrivals and ends
 *   of stays); each line's bookings; who is waiting for room at each line; who is waiting for room on the roads (the
 *   traffic cap), in order; who is on the roads and the minute they get off them, those due off at each minute, and
 *   the minute that count is up to (kept only while there is a cap); and the last minute stepped
 */
export function trafficStateOf(town) {
  if (!town.trafficState) {
    town.trafficState = {
      trips: new Map(),
      vans: new Map(),
      due: new Map(),
      queues: new Map(),
      waiting: new Map(),
      roadQueue: [],
      onRoad: new Map(),
      offRoadAt: new Map(),
      roadsCountedTo: town.minuteDone,
      minuteDone: town.minuteDone,
    };
  }
  return town.trafficState;
}

/**
 * The whole minute something at a clock reading happens at (rounded up: an arrival at 08:12.4 counts at 08:13).
 *
 * @param {number} clock - a clock reading, fractions allowed
 * @returns {number} a whole clock reading
 */
function wholeMinuteOf(clock) {
  return Math.ceil(clock - 1e-9);
}

/**
 * Puts something on the list for a minute.
 *
 * @param {object} state - the traffic state
 * @param {number} minute - a whole clock reading
 * @param {object} item - {type: 'depart' | 'arrive' | 'finish', person, seq}, or {type: 'vanDepart' | 'vanArrive', van}
 * @returns {void}
 */
function addDue(state, minute, item) {
  let list = state.due.get(minute);
  if (!list) {
    list = [];
    state.due.set(minute, list);
  }
  list.push(item);
}

/**
 * Something due at a clock reading: done at once if that minute has already come (now or earlier), otherwise put on
 * that minute's list.
 *
 * @param {Town} town - the simulation state
 * @param {number} at - when it's due, as a clock reading
 * @param {object} item - {type, person, seq}
 * @param {number} now - the minute being run
 * @param {Array<TrafficEvent>} events - the events so far, added to
 * @returns {void}
 */
function scheduleOrRun(town, at, item, now, events) {
  const state = trafficStateOf(town);
  const minute = wholeMinuteOf(at);
  if (minute <= now) {
    runDue(town, item, now, events);
  } else {
    addDue(state, minute, item);
  }
}

/**
 * The traffic step: runs everything due up to a minute, in order: first, under a traffic cap, those waiting for room on
 * the roads set off as far as there's room; then people and vans setting off (or asking again), arriving and finishing
 * their stays. Returns what happened, for the economy.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the clock reading reached (a whole number)
 * @returns {Array<TrafficEvent>} the events, in order
 */
export function trafficStep(town, minute) {
  const state = trafficStateOf(town);
  const events = [];
  for (let due = state.minuteDone + 1; due <= minute; due++) {
    releaseRoadQueue(town, due, events);
    const list = state.due.get(due);
    if (!list) continue;
    state.due.delete(due);
    for (let index = 0; index < list.length; index++) {
      runDue(town, list[index], due, events);
    }
  }
  state.minuteDone = Math.max(state.minuteDone, minute);
  town.trafficMinute = minute;
  return events;
}

/**
 * Takes the economy's trip requests at a minute, in order: each replaces the person's last trip; any set-off due now
 * happens at once (after checking for room), and the rest wait for their minute.
 *
 * @param {Town} town - the simulation state
 * @param {Array<TripRequest>} requests - the requests
 * @param {number} now - the minute being run (a whole clock reading)
 * @returns {Array<TrafficEvent>} anything that happened at once (an arrival at the same building, say)
 */
export function acceptTripRequests(town, requests, now) {
  const state = trafficStateOf(town);
  const events = [];
  for (const request of requests) {
    if (request.van) {
      acceptVan(town, request, now, events);
      continue;
    }
    const previous = state.trips.get(request.person);
    let from = homeIdOf(town, request.person);
    let fromActivity = 'home';
    let fromLine = null;
    if (previous && previous.setOffAt === null) {
      // they never set off: still where that trip would have started
      from = previous.from;
      fromActivity = previous.fromActivity;
      fromLine = previous.fromLine;
    } else if (previous) {
      from = previous.to;
      fromActivity = previous.stayActivity;
      if (previous.stayActivity === 'working') {
        fromLine = workLineOf(town, request.person);
      }
    }
    if (previous) {
      cancelBooking(state, previous, now);
      stopWaiting(state, previous);
      state.onRoad.delete(request.person);
    }
    const trip = {
      seq: request.seq, person: request.person, from, fromActivity, fromLine, to: request.to, line: request.line,
      walkActivity: request.walkActivity, stayActivity: request.stayActivity, stayMinutes: request.stayMinutes,
      stayUntil: request.stayUntil, leaveAt: Math.max(now, request.leaveAt), waitingSince: null, setOffAt: null,
      route: null, walk: 0, arriveAt: null, serveAt: null, finishAt: null,
    };
    state.trips.set(request.person, trip);
    scheduleOrRun(town, trip.leaveAt, { type: 'depart', person: trip.person, seq: trip.seq }, now, events);
  }
  return events;
}

/**
 * Takes a van the economy asked for: it sets off at its minute (once there's room on the roads) and drives straight
 * there.
 *
 * @param {Town} town - the simulation state
 * @param {VanRequest} request - the request
 * @param {number} now - the minute being run (a whole clock reading)
 * @param {Array<TrafficEvent>} events - the events so far, added to (an arrival at once, if it has no road to drive)
 * @returns {void}
 */
function acceptVan(town, request, now, events) {
  const state = trafficStateOf(town);
  const van = {
    van: request.van, from: request.from, to: request.to, leaveAt: Math.max(now, request.leaveAt), setOffAt: null,
    route: null, drive: 0, arriveAt: null,
  };
  state.vans.set(van.van, van);
  scheduleOrRun(town, van.leaveAt, { type: 'vanDepart', van: van.van }, now, events);
}

/**
 * Sets a van off along the roads, unless the roads are full (the traffic cap): then it waits its turn.
 *
 * @param {Town} town - the simulation state
 * @param {VanTrip} van - the van
 * @param {number} now - the minute (a whole clock reading)
 * @param {Array<TrafficEvent>} events - the events so far, added to
 * @param {boolean} released - true when it's its turn from the line waiting for room on the roads
 * @returns {void}
 */
function setVanOff(town, van, now, events, released) {
  const state = trafficStateOf(town);
  if (!released && !roomOnTheRoads(town, now)) {
    state.roadQueue.push({ type: 'vanDepart', van: van.van });
    return;
  }
  let route = null;
  let drive = 0;
  if (van.from !== van.to) {
    route = routeBetween(town, placeTile(town, van.from), placeTile(town, van.to));
    if (route) {
      drive = (route.length - 1) * vanMinutesPerTile();
    }
  }
  van.setOffAt = now;
  van.route = route;
  van.drive = drive;
  van.arriveAt = now + drive;
  noteOnTheRoad(state, 'van|' + van.van, van.arriveAt);
  scheduleOrRun(town, van.arriveAt, { type: 'vanArrive', van: van.van }, now, events);
}

/**
 * The id of a person's home (where they are before their first trip).
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person's id
 * @returns {string|null} their household's home's id
 */
function homeIdOf(town, personId) {
  const person = town.byId[personId];
  const household = person ? town.byId[person.household] : null;
  return household ? household.home : null;
}

/**
 * The production line a person works on.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person's id
 * @returns {string|null} their job's line id
 */
function workLineOf(town, personId) {
  const person = town.byId[personId];
  return person ? person.job || null : null;
}

/**
 * Does one thing that has come due: a set-off (or another try at one), an arrival or the end of a stay. Things for a
 * trip that has since been replaced are dropped.
 *
 * @param {Town} town - the simulation state
 * @param {{type: string, person: string, seq: number}|{type: string, van: string}} item - what's due
 * @param {number} now - the minute (a whole clock reading)
 * @param {Array<TrafficEvent>} events - the events so far, added to
 * @param {boolean} [released] - true when it's a set-off whose turn has come in the line for room on the roads
 * @returns {void}
 */
function runDue(town, item, now, events, released) {
  const state = trafficStateOf(town);
  if (item.van) {
    runVanDue(town, item, now, events, released === true);
    return;
  }
  const trip = state.trips.get(item.person);
  if (!trip || trip.seq !== item.seq) {
    return;
  }
  if (item.type === 'depart') {
    tryToSetOff(town, trip, now, events, released === true);
  } else if (item.type === 'arrive') {
    let waited = 0;
    if (trip.waitingSince !== null) {
      waited = trip.setOffAt - trip.waitingSince;
    }
    events.push({
      type: 'arrived', person: trip.person, seq: trip.seq, place: trip.to, minute: now, waited,
      queued: trip.serveAt - trip.arriveAt, walked: trip.walk,
    });
    if (trip.finishAt !== null) {
      scheduleOrRun(town, trip.finishAt, { type: 'finish', person: trip.person, seq: trip.seq }, now, events);
    }
  } else if (item.type === 'finish') {
    events.push({ type: 'finished', person: trip.person, seq: trip.seq, place: trip.to, minute: now });
  }
}

/**
 * Does something due for a van: setting off, or arriving (reported to the economy; traffic then forgets the van).
 *
 * @param {Town} town - the simulation state
 * @param {{type: string, van: string}} item - what's due
 * @param {number} now - the minute (a whole clock reading)
 * @param {Array<TrafficEvent>} events - the events so far, added to
 * @param {boolean} released - true when it's a set-off whose turn has come in the line for room on the roads
 * @returns {void}
 */
function runVanDue(town, item, now, events, released) {
  const state = trafficStateOf(town);
  const van = state.vans.get(item.van);
  if (!van) {
    return;
  }
  if (item.type === 'vanDepart') {
    setVanOff(town, van, now, events, released);
  } else if (item.type === 'vanArrive') {
    state.vans.delete(item.van);
    events.push({ type: 'vanArrived', van: van.van, place: van.to, minute: now });
  }
}

/**
 * Sets off on a trip, unless the place is full: then they wait where they are and ask again a little later (or, once
 * they've waited behaviour.jsonc waits.maxWaitMinutes, go anyway). Under a traffic cap with the roads full, they wait their turn
 * where they are.
 *
 * @param {Town} town - the simulation state
 * @param {Trip} trip - the trip
 * @param {number} now - the minute (a whole clock reading)
 * @param {Array<TrafficEvent>} events - the events so far, added to
 * @param {boolean} released - true when it's their turn from the line waiting for room on the roads
 * @returns {void}
 */
function tryToSetOff(town, trip, now, events, released) {
  const state = trafficStateOf(town);
  const waits = BEHAVIOUR.waits;
  const plan = plannedTrip(town, trip, now);
  const waitedSoFar = trip.waitingSince === null ? 0 : now - trip.waitingSince;
  const giveUpWaiting = waitedSoFar >= waits.maxWaitMinutes;
  if (plan.walk > 0 && !released && !roomOnTheRoads(town, now)) {
    state.roadQueue.push({ type: 'depart', person: trip.person, seq: trip.seq });
    return;
  }
  if (plan.full && !giveUpWaiting) {
    if (trip.waitingSince === null) {
      trip.waitingSince = now;
      let waiting = state.waiting.get(trip.line);
      if (!waiting) {
        waiting = new Set();
        state.waiting.set(trip.line, waiting);
      }
      waiting.add(trip.person);
    }
    addDue(state, now + Math.max(1, waits.retryMinutes), { type: 'depart', person: trip.person, seq: trip.seq });
    return;
  }
  stopWaiting(state, trip);
  trip.setOffAt = now;
  trip.route = plan.route;
  trip.walk = plan.walk;
  trip.arriveAt = now + plan.walk;
  trip.serveAt = plan.serveAt;
  trip.finishAt = plan.finishAt;
  if (trip.line && plan.capacity) {
    bookIn(state, trip, plan.capacity.serviceMinutes);
  }
  if (plan.walk > 0) {
    noteOnTheRoad(state, trip.person, trip.arriveAt);
  }
  scheduleOrRun(town, trip.arriveAt, { type: 'arrive', person: trip.person, seq: trip.seq }, now, events);
}

/**
 * What a trip would be if they set off now: the route and walk, when they'd be served (after anyone booked in before
 * them) and finish, and whether the place would be full.
 *
 * @param {Town} town - the simulation state
 * @param {Trip} trip - the trip
 * @param {number} now - when they'd set off
 * @returns {{route: Array<number>|null, walk: number, serveAt: number, finishAt: number|null, full: boolean,
 *   capacity: object|null}} the plan
 */
function plannedTrip(town, trip, now) {
  let route = null;
  let walk = 0;
  if (trip.from !== trip.to) {
    route = routeBetween(town, placeTile(town, trip.from), placeTile(town, trip.to));
    // no road between them (a building just cut off): they're simply there
    if (route) {
      walk = (route.length - 1) * minutesPerTile();
    }
  }
  const arriveAt = now + walk;
  let serveAt = arriveAt;
  let capacity = null;
  let full = false;
  if (trip.line) {
    const line = town.byId[trip.line];
    capacity = line ? serviceCapacity(town, line) : null;
  }
  const stay = trip.stayMinutes || 0;
  if (capacity) {
    const bookings = currentBookings(trafficStateOf(town), trip.line, now);
    serveAt = firstFreeSlot(bookings, arriveAt, capacity.serviceMinutes);
    const queueTooLong = serveAt - arriveAt > BEHAVIOUR.waits.maxQueueMinutes + 1e-9;
    const noRoom = mostInside(bookings, arriveAt, serveAt + stay) >= capacity.space;
    full = queueTooLong || noRoom;
  }
  let finishAt = null;
  if (trip.stayMinutes !== null) {
    finishAt = serveAt + trip.stayMinutes;
  } else if (trip.stayUntil !== null) {
    finishAt = Math.max(trip.stayUntil, arriveAt);
  }
  return { route, walk, serveAt, finishAt, full, capacity };
}

/**
 * A line's bookings still in at or after a moment (those who have left are dropped).
 *
 * @param {object} state - the traffic state
 * @param {string} lineId - the line's id
 * @param {number} now - the moment
 * @returns {Array<Booking>} the bookings, in order of when they're served
 */
function currentBookings(state, lineId, now) {
  const bookings = state.queues.get(lineId);
  if (!bookings) {
    return [];
  }
  const stillIn = bookings.filter(booking => booking.leaveAt > now);
  if (stillIn.length !== bookings.length) {
    state.queues.set(lineId, stillIn);
  }
  return stillIn;
}

/**
 * The first moment, from an arrival on, when the line's staff are free to serve someone for so long, between the
 * customers already booked (each served one after another).
 *
 * @param {Array<Booking>} bookings - the line's bookings, in order of when they're served
 * @param {number} arriveAt - when the new customer arrives
 * @param {number} serviceMinutes - how long serving them takes
 * @returns {number} when they'd be served
 */
function firstFreeSlot(bookings, arriveAt, serviceMinutes) {
  let candidate = arriveAt;
  for (const booking of bookings) {
    const bookingEnds = booking.serveAt + booking.serviceMinutes;
    if (candidate + serviceMinutes <= booking.serveAt + 1e-9) {
      return candidate;
    }
    if (candidate < bookingEnds) {
      candidate = bookingEnds;
    }
  }
  return candidate;
}

/**
 * The most customers inside a place at any moment of a stretch of time, from its bookings.
 *
 * @param {Array<Booking>} bookings - the line's bookings
 * @param {number} from - the start of the stretch
 * @param {number} to - its end
 * @returns {number} the most inside at once
 */
function mostInside(bookings, from, to) {
  const moments = [from];
  for (const booking of bookings) {
    if (booking.arriveAt > from && booking.arriveAt < to) {
      moments.push(booking.arriveAt);
    }
  }
  let most = 0;
  for (const moment of moments) {
    let inside = 0;
    for (const booking of bookings) {
      if (booking.arriveAt <= moment && moment < booking.leaveAt) {
        inside++;
      }
    }
    most = Math.max(most, inside);
  }
  return most;
}

/**
 * Books a customer in at their line, in order of when they're served.
 *
 * @param {object} state - the traffic state
 * @param {Trip} trip - their trip (set off, with arriveAt, serveAt and finishAt)
 * @param {number} serviceMinutes - how long serving them takes
 * @returns {void}
 */
function bookIn(state, trip, serviceMinutes) {
  let bookings = state.queues.get(trip.line);
  if (!bookings) {
    bookings = [];
    state.queues.set(trip.line, bookings);
  }
  let leaveAt = trip.finishAt;
  if (leaveAt === null) {
    leaveAt = trip.serveAt + serviceMinutes;
  }
  const booking = {
    person: trip.person, seq: trip.seq, arriveAt: trip.arriveAt, serveAt: trip.serveAt, serviceMinutes, leaveAt,
  };
  let index = bookings.length;
  while (index > 0 && bookings[index - 1].serveAt > booking.serveAt) {
    index--;
  }
  bookings.splice(index, 0, booking);
}

/**
 * Takes a replaced trip's booking off its line, if it hasn't been used up yet (they leave early).
 *
 * @param {object} state - the traffic state
 * @param {Trip} trip - the replaced trip
 * @param {number} now - the moment
 * @returns {void}
 */
function cancelBooking(state, trip, now) {
  if (!trip.line || trip.setOffAt === null) {
    return;
  }
  const bookings = state.queues.get(trip.line);
  if (!bookings) {
    return;
  }
  const index = bookings.findIndex(booking => booking.person === trip.person && booking.seq === trip.seq);
  if (index >= 0) {
    if (bookings[index].leaveAt > now) {
      bookings[index].leaveAt = now;
    }
  }
}

/**
 * Takes someone off a line's list of people waiting for room.
 *
 * @param {object} state - the traffic state
 * @param {Trip} trip - their trip
 * @returns {void}
 */
function stopWaiting(state, trip) {
  if (trip.waitingSince === null || !trip.line) {
    return;
  }
  const waiting = state.waiting.get(trip.line);
  if (waiting) {
    waiting.delete(trip.person);
  }
}

/**
 * Forgets the trips of people who have left town.
 *
 * @param {Town} town - the simulation state
 * @param {Array<string>} personIds - the ids of the people who left
 * @returns {void}
 */
export function forgetTrips(town, personIds) {
  const state = trafficStateOf(town);
  for (const personId of personIds) {
    const trip = state.trips.get(personId);
    if (trip) {
      stopWaiting(state, trip);
      state.trips.delete(personId);
    }
  }
}

/**
 * Who is at a place customers come to at a moment: inside being served or staying, inside queueing to be served, on
 * their way (booked in, not there yet), and waiting elsewhere for room (for the card).
 *
 * @param {Town} town - the simulation state
 * @param {string} lineId - the production line's id
 * @param {number} clock - the moment
 * @returns {{inside: Array<string>, queueing: Array<string>, coming: Array<string>, waiting: Array<string>}} person
 *   ids
 */
export function lineVisitors(town, lineId, clock) {
  const state = trafficStateOf(town);
  const inside = [];
  const queueing = [];
  const coming = [];
  for (const booking of state.queues.get(lineId) || []) {
    if (booking.leaveAt <= clock) continue;
    if (booking.arriveAt > clock) {
      coming.push(booking.person);
    } else if (clock < booking.serveAt) {
      queueing.push(booking.person);
    } else {
      inside.push(booking.person);
    }
  }
  const waiting = Array.from(state.waiting.get(lineId) || []);
  return { inside, queueing, coming, waiting };
}

/**
 * A person's latest trip, if any (for positions and the card).
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person's id
 * @returns {Trip|null} the trip
 */
export function tripOf(town, personId) {
  return trafficStateOf(town).trips.get(personId) || null;
}

/**
 * Whether someone (a person or a van) due to set off now may go: always without a traffic cap
 * (traffic.maxTrafficAgents 0); with one, only if nobody is already waiting for room on the roads and fewer than the
 * cap are on them.
 *
 * @param {Town} town - the simulation state
 * @param {number} now - the moment
 * @returns {boolean} true if they can set off now
 */
function roomOnTheRoads(town, now) {
  const cap = SETTINGS.traffic.maxTrafficAgents;
  if (!(cap > 0)) {
    return true;
  }
  const state = trafficStateOf(town);
  if (state.roadQueue.length) {
    return false;
  }
  return agentsOnTheRoads(state, now) < cap;
}

/**
 * Under a traffic cap, notes someone setting off on the roads and when they'll be off them again (without a cap
 * nothing is kept).
 *
 * @param {object} state - the traffic state
 * @param {string} key - the person's id, or 'van|' and the van's id
 * @param {number} offAt - when they get off the roads (arrive), as a clock reading
 * @returns {void}
 */
function noteOnTheRoad(state, key, offAt) {
  if (!(SETTINGS.traffic.maxTrafficAgents > 0)) {
    return;
  }
  const offMinute = wholeMinuteOf(offAt);
  state.onRoad.set(key, offMinute);
  let due = state.offRoadAt.get(offMinute);
  if (!due) {
    due = [];
    state.offRoadAt.set(offMinute, due);
  }
  due.push(key);
}

/**
 * How many people and vans are on the roads at a minute, under a traffic cap: those due off the roads by then (they
 * have arrived) are forgotten first, minute by minute since the last count.
 *
 * @param {object} state - the traffic state
 * @param {number} now - the minute (a whole clock reading)
 * @returns {number} how many are on the roads
 */
function agentsOnTheRoads(state, now) {
  for (let minute = state.roadsCountedTo + 1; minute <= now; minute++) {
    const due = state.offRoadAt.get(minute);
    if (!due) {
      continue;
    }
    state.offRoadAt.delete(minute);
    for (const key of due) {
      // only if that's still when they get off (they may have set off again since)
      if (state.onRoad.get(key) === minute) {
        state.onRoad.delete(key);
      }
    }
  }
  state.roadsCountedTo = Math.max(state.roadsCountedTo, now);
  return state.onRoad.size;
}

/**
 * At the start of a minute, under a traffic cap, lets those waiting for room on the roads set off, first come first
 * served, as far as there's room (a person whose place is full then waits for room there instead, as usual).
 *
 * @param {Town} town - the simulation state
 * @param {number} now - the minute (a whole clock reading)
 * @param {Array<TrafficEvent>} events - the events so far, added to
 * @returns {void}
 */
function releaseRoadQueue(town, now, events) {
  const state = trafficStateOf(town);
  const cap = SETTINGS.traffic.maxTrafficAgents;
  while (state.roadQueue.length && agentsOnTheRoads(state, now) < cap) {
    const item = state.roadQueue.shift();
    runDue(town, item, now, events, true);
  }
}

/**
 * How many people and vans are waiting where they are for room on the roads (the traffic cap).
 *
 * @param {Town} town - the simulation state
 * @returns {number} how many are waiting
 */
export function waitingForTheRoads(town) {
  return trafficStateOf(town).roadQueue.length;
}

/**
 * The vans on their way (set off or about to), by id, for positions and the card.
 *
 * @param {Town} town - the simulation state
 * @returns {Map<string, VanTrip>} the vans
 */
export function vanTrips(town) {
  return trafficStateOf(town).vans;
}

/**
 * How many people are walking the roads at a moment.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the moment
 * @returns {number} the walkers
 */
export function walkersOnTheRoads(town, clock) {
  let walking = 0;
  for (const trip of trafficStateOf(town).trips.values()) {
    if (trip.setOffAt !== null && trip.setOffAt <= clock && clock < trip.arriveAt) {
      walking++;
    }
  }
  return walking;
}
