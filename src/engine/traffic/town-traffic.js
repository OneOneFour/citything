// town-traffic.js: The town's traffic (stage 5): the traffic engine (sim.js) running on the network built from the
// town's roads (builder-tiles.js), fed with the day's trips, and its finished trips turned into travel messages. It
// replaces stage 2's movers, which walked a planned day at free-flow times.
//
// People's day plan still comes from demand.js (each person's stops), worked out at the start of each street day.
// Trucks come from the economy's outbox of loads (economy/loads.js): each street minute the loads ordered are put on
// trucks at once, and a truck's arrival message names its loads, which the economy lands (goods and payment change
// hands when the truck arrives). A person's plan gives only when each leg may SET OFF: they leave for a stop at its
// planned time, or as soon as they reach the place before it if that is later, and get there when the engine says.
// Each finished leg writes a travel message with its measured minutes; a leg that can't be made at all (no way there,
// or its road taken up under it) writes one that didn't get through (a person's day then ends where they are; a
// truck's loads go back to their senders). Nothing
// vanishes at midnight (owner, 21 Dec 2026): a leg under way when a new street day starts carries on, and the person's
// new day is planned from wherever it gets them.
//
// Each street minute (street.js):
//   beginMinute: at the first minute of a street day the new day is planned (legs under way carry on); then the
//                economy's notices about people (town.streetInbox) are read, and the legs due to set off in
//                this minute are handed to the engine;
//   stepTo:      the engine is stepped in its fixed steps up to a moment of the street clock (the page steps a little
//                each frame; a whole minute is stepsPerMinute steps), and finished trips become messages.
//
// Traffic never reads or changes the economy: it reads the trip table and the map, and hands back messages. The plan
// and the legs under way are plain data on the town (town.traffic); the engine and its network are a cache kept on
// the town (not enumerable), built from the map when first asked for and rebuilt when the roads change.

import { SETTINGS, TRAFFIC, WORLD } from '../core/config.js';
import { people } from '../core/queries.js';
import { driveChance, firstDrivePreference } from '../core/modes.js';
import { hashText } from '../core/util.js';
import { isRoadOut, placeTile, travelMinutes } from '../world/roadgraph.js';
import { buildFromTiles, drivePlacesAtTile, walkPlaceAtTile } from './builder-tiles.js';
import { arrivalStop, planRestOfDay, planStreetDay, streetDraw } from './demand.js';
import { addTrip, createTraffic, replaceNetwork, step } from './sim.js';
import { buildWalkGraph } from './walk.js';

// a street day, in street minutes
const DAY_MINUTES = 1440;

/**
 * Seconds of movement in one street minute (the clock runs time.timeAcceleration times faster than the movement).
 *
 * @returns {number} seconds
 */
export function secondsPerStreetMinute() {
  return 60 / SETTINGS.time.timeAcceleration;
}

/**
 * The engine's steps in one street minute (a whole number: checked when the engine is made).
 *
 * @returns {number} steps
 */
export function stepsPerMinute() {
  const steps = secondsPerStreetMinute() / TRAFFIC.stepSeconds;
  if (Math.abs(steps - Math.round(steps)) > 1e-9) {
    throw new Error(`traffic.jsonc stepSeconds (${TRAFFIC.stepSeconds}) must divide a street minute's ${secondsPerStreetMinute()} seconds of movement evenly`);
  }
  return Math.round(steps);
}

