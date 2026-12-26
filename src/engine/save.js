// save.js: Saving a town as one JSON text, and loading it back (stage 3). saveTown(town) gives the town's whole state,
// its random numbers' state (town.randomState) and a format number; loadTown(text) gives back a town that carries on
// exactly as the saved one would have. An open draft is not part of the town and isn't saved; the street clock is
// (town.street), and so is the town's traffic (town.traffic: the day's plan, the legs under way, and from stage 5 the
// engine's vehicles and walkers; the network itself is rebuilt from the map), so everything on the streets carries on
// from where it was.
//
// What in a town isn't plain data, and how each is handled (the list stage 3 asked for):
//   - functions: town.rng, town.add, town.newName and town.travelEstimate. Not saved; attachTownFunctions (town.js)
//     rebuilds them from plain fields: town.randomState (the generator's state) and town.namesGiven.
//   - the town's indexes (town.index: Maps and Sets of who works and lives where). Rebuilt on load from a saved list of
//     ids for each, in their order (the order people lost their jobs, say, decides who is hired first), with where it
//     last placed each household (household._indexedAt, not enumerable).
//   - nodes and production lines are class instances (entities.js), with their tracked fields stored as _field and
//     links that aren't enumerable (a line's business, the index). Saved as plain fields with their class's name;
//     rebuilt as instances of the same class, with the links put back.
//   - links into the config: a production line's profile is its line in the business file, a want's need is its entry
//     in needs.jsonc, and so on. Saved as {"$config": path} and linked to the same config object on load.
//   - objects shared within the state (a purchase listed in two places, a node in town.nodes and town.byId). Saved once
//     with an id ($id) and elsewhere as {"$ref": id}, so they are still one object after loading.
//   - the map's layers are Uint8Arrays, and its conditions a Uint32Array: saved as lists of numbers. Its road graph and routes are caches,
//     not enumerable, so not saved; they are rebuilt when first asked for. Its claim layer (stage 3g: who claims each
//     tile) isn't saved either: it is rebuilt from each farm's and logging camp's own list of tiles (business.claim).
//   - figures cached for the round (town.roundCache, the median wage) are a Map: saved as {"$map": [[key, value], ...]}
//     (and a Set as {"$set": [...]}), so a town saved part-way through a round uses the same figures after loading.
//   - the outside world's cash is Infinity, which JSON can't write: saved as {"$num": "Infinity"}. An undefined field is
//     kept as {"$undef": 1}, so a loaded object has the same keys.
// A save from another format is refused with a plain message; old saves are not converted. Any stage that adds to what
// a town's state holds raises SAVE_FORMAT (plan, section 9).

import { CONFIG } from './core/config.js';
import { ENTITY_CLASSES, ProductionLine } from './core/entities.js';
import { TownIndex } from './core/town-index.js';
import { NEEDS } from './economy/needs.js';
import { attachTownFunctions } from './town.js';
import { rebuildClaimLayer } from './world/claims.js';
import { engineSnapshot } from './traffic/town-traffic.js';

/** The save format. Raise it whenever a town's state gains or changes a field (2: stage 3b, the price history and the settlers; 3: stage 3c, the grid and transformers; 4: stage 3d, pylons, each grid's shares, the counts of asks, and the town water works and its price; 5: stage 3e, what each line was asked for and the fit check's wants; 6: stage 3f, the wires left in the ground (map.wires), each line's recent steps, inputs running short and time lost to commutes, each grid's last 6 hours, and who was on a supplied grid; 7: stage 3g, farms' and logging camps' claimed land, a purchase's check-in and meals out wanted with nowhere open; 8: stage 3h, the flows: what each line plans to make in a check-in and has made of it, each line's and each grid's hourly record in place of the 6-hour steps, the flows run in the current check-in, and each household's last ask for power and water; 9: stage 3i, power and water by the hour: the grid till, each grid's hourly figures and homes' load, households' paid-ahead accounts, plants' busiest hours, pipes (map.pipes) and the lines' and businesses' new fields, with the old allowances, meters and shares gone; 10: stage 3j, the town water price's mode, a public utility with no till of its own, and each line's inputs it couldn't afford; 11: stage 5, the town's traffic: the day's plan and legs under way, the engine's vehicles and walkers, households' drive preferences, workers' arrivals at work, and lines' time lost to lateness; 12: stage 5, goods on the way: the loads, the outbox of loads to carry, each line's count on the way and each business's amount owed on them, with the delivery and export shares and freight rows gone; 13: stage 5b, gateways with no trucks a day, each exporter's count on the way, every business's losing days running, the three houses and bigger flats, low-density land, and wind and oil plants with the wind; 14: stage 5c, the conditions painted on zoned land (map.conditions), with the low-density zone gone, the projects built, the fund in the history, and each good's movements today and yesterday). */
export const SAVE_FORMAT = 14;

