// state.js: What the page's modules share: the town being simulated, what is selected, the clock, which tab is showing
// and the colours read from the page's CSS tokens. Every module reads app.town rather than keeping its own copy, so
// starting over swaps the town everywhere at once.

export const app = {
  /** @type {Town|null} the simulation state */
  town: null,
  /** @type {object|null} the selected node: a business, home, household or the outside world */
  selected: null,
  /** whether the clock is running */
  playing: true,
  /** days per second */
  speed: 1,
  /** 'map', 'graph', 'prices', 'numbers' or 'how' */
  view: 'map',
  /** colours from the CSS tokens on :root, by token name without the leading -- */
  colors: {},
  /** whether the reader asked for less motion (no moving goods then) */
  reduceMotion: false,
};

// every token the canvases draw with
const COLOR_TOKENS = [
  'paper', 'grid', 'ink', 'text', 'muted', 'panel', 'line', 'bad', 'good', 'warn', 'best',
  'c-wages', 'c-spend', 'c-rent', 'c-fees', 'c-exports', 'c-leak', 'c-dividends', 'c-supplies', 'c-move',
  'map-land', 'map-land-alt', 'map-road', 'map-road-edge', 'map-road-line', 'map-water', 'map-water-edge', 'map-forest',
  'map-tree', 'map-field', 'map-field-alt', 'map-building', 'map-building-edge', 'map-home', 'map-home-edge', 'map-label',
  'map-label-halo', 'map-select', 'map-rural-yard',
];

/**
 * Reads the colours from the CSS tokens on :root into app.colors (again whenever light or dark mode changes).
 *
 * @returns {void}
 */
export function readColors() {
  const style = getComputedStyle(document.documentElement);
  for (const token of COLOR_TOKENS) {
    app.colors[token] = style.getPropertyValue('--' + token).trim();
  }
}
