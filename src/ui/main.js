// main.js: The page's entry point (build.js bundles from here). Opens the town (the automatic save if the browser
// has one, saving.js; otherwise the default starting town, the empty map), wires the views to the selection, and runs
// the loop. Each frame the street clock is owed the real time since the last frame × the speed ×
// time.streetMinutesPerSecond street minutes, and advanceStreet runs them, fractions included (the traffic engine steps
// in its fixed steps, and the economy's share of reviews runs as each whole minute ends), so vehicles and walkers move
// smoothly. At 1× a street minute
// passes each real second: a day takes 24 real minutes and the town takes stock (a check-in, 360 street minutes) every
// 6; at 2×, a day in 12 minutes; at 3×, in 8; at 5×, in 4.8 (settings.jsonc time.speeds: every speed runs the
// streets). While build mode is open
// (build-mode.js) nothing runs: the street clock and the reviews wait until it closes. The active view draws every
// frame, and the numbers, card, panels, overlay, alerts and the automatic save's count of check-ins refresh four
// times a second.

import {
  STARTING_TOWNS, SETTINGS, actions, advanceStreet, buildRoad, createTown, gridOfTile, gridReport, households, loadTown,
  reviewsLeftInRound, paintZone, roundFinished, runReviews, runRound, saveTown, streetDayOf, streetNow, streetOf,
  engineOf, flowHours, trucksToday, waterNetworkMap, zoneAt,
} from '../engine/index.js';
import { createSyntheticTown } from '../engine/synthetic-town.js';
import { app, readColors } from './state.js';
import { onSelect, selectNode } from './selection.js';
import {
  anchorRect, cameraVersion, drawMap, drawnActivity, drawnChips, drawnClaims, drawnStatus, drawnCivic, drawnPeople, drawnPipes, drawnPylons, drawnTrucks, frameVillage,
  drawnRoadMarks, drawnTrafficLanes,
  initMap, isFramed, panToNode, resetMapView, showPlace, shownPlace, tileClientPoint, updateMap, zoomBy,
} from './map.js';
import { drawGraph, graphAnchorRect, graphVersion, initGraph, resetGraph, spawnGraphGood, updateGraph } from './graph.js';
import { initCard, isBottomSheet, positionCard, refreshCard, showCard } from './card.js';
import {
  chosenTown, closeFlyout, initControls, renderClock, renderDebugTool, renderStats, setSpeed, showChosenTown, showView,
  syncFind, updateButtons,
} from './controls.js';
import { initRecipeBook, renderChart, renderLog, renderRecipes, renderTownPrices } from './panels.js';
import { isSelectable } from './relations.js';
import {
  chooseBuildOptions, currentBill, currentDraft, currentTool, draftItems, initBuildMode, redo, resetBuildMode, undo,
} from './build-mode.js';
import { renderZoneTool, zoneGhost } from './zone-tool.js';
import { noteZonesPainted } from './zone-hatch.js';
import { constructionSites } from './construction.js';
import { initTreasuryPanel, renderTreasuryPanel } from './treasury-panel.js';
import { chooseOverlay, initOverlays, overlayGridShown, refreshOverlay } from './overlays.js';
import { initWantsPanel, renderWantsPanel } from './wants-panel.js';
import { cutOffBuildings, initAlerts, renderAlerts, showNotice } from './alerts.js';
import { refreshStatus, renderStatusLegend } from './status-view.js';
import { entryOf, gridFigures } from './grid-report.js';
import {
  autosaveNow, autosaveSettled, checkAutosave, continueSavedTown, initSaving, saveFileName, townStarted,
} from './saving.js';
import { clockText } from './street-view.js';
import { initLab, labViewChanged } from './lab.js';

// how often the numbers, the card and the panels refresh, in seconds
const REFRESH_SECONDS = 0.25;
// the frame rate is averaged over this many seconds
const FPS_SECONDS = 1;