/**
 * The town's traffic plan and legs under way (plain data, saved with the town).
 *
 * @typedef {object} TownTrafficState
 * @property {number|null} day - the street day planned (null: none yet)
 * @property {Object<string, Array<Stop>>} stops - each person's stops today (times in street minutes since the town
 *   began)
 * @property {Object<string, number>} at - the index of the stop each person last reached today (−1: still where the day
 *   started)
 * @property {Object<string, number>} plans - how many times each person's day has been worked out again today (a
 *   departure from an older plan is skipped)
 * @property {Object<string, Array<Array>>} departures - by street minute: ['person', personId, stop index, plan] or
 *   ['truckBack', truck] (an empty truck going back), the legs due to set off in that minute
 * @property {Array<object>} trucks - today's trucks as they set off: {id, from, to, goods, setOffAt, arriveAt (at
 *   the clear-road time)}, for the page
 * @property {Object<string, object>} trips - the legs handed to the engine and not yet finished, by trip id: who, what
 *   for, from, to, mode, when they set off
 * @property {Object<string, string>} going - person id → the trip id of the leg they are on
 * @property {Object<string, string>} where - person id → the place they last got to (kept from day to day)
 * @property {number} nextTrip - the next trip's number
 * @property {number} steps - the engine's steps since the town began
 * @property {{finished: number, failed: number, why: Object<string, number>}} today - legs finished and failed so far
 *   today (people's legs and trucks' deliveries; a truck's drive back isn't counted), with why they failed
 */

/**
 * The town's traffic plan and legs under way.
 *
 * @param {Town} town - the simulation state
 * @returns {TownTrafficState} the state
 */
export function trafficOf(town) {
  if (!town.traffic || town.traffic.version !== 6) {
    town.traffic = {
      version: 6, day: null, stops: {}, at: {}, plans: {}, departures: {}, trucks: [], trips: {}, going: {}, where: {},
      nextTrip: 1, steps: null, today: { finished: 0, failed: 0, why: {} },
    };
  }
  return town.traffic;
}

/**
 * The traffic engine running the town's traffic, made from the map the first time it is asked for, and given a new
 * network whenever the roads have changed since (vehicles and walkers are re-placed: sim.js replaceNetwork).
 *
 * @param {Town} town - the simulation state
 * @returns {object} the engine's traffic (sim.js)
 */
export function engineOf(town) {
  let engine = town.trafficEngine;
  if (!engine) {
    engine = createTraffic(buildFromTiles(town.map, TRAFFIC), TRAFFIC);
    // no trip is given up after a fixed time: one fails only when there is no way (owner, 21 Dec 2026)
    engine.giveUpSeconds = Infinity;
    engine.roadsVersion = town.map.roadsVersion;
    engine.places = new Map();
    const state = trafficOf(town);
    if (state.steps !== null) {
      engine.time = state.steps * TRAFFIC.stepSeconds;
    }
    if (state.engine) {
      // a loaded town: its vehicles and walkers, on the network rebuilt from its map (the same lane and path ids)
      restoreEngine(engine, state.engine);
      delete state.engine;
    }
    Object.defineProperty(town, 'trafficEngine', { value: engine, writable: true, configurable: true, enumerable: false });
    return engine;
  }
  if (engine.roadsVersion !== town.map.roadsVersion) {
    const network = buildFromTiles(town.map, TRAFFIC);
    placeTripsOn(town, engine, network);
    replaceNetwork(engine, network);
    engine.roadsVersion = town.map.roadsVersion;
    engine.places = new Map();
  }
  return engine;
}

// what of the engine is saved with the town (owner, 20 Dec 2026: vehicles and walkers are saved; the network, its
// controls' plans, the walk graph and the route caches are rebuilt from the map)
const SAVED_ENGINE_FIELDS = ['vehicles', 'walkers', 'pending', 'finished', 'nextVehicleId', 'nextWalkerId', 'carry'];

/**
 * The engine's state for a save: its vehicles, walkers and trips not yet started, as plain data (save.js writes the
 * vehicle types as links into traffic.jsonc). Null if the town's traffic hasn't run.
 *
 * @param {Town} town - the simulation state
 * @returns {object|null} the snapshot
 */
export function engineSnapshot(town) {
  const engine = town.trafficEngine;
  if (!engine) {
    return null;
  }
  const snapshot = {};
  for (const field of SAVED_ENGINE_FIELDS) {
    snapshot[field] = engine[field];
  }
  return snapshot;
}

/**
 * Puts a saved snapshot's vehicles, walkers and trips back into a newly made engine.
 *
 * @param {object} engine - the engine (its network built from the loaded map)
 * @param {object} snapshot - from engineSnapshot
 * @returns {void}
 */
