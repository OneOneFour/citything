// graph-layout.js: Where each node of the Economy graph sits, worked out from the graph's own links rather than the
// map. A simple force layout (Fruchterman and Reingold's): every node pushes the nodes near it away, linked nodes pull
// together, and a weak pull to the middle keeps the whole compact (stretched to the panel's shape). Each node has a box
// round it (its shape, the households round a home, and its labels underneath), and no two boxes come closer than
// MIN_GAP, so labels never overlap. The outside world and the town fund are pinned to the right of everything else
// (below it on a panel taller than it is wide).
//
// The layout is the page's own (a cache, not part of the town's state) and deterministic: the same nodes and links in
// the same order give the same places. It moves only when something changes: new nodes start next to what they link
// to (or on the rim), and the layout "heats up" and settles over the next frames, a few steps a frame, rather than
// jumping. Positions are in graph units (a CSS pixel at zoom 1); the view (graph.js) scales and pans them.

// the distance a link would like to be, in graph units (the layout's natural spacing, up and down)
const LINK_LENGTH = 110;
// labels are wider than they are tall, so the forces work in a space squashed across by this much: nodes keep this
// many times further apart across than up and down
const ACROSS_STRETCH = 1.7;
// nodes further apart than this (in the squashed space) don't push each other
const REPULSION_REACH = 2 * LINK_LENGTH;
// how hard links pull, and the middle (for each graph unit away from it)
const ATTRACTION = 0.3;
const GRAVITY = 0.16;
// a link's pull grows with how many relationships it stands for (its weight), up to this
const LARGEST_LINK_WEIGHT = 3;
// the smallest gap between two nodes' boxes, in graph units
export const MIN_GAP = 16;
// the outside world sits this far to the right of the rightmost other node
const PINNED_GAP = 70;
// each step a node moves this share of the push and pull on it, so a node that is nearly where its forces put it
// barely moves
const MOVE_SHARE = 0.1;
// but never more than its "temperature": the most a node may move in one step. The layout has one (high for a new
// layout, low after nodes come or go or links change), and a new node has its own, higher one, so it can travel to
// its place while the rest only shuffle up. Temperatures shrink by COOLING each step, and the layout has settled once
// every one is below SETTLED_TEMPERATURE with no boxes overlapping
const START_TEMPERATURE = 80;
const NEW_NODE_TEMPERATURE = 40;
const NODES_CHANGED_TEMPERATURE = 5;
const LINKS_CHANGED_TEMPERATURE = 2;
const COOLING = 0.96;
const SETTLED_TEMPERATURE = 0.5;
// a new layout runs at once (before it's first drawn); after that, a few steps a frame, and at most so many steps
// after a change
const FIRST_LAYOUT_STEPS = 400;
const STEPS_PER_FRAME = 2;
const MOST_STEPS_AFTER_CHANGE = 600;
// overlapping boxes are pushed apart this many times a step, by at most PUSH_PER_PASS each time (none for a first
// layout, which isn't seen)
const COLLISION_PASSES = 3;
const PUSH_PER_PASS = 10;
// the golden angle, in radians: successive new nodes are placed round a sunflower spiral, so they never coincide
const GOLDEN_ANGLE = 2.399963;

/**
 * A new, empty layout.
 *
 * @returns {object} the layout: items (id to its place and box), links, temperature and whether it has settled
 */
export function createLayout() {
  return {
    // id -> { id, x, y, box: {left, right, top, bottom}, pinned: '' | 'world' | 'fund', order, temperature }
    items: new Map(),
    // [{ a, b, weight }] between free items (ids)
    links: [],
    linkKeys: new Set(),
    temperature: 0,
    stepsSinceChange: 0,
    settled: true,
    placedCount: 0,
    // the panel's width over its height, so the pull to the middle can stretch the layout to the panel's shape
    aspect: 1.6,
  };
}

/**
 * Brings the layout up to date with the graph's nodes and links: places new nodes, forgets ones that went, takes the
 * new boxes and links, and heats the layout up if anything changed. A layout that was empty is laid out at once.
 *
 * @param {object} layout - the layout
 * @param {Array<{id: string, box: object, pinned: string}>} nodes - the nodes to place, in a fixed order; box is the
 *   space each needs round its centre ({left, right, top, bottom}, graph units); pinned is 'world', 'fund' or ''
 * @param {Array<{a: string, b: string, weight: number}>} links - the links between nodes (ids), weight how many
 *   relationships each stands for
 * @param {number} aspect - the panel's width over its height
 * @returns {boolean} true if nodes came or went
 */