const loop = {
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
 * Whether the active tab is the map or the graph (the workspace, where the card floats).
 *
 * @returns {boolean} true on the map or graph tab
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
function startOver() {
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
 * Starts a new game on a starting town at once, without asking (for the smoke test and the browser console).
 *
 * @param {string} key - a starting town's key in config/town.jsonc, e.g. 'riverside'
 * @returns {void}
 */
function newGame(key) {
  showChosenTown(key);
  startOver();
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
 * Paints a rectangle of zones at once, for the smoke test and the browser console (not drafted: build mode's zone tools
 * draft zones since stage 3j; the map's no-road hatch is worked out again).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the column of its top-left tile
 * @param {number} y - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string} zone - the zone's name, or 'none' to clear
 * @returns {number} how many tiles changed
 */
function paintZoneFromConsole(map, x, y, w, h, zone) {
  const changed = paintZone(map, x, y, w, h, zone);
  noteZonesPainted();
  return changed;
}

/**
 * The starting town a town was made from, by its key in config/town.jsonc, or null (a synthetic town).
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
  const minute = streetOf(town).minute;
  continued.minute = minute;
  continued.households = households(town).length;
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

// the town continued from the automatic save on page load, as it was loaded: its street minute and households (for
// the smoke test), or nulls
const continued = { minute: null, households: null };

/**
 * Starts over with a synthetic town of about some number of people (src/engine/synthetic-town.js), for measuring the
 * frame rate in a big town (the debug tool).
 *
 * @param {number} size - about how many people
 * @returns {void}
 */
function loadSyntheticTown(size) {
  useTown(createSyntheticTown(Math.floor(Math.random() * 1e6), size), { synthetic: true });
}

/**
 * Makes a town the one on the page (a new one has its clock at 06:00 of day 1, and the starting town's workers already
 * have their commutes in the trip table; a loaded one carries on where it was saved), and resets the views, the
 * selection and the following.
 *
 * @param {Town} town - the new town
 * @param {{synthetic?: boolean}} [options] - synthetic: a synthetic town from the debug tool (not saved automatically)
 * @returns {void}
 */
function useTown(town, options) {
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
  townStarted(options);
  refreshPanels();
}

/**
 * Moves the street on by some whole street minutes at once (for the smoke test and the browser console: to reach a
 * busy time of day, or the next day).
 *
 * @param {number} minutes - street minutes
 * @returns {void}
 */
function skipStreet(minutes) {
  advanceStreet(app.town, minutes);
  app.streetTime = streetNow(app.town);
  loop.lastDrawnTime = app.streetTime;
}

/**
 * A grid's figures as its dial shows them (grid-report.js gridFigures), for the smoke test and the console.
 *
 * @param {string} key - a grid's key ('g0', … or 'w0', …)
 * @returns {object|null} the figures, or null for no such grid
 */
function gridFiguresOf(key) {
  const entry = entryOf(gridReport(app.town), key);
  if (!entry) {
    return null;
  }
  return gridFigures(app.town, entry);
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
 * from a page tab goes back to the map.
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
 * Shows the card on the map and graph tabs; hides it on the page tabs (the selection is kept).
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
 * After choosing a tab: show or hide the card and draw that tab's panels straight away.
 *
 * @returns {void}
 */
function onViewChange() {
  labViewChanged(app.view);
  showCardIfInWorkspace();
  refreshPanels();
}

/**
 * Refreshes the numbers, the news, the buttons, the card, and whichever page tab is showing.
 *
 * @returns {void}
 */
function refreshPanels() {
  const town = app.town;
  refreshStatus();
  renderStatusLegend();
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
  renderTreasuryPanel();
  renderWantsPanel();
  renderZoneTool();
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
    // build mode pauses the town: no street minutes are owed while it is open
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
 * Escape closes the open tool panel first, then the card.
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
    onSynthetic: loadSyntheticTown,
    onBuilt: node => selectNode(node, { pan: true }),
    onAction: refreshPanels,
    onView: onViewChange,
  });
  initRecipeBook();
  initLab();
  initBuildMode({ afterBuild: playerActed, afterLeave: autosaveNow });
  initTreasuryPanel({ onAction: playerActed });
  initOverlays();
  initWantsPanel();
  initAlerts();
  initSaving({ onLoaded: onFileLoaded });
  onSelect(onSelectionChange);
  document.addEventListener('keydown', onKeyDown);
  document.querySelector('#zoom-in').addEventListener('click', () => zoomBy(1.5));
  document.querySelector('#zoom-out').addEventListener('click', () => zoomBy(1 / 1.5));
  document.querySelector('#fit').addEventListener('click', frameVillage);
  window.addEventListener('resize', positionCard);
  // for the smoke test and the browser console: the page's state, where a node is on the screen, and the actions
  // (debug ones too, such as actions.changeQuality(app.town, businessId, 'good'))
  // (the street: skipStreet(minutes) moves it on at once; drawnPeople() lists the walkers drawn in the last frame)
  // (build mode: currentDraft(), currentBill(), currentTool() (null with none chosen: stage 3j), undo(), redo();
  // tileClientPoint(x, y) is where a tile is on the screen;
  // zoneAt(app.town.map, x, y) reads a tile's zone; paintZone(app.town.map, x, y, w, h, zone) paints a rectangle at once;
  // buildRoad(app.town, x, y) lays one road tile at once, free, without build mode; constructionSites() lists the
  // buildings showing as building sites now)
  // (stage 3f: drawnStatus() lists the status discs drawn in the last frame and drawnActivity() the activity bars;
  // stage 3c: drawnCivic() the transformers drawn)
  // (stage 3d: drawnPylons() lists the pylons drawn in the last frame; overlayGridShown() says which grid the Power
  // overlay's key reports on, and whether it is the one under the pointer; gridOfTile(app.town, x, y) is a tile's
  // power grid, −1 for none)
  // (stage 3f: drawnChips() lists the Power overlay's grid chips; gridFiguresOf(key) is a grid's figures in kW or L/h,
  // as its dial shows them)
  // (stage 3g: drawnClaims() counts the claimed tiles by business; draftItems(items) replaces the draft's items)
  // (stage 3i: drawnPipes() lists the pipes drawn in the last frame; gridReport(app.town) and waterNetworkMap(app.town)
  // are the engine's grids and water networks; flowHours() the street hours a flow covers; settings the config)
  // (stage 5: engineOf(app.town) is the town's traffic engine; chooseBuildOptions({roadType, oneWayDir,
  // junctionControl}) picks the road type and junction tools' choices; drawnRoadMarks() counts the one-way arrows, wide
  // roads' medians and junction signs drawn, drawnTrafficLanes() the lanes the Traffic overlay drew)
  // (new games and saving: newGame(key) starts one at once; chooseOverlay(kind); cutOffBuildings(); saveTown and
  // loadTown; autosaveNow() and autosaveSettled() write the automatic save and wait for it; continued is the town
  // continued from it on page load)
  window.tinyTown = {
    app, anchorRect, selectNode, setSpeed, runReviews, runRound, roundFinished, reviewsLeftInRound, actions, skipStreet,
    drawnPeople, drawnTrucks, drawnStatus, drawnActivity, drawnCivic, drawnPylons, overlayGridShown, gridOfTile, loadSyntheticTown, zoomBy, frameVillage, showView, currentDraft,
    currentBill, currentTool, undo, redo, draftItems, drawnClaims,
    tileClientPoint, zoneAt, paintZone: paintZoneFromConsole, buildRoad, constructionSites, newGame, chooseOverlay, cutOffBuildings, saveTown, loadTown, saveFileName, autosaveNow,
    autosaveSettled, continued, zoneGhost, showPlace, shownPlace, drawnChips, gridFiguresOf, drawnPipes, gridReport,
    waterNetworkMap, flowHours, settings: SETTINGS, engineOf, chooseBuildOptions, drawnRoadMarks, drawnTrafficLanes,
  };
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