function restoreEngine(engine, snapshot) {
  for (const field of SAVED_ENGINE_FIELDS) {
    if (snapshot[field] !== undefined) {
      engine[field] = snapshot[field];
    }
  }
}

/**
 * Where on the network a trip may start or end at a place, by mode: lanes (or a terminal) for a drive, a pavement
 * point (or a kerb) for a walk. Kept on the engine until the network changes.
 *
 * @param {Town} town - the simulation state
 * @param {object} engine - the engine
 * @param {string} placeId - a building's id, a gateway's id or OUTSIDE_PLACE
 * @returns {{driveFrom: Array, driveTo: Array, walk: object|null}} the places (empty or null if none)
 */
function placesOf(town, engine, placeId) {
  const known = engine.places.get(placeId);
  if (known) {
    return known;
  }
  const places = placesOn(town, engine.network, engine.walkGraph, placeId);
  engine.places.set(placeId, places);
  return places;
}

/**
 * Where on a network (and its walk graph) a trip may start or end at a place: placesOf's work, for any network.
 *
 * @param {Town} town - the simulation state
 * @param {object} network - the network
 * @param {object} walkGraph - its walk graph
 * @param {string} placeId - a building's id, a gateway's id or OUTSIDE_PLACE
 * @returns {{driveFrom: Array, driveTo: Array, walk: object|null}} the places
 */
function placesOn(town, network, walkGraph, placeId) {
  const key = placeTile(town, placeId);
  let places = { driveFrom: [], driveTo: [], walk: null };
  if (key >= 0) {
    let towards = null;
    const building = town.byId[placeId];
    if (building && building.lot && !isRoadOut(town, placeId)) {
      const lot = building.lot;
      towards = { x: (lot.x + lot.w / 2) * TRAFFIC.tileMetres, y: (lot.y + lot.h / 2) * TRAFFIC.tileMetres };
    } else {
      towards = { x: (town.map.outside.x + 0.5) * TRAFFIC.tileMetres, y: (town.map.outside.y + 0.5) * TRAFFIC.tileMetres };
    }
    places = {
      driveFrom: drivePlacesAtTile(network, key, true),
      driveTo: drivePlacesAtTile(network, key, false),
      walk: walkPlaceAtTile(network, walkGraph, key, towards),
    };
  }
  return places;
}

/**
 * Before a new network is swapped in: every leg under way or waiting to start is given its places on the new network,
 * from the place ids its record keeps (a road edit can rename the lanes and pavements of a road it splits), so a leg
 * fails only if there is no way at all.
 *
 * @param {Town} town - the simulation state
 * @param {object} engine - the engine (still on its old network)
 * @param {object} network - the new network
 * @returns {void}
 */
function placeTripsOn(town, engine, network) {
  const state = trafficOf(town);
  const walkGraph = buildWalkGraph(network);
  const cache = new Map();
  const on = function (placeId) {
    if (!cache.has(placeId)) {
      cache.set(placeId, placesOn(town, network, walkGraph, placeId));
    }
    return cache.get(placeId);
  };
  const trips = engine.pending.concat(engine.vehicles.map(vehicle => vehicle.trip), engine.walkers.map(walker => walker.trip));
  for (const trip of trips) {
    const record = state.trips[trip.id];
    if (!record) continue;
    if (trip.mode === 'drive') {
      trip.from = driveEnd(on(record.from).driveFrom);
      trip.to = driveEnd(on(record.to).driveTo);
      trip.best = null;
    } else {
      trip.from = on(record.from).walk || { kerb: '' };
      trip.to = on(record.to).walk || { kerb: '' };
    }
  }
}

/**
 * Hands one leg to the engine: a drive between the places' lanes (at a building every lane of its road is offered,
 * and the route picks the best), or a walk between their pavements. A leg with no place on the network fails at once.
 *
 * @param {Town} town - the simulation state
 * @param {object} record - the leg: {kind, who, from, to, purpose, mode, ...}
 * @param {number} minute - the street minute it sets off in
 * @returns {void}
 */
