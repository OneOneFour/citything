// town.js: Building a town: createTown from config/town.jsonc, and constructors for businesses (with their production
// lines), homes and households (singles and couples, and their people, each with their own traits and attitudes).

import { rngFrom, rngState } from './core/util.js';
import {
  BUSINESS_TYPES, CIVIC_TYPES, HOMES, HOME_TYPES, QUALITY_KEYS, SETTINGS, STARTING_TOWNS, STARTING_WELLBEING, UTILITIES, WORLD, canExport,
  lineAdds, productOf, propertiesKey, qualityIndex, typeHasQuality,
} from './core/config.js';
import {
  ATTITUDES, ATTITUDE_KEYS, CULTURE, HOUSEHOLD_KINDS, HOUSEHOLD_MIX, NEEDS, NEED_KEYS, TRAITS, TRAIT_KEYS, UNLOCKING,
  combinedTraits, homeNeedAmounts,
} from './economy/needs.js';
import { ProductionLine, makeEntity } from './core/entities.js';
import { TownIndex } from './core/town-index.js';
import { WORLD_INDEX_NAMES, exportPrice, importPrice } from './economy/market.js';
import { stockStartingLine, updateUtilityPrices } from './economy/production.js';
import {
  households, isUtility, linesMaking, log, membersOf, people, productionLines, residences, staffOf, unitOf, vacantUnits,
} from './core/queries.js';
import { resetFlows } from './core/ledger.js';
import { createMap, footprintOf, lotProblem, placeBuilding } from './world/space.js';
import { paintZone } from './world/zones.js';
import { claimRules, spreadClaim } from './world/claims.js';
import { addTownFund } from './economy/treasury.js';
import { addTransformer, startGridDay } from './economy/grid.js';
import { estimateCost, unitCost } from './economy/pricing.js';
import { newTripTable, writePeopleRows } from './economy/trip-table.js';
import { travelMinutes } from './world/roadgraph.js';
import { checkInsPerDay, firstRound } from './core/time.js';

/**
 * Build a new town from one of the starting towns in config/town.jsonc: its map, the outside world, the town's
 * businesses and homes (each on its lot), households (each a single or a couple, drawn from the mix in needs.jsonc),
 * who owns what, and everyone's opening prices.
 *
 * @param {number} [seed] - the seed for the town's random numbers (7 if not given)
 * @param {string|object} [townKey] - which starting town to build (the file's default if not given), or a town's
 *   description in the same form, built in code (src/engine/synthetic-town.js)
 * @returns {Town} the new simulation state
 */