// fields of a town that aren't data: rebuilt on load (attachTownFunctions, and the index from its own saved lists)
const NOT_SAVED = ['rng', 'add', 'newName', 'travelEstimate', 'index'];

// the classes a saved object can be, by the name written in the save. The names are written out here, not read from the
// classes, because the minified page shortens every class's own name
const CLASSES = {
  ProductionLine,
  Person: ENTITY_CLASSES.person,
  Household: ENTITY_CLASSES.household,
  Business: ENTITY_CLASSES.firm,
  Home: ENTITY_CLASSES.residence,
  Outside: ENTITY_CLASSES.world,
  TownFund: ENTITY_CLASSES.town,
  GridTill: ENTITY_CLASSES.till,
  Civic: ENTITY_CLASSES.civic,
};

let configPaths = null;

/**
 * Every object in the config, with a path to it ('CONFIG/buildings/businesses/cafe/lines/0', 'NEEDS/3'), worked out
 * once. A town's state links to these objects rather than copying them.
 *
 * @returns {Map<object, string>} object → its path
 */
function configObjectPaths() {
  if (configPaths) {
    return configPaths;
  }
  configPaths = new Map();
  /**
   * Records an object of the config and everything inside it, by path (the first path found wins).
   *
   * @param {*} value - a value in the config
   * @param {string} path - its path
   * @returns {void}
   */
  function visit(value, path) {
    if (value === null || typeof value !== 'object' || configPaths.has(value)) {
      return;
    }
    configPaths.set(value, path);
    for (const key of Object.keys(value)) {
      visit(value[key], path + '/' + key);
    }
  }
  visit(CONFIG, 'CONFIG');
  visit(NEEDS, 'NEEDS');
  return configPaths;
}

/**
 * The config object a path names.
 *
 * @param {string} path - e.g. 'NEEDS/3/goods'
 * @returns {object} the object
 */
function configObjectAt(path) {
  const parts = path.split('/');
  let value = parts[0] === 'NEEDS' ? NEEDS : CONFIG;
  for (let index = 1; index < parts.length; index++) {
    value = value[parts[index]];
    if (value === undefined) {
      throw new Error(`This save refers to "${path}" in the game's settings, which isn't there any more`);
    }
  }
  return value;
}

/**
 * Counts how many times each object (outside the config) is reached from the town's state, so objects reached more
 * than once can be saved once and referred to elsewhere.
 *
 * @param {object} root - the state to save
 * @returns {Map<object, number>} object → times reached
 */
function countReferences(root) {
  const counts = new Map();
  const paths = configObjectPaths();
  /**
   * Counts one value and, on its first visit, what's inside it.
   *
   * @param {*} value - a value of the state
   * @returns {void}
   */
  function visit(value) {
    if (value === null || typeof value !== 'object' || paths.has(value) || ArrayBuffer.isView(value)) {
      return;
    }
    const seen = counts.get(value) || 0;
    counts.set(value, seen + 1);
    if (seen > 0) {
      return;
    }
    for (const key of Object.keys(value)) {
      visit(value[key]);
    }
  }
  visit(root);
  return counts;
}

