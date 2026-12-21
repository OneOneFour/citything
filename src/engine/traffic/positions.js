// positions.js: Where people, cars and trucks are now, for the page (stage 5; replaces stage 2's movement.js, which
// worked positions out from the planned times). Someone on a leg is wherever the traffic engine has their walker or
// their car; anyone else is inside the place they last reached (home before their first leg), placed at its entrance.
//
// Positions are in tiles (the engine's metres ÷ traffic.jsonc tileMetres), so the map draws them as before. They are
// worked out once per engine step and kept (the page asks for them many times a frame).

import { TRAFFIC } from '../core/config.js';
import { people } from '../core/queries.js';
import { keyX, keyY, placeTile } from '../world/roadgraph.js';
import { HOME_PURPOSE, WORK_PURPOSE, isMealPurpose } from './demand.js';
import { engineOf, legOf, placeOfPerson, trafficOf } from './town-traffic.js';
import { vehiclePlace } from './view.js';

/**
 * Where a person is and what they're doing.
 *
 * @typedef {object} PersonPosition
 * @property {number} x - in tiles
 * @property {number} y - in tiles
 * @property {boolean} moving - true while on a leg (walking or driving)
 * @property {boolean} driving - true while in a car
 * @property {string} place - on a leg: where they're going; inside: where they are
 * @property {string|null} from - on a leg: where they set off from; inside: null
 * @property {string} purpose - on a leg: what it is for; inside: what they're there for ('home' at home)
 * @property {string} activity - the map's colour group: 'home', 'toWork', 'working', 'lunch', 'shopping', 'walking'
 * @property {number} headingX - on a leg: the direction across (from −1 to 1); otherwise 0
 * @property {number} headingY - on a leg: the direction down; otherwise 0
 * @property {Stop|null} stop - the stop they're going to, or at (null at home before their first leg)
 * @property {number|null} vehicleId - the engine's vehicle id while driving
 * @property {number|null} walkerId - the engine's walker id while walking
 */

/**
 * The map's colour group for a purpose, on a leg or inside.
 *
 * @param {string} purpose - the purpose
 * @param {boolean} moving - true on a leg
 * @returns {string} the group
 */
function activityOf(purpose, moving) {
  if (purpose === WORK_PURPOSE) {
    return moving ? 'toWork' : 'working';
  }
  if (purpose === HOME_PURPOSE) {
    return moving ? 'walking' : 'home';
  }
  if (isMealPurpose(purpose) || purpose === 'coffee') {
    return 'lunch';
  }
  return 'shopping';
}

// the engine's walkers and vehicles by trip id, worked out once per step
const lookup = { engine: null, steps: -1, walkers: new Map(), vehicles: new Map() };

/**
 * The engine's walkers and vehicles by trip id, as of its latest step.
 *
 * @param {Town} town - the simulation state
 * @returns {{walkers: Map<string, object>, vehicles: Map<string, object>}} the lookups
 */
function onTheMove(town) {
  const engine = engineOf(town);
  const steps = trafficOf(town).steps;
  if (lookup.engine === engine && lookup.steps === steps) {
    return lookup;
  }
  lookup.engine = engine;
  lookup.steps = steps;
  lookup.walkers = new Map();
  lookup.vehicles = new Map();
  for (const walker of engine.walkers) {
    lookup.walkers.set(walker.trip.id, walker);
  }
  for (const vehicle of engine.vehicles) {
    lookup.vehicles.set(vehicle.trip.id, vehicle);
  }
  return lookup;
}

/**
 * Someone inside a building, placed at its entrance (or the middle of its lot if it has none).
 *
 * @param {Town} town - the simulation state
 * @param {string|null} placeId - the building's id
 * @param {string} purpose - what they're there for
 * @param {Stop|null} stop - the stop they're at
 * @returns {PersonPosition} the position
 */
function insidePosition(town, placeId, purpose, stop) {
  let x = 0;
  let y = 0;
  const entrance = placeId ? placeTile(town, placeId) : -1;
  const building = placeId ? town.byId[placeId] : null;
  if (entrance >= 0) {
    x = keyX(entrance) + 0.5;
    y = keyY(entrance) + 0.5;
  } else if (building && building.lot) {
    x = building.lot.x + building.lot.w / 2;
    y = building.lot.y + building.lot.h / 2;
  }
  return {
    x, y, moving: false, driving: false, place: placeId, from: null, purpose, activity: activityOf(purpose, false),
    headingX: 0, headingY: 0, stop, vehicleId: null, walkerId: null,
  };
}

/**
 * Where a person is now, and what they're doing.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {PersonPosition} where they are
 */
