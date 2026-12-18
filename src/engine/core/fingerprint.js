// fingerprint.js: One short hash of a town's whole state, for showing that two runs (or a refactor) give exactly the
// same town. It is never evidence that a rule is right, only that nothing changed.

import { hashText } from './util.js';

/**
 * A number written the same way on every run: six decimal places, or '-' for none.
 *
 * @param {*} value - a number, or anything else
 * @returns {string} the text
 */
function exact(value) {
  if (value == null) {
    return '-';
  }
  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      return value.toFixed(6);
    }
    return String(value);
  }
  return String(value);
}

/**
 * One node's part of the fingerprint: its cash, open or gone, job, household, home, quality, wellbeing, condition, and
 * each production line's price, wage, staff wanted and stocks.
 *
 * @param {Entity} node - any node
 * @returns {string} the text to hash
 */
function nodeText(node) {
  const parts = [
    node.id, node.gone ? 1 : 0, node.open ? 1 : 0, exact(node.cash), exact(node.bank), node.job || '',
    node.household || '', node.home || '', exact(node.unit), node.quality || '', exact(node.wb), exact(node.price),
    exact(node.condition), exact(node.wage),
  ];
  for (const line of node.lines || []) {
    parts.push(line.id, exact(line.price), exact(line.wage), exact(line.wanted), JSON.stringify(line.outputStock),
      JSON.stringify(line.inputStock), exact(line.onSale));
  }
  return parts.join('|');
}

/**
 * A short hash of a town's whole state: its round and place in the queue, the outside prices, and every node.
 *
 * @param {Town} town - the simulation state
 * @returns {string} 8 hex digits, then the number of nodes
 */
export function fingerprintOf(town) {
  let hash = hashText(exact(town.round) + '|' + (town.queue ? town.queue.next : '-') + '|' + JSON.stringify(town.world));
  for (const node of town.nodes) {
    hash = hashText(hash + '#' + nodeText(node));
  }
  return hash.toString(16).padStart(8, '0') + '/' + town.nodes.length;
}
