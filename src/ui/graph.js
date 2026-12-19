// graph.js: The economy graph (the second tab): households, homes, businesses and the outside world as nodes, each
// relationship an edge, and one moving icon for each truck trip of the street day, from its seller to its buyer (the
// road out is the outside world), for as long as the drive takes. Where the nodes sit comes from the graph's own links,
// not the map (graph-layout.js): homes and businesses are laid out so their boxes keep apart, households orbit their
// home, and the outside world and the town fund are pinned on the right. The graph has its own view: it frames
// everything (and keeps doing so as the town changes and the window resizes) until the player zooms (wheel, pinch or
// the buttons) or drags to pan; "Fit" frames everything again. Tap a node to select it; a selected person shows as
// their household.

import {
  GOODS, hasWork, households, isRoadOut, productOf, qualityLabel, residentsOf, staffOf, transformerCapacity,
} from '../engine/index.js';
import { app } from './state.js';
import { EDGE_COLOR, edges, isVisible, mapNode, relatedIds } from './relations.js';
import { QUALITY_STYLE, BODY_FONT, drawEmoji, drawGoodBadge } from './canvas-kit.js';
import { plural, priceText, qualityMarkOf } from './format.js';
import { roleName } from './inspector.js';
import { selectNode } from './selection.js';
import { MIN_GAP, createLayout, layoutBounds, layoutPlace, settleLayout, smallestGap, syncLayout } from './graph-layout.js';

const HAND_FONT = '"Patrick Hand", "Comic Sans MS", cursive';
const MAX_PARTICLES = 900;
// how long a moving good takes along its edge, in real seconds: the truck's drive at the speed, kept between these
const SHORTEST_TRIP_SECONDS = 1.2;
const LONGEST_TRIP_SECONDS = 8;
// label sizes, in graph units: a node's name, and the lines under it
const NAME_FONT_SIZE = 14;
const CAPTION_FONT_SIZE = 12;
// the view's zoom: never smaller or larger than these, and framing everything never zooms in past FIT_LARGEST_ZOOM
// (a town of three nodes isn't blown up)
const SMALLEST_ZOOM = 0.08;
const LARGEST_ZOOM = 4;
const FIT_LARGEST_ZOOM = 1.25;
// the space kept clear round the framed graph, in CSS pixels (the top also clears the key and the buttons)
const FIT_MARGIN = 18;
// a zoom button zooms by this much
const ZOOM_STEP = 1.3;
// while framing everything, the view eases to the new frame: this share of the way each second (roughly)
const FIT_EASING_PER_SECOND = 6;
// a pointer that moves less than this (CSS pixels) between press and release is a click, not a drag
const CLICK_SLOP = 5;

const graph = {
  canvas: null,
  context: null,
  width: 0,
  height: 0,
  ratio: 1,
  particles: [],
  version: 0,
  layout: createLayout(),
  // the view: a graph unit is `scale` CSS pixels, and graph point (0, 0) is at (x, y) on the canvas; while
  // `framing`, it frames everything; `snap` frames at once rather than easing (a new town, a resize)
  view: { scale: 1, x: 0, y: 0, framing: true, snap: true },
  // each node's labels' widths, measured once per wording: id -> { text, halfWidth }
  labelWidths: new Map(),
  // the pointers pressed on the canvas (id -> point), and the drag or pinch they make
  pointers: new Map(),
  drag: null,
  pinch: null,
  // the graph's edges this frame (relations.js)
  edgeList: null,
};

/**
 * Sets up the graph on its canvas: a click selects, a drag pans, the wheel or a pinch zooms, the buttons zoom and
 * frame, the cursor shows what's clickable, and it resizes with its container.
 *
 * @param {HTMLCanvasElement} canvas - the graph's canvas
 * @returns {void}
 */
export function initGraph(canvas) {
  graph.canvas = canvas;
  graph.context = canvas.getContext('2d');
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const zoomIn = document.querySelector('#graph-zoom-in');
  const zoomOut = document.querySelector('#graph-zoom-out');
  const fit = document.querySelector('#graph-fit');
  if (zoomIn) {
    zoomIn.addEventListener('click', function () {
      zoomAt(graph.width / 2, graph.height / 2, ZOOM_STEP);
    });
  }
  if (zoomOut) {
    zoomOut.addEventListener('click', function () {
      zoomAt(graph.width / 2, graph.height / 2, 1 / ZOOM_STEP);
    });
  }
  if (fit) {
    fit.addEventListener('click', frameGraph);
  }
  // for the page smoke test: how the graph is laid out and viewed
  canvas.graphReport = graphReport;
  new ResizeObserver(resizeGraph).observe(canvas.parentElement);
}

/**
 * Matches the canvas to its container (at the screen's pixel ratio); a new size frames everything again.
 *
 * @returns {void}
 */
export function resizeGraph() {
  const box = graph.canvas.parentElement.getBoundingClientRect();
  if (!box.width || !box.height) {
    return;
  }
  const ratio = window.devicePixelRatio || 1;
  if (box.width === graph.width && box.height === graph.height && ratio === graph.ratio) {
    return;
  }
  graph.ratio = ratio;
  graph.width = box.width;
  graph.height = box.height;
  graph.canvas.width = Math.round(box.width * graph.ratio);
  graph.canvas.height = Math.round(box.height * graph.ratio);
  graph.view.framing = true;
  graph.view.snap = true;
  graph.version++;
}

