// sparkline.js: A small inline trend line, as SVG markup (stage 3b's price trends): a line for one series of numbers
// (gaps where a value is missing), a faint band behind it between two other series (such as the import and export
// prices), and a dot on the latest value. Every series shares one scale, from the lowest to the highest value shown.
// Colours come from the page's tokens through the classes .spark-line, .spark-band, .spark-dot and .spark-alt.

// the trend line's size, in pixels, unless asked otherwise
const SPARK_WIDTH = 96;
const SPARK_HEIGHT = 22;
// room kept at the top and bottom, so the line and its dot aren't cut off
const SPARK_PAD = 3;

/**
 * Escapes text for an SVG title.
 *
 * @param {string} text - the text
 * @returns {string} the text, safe inside markup
 */
function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Whether a value is a number to draw.
 *
 * @param {*} value - the value
 * @returns {boolean} true for a finite number
 */
function isValue(value) {
  return typeof value === 'number' && isFinite(value);
}

/**
 * A small trend line as SVG markup.
 *
 * @param {object} options - what to draw
 * @param {Array<number|null>} options.line - the line's values, oldest first (null where there is none)
 * @param {Array<number|null>} [options.bandHigh] - the band's upper edge, one value for each of the line's
 * @param {Array<number|null>} [options.bandLow] - the band's lower edge, one value for each of the line's
 * @param {boolean} [options.alternate] - draw the line in the muted, dashed style (it stands in for a missing series)
 * @param {string} [options.title] - the tooltip, in plain words
 * @param {number} [options.width] - pixels across
 * @param {number} [options.height] - pixels down
 * @returns {string} the SVG, or '' when there are fewer than two values in all
 */
export function sparklineSvg(options) {
  const width = options.width || SPARK_WIDTH;
  const height = options.height || SPARK_HEIGHT;
  const line = options.line;
  const bandHigh = options.bandHigh || [];
  const bandLow = options.bandLow || [];
  const count = line.length;
  if (count < 2) {
    return '';
  }
  const shown = line.concat(bandHigh, bandLow).filter(isValue);
  if (!shown.length) {
    return '';
  }
  let low = Math.min(...shown);
  let high = Math.max(...shown);
  if (high - low < 0.0001) {
    high = high + 1;
    low = low - 1;
  }

  /**
   * Where a point goes across.
   *
   * @param {number} index - its day, counted from the oldest
   * @returns {number} pixels from the left
   */
  function xOf(index) {
    return index / (count - 1) * width;
  }

  /**
   * Where a value goes down.
   *
   * @param {number} value - the value
   * @returns {number} pixels from the top
   */
  function yOf(value) {
    return SPARK_PAD + (high - value) / (high - low) * (height - SPARK_PAD * 2);
  }

  let parts = '';
  // the band: one polygon for each run of days that have both edges
  let run = [];
  for (let index = 0; index <= count; index++) {
    const hasBoth = index < count && isValue(bandHigh[index]) && isValue(bandLow[index]);
    if (hasBoth) {
      run.push(index);
      continue;
    }
    if (run.length > 1) {
      const upper = run.map(day => `${xOf(day).toFixed(1)},${yOf(bandHigh[day]).toFixed(1)}`);
      const lower = run.slice().reverse().map(day => `${xOf(day).toFixed(1)},${yOf(bandLow[day]).toFixed(1)}`);
      parts += `<polygon class="spark-band" points="${upper.concat(lower).join(' ')}"/>`;
    }
    run = [];
  }
  // the line: one polyline for each run of days with a value
  let lineClass = 'spark-line';
  if (options.alternate) {
    lineClass = 'spark-alt';
  }
  let points = [];
  let lastIndex = -1;
  for (let index = 0; index <= count; index++) {
    if (index < count && isValue(line[index])) {
      points.push(`${xOf(index).toFixed(1)},${yOf(line[index]).toFixed(1)}`);
      lastIndex = index;
      continue;
    }
    if (points.length > 1) {
      parts += `<polyline class="${lineClass}" points="${points.join(' ')}"/>`;
    }
    points = [];
  }
  if (lastIndex >= 0) {
    const dotX = Math.min(width - 2, Math.max(2, xOf(lastIndex)));
    parts += `<circle class="spark-dot" cx="${dotX.toFixed(1)}" cy="${yOf(line[lastIndex]).toFixed(1)}" r="2"/>`;
  }
  let title = '';
  if (options.title) {
    title = `<title>${escapeText(options.title)}</title>`;
  }
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">${title}${parts}</svg>`;
}
