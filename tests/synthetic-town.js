// synthetic-town.js: A big town built in code, for measuring speed (tests/big-town.js)
// and for the street tests. It is not a balanced town: it exists to time the code at 1,000, 5,000 or 20,000 people.
//
// Its map is sized to fit: a street grid (a road across every 5 rows and down every 7 columns) whose blocks of land hold
// the businesses and blocks of flats, two lots of 3 tiles a block (or one lot of 4 for a wider building), and a band of
// farms and logging camps along a road below it: each a 12×12 cell zoned agricultural (forest for a logging camp), its
// 3×3 yard in the cell's corner by the road and the rest its claimed land (stage 3g). One gateway, with trucks enough that trade isn't the limit. The
// economy is handed the same free-flow estimate as any town, from the road graph.

import { BUSINESS_TYPES, HOME_TYPES, SETTINGS, maxWorkersOf } from '../src/engine/core/config.js';
import { runningCostPerDay } from '../src/engine/economy/business.js';
import { writePeopleRows } from '../src/engine/economy/trip-table.js';
import { createTown, newBusiness, newHome, newHousehold, openingPrice, seedStartingClaim } from '../src/engine/town.js';
import { placeBuilding } from '../src/engine/world/space.js';
import { unitCost } from '../src/engine/economy/pricing.js';
import { stockStartingLine } from '../src/engine/economy/production.js';

// how many of each kind of business, per 100 people, and at which quality
const BUSINESSES_PER_100_PEOPLE = [
  ['grocery', 0.8, 'standard'],
  ['cafe', 0.8, 'standard'],
  ['diner', 0.6, 'good'],
  ['noodle', 0.6, 'standard'],
  ['workshop', 0.5, 'standard'],
  ['power', 0.2, null],
  ['water', 0.2, null],
  ['farm', 0.15, 'standard'],
  ['logging', 0.1, 'standard'],
];
// people per household, on average, and what each household starts with
const PEOPLE_PER_HOUSEHOLD = 1.6;
const HOUSEHOLD_CASH = 3000;
// the street grid
const ROAD_EVERY_DOWN = 5;
const ROAD_EVERY_ACROSS = 7;
// a rural cell (a farm's or logging camp's yard and its land) and the gap between them
const RURAL_SIZE = 12;

/**
 * The plan of what goes in the town: each business to open (type and quality), and how many blocks of flats.
 *
 * @param {number} people - about how many people it should have
 * @returns {{businesses: Array<{type: string, quality: (string|null)}>, blocks: number}} the plan
 */
function townPlan(people) {
  const businesses = [];
  for (const [type, perHundred, quality] of BUSINESSES_PER_100_PEOPLE) {
    const count = Math.max(1, Math.round(perHundred * people / 100));
    for (let i = 0; i < count; i++) {
      businesses.push({ type, quality });
    }
  }
  const homesPerBlock = HOME_TYPES.block.homes;
  const blocks = Math.ceil(people / PEOPLE_PER_HOUSEHOLD / homesPerBlock);
  return { businesses, blocks };
}

/**
 * Whether a building goes in the farm band (it is rural and too big for a street block).
 *
 * @param {string} type - a business type
 * @returns {boolean} true for a rural business
 */
function isRural(type) {
  return Boolean(BUSINESS_TYPES[type].rural);
}

/**
 * The top-left tile of the nth rural cell (row by row along the rural roads).
 *
 * @param {number} side - the town zone's width and height, in tiles
 * @param {number} n - which cell, from 0
 * @returns {{x: number, y: number}} its top-left tile
 */
function ruralCell(side, n) {
  const ruralPerRow = Math.floor((side - 1) / (RURAL_SIZE + 1));
  const row = Math.floor(n / ruralPerRow);
  const column = n % ruralPerRow;
  return { x: 1 + column * (RURAL_SIZE + 1), y: side + row * (RURAL_SIZE + 2) + 1 };
}

