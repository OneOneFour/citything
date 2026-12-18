// entities.js: The things in a town, as classes. Every node shares Entity (an id, a name, cash, flows and a decision log);
// Person, Household, Business, Home and Outside add their own defaults. `kind` stays a plain field ('person',
// 'household', 'firm', 'residence', 'world') because the page and the config files use it.
//
// A household is one or two PEOPLE (Person) sharing one budget and one home. Money is the household's: a person holds
// no cash, and their wage is paid to their household. A job belongs to a person, and so do needs, attitudes and
// wellbeing.
//
// A business runs one or more PRODUCTION LINES (ProductionLine): each makes one product by one recipe, with its own staff, wage,
// price, capacity and daily tallies. The business holds what the lines share: one till (cash), one owner, one quality,
// open or closed together, its place on the map and its decision log. A line is not a node of the town (it isn't in
// town.nodes), but it is in town.byId under its own id ('n12:kitchen'), so jobs, payments and sales can name it; its
// shared fields read and write the business's (FORWARDED_TO_BUSINESS).
//
// TRACKED fields are the ones the town's queries depend on (who works where, who lives where, which businesses are open,
// how many staff each line wants, what it pays, who owns what). Setting one to a new value tells the town's index, which
// drops its cached query results (queries.js). So queries are computed once per change instead of once per call, and
// code can simply assign `person.job = line.id`.

/**
 * The whole simulation state for one town, made by createTown() (town.js). Every sim function takes it first.
 *
 * @typedef {object} Town
 * @property {number} day - days since the start: the economy's day (step() counts it)
 * @property {number} clock - game minutes since the start (minute 0 is midnight before the first day; clock.js)
 * @property {number} seed - the seed the town was made with (traffic draws its own random numbers from it)
 * @property {object|null} trafficState - the traffic engine's trips, queues and what's due (traffic/trips.js)
 * @property {Array<object>} tripRequests - trips people have asked for, not yet passed to the traffic (people.js)
 * @property {Map<number, Array<string>>} wakes - who thinks at each fast step (people.js)
 * @property {function(): number} rng - the town's random numbers in [0, 1); every random draw goes through it
 * @property {Array<Entity>} nodes - every person, household, business, home and the outside world, in the order they
 *   were added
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
 * @property {TownMap} map - the map: its tiles, the road to the outside, and which building stands where (space.js)
 */

/** Fields of a node the town's cached queries depend on; setting one to a new value drops the cache. */
export const TRACKED_FIELDS = ['home', 'unit', 'gone', 'open', 'owner', 'landlord'];

/** Fields of a person the town's cached queries depend on (who works where), on top of TRACKED_FIELDS. */
export const PERSON_TRACKED_FIELDS = ['job'];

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

/**
 * A household: one or two adults (members: their ids, in order) sharing a budget and a home; it pays for its home's
 * needs and its people's needs (needs.jsonc) each day, as one purse. Its income is the sum of its members' wages. Its
 * traits are its members' combined (combinedTraits in needs.js: only its value of money is used); needs (what its
 * home and utilities gave it today), shopping (today's shopping, with wentWithout: who went without what) and
 * needsToday (every need, scored, its people's rows added up) are filled in each day. wb and contentment are its
 * people's means; levelFill (how well each level of needs is met, smoothed) gates its people's unlocks. unempDays
 * counts the days nobody in it has had a job. kind 'household'.
 */
export class Household extends Entity {}

/**
 * A person: an adult in a household (household: its id), with their own traits and attitudes (att) (needs.jsonc,
 * drawn once) and a job (job: a production line's id, or null while looking for work; jobSince: the day they
 * started). Their needs are their own: unlocked (the day each need became possible), strength (how much of each they
 * want, growing as they try it), wantsToday (today's wants in whole units, drawn once a day), needsToday (every need
 * scored for them, the home's included), and their wellbeing (wb, also their work speed) and contentment. A person
 * holds no cash: their wage goes to their household. kind 'person'.
 */