function launch(town, record, minute) {
  const state = trafficOf(town);
  const engine = engineOf(town);
  const id = 't' + state.nextTrip;
  state.nextTrip++;
  record.setOffMinute = minute;
  record.day = state.day;
  state.trips[id] = record;
  const from = placesOf(town, engine, record.from);
  const to = placesOf(town, engine, record.to);
  // each leg sets off at its own step within the minute (from a hash of its id), so a crowd leaving at closing time
  // starts over the minute's steps, not all in its first
  const step = hashText(id) % stepsPerMinute();
  const departAt = (minute + step / stepsPerMinute()) * secondsPerStreetMinute();
  if (record.mode === 'drive') {
    addTrip(engine, {
      id, mode: 'drive', from: driveEnd(from.driveFrom), to: driveEnd(to.driveTo), departAt,
      vehicleType: record.kind === 'truck' ? 'truck' : 'car',
    });
  } else {
    addTrip(engine, { id, mode: 'walk', from: from.walk || { kerb: '' }, to: to.walk || { kerb: '' }, departAt });
  }
  if (record.kind === 'person') {
    state.going[record.who] = id;
  }
}

/**
 * A drive's end for addTrip, from the places at a building or a terminal: a terminal as itself, otherwise every lane
 * offered ({lanes}: the route picks the best).
 *
 * @param {Array<object>} places - from drivePlacesAtTile
 * @returns {object} {terminal}, {lanes: [...]}, or {lanes: []} if none
 */
function driveEnd(places) {
  if (places.length === 1 && places[0].terminal) {
    return places[0];
  }
  return { lanes: places };
}

// ----- The plan for a day ---------------------------------------------------------------------------------------------

/**
 * Adds a departure to the minute it falls in.
 *
 * @param {TownTrafficState} state - the traffic state
 * @param {number} minute - the street minute (whole)
 * @param {Array} entry - the departure
 * @returns {void}
 */
function addDeparture(state, minute, entry) {
  if (!state.departures[minute]) {
    state.departures[minute] = [];
  }
  state.departures[minute].push(entry);
}

/**
 * Moves a list of stops from minutes of the day to minutes since the town began.
 *
 * @param {Array<Stop>} stops - the stops
 * @param {number} from - the first index to move
 * @param {number} dayStart - the street minute the day starts at
 * @returns {void}
 */
function shiftStops(stops, from, dayStart) {
  for (let index = from; index < stops.length; index++) {
    const stop = stops[index];
    stop.setOffAt += dayStart;
    stop.arriveAt += dayStart;
    if (stop.leaveAt !== null) {
      stop.leaveAt += dayStart;
    }
  }
}

/**
 * Plans a street day: every person's stops and every truck trip. Begun part-way through the day (the first time the
 * street runs, or after loading an old save), each person starts at the last stop their plan has them reach by now.
 *
 * @param {Town} town - the simulation state
 * @param {number} day - the street day
 * @param {number} now - the street minute now (since the town began)
 * @returns {void}
 */
function startStreetDay(town, day, now) {
  const state = trafficOf(town);
  state.day = day;
  state.stops = {};
  state.at = {};
  state.plans = {};
  // legs under way carry on; their trucks drive back when they get there (their departures move with them)
  const carried = {};
  for (const minute in state.departures) {
    carried[minute] = state.departures[minute].filter(entry => entry[0] === 'truckBack');
  }
  state.departures = carried;
  state.today = { finished: 0, failed: 0, why: {} };
  // everyone's day is worked out fresh, from the rows as they are now; a newcomer who hasn't walked in yet keeps that
  // notice, so their day still starts with the walk in from the road out
  const arrivals = [];
  for (const personId in town.streetInbox || {}) {
    if (town.streetInbox[personId] === 'arrived') {
      arrivals.push(personId);
    }
  }
  town.streetInbox = {};
  for (const personId of arrivals) {
    town.streetInbox[personId] = 'arrived';
  }
  const dayStart = day * DAY_MINUTES;
  for (const person of people(town)) {
    const row = town.tripTable.people[person.id];
    const where = state.where[person.id];
    if (town.streetInbox[person.id] === 'arrived') {
      state.stops[person.id] = [];
      state.at[person.id] = -1;
      continue;
    }
    if (state.going[person.id] || (row && where && where !== row.home)) {
      // still on the way, or not at home: the rest of their day is planned from where they get to
      state.stops[person.id] = [];
      state.at[person.id] = -1;
      town.streetInbox[person.id] = 'changed';
      continue;
    }
    const stops = planStreetDay(town, person.id, day);
    if (!stops.length) continue;
    shiftStops(stops, 0, dayStart);
    state.stops[person.id] = stops;
    let at = -1;
    while (at + 1 < stops.length && stops[at + 1].arriveAt <= now) {
      at++;
    }
    state.at[person.id] = at;
    scheduleNext(state, person.id, now);
  }
  // today's trucks, listed as they set off (for the page)
  state.trucks = [];
}

