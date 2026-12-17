// selection.js: Selecting a node (a business, home, household or the outside world; a person selects their household). The map, the graph and the
// inspector card each listen, so a click anywhere (on the map, on the graph, or on a link in the card or a panel) does
// the same thing everywhere.

import { app } from './state.js';

const listeners = [];

/**
 * Adds a function to call whenever the selection changes.
 *
 * @param {function(object|null, object): void} listener - called with the selected node (or null) and the options
 * @returns {void}
 */
export function onSelect(listener) {
  listeners.push(listener);
}

/**
 * Selects a node. A production line selects its business, and a person their household (people have no card of their
 * own yet). Options say what else to do: pan the map to it ({pan: true}), and which view the click came from.
 *
 * @param {object|null} node - the node to select, or null to clear the selection
 * @param {{pan?: boolean, from?: string}} [options] - what else to do
 * @returns {void}
 */
export function selectNode(node, options) {
  let target = node || null;
  if (target && target.business) {
    target = target.business;
  }
  if (target && target.kind === 'person') {
    target = app.town.byId[target.household];
  }
  app.selected = target;
  for (const listener of listeners) {
    listener(target, options || {});
  }
}

/**
 * Selects the node with an id (a production line's id selects its business), panning the map to it.
 *
 * @param {string} id - a node's id
 * @returns {void}
 */
export function selectById(id) {
  const node = app.town.byId[id];
  if (node) {
    selectNode(node, { pan: true });
  }
}
