// demand.js: Random trips for the traffic lab and its tests (stage 4): vehicles from every terminal to another at a
// steady rate, and walkers from kerb to kerb. Seeded, so the same seed gives the same trips. In stage 5 the town's trip
// table takes its place.

import { makeRng } from '../../core/util.js';
import { addTrip } from './sim.js';

/**
 * Adds a stretch of random trips: from each terminal, vehicles at a steady rate (evenly spaced, starting at a random
 * offset) to a random other terminal, a share of them trucks; from each kerb, walkers to a random kerb within a few
 * hundred metres.
 *
 * @param {object} traffic - the traffic
 * @param {object} demand - vehiclesPerHourPerTerminal, walkersPerHourPerCorner, from (seconds), seconds (how long),
 *   seed, truckShare, prefix (for trip ids)
 * @returns {number} the trips added
 */
export function addDemand(traffic, demand) {
  const random = makeRng(demand.seed);
  const network = traffic.network;
  const terminals = network.terminals.filter(id => network.junctions.get(id).arms[0].outLanes.length);
  const exits = network.terminals.filter(id => network.junctions.get(id).arms[0].inLanes.length);
  const prefix = demand.prefix || 'd';
  let added = 0;
  const end = demand.from + demand.seconds;
  if (demand.vehiclesPerHourPerTerminal > 0 && exits.length) {
    const spacing = 3600 / demand.vehiclesPerHourPerTerminal;
    for (const from of terminals) {
      for (let time = demand.from + random() * spacing; time < end; time += spacing) {
        const choices = exits.filter(id => id !== from);
        if (!choices.length) {
          break;
        }
        const to = choices[Math.floor(random() * choices.length)];
        let vehicleType = 'car';
        if (random() < (demand.truckShare || 0)) {
          vehicleType = 'truck';
        }
        addTrip(traffic, { id: `${prefix}${added}`, mode: 'drive', from: { terminal: from }, to: { terminal: to }, departAt: time, vehicleType });
        added++;
      }
    }
  }
  const kerbs = Array.from(traffic.walkGraph.nodes.keys()).sort();
  if (demand.walkersPerHourPerCorner > 0 && kerbs.length > 1) {
    const spacing = 3600 / demand.walkersPerHourPerCorner;
    for (const from of kerbs) {
      const start = traffic.walkGraph.nodes.get(from);
      const near = kerbs.filter(function (id) {
        const node = traffic.walkGraph.nodes.get(id);
        return id !== from && Math.hypot(node.x - start.x, node.y - start.y) < 300;
      });
      if (!near.length) {
        continue;
      }
      for (let time = demand.from + random() * spacing; time < end; time += spacing) {
        const to = near[Math.floor(random() * near.length)];
        addTrip(traffic, { id: `${prefix}w${added}`, mode: 'walk', from: { kerb: from }, to: { kerb: to }, departAt: time });
        added++;
      }
    }
  }
  return added;
}
