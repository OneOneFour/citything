// round.js: The economy's clock. The economy counts ROUNDS: in each round every open business, every home building,
// every household and the town itself is reviewed once, from a queue. The queue is built at the start of the round in
// four parts, always in this order:
//   1. open businesses, in supply-chain order (one that makes something another uses goes first; see
//      SUPPLY_CHAIN_STEP), ties in a repeatable shuffle;
//   2. home buildings, by id;
//   3. households, in a repeatable shuffle (by id, round and the town's seed), so none is always first at the shops;
//   4. the town.
// Spread evenly among them: the town's building passes (BUILD_PASS_AGENT) and the FLOWS (stage 3h, FLOW_AGENT:
// time.flowsPerCheckIn of them, the last just before the town's review), in which goods are made (flows.js). A
// business's output is on sale from its review and its flows until its next review, so in this order every household
// shops exactly once in that time; a business buying from another finds what that one has made so far (goods made in
// later flows reach it at the next check-in).
//
// runReviews(town, count) runs the next count reviews, starting a new round whenever the queue is empty; runRound(town)
// runs to the end of the current round. Running a round's queue in one go gives exactly the same town as running it in
// chunks. Agents created during a round (a newcomer, a new business) join the queue from the next round; an agent that
// has gone by the time its turn comes is skipped.

import { hashText } from './core/util.js';
import { BUSINESS_TYPES, RECIPES, SETTINGS } from './core/config.js';
import { businesses, households, residences, townMoney } from './core/queries.js';
import { resetFlows } from './core/ledger.js';
import { reviewBusiness } from './economy/business-review.js';
import { reviewHome } from './economy/home-review.js';
import { reviewHousehold } from './economy/household-review.js';
import { buildPass, reviewTown } from './economy/town-review.js';
import { roadKindCounts } from './world/road-kinds.js';
import { checkGridSupply, rollGridTallies } from './economy/grid.js';
import { settleTill } from './economy/grid-till.js';
import { runFlow } from './economy/flows.js';
import { countPylons } from './world/coverage.js';
import { countPipes } from './world/water-networks.js';
import { checkInOfDay } from './core/time.js';

/** The id the town's own review is queued under. */
export const TOWN_AGENT = 'town';

// the queue's entries for the town's extra building passes between its reviews (stage 3b): settlers, developers,
// newcomers and new businesses, time.buildPassesPerCheckIn − 1 of them spread evenly through the queue (the town's own
// review, last, makes the last pass)
export const BUILD_PASS_AGENT = 'town:build';

// the queue's entries for the flows (stage 3h: goods made, the hourly record; flows.js): time.flowsPerCheckIn of them
// spread evenly through the queue, flow k (1 to flowsPerCheckIn) after floor(k × agents ÷ flowsPerCheckIn) agents, so
// the last comes after every agent, just before the town's review
export const FLOW_AGENT = 'town:flow';

/**
 * Each good made in town by some line of the business catalogue, with the goods made in town that its recipes use.
 *
 * @returns {Object<string, Array<string>>} by good: the local goods its recipes take as inputs, in name order
 */
function localInputsByGood() {
  const made = new Set();
  for (const type in BUSINESS_TYPES) {
    for (const lineSetup of BUSINESS_TYPES[type].lines) {
      made.add(RECIPES[lineSetup.recipe].makes);
    }
  }
  const inputs = {};
  for (const good of made) {
    inputs[good] = new Set();
  }
  for (const recipeKey in RECIPES) {
    const recipe = RECIPES[recipeKey];
    if (!made.has(recipe.makes)) {
      continue;
    }
    // a recipe with qualities has one set of inputs for each; one without (power, water) has one set
    let versions = [recipe];
    if (recipe.qualities) {
      versions = Object.values(recipe.qualities);
    }
    for (const version of versions) {
      for (const input in version.inputs) {
        if (made.has(input) && input !== recipe.makes) {
          inputs[recipe.makes].add(input);
        }
      }
    }
  }
  const sorted = {};
  for (const good of [...made].sort()) {
    sorted[good] = [...inputs[good]].sort();
  }
  return sorted;
}

/**
 * Whether one good is among the inputs of another, directly or through a chain of inputs.
 *
 * @param {Object<string, Array<string>>} inputs - the local inputs of each good
 * @param {string} from - the good whose chain of inputs to search
 * @param {string} target - the good to look for
 * @returns {boolean} true if from uses target, directly or through others
 */
function usesThroughChain(inputs, from, target) {
  const seen = new Set();
  const toVisit = [from];
  while (toVisit.length) {
    const good = toVisit.pop();
    for (const input of inputs[good] || []) {
      if (input === target) {
        return true;
      }
      if (!seen.has(input)) {
        seen.add(input);
        toVisit.push(input);
      }
    }
  }
  return false;
}

