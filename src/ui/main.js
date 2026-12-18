// main.js: The page's entry point (build.js bundles from here). Starts a town, wires the views to the selection, and
// runs the loop: the economy's reviews run from its queue at a steady rate (a round's reviews spread over ROUND_SECONDS
// real seconds at the standard speed, faster at the other speeds), the active view draws every frame, and the
// numbers, card and panels refresh four times a second. "Fast" runs whole rounds, as many as fit in each frame.

import { actions, createTown, reviewsLeftInRound, roundFinished, runReviews, runRound } from '../engine/index.js';
import { ROUND_SECONDS, app, readColors } from './state.js';
import { onSelect, selectNode } from './selection.js';
import {
  anchorRect, cameraVersion, drawMap, frameVillage, initMap, isFramed, panToNode, resetMapView, updateMap, zoomBy,
} from './map.js';
import { drawGraph, graphAnchorRect, graphVersion, initGraph, resetGraph, spawnGraphGood, updateGraph } from './graph.js';
import { initCard, isBottomSheet, positionCard, refreshCard, showCard } from './card.js';
import {
  chosenTown, closeFlyout, initControls, renderClock, renderDebugTool, renderStats, setSpeed, showView, syncFind,
  updateButtons,
} from './controls.js';
import { initRecipeBook, renderChart, renderLog, renderPriceBoard, renderRecipes, renderSettings } from './panels.js';
import { isVisible } from './relations.js';

// how often the numbers, the card and the panels refresh, in seconds
const REFRESH_SECONDS = 0.25;
// at "fast", how long each frame may spend running rounds, in milliseconds (the rest of a 60 Hz frame is for drawing)
const FAST_FRAME_BUDGET_MS = 12;

const loop = {
  last: 0,
  sinceRefresh: 0,
  seenCamera: -1,
  seenGraph: -1,
  seenNodes: -1,
  // reviews owed to the queue: real time × the review rate, run as whole reviews
  reviewsOwed: 0,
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
 * Starts over with a new town (the one chosen in the town picker), a new random seed and nothing selected.
 *
 * @returns {void}
 */
function startOver() {
  app.town = createTown(Math.floor(Math.random() * 1e6), chosenTown());
  // the first round runs at once, so every card has a round of figures to show
  runRound(app.town);
  loop.reviewsOwed = 0;
  resetMapView();
  resetGraph();
  selectNode(null);
  syncFind();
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
  renderStats();
  renderLog();
  updateButtons();
  if (app.selected && !isVisible(app.selected)) {
    selectNode(null);
  }
  if (inWorkspace() && refreshCard()) {
    positionCard();
  }
  renderDebugTool();
  const nodeCount = town.nodes.length;
  if (nodeCount !== loop.seenNodes) {
    loop.seenNodes = nodeCount;
    syncFind();
  }
  if (app.view === 'prices') {
    renderPriceBoard();
    renderRecipes();
  } else if (app.view === 'numbers') {
    renderChart();
    renderSettings();
  }
}

/**
 * How many reviews a round has: the current queue's length, or (before the first) one per node.
 *
 * @returns {number} reviews in a round
 */
function reviewsPerRound() {
  const town = app.town;
  if (town.queue) {
    return town.queue.ids.length;
  }
  return town.nodes.length;
}

/**
 * Runs the economy's reviews for the real time since the last frame at the chosen speed: a round's reviews spread over
 * ROUND_SECONDS at the standard speed (at "fast", whole rounds for as long as the frame allows), and sends a finished
 * round's shipments to the graph as moving goods.
 *
 * @param {number} seconds - real time since the last frame
 * @returns {void}
 */
function runEconomy(seconds) {
  if (!app.playing) {
    return;
  }
  const roundBefore = app.town.round;
  if (app.speed === 'fast') {
    const started = performance.now();
    while (performance.now() - started < FAST_FRAME_BUDGET_MS) {
      runRound(app.town);
    }
    loop.reviewsOwed = 0;
  } else {
    loop.reviewsOwed += seconds * app.speed * reviewsPerRound() / ROUND_SECONDS;
    const whole = Math.floor(loop.reviewsOwed);
    loop.reviewsOwed -= whole;
    runReviews(app.town, whole);
  }
  // goods move only on the graph tab; on the map, trucks come with stage 2
  if (app.town.round !== roundBefore && app.view === 'graph') {
    for (const shipment of app.town.lastRoundGoods || []) spawnGraphGood(shipment);
  }
}

/**
 * One frame: run the economy, draw the active view, keep the card next to its building, and refresh the numbers every
 * REFRESH_SECONDS.
 *
 * @param {number} now - the frame's time, in milliseconds
 * @returns {void}
 */
function frame(now) {
  const seconds = Math.min(0.1, (now - loop.last) / 1000);
  loop.last = now;
  runEconomy(seconds);
  renderClock();
  if (app.view === 'map') {
    if (!isFramed()) {
      frameVillage();
    }
    updateMap(seconds);
    drawMap();
    if (cameraVersion() !== loop.seenCamera) {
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
    onBuilt: node => selectNode(node, { pan: true }),
    onAction: refreshPanels,
    onView: onViewChange,
  });
  initRecipeBook();
  onSelect(onSelectionChange);
  document.addEventListener('keydown', onKeyDown);
  document.querySelector('#zoom-in').addEventListener('click', () => zoomBy(1.5));
  document.querySelector('#zoom-out').addEventListener('click', () => zoomBy(1 / 1.5));
  document.querySelector('#fit').addEventListener('click', frameVillage);
  window.addEventListener('resize', positionCard);
  // for the smoke test and the browser console: the page's state, where a node is on the screen, and the actions
  // (debug ones too, such as actions.changeQuality(app.town, businessId, 'good'))
  window.tinyTown = { app, anchorRect, selectNode, setSpeed, runReviews, runRound, roundFinished, reviewsLeftInRound, actions };
  startOver();
  requestAnimationFrame(function (time) {
    loop.last = time;
    frame(time);
  });
}

let fontsReady = Promise.resolve();
if (document.fonts && document.fonts.ready) {
  fontsReady = document.fonts.ready;
}
fontsReady.then(start);