export function createTown(seed, townKey) {
  let townConfig = STARTING_TOWNS.towns[townKey || STARTING_TOWNS.default];
  let where = 'town.jsonc, ' + (townKey || STARTING_TOWNS.default);
  if (townKey && typeof townKey === 'object') {
    townConfig = townKey;
    where = 'a town built in code';
  }
  const townSeed = seed || 7;

  const world = { idx: {}, mean: {} };
  for (const key of WORLD_INDEX_NAMES) {
    world.idx[key] = 1;
    world.mean[key] = 1;
  }

  const town = {
    town: townConfig, round: firstRound(), queue: null, seed: townSeed, gateways: [], nodes: [], byId: {}, log: [],
    culture: newCulture(), transfers: [], goods: [], lastRoundTransfers: [], lastRoundGoods: [],
    worldThisRound: { in: {}, out: {} }, utilityBoughtThisRound: {}, history: [], nextId: 1, world, worldHist: [],
    nameUse: {}, svcPrice: {}, svcDemand: {},
  };
  for (const utility of UTILITIES) {
    town.svcPrice[utility] = importPrice(town, utility) ?? 2;
  }
  town.randomState = rngState(townSeed);
  town.namesGiven = 0;
  town.index = new TownIndex();
  town.index.byId = town.byId;
  town.travelInbox = {};
  town.streetInbox = {};
  town.tripTable = newTripTable();
  attachTownFunctions(town);
  town.add({ id: 'world', kind: 'world', name: 'Outside world', emoji: '🌍', x: 0.93, y: 0.5, cash: Infinity });
  addTownFund(town);

  const firmsByRef = {};
  const homesByName = {};
  town.map = createMap(townConfig.map, where);
  town.gateways = gatewaysOf(townConfig);
  for (const firmConfig of townConfig.firms) {
    const { ref, type, owner, lot, ...rest } = firmConfig;
    const business = newBusiness(town, type, rest);
    placeStartingBuilding(town, business, lot, `${where}, business "${ref}"`);
    firmsByRef[ref] = business;
  }
  for (const homeConfig of townConfig.homes) {
    // how many households it holds comes from its home type (its file in config/buildings)
    const { landlord, lot, ...rest } = homeConfig;
    if ('cap' in rest) {
      throw new Error(`${where}: "${homeConfig.name}" lists a cap; leave it out, its home type sets it`);
    }
    const home = newHome(town, rest);
    placeStartingBuilding(town, home, lot, `${where}, home "${homeConfig.name}"`);
    homesByName[homeConfig.name] = home;
  }
  // farms and logging camps claim their land, in the town file's order (stage 3g)
  for (const firmConfig of townConfig.firms) {
    seedStartingClaim(town, firmsByRef[firmConfig.ref], `${where}, business "${firmConfig.ref}"`);
  }

  // each listed household is a single or a couple (drawn from the mix); a job in the town file names a business, and
  // the household's first adult works at its first production line (a second adult starts out looking for work)
  const startingHouseholds = townConfig.households.map(function (householdConfig) {
    const homeId = homesByName[householdConfig.home].id;
    const jobId = householdConfig.job ? firmsByRef[householdConfig.job].lines[0].id : null;
    return newHousehold(town, homeId, jobId, householdConfig.cash);
  });
  // the starting town is settled: everyone's needs are full strength
  for (const household of startingHouseholds) {
    household.since = town.round - UNLOCKING.startingDaysInTown * checkInsPerDay();
    for (const person of membersOf(town, household)) {
      for (const key of NEED_KEYS) {
        person.strength[key] = 1;
      }
    }
  }

  /**
   * Who owns a business or home, from the town file's owner field: 'world', 'occupant' (whoever lives in the home) or
   * 'household:N' (the Nth starting household).
   *
   * @param {string} [who] - the owner as written in the town file
   * @param {Home} [home] - the home being resolved, when who is 'occupant'
   * @returns {string|null} the owner's node id, or null for no owner
   */
  function ownerIdFor(who, home) {
    if (who == null) {
      return null;
    }
    if (who === 'world') {
      return 'world';
    }
    if (who === 'occupant') {
      if (!home) throw new Error(`town.jsonc: only a home can be owned by its 'occupant'; use 'world' or 'household:N' for a business`);
      return households(town).find(household => household.home === home.id)?.id || null;
    }
    return startingHouseholds[+who.split(':')[1]].id;
  }

  for (const firmConfig of townConfig.firms) {
    firmsByRef[firmConfig.ref].owner = ownerIdFor(firmConfig.owner);
  }
  for (const homeConfig of townConfig.homes) {
    homesByName[homeConfig.name].landlord = ownerIdFor(homeConfig.landlord, homesByName[homeConfig.name]);
  }
  for (const line of productionLines(town)) {
    line.wanted = staffOf(town, line).length;
  }
  // the starting town's lines hold some stock already, so its first round isn't a famine
  for (const line of productionLines(town)) {
    stockStartingLine(town, line);
  }

  // a starting town's transformers (stage 3c: there is no grid link without one), then the grid's first day
  for (const civic of townConfig.civic || []) {
    if (civic.type !== 'transformer') {
      throw new Error(`${where}: a civic building of type "${civic.type}" isn't known (only "transformer")`);
    }
    const footprint = CIVIC_TYPES.transformer.footprint;
    const problem = lotProblem(town, civic.lot[0], civic.lot[1], footprint);
    if (problem) {
      throw new Error(`${where}, transformer: ${problem}`);
    }
    addTransformer(town, civic.lot[0], civic.lot[1]);
  }

  // opening prices: every line opens at its estimated cost plus markup (a utility's for its share of the town's demand)
  guessUtilityDemand(town);
  for (const line of productionLines(town)) {
    if (line.price == null) {
      const price = openingPrice(town, line);
      line.priceLogged = price;
      line.price = price;
    }
  }
  for (const home of residences(town)) {
    const price = unitCost(town, home).total * (1 + home.profile.markup);
    home.priceLogged = price;
    home.price = price;
  }
  updateUtilityPrices(town);
  startGridDay(town);
  // everyone's home and work in the trip table from the start, so the first street day has its commutes (the day's
  // visits come once households have shopped)
  for (const household of startingHouseholds) {
    writePeopleRows(town, household, []);
  }
  log(town, townConfig.welcome || 'Welcome to town.');
  return town;
}

