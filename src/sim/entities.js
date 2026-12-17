// entities.js: The things in a town, as classes. Every node shares Entity (an id, a name, cash, flows and a decision log);
// Household, Business, Home and Outside add their own defaults. `kind` stays a plain field ('household', 'firm',
// 'residence', 'world') because the page and the config files use it.
//
// TRACKED fields are the ones the town's queries depend on (who works where, who lives where, which businesses are open,
// how many staff they want, what they pay, who owns what). Setting one to a new value tells the town's index, which drops
// its cached query results (queries.js). So queries are computed once per change instead of once per call, and code can
// keep assigning `h.job = f.id` as before.

/**
 * The whole simulation state for one town, made by createTown() (town.js). Every sim function takes it first.
 *
 * @typedef {object} Town
 * @property {number} day - days since the start
 * @property {function(): number} rng - the town's random numbers in [0, 1); every random draw goes through it
 * @property {Array<Entity>} nodes - every household, business, home and the outside world, in the order they were added
 * @property {Object<string, Entity>} byId - the same nodes by id ('world' is the outside world)
 * @property {TownIndex} index - cached query results (queries.js)
 * @property {function(object): Entity} add - adds a node made from a plain description ({kind, ...})
 * @property {object} world - outside market state: price indices (idx), their levels (mean), depth, netImports
 * @property {object} culture - the outside culture newcomers' attitudes are drawn from
 * @property {Object<string, number>} avail - share of each utility's demand the town can get today (1 = all)
 * @property {Object<string, number>} svcPrice - today's blended price of each utility (local and imported)
 * @property {Array<object>} log - the town's event log, newest first
 * @property {Array<object>} transfers - today's payments; goods - today's shipments (for drawing)
 * @property {Array<object>} history - one row a day for the charts
 */

/** Fields the town's cached queries depend on; setting one to a new value drops the cache. */
export const TRACKED_FIELDS = ['job', 'home', 'gone', 'open', 'wanted', 'wage', 'owner', 'landlord'];

/**
 * What every node in a town shares. The tracked fields above are accessors on this prototype: each stores its value
 * in a hidden '_field' property and tells the town's index when it changes.
 */
export class Entity {
  /**
   * @param {TownIndex} index - the town's query cache, told whenever a tracked field changes
   */
  constructor(index) {
    Object.defineProperty(this, '_index', { value: index, writable: true, enumerable: false });
  }

  /**
   * Set a tracked field. A new value drops the town's cached query results.
   *
   * @param {string} field - one of TRACKED_FIELDS
   * @param {*} value - the new value
   */
  _set(field, value) {
    const storedAs = '_' + field;
    if (this[storedAs] === value) return;
    this[storedAs] = value;
    if (this._index) this._index.invalidate();
  }
}

for (const field of TRACKED_FIELDS) {
  Object.defineProperty(Entity.prototype, field, {
    get() {
      return this['_' + field];
    },
    set(value) {
      this._set(field, value);
    },
  });
}

/** A household: shares a budget, a home and a job; buys food, shelter and services. kind 'household'. */
export class Household extends Entity {}

/** A business (shop, restaurant, farm, utility, exporter): makes one good at one quality. kind 'firm'. */
export class Business extends Entity {}

/** A block of homes (or one house): rented out or lived in by its owner. kind 'residence'. */
export class Home extends Entity {}

/** The outside world: sells imports, buys exports, has unlimited cash. kind 'world'. */
export class Outside extends Entity {}

/** The class for each kind of node. */
export const ENTITY_CLASSES = { household: Household, firm: Business, residence: Home, world: Outside };

/**
 * Create a node of the right class from a plain description.
 *
 * @param {TownIndex} index - the town's query cache
 * @param {object} props - the node's fields, including kind ('household', 'firm', 'residence' or 'world')
 * @returns {Entity} the new node (not yet added to the town; town.add does that)
 */
export function makeEntity(index, props) {
  const EntityClass = ENTITY_CLASSES[props.kind];
  if (!EntityClass) throw new Error(`Unknown kind of node: "${props.kind}"`);
  const entity = new EntityClass(index);
  Object.assign(entity, props);
  return entity;
}

/**
 * The town's index: cached results of queries over its nodes (queries.js), dropped whenever a node is added or a
 * tracked field changes.
 */
export class TownIndex {
  constructor() {
    this.cache = new Map();
  }

  /** Drop every cached result. */
  invalidate() {
    this.cache.clear();
  }

  /**
   * The cached value for a query, computing it if there's none since the last change.
   *
   * @param {string} key - names the query, e.g. 'households'
   * @param {function(): *} compute - works the value out from scratch
   * @returns {*} the value
   */
  get(key, compute) {
    let value = this.cache.get(key);
    if (value === undefined) {
      value = compute();
      this.cache.set(key, value);
    }
    return value;
  }
}