/**
 * The town's indexes as lists of ids, in their order, with where the index last placed each household (kept on the
 * household, not enumerable: _indexedAt).
 *
 * @param {Town} town - the simulation state
 * @returns {object} the lists
 */
function indexAsIds(town) {
  const index = town.index;
  const indexedAt = [];
  for (const node of town.nodes) {
    if (node.kind === 'household' && node._indexedAt !== undefined) {
      indexedAt.push([node.id, node._indexedAt]);
    }
  }
  const staffByLine = [];
  for (const [lineId, staff] of index.staffByLine) {
    staffByLine.push([lineId, staff.map(person => person.id)]);
  }
  const residentByUnit = [];
  for (const [key, household] of index.residentByUnit) {
    residentByUnit.push([key, household.id]);
  }
  return {
    staffByLine,
    residentByUnit,
    occupantCount: [...index.occupantCount],
    vacantLines: [...index.vacantLines].map(line => line.id),
    freeRentals: [...index.freeRentals].map(home => home.id),
    outOfWork: [...index.outOfWork].map(person => person.id),
    homesDirty: index.homesDirty,
    indexedAt,
  };
}

/**
 * The town's indexes rebuilt from their saved lists of ids.
 *
 * @param {object} saved - the lists (indexAsIds)
 * @param {Object<string, object>} byId - the loaded town's nodes and lines by id
 * @returns {TownIndex} the indexes
 */
function indexFromIds(saved, byId) {
  const index = new TownIndex();
  index.byId = byId;
  for (const [lineId, staffIds] of saved.staffByLine) {
    index.staffByLine.set(lineId, staffIds.map(id => byId[id]));
  }
  for (const [key, householdId] of saved.residentByUnit) {
    index.residentByUnit.set(key, byId[householdId]);
  }
  for (const [homeId, count] of saved.occupantCount) {
    index.occupantCount.set(homeId, count);
  }
  for (const id of saved.vacantLines) {
    index.vacantLines.add(byId[id]);
  }
  for (const id of saved.freeRentals) {
    index.freeRentals.add(byId[id]);
  }
  for (const id of saved.outOfWork) {
    index.outOfWork.add(byId[id]);
  }
  index.homesDirty = saved.homesDirty;
  for (const [householdId, place] of saved.indexedAt) {
    Object.defineProperty(byId[householdId], '_indexedAt', {
      value: place, writable: true, enumerable: false, configurable: true,
    });
  }
  return index;
}

/**
 * Saves a town: its whole state, its random numbers and the format number, as one JSON text.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the save
 */
export function saveTown(town) {
  const state = {};
  for (const key of Object.keys(town)) {
    if (!NOT_SAVED.includes(key)) {
      state[key] = town[key];
    }
  }
  // the traffic engine is a cache on the town; its vehicles and walkers are saved with the plan (stage 5)
  const engine = engineSnapshot(town);
  if (engine) {
    state.traffic = Object.assign({}, town.traffic, { engine });
  }
  const counts = countReferences(state);
  const paths = configObjectPaths();
  const ids = new Map();
  let nextId = 1;

  /**
   * One value of the state as plain JSON (see the top of this file).
   *
   * @param {*} value - the value
   * @param {string} where - its path, for an error message
   * @returns {*} what is written
   */
  function encode(value, where) {
    if (value === undefined) {
      return { $undef: 1 };
    }
    if (typeof value === 'number') {
      if (Number.isFinite(value)) return value;
      return { $num: String(value) };
    }
    if (typeof value === 'function') {
      throw new Error(`Can't save ${where}: it is a function, not data`);
    }
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (paths.has(value)) {
      return { $config: paths.get(value) };
    }
    if (value instanceof Uint8Array) {
      return { $u8: Array.from(value) };
    }
    if (value instanceof Uint32Array) {
      return { $u32: Array.from(value) };
    }
    if (ArrayBuffer.isView(value)) {
      throw new Error(`Can't save ${where}: a ${value.constructor.name} isn't plain data`);
    }
    if (ids.has(value)) {
      return { $ref: ids.get(value) };
    }
    if (value instanceof Map) {
      return { $map: [...value].map((entry, index) => [encode(entry[0], where), encode(entry[1], where + '{' + index + '}')]) };
    }
    if (value instanceof Set) {
      return { $set: [...value].map((item, index) => encode(item, where + '{' + index + '}')) };
    }
    const written = {};
    if (counts.get(value) > 1) {
      ids.set(value, nextId);
      written.$id = nextId;
      nextId++;
    }
    if (Array.isArray(value)) {
      const items = value.map((item, index) => encode(item, where + '[' + index + ']'));
      if (written.$id === undefined) return items;
      written.$array = items;
      return written;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      const className = Object.keys(CLASSES).find(name => CLASSES[name].prototype === prototype);
      if (!className) {
        throw new Error(`Can't save ${where}: a ${prototype.constructor.name} isn't a kind of node the save knows`);
      }
      written.$class = className;
    }
    for (const key of Object.keys(value)) {
      written[key] = encode(value[key], where + '.' + key);
    }
    return written;
  }

  const body = encode(state, 'town');
  return JSON.stringify({ format: SAVE_FORMAT, game: 'city-game-exp', index: indexAsIds(town), town: body });
}

