// movement.js: Where people and trucks are at any moment, worked out from today's stops and trucks (trips.js) and the
// street clock, with no step-by-step movement: someone between setting off and arriving is (time since setting off ÷
// the walk's minutes) of the way along their route; otherwise they're inside the place they last reached (home before
// their first stop). So the page can ask for any moment, fractions included, and draw smoothly between frames.
//
// Positions are in tiles, at tile centres: someone on road tile (x, y) is at (x + 0.5, y + 0.5). Someone inside a
// building is placed at its entrance (moving: false); the map doesn't draw them.

import { keyX, keyY, placeTile, routeKeysBetween } from '../world/roadgraph.js';
import { HOME_PURPOSE, WORK_PURPOSE, isMealPurpose } from './demand.js';
import { stopsToday, trucksToday } from './trips.js';

/**
 * Where a person is and what they're doing.
 *
 * @typedef {object} PersonPosition
 * @property {number} x - in tiles (the centre of a tile is its column + 0.5)
 * @property {number} y - in tiles
 * @property {boolean} moving - true while walking; false inside a building
 * @property {string} place - walking: where they're going; inside: where they are
 * @property {string|null} from - walking: where they set off from; inside: null
 * @property {string} purpose - walking: what the walk is for ('work', 'breakfast', 'lunch', 'dinner', 'groceries',
 *   'coffee', 'shopping', 'home'); inside: what they're there for (the purpose of the walk that brought them, or 'home')
 * @property {string} activity - the same, in the map's colour groups: 'home', 'toWork', 'working', 'lunch' (eating
 *   out: any meal, or coffee), 'shopping' (inside a shop or on the way) and 'walking' (on the way home)
 * @property {number} headingX - walking: the direction of their step across (−1, 0 or 1); otherwise 0
 * @property {number} headingY - walking: the direction of their step down (−1, 0 or 1); otherwise 0
 * @property {Stop|null} stop - walking: the stop they're walking to; inside: the stop they're at (null at home before
 *   their first walk, or all day)
 */

/**
 * The map's colour group for a purpose, walking or inside.
 *
 * @param {string} purpose - the purpose
 * @param {boolean} moving - true while walking
 * @returns {string} 'home', 'toWork', 'working', 'lunch', 'shopping' or 'walking'
 */
function activityOf(purpose, moving) {
  if (purpose === WORK_PURPOSE) {
    return moving ? 'toWork' : 'working';
  }
  if (purpose === HOME_PURPOSE) {
    return moving ? 'walking' : 'home';
  }
  // meals (breakfast, lunch, dinner) and coffee share the map's colour for eating out
  if (isMealPurpose(purpose) || purpose === 'coffee') {
    return 'lunch';
  }
  return 'shopping';
}

/**
 * The centre of a tile, from its key.
 *
 * @param {number} key - a tile key
 * @returns {{x: number, y: number}} its centre, in tiles
 */
function tileCentre(key) {
  return { x: keyX(key) + 0.5, y: keyY(key) + 0.5 };
}

/**
 * Someone inside a building: placed at its entrance (or its lot's middle if it has none).
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - the building's id
 * @param {string} purpose - what they're there for
 * @param {Stop|null} stop - the stop they're at
 * @returns {PersonPosition} the position
 */
function insidePosition(town, placeId, purpose, stop) {
  let centre = { x: 0, y: 0 };
  const entrance = placeTile(town, placeId);
  const building = town.byId[placeId];
  if (entrance >= 0) {
    centre = tileCentre(entrance);
  } else if (building && building.lot) {
    centre = { x: building.lot.x + building.lot.w / 2, y: building.lot.y + building.lot.h / 2 };
  }
  return {
    x: centre.x, y: centre.y, moving: false, place: placeId, from: null, purpose,
    activity: activityOf(purpose, false), headingX: 0, headingY: 0, stop,
  };
}

/**
 * Where something is along a route at a share of the way: between the centres of the two tiles it's between.
 *
 * @param {Array<number>} route - the route's tile keys
 * @param {number} share - how far along, from 0 to 1
 * @returns {{x: number, y: number, headingX: number, headingY: number}} the position and direction
 */
function alongRoute(route, share) {
  const steps = route.length - 1;
  if (steps <= 0) {
    const only = tileCentre(route[0]);
    return { x: only.x, y: only.y, headingX: 0, headingY: 0 };
  }
  const travelled = Math.min(steps, Math.max(0, share * steps));
  const index = Math.min(steps - 1, Math.floor(travelled));
  const fraction = travelled - index;
  const from = tileCentre(route[index]);
  const to = tileCentre(route[index + 1]);
  const headingX = to.x - from.x;
  const headingY = to.y - from.y;
  return { x: from.x + headingX * fraction, y: from.y + headingY * fraction, headingX, headingY };
}