/**
 * The town's description, in the form of a starting town in town.jsonc: a map sized to fit the plan, and no buildings
 * (they are placed in code). Each rural cell is zoned agricultural, and a logging camp's is forest.
 *
 * @param {object} plan - from townPlan
 * @returns {object} the description
 */
function townDescription(plan) {
  // a building wider than a street lot takes a whole block of two (a power plant, and since stage 5b a block of flats)
  const lotsTaken = footprint => (footprint[0] > 3 ? 2 : 1);
  let urbanLots = plan.blocks * lotsTaken(HOME_TYPES.block.footprint);
  for (const entry of plan.businesses.filter(each => !isRural(each.type))) {
    urbanLots += lotsTaken(BUSINESS_TYPES[entry.type].footprint);
  }
  const ruralLots = plan.businesses.filter(entry => isRural(entry.type)).length;
  // each street block holds two lots; leave a tenth spare
  const blocksNeeded = Math.ceil(urbanLots / 2 * 1.1);
  const cellArea = ROAD_EVERY_DOWN * ROAD_EVERY_ACROSS;
  let side = Math.ceil(Math.sqrt(blocksNeeded * cellArea) / cellArea) * cellArea;
  side = Math.max(side, 70);
  const ruralPerRow = Math.floor((side - 1) / (RURAL_SIZE + 1));
  const ruralRows = Math.ceil(ruralLots / ruralPerRow);
  const height = side + 1 + ruralRows * (RURAL_SIZE + 2);
  const roads = [];
  for (let y = ROAD_EVERY_DOWN; y <= side; y += ROAD_EVERY_DOWN) {
    roads.push([0, y, side - 1, y]);
  }
  for (let x = 0; x < side; x += ROAD_EVERY_ACROSS) {
    roads.push([x, 1, x, side]);
  }
  for (let row = 0; row < ruralRows; row++) {
    const y = side + (row + 1) * (RURAL_SIZE + 2) - 1;
    roads.push([0, y, side - 1, y]);
    roads.push([0, side, 0, y]);
  }
  const forest = [];
  const agricultural = [];
  const ruralTypes = plan.businesses.filter(entry => isRural(entry.type)).map(entry => entry.type);
  ruralTypes.forEach(function (type, n) {
    const cell = ruralCell(side, n);
    agricultural.push([cell.x, cell.y, RURAL_SIZE, RURAL_SIZE]);
    if (BUSINESS_TYPES[type].claims === 'forest') {
      forest.push([cell.x, cell.y, RURAL_SIZE, RURAL_SIZE]);
    }
  });
  return {
    label: 'A synthetic town',
    welcome: 'A synthetic town, built to measure speed.',
    map: { size: [side, height], roads, forest, zones: { agricultural }, outside: [0, ROAD_EVERY_DOWN] },
    gateways: [{ name: 'Road out' }],
    firms: [],
    homes: [],
    households: [],
    householdNames: ['Ada', 'Ben', 'Cleo', 'Dev', 'Edie', 'Finn', 'Gus', 'Hana', 'Ivo', 'Jun', 'Kit', 'Lola', 'Milo'],
  };
}

/**
 * The lots of the street grid, in order: for each block of land (6 × 4 tiles between roads), a left and a right lot
 * of 3 tiles, both touching the road above it.
 *
 * @param {number} side - the town zone's width and height, in tiles
 * @returns {Array<{x: number, y: number, wide: boolean}>} each lot's top-left tile (wide: a whole block's lot)
 */
function streetLots(side) {
  const lots = [];
  for (let y = ROAD_EVERY_DOWN + 1; y + 3 < side; y += ROAD_EVERY_DOWN) {
    for (let x = 1; x + 5 < side; x += ROAD_EVERY_ACROSS) {
      lots.push({ x, y });
      lots.push({ x: x + 3, y });
    }
  }
  return lots;
}

/**
 * Builds a synthetic town of about some number of people: businesses (owned from outside, with cash to start on),
 * blocks of flats let by outside owners, and households moved in for every job, then more out of work, until it has
 * the people asked for.
 *
 * @param {number} seed - the seed
 * @param {number} people - about how many people it should have
 * @returns {Town} the town
 */