/**
 * Gives a town the parts of it that aren't data (a new town, or one just loaded from a save): its random numbers (from
 * town.randomState), its function for adding nodes, its next newcomer's name (from town.namesGiven) and the free-flow
 * travel estimate it hands the economy. None of them is saved; all are rebuilt from the town's plain data.
 *
 * @param {Town} town - the simulation state (with randomState, namesGiven, byId, nodes, index and town set)
 * @returns {void}
 */
export function attachTownFunctions(town) {
  town.rng = rngFrom(town.randomState);
  town.travelEstimate = freeFlowEstimate();

  /**
   * Add a node to the town, made from a plain description ({kind, ...}), giving it an id (unless it has one) and the
   * fields every node has: cash, this round's flows, their averages and a decision log.
   *
   * @param {object} description - the node's fields, including kind ('person', 'household', 'firm', 'residence',
   *   'world' or 'town')
   * @returns {Entity} the new node
   */
  town.add = function (description) {
    const node = makeEntity(town.index, description);
    if (!node.id) {
      node.id = 'n' + town.nextId;
      town.nextId++;
    }
    node.cash = node.cash ?? 0;
    resetFlows(node);
    node.inE = {};
    node.outE = {};
    node.decisions = [];
    town.nodes.push(node);
    town.byId[node.id] = node;
    town.index.register(node);
    return node;
  };

  /**
   * The next person's name: the town's list of names in turn, and once it runs out, round again as "Name 2" and so
   * on.
   *
   * @returns {string} the name
   */
  town.newName = function () {
    const names = town.town.householdNames;
    let name = names[town.namesGiven % names.length];
    if (town.namesGiven >= names.length) {
      name += ' ' + (Math.floor(town.namesGiven / names.length) + 1);
    }
    town.namesGiven++;
    return name;
  };
}

/**
 * A town's gateways: one for each road that crosses the edge of the town's land (its "gateways" in town.jsonc), each
 * with its name and how many truckloads it moves a day (its own trucksPerDay, or the default in economy.jsonc
 * world.gateways). With none listed, the map's road out is the one gateway.
 *
 * @param {object} townConfig - the town's entry in town.jsonc
 * @returns {Array<{id: string, name: string, trucksPerDay: number, spacesUsed: number}>} the gateways (spacesUsed:
 *   today's)
 */
export function gatewaysOf(townConfig) {
  const defaults = WORLD.gateways || { trucksPerDay: 8 };
  const listed = townConfig.gateways || [{ name: 'Road out' }];
  return listed.map(function (entry, index) {
    return {
      id: 'gate' + (index + 1), name: entry.name, trucksPerDay: entry.trucksPerDay ?? defaults.trucksPerDay,
      spacesUsed: 0,
    };
  });
}

/**
 * The free-flow travel estimate town.js hands the economy (economy/travel.js), from the world's road graph: the walk or
 * drive along the roads between two places, in street minutes, or Infinity where no road connects them. A gateway's
 * id stands for the road out. The economy never reads the map itself; it asks this.
 *
 * @returns {{walk: function(Town, string, string): number, drive: function(Town, string, string): number}} the estimate
 */
export function freeFlowEstimate() {
  /**
   * Street minutes between two places at a speed, or Infinity where there's no way.
   *
   * @param {Town} town - the simulation state
   * @param {string} fromId - a building's or gateway's id
   * @param {string} toId - a building's or gateway's id
   * @param {number} kmPerHour - the real speed
   * @returns {number} street minutes, or Infinity
   */
  function minutes(town, fromId, toId, kmPerHour) {
    const found = travelMinutes(town, fromId, toId, kmPerHour);
    if (found === null) {
      return Infinity;
    }
    return found;
  }
  return {
    walk(town, fromId, toId) {
      return minutes(town, fromId, toId, SETTINGS.traffic.walkKmPerHour);
    },
    drive(town, fromId, toId) {
      return minutes(town, fromId, toId, SETTINGS.traffic.vanKmPerHour);
    },
  };
}