/**
 * Where a person is at a moment, and what they're doing.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} time - the moment, in street minutes since the town began (fractions allowed)
 * @returns {PersonPosition} where they are
 */
export function personPosition(town, person, time) {
  const household = town.byId[person.household];
  const homeId = household ? household.home : null;
  const stops = stopsToday(town, person.id);
  let previous = null;
  for (const stop of stops) {
    if (time < stop.setOffAt) {
      break;
    }
    if (time < stop.arriveAt) {
      const route = routeKeysBetween(town, stop.from, stop.place);
      if (!route) {
        return insidePosition(town, stop.place, stop.purpose, stop);
      }
      const share = (time - stop.setOffAt) / (stop.arriveAt - stop.setOffAt);
      const where = alongRoute(route, share);
      return {
        x: where.x, y: where.y, moving: true, place: stop.place, from: stop.from,
        purpose: stop.purpose,
        activity: activityOf(stop.purpose, true), headingX: where.headingX, headingY: where.headingY, stop,
      };
    }
    previous = stop;
  }
  if (previous) {
    return insidePosition(town, previous.place, previous.purpose, previous);
  }
  return insidePosition(town, homeId, HOME_PURPOSE, null);
}

/**
 * Everyone walking at a moment, with where they are.
 *
 * @param {Town} town - the simulation state
 * @param {number} time - the moment, in street minutes since the town began
 * @param {Array<Person>} everyone - the people to look at (people(town))
 * @returns {Array<{person: Person, position: PersonPosition}>} the walkers
 */
export function walkersAt(town, time, everyone) {
  const walkers = [];
  for (const person of everyone) {
    const position = personPosition(town, person, time);
    if (position.moving) {
      walkers.push({ person, position });
    }
  }
  return walkers;
}

/**
 * How many people are inside each building at a moment (at home, at work, eating or shopping), by building id.
 *
 * @param {Town} town - the simulation state
 * @param {number} time - the moment, in street minutes since the town began
 * @param {Array<Person>} everyone - the people to count (people(town))
 * @returns {Map<string, number>} building id → people inside
 */
export function peopleInside(town, time, everyone) {
  const inside = new Map();
  for (const person of everyone) {
    const position = personPosition(town, person, time);
    if (position.moving || !position.place) continue;
    inside.set(position.place, (inside.get(position.place) || 0) + 1);
  }
  return inside;
}

/**
 * Who is inside a building at a moment, and why.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - the building's id
 * @param {number} time - the moment, in street minutes since the town began
 * @param {Array<Person>} everyone - the people to look at (people(town))
 * @returns {Array<{person: Person, position: PersonPosition}>} the people inside
 */
export function peopleInsidePlace(town, placeId, time, everyone) {
  const inside = [];
  for (const person of everyone) {
    const position = personPosition(town, person, time);
    if (!position.moving && position.place === placeId) {
      inside.push({ person, position });
    }
  }
  return inside;
}

/**
 * Where a truck is on the roads at a moment.
 *
 * @typedef {object} TruckPosition
 * @property {Truck} truck - the truck trip
 * @property {number} x - in tiles
 * @property {number} y - in tiles
 * @property {number} headingX - the direction it's driving across (−1, 0 or 1)
 * @property {number} headingY - the direction it's driving down (−1, 0 or 1)
 * @property {boolean} loaded - true on the way to the buyer, false on the way back
 */

/**
 * Every truck on the roads at a moment (set off and not yet back), with where it is.
 *
 * @param {Town} town - the simulation state
 * @param {number} time - the moment, in street minutes since the town began
 * @returns {Array<TruckPosition>} the trucks, in a fixed order
 */
export function trucksAt(town, time) {
  const positions = [];
  for (const truck of trucksToday(town)) {
    if (time < truck.setOffAt || time >= truck.backAt) {
      continue;
    }
    let route = null;
    let share = 0;
    const loaded = time < truck.arriveAt;
    if (loaded) {
      route = routeKeysBetween(town, truck.from, truck.to);
      share = (time - truck.setOffAt) / Math.max(1e-9, truck.arriveAt - truck.setOffAt);
    } else {
      route = routeKeysBetween(town, truck.to, truck.from);
      share = (time - truck.arriveAt) / Math.max(1e-9, truck.backAt - truck.arriveAt);
    }
    if (!route) continue;
    const where = alongRoute(route, share);
    positions.push({ truck, x: where.x, y: where.y, headingX: where.headingX, headingY: where.headingY, loaded });
  }
  return positions;
}
