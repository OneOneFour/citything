// main.js: The page's entry point (build.js bundles from here). Opens the town (the automatic save if the browser
// has one, saving.js; otherwise the default starting town, the empty map), wires the views to the selection, and runs
// the loop. Each frame the street clock is owed the real time since the last frame × the speed ×
// time.streetMinutesPerSecond street minutes, and advanceStreet runs them, fractions included (the traffic engine steps
// in its fixed steps, and the economy's share of reviews runs as each whole minute ends), so vehicles and walkers move
// smoothly. At 1× a street minute
// passes each real second: a day takes 24 real minutes and the town takes stock (a check-in, 360 street minutes) every
// 6; at 2×, a day in 12 minutes; at 3×, in 8; at 5×, in 4.8 (settings.jsonc time.speeds: every speed runs the
// streets). While a project is being drafted
// (build-mode.js) nothing runs: the street clock and the reviews wait until it closes. The active view draws every
// frame, and the numbers, card, panels, overlay, alerts and the automatic save's count of check-ins refresh four
// times a second.

import {
  STARTING_TOWNS, SETTINGS, advanceStreet, createTown, households, streetDayOf, streetNow, streetOf, trucksToday,
} from '../engine/index.js';
import { app, readColors } from './state.js';
import { onSelect, selectNode } from './selection.js';
import {
  anchorRect, cameraVersion, drawMap, frameVillage, initMap, isFramed, panToNode, resetMapView, updateMap, zoomBy,
} from './map.js';
import { drawGraph, graphAnchorRect, graphVersion, initGraph, resetGraph, spawnGraphGood, updateGraph } from './graph.js';
import { initCard, isBottomSheet, positionCard, refreshCard, showCard } from './card.js';
import {
  chosenTown, closeFlyout, initControls, renderClock, renderDebugTool, renderStats, showChosenTown, showView,
  syncFind, updateButtons,
} from './controls.js';
import { initRecipeBook, renderChart, renderLog, renderRecipes, renderTownPrices } from './panels.js';
import { isSelectable } from './relations.js';
import { initBuildMode, renderHint, resetBuildMode } from './build-mode.js';
import { initBudgetPage, renderBudgetPage } from './budget-page.js';
import { initOverlays, refreshOverlay } from './overlays.js';
import { initWantsPanel, renderWantsPanel } from './wants-panel.js';
import { initWorkPages, renderWorkPages } from './work-page.js';
import { initAlerts, renderAlerts, showNotice } from './alerts.js';
import { refreshStatus } from './status-view.js';
import { autosaveNow, checkAutosave, continueSavedTown, initSaving, townStarted } from './saving.js';
import { clockText } from './street-view.js';
import { initLab, labViewChanged } from './lab.js';

// how often the numbers, the card and the panels refresh, in seconds
const REFRESH_SECONDS = 0.25;
// the frame rate is averaged over this many seconds
const FPS_SECONDS = 1;

export const loop = {
  last: 0,
  sinceRefresh: 0,
  seenCamera: -1,
  seenGraph: -1,
  seenNodes: -1,
  // street minutes owed to the street clock: real time × the speed × time.streetMinutesPerSecond, run as whole minutes

  // the street time drawn last frame, so trucks that set off since can send a moving good along the graph
  lastDrawnTime: 0,
  // the frame rate: frames and work time since the last reading, and when it began
  fpsFrames: 0,
  fpsWorkMs: 0,
  fpsSince: 0,
};

/**
 * Whether the view is the map or the graph (the workspace, where the card floats).
 *
 * @returns {boolean} true on the map or the graph
 */
function inWorkspace() {
  return app.view === 'map' || app.view === 'graph';
}

/**
 * Starts over with a new town (the one chosen in the town picker), a new random seed and nothing selected, and makes
 * it the automatic save (the town it replaces was asked about first: controls.js).
 *
 * @returns {void}
 */
export function startOver() {
  openNewTown();
  autosaveNow();
}

/**
 * Opens a new town (the one chosen in the town picker) with a new random seed.
 *
 * @returns {void}
 */