// the town's first guess at its utility demand, as a multiple of what its households use at home (the rest: businesses)
const STARTING_UTILITY_DEMAND_PER_HOUSEHOLD_USE = 1.6;

/**
 * The starting town's first guess at how much of each utility it uses a round, before it has used any: what its
 * households' homes use (bedrooms × the amount for each home's quality), and as much again × 0.6 for its businesses.
 * Sets town.svcDemand; from the first day on it follows what is actually bought.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function guessUtilityDemand(town) {
  for (const utility of UTILITIES) {
    town.svcDemand[utility] = 0;
  }
  for (const household of households(town)) {
    const amounts = homeNeedAmounts(town.byId[household.home], unitOf(town, household));
    for (const need of NEEDS) {
      if (need.buying === 'utility') {
        town.svcDemand[need.goods[0]] += amounts[need.key] * STARTING_UTILITY_DEMAND_PER_HOUSEHOLD_USE;
      }
    }
  }
}

/**
 * Puts one of a starting town's businesses or homes on the lot town.jsonc gives it, with a clear message if the lot is
 * missing or can't be used, and zones its lot for it.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} node - the building
 * @param {number[]} lot - [x, y], its top-left tile, as written in town.jsonc
 * @param {string} where - which town and building, for error messages
 * @returns {void}
 */
function placeStartingBuilding(town, node, lot, where) {
  const isPair = Array.isArray(lot) && lot.length === 2 && lot.every(Number.isInteger);
  if (!isPair) {
    throw new Error(`${where} needs a "lot": [x, y], the top-left tile it stands on`);
  }
  const footprint = footprintOf(node);
  const problem = lotProblem(town, lot[0], lot[1], footprint);
  if (problem) {
    throw new Error(`${where}: ${problem}`);
  }
  placeBuilding(town, node, lot[0], lot[1]);
  // a starting building stands on land zoned for it, whatever the town file paints
  paintZone(town.map, lot[0], lot[1], footprint[0], footprint[1], zoneOfBuilding(node));
}

/**
 * A starting farm or logging camp claims its land from its yard (claims.js), with a clear message if the town file
 * gives it too little (zone more of its kind of land beside its yard).
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - a starting business (nothing happens for one that claims no land)
 * @param {string} where - which town and business, for the error message
 * @returns {void}
 */
export function seedStartingClaim(town, business, where) {
  const rules = claimRules(business.type);
  if (!rules) {
    return;
  }
  const spread = spreadClaim(town, business);
  if (spread.after < rules.min) {
    throw new Error(`${where}: it claims only ${spread.after} tiles of ${rules.tileName} beside its yard, and needs at ` +
      `least ${rules.min}: zone more ${rules.zone} ${rules.tileName} joined to its yard`);
  }
}

/**
 * The zone a business or home is built on: its building file's "zone".
 *
 * @param {Business|Home} node - a business or home
 * @returns {string} the zone's name
 */
export function zoneOfBuilding(node) {
  if (node.kind === 'firm') {
    return BUSINESS_TYPES[node.type].zone;
  }
  return HOME_TYPES[node.homeType].zone;
}

// options for newBusiness that set each of its production lines rather than the business itself
const LINE_OPTIONS = ['wanted', 'price', 'wage'];

/**
 * Add a production line to a business, and make it known to the town (in town.byId, under its own id) so jobs,
 * payments and sales can name it.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business it belongs to
 * @param {string} key - its name within the business, e.g. 'kitchen'
 * @param {object} fields - its own fields: recipeKey, adds and addsKey (the properties it adds to what it makes, and
 *   their propertiesKey), profile, wanted, wage, price and its starting averages
 * @returns {ProductionLine} the new line
 */
export function addProductionLine(town, business, key, fields) {
  const line = new ProductionLine(town.index, business, key);
  Object.assign(line, fields);
  business.lines.push(line);
  town.byId[line.id] = line;
  town.index.register(line);
  return line;
}

/**
 * A name for a new business: the first of its catalogue entry's names (starting from this one's turn) that no open
 * business already uses, ignoring case, so a town file's "Market Hall" and a newcomer's "Market hall" can't both
 * open. When every name is taken, the turn's name gets a number ("Grocery 2", "Grocery 3", ...).
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - the business's catalogue entry (its names)
 * @param {number} nameCount - how many businesses of this kind have opened, this one included
 * @returns {string} the name
 */
