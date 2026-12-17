import { SETTINGS } from '../engine/index.js';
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
  /** how fast the clock runs: a multiple of the standard speed (1, 4, 16 or 60), or 'fast' (whole days, as many as
   * each frame has time for) */
  speed: 1,
  /** 'map', 'graph', 'prices', 'numbers' or 'how' */
  view: 'map',
  /** the tab showing in the inspector card, by kind of card ('business', 'household', 'home'), so the next card of the
   * same kind opens on the same tab; kept while the page is open */
  inspectorTabs: {},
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
  'person-towork', 'person-working', 'person-lunch', 'person-shopping', 'person-walking', 'person-home', 'person-edge',
];

/** Game minutes a real second at the standard speed (3 = a game day in 8 real minutes). */
// game minutes per real second at 1× (settings: traffic.standardMinutesPerSecond)
export const STANDARD_MINUTES_A_SECOND = SETTINGS.traffic.standardMinutesPerSecond;

/** Roughly how many game days a real second "fast" runs, for deciding how many moving goods to show. */
const FAST_DAYS_A_SECOND = 30;

/**
 * How many game days pass in a real second at the chosen speed.
 *
 * @returns {number} days a second (1/120 at the standard speed)
 */
export function daysPerSecond() {
  if (app.speed === 'fast') {
    return FAST_DAYS_A_SECOND;
  }
  return STANDARD_MINUTES_A_SECOND * app.speed / 1440;
}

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
