// traffic-view.js: What the page shows of the town's vehicles (stage 5), shared by the map, the cards, the Traffic tab
// and Show me. Everything is read from the one traffic engine the street steps (engineOf), never a copy: a vehicle's
// trip record says whose it is (a person driving, or a truck and the loads it carries), and the engine's view.js says
// why it is going the speed it is.
//
// A truck has no node of its own in the town, so selecting one selects a small stand-in, {kind: 'truck', id, vehicleId},
// which the card draws from the engine while the truck is on the road.

import {
  GOODS, TRAFFIC, clockMinute, engineOf, isRoadOut, secondsPerStreetMinute, tripRecord,
} from '../engine/index.js';
import { describeVehicle, vehiclePlace } from '../engine/traffic/view.js';
import { app } from './state.js';

/**
 * An engine vehicle by its id, or null once it has left the road.
 *
 * @param {number} vehicleId - the engine's vehicle id
 * @returns {object|null} the vehicle
 */
export function vehicleById(vehicleId) {
  if (!app.town) {
    return null;
  }
  const engine = engineOf(app.town);
  return engine.vehicles.find(vehicle => vehicle.id === vehicleId) || null;
}

/**
 * The stand-in node a truck is selected by (its card, the map's ring and the card's place on the screen).
 *
 * @param {number} vehicleId - the engine's vehicle id
 * @returns {{kind: string, id: string, vehicleId: number, name: string}} the stand-in
 */
export function truckNode(vehicleId) {
  return { kind: 'truck', id: `truck:${vehicleId}`, vehicleId, name: 'Truck' };
}

/**
 * Where a vehicle is on the map, in tiles (the engine works in metres).
 *
 * @param {object} vehicle - an engine vehicle
 * @returns {{x: number, y: number}} the point
 */
export function vehicleTile(vehicle) {
  const place = vehiclePlace(engineOf(app.town), vehicle);
  return { x: place.x / TRAFFIC.tileMetres, y: place.y / TRAFFIC.tileMetres };
}

/**
 * Movement seconds as street minutes (the street clock runs faster than the movement in it).
 *
 * @param {number} seconds - seconds of movement time
 * @returns {number} street minutes
 */
export function streetMinutesOf(seconds) {
  return seconds / secondsPerStreetMinute();
}

/**
 * What the page knows about one vehicle: the engine's description (its speed, reason and the sentence saying why) and
 * its trip record (a person's leg, or a truck and its loads).
 *
 * @param {number} vehicleId - the engine's vehicle id
 * @returns {{description: object, record: (object|null), stopped: boolean}|null} or null once it has left the road
 */
export function vehicleFacts(vehicleId) {
  const engine = engineOf(app.town);
  const description = describeVehicle(engine, vehicleId);
  if (!description) {
    return null;
  }
  const record = tripRecord(app.town, description.trip.id);
  const stopped = description.speedKmh < engine.config.junctions.stoppedSpeed * 3.6 || description.stoppedFor > 0;
  return { description, record, stopped };
}

/**
 * The engine vehicle a person is driving now, or null (walking, or indoors).
 *
 * @param {object} position - their position (engine personPosition)
 * @returns {object|null} the facts (vehicleFacts), or null
 */
export function carOfPosition(position) {
  if (!position || !position.driving || position.vehicleId === null) {
    return null;
  }
  return vehicleFacts(position.vehicleId);
}

/**
 * The loads a truck carries, from its trip record (an empty truck on its way back carries none).
 *
 * @param {object|null} record - the truck's trip record
 * @returns {Array<object>} the loads still on the way (economy/loads.js), in the truck's order
 */
export function loadsOnTruck(record) {
  if (!record || !record.loads) {
    return [];
  }
  const loads = [];
  for (const loadId of record.loads) {
    const load = app.town.loads && app.town.loads[loadId];
    if (load) {
      loads.push(load);
    }
  }
  return loads;
}

/**
 * The engine vehicle carrying a load, or null (still waiting for a truck, or landed).
 *
 * @param {string} loadId - the load's id
 * @returns {object|null} the vehicle
 */
export function vehicleCarrying(loadId) {
  const town = app.town;
  const engine = engineOf(town);
  for (const vehicle of engine.vehicles) {
    const record = tripRecord(town, vehicle.trip.id);
    if (record && record.loads && record.loads.includes(loadId)) {
      return vehicle;
    }
  }
  return null;
}

/**
 * The junction a vehicle is held at: the one its lane runs into, when it is waiting at it or queueing for it.
 *
 * @param {object} vehicle - an engine vehicle
 * @returns {{x: number, y: number}|null} the junction's tile, or null when the vehicle isn't held at one
 */
export function heldJunctionOf(vehicle) {
  const engine = engineOf(app.town);
  const lane = engine.network.lanes.get(vehicle.route[vehicle.index]);
  const junction = engine.network.junctions.get(lane.toNode || lane.junctionId);
  if (!junction || junction.kind !== 'junction' || vehicle.reason === 'cruising') {
    return null;
  }
  return { x: Math.floor(junction.x / TRAFFIC.tileMetres), y: Math.floor(junction.y / TRAFFIC.tileMetres) };
}

/**
 * Where a vehicle is held, as a few tiles to frame on the map: the junction it is waiting at or queueing for
 * (heldJunctionOf), otherwise the vehicle itself.
 *
 * @param {object} vehicle - an engine vehicle
 * @returns {{x: number, y: number, w: number, h: number}} the tiles
 */
export function heldPlaceOf(vehicle) {
  const at = heldJunctionOf(vehicle) || vehicleTile(vehicle);
  return { x: Math.floor(at.x) - 1, y: Math.floor(at.y) - 1, w: 3, h: 3 };
}

/**
 * How long a load has been on the way, in street minutes.
 *
 * @param {object} load - the load
 * @returns {number} street minutes
 */
export function minutesOnTheWay(load) {
  return Math.max(0, clockMinute(app.town) - load.orderedMinute);
}

/**
 * A load in a few words: "12 sacks of flour".
 *
 * @param {object} load - the load
 * @returns {string} the words
 */
export function loadWords(load) {
  const good = GOODS[load.good];
  if (!good) {
    return `${load.units} ${load.good}`;
  }
  let unit = good.unit || 'unit';
  if (load.units !== 1) {
    unit = unit + 's';
  }
  return `${load.units} ${unit} of ${good.label.toLowerCase()}`;
}

/**
 * Whether a place is the road out (a gateway) rather than a building.
 *
 * @param {string} placeId - a building's or gateway's id
 * @returns {boolean} true for the road out
 */
export function isRoadOutPlace(placeId) {
  return isRoadOut(app.town, placeId);
}