function freeBusinessName(town, entry, nameCount) {
  const namesInUse = new Set();
  for (const node of town.nodes) {
    if (node.kind === 'firm' && node.open && node.name) {
      namesInUse.add(node.name.toLowerCase());
    }
  }
  for (let offset = 0; offset < entry.names.length; offset++) {
    const name = entry.names[(nameCount - 1 + offset) % entry.names.length];
    if (!namesInUse.has(name.toLowerCase())) {
      return name;
    }
  }
  const baseName = entry.names[(nameCount - 1) % entry.names.length];
  let number = 2;
  while (namesInUse.has((baseName + ' ' + number).toLowerCase())) {
    number++;
  }
  return baseName + ' ' + number;
}

/**
 * Add a new business to the town, of one kind from the business catalogue (config/buildings), with one
 * production line for each line of its entry. Its name and icon come from its entry in turn. Every business of an
 * entry is set up the same; each draws only a taste (how much households like it beyond price and quality), unless
 * given one.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - its entry in the business catalogue, e.g. 'cafe'
 * @param {object} options - any of its fields to set: the business's (x, y, cash, quality, taste...) and, for each of its
 *   lines, wanted, price and wage (see LINE_OPTIONS)
 * @returns {Business} the new business
 */
export function newBusiness(town, type, options) {
  const entry = BUSINESS_TYPES[type];
  if (!entry) {
    throw new Error(`"${type}" isn't a business in the catalogue (a business file in config/buildings)`);
  }
  town.nameUse[type] = (town.nameUse[type] || 0) + 1;
  const nameCount = town.nameUse[type];

  let quality = null;
  if (typeHasQuality(type)) {
    quality = options.quality || entry.qualities[0];
  }
  const taste = options.taste ?? (town.rng() * 2 - 1) * SETTINGS.choice.placeTasteSpread;
  const businessOptions = {};
  const lineOptions = {};
  for (const key in options) {
    if (LINE_OPTIONS.includes(key)) {
      lineOptions[key] = options[key];
    } else {
      businessOptions[key] = options[key];
    }
  }

  const business = town.add({
    kind: 'firm', type,
    name: freeBusinessName(town, entry, nameCount),
    emoji: entry.icons[(nameCount - 1) % entry.icons.length],
    open: true, owner: null, openingCost: 0,
    profitEMA: 0, age: 0, openedOnRound: town.round,
    ...businessOptions, quality, taste,
  });
  // what it opened with: its starting cash (a business opened during play sets it from its stake, business.js)
  business.openingCost = business.cash;
  for (const lineSetup of entry.lines) {
    addProductionLine(town, business, lineSetup.key, {
      recipeKey: lineSetup.recipe, adds: lineAdds(lineSetup), addsKey: propertiesKey(lineAdds(lineSetup)),
      wanted: 0, price: null, wage: lineSetup.baseWage,
      profitEMA: 0, revEMA: 0, vacantRounds: 0, servedEMA: 0, capEMA: 0, unmetEMA: 0, askedEMA: 0, made: 0, onSale: 0,
      ...lineOptions, profile: lineSetup, speed: 1, eff: 1, qualityF: 1, inputScale: 1,
      priceLogged: lineOptions.price ?? null,
    });
  }
  return business;
}

/**
 * A new production line's opening price: its estimated cost plus markup. A utility pays whole workers however little
 * it sells, so it opens priced for its share of the town's demand. A line that can export never opens below what the
 * outside world pays.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line opening
 * @returns {number} its opening price
 */
export function openingPrice(town, line) {
  const good = productOf(line);
  const estimate = estimateCost(town, line.recipeKey, line.quality, line.profile, Math.max(1, line.wanted));
  let price = estimate.price;
  // a utility pays whole workers however little it sells, so it opens priced for its share of the town's demand
  if (isUtility(line)) {
    const rivals = Math.max(1, linesMaking(town, good).length);
    const units = Math.max(1, Math.min(estimate.capacity, (town.svcDemand[good] || 0) / rivals));
    const idle = Math.max(0, Math.max(1, line.wanted) * line.wage / units - estimate.labour);
    price += idle * (1 + line.profile.markup);
  }
  if (canExport(good, line.quality)) {
    return Math.max(price, exportPrice(town, good, line.quality));
  }
  return price;
}

