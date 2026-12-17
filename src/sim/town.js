// town.js: Building a town: createTown from config/town.jsonc, and constructors for businesses (with their production
// lines), homes and households (with their attitudes).

import { makeRng } from './util.js';
import {
  HOMES, QUALITY_KEYS, RECIPES, SECTORS, SERVICES, SETTINGS, SPECS, STARTING_TOWNS, STARTING_WELLBEING, WORLD,
  canExport, qualityIndex,
} from './config.js';
import { Line, TownIndex, makeEntity } from './entities.js';
import { WORLD_INDEX_NAMES, exportPrice, importPrice } from './world.js';
import { households, isService, log, productionLines, residences, sectorBusinesses, staffOf } from './queries.js';
import { resetFlows } from './ledger.js';
import { WANT_KEYS } from './food.js';
import { estimateCost, unitCost } from './pricing.js';

/**
 * Build a new town from one of the starting towns in config/town.jsonc: the outside world, the town's businesses, homes
 * and households, who owns what, and everyone's opening prices.
 *
 * @param {number} [seed] - the seed for the town's random numbers (7 if not given)
 * @param {string} [townKey] - which starting town to build (the file's default if not given)
 * @returns {Town} the new simulation state
 */
export function createTown(seed, townKey) {
  const townConfig = STARTING_TOWNS.towns[townKey || STARTING_TOWNS.default];
  const rng = makeRng(seed || 7);

  const world = { idx: {}, mean: {}, depth: {}, netImports: {} };
  for (const key of WORLD_INDEX_NAMES) {
    world.idx[key] = 1;
    world.mean[key] = 1;
  }
  // each run draws how deep each outside market is
  for (const good in WORLD.depth) {
    const [low, high] = WORLD.depth[good];
    world.depth[good] = low + (high - low) * rng();
    world.netImports[good] = 0;
  }

  const town = {
    town: townConfig, day: 0, nodes: [], byId: {}, rng, log: [], culture: newCulture(), transfers: [], goods: [],
    history: [], nextId: 1, world, worldHist: [], worldToday: { in: {}, out: {} }, priceHist: [], nameUse: {},
    avail: {}, svcPrice: {}, svcSellers: {}, svcDemand: {}, svcDemandT: {},
  };
  for (const service of SERVICES) {
    town.avail[service] = 1;
    town.svcPrice[service] = importPrice(town, service) ?? 10;
    town.svcSellers[service] = [];
    town.svcDemandT[service] = 0;
  }
  town.index = new TownIndex();

  /**
   * Add a node to the town, made from a plain description ({kind, ...}), giving it an id (unless it has one) and the
   * fields every node has: cash, today's flows, their averages and a decision log.
   *
   * @param {object} description - the node's fields, including kind ('household', 'firm', 'residence' or 'world')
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
    town.index.invalidate();
    return node;
  };
  town.add({ id: 'world', kind: 'world', name: 'Outside world', emoji: '🌍', x: 0.93, y: 0.5, cash: Infinity });

  const firmsByRef = {};
  const homesByName = {};
  for (const firmConfig of townConfig.firms) {
    const { ref, sector, owner, ...rest } = firmConfig;
    firmsByRef[ref] = newBusiness(town, sector, rest);
  }
  for (const homeConfig of townConfig.homes) {
    const { landlord, ...rest } = homeConfig;
    homesByName[homeConfig.name] = newHome(town, rest);
  }

  const names = townConfig.householdNames;
  let namesGiven = 0;
  /**
   * The next household's name: the town's list of names in turn, and once it runs out, round again as "Name 2" and so
   * on.
   *
   * @returns {string} the name
   */
  town.newName = function () {
    let name = names[namesGiven % names.length];
    if (namesGiven >= names.length) {
      name += ' ' + (Math.floor(namesGiven / names.length) + 1);
    }
    namesGiven++;
    return name;
  };

  // a job in the town file names a business; the household works at its (only) production line
  const startingHouseholds = townConfig.households.map(function (householdConfig) {
    const homeId = homesByName[householdConfig.home].id;
    const jobId = householdConfig.job ? firmsByRef[householdConfig.job].lines[0].id : null;
    return newHousehold(town, homeId, jobId, householdConfig.cash);
  });
  // the starting town is settled: its wants are full strength
  for (const household of startingHouseholds) {
    household.since = -ATTITUDES.startingDaysInTown;
    for (const key of WANT_KEYS) household.strength[key] = 1;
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

  // opening prices: services' come from the town file; every other line opens at its estimated cost plus markup
  for (const service of SERVICES) {
    town.svcDemand[service] = households(town).length * 1.6;
  }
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
  log(town, townConfig.welcome || 'Welcome to town.');
  return town;
}

/**
 * A business's set-up: its sector's typical profile, varied for new businesses (size, base wage and markup, each by up
 * to ± the variation share) unless created 'exact' or the sector doesn't vary.
 *
 * @param {Town} town - the simulation state (for its random numbers)
 * @param {string} sector - the business's sector
 * @param {boolean} [exact] - true to take the sector's profile as it is
 * @returns {object} the profile: size, baseWage, markup and the sector's other set-up numbers
 */
export function draftProfile(town, sector, exact) {
  /**
   * A value moved by a random share of itself, up to ± share.
   *
   * @param {number} value - the typical value
   * @param {number} share - the most it can move, as a share of the value
   * @returns {number} the varied value
   */
  function vary(value, share) {
    return value * (1 - share + 2 * share * town.rng());
  }

  const sectorConfig = SECTORS[sector];
  const profile = { ...sectorConfig.profile };
  if (sectorConfig.vary && !exact) {
    const share = SETTINGS.variation.share;
    if (profile.size) profile.size = Math.max(1, Math.round(vary(profile.size, share)));
    profile.baseWage = Math.round(vary(profile.baseWage, share));
    profile.markup = Math.round(vary(profile.markup, share) * 100) / 100;
  }
  return profile;
}

// options for newBusiness that belong to its production line rather than the business itself
const LINE_OPTIONS = ['wanted', 'price', 'wage', 'spec'];

/**
 * Add a production line to a business, and make it known to the town (in town.byId, under its own id) so jobs,
 * payments and sales can name it.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business it belongs to
 * @param {string} key - its name within the business, e.g. 'main'
 * @param {object} fields - its own fields: sector, spec, profile, wanted, wage, price and its starting averages
 * @returns {Line} the new line
 */
export function addLine(town, business, key, fields) {
  const line = new Line(town.index, business, key);
  Object.assign(line, fields);
  business.lines.push(line);
  town.byId[line.id] = line;
  town.index.invalidate();
  return line;
}

/**
 * Add a new business to the town, with one production line (key 'main') making its sector's product. Its name and
 * emoji come from its sector (or speciality) in turn; its profile is given or drawn (draftProfile), and it draws a
 * taste (how much households like it beyond price and quality) unless given one.
 *
 * @param {Town} town - the simulation state
 * @param {string} sector - the business's sector
 * @param {object} options - any of its fields to set: the business's (x, y, cash, quality, taste...) and its line's
 *   (wanted, price, wage, spec; see LINE_OPTIONS), plus profile (a set-up to use as it is) and exact (true to take the
 *   sector's profile unvaried)
 * @returns {Business} the new business
 */
export function newBusiness(town, sector, options) {
  const sectorConfig = SECTORS[sector];
  const spec = options.spec || null;
  const naming = spec ? SPECS[spec] : sectorConfig;
  const nameKey = spec ? sector + '|' + spec : sector;
  town.nameUse[nameKey] = (town.nameUse[nameKey] || 0) + 1;
  const nameCount = town.nameUse[nameKey];

  let profile;
  if (options.profile) {
    profile = { ...options.profile };
  } else {
    profile = draftProfile(town, sector, options.exact);
  }
  let quality = null;
  if (!sectorConfig.service) {
    quality = options.quality || sectorConfig.qualities[0];
  }
  const taste = options.taste ?? (town.rng() * 2 - 1) * SETTINGS.choice.placeTasteSpread;
  const { profile: givenProfile, exact, ...rest } = options;
  const businessOptions = {};
  const lineOptions = {};
  for (const key in rest) {
    if (LINE_OPTIONS.includes(key)) {
      lineOptions[key] = rest[key];
    } else {
      businessOptions[key] = rest[key];
    }
  }

  let name = naming.label;
  if (naming.names) {
    name = naming.names[(nameCount - 1) % naming.names.length];
  }
  let emoji = naming.emoji || sectorConfig.emoji;
  if (naming.emojis) {
    emoji = naming.emojis[(nameCount - 1) % naming.emojis.length];
  }

  const business = town.add({
    kind: 'firm', name, emoji,
    open: true, owner: null,
    profitEMA: 0, age: 0, lossDays: 0,
    ...businessOptions, quality, taste,
  });
  addLine(town, business, 'main', {
    sector, spec,
    wanted: 0, price: null, wage: profile.baseWage,
    profitEMA: 0, revEMA: 0, vacantDays: 0, servedEMA: 0, capEMA: 0, unmetEMA: 0, made: 0,
    from: [],
    ...lineOptions, profile, speed: 1, eff: 1, qualityF: 1, inputScale: 1,
    priceLogged: lineOptions.price ?? null,
  });
  return business;
}

/**
 * A new production line's opening price: its estimated cost plus markup. A utility pays whole workers however little
 * it sells, so it opens priced for its share of the town's demand. A line that can export never opens below what the
 * outside world pays.
 *
 * @param {Town} town - the simulation state
 * @param {Line} line - the production line opening
 * @returns {number} its opening price
 */
export function openingPrice(town, line) {
  const estimate = estimateCost(town, line.sector, line.quality, line.profile, Math.max(1, line.wanted), line.spec);
  let price = estimate.price;
  // a utility pays whole workers however little it sells, so it opens priced for its share of the town's demand
  if (isService(line)) {
    const rivals = Math.max(1, sectorBusinesses(town, line.sector).length);
    const units = Math.max(1, Math.min(estimate.capacity, (town.svcDemand[line.sector] || 0) / rivals));
    const idle = Math.max(0, Math.max(1, line.wanted) * line.wage / units - estimate.labour);
    price += idle * (1 + line.profile.markup);
  }
  if (canExport(line.sector, line.quality)) {
    return Math.max(price, exportPrice(town, RECIPES[line.sector].makes, line.quality));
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
 * Set a home's quality from what it was built to and its condition (after either changes).
 *
 * @param {Home} home - the home
 * @returns {void}
 */
export function setHomeQuality(home) {
  home.quality = homeQuality(home.built, home.condition);
}

/**
 * Add a new home (a house or a block of flats) to the town, with no landlord or price yet.
 *
 * @param {Town} town - the simulation state
 * @param {object} details - its fields from the town file or the builder: name, tenure ('rent' or owned), cap (how
 *   many homes it holds), and optionally built, condition, x, y
 * @returns {Home} the new home
 */
export function newHome(town, details) {
  const flat = details.tenure === 'rent';
  const home = town.add({
    kind: 'residence', built: 'standard', condition: 1, ...details, landlord: null, price: null, priceLogged: null,
    profile: { homes: details.cap, markup: flat ? HOMES.markupFlat : HOMES.markupHouse },
    profitEMA: 0, servedEMA: 0, capEMA: details.cap, unmetEMA: 0, revEMA: 0,
  });
  setHomeQuality(home);
  return home;
}

// --- attitudes (settings.attitudes): each household draws a liking in [0,1] per item, logistic(m + spread·normal),
// where m blends the outside culture with the town's residents. The outside culture random-walks slowly
// (updateCulture).
export const ATTITUDES = SETTINGS.attitudes;
export const ATTITUDE_KEYS = Object.keys(ATTITUDES.mean);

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
    logOdds[key] = logit(ATTITUDES.mean[key]);
  }
  return { outside: logOdds, base: { ...logOdds } };
}

/**
 * A day of the outside culture's slow random walk: each item drifts randomly and is pulled back towards its base.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function updateCulture(town) {
  const culture = town.culture;
  for (const key of ATTITUDE_KEYS) {
    const pullBack = ATTITUDES.revert * (culture.base[key] - culture.outside[key]);
    culture.outside[key] += ATTITUDES.drift * randomNormal(town) + pullBack;
  }
}

/**
 * The town's residents' mean liking for each item, or the mean of its logit (the residents' typical liking, which
 * newcomers blend in; blending the logit of the plain mean would ratchet medians towards ½ generation after
 * generation). The starting town (day 0) draws from the outside culture instead.
 *
 * @param {Town} town - the simulation state
 * @param {boolean} [inLogits] - true for the mean of the logits, false for the plain mean
 * @returns {Object<string, number>|null} the mean per attitude, or null on day 0 or with no residents
 */
export function residentMeans(town, inLogits) {
  const residents = households(town);
  // the starting town draws from the outside culture
  if (!residents.length || town.day === 0) return null;
  const means = {};
  for (const key of ATTITUDE_KEYS) {
    let total = 0;
    for (const household of residents) {
      if (inLogits) {
        total += logit(household.att[key]);
      } else {
        total += household.att[key];
      }
    }
    means[key] = total / residents.length;
  }
  return means;
}

/**
 * A newcomer's attitudes: for each item, a liking drawn around a blend of the outside culture and the residents'
 * typical liking (residentsPull), spread by the item's spread.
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
      centre = (1 - ATTITUDES.residentsPull) * town.culture.outside[key] + ATTITUDES.residentsPull * residents[key];
    }
    attitudes[key] = logistic(centre + ATTITUDES.spread[key] * randomNormal(town));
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
 * Add a new household to the town. It draws how many portions it eats a day (each one it would eat out with chance
 * att.eatOut), its attitudes, and how much it values money (log-uniform: as many thrifty as lavish).
 *
 * @param {Town} town - the simulation state
 * @param {string} home - the id of the home it lives in
 * @param {string|null} job - the id of the production line it works at, or null
 * @param {number} cash - the cash it starts with
 * @returns {Household} the new household
 */
export function newHousehold(town, home, job, cash) {
  const portions = randomWholeNumber(town, SETTINGS.food.portions);
  const att = drawAttitudes(town);
  let mealsOut = 0;
  for (let i = 0; i < portions; i++) {
    if (town.rng() < att.eatOut) mealsOut++;
  }
  // log-uniform: as many thrifty as lavish
  const [lowest, highest] = SETTINGS.food.moneyValue;
  const moneyValue = lowest * Math.pow(highest / lowest, town.rng());
  return town.add({
    kind: 'household', name: town.newName(), cash, home, job, usual: {}, away: {}, shop: null, eat: null, needs: {},
    wb: STARTING_WELLBEING, unempDays: 0, portions, mealsOut, moneyValue, att, since: town.day, unlocked: {},
    strength: {}, recent: {}, levelFill: {}, contentment: 1, incomeEMA: job ? town.byId[job].wage : 0,
  });
}