/**
 * Schedules a person's next leg: at its planned time, or at the earliest minute if that has passed.
 *
 * @param {TownTrafficState} state - the traffic state
 * @param {string} personId - the person
 * @param {number} earliest - the first street minute it may set off in
 * @returns {void}
 */
function scheduleNext(state, personId, earliest) {
  const stops = state.stops[personId];
  const next = (state.at[personId] ?? -1) + 1;
  if (!stops || next >= stops.length) {
    return;
  }
  const minute = Math.max(earliest, Math.ceil(stops[next].setOffAt));
  addDeparture(state, minute, ['person', personId, next, state.plans[personId] || 0]);
}

/**
 * Where a person is when not on the move: the place of the last stop they reached, or their home.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @returns {string|null} the place's id
 */
export function placeOfPerson(town, personId) {
  const state = trafficOf(town);
  const stops = state.stops[personId];
  const at = state.at[personId] ?? -1;
  if (stops && at >= 0) {
    return stops[at].place;
  }
  if (state.where[personId]) {
    return state.where[personId];
  }
  const row = town.tripTable.people[personId];
  if (row) {
    return row.home;
  }
  return null;
}

/**
 * Works out the rest of a person's day again after a notice from the economy, if they aren't on the move: the stops
 * they've reached stay, and new ones follow from where they are now. A newcomer ('arrived') first walks in from the
 * road out to their home.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {string} notice - 'arrived' or 'changed'
 * @param {number} now - the street minute now (since the town began)
 * @returns {boolean} true if done; false if they're on the move (try again next minute)
 */