/**
 * Each locally made good's step in the supply chain, worked out once from the recipes: a good made from nothing made
 * in town is step 0, a good made from it step 1, and so on (the longest chain of local inputs). Two goods that need
 * each other (power uses water, water uses power) are ordered by name: the input whose name comes later is ignored
 * for the good whose name comes first, so power is step 0 and water step 1.
 *
 * @returns {Object<string, number>} the step of each good made by some line of the catalogue
 */
function supplyChainSteps() {
  const inputs = localInputsByGood();
  const kept = {};
  for (const good in inputs) {
    kept[good] = inputs[good].filter(function (input) {
      const inACycle = usesThroughChain(inputs, input, good);
      return !(inACycle && input > good);
    });
  }
  const steps = {};

  /**
   * A good's step: 0 with no kept local inputs, otherwise one more than its latest input.
   *
   * @param {string} good - the good
   * @returns {number} its step
   */
  function stepOf(good) {
    if (steps[good] != null) {
      return steps[good];
    }
    let step = 0;
    for (const input of kept[good]) {
      step = Math.max(step, stepOf(input) + 1);
    }
    steps[good] = step;
    return step;
  }

  for (const good in kept) {
    stepOf(good);
  }
  return steps;
}

/** Each locally made good's step in the supply chain (supplyChainSteps). */
export const SUPPLY_CHAIN_STEP = supplyChainSteps();

/**
 * A business's step in the supply chain: the latest step of the goods its lines make, so it goes after every business
 * making something it uses.
 *
 * @param {Business} business - the business
 * @returns {number} its step
 */
export function businessStep(business) {
  let step = 0;
  for (const lineSetup of BUSINESS_TYPES[business.type].lines) {
    step = Math.max(step, SUPPLY_CHAIN_STEP[RECIPES[lineSetup.recipe].makes] ?? 0);
  }
  return step;
}

/**
 * A repeatable shuffle key for an agent in a round: a hash of its id, the round and the town's seed.
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the agent's id
 * @returns {number} a whole number; sorting by it shuffles the agents differently each round
 */
function shuffleKey(town, id) {
  return hashText(id + '|' + town.round + '|' + town.seed);
}

/**
 * Compares two ids by a number worked out for each, then by id, so a sort never depends on the order it started in.
 *
 * @param {number} keyA - the first's number
 * @param {number} keyB - the second's number
 * @param {string} idA - the first's id
 * @param {string} idB - the second's id
 * @returns {number} negative if the first goes first
 */
function compareKeys(keyA, keyB, idA, idB) {
  if (keyA !== keyB) {
    return keyA - keyB;
  }
  if (idA < idB) {
    return -1;
  }
  if (idA > idB) {
    return 1;
  }
  return 0;
}

/**
 * The ids of the agents to review this round, in the queue's order: open businesses (supply-chain step, then the
 * round's shuffle), home buildings (by id), households (the round's shuffle), then the town; with the flows
 * (FLOW_AGENT) and the town's building passes (BUILD_PASS_AGENT) spread evenly among them (in order of their share of
 * the check-in where several fall at the same place).
 *
 * @param {Town} town - the simulation state (its round is the one being queued)
 * @returns {Array<string>} the ids, 'town' last
 */
export function buildQueue(town) {
  const openBusinesses = businesses(town).filter(business => business.open);
  const businessOrder = openBusinesses.map(function (business) {
    return { id: business.id, step: businessStep(business), key: shuffleKey(town, business.id) };
  });
  businessOrder.sort(function (a, b) {
    if (a.step !== b.step) {
      return a.step - b.step;
    }
    return compareKeys(a.key, b.key, a.id, b.id);
  });

  const homeOrder = residences(town).map(home => home.id);
  homeOrder.sort(function (a, b) {
    return compareKeys(idNumber(a), idNumber(b), a, b);
  });

  const householdOrder = households(town).map(function (household) {
    return { id: household.id, key: shuffleKey(town, household.id) };
  });
  householdOrder.sort((a, b) => compareKeys(a.key, b.key, a.id, b.id));

  const agents = [];
  for (const entry of businessOrder) {
    agents.push(entry.id);
  }
  for (const id of homeOrder) {
    agents.push(id);
  }
  for (const entry of householdOrder) {
    agents.push(entry.id);
  }
  // the flows, spread evenly: flow k (1 to flows) comes after floor(k × agents ÷ flows) agents; and the town's building
  // passes: pass k (1 to passes − 1) after floor(k × agents ÷ passes) agents. Where several fall at the same place (a
  // town with few agents) they go in order of their share of the check-in (k ÷ flows, k ÷ passes), a building pass
  // before a flow at the same share, so each hour still has its flow and its building pass.
  const flows = SETTINGS.time.flowsPerCheckIn;
  const passes = SETTINGS.time.buildPassesPerCheckIn;
  const queue = [];
  let flowsPlaced = 0;
  let passesPlaced = 0;
  for (let index = 0; index <= agents.length; index++) {
    let placing = true;
    while (placing) {
      const flowDue = flowsPlaced < flows && Math.floor((flowsPlaced + 1) * agents.length / flows) === index;
      const passDue = passesPlaced < passes - 1 && Math.floor((passesPlaced + 1) * agents.length / passes) === index;
      if (!flowDue && !passDue) {
        placing = false;
        continue;
      }
      const passFirst = passDue && (!flowDue || (passesPlaced + 1) / passes <= (flowsPlaced + 1) / flows);
      if (passFirst) {
        queue.push(BUILD_PASS_AGENT);
        passesPlaced++;
      } else {
        queue.push(FLOW_AGENT);
        flowsPlaced++;
      }
    }
    if (index < agents.length) {
      queue.push(agents[index]);
    }
  }
  queue.push(TOWN_AGENT);
  return queue;
}

