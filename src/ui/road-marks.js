// road-marks.js: What the map paints on and beside its roads, from the TRAFFIC ENGINE'S OWN NETWORK, so the paint is always
// where the vehicles and walkers are and says what they obey: a pavement along each side; a dashed centre line on a street, a
// solid one on an avenue, two on a highway, and a dashed line between lanes that go the same way, all stopping short of a
// junction; an arrow along each one-way street; and at a junction the stop line (solid) or give-way line (broken) of each
// approach and its zebra crossings. Beside each approach stands its sign: a stop sign, a yield triangle, or lights that show
// what the engine's signal shows at that moment. A junction with no control set is an all-way stop, and is drawn as one.
//
// The paint of a network is worked out once and kept with it (a road edit makes a new network), in tiles; map.js turns it
// into pixels.

import { DIRECTIONS, ROAD_KINDS, TRAFFIC } from '../engine/index.js';
import { signalState } from '../engine/traffic/control.js';

/** The paint of each network that has been drawn, kept as long as the network is. */
const paintByNetwork = new WeakMap();

// how far before a stop line a lane's marks end, and a sign stands back from it, in metres
const LINE_BACK = 0.5;
const SIGN_BACK = 1.6;
// a one-way street has an arrow about every this many metres
const ARROW_EVERY = 20;

/**
 * A line of paint, in tiles, with the box round it.
 *
 * @typedef {object} PaintLine
 * @property {Array<{x: number, y: number}>} points - the line
 * @property {number} left - the box
 * @property {number} right - the box
 * @property {number} top - the box
 * @property {number} bottom - the box
 */

/**
 * One approach to a junction, for its sign.
 *
 * @typedef {object} Approach
 * @property {object} junction - the engine's junction
 * @property {number} x - where its sign stands, in tiles
 * @property {number} y - where its sign stands, in tiles
 * @property {Array<string>} movements - the ids of the movements that start from it
 * @property {string} control - 'allWayStop', 'priority' or 'signal'
 */

/**
 * A line of paint from points in metres.
 *
 * @param {Array<{x: number, y: number}>} points - the line, in metres
 * @returns {PaintLine} the line, in tiles
 */
function paintLine(points) {
  const inTiles = points.map(point => ({ x: point.x / TRAFFIC.tileMetres, y: point.y / TRAFFIC.tileMetres }));
  const across = inTiles.map(point => point.x);
  const down = inTiles.map(point => point.y);
  return {
    points: inTiles, left: Math.min(...across), right: Math.max(...across), top: Math.min(...down), bottom: Math.max(...down),
  };
}

/**
 * The line halfway between two lanes that run side by side.
 *
 * @param {object} first - a lane
 * @param {object} second - the lane beside it
 * @param {boolean} opposite - whether the second runs the other way
 * @returns {Array<{x: number, y: number}>} the line, in metres (the first lane's length where the two differ in shape)
 */
function between(first, second, opposite) {
  const other = opposite ? second.points.slice().reverse() : second.points;
  if (other.length !== first.points.length) {
    return [];
  }
  return first.points.map((point, index) => ({ x: (point.x + other[index].x) / 2, y: (point.y + other[index].y) / 2 }));
}

/**
 * A line moved sideways, for each of a highway's two centre lines.
 *
 * @param {Array<{x: number, y: number}>} points - the line, in metres
 * @param {number} aside - how far, in metres (negative: the other way)
 * @returns {Array<{x: number, y: number}>} the line
 */
function movedAside(points, aside) {
  return points.map(function (point, index) {
    const from = points[Math.max(0, index - 1)];
    const to = points[Math.min(points.length - 1, index + 1)];
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: point.x - (to.y - from.y) / length * aside, y: point.y + (to.x - from.x) / length * aside };
  });
}

/**
 * Adds a link's lines: its centre line, by its type of road, the lines between its lanes, and a one-way street's arrows.
 *
 * @param {object} paint - the paint so far
 * @param {object} network - the traffic network
 * @param {object} link - the link
 * @returns {void}
 */
function addLinkPaint(paint, network, link) {
  const forward = link.forward.map(id => network.lanes.get(id));
  const backward = link.backward.map(id => network.lanes.get(id));
  for (const lanes of [forward, backward]) {
    for (let index = 1; index < lanes.length; index++) {
      const line = between(lanes[index - 1], lanes[index], false);
      if (line.length) {
        paint.dashed.push(paintLine(line));
      }
    }
  }
  if (backward.length) {
    const centre = between(forward[0], backward[0], true);
    if (centre.length && link.pavements && ROAD_KINDS[link.type] === 2) {
      // a two-tile road's lanes and pavements don't fill its tiles: pave the strip that is left on each side
      const out = (TRAFFIC.tileMetres * 2 - TRAFFIC.pavementWidth) / 2;
      paint.pavements.push(paintLine(movedAside(centre, out)), paintLine(movedAside(centre, -out)));
    }
    if (centre.length && link.type === 'avenue') {
      paint.solid.push(paintLine(centre));
    } else if (centre.length && link.type === 'highway') {
      paint.solid.push(paintLine(movedAside(centre, 0.4)), paintLine(movedAside(centre, -0.4)));
    } else if (centre.length) {
      paint.dashed.push(paintLine(centre));
    }
    return;
  }
  // a one-way street: arrows down each lane
  for (const lane of forward) {
    const count = Math.max(1, Math.round(lane.length / ARROW_EVERY));
    for (let number = 0; number < count; number++) {
      const place = pointAlong(lane, (number + 0.5) / count);
      paint.arrows.push(place);
    }
  }
}