function replanPerson(town, personId, notice, now) {
  const state = trafficOf(town);
  const row = town.tripTable.people[personId];
  const person = town.byId[personId];
  if (!row || !person || person.gone) {
    return true;
  }
  if (state.going[personId]) {
    return false;
  }
  const dayStart = state.day * DAY_MINUTES;
  const at = state.at[personId] ?? -1;
  const kept = (state.stops[personId] || []).slice(0, at + 1);
  const done = {};
  for (const stop of kept) {
    const key = stop.place + '|' + stop.purpose;
    done[key] = (done[key] || 0) + 1;
  }
  let here = placeOfPerson(town, personId) || row.home;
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
  for (const stop of planRestOfDay(town, personId, state.day, { place: here, minute: Math.ceil(freeFrom), done })) {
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
  state.plans[personId] = (state.plans[personId] || 0) + 1;
  const all = kept.concat(fresh);
  shiftStops(all, kept.length, dayStart);
  state.stops[personId] = all;
  state.at[personId] = kept.length - 1;
  scheduleNext(state, personId, now);
  return true;
}

// ----- Each minute ----------------------------------------------------------------------------------------------------

/**
 * The start of a street minute: a new day's plan if one begins, the economy's notices, and the legs due to set off.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the street minute beginning (since the town began)
 * @returns {Array<object>} travel messages (none: kept so street.js treats every traffic call alike)
 */
export function beginMinute(town, minute) {
  const state = trafficOf(town);
  const engine = engineOf(town);
  if (state.steps === null) {
    state.steps = minute * stepsPerMinute();
    engine.time = state.steps * TRAFFIC.stepSeconds;
  }
  const day = Math.floor(minute / DAY_MINUTES);
  const messages = [];
  if (state.day !== day) {
    startStreetDay(town, day, minute);
  }
  readStreetInbox(town, minute);
  sampleLaneSpeeds(engine, minute);
  sendLoads(town, minute);
  const due = state.departures[minute];
  if (due) {
    delete state.departures[minute];
    for (const entry of due) {
      launchDeparture(town, entry, minute);
    }
  }
  return messages;
}

/**
 * Reads the economy's notices (town.streetInbox) and works out the rest of each person's day again; a notice about
 * someone on the move stays for the next minute.
 *
 * @param {Town} town - the simulation state
 * @param {number} now - the street minute now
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
 * Hands a due departure to the engine (skipping one from an older plan, or for someone who has left).
 *
 * @param {Town} town - the simulation state
 * @param {Array} entry - the departure
 * @param {number} minute - the street minute now
 * @returns {void}
 */
function launchDeparture(town, entry, minute) {
  const state = trafficOf(town);
  if (entry[0] === 'person') {
    const personId = entry[1];
    const person = town.byId[personId];
    if (!person || person.gone || entry[3] !== (state.plans[personId] || 0) || state.going[personId]) {
      return;
    }
    const stop = state.stops[personId][entry[2]];
    launch(town, {
      kind: 'person', who: personId, index: entry[2], plan: entry[3], from: stop.from,
      to: stop.place, purpose: stop.purpose, mode: modeOfLeg(town, personId, stop, minute),
    }, minute);
    return;
  }
  if (entry[0] === 'truckBack') {
    const truck = entry[1];
    launch(town, {
      kind: 'truck', who: truck.to, leg: 'back', truck, from: truck.to, to: truck.from, purpose: truck.goods.join(','),
      mode: 'drive',
    }, minute);
    return;
  }
}

/**
 * Puts the loads the economy has ordered (town.loadOutbox: economy/loads.js) on trucks, at once: the loads going the
 * same way share a truck up to world.truckSpaces spaces, and each truck carries its loads' ids to where they go.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the street minute now
 * @returns {void}
 */
function sendLoads(town, minute) {
  const outbox = town.loadOutbox;
  if (!outbox || !outbox.length) {
    return;
  }
  const state = trafficOf(town);
  const trucks = [];
  const open = new Map();
  for (const loadId of outbox) {
    const load = town.loads[loadId];
    if (!load) continue;
    const way = load.from + '>' + load.to;
    let truck = open.get(way);
    if (!truck || truck.spaces + load.spaces > WORLD.truckSpaces + 1e-9) {
      truck = { from: load.from, to: load.to, loads: [], goods: [], spaces: 0 };
      open.set(way, truck);
      trucks.push(truck);
    }
    truck.loads.push(loadId);
    truck.spaces += load.spaces;
    if (!truck.goods.includes(load.good)) {
      truck.goods.push(load.good);
    }
  }
  outbox.length = 0;
  for (const truck of trucks) {
    const id = truck.loads[0];
    const free = travelMinutes(town, truck.from, truck.to, 'truck');
    const shown = { id, from: truck.from, to: truck.to, goods: truck.goods, setOffAt: minute, arriveAt: minute + (free || 0) };
    state.trucks.push(shown);
    launch(town, {
      kind: 'truck', who: truck.to, leg: 'there', truck: { id, from: truck.from, to: truck.to, goods: truck.goods },
      loads: truck.loads, from: truck.from, to: truck.to, purpose: truck.goods.join(','), mode: 'drive',
    }, minute);
  }
}

/**
 * Whether a person walks or drives a leg: driven with the chance core/modes.js driveChance gives from their household's
 * drive preference (in their trip table row) and the leg's free-flow walk, by a draw from a hash of (person, minute,
 * where to), never the town's random numbers.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {Stop} stop - the stop the leg goes to
 * @param {number} minute - the street minute it sets off in
 * @returns {string} 'walk' or 'drive'
 */
function modeOfLeg(town, personId, stop, minute) {
  const row = town.tripTable.people[personId];
  let preference = 0;
  if (row && row.drivePreference !== undefined) {
    preference = row.drivePreference;
  } else if (town.byId[personId]) {
    preference = firstDrivePreference(town.byId[personId].household);
  }
  const walk = travelMinutes(town, stop.from, stop.place, 'walk');
  if (walk === null) {
    return 'walk';
  }
  const chance = driveChance(preference, walk);
  if (streetDraw('mode|' + personId + '|' + minute + '|' + stop.place) < chance) {
    return 'drive';
  }
  return 'walk';
}

/**
 * Steps the engine up to a moment of the street clock, in its fixed steps, and turns the trips that finished into
 * travel messages.
 *
 * @param {Town} town - the simulation state
 * @param {number} moment - street minutes since the town began (fractions allowed), no later than the end of the
 *   minute begun last
 * @returns {Array<object>} the travel messages
 */
export function stepTo(town, moment) {
  const state = trafficOf(town);
  const engine = engineOf(town);
  const target = Math.floor(moment * stepsPerMinute() + 1e-6);
  while (state.steps < target) {
    step(engine, TRAFFIC.stepSeconds);
    state.steps++;
  }
  // the engine's clock is the street's (a fraction of a step's rounding never builds up)
  engine.time = state.steps * TRAFFIC.stepSeconds;
  return collectFinished(town, Math.ceil(moment - 1e-9));
}

/**
 * Turns the engine's finished trips into travel messages, and moves each person or truck on: the next leg is
 * scheduled from the next whole minute.
 *
 * @param {Town} town - the simulation state
 * @param {number} nextMinute - the first street minute a next leg may set off in
 * @returns {Array<object>} the travel messages
 */
function collectFinished(town, nextMinute) {
  const state = trafficOf(town);
  const engine = engineOf(town);
  const messages = [];
  if (!engine.finished.length) {
    return messages;
  }
  const finished = engine.finished;
  engine.finished = [];
  for (const result of finished) {
    const record = state.trips[result.id];
    if (!record) continue;
    delete state.trips[result.id];
    if (record.leg === 'back') {
      // a truck's drive back writes no message and isn't counted
      continue;
    }
    if (result.gotThrough) {
      state.today.finished++;
    } else {
      state.today.failed++;
      const why = result.why || 'unknown';
      state.today.why[why] = (state.today.why[why] || 0) + 1;
    }
    const minutes = result.seconds / secondsPerStreetMinute();
    const arrivedAt = record.setOffMinute + minutes;
    let heldAt = null;
    if (result.heldAt) {
      heldAt = { junction: result.heldAt.junction, minutes: result.heldAt.seconds / secondsPerStreetMinute() };
    }
    if (record.kind === 'person') {
      if (state.going[record.who] === result.id) {
        delete state.going[record.who];
      }
      messages.push({
        kind: 'trip', who: record.who, from: record.from, to: record.to, purpose: record.purpose, mode: record.mode,
        minutes, gotThrough: result.gotThrough, arrivedAt, heldAt,
      });
      if (result.gotThrough) {
        state.where[record.who] = record.to;
      }
      // a leg from an earlier plan (or yesterday): where they got to is all that counts (a notice plans the rest)
      if (record.day !== state.day || record.plan !== (state.plans[record.who] || 0)) continue;
      if (result.gotThrough) {
        state.at[record.who] = record.index;
        scheduleNext(state, record.who, nextMinute);
      } else {
        // a leg that can't be made at all: their day ends where they are
        const stops = state.stops[record.who] || [];
        state.stops[record.who] = stops.slice(0, (state.at[record.who] ?? -1) + 1);
      }
      continue;
    }
    if (record.leg === 'there') {
      messages.push({
        kind: 'delivery', who: record.to, from: record.from, to: record.to, purpose: record.purpose, mode: 'drive',
        minutes, gotThrough: result.gotThrough, arrivedAt, heldAt, loads: record.loads || [],
      });
      if (result.gotThrough) {
        addDeparture(state, nextMinute, ['truckBack', record.truck]);
      }
    }
  }
  return messages;
}

// ----- Lane speeds, for the traffic overlay -----

/**
 * Samples, once a street minute, how fast the traffic on each lane is going as a share of what it would go free (its
 * speed ÷ the lane's limit × its type's speedFactor), into the hour's tally. Kept on the engine (a view's cache, not
 * saved): the last view.speedHoursKept street hours (traffic.jsonc).
 *
 * @param {object} engine - the engine
 * @param {number} minute - the street minute
 * @returns {void}
 */
function sampleLaneSpeeds(engine, minute) {
  const hour = Math.floor(minute / 60);
  if (!engine.speedHours) {
    engine.speedHours = [];
  }
  let tally = engine.speedHours[engine.speedHours.length - 1];
  if (!tally || tally.hour !== hour) {
    tally = { hour, lanes: new Map() };
    engine.speedHours.push(tally);
    while (engine.speedHours.length > TRAFFIC.view.speedHoursKept) {
      engine.speedHours.shift();
    }
  }
  for (const vehicle of engine.vehicles) {
    const lane = engine.network.lanes.get(vehicle.route[vehicle.index]);
    if (!lane || lane.kind !== 'link') continue;
    const free = lane.speedLimit * vehicle.params.speedFactor;
    let entry = tally.lanes.get(lane.id);
    if (!entry) {
      entry = { sum: 0, count: 0 };
      tally.lanes.set(lane.id, entry);
    }
    entry.sum += Math.min(1, vehicle.speed / Math.max(0.1, free));
    entry.count++;
  }
}

/**
 * How fast traffic went on each lane, as a share of free flow (1 is free, 0 is stopped): over the last whole street
 * hour (or, before there is one, the hour so far), or over yesterday's 24 hours. A lane nobody drove isn't listed (the
 * overlay shows it as free).
 *
 * @param {Town} town - the simulation state
 * @param {string} when - 'lastHour' or 'yesterday'
 * @returns {Map<string, {share: number, samples: number}>} lane id → its share and how many samples it rests on
 */
export function laneSpeedShares(town, when) {
  const engine = engineOf(town);
  const hours = engine.speedHours || [];
  const shares = new Map();
  if (!hours.length) {
    return shares;
  }
  const now = hours[hours.length - 1].hour;
  let chosen = [];
  if (when === 'yesterday') {
    const yesterday = Math.floor(now / 24) - 1;
    chosen = hours.filter(tally => Math.floor(tally.hour / 24) === yesterday);
  } else if (hours.length > 1) {
    chosen = [hours[hours.length - 2]];
  } else {
    chosen = [hours[0]];
  }
  const totals = new Map();
  for (const tally of chosen) {
    for (const [laneId, entry] of tally.lanes) {
      const total = totals.get(laneId) || { sum: 0, count: 0 };
      total.sum += entry.sum;
      total.count += entry.count;
      totals.set(laneId, total);
    }
  }
  for (const [laneId, total] of totals) {
    shares.set(laneId, { share: total.sum / total.count, samples: total.count });
  }
  return shares;
}

// ----- What the page and tests read -----------------------------------------------------------------------------------

/**
 * A person's stops today (times in street minutes since the town began).
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @returns {Array<Stop>} their stops (empty if they stay at home, or the day isn't planned)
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

/**
 * The leg a person is on now, if any.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @returns {{id: string, record: object}|null} the trip id and its record
 */
export function legOf(town, personId) {
  const state = trafficOf(town);
  const id = state.going[personId];
  if (!id || !state.trips[id]) {
    return null;
  }
  return { id, record: state.trips[id] };
}

/**
 * The record of a trip handed to the engine and not yet finished.
 *
 * @param {Town} town - the simulation state
 * @param {string} tripId - the trip's id
 * @returns {object|null} who, what for, from, to, mode
 */
export function tripRecord(town, tripId) {
  return trafficOf(town).trips[tripId] || null;
}

