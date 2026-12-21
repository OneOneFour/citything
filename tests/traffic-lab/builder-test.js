// builder-test.js: Small hand-made traffic networks for the traffic engine's tests only (stage 4; moved here from
// src/engine/traffic/lab/ in stage 5, when the Traffic tab became a viewer of the town's own traffic): an all-way stop,
// a T-junction with priority, a signalled cross, a 4×4 grid, an avenue meeting a street (with a highway and a one-way
// street), and many long parallel roads for timing. Each returns a network spec for network.js buildNetwork. These are
// the only networks with road types other than street until stage 5 puts road types on the map's tiles.

import { buildNetwork } from '../../src/engine/traffic/network.js';

/**
 * A node of a spec.
 *
 * @param {string} id - its id
 * @param {number} x - metres
 * @param {number} y - metres
 * @param {object} [extra] - terminal, control or turnsAcross
 * @returns {object} the node
 */
function node(id, x, y, extra) {
  return Object.assign({ id, x, y }, extra || {});
}

/**
 * A straight link of a spec between two nodes.
 *
 * @param {object} from - its first node
 * @param {object} to - its last node
 * @param {string} type - the road type
 * @returns {object} the link
 */
function straightLink(from, to, type) {
  return { id: `${from.id}-${to.id}`, from: from.id, to: to.id, type, points: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }] };
}

/**
 * A cross: four streets meeting at one junction, each running out to a terminal.
 *
 * @param {string} control - the junction's control
 * @param {object} [options] - armLength (metres, default 80), turnsAcross (for a signal)
 * @returns {object} the spec
 */
export function crossSpec(control, options) {
  const settings = options || {};
  const arm = settings.armLength || 80;
  const centre = node('C', arm, arm, { control, turnsAcross: settings.turnsAcross });
  const ends = [
    node('N', arm, 0, { terminal: true }),
    node('E', arm * 2, arm, { terminal: true }),
    node('S', arm, arm * 2, { terminal: true }),
    node('W', 0, arm, { terminal: true }),
  ];
  return {
    nodes: [centre].concat(ends),
    links: ends.map(end => straightLink(centre, end, 'street')),
  };
}

/**
 * A T-junction with priority: a main street from west to east, and a side street from the south that gives way.
 *
 * @param {object} [options] - armLength (metres, default 80)
 * @returns {object} the spec
 */
export function tJunctionSpec(options) {
  const settings = options || {};
  const arm = settings.armLength || 80;
  const centre = node('C', arm, arm, { control: 'priority' });
  const west = node('W', 0, arm, { terminal: true });
  const east = node('E', arm * 2, arm, { terminal: true });
  const south = node('S', arm, arm * 2, { terminal: true });
  return {
    nodes: [centre, west, east, south],
    links: [straightLink(west, centre, 'street'), straightLink(centre, east, 'street'), straightLink(centre, south, 'street')],
  };
}

/**
 * A grid of streets: size × size junctions, spacing metres apart, each outer junction joined by a short street to a
 * terminal outside the grid (so every junction has four roads).
 *
 * @param {string} control - every junction's control
 * @param {object} [options] - size (default 4), spacing (default 80), stub (the streets out, default 40),
 *   turnsAcross (for signals)
 * @returns {object} the spec
 */