/**
 * How many times the graph's layout or view changed: the card repositions when this changes.
 *
 * @returns {number} the count
 */
export function graphVersion() {
  return graph.version;
}

/**
 * Forgets the moving goods and the layout, and frames everything again (for a new town).
 *
 * @returns {void}
 */
export function resetGraph() {
  graph.particles = [];
  graph.edgeList = null;
  graph.layout = createLayout();
  graph.labelWidths = new Map();
  graph.view.framing = true;
  graph.view.snap = true;
}

/**
 * Frames everything again (the Fit button), easing to it.
 *
 * @returns {void}
 */
function frameGraph() {
  graph.view.framing = true;
}

/**
 * How the graph is laid out and viewed, for the page smoke test: the view (zoom, and where graph point 0,0 is on the
 * canvas), how many nodes are laid out, whether the layout has settled, the smallest gap between two nodes' boxes (and
 * the least it should be), whether every node's box is inside the canvas, and each node's place.
 *
 * @returns {{scale: number, x: number, y: number, framing: boolean, nodes: number, settled: boolean,
 *   smallestGap: number|null, minimumGap: number, allInside: boolean, places: Array<Array>}} the report; places are
 *   [id, x, y] in graph units
 */
function graphReport() {
  let allInside = true;
  const places = [];
  for (const item of graph.layout.items.values()) {
    places.push([item.id, Math.round(item.x), Math.round(item.y)]);
    const left = toScreenX(item.x - item.box.left);
    const right = toScreenX(item.x + item.box.right);
    const top = toScreenY(item.y - item.box.top);
    const bottom = toScreenY(item.y + item.box.bottom);
    if (left < -1 || top < -1 || right > graph.width + 1 || bottom > graph.height + 1) {
      allInside = false;
    }
  }
  return {
    scale: graph.view.scale,
    x: graph.view.x,
    y: graph.view.y,
    framing: graph.view.framing,
    nodes: graph.layout.items.size,
    settled: graph.layout.settled,
    smallestGap: smallestGap(graph.layout),
    minimumGap: MIN_GAP,
    allInside,
    places,
  };
}

/**
 * Where a mouse or pointer event is, in CSS pixels from the canvas's top-left.
 *
 * @param {MouseEvent} event - the event
 * @returns {{x: number, y: number}} the point
 */
