// The round and its queue (round.js): the supply chain's steps come from the recipes; the queue holds every open
// business (in supply-chain order), every home building (by id), every household (in a shuffle that changes each round)
// and then the town; the same town, seed and round give the same queue; and running a round in chunks of reviews gives
// the same town as running it whole.
//   node tests/round.js
import * as C from '../src/engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints the first few) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (condition) {
    return;
  }
  failures++;
  if (failures <= 20) {
    console.log('FAIL: ' + message);
  }
}

/**
 * Rule: a good made from nothing made in town is step 0, a good made from it one step later, and two goods that need
 * each other are ordered by name (power before water).
 *
 * @returns {void}
 */
function checkSupplyChain() {
  const steps = C.SUPPLY_CHAIN_STEP;
  check(steps.power === 0, `power should be step 0 (it needs water, which comes later by name), not ${steps.power}`);
  check(steps.water === 1, `water should be step 1 (made with power), not ${steps.water}`);
  check(steps.produce > steps.water, 'produce (made with power and water) should come after water');
  check(steps.groceries > steps.produce, 'groceries (made from produce) should come after produce');
  check(steps.meals > steps.produce, 'meals (made from produce) should come after produce');
  check(steps.furniture > steps.timber, 'furniture (made from timber) should come after timber');
  console.log(`supply chain: ${Object.entries(steps).map(([good, step]) => good + ' ' + step).join(', ')}`);
}

/**
 * Rule: the queue has its four parts in order (open businesses in supply-chain order, home buildings by id,
 * households, the town last), each agent once, and is the same for the same town, seed and round; the households'
 * order changes from round to round; and the town's building passes and the flows (stage 3h) are spread evenly
 * through it, the last flow just before the town's review.
 *
 * @param {string} townKey - which starting town
 * @returns {void}
 */
function checkQueueOrder(townKey) {
  const town = C.createTown(5, townKey);
  const fullQueue = C.buildQueue(town);
  // the town's building passes (stage 3b): buildPassesPerCheckIn − 1 of them, spread evenly; the rest of the checks
  // are about the agents
  const passes = C.SETTINGS.time.buildPassesPerCheckIn;
  const flows = C.SETTINGS.time.flowsPerCheckIn;
  const queue = fullQueue.filter(id => id !== C.BUILD_PASS_AGENT && id !== C.FLOW_AGENT);
  const agentsCount = queue.length - 1;
  const passAfter = [];
  const flowAfter = [];
  let agentsSoFar = 0;
  for (const id of fullQueue) {
    if (id === C.BUILD_PASS_AGENT) {
      passAfter.push(agentsSoFar);
    } else if (id === C.FLOW_AGENT) {
      flowAfter.push(agentsSoFar);
    } else {
      agentsSoFar++;
    }
  }
  check(passAfter.length === passes - 1, `${townKey}: ${passes - 1} building passes in the queue (got ${passAfter.length})`);
  passAfter.forEach(function (agentsBefore, k) {
    check(agentsBefore === Math.floor((k + 1) * agentsCount / passes), `${townKey}: building pass ${k + 1} comes after its share of the agents`);
  });
  check(flowAfter.length === flows, `${townKey}: ${flows} flows in the queue (got ${flowAfter.length})`);
  flowAfter.forEach(function (agentsBefore, k) {
    check(agentsBefore === Math.floor((k + 1) * agentsCount / flows), `${townKey}: flow ${k + 1} comes after its share of the agents`);
  });
  check(fullQueue[fullQueue.length - 2] === C.FLOW_AGENT, `${townKey}: the last flow comes just before the town's review`);
  const again = C.buildQueue(C.createTown(5, townKey));
  check(fullQueue.join() === again.join(), `${townKey}: the same town and seed should give the same queue`);
  check(queue[queue.length - 1] === C.TOWN_AGENT, `${townKey}: the town's review should come last`);
  check(new Set(queue).size === queue.length, `${townKey}: no agent should be queued twice`);

  const kinds = queue.map(function (id) {
    if (id === C.TOWN_AGENT) {
      return 3;
    }
    const node = town.byId[id];
    if (node.kind === 'firm') {
      return 0;
    }
    if (node.kind === 'residence') {
      return 1;
    }
    return 2;
  });
  let inOrder = true;
  for (let i = 1; i < kinds.length; i++) {
    if (kinds[i] < kinds[i - 1]) {
      inOrder = false;
    }
  }
  check(inOrder, `${townKey}: the queue should run businesses, then homes, then households, then the town`);

  const businessSteps = queue.filter(id => kinds[queue.indexOf(id)] === 0).map(id => C.businessStep(town.byId[id]));
  let stepsInOrder = true;
  for (let i = 1; i < businessSteps.length; i++) {
    if (businessSteps[i] < businessSteps[i - 1]) {
      stepsInOrder = false;
    }
  }
  check(stepsInOrder, `${townKey}: businesses should be queued in supply-chain order`);

  const openBusinesses = C.businesses(town).filter(business => business.open).length;
  const homes = C.residences(town).length;
  const households = C.households(town).length;
  check(queue.length === openBusinesses + homes + households + 1,
    `${townKey}: the queue should hold every open business, home and household once, and the town`);

  // a later round shuffles the households differently
  town.round = town.round + 1;
  const nextRound = C.buildQueue(town);
  const householdsNow = queue.filter((id, index) => kinds[index] === 2).join();
  const householdsNext = nextRound.filter(id => town.byId[id] && town.byId[id].kind === 'household').join();
  check(householdsNow !== householdsNext, `${townKey}: the households' order should change from one round to the next`);
  console.log(`${townKey}: a queue of ${queue.length} (${openBusinesses} businesses, ${homes} homes, ` +
    `${households} households, the town)`);
}

/**
 * Rule: running a round in chunks of reviews ends with the same queue position, round and town as running it whole.
 *
 * @param {string} townKey - which starting town
 * @param {number} chunk - reviews per chunk
 * @returns {void}
 */
function checkChunksEqualRounds(townKey, chunk) {
  const whole = C.createTown(9, townKey);
  const chunked = C.createTown(9, townKey);
  const rounds = 3;
  let totalReviews = 0;
  for (let i = 0; i < rounds; i++) {
    C.runRound(whole);
    totalReviews += whole.queue.ids.length;
  }
  // the same number of reviews in chunks, which cross from one round into the next
  let done = 0;
  while (done < totalReviews) {
    const count = Math.min(chunk, totalReviews - done);
    C.runReviews(chunked, count);
    done += count;
  }
  check(whole.round === chunked.round, `${townKey}: chunks of ${chunk} should reach round ${whole.round}, not ${chunked.round}`);
  check(C.fingerprintOf(whole) === C.fingerprintOf(chunked),
    `${townKey}: running ${rounds} rounds in chunks of ${chunk} reviews should give the same town as whole rounds`);
}

checkSupplyChain();
for (const townKey of ['riverside', 'millbrook']) {
  checkQueueOrder(townKey);
  checkChunksEqualRounds(townKey, 7);
}

if (failures) {
  console.log(`${failures} of ${checks} round checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} round checks: the supply chain's steps come from the recipes; the queue holds every open business in supply-chain order, every home, every household (shuffled anew each round) and then the town; and chunks of reviews give the same town as whole rounds.`);