export function syncLayout(layout, nodes, links, aspect) {
  layout.aspect = Math.min(2.5, Math.max(0.5, aspect));
  const firstLayout = layout.items.size === 0;
  const seen = new Set();
  let nodesChanged = false;
  let boxesGrew = false;
  const neighbours = neighboursOf(links);
  nodes.forEach(function (node, order) {
    seen.add(node.id);
    const item = layout.items.get(node.id);
    if (item) {
      if (boxGrew(item.box, node.box)) {
        boxesGrew = true;
      }
      item.box = node.box;
      item.pinned = node.pinned;
      item.order = order;
      return;
    }
    const place = newPlace(layout, neighbours.get(node.id) || []);
    layout.items.set(node.id, {
      id: node.id, x: place.x, y: place.y, box: node.box, pinned: node.pinned, order, temperature: NEW_NODE_TEMPERATURE,
    });
    layout.placedCount++;
    nodesChanged = true;
  });
  for (const id of [...layout.items.keys()]) {
    if (!seen.has(id)) {
      layout.items.delete(id);
      nodesChanged = true;
    }
  }
  const linksChanged = takeLinks(layout, links);
  if (nodesChanged) {
    heat(layout, NODES_CHANGED_TEMPERATURE);
  } else if (linksChanged) {
    heat(layout, LINKS_CHANGED_TEMPERATURE);
  } else if (boxesGrew) {
    layout.settled = false;
  }
  if (firstLayout && layout.items.size) {
    layout.temperature = START_TEMPERATURE;
    for (let step = 0; step < FIRST_LAYOUT_STEPS && !layout.settled; step++) {
      stepLayout(layout, Infinity);
    }
  }
  return nodesChanged;
}

/**
 * Lets the layout settle a little (a few steps), unless it has settled already.
 *
 * @param {object} layout - the layout
 * @returns {boolean} true if anything moved
 */
export function settleLayout(layout) {
  if (layout.settled) {
    return false;
  }
  for (let step = 0; step < STEPS_PER_FRAME && !layout.settled; step++) {
    stepLayout(layout, PUSH_PER_PASS);
  }
  return true;
}

/**
 * A node's place in the layout.
 *
 * @param {object} layout - the layout
 * @param {string} id - the node's id
 * @returns {{x: number, y: number}|null} in graph units, or null if it isn't laid out
 */
export function layoutPlace(layout, id) {
  const item = layout.items.get(id);
  if (!item) {
    return null;
  }
  return { x: item.x, y: item.y };
}

/**
 * The rectangle round every node's box.
 *
 * @param {object} layout - the layout
 * @returns {{left: number, right: number, top: number, bottom: number}|null} in graph units, or null when empty
 */
export function layoutBounds(layout) {
  let bounds = null;
  for (const item of layout.items.values()) {
    const left = item.x - item.box.left;
    const right = item.x + item.box.right;
    const top = item.y - item.box.top;
    const bottom = item.y + item.box.bottom;
    if (!bounds) {
      bounds = { left, right, top, bottom };
      continue;
    }
    bounds.left = Math.min(bounds.left, left);
    bounds.right = Math.max(bounds.right, right);
    bounds.top = Math.min(bounds.top, top);
    bounds.bottom = Math.max(bounds.bottom, bottom);
  }
  return bounds;
}

/**
 * The smallest gap between any two nodes' boxes (negative if two overlap), for checking the layout.
 *
 * @param {object} layout - the layout
 * @returns {number|null} in graph units, or null with fewer than two nodes
 */
export function smallestGap(layout) {
  const items = [...layout.items.values()];
  let smallest = null;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const gap = gapBetween(items[i], items[j]);
      if (smallest === null || gap < smallest) {
        smallest = gap;
      }
    }
  }
  return smallest;
}

/**
 * The gap between two items' boxes: how far apart they are along the axis they are furthest apart on (negative if
 * they overlap).
 *
 * @param {object} first - an item
 * @param {object} second - another
 * @returns {number} in graph units
 */
function gapBetween(first, second) {
  const gapX = Math.max(first.x - first.box.left, second.x - second.box.left)
    - Math.min(first.x + first.box.right, second.x + second.box.right);
  const gapY = Math.max(first.y - first.box.top, second.y - second.box.top)
    - Math.min(first.y + first.box.bottom, second.y + second.box.bottom);
  return Math.max(gapX, gapY);
}

