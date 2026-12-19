// state.js: What the page's modules share: the town being simulated, what is selected, the speed, the moment of the
// street day being drawn, who the map follows, which tab is showing and the colours read from the page's CSS tokens.
// Every module reads app.town rather than keeping its own copy, so starting over swaps the town everywhere at once.

/** The Very fast speed: the economy alone, as fast as it can, with the streets paused. */
export const VERY_FAST = 'veryFast';

export const app = {
  /** @type {Town|null} the simulation state */
  town: null,
  /** @type {object|null} the selected node: a business, home, household, person or the outside world */
  selected: null,
  /** whether the town is running */
  playing: true,
  /** how fast the town runs: a multiple of the standard speed (0.5, 1 or 3: street minutes a real second, times
   * time.streetMinutesPerSecond), or VERY_FAST */
  speed: 1,
  /** the moment of the street day being drawn, in street minutes since the town began: the street clock plus the
   * fraction of a minute the loop owes it, so movers glide between whole-minute steps */
  streetTime: 0,
  /** @type {string|null} the id of the person the map keeps centred, or null */
  following: null,
  /** the frame rate, averaged over about the last second (the debug tool shows it) */
  fps: 0,
  /** the average time each frame spent running the town and drawing, in milliseconds, over the same second */
  frameWorkMs: 0,
  /** 'map', 'graph', 'recipes' or 'town' */
  view: 'map',
  /** the tab showing in the inspector card, by kind of card ('business', 'household', 'home', 'person'), so the next
   * card of the same kind opens on the same tab; kept while the page is open */
  inspectorTabs: {},
  /** colours from the CSS tokens on :root, by token name without the leading -- */
  colors: {},
  /** whether the reader asked for less motion (no moving goods then) */
  reduceMotion: false,
  /** whether build mode is open (build-mode.js): the street clock and the reviews are paused while it is */
  buildMode: false,
  /** whether the player has changed this town (zoned, built, set the tax) or loaded it from a save: a new game asks
   * first */
  townTouched: false,
};

// every token the canvases draw with
const COLOR_TOKENS = [
  'paper', 'grid', 'ink', 'text', 'muted', 'panel', 'line', 'bad', 'good', 'warn', 'best',
  'c-wages', 'c-spend', 'c-rent', 'c-fees', 'c-exports', 'c-leak', 'c-dividends', 'c-supplies', 'c-move',
  'map-land', 'map-land-alt', 'map-road', 'map-road-edge', 'map-road-line', 'map-water', 'map-water-edge', 'map-forest',
  'map-tree', 'map-field', 'map-field-alt', 'map-building', 'map-building-edge', 'map-home', 'map-home-edge', 'map-label',
  'map-label-halo', 'map-select', 'map-rural-yard', 'map-night',
  'person-towork', 'person-working', 'person-lunch', 'person-shopping', 'person-walking', 'person-home', 'person-edge',
  'zone-residential', 'zone-commercial', 'zone-industrial', 'zone-agricultural',
  'grid-1', 'grid-2', 'grid-3', 'grid-4', 'grid-5', 'grid-6', 'map-pylon',
];

/**
 * Whether the streets are running: false at the Very fast speed, when the economy runs alone and nobody moves.
 *
 * @returns {boolean} true at ½×, 1× and 3×
 */
export function streetsRunning() {
  return app.speed !== VERY_FAST;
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
