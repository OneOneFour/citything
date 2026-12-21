// road-marks.js: The marks the map draws on its roads (stage 5): a dashed centre line along streets; an avenue or a
// highway (two tiles wide: road-kinds.js) as ONE wide road, its centre line on the seam between its two tiles (a solid
// line for an avenue, a double one for a highway) with no rungs across it; an arrow on each one-way tile, the way the
// traffic goes; and a small sign at a junction with a control set: a yield triangle (priority), a stop sign (all-way
// stop) or a set of lights. Worked out in tiles here; map.js turns them into pixels and draws them, the same for the
// town's roads and the draft's ghosts.

import { DIRECTIONS, roadKindAt, tileAt } from '../engine/index.js';

/**
 * Where a road tile's centre line runs through, in tiles: its centre, or for the two tiles of an avenue or highway the
 * middle of the seam between them (so both tiles' lines are one line down the middle of the wide road).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {{x: number, y: number, wide: (string|null), lead: string}} the point, the wide road's type (null for a
 *   street or one-way street), and the "x,y" of the wide road's lead tile (the tile's own for anything else)
 */
export function linePoint(map, x, y) {
  const kind = roadKindAt(map, x, y);
  const own = x + ',' + y;
  if (kind && kind.axis === 'x') {
    return { x: x + 0.5, y: y + 1, wide: kind.type, lead: own };
  }
  if (kind && kind.axis === 'y') {
    return { x: x + 1, y: y + 0.5, wide: kind.type, lead: own };
  }
  if (kind && kind.lead) {
    const [leadX, leadY] = kind.lead.split(',').map(Number);
    const leadKind = roadKindAt(map, leadX, leadY);
    if (leadKind && leadKind.axis === 'x') {
      return { x: x + 0.5, y, wide: kind.type, lead: kind.lead };
    }
    if (leadKind && leadKind.axis === 'y') {
      return { x, y: y + 0.5, wide: kind.type, lead: kind.lead };
    }
  }
  return { x: x + 0.5, y: y + 0.5, wide: null, lead: own };
}

/**
 * The lines and arrows to draw on the roads in a range of tiles: dashed centre lines (streets, and where a street meets
 * a wide road), the medians of avenues and highways, and an arrow on each one-way tile.
 *
 * @param {Town} town - the simulation state
 * @param {{left: number, top: number, right: number, bottom: number}} range - the tiles in view
 * @returns {{dashed: Array<Array<number>>, avenue: Array<Array<number>>, highway: Array<Array<number>>,
 *   arrows: Array<{x: number, y: number, dir: string}>}} segments as [x1, y1, x2, y2] in tiles, and arrows at tile
 *   centres
 */
export function roadMarks(town, range) {
  const map = town.map;
  const marks = { dashed: [], avenue: [], highway: [], arrows: [] };
  for (let y = range.top; y <= range.bottom; y++) {
    for (let x = range.left; x <= range.right; x++) {
      if (tileAt(town, x, y) !== 'road') {
        continue;
      }
      const here = linePoint(map, x, y);
      const kind = roadKindAt(map, x, y);
      if (kind && kind.type === 'oneWay') {
        marks.arrows.push({ x: x + 0.5, y: y + 0.5, dir: kind.dir });
      }
      for (const step of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
        const nextX = x + step.x;
        const nextY = y + step.y;
        if (tileAt(town, nextX, nextY) !== 'road') {
          continue;
        }
        const next = linePoint(map, nextX, nextY);
        if (here.wide && next.wide && here.lead === next.lead) {
          // across one wide road, between its two tiles: no rung
          continue;
        }
        const isPartner = Boolean(kind && kind.lead);
        if (here.wide && next.wide && here.wide === next.wide) {
          // along a wide road: its lead tiles draw its median (its partner tiles' would be the same line)
          if (!isPartner) {
            marks[here.wide].push([here.x, here.y, next.x, next.y]);
          }
          continue;
        }
        if (here.wide && next.wide && isPartner) {
          continue;
        }
        marks.dashed.push([here.x, here.y, next.x, next.y]);
      }
    }
  }
  return marks;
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
 * dark box with three lights (signal).
 *
 * @param {CanvasRenderingContext2D} context - the canvas
 * @param {string} control - 'priority', 'allWayStop' or 'signal'
 * @param {number} centreX - in CSS pixels
 * @param {number} centreY - in CSS pixels
 * @param {number} size - its height, in CSS pixels
 * @param {Object<string, string>} colors - the page's colours (state.js app.colors)
 * @returns {void}
 */
export function drawJunctionSign(context, control, centreX, centreY, size, colors) {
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
    context.fillStyle = colors.ink;
    context.strokeStyle = colors.panel;
    context.fill();
    context.stroke();
    const lights = [colors.bad, colors.warn, colors.good];
    lights.forEach(function (color, index) {
      context.beginPath();
      context.arc(centreX, centreY - half + size * (index + 0.5) / 3, size * 0.11, 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
    });
  }
  context.restore();
}
