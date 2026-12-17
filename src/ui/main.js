// main.js: The page's entry point (build.js bundles from here). Starts a town, wires the views to the selection, and
// runs the loop: the simulation steps at the chosen speed, the active view draws every frame, and the numbers, card
// and panels refresh four times a second.

import { createTown, step } from '../engine/index.js';
import { app, readColors } from './state.js';
import { onSelect, selectNode } from './selection.js';
import {
  anchorRect, cameraVersion, drawMap, frameVillage, initMap, isFramed, panToNode, resetMapView, spawnMapGood,
  updateMap, zoomBy,
} from './map.js';
import { drawGraph, graphAnchorRect, graphVersion, initGraph, resetGraph, spawnGraphGood, updateGraph } from './graph.js';
import { initCard, isBottomSheet, positionCard, refreshCard, showCard } from './card.js';
import {
  chosenTown, closeFlyout, initControls, renderDebugTool, renderStats, showView, syncFind, updateButtons,
} from './controls.js';
import { initRecipeBook, renderChart, renderLog, renderPriceBoard, renderRecipes, renderSettings } from './panels.js';
import { isVisible } from './relations.js';

// how often the numbers, the card and the panels refresh, in seconds
const REFRESH_SECONDS = 0.25;
// the most days run in one frame (at high speed the clock skips drawing, not days, up to this)
const MOST_STEPS_A_FRAME = 40;

const loop = {
  last: 0,
  owedDays: 0,
  sinceRefresh: 0,
  seenCamera: -1,
  seenGraph: -1,
  seenNodes: -1,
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
 * Runs the simulation for the days owed at the chosen speed, sending each day's shipments to the active view as
 * moving goods.
 *
 * @param {number} seconds - real time since the last frame
 * @returns {void}
 */
function runClock(seconds) {
  if (!app.playing) {
    return;
  }
  loop.owedDays += seconds * app.speed;
  let steps = 0;
  while (loop.owedDays >= 1 && steps < MOST_STEPS_A_FRAME) {
    step(app.town);
    for (const shipment of app.town.goods) {
      if (app.view === 'map') {
        spawnMapGood(shipment);
      } else if (app.view === 'graph') {
        spawnGraphGood(shipment);
      }
    }
    loop.owedDays -= 1;
    steps++;
  }
  if (loop.owedDays >= 1) {
    loop.owedDays = 0;
  }
}

/**
 * One frame: run the clock, draw the active view, keep the card next to its building, and refresh the numbers every
 * REFRESH_SECONDS.
 *
 * @param {number} now - the frame's time, in milliseconds
 * @returns {void}
 */
function frame(now) {
  const seconds = Math.min(0.1, (now - loop.last) / 1000);
  loop.last = now;
  runClock(seconds);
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
  // for the smoke test and the browser console: the page's state, and where a node is on the screen
  window.tinyTown = { app, anchorRect, selectNode };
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
