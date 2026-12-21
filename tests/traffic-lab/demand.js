// demand.js: Random trips for the traffic engine's tests only (stage 4; moved here from src/engine/traffic/lab/ in
// stage 5): vehicles from every terminal to another at a
// steady rate, and walkers from kerb to kerb. A network with fewer than two roads out (a town's, built from the map)
// gets its drives between kerbs and its road out instead: four sources at the same rate, each trip between two random
// places of those. Seeded, so the same seed gives the same trips. In stage 5 the town's trip table takes its place.

import { makeRng } from '../../src/engine/core/util.js';
import { addTrip } from '../../src/engine/traffic/sim.js';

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
  if (demand.vehiclesPerHourPerTerminal > 0 && exits.length >= 2) {
    const spacing = 3600 / demand.vehiclesPerHourPerTerminal;
    for (const from of terminals) {
      for (let time = demand.from + random() * spacing; time < end; time += spacing) {
        const choices = exits.filter(id => id !== from);
        if (!choices.length) {
          break;
        }
        const to = choices[Math.floor(random() * choices.length)];
        addTrip(traffic, { id: `${prefix}${added}`, mode: 'drive', from: { terminal: from }, to: { terminal: to }, departAt: time, vehicleType: vehicleTypeFor(random, demand) });
        added++;
      }
    }
  } else if (demand.vehiclesPerHourPerTerminal > 0) {
    const kerbLanes = Array.from(network.lanes.values()).filter(lane => lane.kind === 'link' && lane.length >= 12).map(lane => lane.id).sort();
    if (kerbLanes.length >= 2) {
      const spacing = 3600 / demand.vehiclesPerHourPerTerminal;
      for (let source = 0; source < 4; source++) {
        for (let time = demand.from + random() * spacing; time < end; time += spacing) {
          const from = randomPlace(random, network, kerbLanes, terminals);
          let to = randomPlace(random, network, kerbLanes, exits);
          const samePlace = (from.lane && to.lane === from.lane) || (from.terminal && to.terminal === from.terminal);
          if (samePlace) {
            to = randomPlace(random, network, kerbLanes, []);
          }
          addTrip(traffic, { id: `${prefix}${added}`, mode: 'drive', from, to, departAt: time, vehicleType: vehicleTypeFor(random, demand) });
          added++;
        }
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

/**
 * A car or, by the demand's truck share, a truck.
 *
 * @param {function(): number} random - the random number generator
 * @param {object} demand - truckShare
 * @returns {string} 'car' or 'truck'
 */
function vehicleTypeFor(random, demand) {
  if (random() < (demand.truckShare || 0)) {
    return 'truck';
  }
  return 'car';
}

/**
 * A random place for a drive to start or end where there aren't two roads out: a road out (one time in five, if
 * there is one) or a kerb in the middle third of a random lane.
 *
 * @param {function(): number} random - the random number generator
 * @param {object} network - the network
 * @param {Array<string>} kerbLanes - lanes long enough to stop on
 * @param {Array<string>} terminals - the roads out it may use
 * @returns {object} {terminal} or {lane, distance}
 */
function randomPlace(random, network, kerbLanes, terminals) {
  if (terminals.length && random() < 0.2) {
    return { terminal: terminals[Math.floor(random() * terminals.length)] };
  }
  const laneId = kerbLanes[Math.floor(random() * kerbLanes.length)];
  const length = network.lanes.get(laneId).length;
  return { lane: laneId, distance: length / 3 + random() * length / 3 };
}