export function createSyntheticTown(seed, people) {
  const plan = townPlan(people);
  const description = townDescription(plan);
  const town = createTown(seed, description);
  const side = description.map.size[0];
  const lots = streetLots(side);
  let nextLot = 0;
  let nextRural = 0;

  /**
   * Places a building on the next lot that fits it (a farm or logging camp: its yard in the next rural cell, and its
   * claim).
   *
   * @param {Business|Home} node - the building
   * @param {number[]} footprint - [w, h]
   * @returns {void}
   */
  function placeNext(node, footprint) {
    if (node.kind === 'firm' && isRural(node.type)) {
      // its yard in the cell's bottom-left corner, by the rural road below the cell; the rest of the cell its land
      const cell = ruralCell(side, nextRural);
      nextRural++;
      placeBuilding(town, node, cell.x, cell.y + RURAL_SIZE - footprint[1]);
      seedStartingClaim(town, node, 'a synthetic town');
      return;
    }
    if (footprint[0] > 3) {
      // a wide building takes a whole block: start it on a block's left lot
      if (lots[nextLot].x % ROAD_EVERY_ACROSS !== 1) {
        nextLot++;
      }
      placeBuilding(town, node, lots[nextLot].x, lots[nextLot].y);
      nextLot += 2;
      return;
    }
    placeBuilding(town, node, lots[nextLot].x, lots[nextLot].y);
    nextLot++;
  }

  for (const entry of plan.businesses) {
    const business = newBusiness(town, entry.type, { cash: 0, quality: entry.quality });
    business.owner = 'world';
    placeNext(business, BUSINESS_TYPES[entry.type].footprint);
  }
  for (let i = 0; i < plan.blocks; i++) {
    const home = newHome(town, { name: 'Block ' + (i + 1), homeType: 'block', tenure: 'rent', built: 'standard' });
    home.landlord = 'world';
    placeNext(home, HOME_TYPES.block.footprint);
  }

  // households: one for each job, then more out of work, until there are the people asked for
  const openJobs = [];
  for (const business of town.nodes.filter(node => node.kind === 'firm')) {
    for (const line of business.lines) {
      for (let place = 0; place < maxWorkersOf(line); place++) {
        openJobs.push(line);
      }
    }
  }
  const freeUnits = [];
  for (const home of town.nodes.filter(node => node.kind === 'residence')) {
    for (const unit of home.units) {
      freeUnits.push({ home, unit });
    }
  }
  let peopleSoFar = 0;
  while (peopleSoFar < people && freeUnits.length) {
    const place = freeUnits.shift();
    const line = openJobs.shift() || null;
    const household = newHousehold(town, place.home.id, line ? line.id : null, HOUSEHOLD_CASH, undefined, place.unit.index);
    peopleSoFar += household.members.length;
  }

  // every line wants the staff it has, opens at its estimated price, and holds some stock to start
  for (const business of town.nodes.filter(node => node.kind === 'firm')) {
    for (const line of business.lines) {
      line.wanted = town.index.staffByLine.get(line.id) ? town.index.staffByLine.get(line.id).length : 0;
      line.price = openingPrice(town, line);
      line.priceLogged = line.price;
      stockStartingLine(town, line);
    }
    // it opens with closing.openingStakeDays of its wages, as a business opened during play would of its costs
    const stake = Math.round(SETTINGS.closing.openingStakeDays * runningCostPerDay(town, business));
    business.cash = stake;
    business.openingCost = stake;
  }
  for (const home of town.nodes.filter(node => node.kind === 'residence')) {
    home.price = unitCost(town, home).total * (1 + home.profile.markup);
    home.priceLogged = home.price;
  }
  // everyone's home and work in the trip table from the start (as in createTown)
  for (const household of town.nodes.filter(node => node.kind === 'household')) {
    writePeopleRows(town, household, []);
  }
  return town;
}