function openNewTown() {
  useTown(createTown(Math.floor(Math.random() * 1e6), chosenTown()));
}

/**
 * Whether a town is in progress, so a new game asks first: the player has changed something (zones, roads, the tax),
 * it was loaded from a save, or people live in it.
 *
 * @returns {boolean} true if starting again would lose something
 */
function townInProgress() {
  return app.townTouched || households(app.town).length > 0;
}

/**
 * Notes that the player changed the town (zoned, built, set the tax), then refreshes.
 *
 * @returns {void}
 */
function playerActed() {
  app.townTouched = true;
  refreshPanels();
}

/**
 * The starting town a town was made from, by its key in config/town.jsonc, or null for a town made some other way.
 *
 * @param {Town} town - the town
 * @returns {string|null} the key
 */
function startingTownKey(town) {
  for (const key of Object.keys(STARTING_TOWNS.towns)) {
    if (STARTING_TOWNS.towns[key] === town.town) {
      return key;
    }
  }
  return null;
}

/**
 * A loaded town (from a file or the automatic save) takes the page: its day and time are where they were saved.
 *
 * @param {Town} town - the loaded town
 * @returns {void}
 */
function useLoadedTown(town) {
  useTown(town);
  app.townTouched = true;
  showChosenTown(startingTownKey(town));
}

/**
 * A town loaded from a file the player chose takes the page, and becomes the automatic save.
 *
 * @param {Town} town - the loaded town
 * @param {string} fileName - the file's name
 * @returns {void}
 */
function onFileLoaded(town, fileName) {
  useLoadedTown(town);
  autosaveNow();
  const minute = streetOf(town).minute;
  showNotice(`Loaded ${fileName}: day ${streetDayOf(minute) + 1}, ${clockText(minute)}.`);
}

/**
 * Makes a town the one on the page (a new one has its clock at 06:00 of day 1, and the starting town's workers already
 * have their commutes in the trip table; a loaded one carries on where it was saved), and resets the views, the
 * selection and the following.
 *
 * @param {Town} town - the new town
 * @returns {void}
 */
function useTown(town) {
  app.town = town;
  app.townTouched = false;

  app.streetTime = streetOf(app.town).minute;
  loop.lastDrawnTime = app.streetTime;
  app.following = null;
  resetBuildMode();
  resetMapView();
  resetGraph();
  selectNode(null);
  syncFind();
  townStarted();
  refreshPanels();
}

/**
 * What the card sits next to: the selected node on the map or the graph, whichever is showing.
 *
 * @param {object} node - the selected node
 * @returns {object|null} its rectangle on the screen, in client pixels
 */
function cardAnchor(node) {
  if (app.view === 'graph') {
    return graphAnchorRect(node);
  }
  return anchorRect(node);
}

/**
 * The rectangle the card stays inside: the map or graph area.
 *
 * @returns {DOMRect} in client pixels
 */
function cardBounds() {
  return document.querySelector('#stage').getBoundingClientRect();
}

/**
 * Opens the card on the selection, panning the map to it when asked (a link, a find, a new building). A link followed
 * from a page goes back to the map.
 *
 * @param {object|null} node - the selected node
 * @param {{pan?: boolean, focus?: boolean}} options - what else to do
 * @returns {void}
 */
function onSelectionChange(node, options) {
  if (node && options.pan && !inWorkspace()) {
    showView('map');
  }
  showCardIfInWorkspace(options);
  // a bottom sheet covers the lower half of the map, so a building clicked there moves up out of its way
  const coveredBySheet = options.from === 'map' && isBottomSheet();
  if (node && app.view === 'map' && (options.pan || coveredBySheet)) {
    let sheetTop = null;
    if (isBottomSheet()) {
      sheetTop = document.querySelector('#card').getBoundingClientRect().top;
    }
    panToNode(node, sheetTop);
  }
  renderDebugTool();
}

/**
 * Shows the card over the map and the graph; hides it on a full-screen page (the selection is kept).
 *
 * @param {{focus?: boolean}} [options] - focus: move keyboard focus into the card
 * @returns {void}
 */
