// canvas-kit.js: Drawing pieces the map and the graph share: emoji, a good's icon in a badge (round for goods, a
// diamond for services) marked by its quality, and a quality's mark in a small pill.

import { GOODS, isService } from '../engine/index.js';
import { app } from './state.js';
import { qualityMarkOf } from './format.js';

/**
 * How each quality is drawn: Poor is faded with a dashed red rim; Standard plain; Good a green rim; Enhanced a double
 * purple rim. color names a colour token.
 */
export const QUALITY_STYLE = {
  poor: { color: 'bad', width: 1.8, dash: [2.5, 2], fade: 0.55 },
  standard: { color: 'line', width: 1.8, dash: [], fade: 1 },
  good: { color: 'good', width: 2.4, dash: [], fade: 1 },
  enhanced: { color: 'best', width: 2.4, dash: [], fade: 1, double: true },
};

export const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
export const BODY_FONT = '"Atkinson Hyperlegible", system-ui, -apple-system, "Segoe UI", sans-serif';

/**
 * Draws an emoji centred on a point.
 *
 * @param {CanvasRenderingContext2D} context - where to draw
 * @param {string} emoji - the emoji
 * @param {number} x - centre, in pixels
 * @param {number} y - centre, in pixels
 * @param {number} size - font size, in pixels
 * @returns {void}
 */
export function drawEmoji(context, emoji, x, y, size) {
  context.font = `${size}px ${EMOJI_FONT}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(emoji, x, y + size * 0.06);
}

/**
 * Draws a quality's mark ("−", "+", "++") in a small pill, centred on a point, in the quality's colour.
 *
 * @param {CanvasRenderingContext2D} context - where to draw
 * @param {string} quality - the quality's key
 * @param {number} x - centre, in pixels
 * @param {number} y - centre, in pixels
 * @param {number} size - font size, in pixels
 * @returns {void}
 */
export function drawQualityMark(context, quality, x, y, size) {
  const mark = qualityMarkOf(quality);
  if (!mark) {
    return;
  }
  const style = QUALITY_STYLE[quality] || QUALITY_STYLE.standard;
  context.font = `700 ${size}px ${BODY_FONT}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const width = context.measureText(mark).width + size * 0.5;
  context.fillStyle = app.colors.panel;
  context.beginPath();
  context.roundRect(x - width / 2, y - size * 0.55, width, size * 1.1, size * 0.3);
  context.fill();
  context.strokeStyle = app.colors[style.color];
  context.lineWidth = 1;
  context.stroke();
  context.fillStyle = app.colors[style.color];
  context.fillText(mark, x, y + size * 0.05);
}

// a diamond reaches this much further from its centre than a circle of the same radius, so the two look the same size
const DIAMOND_REACH = 1.22;

/**
 * Adds a badge's outline to the current path: a circle for goods, a diamond (a square stood on its corner) for a
 * service.
 *
 * @param {CanvasRenderingContext2D} context - where to draw
 * @param {number} x - centre, in pixels
 * @param {number} y - centre, in pixels
 * @param {number} radius - the circle's radius, in pixels (a diamond reaches a little further)
 * @param {boolean} diamond - true for a diamond
 * @returns {void}
 */
function badgeOutline(context, x, y, radius, diamond) {
  if (!diamond) {
    context.arc(x, y, radius, 0, Math.PI * 2);
    return;
  }
  const reach = radius * DIAMOND_REACH;
  context.moveTo(x, y - reach);
  context.lineTo(x + reach, y);
  context.lineTo(x, y + reach);
  context.lineTo(x - reach, y);
  context.closePath();
}

/**
 * Draws a good's icon in a badge: round for goods, a diamond for a service (power, water, meals, coffee: used when
 * bought, never stored or carried). The badge is marked by quality: Poor faded with a dashed red rim and a "−"; Standard
 * plain; Good a green rim and "+"; Enhanced a double purple rim and "++". Goods without a quality are drawn plain.
 *
 * @param {CanvasRenderingContext2D} context - where to draw
 * @param {number} x - centre, in pixels
 * @param {number} y - centre, in pixels
 * @param {number} radius - the badge's radius, in pixels
 * @param {string} good - the good's key, e.g. 'meals'
 * @param {string|null} quality - its quality
 * @param {number} size - the icon's font size, in pixels
 * @returns {void}
 */
export function drawGoodBadge(context, x, y, radius, good, quality, size) {
  const style = QUALITY_STYLE[quality] || QUALITY_STYLE.standard;
  const diamond = isService(good);
  const alpha = context.globalAlpha;
  context.fillStyle = app.colors.panel;
  context.beginPath();
  badgeOutline(context, x, y, radius, diamond);
  context.fill();
  context.strokeStyle = app.colors[style.color];
  context.lineWidth = style.width;
  context.setLineDash(style.dash);
  context.beginPath();
  badgeOutline(context, x, y, radius, diamond);
  context.stroke();
  context.setLineDash([]);
  if (style.double) {
    context.lineWidth = 1.4;
    context.beginPath();
    badgeOutline(context, x, y, radius + 3, diamond);
    context.stroke();
  }
  context.globalAlpha = alpha * style.fade;
  drawEmoji(context, GOODS[good].icon, x, y, size);
  context.globalAlpha = alpha;
  const mark = qualityMarkOf(quality);
  if (mark) {
    const fontSize = Math.round(size * 0.95);
    let lift = 0;
    if (style.double) {
      lift = 3;
    }
    let top = radius;
    if (diamond) {
      top = radius * DIAMOND_REACH;
    }
    const markY = y - top - lift - fontSize * 0.15;
    context.font = `700 ${fontSize}px ${BODY_FONT}`;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    const width = context.measureText(mark).width + 4;
    context.fillStyle = app.colors.panel;
    context.beginPath();
    context.roundRect(x - width / 2, markY - fontSize * 0.78, width, fontSize * 0.9, 3);
    context.fill();
    context.fillStyle = app.colors[style.color];
    context.fillText(mark, x, markY);
  }
}