/**
 * Loads a town from a save. A save from another format, or text that isn't a save, is refused with a plain message.
 *
 * @param {string} text - the save (saveTown)
 * @returns {Town} the town, ready to carry on
 * @throws {Error} if the save can't be loaded
 */
export function loadTown(text) {
  let saved;
  try {
    saved = JSON.parse(text);
  } catch (error) {
    throw new Error('This file isn\'t a saved town (it isn\'t readable as a save)');
  }
  if (!saved || saved.game !== 'city-game-exp' || !saved.town) {
    throw new Error('This file isn\'t a saved town');
  }
  if (saved.format !== SAVE_FORMAT) {
    throw new Error(`This town was saved by another version of the game (save format ${saved.format}; this version ` +
      `reads format ${SAVE_FORMAT}), and old saves can't be loaded`);
  }
  const objects = new Map();
  const instances = [];

  /**
   * One written value back as the state's value (the reverse of encode in saveTown).
   *
   * @param {*} value - what was written
   * @returns {*} the value
   */
  function decode(value) {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(decode);
    }
    if (value.$undef) return undefined;
    if (value.$num !== undefined) return Number(value.$num);
    if (value.$config !== undefined) return configObjectAt(value.$config);
    if (value.$u8) return Uint8Array.from(value.$u8);
    if (value.$u32) return Uint32Array.from(value.$u32);
    if (value.$map) return new Map(value.$map.map(entry => [decode(entry[0]), decode(entry[1])]));
    if (value.$set) return new Set(value.$set.map(decode));
    if (value.$ref !== undefined) {
      if (!objects.has(value.$ref)) throw new Error('This save is damaged (a link points at nothing)');
      return objects.get(value.$ref);
    }
    if (value.$array) {
      const list = [];
      objects.set(value.$id, list);
      for (const item of value.$array) list.push(decode(item));
      return list;
    }
    let result = {};
    if (value.$class) {
      result = Object.create(CLASSES[value.$class].prototype);
      instances.push(result);
    }
    if (value.$id !== undefined) objects.set(value.$id, result);
    for (const key of Object.keys(value)) {
      if (key === '$id' || key === '$class') continue;
      result[key] = decode(value[key]);
    }
    return result;
  }

  const town = decode(saved.town);
  town.index = indexFromIds(saved.index, town.byId);
  // the links a node or line keeps out of its data: the index, that it is registered with it, and a line's business
  for (const instance of instances) {
    Object.defineProperty(instance, '_index', { value: town.index, writable: true, enumerable: false });
    Object.defineProperty(instance, '_registered', { value: true, writable: true, enumerable: false });
  }
  for (const node of town.nodes) {
    for (const line of node.lines || []) {
      Object.defineProperty(line, 'business', { value: node, enumerable: false });
    }
  }
  attachTownFunctions(town);
  rebuildClaimLayer(town);
  return town;
}