/**
 * The point a share of the way along a lane, and the way the lane goes there.
 *
 * @param {object} lane - the lane
 * @param {number} share - from 0 to 1
 * @returns {{x: number, y: number, dir: string}} the point, in tiles, and 'E', 'W', 'N' or 'S'
 */
function pointAlong(lane, share) {
  let left = lane.length * share;
  const points = lane.points;
  let index = 1;
  let step = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
  while (left > step && index < points.length - 1) {
    left -= step;
    index++;
    step = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  }
  const from = points[index - 1];
  const to = points[index];
  const part = step > 0 ? left / step : 0;
  const across = to.x - from.x;
  const down = to.y - from.y;
  let dir = down > 0 ? 'S' : 'N';
  if (Math.abs(across) >= Math.abs(down)) {
    dir = across > 0 ? 'E' : 'W';
  }
  return { x: (from.x + across * part) / TRAFFIC.tileMetres, y: (from.y + down * part) / TRAFFIC.tileMetres, dir };
}

/**
 * Adds a junction's paint: each approach's stop or give-way line, its zebra crossings, and where each approach's sign
 * stands (on the pavement beside its outer lane).
 *
 * @param {object} paint - the paint so far
 * @param {object} network - the traffic network
 * @param {object} junction - the junction
 * @returns {void}
 */
function addJunctionPaint(paint, network, junction) {
  const control = junction.control ? junction.control.type : 'none';
  if (junction.kind !== 'junction' || control === 'none') {
    return;
  }
  for (const crosswalk of junction.crosswalks) {
    if (crosswalk.marked) {
      paint.crossings.push(paintLine(crosswalk.points));
    }
  }
  for (const arm of junction.arms) {
    if (!arm.inLanes.length) {
      continue;
    }
    const lanes = arm.inLanes.map(id => network.lanes.get(id));
    const movements = arm.inLanes.flatMap(id => junction.outgoing.get(id) || []);
    const givesWay = control === 'priority' && movements.some(id => junction.control.yields[id]);
    if (control === 'priority' && !givesWay) {
      continue;
    }
    const half = TRAFFIC.laneWidth / 2;
    // out along the arm, away from the junction; and to the side the lanes in are on
    const out = arm.out;
    const side = { x: out.y * network.side, y: -out.x * network.side };
    const ends = lanes.map(lane => lane.points[lane.points.length - 1]);
    const inner = ends[0];
    const outer = ends[ends.length - 1];
    const line = paintLine([
      { x: inner.x - side.x * half + out.x * LINE_BACK, y: inner.y - side.y * half + out.y * LINE_BACK },
      { x: outer.x + side.x * half + out.x * LINE_BACK, y: outer.y + side.y * half + out.y * LINE_BACK },
    ]);
    if (givesWay) {
      paint.giveWayLines.push(line);
    } else {
      paint.stopLines.push(line);
    }
    const aside = half + TRAFFIC.pavementWidth / 2;
    paint.approaches.push({
      junction, movements, control,
      x: (outer.x + side.x * aside + out.x * SIGN_BACK) / TRAFFIC.tileMetres,
      y: (outer.y + side.y * aside + out.y * SIGN_BACK) / TRAFFIC.tileMetres,
    });
  }
}

/**
 * All the paint of the town's roads, worked out the first time a network is asked about.
 *
 * @param {object} traffic - the town's traffic engine
 * @returns {{pavements: Array<PaintLine>, dashed: Array<PaintLine>, solid: Array<PaintLine>, stopLines: Array<PaintLine>,
 *   giveWayLines: Array<PaintLine>, crossings: Array<PaintLine>, arrows: Array<{x: number, y: number, dir: string}>,
 *   approaches: Array<Approach>}} the paint, in tiles
 */
export function roadPaint(traffic) {
  const network = traffic.network;
  let paint = paintByNetwork.get(network);
  if (paint) {
    return paint;
  }
  paint = {
    pavements: [], dashed: [], solid: [], stopLines: [], giveWayLines: [], crossings: [], arrows: [], approaches: [],
  };
  for (const edge of traffic.walkGraph.edges.values()) {
    if (edge.kind !== 'crossing') {
      paint.pavements.push(paintLine(edge.points));
    }
  }
  for (const link of network.links.values()) {
    addLinkPaint(paint, network, link);
  }
  for (const junction of network.junctions.values()) {
    addJunctionPaint(paint, network, junction);
  }
  paintByNetwork.set(network, paint);
  return paint;
}

