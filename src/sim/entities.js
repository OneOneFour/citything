// entities.js: The things in a town, as classes. Every node shares Entity (an id, a name, cash, flows and a decision log);
// Household, Business, Home and Outside add their own defaults. `kind` stays a plain field ('household', 'firm',
// 'residence', 'world') because the page and the config files use it.
//
// A business runs one or more PRODUCTION LINES (Line): each makes one product by one recipe, with its own staff, wage,
// price, capacity and daily tallies. The business holds what the lines share: one till (cash), one owner, one quality,
// open or closed together, its place on the map and its decision log. A line is not a node of the town (it isn't in
// town.nodes), but it is in town.byId under its own id ('n12:kitchen'), so jobs, payments and sales can name it; its
// shared fields read and write the business's (FORWARDED_TO_BUSINESS).
//
// TRACKED fields are the ones the town's queries depend on (who works where, who lives where, which businesses are open,
// how many staff each line wants, what it pays, who owns what). Setting one to a new value tells the town's index, which
// drops its cached query results (queries.js). So queries are computed once per change instead of once per call, and
// code can keep assigning `household.job = line.id` as before.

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

/** Fields of a node the town's cached queries depend on; setting one to a new value drops the cache. */
export const TRACKED_FIELDS = ['job', 'home', 'gone', 'open', 'owner', 'landlord'];

/** Fields of a production line the town's cached queries depend on (vacancies, wages). */
export const LINE_TRACKED_FIELDS = ['wanted', 'wage'];

/**
 * What nodes and production lines share: a link to the town's query cache, and tracked fields (see defineTrackedFields)
 * that tell it when they change.
 */
export class Tracked {
  /**
   * @param {TownIndex} index - the town's query cache, told whenever a tracked field changes
   */
  constructor(index) {
    Object.defineProperty(this, '_index', { value: index, writable: true, enumerable: false });
  }

  /**
   * Set a tracked field. A new value drops the town's cached query results.
   *
   * @param {string} field - a tracked field's name
   * @param {*} value - the new value
   */
  _set(field, value) {
    const storedAs = '_' + field;
    if (this[storedAs] === value) return;
    this[storedAs] = value;
    if (this._index) this._index.invalidate();
  }
}

/**
 * Make fields tracked on a class: each becomes an accessor on its prototype that stores the value in a hidden '_field'
 * property and tells the town's index when it changes.
 *
 * @param {object} prototype - the prototype of a class that extends Tracked
 * @param {Array<string>} fields - the fields to track
 * @returns {void}
 */
function defineTrackedFields(prototype, fields) {
  for (const field of fields) {
    Object.defineProperty(prototype, field, {
      get() {
        return this['_' + field];
      },
      set(value) {
        this._set(field, value);
      },
    });
  }
}

/** What every node in a town shares. The tracked fields above are accessors on this prototype. */
export class Entity extends Tracked {}

defineTrackedFields(Entity.prototype, TRACKED_FIELDS);

/** A household: shares a budget, a home and a job; buys food, shelter and services. kind 'household'. */
export class Household extends Entity {}

/**
 * A business (shop, restaurant, farm, utility, exporter) of one kind from the business catalogue (its type): runs one
 * production line for each line of its catalogue entry, all at the business's quality and paid from its one till.
 * kind 'firm'.
 */
export class Business extends Entity {
  /**
   * @param {TownIndex} index - the town's query cache
   */
  constructor(index) {
    super(index);
    this.lines = [];
  }
}

// Compatibility layer for the current inspector (src/ui.js), which still shows a business as if it made one product:
// each of these per-line fields reads the business's first line (business.lines[0]). Only the page should use them; the
// simulation works on lines. To be removed when the inspector shows lines (Stage 3).
export const INSPECTOR_LINE_FIELDS = [
  'recipeKey', 'cuisine', 'profile', 'wanted', 'wage', 'price', 'cost', 'target', 'util', 'vacantDays', 'expectUnits',
  'exportPays', 'exportInputs', 'plan', 'cr', 'demEMA', 'made', 'capT', 'capPlan', 'capEMA', 'servedT', 'servedEMA',
  'unmetT', 'unmetEMA', 'wasteT', 'revEMA', 'inputs', 'from', 'left', 'eff', 'speed', 'inputScale', 'ingredientFactors',
  'limitBy', 'wdpu', 'secondaryY', 'ph', 'status',
];

for (const field of INSPECTOR_LINE_FIELDS) {
  Object.defineProperty(Business.prototype, field, {
    get() {
      return this.lines[0][field];
    },
  });
}

/**
 * A production line inside a business: one recipe (its recipeKey, cuisine and profile: its set-up from the business
 * catalogue), its own staff (households whose job is its id), wage, price, capacity and today's tallies. Lines of one business hire, set wages and set prices
 * separately, but share the business's till, owner, quality and open/closed state (FORWARDED_TO_BUSINESS).
 *
 * Its own money tallies (paidInT and paidOutT: what it was paid and what it paid today) give its profit. Dividends,
 * investment and debts go to and from the business, never a line, so they never touch a line's tallies.
 */
export class Line extends Tracked {
  /**
   * @param {TownIndex} index - the town's query cache
   * @param {Business} business - the business it belongs to
   * @param {string} key - its name within the business, e.g. 'kitchen'; its id is the business's id, ':' and the key
   */
  constructor(index, business, key) {
    super(index);
    Object.defineProperty(this, 'business', { value: business, enumerable: false });
    this.id = business.id + ':' + key;
    this.key = key;
    this.paidInT = 0;
    this.paidOutT = 0;
  }
}

defineTrackedFields(Line.prototype, LINE_TRACKED_FIELDS);

// What a line shares with its business: reading or setting one of these on a line reads or sets the business's. So
// kind checks and isOpen() work on a line, pay() moves money in and out of the one till and records the flows on the
// business, and decide() writes to the business's decision log.
export const FORWARDED_TO_BUSINESS = [
  'kind', 'open', 'gone', 'quality', 'owner', 'name', 'emoji', 'x', 'y', 'taste', 'age', 'days', 'cash',
  'inT', 'outT', 'inByCategory', 'outByCategory', 'inE', 'outE', 'yIn', 'yOut', 'decisions',
];

for (const field of FORWARDED_TO_BUSINESS) {
  Object.defineProperty(Line.prototype, field, {
    get() {
      return this.business[field];
    },
    set(value) {
      this.business[field] = value;
    },
  });
}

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