/**
 * A home's quality: it is built to a quality (its quality cap), and its condition can drop it below that, one level
 * below each threshold in qualityDrops.
 *
 * @param {string} built - the quality the home was built to
 * @param {number} condition - its condition, from 0 to 1
 * @returns {string} its quality now
 */
export function homeQuality(built, condition) {
  const drops = HOMES.qualityDrops.filter(threshold => condition < threshold - 1e-12).length;
  return QUALITY_KEYS[Math.max(0, qualityIndex(built) - drops)];
}

/**
 * Set a home building's quality from what it was built to and its condition (after either changes), and each of its
 * units' quality to match.
 *
 * @param {Home} home - the home building
 * @returns {void}
 */
export function setHomeQuality(home) {
  home.quality = homeQuality(home.built, home.condition);
  for (const unit of home.units) {
    unit.quality = home.quality;
  }
}

/**
 * Add a new home building (a house, small flats or a block of flats: a home file in config/buildings) to the town, with
 * no landlord or price yet. It holds its home file's units, in order (its cap is how many), each starting at the
 * condition given, and is drawn with its type's icon unless given one.
 *
 * @param {Town} town - the simulation state
 * @param {object} details - its fields from the town file or the builder: name, homeType, tenure ('rent' or owned),
 *   and optionally built, condition (every unit's to start with), emoji, x, y
 * @returns {Home} the new home
 */
export function newHome(town, details) {
  const homeType = HOME_TYPES[details.homeType];
  if (!homeType) {
    throw new Error(`"${details.homeType}" (home "${details.name}") isn't a home type (a home file in config/buildings)`);
  }
  const { condition, ...fields } = details;
  let startingCondition = 1;
  if (condition != null) {
    startingCondition = condition;
  }
  const units = [];
  homeType.units.forEach(function (unitKind, kindIndex) {
    for (let copy = 0; copy < unitKind.count; copy++) {
      units.push({ index: units.length, kind: kindIndex, bedrooms: unitKind.bedrooms, quality: null });
    }
  });
  const flat = details.tenure === 'rent';
  const cap = units.length;
  const home = town.add({
    kind: 'residence', built: 'standard', emoji: homeType.icon,
    ...fields, cap, units, condition: startingCondition, balance: 0, landlord: null, price: null, priceLogged: null,
    profile: { homes: cap, markup: flat ? HOMES.markupFlat : HOMES.markupHouse },
    profitEMA: 0, servedEMA: 0, capEMA: cap, unmetEMA: 0, askedEMA: 0, revEMA: 0,
  });
  setHomeQuality(home);
  return home;
}

// --- attitudes (needs.jsonc attitudes): each person draws their own liking in [0,1] per item,
// logistic(m + spread·normal), where m blends the outside culture with the town's residents (needs.jsonc culture). The
// outside culture random-walks slowly (updateCulture).

/**
 * The log-odds of a probability (kept away from 0 and 1 so it stays finite).
 *
 * @param {number} probability - a probability, from 0 to 1
 * @returns {number} its log-odds
 */
export function logit(probability) {
  return Math.log(Math.max(1e-6, probability) / Math.max(1e-6, 1 - probability));
}

/**
 * The logistic function, the inverse of logit: turns log-odds back into a probability.
 *
 * @param {number} x - log-odds
 * @returns {number} the probability, from 0 to 1
 */
export function logistic(x) {
  return 1 / (1 + Math.exp(-x));
}

/**
 * A random draw from the standard normal distribution (Box-Muller), using two of the town's random numbers.
 *
 * @param {Town} town - the simulation state (for its random numbers)
 * @returns {number} the draw
 */
export function randomNormal(town) {
  const first = town.rng();
  const second = town.rng();
  return Math.sqrt(-2 * Math.log(first + 1e-12)) * Math.cos(2 * Math.PI * second);
}

/**
 * The outside culture at the start: each item's mean liking as log-odds, both now (outside, which drifts) and as the
 * level it drifts back towards (base).
 *
 * @returns {{outside: Object<string, number>, base: Object<string, number>}} the culture, by attitude
 */
export function newCulture() {
  const logOdds = {};
  for (const key of ATTITUDE_KEYS) {
    logOdds[key] = logit(ATTITUDES[key].mean);
  }
  return { outside: logOdds, base: { ...logOdds } };
}

