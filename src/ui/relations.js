// relations.js: Who is connected to whom, for drawing: households to their home, work and the places they shop and
// eat; owners to what they own; businesses to their suppliers and the outside world. The graph draws every edge; the
// map draws the selected building's.

import { GOODS, households, isOpen, isUtilityGood, membersOf } from '../engine/index.js';
import { app } from './state.js';

/**
 * Whether a node is drawn and listed: still part of the town (households that left and businesses closed for good are
 * gone), and not a person (people show as their household until they walk the map).
 *
 * @param {object} node - any node
 * @returns {boolean} true if it should be drawn
 */
export function isVisible(node) {
  return !node.gone && node.kind !== 'person';
}

/**
 * The node to draw or inspect for an id. Jobs, purchases, shipments and flows can name a business's production line
 * ('n12:kitchen'); the views show the business. A person shows as their household.
 *
 * @param {string} id - a node's or a production line's id
 * @returns {object|undefined} the node
 */
export function mapNode(id) {
  const node = app.town.byId[id];
  if (node && node.business) {
    return node.business;
  }
  if (node && node.kind === 'person') {
    return app.town.byId[node.household];
  }
  return node;
}

/**
 * Every edge: households to their home, work and the places they shop and eat (each drawn to the business, once,
 * whichever of its lines they use), owners to what they own, and supply edges between businesses and to the outside.
 *
 * @returns {Array<{a: object, b: object, type: string}>} the edges, each between two visible nodes; type is 'home',
 *   'work', 'eat', 'own' or 'supply'
 */
export function edges() {
  const town = app.town;
  const list = [];
  for (const household of households(town)) {
    list.push({ a: household, b: town.byId[household.home], type: 'home' });
    for (const person of membersOf(town, household)) {
      if (person.job) {
        list.push({ a: household, b: mapNode(person.job), type: 'work' });
      }
    }
    const usedIds = Object.values(household.usedMost || {}).filter(Boolean);
    const places = new Set(usedIds.map(mapNode));
    for (const place of places) {
      list.push({ a: household, b: place, type: 'eat' });
    }
  }
  for (const node of town.nodes) {
    if (!isVisible(node)) {
      continue;
    }
    if (node.kind === 'firm' && node.owner && isOpen(node)) {
      list.push({ a: node, b: town.byId[node.owner], type: 'own' });
    }
    if (node.kind === 'residence' && node.landlord) {
      list.push({ a: node, b: town.byId[node.landlord], type: 'own' });
    }
  }
  // supply edges: whoever actually paid whom for supplies or exports in the last 30 days (one edge per pair of nodes)
  const supplied = new Set();
  /**
   * Adds a supply edge between two nodes, once.
   *
   * @param {object} from - the buyer
   * @param {object} to - the seller (or the outside world)
   * @returns {void}
   */
  function addSupply(from, to) {
    const key = from.id + '>' + to.id;
    if (supplied.has(key)) {
      return;
    }
    supplied.add(key);
    list.push({ a: from, b: to, type: 'supply' });
  }
  for (const node of town.nodes) {
    if (node.kind !== 'firm' || !isOpen(node)) {
      continue;
    }
    for (const key in node.outE) {
      const [category, id] = key.split('|');
      if (GOODS[category] && !isUtilityGood(category) && node.outE[key] > 2 && town.byId[id]) {
        addSupply(node, mapNode(id));
      }
    }
    for (const key in node.inE) {
      const [category, id] = key.split('|');
      if (id === 'world' && GOODS[category] && node.inE[key] > 2) {
        addSupply(node, town.byId.world);
      }
    }
  }
  return list.filter(edge => edge.a && edge.b && isVisible(edge.a) && isVisible(edge.b));
}

/**
 * The ids of a node and everything it has an edge to.
 *
 * @param {object|null} node - the selected node
 * @returns {Set<string>|null} the ids, or null with nothing selected
 */
export function relatedIds(node) {
  if (!node) {
    return null;
  }
  const ids = new Set([node.id]);
  for (const edge of edges()) {
    if (edge.a === node || edge.b === node) {
      ids.add(edge.a.id);
      ids.add(edge.b.id);
    }
  }
  return ids;
}

/** The colour token for each kind of edge. */
export const EDGE_COLOR = { home: 'ink', work: 'c-wages', eat: 'c-spend', own: 'c-dividends', supply: 'c-supplies' };

// how often a shipment sends a moving icon, by good (others: by how many units it carries)
const GOOD_RATE = { shelter: 0.03, power: 0.05, water: 0.05, labour: 0.06 };

/**
 * Whether a shipment sends a moving icon this time: a few of each kind, fewer when the town runs fast.
 *
 * @param {{good: string, units: number}} shipment - one of a round's shipments
 * @param {number} speed - rounds per second
 * @returns {boolean} true to draw it
 */
export function shipmentShows(shipment, speed) {
  let rate = GOOD_RATE[shipment.good];
  if (rate == null) {
    rate = Math.min(1, 0.2 + shipment.units / 4);
  }
  const chance = rate * Math.min(1, 4 / speed) * 1.2;
  return Math.random() <= chance;
}