function showCardIfInWorkspace(options) {
  const card = document.querySelector('#card');
  if (!inWorkspace()) {
    card.hidden = true;
    return;
  }
  showCard(options);
}

/**
 * After choosing a view: show or hide the card and draw that view's panels straight away.
 *
 * @returns {void}
 */
function onViewChange() {
  labViewChanged(app.view);
  showCardIfInWorkspace();
  refreshPanels();
}

/**
 * Refreshes the numbers, the news, the buttons, the card, and whichever page is showing.
 *
 * @returns {void}
 */
function refreshPanels() {
  const town = app.town;
  refreshStatus();
  renderStats();
  renderLog();
  updateButtons();
  if (app.selected && !isSelectable(app.selected)) {
    selectNode(null);
  }
  if (inWorkspace() && refreshCard()) {
    positionCard();
  }
  renderDebugTool();
  renderBudgetPage();
  renderWorkPages();
  renderWantsPanel();
  renderHint();
  renderAlerts();
  refreshOverlay();
  checkAutosave();
  const nodeCount = town.nodes.length;
  if (nodeCount !== loop.seenNodes) {
    loop.seenNodes = nodeCount;
    syncFind();
  }
  if (app.view === 'recipes') {
    renderRecipes();
  } else if (app.view === 'town') {
    renderChart();
    renderTownPrices();
  }
}

/**
 * Runs the town for the real time since the last frame at the chosen speed: the street clock's whole minutes owed,
 * then sets the moment to draw.
 *
 * @param {number} seconds - real time since the last frame
 * @returns {void}
 */
function runTown(seconds) {
  const town = app.town;
  if (app.buildMode) {
    // a project pauses the town: no street minutes are owed while it is being drafted
  } else if (app.playing) {
    // the street runs every fraction of a minute owed, so vehicles and walkers move smoothly each frame
    advanceStreet(town, seconds * app.speed * SETTINGS.time.streetMinutesPerSecond);
  }
  app.streetTime = streetNow(town);
}

/**
 * Sends a moving good along the graph for every truck that set off since the last frame, from its seller to its buyer
 * (the road out is the outside world), lasting as long as its drive at this speed.
 *
 * @returns {void}
 */
function sendTrucksToGraph() {
  const from = loop.lastDrawnTime;
  const to = app.streetTime;
  loop.lastDrawnTime = to;
  if (to <= from) {
    return;
  }
  const minutesPerSecond = app.speed * SETTINGS.time.streetMinutesPerSecond;
  for (const truck of trucksToday(app.town)) {
    if (truck.setOffAt >= from && truck.setOffAt < to) {
      spawnGraphGood(truck, (truck.arriveAt - truck.setOffAt) / minutesPerSecond);
    }
  }
}

/**
 * Counts a frame for the frame rate, and every FPS_SECONDS works out the average frames a second and work a frame.
 *
 * @param {number} now - the frame's time, in milliseconds
 * @param {number} workMs - how long this frame spent running the town and drawing
 * @returns {void}
 */
function countFrame(now, workMs) {
  loop.fpsFrames++;
  loop.fpsWorkMs += workMs;
  const elapsed = (now - loop.fpsSince) / 1000;
  if (elapsed >= FPS_SECONDS) {
    app.fps = loop.fpsFrames / elapsed;
    app.frameWorkMs = loop.fpsWorkMs / loop.fpsFrames;
    loop.fpsFrames = 0;
    loop.fpsWorkMs = 0;
    loop.fpsSince = now;
  }
}

/**
 * One frame: run the town, draw the active view, keep the card next to its building (or person), and refresh the
 * numbers every REFRESH_SECONDS.
 *
 * @param {number} now - the frame's time, in milliseconds
 * @returns {void}
 */
