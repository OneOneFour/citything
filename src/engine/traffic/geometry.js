// geometry.js: Plain 2D geometry for the traffic engine, in metres: lines made of points (polylines), their lengths,
// a point a distance along one, a line offset to one side, a curve through a junction, and how close two lines come.
// Coordinates follow the map: x to the right, y down.

/**
 * A point.
 *
 * @typedef {object} Point
 * @property {number} x - metres to the right
 * @property {number} y - metres down
 */

/**
 * The distance between two points.
 *
 * @param {Point} a - one point
 * @param {Point} b - the other
 * @returns {number} metres
 */
export function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * The unit vector from one point towards another ({x: 1, y: 0} if they are the same point).
 *
 * @param {Point} from - the start
 * @param {Point} to - the end
 * @returns {Point} a vector of length 1
 */
export function direction(from, to) {
  const length = distance(from, to);
  if (length < 1e-9) {
    return { x: 1, y: 0 };
  }
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

/**
 * The running length along a polyline at each of its points (0 at the first).
 *
 * @param {Array<Point>} points - the line
 * @returns {Array<number>} metres from the start to each point
 */
export function cumulativeLengths(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  }
  return lengths;
}

/**
 * The point a distance along a polyline, and the direction of travel there. A distance beyond either end is clamped.
 *
 * @param {Array<Point>} points - the line
 * @param {Array<number>} lengths - its cumulative lengths (cumulativeLengths)
 * @param {number} along - metres from the start
 * @returns {{x: number, y: number, dx: number, dy: number}} the point and the unit direction there
 */
export function pointAlong(points, lengths, along) {
  const total = lengths[lengths.length - 1];
  const clamped = Math.max(0, Math.min(total, along));
  let segment = 1;
  while (segment < points.length - 1 && lengths[segment] < clamped) {
    segment++;
  }
  const start = points[segment - 1];
  const end = points[segment];
  const segmentLength = lengths[segment] - lengths[segment - 1];
  let share = 0;
  if (segmentLength > 1e-9) {
    share = (clamped - lengths[segment - 1]) / segmentLength;
  }
  const heading = direction(start, end);
  return {
    x: start.x + (end.x - start.x) * share,
    y: start.y + (end.y - start.y) * share,
    dx: heading.x,
    dy: heading.y,
  };
}

/**
 * The place on a line nearest a point: how far along the line it is, and how far from the point.
 *
 * @param {Array<Point>} points - the line
 * @param {Array<number>} lengths - its cumulative lengths (cumulativeLengths)
 * @param {Point} point - the point
 * @returns {{along: number, distance: number}} metres along the line, and metres from the point
 */
export function nearestAlong(points, lengths, point) {
  let best = { along: 0, distance: Infinity };
  for (let segment = 1; segment < points.length; segment++) {
    const start = points[segment - 1];
    const end = points[segment];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const squared = dx * dx + dy * dy;
    let share = 0;
    if (squared > 1e-12) {
      share = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared));
    }
    const x = start.x + dx * share;
    const y = start.y + dy * share;
    const away = Math.hypot(point.x - x, point.y - y);
    if (away < best.distance - 1e-9) {
      best = { along: lengths[segment - 1] + share * Math.sqrt(squared), distance: away };
    }
  }
  return best;
}

/**
 * The right-hand normal of a direction of travel (on the map, where y points down): east's right is south.
 *
 * @param {Point} heading - a unit direction
 * @returns {Point} the unit vector to its right
 */
export function rightOf(heading) {
  return { x: -heading.y, y: heading.x };
}

/**
 * A polyline moved sideways by a fixed amount: positive to the right of the direction of travel, negative to the left.
 * At each bend the two offset segments are joined where they meet (a mitre).
 *
 * @param {Array<Point>} points - the line, at least two points
 * @param {number} offset - metres to the right (negative: to the left)
 * @returns {Array<Point>} the offset line, with as many points
 */
export function offsetLine(points, offset) {
  const result = [];
  for (let i = 0; i < points.length; i++) {
    let before = null;
    let after = null;
    if (i > 0) {
      before = rightOf(direction(points[i - 1], points[i]));
    }
    if (i < points.length - 1) {
      after = rightOf(direction(points[i], points[i + 1]));
    }
    let normal = before || after;
    let scale = 1;
    if (before && after) {
      const sumX = before.x + after.x;
      const sumY = before.y + after.y;
      const sumLength = Math.hypot(sumX, sumY);
      if (sumLength > 1e-6) {
        normal = { x: sumX / sumLength, y: sumY / sumLength };
        // the mitre: the corner point sits further out than the offset, by 1 / cos(half the bend)
        const cosine = normal.x * after.x + normal.y * after.y;
        scale = 1 / Math.max(0.2, cosine);
      }
    }
    result.push({ x: points[i].x + normal.x * offset * scale, y: points[i].y + normal.y * offset * scale });
  }
  return result;
}

/**
 * The part of a polyline between two distances along it.
 *
 * @param {Array<Point>} points - the line
 * @param {number} from - metres from its start where the part begins
 * @param {number} to - metres from its start where the part ends (more than from)
 * @returns {Array<Point>} the part, its ends cut where they fall
 */