export class Person extends Entity {}

defineTrackedFields(Person.prototype, PERSON_TRACKED_FIELDS);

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

/**
 * A production line inside a business: one recipe (its recipeKey, adds: the properties it adds to what it makes, such
 * as a cuisine, with addsKey naming them, and profile: its set-up from the business catalogue), its own staff
 * (people whose job is its id), wage, price, capacity and today's tallies. Lines of one business hire, set wages
 * and set prices separately, but share the business's till, owner, quality and open/closed state
 * (FORWARDED_TO_BUSINESS). A line that let its last worker go while losing money is paused: it doesn't hire
 * until one worker would pay for themselves again.
 *
 * Its own money tallies (paidInT and paidOutT: what it was paid and what it paid today) give its profit. Dividends,
 * investment and debts go to and from the business, never a line, so they never touch a line's tallies.
 */
export class ProductionLine extends Tracked {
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
    this.paused = false;
    // its stores (inventory.js): what it made and hasn't sold, and inputs bought and not used yet
    this.outputStock = {};
    this.inputStock = {};
  }
}

defineTrackedFields(ProductionLine.prototype, LINE_TRACKED_FIELDS);

// What a line shares with its business: reading or setting one of these on a line reads or sets the business's. So
// kind checks and isOpen() work on a line, pay() moves money in and out of the one till and records the flows on the
// business, and decide() writes to the business's decision log. A line stands on its business's lot.
export const FORWARDED_TO_BUSINESS = [
  'kind', 'open', 'gone', 'quality', 'owner', 'name', 'emoji', 'x', 'y', 'lot', 'taste', 'age', 'days', 'cash',
  'inT', 'outT', 'inByCategory', 'outByCategory', 'inE', 'outE', 'yIn', 'yOut', 'decisions',
];

for (const field of FORWARDED_TO_BUSINESS) {
  Object.defineProperty(ProductionLine.prototype, field, {
    get() {
      return this.business[field];
    },
    set(value) {
      this.business[field] = value;
    },
  });
}

/**
 * One unit (flat) of a home building: one household's home. Its kind, bedrooms and pantry come from its building's
 * home file (config/buildings); every unit is built to its building's quality (built), but each keeps its own
 * condition, and so its own quality now (homeQuality(built, condition)), and its own share of the day's upkeep paid.
 *
 * @typedef {object} HomeUnit
 * @property {number} index - its place in the building's units, from 0 (shown as "Flat 1" and on)
 * @property {number} kind - which entry of its home file's units it is
 * @property {number} bedrooms - its bedrooms (from its home file)
 * @property {number} pantry - how many bags of groceries its household can keep (from its home file)
 * @property {number} condition - its condition, from 0 to 1
 * @property {string} quality - its quality now
 * @property {number} upkeepShare - the share of its upkeep its owner paid today, 0 to 1
 */

/**
 * A home building (a block of flats, small flats or one house): rented out or lived in by its owner. Its units
 * (HomeUnit) are the homes it holds, one household each (a household's home and unit say where it lives); its built
 * quality is the building's, its condition and quality now each unit's own, and its quality the best of its units'.
 * An outside-owned building also keeps neglected: whether its landlord from out of town is letting it go this month
 * (homes.js, drawn once a month). kind 'residence'.
 */
export class Home extends Entity {}

/** The outside world: sells imports, buys exports, has unlimited cash. kind 'world'. */
export class Outside extends Entity {}

/** The class for each kind of node. */
export const ENTITY_CLASSES = { person: Person, household: Household, firm: Business, residence: Home, world: Outside };

/**
 * Create a node of the right class from a plain description.
 *
 * @param {TownIndex} index - the town's query cache
 * @param {object} props - the node's fields, including kind ('person', 'household', 'firm', 'residence' or 'world')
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