/**
 * The outside culture's slow random walk over some days at once (it is one of the tendencies, run about weekly by
 * the clock): each item drifts randomly and is pulled back towards its base. The drift and pull in needs.jsonc are a
 * day's, so a step of several days drifts by √days as much (a random walk's spread) and is pulled back by what that
 * many rounds' pulls add up to; one round's step is exactly a round's drift and pull.
 *
 * @param {Town} town - the simulation state
 * @param {number} [days] - how many days the step covers (1 if not given)
 * @returns {void}
 */
export function updateCulture(town, days) {
  const stepDays = days || 1;
  const culture = town.culture;
  for (const key of ATTITUDE_KEYS) {
    const pulledBackShare = 1 - Math.pow(1 - CULTURE.revert, stepDays);
    const pullBack = pulledBackShare * (culture.base[key] - culture.outside[key]);
    culture.outside[key] += CULTURE.drift * Math.sqrt(stepDays) * randomNormal(town) + pullBack;
  }
}

/**
 * The town's residents' mean liking for each item (over everyone living in town), or the mean of its logit (the
 * residents' typical liking, which newcomers blend in; blending the logit of the plain mean would ratchet medians
 * towards ½ generation after generation). The starting town (before its first check-in) draws from the outside culture
 * instead.
 *
 * @param {Town} town - the simulation state
 * @param {boolean} [inLogits] - true for the mean of the logits, false for the plain mean
 * @returns {Object<string, number>|null} the mean per attitude, or null before the first check-in or with no residents
 */
export function residentMeans(town, inLogits) {
  const residents = people(town);
  // the starting town (built before its first check-in) draws from the outside culture
  if (!residents.length || !town.queue) return null;
  const means = {};
  for (const key of ATTITUDE_KEYS) {
    let total = 0;
    for (const person of residents) {
      if (inLogits) {
        total += logit(person.att[key]);
      } else {
        total += person.att[key];
      }
    }
    means[key] = total / residents.length;
  }
  return means;
}

/**
 * A newcomer's attitudes (one person's): for each item, a liking drawn around a blend of the outside culture and the
 * residents' typical liking (residentsPull), spread by the item's spread.
 *
 * @param {Town} town - the simulation state
 * @returns {Object<string, number>} the liking for each item, from 0 to 1
 */
export function drawAttitudes(town) {
  const residents = residentMeans(town, true);
  const attitudes = {};
  for (const key of ATTITUDE_KEYS) {
    let centre = town.culture.outside[key];
    if (residents) {
      centre = (1 - CULTURE.residentsPull) * town.culture.outside[key] + CULTURE.residentsPull * residents[key];
    }
    attitudes[key] = logistic(centre + ATTITUDES[key].spread * randomNormal(town));
  }
  return attitudes;
}

/**
 * A random whole number in a range, both ends included.
 *
 * @param {Town} town - the simulation state (for its random numbers)
 * @param {number[]} range - [lowest, highest]
 * @returns {number} the draw
 */
export function randomWholeNumber(town, range) {
  const [low, high] = range;
  return low + Math.floor(town.rng() * (high - low + 1));
}

/**
 * Draws one of a person's traits (needs.jsonc traits): a whole number in a range, a count of another trait's units
 * that come up with a chance (one of their own attitudes), or a log-uniform number in a range.
 *
 * @param {Town} town - the simulation state (for its random numbers)
 * @param {object} trait - the trait's entry in needs.jsonc
 * @param {Object<string, number>} traits - the person's traits drawn so far
 * @param {Object<string, number>} attitudes - their own attitudes (when the trait uses one)
 * @returns {number} the draw
 */
export function drawTrait(town, trait, traits, attitudes) {
  if (trait.draw === 'wholeNumber') {
    return randomWholeNumber(town, trait.range);
  }
  if (trait.draw === 'count') {
    const chance = attitudes[trait.chance.attitude];
    let count = 0;
    for (let i = 0; i < traits[trait.of]; i++) {
      if (town.rng() < chance) count++;
    }
    return count;
  }
  // log-uniform: as many at the low end as at the high
  const [lowest, highest] = trait.range;
  return lowest * Math.pow(highest / lowest, town.rng());
}

/**
 * A new household's makeup: a kind drawn from the household mix in needs.jsonc (each kind's share is its chance).
 *
 * @param {Town} town - the simulation state (for its random numbers)
 * @returns {string} a key of households.mix, e.g. 'couple'
 */
