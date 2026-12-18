// graph.js: The economy graph (the second tab): households, homes, businesses and the outside world as nodes at their
// graph positions, each relationship an edge, and one moving icon for each truck trip of the street day, from its
// seller to its buyer (the road out is the outside world), for as long as the drive takes. Tap a node to select it; a
// selected person shows as their household.

import { GOODS, hasWork, households, isRoadOut, productOf, qualityLabel, residentsOf, staffOf } from '../engine/index.js';
import { app } from './state.js';
import { EDGE_COLOR, edges, isVisible, mapNode, relatedIds } from './relations.js';
import { QUALITY_STYLE, BODY_FONT, drawEmoji, drawGoodBadge } from './canvas-kit.js';
import { plural, priceText, qualityMarkOf } from './format.js';
import { roleName } from './inspector.js';
import { selectNode } from './selection.js';

const HAND_FONT = '"Patrick Hand", "Comic Sans MS", cursive';
const MAX_PARTICLES = 900;
// how long a moving good takes along its edge, in real seconds: the truck's drive at the speed, kept between these
const SHORTEST_TRIP_SECONDS = 1.2;
const LONGEST_TRIP_SECONDS = 8;

const graph = {
  canvas: null,
  context: null,
  width: 0,
  height: 0,
  ratio: 1,
  // node sizes scale down on narrow screens
  sizeFactor: 1,
  particles: [],
  version: 0,
};

/**
 * Sets up the graph on its canvas: clicks select, the cursor shows what's clickable, and it resizes with its container.
 *
 * @param {HTMLCanvasElement} canvas - the graph's canvas
 * @returns {void}
 */
export function initGraph(canvas) {
  graph.canvas = canvas;
  graph.context = canvas.getContext('2d');
  canvas.addEventListener('click', function (event) {
    const point = canvasPoint(event);
    selectNode(nodeAtPoint(point.x, point.y), { from: 'graph' });
  });
  canvas.addEventListener('mousemove', function (event) {
    const point = canvasPoint(event);
    let cursor = 'default';
    if (nodeAtPoint(point.x, point.y)) {
      cursor = 'pointer';
    }
    canvas.style.cursor = cursor;
  });
  new ResizeObserver(resizeGraph).observe(canvas.parentElement);
}

/**
 * Matches the canvas to its container (at the screen's pixel ratio).
 *
 * @returns {void}
 */
export function resizeGraph() {
  const box = graph.canvas.parentElement.getBoundingClientRect();
  if (!box.width || !box.height) {
    return;
  }
  graph.ratio = window.devicePixelRatio || 1;
  graph.width = box.width;
  graph.height = box.height;
  graph.canvas.width = Math.round(box.width * graph.ratio);
  graph.canvas.height = Math.round(box.height * graph.ratio);
  graph.sizeFactor = Math.max(0.6, Math.min(1, box.width / 820));
  graph.version++;
}

/**
 * How many times the graph's layout changed: the card repositions when this changes.
 *
 * @returns {number} the count
 */
export function graphVersion() {
  return graph.version;
}

/**
 * Forgets the moving goods (for a new town).
 *
 * @returns {void}
 */
export function resetGraph() {
  graph.particles = [];
}

/**
 * Where a mouse event is, in CSS pixels from the canvas's top-left.
 *
 * @param {MouseEvent} event - the event
 * @returns {{x: number, y: number}} the point
 */
function canvasPoint(event) {
  const box = graph.canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

/**
 * A node's place on the canvas, from its graph position (0 to 1 each way) inside a margin.
 *
 * @param {object} node - a business, home or the outside world
 * @returns {{x: number, y: number}} in CSS pixels
 */
function placeOf(node) {
  const marginX = Math.max(34, graph.width * 0.05);
  const marginY = 36;
  return { x: marginX + node.x * (graph.width - 2 * marginX), y: marginY + node.y * (graph.height - 2 * marginY) };
}

/**
 * A household's place: orbiting its home.
 *
 * @param {Household} household - the household
 * @returns {{x: number, y: number}} in CSS pixels
 */
function householdPlace(household) {
  const town = app.town;
  const home = town.byId[household.home];
  const centre = placeOf(home);
  const mates = residentsOf(town, home);
  const index = mates.indexOf(household);
  const slots = Math.max(home.cap, mates.length);
  let orbit = 24 * graph.sizeFactor;
  if (home.cap > 1) {
    orbit = 30 * graph.sizeFactor;
  }
  const angle = -Math.PI / 2 + (index + 0.5) * (2 * Math.PI / slots);
  return { x: centre.x + orbit * Math.cos(angle), y: centre.y + orbit * Math.sin(angle) };
}

/**
 * Any node's place on the canvas.
 *
 * @param {object} node - any node
 * @returns {{x: number, y: number}} in CSS pixels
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
 * @returns {number} in CSS pixels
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
  return radius * graph.sizeFactor;
}

/**
 * The node under a point, the nearest within reach.
 *
 * @param {number} x - in CSS pixels
 * @param {number} y - in CSS pixels
 * @returns {object|null} the node, or null
 */
function nodeAtPoint(x, y) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of app.town.nodes) {
    if (!isVisible(node) || node.business) {
      continue;
    }
    const place = positionOf(node);
    let reach = radiusOf(node) + 8;
    if (node.kind === 'household') {
      reach = radiusOf(node) + 6;
    }
    const distance = Math.hypot(place.x - x, place.y - y);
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
  const box = graph.canvas.getBoundingClientRect();
  const place = positionOf(shown);
  const radius = radiusOf(shown);
  return { left: box.left + place.x - radius, top: box.top + place.y - radius, right: box.left + place.x + radius, bottom: box.top + place.y + radius };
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
 * Moves the goods in transit on.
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
}