function canvasPoint(event) {
  const box = graph.canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

/**
 * A graph x on the canvas.
 *
 * @param {number} x - in graph units
 * @returns {number} in CSS pixels from the canvas's left
 */
function toScreenX(x) {
  return graph.view.x + x * graph.view.scale;
}

/**
 * A graph y on the canvas.
 *
 * @param {number} y - in graph units
 * @returns {number} in CSS pixels from the canvas's top
 */
function toScreenY(y) {
  return graph.view.y + y * graph.view.scale;
}

/**
 * Zooms the view around a point on the canvas (the point stays put); the view stops framing everything.
 *
 * @param {number} x - in CSS pixels
 * @param {number} y - in CSS pixels
 * @param {number} factor - more than 1 zooms in
 * @returns {void}
 */
function zoomAt(x, y, factor) {
  const view = graph.view;
  const scale = Math.min(LARGEST_ZOOM, Math.max(SMALLEST_ZOOM, view.scale * factor));
  const graphX = (x - view.x) / view.scale;
  const graphY = (y - view.y) / view.scale;
  view.scale = scale;
  view.x = x - graphX * scale;
  view.y = y - graphY * scale;
  view.framing = false;
  graph.version++;
}

/**
 * Pans the view by a distance on the canvas; the view stops framing everything.
 *
 * @param {number} dx - in CSS pixels
 * @param {number} dy - in CSS pixels
 * @returns {void}
 */
function panBy(dx, dy) {
  graph.view.x += dx;
  graph.view.y += dy;
  graph.view.framing = false;
  graph.version++;
}

/**
 * The view that frames every node, inside the canvas less a margin (the top also clears the key and the buttons).
 *
 * @returns {{scale: number, x: number, y: number}|null} the view, or null with nothing laid out
 */
function framingView() {
  const bounds = layoutBounds(graph.layout);
  if (!bounds) {
    return null;
  }
  let top = FIT_MARGIN;
  const key = graph.canvas.parentElement.querySelector('.graph-key');
  const buttons = graph.canvas.parentElement.querySelector('.graph-zoom');
  for (const element of [key, buttons]) {
    if (element && element.offsetHeight) {
      top = Math.max(top, element.offsetTop + element.offsetHeight + 8);
    }
  }
  const width = Math.max(40, graph.width - 2 * FIT_MARGIN);
  const height = Math.max(40, graph.height - top - FIT_MARGIN);
  const boundsWidth = Math.max(1, bounds.right - bounds.left);
  const boundsHeight = Math.max(1, bounds.bottom - bounds.top);
  let scale = Math.min(width / boundsWidth, height / boundsHeight, FIT_LARGEST_ZOOM);
  scale = Math.max(SMALLEST_ZOOM, scale);
  const middleX = (bounds.left + bounds.right) / 2;
  const middleY = (bounds.top + bounds.bottom) / 2;
  return { scale, x: FIT_MARGIN + width / 2 - middleX * scale, y: top + height / 2 - middleY * scale };
}

/**
 * While framing everything, moves the view towards the frame (at once after a new town or a resize).
 *
 * @param {number} seconds - real time since the last frame
 * @returns {boolean} true if the view moved
 */
function followFrame(seconds) {
  const view = graph.view;
  if (!view.framing) {
    return false;
  }
  const target = framingView();
  if (!target) {
    return false;
  }
  let share = 1 - Math.exp(-seconds * FIT_EASING_PER_SECOND);
  if (view.snap) {
    share = 1;
    view.snap = false;
  }
  const before = { scale: view.scale, x: view.x, y: view.y };
  view.scale += (target.scale - view.scale) * share;
  view.x += (target.x - view.x) * share;
  view.y += (target.y - view.y) * share;
  const moved = Math.abs(view.x - before.x) + Math.abs(view.y - before.y) + Math.abs(view.scale - before.scale) * 500;
  return moved > 0.05;
}

/**
 * Starts a drag (one pointer) or a pinch (two).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerDown(event) {
  graph.canvas.setPointerCapture(event.pointerId);
  const point = canvasPoint(event);
  graph.pointers.set(event.pointerId, point);
  if (graph.pointers.size === 1) {
    graph.drag = { startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, moved: false };
  } else if (graph.pointers.size === 2) {
    const [first, second] = [...graph.pointers.values()];
    graph.pinch = { distance: Math.hypot(first.x - second.x, first.y - second.y), centreX: (first.x + second.x) / 2, centreY: (first.y + second.y) / 2 };
    if (graph.drag) {
      graph.drag.moved = true;
    }
  }
}

/**
 * Drags, pinches, or (with nothing pressed) shows a pointer over a node.
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerMove(event) {
  const point = canvasPoint(event);
  if (!graph.pointers.has(event.pointerId)) {
    let cursor = 'grab';
    if (nodeAtPoint(point.x, point.y)) {
      cursor = 'pointer';
    }
    graph.canvas.style.cursor = cursor;
    return;
  }
  graph.pointers.set(event.pointerId, point);
  if (graph.pinch && graph.pointers.size >= 2) {
    const [first, second] = [...graph.pointers.values()];
    const distance = Math.hypot(first.x - second.x, first.y - second.y);
    const centreX = (first.x + second.x) / 2;
    const centreY = (first.y + second.y) / 2;
    panBy(centreX - graph.pinch.centreX, centreY - graph.pinch.centreY);
    if (graph.pinch.distance > 0) {
      zoomAt(centreX, centreY, distance / graph.pinch.distance);
    }
    graph.pinch = { distance, centreX, centreY };
    return;
  }
  const drag = graph.drag;
  if (!drag) {
    return;
  }
  if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > CLICK_SLOP) {
    drag.moved = true;
  }
  if (drag.moved) {
    panBy(point.x - drag.lastX, point.y - drag.lastY);
    graph.canvas.style.cursor = 'grabbing';
  }
  drag.lastX = point.x;
  drag.lastY = point.y;
}

/**
 * Ends a drag or pinch; a pointer that barely moved is a click, which selects the node under it (or clears the
 * selection on empty space).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerUp(event) {
  const point = canvasPoint(event);
  const drag = graph.drag;
  const wasClick = drag && !drag.moved && graph.pointers.size === 1;
  endPointer(event);
  if (wasClick) {
    selectNode(nodeAtPoint(point.x, point.y), { from: 'graph' });
  }
}

/**
 * Forgets a pointer; a pinch that loses a finger carries on as a drag with the other (never a click).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function endPointer(event) {
  graph.pointers.delete(event.pointerId);
  if (graph.pointers.size < 2) {
    graph.pinch = null;
  }
  if (graph.pointers.size === 0) {
    graph.drag = null;
    graph.canvas.style.cursor = 'grab';
  } else if (graph.pointers.size === 1) {
    const remaining = [...graph.pointers.values()][0];
    graph.drag = { startX: remaining.x, startY: remaining.y, lastX: remaining.x, lastY: remaining.y, moved: true };
  }
}

/**
 * Zooms with the wheel or a trackpad pinch, around the pointer.
 *
 * @param {WheelEvent} event - the event
 * @returns {void}
 */
function onWheel(event) {
  event.preventDefault();
  const point = canvasPoint(event);
  let delta = event.deltaY;
  if (event.deltaMode === 1) {
    delta = delta * 16;
  }
  zoomAt(point.x, point.y, Math.exp(-delta * 0.0018));
}

/**
 * Whether a node is one the layout places: a business, home, the outside world or the town fund (households orbit
 * their home; production lines show as their business).
 *
 * @param {object} node - any node
 * @returns {boolean} true if it's laid out
 */
function isLaidOut(node) {
  return isVisible(node) && node.kind !== 'household' && !node.business;
}

/**
 * How far a home's households orbit from its centre: further for flats, and further still when there are many of
 * them, so their dots don't overlap.
 *
 * @param {Home} home - the home
 * @returns {number} in graph units
 */
function orbitOf(home) {
  const slots = Math.max(home.cap, residentsOf(app.town, home).length);
  let orbit = 24;
  if (home.cap > 1) {
    orbit = 30;
  }
  return Math.max(orbit, slots * 3.6);
}

/**
 * How far below a node's centre its labels start.
 *
 * @param {object} node - a laid-out node
 * @returns {number} in graph units
 */
function labelOffset(node) {
  if (node.kind === 'firm') {
    return radiusOf(node) + 7;
  }
  if (node.kind === 'residence') {
    // below the households at the bottom of the orbit
    return orbitOf(node) + 12;
  }
  return radiusOf(node) + 4;
}

/**
 * A node's labels: its name (none for an owner-occupied house) and the lines under it.
 *
 * @param {object} node - a laid-out node
 * @returns {{name: string, sub: string, warn: string}} the lines ('' for none)
 */
function labelsOf(node) {
  const { sub, warn } = nodeCaption(node);
  let name = node.name;
  if (node.kind === 'residence' && node.tenure === 'own') {
    name = '';
  }
  return { name, sub, warn };
}

/**
 * Half the width of a node's widest label, measured once for each wording.
 *
 * @param {object} node - a laid-out node
 * @param {{name: string, sub: string, warn: string}} labels - its labels
 * @returns {number} in graph units
 */
function labelHalfWidth(node, labels) {
  const text = labels.name + '\n' + labels.sub + '\n' + labels.warn;
  const known = graph.labelWidths.get(node.id);
  if (known && known.text === text) {
    return known.halfWidth;
  }
  const context = graph.context;
  context.font = `400 ${NAME_FONT_SIZE}px ${HAND_FONT}`;
  let width = context.measureText(labels.name).width;
  context.font = `400 ${CAPTION_FONT_SIZE}px ${HAND_FONT}`;
  width = Math.max(width, context.measureText(labels.sub).width, context.measureText(labels.warn).width);
  const halfWidth = width / 2;
  graph.labelWidths.set(node.id, { text, halfWidth });
  return halfWidth;
}

/**
 * The space a node needs round its centre: its shape (with a business's product badges and profit ring, or a home's
 * households), and its labels underneath.
 *
 * @param {object} node - a laid-out node
 * @returns {{left: number, right: number, top: number, bottom: number}} in graph units, from its centre
 */
function boxOf(node) {
  const radius = radiusOf(node);
  let reach = radius + 6;
  if (node.kind === 'firm') {
    // the product badges at the top right
    reach = radius * 1.1 + 11;
  } else if (node.kind === 'residence') {
    reach = orbitOf(node) + 11;
  }
  const labels = labelsOf(node);
  let textHeight = 0;
  if (labels.name) {
    textHeight += NAME_FONT_SIZE;
  }
  if (labels.sub) {
    textHeight += CAPTION_FONT_SIZE;
  }
  if (labels.warn) {
    textHeight += CAPTION_FONT_SIZE;
  }
  const side = Math.max(reach, labelHalfWidth(node, labels));
  return { left: side, right: side, top: reach, bottom: Math.max(reach, labelOffset(node) + textHeight + 2) };
}

/**
 * The layout's nodes (in the town's order), each with its box and whether it's pinned.
 *
 * @returns {Array<{id: string, box: object, pinned: string}>} the nodes
 */
function layoutNodes() {
  const list = [];
  for (const node of app.town.nodes) {
    if (!isLaidOut(node)) {
      continue;
    }
    let pinned = '';
    if (node.kind === 'world') {
      pinned = 'world';
    } else if (node.kind === 'town') {
      pinned = 'fund';
    }
    list.push({ id: node.id, box: boxOf(node), pinned });
  }
  return list;
}

/**
 * The layout's links, from the graph's edges: a household's work, shopping and ownership count for its home, and each
 * pair of nodes gets one link, weighted by how many edges it stands for.
 *
 * @param {Array<{a: object, b: object, type: string}>} edgeList - the graph's edges
 * @returns {Array<{a: string, b: string, weight: number}>} the links
 */
function layoutLinks(edgeList) {
  const town = app.town;
  const weights = new Map();
  /**
   * The laid-out node an edge's end counts for: a household's home, or the node itself.
   *
   * @param {object} node - an edge's end
   * @returns {object|undefined} the laid-out node
   */
  function laidOutEnd(node) {
    if (node.kind === 'household') {
      return town.byId[node.home];
    }
    return node;
  }
  for (const edge of edgeList) {
    if (edge.type === 'home') {
      continue;
    }
    const first = laidOutEnd(edge.a);
    const second = laidOutEnd(edge.b);
    if (!first || !second || first === second) {
      continue;
    }
    let key = first.id + '|' + second.id;
    if (second.id < first.id) {
      key = second.id + '|' + first.id;
    }
    weights.set(key, (weights.get(key) || 0) + 1);
  }
  const links = [];
  for (const [key, count] of weights) {
    const [a, b] = key.split('|');
    links.push({ a, b, weight: Math.sqrt(count) });
  }
  return links;
}

/**
 * Brings the layout up to date with the town and lets it settle a little, then moves the view if it's framing.
 *
 * @param {Array<{a: object, b: object, type: string}>} edgeList - the graph's edges
 * @param {number} seconds - real time since the last frame
 * @returns {void}
 */
function updateLayout(edgeList, seconds) {
  const layout = graph.layout;
  const wasEmpty = layout.items.size === 0;
  syncLayout(layout, layoutNodes(), layoutLinks(edgeList), graph.width / Math.max(1, graph.height));
  if (wasEmpty) {
    graph.view.snap = true;
  }
  let moved = settleLayout(layout);
  if (followFrame(seconds)) {
    moved = true;
  }
  if (moved || wasEmpty) {
    graph.version++;
  }
}

/**
 * A laid-out node's place on the graph.
 *
 * @param {object} node - a business, home, the outside world or the town fund
 * @returns {{x: number, y: number}|null} in graph units, or null if it isn't laid out yet
 */
function placeOf(node) {
  return layoutPlace(graph.layout, node.id);
}

/**
 * A household's place: orbiting its home.
 *
 * @param {Household} household - the household
 * @returns {{x: number, y: number}|null} in graph units, or null if its home isn't laid out yet
 */
function householdPlace(household) {
  const town = app.town;
  const home = town.byId[household.home];
  if (!home) {
    return null;
  }
  const centre = placeOf(home);
  if (!centre) {
    return null;
  }
  const mates = residentsOf(town, home);
  const index = mates.indexOf(household);
  const slots = Math.max(home.cap, mates.length);
  const orbit = orbitOf(home);
  const angle = -Math.PI / 2 + (index + 0.5) * (2 * Math.PI / slots);
  return { x: centre.x + orbit * Math.cos(angle), y: centre.y + orbit * Math.sin(angle) };
}

/**
 * Any node's place on the graph.
 *
 * @param {object} node - any node
 * @returns {{x: number, y: number}|null} in graph units, or null if it isn't laid out yet
 */
function positionOf(node) {
  if (node.kind === 'household') {
    return householdPlace(node);
  }
  return placeOf(node);
}

/**
 * A node's radius: households grow a little with their cash.
 *
 * @param {object} node - any node
 * @returns {number} in graph units
 */
function radiusOf(node) {
  let radius = 21;
  if (node.kind === 'world') {
    radius = 30;
  } else if (node.kind === 'household') {
    radius = 5 + Math.min(3, Math.max(0, node.cash) / 900);
  } else if (node.kind === 'residence') {
    radius = 14;
  }
  return radius;
}

/**
 * The node under a point on the canvas, the nearest within reach (a little further when zoomed out, so small dots
 * stay easy to hit).
 *
 * @param {number} x - in CSS pixels
 * @param {number} y - in CSS pixels
 * @returns {object|null} the node, or null
 */
function nodeAtPoint(x, y) {
  if (!app.town) {
    return null;
  }
  const view = graph.view;
  const graphX = (x - view.x) / view.scale;
  const graphY = (y - view.y) / view.scale;
  const slack = 8 / Math.min(1, view.scale);
  let best = null;
  let bestDistance = Infinity;
  for (const node of app.town.nodes) {
    if (!isVisible(node) || node.business) {
      continue;
    }
    const place = positionOf(node);
    if (!place) {
      continue;
    }
    let reach = radiusOf(node) + slack;
    if (node.kind === 'household') {
      reach = radiusOf(node) + slack * 0.75;
    }
    const distance = Math.hypot(place.x - graphX, place.y - graphY);
    if (distance < reach && distance < bestDistance) {
      bestDistance = distance;
      best = node;
    }
  }
  return best;
}

/**
 * A node's place on the screen, as a rectangle in client (viewport) pixels: what the card sits next to.
 *
 * @param {object} node - any node
 * @returns {{left: number, top: number, right: number, bottom: number}|null} the rectangle, or null
 */
export function graphAnchorRect(node) {
  let shown = node;
  if (shown && shown.kind === 'person') {
    shown = app.town.byId[shown.household];
  }
  if (!shown || !graph.canvas) {
    return null;
  }
  const place = positionOf(shown);
  if (!place) {
    return null;
  }
  const box = graph.canvas.getBoundingClientRect();
  const x = box.left + toScreenX(place.x);
  const y = box.top + toScreenY(place.y);
  const radius = radiusOf(shown) * graph.view.scale;
  return { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius };
}

/**
 * The selection as the graph shows it: a person shows as their household.
 *
 * @returns {object|null} the selected node, or null
 */
function selectedOnGraph() {
  const selected = app.selected;
  if (selected && selected.kind === 'person') {
    return app.town.byId[selected.household] || null;
  }
  return selected;
}

/**
 * The graph's node for one end of a truck trip: a business, or the outside world for the road out.
 *
 * @param {string} placeId - a business's id, or a gateway's (the road out)
 * @returns {object|undefined} the node
 */
function truckEndNode(placeId) {
  if (isRoadOut(app.town, placeId)) {
    return app.town.byId.world;
  }
  return mapNode(placeId);
}

/**
 * Adds a moving icon for a truck that has just set off, along the edge from its seller to its buyer.
 *
 * @param {Truck} truck - the truck trip (traffic/trucks.js)
 * @param {number} seconds - how long its drive takes at this speed, in real seconds
 * @returns {void}
 */
export function spawnGraphGood(truck, seconds) {
  if (app.reduceMotion) {
    return;
  }
  const from = truckEndNode(truck.from);
  const to = truckEndNode(truck.to);
  if (!from || !to || from.gone || to.gone || from === to) {
    return;
  }
  let side = 1;
  if (Math.random() < 0.5) {
    side = -1;
  }
  const life = Math.min(LONGEST_TRIP_SECONDS, Math.max(SHORTEST_TRIP_SECONDS, seconds));
  graph.particles.push({ from, to, time: 0, life, good: truck.goods[0], quality: null, bend: (Math.random() * 0.4 + 0.1) * side });
}

/**
 * Moves the goods in transit on, brings the layout up to date and lets it settle a little, and moves the view while
 * it's framing everything.
 *
 * @param {number} seconds - real time since the last frame
 * @returns {void}
 */
export function updateGraph(seconds) {
  for (const particle of graph.particles) {
    particle.time += seconds;
  }
  graph.particles = graph.particles.filter(particle => particle.time < particle.life);
  if (graph.particles.length > MAX_PARTICLES) {
    graph.particles.splice(0, graph.particles.length - MAX_PARTICLES);
  }
  if (app.town && graph.width) {
    graph.edgeList = edges();
    updateLayout(graph.edgeList, seconds);
  }
}

/**
 * Draws the graph through its view: edges (focused on the selection's), goods in transit along curved paths, the
 * nodes, then the households round their homes.
 *
 * @returns {void}
 */
export function drawGraph() {
  const town = app.town;
  const context = graph.context;
  if (!town || !graph.width) {
    return;
  }
  if (!graph.edgeList) {
    updateGraph(0);
  }
  context.setTransform(graph.ratio, 0, 0, graph.ratio, 0, 0);
  context.clearRect(0, 0, graph.width, graph.height);
  const view = graph.view;
  context.setTransform(graph.ratio * view.scale, 0, 0, graph.ratio * view.scale, graph.ratio * view.x, graph.ratio * view.y);
  const related = relatedIds(selectedOnGraph());
  /**
   * Whether a node is outside the selection's neighbourhood (drawn faint).
   *
   * @param {object} node - any node
   * @returns {boolean} true if dimmed
   */
  function isDimmed(node) {
    return Boolean(related && !related.has(node.id));
  }
  drawEdges(graph.edgeList, related);
  for (const particle of graph.particles) {
    drawParticle(particle, isDimmed(particle.from) && isDimmed(particle.to));
  }
  context.globalAlpha = 1;
  for (const node of town.nodes) {
    if (!isLaidOut(node)) {
      continue;
    }
    drawNode(node, isDimmed(node));
  }
  for (const household of households(town)) {
    drawHousehold(household, isDimmed(household));
  }
  context.setTransform(graph.ratio, 0, 0, graph.ratio, 0, 0);
}

/**
 * Draws every edge, coloured and dashed by kind; with something selected, its own edges stand out and the rest fade.
 * Lines keep their width on the screen at any zoom.
 *
 * @param {Array<{a: object, b: object, type: string}>} edgeList - the graph's edges
 * @param {Set<string>|null} related - ids connected to the selection, or null
 * @returns {void}
 */
function drawEdges(edgeList, related) {
  const context = graph.context;
  const baseAlpha = { home: 0.5, work: 0.32, eat: 0.16, own: 0.3, supply: 0.5 };
  const widths = { supply: 2, home: 1.2 };
  const dashes = { own: [5, 4], eat: [2, 4] };
  const widen = 1 / graph.view.scale;
  for (const edge of edgeList) {
    const from = positionOf(edge.a);
    const to = positionOf(edge.b);
    if (!from || !to) {
      continue;
    }
    let alpha = baseAlpha[edge.type];
    if (related) {
      const focus = related.has(edge.a.id) && related.has(edge.b.id) && (edge.a === selectedOnGraph() || edge.b === selectedOnGraph());
      if (focus) {
        alpha = Math.min(1, alpha * 2.4);
      } else {
        alpha = alpha * 0.25;
      }
    }
    context.globalAlpha = alpha;
    context.strokeStyle = app.colors[EDGE_COLOR[edge.type]];
    context.lineWidth = (widths[edge.type] || 1) * widen;
    context.setLineDash(dashes[edge.type] || []);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  }
  context.setLineDash([]);
  context.globalAlpha = 1;
}

/**
 * Draws one good in transit, on a gentle curve along its edge.
 *
 * @param {object} particle - the good in transit
 * @param {boolean} dimmed - whether both ends are outside the selection's neighbourhood
 * @returns {void}
 */
function drawParticle(particle, dimmed) {
  const context = graph.context;
  const from = positionOf(particle.from);
  const to = positionOf(particle.to);
  if (!from || !to) {
    return;
  }
  const controlX = (from.x + to.x) / 2 - (to.y - from.y) * particle.bend * 0.25;
  const controlY = (from.y + to.y) / 2 + (to.x - from.x) * particle.bend * 0.25;
  const progress = particle.time / particle.life;
  const rest = 1 - progress;
  const x = rest * rest * from.x + 2 * rest * progress * controlX + progress * progress * to.x;
  const y = rest * rest * from.y + 2 * rest * progress * controlY + progress * progress * to.y;
  context.globalAlpha = Math.min(1, 4 * progress * rest + 0.25);
  if (dimmed) {
    context.globalAlpha = 0.12;
  }
  drawGoodBadge(context, x, y, 8, particle.good, particle.quality, 10);
}

/**
 * Draws a label in the hand font.
 *
 * @param {string} text - the label
 * @param {number} x - its centre
 * @param {number} y - its top
 * @param {number} size - font size, in pixels
 * @param {string} color - its colour
 * @returns {void}
 */
function drawLabel(text, x, y, size, color) {
  const context = graph.context;
  context.font = `400 ${size}px ${HAND_FONT}`;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.fillText(text, x, y);
}

/**
 * The lines under a business's, home's or transformer's name: what it charges and its staff (a transformer: its
 * capacity), and a warning if something's wrong.
 *
 * @param {object} node - a business, home, transformer or the outside world
 * @returns {{sub: string, warn: string}} the two lines ('' for none)
 */
function nodeCaption(node) {
  const town = app.town;
  let sub = '';
  let warn = '';
  if (node.kind === 'firm') {
    if (!node.open) {
      return { sub: 'closed', warn: '' };
    }
    const prices = node.lines.map(line => `${priceText(line.price)} a ${GOODS[productOf(line)].unit}`).join(', ');
    let qualityText = '';
    if (node.quality) {
      qualityText = qualityLabel(node.quality) + ' ';
    }
    sub = `${staffOf(town, node).length} staff, ${qualityText}${prices}`;
    const idle = node.lines.filter(line => !staffOf(town, line).length);
    const short = node.lines.find(line => line.limitBy && !['labour', 'outputCap'].includes(line.limitBy));
    if (idle.length === node.lines.length) {
      warn = 'no staff: can’t make anything';
    } else if (idle.length) {
      warn = idle.map(line => `no ${plural(roleName(line))}`).join(', ');
    } else if (short) {
      warn = `short of ${short.limitBy}`;
    }
  }
  if (node.kind === 'civic') {
    sub = `up to ${node.capacity} power a day`;
    if (transformerCapacity(town, node) <= 0) {
      warn = 'brings no power';
    }
  }
  if (node.kind === 'residence') {
    sub = `${qualityLabel(node.quality)}, ${Math.round(node.condition * 100)}%`;
    if (node.tenure !== 'own') {
      sub += `, ${priceText(node.price)} a day`;
    }
    if (node.quality === 'poor') {
      warn = 'run down';
    }
  }
  return { sub, warn };
}

/**
 * The colour of a home's condition bar: green from 80%, amber from 50%, red below.
 *
 * @param {number} condition - from 0 to 1
 * @returns {string} the colour
 */
function conditionColor(condition) {
  if (condition >= 0.8) {
    return app.colors.good;
  }
  if (condition >= 0.5) {
    return app.colors.warn;
  }
  return app.colors.bad;
}

/**
 * Draws a business, home or the outside world: its shape, a profit ring (businesses) or condition bar (homes), its
 * icon, product badges, quality mark, name and caption.
 *
 * @param {object} node - the node
 * @param {boolean} dimmed - whether it's outside the selection's neighbourhood
 * @returns {void}
 */
function drawNode(node, dimmed) {
  const context = graph.context;
  const colors = app.colors;
  const place = placeOf(node);
  if (!place) {
    return;
  }
  const x = place.x;
  const y = place.y;
  const radius = radiusOf(node);
  let baseAlpha = 1;
  if (dimmed) {
    baseAlpha = 0.3;
  }
  context.globalAlpha = baseAlpha;
  const closed = node.kind === 'firm' && !node.open;
  context.fillStyle = colors.panel;
  context.strokeStyle = colors.ink;
  if (closed) {
    context.strokeStyle = colors.muted;
    context.setLineDash([4, 3]);
  }
  context.lineWidth = 1.6;
  if (node === selectedOnGraph()) {
    context.lineWidth = 3;
  }
  context.beginPath();
  if (node.kind === 'residence') {
    context.roundRect(x - radius, y - radius, 2 * radius, 2 * radius, 5);
  } else {
    context.arc(x, y, radius, 0, Math.PI * 2);
  }
  context.fill();
  context.stroke();
  context.setLineDash([]);
  if (node.kind === 'residence') {
    const condition = node.condition;
    context.strokeStyle = conditionColor(condition);
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(x - radius, y + radius + 3);
    context.lineTo(x - radius + 2 * radius * condition, y + radius + 3);
    context.stroke();
  }
  // health ring for businesses: green earning, red losing
  if (node.kind === 'firm' && node.open) {
    context.strokeStyle = colors.good;
    if (node.profitEMA < 0) {
      context.strokeStyle = colors.bad;
    }
    context.lineWidth = 2.5;
    const share = Math.min(1, Math.abs(node.profitEMA) / 150);
    context.beginPath();
    context.arc(x, y, radius + 4, -Math.PI / 2, -Math.PI / 2 + share * 2 * Math.PI);
    context.stroke();
  }
  let fadedAlpha = baseAlpha;
  if (closed) {
    fadedAlpha = baseAlpha * 0.45;
  }
  context.globalAlpha = fadedAlpha;
  if (node.kind === 'residence' && node.quality === 'poor') {
    context.globalAlpha = fadedAlpha * 0.6;
  }
  let iconSize = 19;
  if (node.kind === 'world') {
    iconSize = 30;
  } else if (node.kind === 'residence') {
    iconSize = 15;
  }
  context.fillStyle = colors.text;
  drawEmoji(context, node.emoji, x, y, iconSize);
  context.globalAlpha = fadedAlpha;
  if (node.kind === 'residence' && qualityMarkOf(node.quality)) {
    drawHomeMark(node, x + radius, y - radius);
  }
  if (node.kind === 'firm') {
    // a badge for each line's product (the business's own icon aside), around the top right
    const products = node.lines.map(line => productOf(line)).filter(good => GOODS[good].icon !== node.emoji);
    products.forEach(function (good, index) {
      const angle = -Math.PI / 4 + index * 0.9;
      const badgeX = x + radius * 1.1 * Math.cos(angle);
      const badgeY = y + radius * 1.1 * Math.sin(angle) - radius * 0.2;
      drawGoodBadge(context, badgeX, badgeY, 9, good, node.quality, 11);
    });
  }
  context.globalAlpha = baseAlpha;
  drawNodeLabels(node, x, y, closed);
  context.globalAlpha = 1;
}

/**
 * Draws a home's quality mark in a small pill at its top-right corner.
 *
 * @param {Home} home - the home
 * @param {number} x - the corner, in pixels
 * @param {number} y - the corner, in pixels
 * @returns {void}
 */
function drawHomeMark(home, x, y) {
  const context = graph.context;
  const style = QUALITY_STYLE[home.quality];
  const fontSize = 12;
  const mark = qualityMarkOf(home.quality);
  context.font = `700 ${fontSize}px ${BODY_FONT}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const width = context.measureText(mark).width + 4;
  context.fillStyle = app.colors.panel;
  context.beginPath();
  context.roundRect(x - width / 2, y - fontSize * 0.5, width, fontSize, 3);
  context.fill();
  context.fillStyle = app.colors[style.color];
  context.fillText(mark, x, y + 1);
}

/**
 * Draws a node's name and caption under it (an owner-occupied house shows only its caption).
 *
 * @param {object} node - the node
 * @param {number} x - its centre
 * @param {number} y - its centre
 * @param {boolean} closed - whether it's a closed business
 * @returns {void}
 */
function drawNodeLabels(node, x, y, closed) {
  const colors = app.colors;
  const labels = labelsOf(node);
  let nextY = y + labelOffset(node);
  if (labels.name) {
    drawLabel(labels.name, x, nextY, NAME_FONT_SIZE, colors.text);
    nextY += NAME_FONT_SIZE;
  }
  if (labels.sub) {
    let color = colors.muted;
    if (closed || (node.kind === 'residence' && node.tenure === 'own' && node.quality === 'poor')) {
      color = colors.bad;
    }
    drawLabel(labels.sub, x, nextY, CAPTION_FONT_SIZE, color);
    nextY += CAPTION_FONT_SIZE;
  }
  if (labels.warn) {
    drawLabel(labels.warn, x, nextY, CAPTION_FONT_SIZE, colors.bad);
  }
}

/**
 * Draws a household: a dot (filled if anyone in it has a job, hollow and red-rimmed if not) with a ring for its
 * wellbeing.
 *
 * @param {Household} household - the household
 * @param {boolean} dimmed - whether it's outside the selection's neighbourhood
 * @returns {void}
 */
function drawHousehold(household, dimmed) {
  const context = graph.context;
  const colors = app.colors;
  const place = householdPlace(household);
  if (!place) {
    return;
  }
  const radius = radiusOf(household);
  context.globalAlpha = 1;
  if (dimmed) {
    context.globalAlpha = 0.3;
  }
  const wellbeing = household.wb ?? 1;
  let ring = colors.bad;
  if (wellbeing >= 0.8) {
    ring = colors.good;
  } else if (wellbeing >= 0.6) {
    ring = colors.warn;
  }
  context.strokeStyle = ring;
  context.lineWidth = 2.2;
  context.beginPath();
  context.arc(place.x, place.y, radius + 2.6, 0, Math.PI * 2);
  context.stroke();
  context.fillStyle = colors.panel;
  context.strokeStyle = colors.bad;
  if (hasWork(app.town, household)) {
    context.fillStyle = colors.ink;
    context.strokeStyle = colors.ink;
  }
  context.lineWidth = 1.6;
  if (household === selectedOnGraph()) {
    context.lineWidth = 3;
  }
  context.beginPath();
  context.arc(place.x, place.y, radius, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  context.globalAlpha = 1;
}