/**
 * Whether a node's box got bigger on any side (by more than a unit): its labels may now overlap a neighbour's.
 *
 * @param {object} before - the old box
 * @param {object} after - the new box
 * @returns {boolean} true if it grew
 */
function boxGrew(before, after) {
  return after.left > before.left + 1 || after.right > before.right + 1 || after.top > before.top + 1
    || after.bottom > before.bottom + 1;
}

/**
 * Each node's linked nodes.
 *
 * @param {Array<{a: string, b: string}>} links - the links
 * @returns {Map<string, string[]>} id to the ids it links to
 */
function neighboursOf(links) {
  const neighbours = new Map();
  for (const link of links) {
    if (!neighbours.has(link.a)) {
      neighbours.set(link.a, []);
    }
    if (!neighbours.has(link.b)) {
      neighbours.set(link.b, []);
    }
    neighbours.get(link.a).push(link.b);
    neighbours.get(link.b).push(link.a);
  }
  return neighbours;
}

/**
 * Where a new node starts: next to the nodes it links to that are already placed, or else on the next turn of a
 * sunflower spiral round the middle (which grows with the number of nodes placed, so it lands near the rim).
 *
 * @param {object} layout - the layout
 * @param {string[]} neighbourIds - the ids of the nodes it links to
 * @returns {{x: number, y: number}} in graph units
 */
function newPlace(layout, neighbourIds) {
  const angle = layout.placedCount * GOLDEN_ANGLE;
  let sumX = 0;
  let sumY = 0;
  let placed = 0;
  for (const id of neighbourIds) {
    const neighbour = layout.items.get(id);
    if (neighbour && !neighbour.pinned) {
      sumX += neighbour.x;
      sumY += neighbour.y;
      placed++;
    }
  }
  if (placed) {
    const offset = LINK_LENGTH * 0.6;
    return { x: sumX / placed + offset * Math.cos(angle), y: sumY / placed + offset * Math.sin(angle) };
  }
  const radius = LINK_LENGTH * 0.9 * Math.sqrt(layout.placedCount);
  return { x: radius * Math.cos(angle) * Math.sqrt(layout.aspect), y: radius * Math.sin(angle) / Math.sqrt(layout.aspect) };
}

/**
 * Takes the new links (only those between two free nodes pull), and says whether the set of links changed.
 *
 * @param {object} layout - the layout
 * @param {Array<{a: string, b: string, weight: number}>} links - the links
 * @returns {boolean} true if a link came or went
 */
function takeLinks(layout, links) {
  const kept = [];
  const keys = new Set();
  for (const link of links) {
    const first = layout.items.get(link.a);
    const second = layout.items.get(link.b);
    if (!first || !second || first.pinned || second.pinned) {
      continue;
    }
    kept.push({ a: link.a, b: link.b, weight: Math.min(LARGEST_LINK_WEIGHT, link.weight) });
    keys.add(link.a + '|' + link.b);
  }
  let changed = keys.size !== layout.linkKeys.size;
  if (!changed) {
    for (const key of keys) {
      if (!layout.linkKeys.has(key)) {
        changed = true;
        break;
      }
    }
  }
  layout.links = kept;
  layout.linkKeys = keys;
  return changed;
}

/**
 * Heats the layout up (to at least a temperature), so it moves again for a while.
 *
 * @param {object} layout - the layout
 * @param {number} temperature - the most a node may move in a step, in graph units
 * @returns {void}
 */
function heat(layout, temperature) {
  layout.temperature = Math.max(layout.temperature, temperature);
  layout.stepsSinceChange = 0;
  layout.settled = false;
}

/**
 * One step of the layout: work out each free node's push and pull, move it a share of that (by at most the
 * temperature), place the
 * pinned nodes, push overlapping boxes apart, and cool down.
 *
 * @param {object} layout - the layout
 * @param {number} pushLimit - the most an overlap is pushed apart in one pass (Infinity for a first layout)
 * @returns {void}
 */
