// The traffic engine's speed (stage 4): how long one step takes with many vehicles, and how many steps a second that
// allows at the town's speeds. 1× is 24 steps a second (one street minute a real second, movement 10× slower than the
// clock, steps of 0.25 s), 2× 48, 3× 72 and 5× 120. To run at 60 frames a second, the steps a frame must fit in a
// frame (16.7 ms) with room for everything else; the share of each second spent stepping is printed for each speed.
// It never passes or fails (like tests/big-town.js).
//   node --expose-gc tests/lab-speed.js [vehicles=2000,10000]
import { readConfig } from '../src/config-files.js';
import { buildNetwork } from '../src/engine/traffic/lab/network.js';
import { gridSpec, parallelRoadsSpec } from '../src/engine/traffic/lab/builder-test.js';
import { addTrip, createTraffic, step } from '../src/engine/traffic/lab/sim.js';
import { entryLaneOf, exitLaneOf } from '../src/engine/traffic/lab/network.js';
import { findRoute } from '../src/engine/traffic/lab/routing.js';

const CONFIG = readConfig().traffic;
const SPEEDS = [{ name: '1×', steps: 24 }, { name: '2×', steps: 48 }, { name: '3×', steps: 72 }, { name: '5×', steps: 120 }];

/**
 * Fills many long parallel streets with vehicles (each lane gets its share, setting off a few seconds apart, both
 * ways), runs until they are all on the road, then times steps.
 *
 * @param {number} target - vehicles wanted on the road
 * @returns {{vehicles: number, msPerStep: number}} the vehicles on the road while timing, and the time per step
 */
function timeParallel(target) {
  const perLane = 20;
  const roads = Math.ceil(target / (perLane * 2));
  const network = buildNetwork(parallelRoadsSpec(roads, 4000), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  let id = 0;
  for (let road = 0; road < roads; road++) {
    for (let i = 0; i < perLane; i++) {
      addTrip(traffic, { id: 't' + id++, mode: 'drive', from: { terminal: 'A' + road }, to: { terminal: 'B' + road }, departAt: i * 3 });
      addTrip(traffic, { id: 't' + id++, mode: 'drive', from: { terminal: 'B' + road }, to: { terminal: 'A' + road }, departAt: i * 3 });
    }
  }
  step(traffic, perLane * 3 + 5);
  return timeSteps(traffic, 200);
}

/**
 * Times steps of a traffic.
 *
 * @param {object} traffic - the traffic
 * @param {number} count - steps to time
 * @returns {{vehicles: number, msPerStep: number}} the vehicles on the road, and the time per step
 */
function timeSteps(traffic, count) {
  // no new trips while timing: each new trip's route is a search over the whole network (timed on its own below),
  // which is not the cost of a step
  traffic.pending = [];
  if (globalThis.gc) {
    globalThis.gc();
  }
  const vehicles = traffic.vehicles.length;
  const started = performance.now();
  for (let i = 0; i < count; i++) {
    step(traffic, CONFIG.stepSeconds);
  }
  return { vehicles, msPerStep: (performance.now() - started) / count };
}

/**
 * Fills the 4×4 grid of signals by steady demand from every terminal, and times steps once it is busy (fewer vehicles
 * than the parallel streets hold, but every one of them deciding at junctions).
 *
 * @param {number} perHour - vehicles an hour from each terminal
 * @param {number} size - junctions along each side of the grid
 * @returns {{vehicles: number, msPerStep: number}} the vehicles on the road, and the time per step
 */
function timeGrid(perHour, size) {
  const network = buildNetwork(gridSpec('signal', { size }), CONFIG);
  const traffic = createTraffic(network, CONFIG);
  const terminals = network.terminals;
  let id = 0;
  let seed = 7;
  /**
   * A next pseudo-random number in [0, 1).
   *
   * @returns {number} the number
   */
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (const from of terminals) {
    for (let t = 0; t < 1200; t += 3600 / perHour) {
      let to = from;
      while (to === from) {
        to = terminals[Math.floor(random() * terminals.length)];
      }
      addTrip(traffic, { id: 'g' + id++, mode: 'drive', from: { terminal: from }, to: { terminal: to }, departAt: t });
    }
  }
  step(traffic, 900);
  return timeSteps(traffic, 400);
}

/**
 * Prints a timing and what it allows at each speed.
 *
 * @param {string} label - what was timed
 * @param {{vehicles: number, msPerStep: number}} timing - the result
 * @returns {void}
 */
function report(label, timing) {
  const shares = SPEEDS.map(function (speed) {
    const share = timing.msPerStep * speed.steps / 10;
    return `${speed.name} ${speed.steps}/s → ${share.toFixed(1)}% of each second`;
  });
  const allowed = Math.floor(1000 / timing.msPerStep);
  console.log(`${label}: ${timing.vehicles} vehicles, ${timing.msPerStep.toFixed(3)} ms a step (at most ${allowed} steps a second); ${shares.join('; ')}`);
}

const targets = (process.argv[2] || '2000,10000').split(',').map(Number);
for (const target of targets) {
  report(`parallel streets, ${target} wanted`, timeParallel(target));
}
report('4×4 grid of signals, busy', timeGrid(360, 4));
report('16×16 grid of signals, busy (every vehicle deciding at junctions)', timeGrid(400, 16));
report('32×32 grid of signals, busy', timeGrid(400, 32));
timeRouting(32);

/**
 * Times finding a route across an n×n grid of signals with an empty cache (what a trip pays when it sets off on a
 * route not found before; the town's repeated trips find theirs in the cache).
 *
 * @param {number} size - junctions along each side
 * @returns {void}
 */
function timeRouting(size) {
  const network = buildNetwork(gridSpec('signal', { size }), CONFIG);
  const terminals = network.terminals;
  const started = performance.now();
  let count = 0;
  for (let i = 0; i < 50; i++) {
    const from = entryLaneOf(network, terminals[i % terminals.length]);
    const to = exitLaneOf(network, terminals[(i * 7 + 3) % terminals.length]);
    findRoute(network, from, 0, to, network.lanes.get(to).length);
    count++;
  }
  console.log(`a route across the ${size}×${size} grid (${network.lanes.size} lanes), not cached: ${((performance.now() - started) / count).toFixed(1)} ms`);
}
