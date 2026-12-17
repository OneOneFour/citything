// entities.js: The things in a town, as classes. Every node shares Entity (an id, a name, cash, flows and a decision log);
// Household, Business, Home and Outside add their own defaults. `kind` stays a plain field ('household', 'firm',
// 'residence', 'world') because the page and the config files use it.
//
// TRACKED fields are the ones the town's queries depend on (who works where, who lives where, which businesses are open,
// how many staff they want, what they pay, who owns what). Setting one to a new value tells the town's index, which drops
// its cached query results (queries.js). So queries are computed once per change instead of once per call, and code can
// keep assigning `h.job = f.id` as before.

const TRACKED_FIELDS = ['job', 'home', 'gone', 'open', 'wanted', 'wage', 'owner', 'landlord'];

class Entity {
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

class Household extends Entity {}
class Business extends Entity {}
class Home extends Entity {}
class Outside extends Entity {}
const ENTITY_CLASSES = { household: Household, firm: Business, residence: Home, world: Outside };

// Create a node of the right class from a plain description ({kind, ...}) and give it the fields every node has.
function makeEntity(index, props) {
  const Cls = ENTITY_CLASSES[props.kind];
  if (!Cls) throw new Error(`Unknown kind of node: "${props.kind}"`);
  const e = new Cls(index);
  Object.assign(e, props);
  return e;
}

// The town's index: cached results of queries over its nodes, dropped whenever a node is added or a tracked field changes.
class TownIndex {
  constructor() { this.cache = new Map(); }
  invalidate() { this.cache.clear(); }
  // the cached value for key, computing it if there's none since the last change
  get(key, compute) {
    let v = this.cache.get(key);
    if (v === undefined) { v = compute(); this.cache.set(key, v); }
    return v;
  }
}