function stepLayout(layout, pushLimit) {
  const free = [...layout.items.values()].filter(item => !item.pinned);
  free.sort((first, second) => first.order - second.order);
  const moves = new Map();
  for (const item of free) {
    moves.set(item.id, { x: 0, y: 0 });
  }
  addRepulsion(free, moves);
  addAttraction(layout, moves);
  addGravity(layout, free, moves);
  for (const item of free) {
    const move = moves.get(item.id);
    const length = Math.hypot(move.x, move.y);
    if (length > 0) {
      const step = Math.min(length * MOVE_SHARE, Math.max(layout.temperature, item.temperature));
      item.x += move.x / length * step;
      item.y += move.y / length * step;
    }
  }
  placePinned(layout, free);
  let pushed = 0;
  for (let pass = 0; pass < COLLISION_PASSES; pass++) {
    pushed += pushApart(layout, pushLimit);
  }
  layout.temperature = layout.temperature * COOLING;
  let hottest = layout.temperature;
  for (const item of free) {
    item.temperature = item.temperature * COOLING;
    hottest = Math.max(hottest, item.temperature);
  }
  layout.stepsSinceChange++;
  const cool = hottest < SETTLED_TEMPERATURE && pushed < 0.5;
  if (cool || layout.stepsSinceChange >= MOST_STEPS_AFTER_CHANGE) {
    layout.settled = true;
    layout.temperature = 0;
    for (const item of free) {
      item.temperature = 0;
    }
  }
}

/**
 * Sorts items into cells REPULSION_REACH high and as wide in the squashed space (ACROSS_STRETCH times that across),
 * so each only has to look at the items in its own and the eight cells round it.
 *
 * @param {object[]} items - the items
 * @returns {Map<string, object[]>} "column,row" to the items in that cell
 */
function cellsOf(items) {
  const cells = new Map();
  for (const item of items) {
    const key = Math.floor(item.x / (REPULSION_REACH * ACROSS_STRETCH)) + ',' + Math.floor(item.y / REPULSION_REACH);
    if (!cells.has(key)) {
      cells.set(key, []);
    }
    cells.get(key).push(item);
  }
  return cells;
}

/**
 * Calls a function once for each pair of items within a cell of each other (each pair once, the earlier item first).
 *
 * @param {object[]} items - the items
 * @param {function(object, object): void} visit - called with each pair
 * @returns {void}
 */
function forEachNearPair(items, visit) {
  const cells = cellsOf(items);
  for (const item of items) {
    const column = Math.floor(item.x / (REPULSION_REACH * ACROSS_STRETCH));
    const row = Math.floor(item.y / REPULSION_REACH);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const others = cells.get((column + dx) + ',' + (row + dy)) || [];
        for (const other of others) {
          if (other.order > item.order) {
            visit(item, other);
          }
        }
      }
    }
  }
}

/**
 * Every pair of free nodes near each other pushes apart, harder the closer they are (LINK_LENGTH² / distance).
 *
 * @param {object[]} free - the free items
 * @param {Map<string, {x: number, y: number}>} moves - each item's move so far, added to
 * @returns {void}
 */
function addRepulsion(free, moves) {
  forEachNearPair(free, function (first, second) {
    let dx = (first.x - second.x) / ACROSS_STRETCH;
    let dy = first.y - second.y;
    let distance = Math.hypot(dx, dy);
    if (distance > REPULSION_REACH) {
      return;
    }
    if (distance < 0.01) {
      // two nodes on the same spot: part them along a direction set by their order
      const angle = (first.order + second.order) * GOLDEN_ANGLE;
      dx = Math.cos(angle);
      dy = Math.sin(angle);
      distance = 1;
    }
    const push = LINK_LENGTH * LINK_LENGTH / distance;
    const firstMove = moves.get(first.id);
    const secondMove = moves.get(second.id);
    firstMove.x += dx / distance * push * ACROSS_STRETCH;
    firstMove.y += dy / distance * push;
    secondMove.x -= dx / distance * push * ACROSS_STRETCH;
    secondMove.y -= dy / distance * push;
  });
}

/**
 * Linked nodes pull together, harder the further apart they are (distance² / LINK_LENGTH, times the link's weight).
 *
 * @param {object} layout - the layout
 * @param {Map<string, {x: number, y: number}>} moves - each item's move so far, added to
 * @returns {void}
 */
function addAttraction(layout, moves) {
  for (const link of layout.links) {
    const first = layout.items.get(link.a);
    const second = layout.items.get(link.b);
    const dx = (second.x - first.x) / ACROSS_STRETCH;
    const dy = second.y - first.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.01) {
      continue;
    }
    const pull = distance * distance / LINK_LENGTH * link.weight * ATTRACTION;
    const firstMove = moves.get(first.id);
    const secondMove = moves.get(second.id);
    firstMove.x += dx / distance * pull * ACROSS_STRETCH;
    firstMove.y += dy / distance * pull;
    secondMove.x -= dx / distance * pull * ACROSS_STRETCH;
    secondMove.y -= dy / distance * pull;
  }
}