function frame(now) {
  const workStarted = performance.now();
  const seconds = Math.min(0.1, (now - loop.last) / 1000);
  loop.last = now;
  runTown(seconds);
  renderClock();
  if (app.view === 'graph') {
    sendTrucksToGraph();
  } else {
    loop.lastDrawnTime = app.streetTime;
  }
  if (app.view === 'map') {
    if (!isFramed()) {
      frameVillage();
    }
    updateMap(seconds);
    drawMap();
    // a selected person or truck moves, so their card follows them
    if (cameraVersion() !== loop.seenCamera || (app.selected && (app.selected.kind === 'person' || app.selected.kind === 'truck'))) {
      loop.seenCamera = cameraVersion();
      positionCard();
    }
  } else if (app.view === 'graph') {
    updateGraph(seconds);
    drawGraph();
    if (graphVersion() !== loop.seenGraph) {
      loop.seenGraph = graphVersion();
      positionCard();
    }
  }
  loop.sinceRefresh += seconds;
  if (loop.sinceRefresh > REFRESH_SECONDS) {
    loop.sinceRefresh = 0;
    refreshPanels();
  }
  countFrame(now, performance.now() - workStarted);
  requestAnimationFrame(frame);
}

/**
 * Escape closes the open panel first, then the page over the map, then the card (the build tools' own Escape comes before
 * these: build-mode.js).
 *
 * @param {KeyboardEvent} event - the event
 * @returns {void}
 */
function onKeyDown(event) {
  if (event.key !== 'Escape') {
    return;
  }
  if (closeFlyout()) {
    return;
  }
  if (app.view !== 'map') {
    showView('map');
    return;
  }
  if (app.selected) {
    const focusWasInCard = document.querySelector('#card').contains(document.activeElement);
    selectNode(null);
    if (focusWasInCard) {
      document.querySelector('#map').focus();
    }
  }
}

/**
 * Sets everything up and starts the loop.
 *
 * @returns {void}
 */
function start() {
  app.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  readColors();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);
  initMap(document.querySelector('#map'));
  initGraph(document.querySelector('#graph'));
  initCard({ element: document.querySelector('#card'), anchorOf: cardAnchor, boundsOf: cardBounds, afterAction: refreshPanels });
  initControls({
    onReset: startOver,
    inProgress: townInProgress,
    onBuilt: node => selectNode(node, { pan: true }),
    onAction: refreshPanels,
    onView: onViewChange,
  });
  initRecipeBook();
  initLab();
  initBuildMode({
    afterBuild(text) {
      playerActed();
      showNotice(text);
    },
    afterPaint: playerActed,
    afterLeave: autosaveNow,
  });
  initBudgetPage({ onAction: playerActed });
  initOverlays();
  initWorkPages();
  initWantsPanel();
  initAlerts();
  initSaving({ onLoaded: onFileLoaded });
  onSelect(onSelectionChange);
  document.addEventListener('keydown', onKeyDown);
  document.querySelector('#zoom-in').addEventListener('click', () => zoomBy(1.5));
  document.querySelector('#zoom-out').addEventListener('click', () => zoomBy(1 / 1.5));
  document.querySelector('#fit').addEventListener('click', frameVillage);
  window.addEventListener('resize', positionCard);
  openFirstTown().then(function () {
    requestAnimationFrame(function (time) {
      loop.last = time;
      loop.fpsSince = time;
      frame(time);
    });
  });
}

/**
 * Opens the town the page starts with: the automatic save if there is one (saying so), or else the default starting
 * town. A save that can't be loaded (made by another version) is left alone, and a new town opens.
 *
 * @returns {Promise<void>} once a town is on the page
 */
async function openFirstTown() {
  let found = null;
  try {
    found = await continueSavedTown();
  } catch (error) {
    found = null;
  }
  if (found && found.town) {
    useLoadedTown(found.town);
    const minute = streetOf(found.town).minute;
    showNotice(`Continued your saved town from day ${found.day}, ${clockText(minute)}.`);
    return;
  }
  openNewTown();
  if (found && found.error) {
    showNotice(`Your saved town couldn’t be continued: ${found.error}. A new town has started.`);
  }
}

let fontsReady = Promise.resolve();
if (document.fonts && document.fonts.ready) {
  fontsReady = document.fonts.ready;
}
fontsReady.then(start);