export function slice(points, from, to) {
  const lengths = cumulativeLengths(points);
  const first = pointAlong(points, lengths, from);
  const last = pointAlong(points, lengths, to);
  const result = [{ x: first.x, y: first.y }];
  for (let i = 1; i < points.length - 1; i++) {
    if (lengths[i] > from && lengths[i] < to) {
      result.push({ x: points[i].x, y: points[i].y });
    }
  }
  result.push({ x: last.x, y: last.y });
  return result;
}

/**
 * A smooth curve from the end of one lane to the start of another, through a junction: a cubic Bézier curve leaving
 * along the first lane's direction and arriving along the second's, cut into short straight pieces. Nearly straight
 * movements are a straight line.
 *
 * @param {Point} start - where the curve starts
 * @param {Point} startHeading - the unit direction it leaves in
 * @param {Point} end - where it ends
 * @param {Point} endHeading - the unit direction it arrives in
 * @param {boolean} uTurn - true for a turn back the way it came (the curve bulges forward to make room)
 * @param {object} settings - traffic.jsonc junctions: curveReachShare, uTurnCurveReachShare, uTurnCurveExtraMetres and
 *   curvePieces
 * @returns {Array<Point>} the curve as a polyline
 */
export function junctionCurve(start, startHeading, end, endHeading, uTurn, settings) {
  const chord = distance(start, end);
  const alongChord = direction(start, end);
  const aligned = startHeading.x * endHeading.x + startHeading.y * endHeading.y;
  const onLine = startHeading.x * alongChord.x + startHeading.y * alongChord.y;
  if (!uTurn && aligned > 0.999 && onLine > 0.999) {
    return [{ x: start.x, y: start.y }, { x: end.x, y: end.y }];
  }
  let reach = chord * settings.curveReachShare;
  if (uTurn) {
    reach = chord * settings.uTurnCurveReachShare + settings.uTurnCurveExtraMetres;
  }
  const control1 = { x: start.x + startHeading.x * reach, y: start.y + startHeading.y * reach };
  const control2 = { x: end.x - endHeading.x * reach, y: end.y - endHeading.y * reach };
  const pieces = settings.curvePieces;
  const points = [];
  for (let i = 0; i <= pieces; i++) {
    const t = i / pieces;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    points.push({
      x: a * start.x + b * control1.x + c * control2.x + d * end.x,
      y: a * start.y + b * control1.y + c * control2.y + d * end.y,
    });
  }
  return points;
}

/**
 * The shortest distance from a point to a line segment.
 *
 * @param {Point} point - the point
 * @param {Point} a - one end of the segment
 * @param {Point} b - the other end
 * @returns {number} metres
 */
function pointToSegment(point, a, b) {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const lengthSquared = abX * abX + abY * abY;
  let t = 0;
  if (lengthSquared > 1e-12) {
    t = ((point.x - a.x) * abX + (point.y - a.y) * abY) / lengthSquared;
    t = Math.max(0, Math.min(1, t));
  }
  return Math.hypot(point.x - (a.x + abX * t), point.y - (a.y + abY * t));
}

/**
 * Which side of the line a→b a point is on: positive on one side, negative on the other, 0 on the line.
 *
 * @param {Point} a - one end of the line
 * @param {Point} b - the other end
 * @param {Point} point - the point
 * @returns {number} the sign of the turn a→b→point
 */
function sideOf(a, b, point) {
  return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
}

/**
 * The shortest distance between two line segments (0 if they cross).
 *
 * @param {Point} a1 - the first segment's start
 * @param {Point} a2 - its end
 * @param {Point} b1 - the second segment's start
 * @param {Point} b2 - its end
 * @returns {number} metres
 */
export function segmentDistance(a1, a2, b1, b2) {
  const side1 = sideOf(a1, a2, b1);
  const side2 = sideOf(a1, a2, b2);
  const side3 = sideOf(b1, b2, a1);
  const side4 = sideOf(b1, b2, a2);
  const crosses = ((side1 > 0 && side2 < 0) || (side1 < 0 && side2 > 0)) && ((side3 > 0 && side4 < 0) || (side3 < 0 && side4 > 0));
  if (crosses) {
    return 0;
  }
  return Math.min(
    pointToSegment(a1, b1, b2),
    pointToSegment(a2, b1, b2),
    pointToSegment(b1, a1, a2),
    pointToSegment(b2, a1, a2),
  );
}

/**
 * The shortest distance between two polylines (0 if they cross).
 *
 * @param {Array<Point>} first - one line
 * @param {Array<Point>} second - the other
 * @returns {number} metres
 */
export function lineDistance(first, second) {
  let closest = Infinity;
  for (let i = 1; i < first.length; i++) {
    for (let j = 1; j < second.length; j++) {
      const gap = segmentDistance(first[i - 1], first[i], second[j - 1], second[j]);
      if (gap < closest) {
        closest = gap;
      }
    }
  }
  return closest;
}
