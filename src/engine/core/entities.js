// entities.js: The things in a town, as classes. Every node shares Entity (an id, a name, cash, flows and a decision log);
// Person, Household, Business, Home and Outside add their own defaults. `kind` stays a plain field ('person',
// 'household', 'firm', 'residence', 'world') because the page and the config files use it.
//
// A household is one or two PEOPLE (Person) sharing one budget and one home. Money is the household's: a person holds
// no cash, and their wage is paid to their household. A job belongs to a person, and so do needs, attitudes and
// wellbeing.
//
// A business runs one or more PRODUCTION LINES (ProductionLine): each makes one product by one recipe, with its own staff, wage,
// price, capacity and tallies for the round. The business holds what the lines share: one till (cash), one owner, one quality,
// open or closed together, its place on the map and its decision log. A line is not a node of the town (it isn't in
// town.nodes), but it is in town.byId under its own id ('n12:kitchen'), so jobs, payments and sales can name it; its
// shared fields read and write the business's (FORWARDED_TO_BUSINESS).
//
// TRACKED fields are the ones the town's indexes depend on (who works where, who lives where, which businesses are open,
// how many staff each line wants, who owns what). Setting one to a new value tells the town's index (town-index.js),
// which updates only what that change touches, so code can simply assign `person.job = line.id`.

/**
 * The whole simulation state for one town, made by createTown() (town.js). Every sim function takes it first.
 *
 * @typedef {object} Town
 * @property {number} round - rounds since the start, from 0 (round.js)
 * @property {object|null} queue - this round's review queue: {round, ids, next} (round.js)
 * @property {number} seed - the seed the town was made with
 * @property {Array<object>} gateways - the roads out to the outside world: {id, name, trucksPerDay, spacesUsed}
 * @property {Object<string, Array<object>>} travelInbox - travel messages waiting for each agent's review (travel.js)
 * @property {Object<string, string>} streetInbox - notices for traffic, by person id: their home or work changed, or
 *   they just arrived (economy/trip-table.js)
 * @property {object} tripTable - who goes where and what is shipped where (trip-table.js)
 * @property {function(): number} rng - the town's random numbers in [0, 1); every random draw goes through it
 * @property {Array<Entity>} nodes - every person, household, business, home and the outside world, in the order they
 *   were added
 * @property {Object<string, Entity>} byId - the same nodes by id ('world' is the outside world)
 * @property {TownIndex} index - cached query results (queries.js)
 * @property {function(object): Entity} add - adds a node made from a plain description ({kind, ...})
 * @property {object} world - outside market state: price indices (idx) and their levels (mean)
 * @property {object} culture - the outside culture newcomers' attitudes are drawn from
 * @property {object} grid - power and water, by the hour (economy/grid.js gridOf: each grid's record, the homes' load,
 *   the till's hold for households)
 * @property {Array<object>} log - the town's event log, newest first
 * @property {Array<object>} transfers - this round's payments; goods - this round's shipments (for drawing)
 * @property {Array<object>} history - one row a round for the charts
 * @property {TownMap} map - the map: its tiles, the road to the outside, and which building stands where (space.js)
 */

/** Fields of a node the town's cached queries depend on; setting one to a new value drops the cache. */
export const TRACKED_FIELDS = ['home', 'unit', 'gone', 'open', 'owner', 'landlord', 'quality', 'tenure'];

/** Fields of a person the town's cached queries depend on (who works where), on top of TRACKED_FIELDS. */
export const PERSON_TRACKED_FIELDS = ['job'];

/** Fields of a production line the town's indexes depend on (open jobs). */
export const LINE_TRACKED_FIELDS = ['wanted'];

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
   * Set a tracked field. A new value tells the town's index, which updates what depends on it (town-index.js).
   *
   * @param {string} field - a tracked field's name
   * @param {*} value - the new value
   */
  _set(field, value) {
    const storedAs = '_' + field;
    const oldValue = this[storedAs];
    if (oldValue === value) return;
    this[storedAs] = value;
    if (this._index) this._index.changed(this, field, oldValue);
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
 * needs and its people's needs (needs.jsonc) each round, as one purse, at its review (household-review.js). Its income
 * is its members' wages (incomeEMA: averaged over recent rounds). Its traits are its members' combined (combinedTraits
 * in needs.js: only its value of money is used); shopping (this round's, with wentWithout: who went without what) and
 * needsToday (every need, scored, its people's rows added up) are filled in at each review. wb and contentment are its
 * people's means; levelFill (how well each level of needs is met, smoothed) gates its people's unlocks. unempRounds
 * counts the rounds nobody in it has had a job. kind 'household'.
 */
export class Household extends Entity {}

/**
 * A person: an adult in a household (household: its id), with their own traits and attitudes (att) (needs.jsonc,
 * drawn once) and a job (job: a production line's id, or null while looking for work; jobSince: the round they
 * started). Their needs are their own: unlocked (the round each need became possible), strength (how much of each they
 * want, growing as they try it), wantsToday (this round's wants in whole units), needsToday (every need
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
 * (people whose job is its id), wage, price, capacity and this round's tallies. Lines of one business hire, set wages
 * and set prices separately, but share the business's till, owner, quality and open/closed state
 * (FORWARDED_TO_BUSINESS). A line that let its last worker go while losing money is paused: it doesn't hire
 * until one worker would pay for themselves again.
 *
 * Its own money tallies (paidInT and paidOutT: what it was paid and what it paid this round) give its profit. Dividends,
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
 * One unit (flat) of a home building: one household's home. Its kind and bedrooms come from its building's home file
 * (config/buildings); its quality is its building's.
 *
 * @typedef {object} HomeUnit
 * @property {number} index - its place in the building's units, from 0 (shown as "Flat 1" and on)
 * @property {number} kind - which entry of its home file's units it is
 * @property {number} bedrooms - its bedrooms (from its home file)
 * @property {string} quality - its quality now (its building's)
 */

/**
 * A home building (a block of flats, small flats or one house): rented out or lived in by its owner. Its units
 * (HomeUnit) are the homes it holds, one household each (a household's home and unit say where it lives). It is built
 * to one quality (built) and keeps one condition, from 0 to 1; its quality now drops below what it was built to as its
 * condition falls (homes.js). An outside-owned building keeps a balance: the rent it has collected less the upkeep and
 * repairs paid on it, all its outside owner will spend on it. kind 'residence'.
 */
export class Home extends Entity {}

/** The outside world: sells imports, buys exports, has unlimited cash. kind 'world'. */
export class Outside extends Entity {}

/** The town's own fund (economy/treasury.js): property tax in, roads out. kind 'town', id 'town'. */
export class TownFund extends Entity {}

/**
 * The grid till (stage 3i: economy/grid-till.js): what households pay ahead and businesses pay for power and water in,
 * plants and the outside world paid out; its day's remainder goes to the town fund. kind 'till', id 'gridTill'.
 */
export class GridTill extends Entity {}

/**
 * A building the town owns and the player places (stage 3c: a transformer, economy/grid.js). It stands on a lot like a
 * business and may have a production line of town jobs (its operators), whose wages its till pays and the town fund
 * covers. kind 'civic'; type names its file in config/buildings.
 */
export class Civic extends Entity {}

/** The class for each kind of node. */
export const ENTITY_CLASSES = {
  person: Person, household: Household, firm: Business, residence: Home, world: Outside, town: TownFund, till: GridTill, civic: Civic,
};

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