/**
 * The middle pulls every free node in, more weakly across than up and down on a wide panel (so the layout takes the
 * panel's shape).
 *
 * @param {object} layout - the layout
 * @param {object[]} free - the free items
 * @param {Map<string, {x: number, y: number}>} moves - each item's move so far, added to
 * @returns {void}
 */
function addGravity(layout, free, moves) {
  // the squashed space's shape that, stretched across, gives the panel's
  const shape = Math.min(2, Math.max(0.25, layout.aspect / ACROSS_STRETCH));
  const stretch = Math.sqrt(shape);
  for (const item of free) {
    const move = moves.get(item.id);
    // (in the squashed space the pull across is x / ACROSS_STRETCH times the strength, and moves stretch back by
    // ACROSS_STRETCH, so the two cancel)
    move.x -= item.x * GRAVITY / stretch;
    move.y -= item.y * GRAVITY * stretch;
  }
}

/**
 * Places the pinned nodes, the outside world first and the town fund next to it: on a wide panel, to the right of
 * everything else (level with the middle of the free nodes, the fund under the world); on a tall one, below
 * everything else (the fund beside the world).
 *
 * @param {object} layout - the layout
 * @param {object[]} free - the free items
 * @returns {void}
 */
function placePinned(layout, free) {
  let right = 0;
  let bottom = 0;
  let sumX = 0;
  let sumY = 0;
  for (const item of free) {
    right = Math.max(right, item.x + item.box.right);
    bottom = Math.max(bottom, item.y + item.box.bottom);
    sumX += item.x;
    sumY += item.y;
  }
  let middleX = 0;
  let middleY = 0;
  if (free.length) {
    middleX = sumX / free.length;
    middleY = sumY / free.length;
  }
  const below = layout.aspect < 1;
  const pinned = [...layout.items.values()].filter(item => item.pinned);
  // the world first, then the fund
  pinned.sort((first, second) => Number(first.pinned === 'fund') - Number(second.pinned === 'fund'));
  let previous = null;
  for (const item of pinned) {
    if (below && !previous) {
      item.x = middleX;
      item.y = bottom + PINNED_GAP + item.box.top;
    } else if (below) {
      item.x = previous.x + previous.box.right + MIN_GAP * 2 + item.box.left;
      item.y = previous.y;
    } else if (!previous) {
      item.x = right + PINNED_GAP + item.box.left;
      item.y = middleY;
    } else {
      item.x = previous.x;
      item.y = previous.y + previous.box.bottom + MIN_GAP * 2 + item.box.top;
    }
    previous = item;
  }
}

/**
 * Pushes apart every pair of boxes closer than MIN_GAP, along the axis that needs the shorter push, each by half (a
 * pinned node doesn't move, so the other goes the whole way).
 *
 * @param {object} layout - the layout
 * @param {number} pushLimit - the most a pair is pushed apart in this pass
 * @returns {number} how far nodes were pushed in all
 */
function pushApart(layout, pushLimit) {
  const items = [...layout.items.values()];
  items.sort((first, second) => first.order - second.order);
  let pushed = 0;
  forEachNearPair(items, function (first, second) {
    if (first.pinned && second.pinned) {
      return;
    }
    const overlapX = Math.min(first.x + first.box.right, second.x + second.box.right)
      - Math.max(first.x - first.box.left, second.x - second.box.left) + MIN_GAP;
    const overlapY = Math.min(first.y + first.box.bottom, second.y + second.box.bottom)
      - Math.max(first.y - first.box.top, second.y - second.box.top) + MIN_GAP;
    if (overlapX <= 0 || overlapY <= 0) {
      return;
    }
    let along = 'y';
    let amount = overlapY;
    if (overlapX < overlapY) {
      along = 'x';
      amount = overlapX;
    }
    amount = Math.min(amount, pushLimit);
    // the one further left (or up) goes left (or up); a tie is broken by order
    let direction = -1;
    if (first[along] > second[along] || (first[along] === second[along] && first.order > second.order)) {
      direction = 1;
    }
    let firstShare = 0.5;
    if (first.pinned) {
      firstShare = 0;
    } else if (second.pinned) {
      firstShare = 1;
    }
    first[along] += direction * amount * firstShare;
    second[along] -= direction * amount * (1 - firstShare);
    pushed += amount;
  });
  return pushed;
}