export function gridSpec(control, options) {
  const settings = options || {};
  const size = settings.size || 4;
  const spacing = settings.spacing || 80;
  const stub = settings.stub || 40;
  const nodes = [];
  const links = [];
  const junctionAt = [];
  for (let row = 0; row < size; row++) {
    junctionAt.push([]);
    for (let column = 0; column < size; column++) {
      const junction = node(`J${column}${row}`, stub + column * spacing, stub + row * spacing, { control, turnsAcross: settings.turnsAcross });
      junctionAt[row].push(junction);
      nodes.push(junction);
    }
  }
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const here = junctionAt[row][column];
      if (column + 1 < size) {
        links.push(straightLink(here, junctionAt[row][column + 1], 'street'));
      }
      if (row + 1 < size) {
        links.push(straightLink(here, junctionAt[row + 1][column], 'street'));
      }
    }
  }
  const far = stub * 2 + (size - 1) * spacing;
  for (let index = 0; index < size; index++) {
    const along = stub + index * spacing;
    const outs = [
      { at: junctionAt[0][index], end: node(`TN${index}`, along, 0, { terminal: true }) },
      { at: junctionAt[size - 1][index], end: node(`TS${index}`, along, far, { terminal: true }) },
      { at: junctionAt[index][0], end: node(`TW${index}`, 0, along, { terminal: true }) },
      { at: junctionAt[index][size - 1], end: node(`TE${index}`, far, along, { terminal: true }) },
    ];
    for (const out of outs) {
      nodes.push(out.end);
      links.push(straightLink(out.at, out.end, 'street'));
    }
  }
  return { nodes, links };
}

/**
 * An avenue meeting a street at a signal: the avenue (two lanes each way) runs east from a junction where a highway
 * from the west becomes it; a two-way street runs north from the signal and a one-way street south (traffic leaves
 * that way only).
 *
 * @param {object} [options] - turnsAcross (for the signal)
 * @returns {object} the spec
 */
export function avenueSpec(options) {
  const settings = options || {};
  const west = node('W', 0, 100, { terminal: true });
  const change = node('H', 120, 100);
  const centre = node('C', 240, 100, { control: 'signal', turnsAcross: settings.turnsAcross });
  const east = node('E', 360, 100, { terminal: true });
  const north = node('N', 240, 0, { terminal: true });
  const south = node('S', 240, 200, { terminal: true });
  return {
    nodes: [west, change, centre, east, north, south],
    links: [
      straightLink(west, change, 'highway'),
      straightLink(change, centre, 'avenue'),
      straightLink(centre, east, 'avenue'),
      straightLink(centre, north, 'street'),
      straightLink(centre, south, 'oneWay'),
    ],
  };
}

/**
 * Many long straight streets side by side, each between two terminals, for timing the engine with many vehicles.
 *
 * @param {number} count - how many streets
 * @param {number} length - metres each
 * @returns {object} the spec
 */
export function parallelRoadsSpec(count, length) {
  const nodes = [];
  const links = [];
  for (let index = 0; index < count; index++) {
    const start = node(`A${index}`, 0, index * 20, { terminal: true });
    const end = node(`B${index}`, length, index * 20, { terminal: true });
    nodes.push(start, end);
    links.push(straightLink(start, end, 'street'));
  }
  return { nodes, links };
}

// the networks the Traffic lab offers, in its picker
export const TEST_NETWORKS = [
  { key: 'gridStop', name: '4×4 grid, all-way stops', spec: () => gridSpec('allWayStop') },
  { key: 'gridSignal', name: '4×4 grid, signals', spec: () => gridSpec('signal') },
  { key: 'gridSignalPermissive', name: '4×4 grid, signals with permissive turns', spec: () => gridSpec('signal', { turnsAcross: 'both' }) },
  { key: 'allWayStop', name: 'One all-way stop', spec: () => crossSpec('allWayStop') },
  { key: 'tJunction', name: 'T-junction with priority', spec: () => tJunctionSpec() },
  { key: 'signalCross', name: 'Signalled cross', spec: () => crossSpec('signal') },
  { key: 'avenue', name: 'Avenue meets street (and a highway)', spec: () => avenueSpec() },
];

/**
 * Builds one of the lab's test networks by key.
 *
 * @param {string} key - its key in TEST_NETWORKS
 * @param {object} config - traffic.jsonc
 * @returns {object} the network
 */
export function buildTestNetwork(key, config) {
  const entry = TEST_NETWORKS.find(network => network.key === key);
  if (!entry) {
    throw new Error(`No test network called "${key}"`);
  }
  return buildNetwork(entry.spec(), config);
}