/**
 * Draws the graph: edges (focused on the selection's), goods in transit along curved paths, the nodes, then the
 * households round their homes.
 *
 * @returns {void}
 */
export function drawGraph() {
  const town = app.town;
  const context = graph.context;
  if (!town || !graph.width) {
    return;
  }
  context.setTransform(graph.ratio, 0, 0, graph.ratio, 0, 0);
  context.clearRect(0, 0, graph.width, graph.height);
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
  drawEdges(related);
  for (const particle of graph.particles) {
    drawParticle(particle, isDimmed(particle.from) && isDimmed(particle.to));
  }
  context.globalAlpha = 1;
  const small = graph.width < 600;
  for (const node of town.nodes) {
    if (!isVisible(node) || node.kind === 'household' || node.business) {
      continue;
    }
    drawNode(node, isDimmed(node), small);
  }
  for (const household of households(town)) {
    drawHousehold(household, isDimmed(household));
  }
}

/**
 * Draws every edge, coloured and dashed by kind; with something selected, its own edges stand out and the rest fade.
 *
 * @param {Set<string>|null} related - ids connected to the selection, or null
 * @returns {void}
 */
function drawEdges(related) {
  const context = graph.context;
  const baseAlpha = { home: 0.5, work: 0.32, eat: 0.16, own: 0.3, supply: 0.5 };
  const widths = { supply: 2, home: 1.2 };
  const dashes = { own: [5, 4], eat: [2, 4] };
  for (const edge of edges()) {
    const from = positionOf(edge.a);
    const to = positionOf(edge.b);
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
    context.lineWidth = widths[edge.type] || 1;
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
  drawGoodBadge(context, x, y, 8 * graph.sizeFactor, particle.good, particle.quality, 10 * graph.sizeFactor);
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
 * The lines under a business's or home's name: what it charges and its staff, and a warning if something's wrong.
 *
 * @param {object} node - a business, home or the outside world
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
 * @param {boolean} small - whether the canvas is narrow (smaller labels)
 * @returns {void}
 */
function drawNode(node, dimmed, small) {
  const context = graph.context;
  const colors = app.colors;
  const place = placeOf(node);
  const x = place.x;
  const y = place.y;
  const radius = radiusOf(node);
  const factor = graph.sizeFactor;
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
  drawEmoji(context, node.emoji, x, y, factor * iconSize);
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
      drawGoodBadge(context, badgeX, badgeY, 9 * factor, good, node.quality, 11 * factor);
    });
  }
  context.globalAlpha = baseAlpha;
  drawNodeLabels(node, x, y, radius, small, closed);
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
  const fontSize = 12 * graph.sizeFactor;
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
 * @param {number} radius - its radius
 * @param {boolean} small - whether the canvas is narrow
 * @param {boolean} closed - whether it's a closed business
 * @returns {void}
 */
function drawNodeLabels(node, x, y, radius, small, closed) {
  const colors = app.colors;
  let fontSize = 14;
  if (small) {
    fontSize = 11;
  }
  const { sub, warn } = nodeCaption(node);
  let labelY = y + radius + 4;
  if (node.kind === 'firm') {
    labelY = y + radius + 7;
  } else if (node.kind === 'residence' && node.cap > 1) {
    labelY = y + 30 * graph.sizeFactor + 7;
  }
  if (node.kind === 'residence' && node.tenure === 'own') {
    let color = colors.muted;
    if (node.quality === 'poor') {
      color = colors.bad;
    }
    drawLabel(sub, x, labelY, fontSize - 2, color);
    return;
  }
  drawLabel(node.name, x, labelY, fontSize, colors.text);
  let nextY = labelY + fontSize;
  if (sub) {
    let color = colors.muted;
    if (closed) {
      color = colors.bad;
    }
    drawLabel(sub, x, nextY, fontSize - 2, color);
    nextY += fontSize - 2;
  }
  if (warn) {
    drawLabel(warn, x, nextY, fontSize - 2, colors.bad);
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