/**
 * The number in a node's id ('n12' is 12), for ordering by id the way ids were given out.
 *
 * @param {string} id - a node's id
 * @returns {number} its number, or 0 if it has none
 */
function idNumber(id) {
  const digits = id.replace(/^\D+/, '');
  return Number(digits) || 0;
}

/**
 * Starts a round: counts it (the first round is round 0), starts the round's town-wide tallies afresh (the payments and
 * shipments drawn by the Economy graph, what went to and from the outside world, each gateway's trucks), notes the
 * money held in town for the money check, and builds the queue.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function startRound(town) {
  if (town.queue) {
    town.round++;
    town.lastRoundTransfers = town.transfers;
    town.lastRoundGoods = town.goods;
  }
  town.transfers = [];
  town.goods = [];
  town.worldThisRound = { in: {}, out: {} };
  resetFlows(town.byId.world);
  // a gateway's trucks are a day's allowance: they start again at midnight; so do each home's and business's counts
  // of power and water, and the grid till's day is settled with the town fund (stage 3i); at every check-in the news
  // says if a grid has lost its supply
  if (checkInOfDay(town.round) === 0) {
    for (const gateway of town.gateways) {
      gateway.spacesUsed = 0;
    }
    rollGridTallies(town);
    settleTill(town);
  }
  checkGridSupply(town);
  town.moneyAtRoundStart = townMoney(town);
  town.queue = { round: town.round, ids: buildQueue(town), next: 0, flowsDone: 0 };
}

/**
 * Runs one agent's review, unless it has gone (a household that left, a business that closed or is gone, a home
 * demolished); or a flow, or one of the town's building passes.
 *
 * @param {Town} town - the simulation state
 * @param {string} id - the agent's id, or 'town'
 * @returns {void}
 */
function runReview(town, id) {
  if (id === FLOW_AGENT) {
    town.queue.flowsDone++;
    runFlow(town, town.queue.flowsDone);
    return;
  }
  if (id === BUILD_PASS_AGENT) {
    buildPass(town);
    return;
  }
  if (id === TOWN_AGENT) {
    // the economy never reads the map: the town's review is handed the count of road tiles, pylons and pipes, for their
    // upkeep
    reviewTown(town, roadKindCounts(town.map), countPylons(town.map), countPipes(town.map));
    return;
  }
  const node = town.byId[id];
  if (!node || node.gone) {
    return;
  }
  if (node.kind === 'firm') {
    if (node.open) {
      reviewBusiness(town, node);
    }
  } else if (node.kind === 'residence') {
    reviewHome(town, node);
  } else if (node.kind === 'household') {
    reviewHousehold(town, node);
  }
}

/**
 * Whether the current round's queue has been run to its end (or no round has started yet).
 *
 * @param {Town} town - the simulation state
 * @returns {boolean} true if the next review starts a new round
 */
export function roundFinished(town) {
  return !town.queue || town.queue.next >= town.queue.ids.length;
}

/**
 * Runs the next reviews from the queue, starting a new round whenever the queue is empty.
 *
 * @param {Town} town - the simulation state
 * @param {number} count - how many reviews to run (whole number)
 * @returns {void}
 */
export function runReviews(town, count) {
  for (let done = 0; done < count; done++) {
    if (roundFinished(town)) {
      startRound(town);
    }
    const id = town.queue.ids[town.queue.next];
    town.queue.next++;
    runReview(town, id);
  }
}

/**
 * Runs to the end of the current round (a whole new round if the last one has finished).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function runRound(town) {
  if (roundFinished(town)) {
    startRound(town);
  }
  runReviews(town, town.queue.ids.length - town.queue.next);
}

/**
 * Runs whole rounds.
 *
 * @param {Town} town - the simulation state
 * @param {number} count - how many rounds
 * @returns {void}
 */
export function runRounds(town, count) {
  for (let i = 0; i < count; i++) {
    runRound(town);
  }
}

/**
 * How many reviews are left in the current round (0 once it has finished).
 *
 * @param {Town} town - the simulation state
 * @returns {number} reviews still to run this round
 */
export function reviewsLeftInRound(town) {
  if (roundFinished(town)) {
    return 0;
  }
  return town.queue.ids.length - town.queue.next;
}