/**
 * What an approach's lights show now: green if any of its movements may go, else amber, else red.
 *
 * @param {Approach} approach - the approach, at a junction with lights
 * @param {number} time - the traffic engine's time, in seconds
 * @returns {string} 'green', 'amber' or 'red'
 */
export function lightNow(approach, time) {
  const plan = approach.junction.control;
  const state = signalState(plan, time);
  const phase = plan.phases[state.phase];
  const inPhase = approach.movements.some(id => phase.protected.includes(id) || phase.permissive.includes(id));
  if (!inPhase) {
    return 'red';
  }
  return state.stage;
}

/**
 * Adds a one-way arrow to the current path: a chevron pointing the way the traffic goes, centred on a point.
 *
 * @param {CanvasRenderingContext2D} context - the canvas
 * @param {number} centreX - in CSS pixels
 * @param {number} centreY - in CSS pixels
 * @param {string} dir - 'E', 'W', 'N' or 'S'
 * @param {number} size - its length, in CSS pixels
 * @returns {void}
 */
export function addOneWayArrow(context, centreX, centreY, dir, size) {
  const step = DIRECTIONS[dir] || DIRECTIONS.E;
  const half = size / 2;
  // along the way it goes, and across it
  const alongX = step.x;
  const alongY = step.y;
  const acrossX = -step.y;
  const acrossY = step.x;
  const tipX = centreX + alongX * half;
  const tipY = centreY + alongY * half;
  const tailX = centreX - alongX * half;
  const tailY = centreY - alongY * half;
  context.moveTo(tailX, tailY);
  context.lineTo(tipX, tipY);
  context.moveTo(tipX - alongX * half * 0.8 + acrossX * half * 0.6, tipY - alongY * half * 0.8 + acrossY * half * 0.6);
  context.lineTo(tipX, tipY);
  context.lineTo(tipX - alongX * half * 0.8 - acrossX * half * 0.6, tipY - alongY * half * 0.8 - acrossY * half * 0.6);
}

/**
 * Draws a junction control's sign, centred on a point: a yield triangle (priority), a red octagon (all-way stop) or a
 * dark box with three lights (signal), the one showing lit and the others dark (none given: all three lit, for a tool).
 *
 * @param {CanvasRenderingContext2D} context - the canvas
 * @param {string} control - 'priority', 'allWayStop' or 'signal'
 * @param {number} centreX - in CSS pixels
 * @param {number} centreY - in CSS pixels
 * @param {number} size - its height, in CSS pixels
 * @param {Object<string, string>} colors - the page's colours (state.js app.colors)
 * @param {string} [light] - the light showing: 'red', 'amber' or 'green'
 * @returns {void}
 */
export function drawJunctionSign(context, control, centreX, centreY, size, colors, light) {
  const half = size / 2;
  context.save();
  context.lineJoin = 'round';
  context.lineWidth = Math.max(1, size * 0.12);
  if (control === 'priority') {
    context.beginPath();
    context.moveTo(centreX - half, centreY - half * 0.8);
    context.lineTo(centreX + half, centreY - half * 0.8);
    context.lineTo(centreX, centreY + half);
    context.closePath();
    context.fillStyle = colors.panel;
    context.strokeStyle = colors.bad;
    context.fill();
    context.stroke();
  } else if (control === 'allWayStop') {
    context.beginPath();
    for (let corner = 0; corner < 8; corner++) {
      const angle = Math.PI / 8 + corner * Math.PI / 4;
      const pointX = centreX + Math.cos(angle) * half;
      const pointY = centreY + Math.sin(angle) * half;
      if (corner === 0) {
        context.moveTo(pointX, pointY);
      } else {
        context.lineTo(pointX, pointY);
      }
    }
    context.closePath();
    context.fillStyle = colors.bad;
    context.strokeStyle = colors.panel;
    context.fill();
    context.stroke();
  } else if (control === 'signal') {
    const width = size * 0.62;
    context.beginPath();
    context.roundRect(centreX - width / 2, centreY - half, width, size, width * 0.3);
    context.fillStyle = colors['map-light-box'];
    context.strokeStyle = colors.panel;
    context.fill();
    context.stroke();
    ['red', 'amber', 'green'].forEach(function (name, index) {
      const lit = !light || light === name;
      context.beginPath();
      context.arc(centreX, centreY - half + size * (index + 0.5) / 3, size * (lit ? 0.15 : 0.08), 0, Math.PI * 2);
      context.globalAlpha = lit ? 1 : 0.35;
      context.fillStyle = colors['map-light-' + name];
      context.fill();
    });
  }
  context.restore();
}
