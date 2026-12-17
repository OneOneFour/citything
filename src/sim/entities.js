// entities.js: The things in a town, as classes. Every node shares Entity (an id, a name, cash, flows and a decision log);
// Household, Business, Home and Outside add their own defaults. `kind` stays a plain field ('household', 'firm',
// 'residence', 'world') because the page and the config files use it.
//
// TRACKED fields are the ones the town's queries depend on (who works where, who lives where, which businesses are open,
// how many staff they want, what they pay, who owns what). Setting one to a new value tells the town's index, which drops
// its cached query results (queries.js). So queries are computed once per change instead of once per call, and code can
// keep assigning `h.job = f.id` as before.

/**
 * The whole simulation state for one town, made by createSim() (town.js). Every sim function takes it first.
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

export const TRACKED_FIELDS =['job', 'home', 'gone', 'open', 'wanted', 'wage', 'owner', 'landlord'];

export class Entity {
  constructor(index) {
    Object.defineProperty(this, '_index', { value: index, writable: true, enumerable: false });
  }
  // a new value for a tracked field invalidates the cached queries
  _set(field, value) {
    const k = '_' + field;
    if (this[k] === value) return;
    this[k] = value;
    if (this._index) this._index.invalidate();
  }
}
for (const field of TRACKED_FIELDS) {
  Object.defineProperty(Entity.prototype, field, {
    get() { return this['_' + field]; },
    set(v) { this._set(field, v); },
  });
}

export class Household extends Entity {}
export class Business extends Entity {}
export class Home extends Entity {}
export class Outside extends Entity {}
export const ENTITY_CLASSES = { household: Household, firm: Business, residence: Home, world: Outside };

// Create a node of the right class from a plain description ({kind, ...}) and give it the fields every node has.
export function makeEntity(index, props) {
  const Cls = ENTITY_CLASSES[props.kind];
  if (!Cls) throw new Error(`Unknown kind of node: "${props.kind}"`);
  const e = new Cls(index);
  Object.assign(e, props);
  return e;
}

// The town's index: cached results of queries over its nodes, dropped whenever a node is added or a tracked field changes.
export class TownIndex {
  constructor() { this.cache = new Map(); }
  invalidate() { this.cache.clear(); }
  // the cached value for key, computing it if there's none since the last change
  get(key, compute) {
    let v = this.cache.get(key);
    if (v === undefined) { v = compute(); this.cache.set(key, v); }
    return v;
  }
}