export function drawHouseholdMakeup(town) {
  const roll = town.rng();
  let shareSoFar = 0;
  for (const kind of HOUSEHOLD_KINDS) {
    shareSoFar += HOUSEHOLD_MIX[kind].share;
    if (roll < shareSoFar) {
      return kind;
    }
  }
  return HOUSEHOLD_KINDS[HOUSEHOLD_KINDS.length - 1];
}

/**
 * A household's name, from its members' names: "Ada" for a single, "Ada & Ben" for a couple.
 *
 * @param {Array<Person>} members - the household's people
 * @returns {string} the name
 */
export function householdName(members) {
  return members.map(person => person.name).join(' & ');
}

/**
 * Add a new person to the town, in a household, with their own attitudes (drawn beforehand: see newHousehold). They
 * draw their traits (needs.jsonc: how many portions they eat a round, how many of them they eat out, how much they value
 * money) in order; a trait drawn with a chance uses their own attitudes. Each person keeps their own needs' state:
 * what they've unlocked (unlocked: the day, by need key), how strongly they want each (strength), what they want
 * this round (wantsToday, drawn once a round: see drawTodaysWants in needs.js, in round wantsRound), and their wellbeing and
 * contentment. They also draw how many days of each stockpiled good they like to keep at home (stockpiles, step 2c-4a:
 * see households.js, stockpiles at home), which sets a run's target when they do the shopping.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household they belong to
 * @param {string|null} job - the id of the production line they work at, or null while looking for work
 * @param {Object<string, number>} attitudes - their liking for each item, from 0 to 1 (from drawAttitudes)
 * @returns {Person} the new person
 */
export function newPerson(town, household, job, attitudes) {
  const traits = {};
  for (const key of TRAIT_KEYS) {
    traits[key] = drawTrait(town, TRAITS[key], traits, attitudes);
  }
  const person = town.add({
    kind: 'person', name: town.newName(), household: household.id, job, traits, att: attitudes,
    unlocked: {}, strength: {}, wantsToday: null, wantsRound: -1, wb: STARTING_WELLBEING, contentment: 1,
  });
  if (job) {
    person.jobSince = town.round;
  }
  return person;
}

/**
 * Add a new household to the town: one or two adults, by its makeup (a kind from the household mix, drawn unless
 * given). Each adult draws their own attitudes (all of them before anyone is added, so a couple's second adult doesn't
 * count the first as a resident), then each is added with their own traits; the household's traits are theirs
 * combined (only the value of money is used, for its one budget). The first adult takes the job given; a second adult
 * starts out looking for work.
 *
 * @param {Town} town - the simulation state
 * @param {string} home - the id of the home building it lives in
 * @param {string|null} job - the id of the production line its first adult works at, or null
 * @param {number} cash - the cash it starts with
 * @param {string} [makeup] - its kind in households.mix, e.g. 'single'; drawn from the mix if not given
 * @param {number} [unit] - the index of the unit it lives in; the building's first empty unit if not given
 * @returns {Household} the new household
 */
export function newHousehold(town, home, job, cash, makeup, unit) {
  const householdMakeup = makeup || drawHouseholdMakeup(town);
  const size = HOUSEHOLD_MIX[householdMakeup].adults;
  const attitudes = [];
  for (let i = 0; i < size; i++) {
    attitudes.push(drawAttitudes(town));
  }
  let unitIndex = unit;
  if (unitIndex == null) {
    const empty = vacantUnits(town, town.byId[home]);
    if (!empty.length) {
      throw new Error(`${town.byId[home].name} has no empty unit for a new household`);
    }
    unitIndex = empty[0].index;
  }
  const household = town.add({
    kind: 'household', makeup: householdMakeup, name: '', cash, home, unit: unitIndex, members: [], usual: {}, away: {},
    usedMost: {}, needs: {}, wb: STARTING_WELLBEING, unempRounds: 0, traits: {}, since: town.round, levelFill: {},
    contentment: 1,
    incomeEMA: job ? town.byId[job].wage : 0,
  });
  const members = [];
  for (let i = 0; i < size; i++) {
    let personJob = null;
    if (i === 0) {
      personJob = job;
    }
    members.push(newPerson(town, household, personJob, attitudes[i]));
  }
  household.members = members.map(person => person.id);
  household.name = householdName(members);
  household.traits = combinedTraits(members);
  return household;
}