export function personPosition(town, person) {
  const state = trafficOf(town);
  const stops = state.stops[person.id] || [];
  const leg = legOf(town, person.id);
  if (leg) {
    let stop = null;
    if (leg.record.day === state.day) {
      stop = stops[leg.record.index] || null;
    }
    const moving = onTheMove(town);
    const tile = TRAFFIC.tileMetres;
    const base = {
      moving: true, place: leg.record.to, from: leg.record.from, purpose: leg.record.purpose,
      activity: activityOf(leg.record.purpose, true), stop, vehicleId: null, walkerId: null, driving: false,
    };
    const walker = moving.walkers.get(leg.id);
    if (walker) {
      const edge = engineOf(town).walkGraph.edges.get(walker.path[walker.index].edgeId);
      let headingX = 0;
      let headingY = 0;
      if (edge && edge.points.length > 1) {
        const first = edge.points[0];
        const last = edge.points[edge.points.length - 1];
        const length = Math.max(1e-9, Math.hypot(last.x - first.x, last.y - first.y));
        const sign = walker.path[walker.index].forward ? 1 : -1;
        headingX = sign * (last.x - first.x) / length;
        headingY = sign * (last.y - first.y) / length;
      }
      return Object.assign(base, { x: walker.x / tile, y: walker.y / tile, headingX, headingY, walkerId: walker.id });
    }
    const vehicle = moving.vehicles.get(leg.id);
    if (vehicle) {
      const place = vehiclePlace(engineOf(town), vehicle);
      return Object.assign(base, {
        x: place.x / tile, y: place.y / tile, headingX: place.dx, headingY: place.dy, vehicleId: vehicle.id, driving: true,
      });
    }
    // handed to the engine but not on the road yet (waiting for room to pull out): still at the place they left
    const here = stops[state.at[person.id] ?? -1] || null;
    let purpose = HOME_PURPOSE;
    if (here) {
      purpose = here.purpose;
    }
    return insidePosition(town, leg.record.from, purpose, here);
  }
  const at = state.at[person.id] ?? -1;
  if (at >= 0 && stops[at]) {
    return insidePosition(town, stops[at].place, stops[at].purpose, stops[at]);
  }
  return insidePosition(town, placeOfPerson(town, person.id), HOME_PURPOSE, null);
}

/**
 * Everyone on a leg now, with where they are.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Person>} [everyone] - the people to look at (people(town) if left out)
 * @returns {Array<{person: Person, position: PersonPosition}>} the people on the move
 */
export function walkersAt(town, everyone) {
  const list = [];
  for (const person of everyone || people(town)) {
    const position = personPosition(town, person);
    if (position.moving) {
      list.push({ person, position });
    }
  }
  return list;
}

/**
 * Who is inside a building now, and why.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - the building's id
 * @param {Array<Person>} [everyone] - the people to look at
 * @returns {Array<{person: Person, position: PersonPosition}>} the people inside
 */
export function peopleInsidePlace(town, placeId, everyone) {
  const inside = [];
  for (const person of everyone || people(town)) {
    const position = personPosition(town, person);
    if (!position.moving && position.place === placeId) {
      inside.push({ person, position });
    }
  }
  return inside;
}

/**
 * Where a truck is on the roads now.
 *
 * @typedef {object} TruckPosition
 * @property {Truck} truck - its trip for today
 * @property {number} x - in tiles
 * @property {number} y - in tiles
 * @property {number} headingX - its direction across
 * @property {number} headingY - its direction down
 * @property {boolean} loaded - true on the way to the buyer, false on the way back
 * @property {number} vehicleId - the engine's vehicle id
 */

/**
 * Every truck on the roads now, with where it is.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<TruckPosition>} the trucks
 */
export function trucksAt(town) {
  const state = trafficOf(town);
  const engine = engineOf(town);
  const tile = TRAFFIC.tileMetres;
  const list = [];
  for (const vehicle of engine.vehicles) {
    const record = state.trips[vehicle.trip.id];
    if (!record || record.kind !== 'truck') continue;
    const place = vehiclePlace(engine, vehicle);
    list.push({
      truck: record.truck, x: place.x / tile, y: place.y / tile, headingX: place.dx, headingY: place.dy,
      loaded: record.leg === 'there', vehicleId: vehicle.id,
    });
  }
  return list;
}

/**
 * Every car on the roads now (people driving), with where it is.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{personId: string, x: number, y: number, headingX: number, headingY: number, vehicleId: number}>}
 *   the cars
 */
export function carsAt(town) {
  const state = trafficOf(town);
  const engine = engineOf(town);
  const tile = TRAFFIC.tileMetres;
  const list = [];
  for (const vehicle of engine.vehicles) {
    const record = state.trips[vehicle.trip.id];
    if (!record || record.kind !== 'person') continue;
    const place = vehiclePlace(engine, vehicle);
    list.push({ personId: record.who, x: place.x / tile, y: place.y / tile, headingX: place.dx, headingY: place.dy, vehicleId: vehicle.id });
  }
  return list;
}
