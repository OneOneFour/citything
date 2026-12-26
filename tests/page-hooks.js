// page-hooks.js: The page the page test runs (tests/page-smoke.js builds it with build-page.js): the game's own page
// (src/ui/main.js), with what the test needs to read and drive it on window.tinyTown and window.trafficLab. The game's
// own page, city-game-exp.html, has none of this.

import {
  advanceStreet, budgetNow, buildings, businesses, causesOf, goodsDays, mainCause, outOfWorkCount, engineOf, flowHours, gridOfTile, gridReport, loadTown, paintZone, setTaxRate, streetNow,
  conditionsAt, streetOf, waterNetworkMap, zoneAt, SETTINGS,
} from '../src/engine/index.js';
import { vehicleViews } from '../src/engine/traffic/view.js';
import { loop, startOver } from '../src/ui/main.js';
import { cutOffBuildings } from '../src/ui/alerts.js';
import { build, changeDraft, copyItems, renderToolOptions } from '../src/ui/build-mode.js';
import { constructionProgress, noteBuildings } from '../src/ui/construction.js';
import { closeFlyout, openTool, setSpeed, showChosenTown, showView } from '../src/ui/controls.js';
import { graph, toScreenX, toScreenY } from '../src/ui/graph.js';
import { MIN_GAP } from '../src/ui/graph-layout.js';
import { entryOf, gridFigures } from '../src/ui/grid-report.js';
import { lab, select, townTraffic } from '../src/ui/lab.js';
import {
  anchorRect, frameVillage, screenX, screenY, showPlace, shownPlace, view, zoomBy,
} from '../src/ui/map.js';
import { chooseOverlay, overlayGridShown } from '../src/ui/overlays.js';
import { saving } from '../src/ui/saving.js';
import { selectNode } from '../src/ui/selection.js';
import { app } from '../src/ui/state.js';
import { noteZonesPainted } from '../src/ui/zone-hatch.js';
import { zoneGhost } from '../src/ui/zone-tool.js';
import { buildRoad } from './town-tools.js';

// the town the page opened with, as it was before the clock ran: its street minute and households (noteOpened)
const continued = { minute: null, households: null };

/**
 * Notes the town the page opened with, on the first frame there is one (the page opens it a moment after it loads, and
 * the clock runs from the frame after).
 *
 * @returns {void}
 */
function noteOpened() {
  if (!app.town) {
    requestAnimationFrame(noteOpened);
    return;
  }
  continued.minute = streetOf(app.town).minute;
  continued.households = app.town.nodes.filter(node => node.kind === 'household' && !node.gone).length;
}

/**
 * Starts a new game on a starting town at once, without asking.
 *
 * @param {string} key - a starting town's key in config/town.jsonc, e.g. 'riverside'
 * @returns {void}
 */
function newGame(key) {
  showChosenTown(key);
  startOver();
}

/**
 * Starts a project with the Road tool in hand, as a player does (which pauses the town).
 *
 * @returns {void}
 */
function startProject() {
  if (!app.buildMode) {
    showView('map');
    document.querySelector('[data-build-tool="road"]').click();
  }
}

/**
 * Drops the build tool in hand, and sets an open project aside, so the town runs on (its items are kept).
 *
 * @returns {void}
 */
function leaveProject() {
  if (app.buildMode) {
    document.querySelector('#build-aside').click();
  } else if (build.tool) {
    document.querySelector(`[data-build-tool="${build.tool}"]`).click();
  }
}

/**
 * The day and time as the bar shows them.
 *
 * @returns {string} e.g. "Day 3 · 14:20"
 */
function clockShown() {
  const day = document.querySelector('#s-time-note').textContent.split(' · ')[0];
  return `${day} · ${document.querySelector('#s-time').textContent}`;
}

/**
 * Paints a rectangle of zones at once, without the mouse (the map's no-road hatch is worked out again).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the column of its top-left tile
 * @param {number} y - the row of its top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string} zone - the zone's name, or 'none' to clear
 * @returns {number} how many tiles changed
 */
function paintZoneAtOnce(map, x, y, w, h, zone) {
  const changed = paintZone(map, x, y, w, h, zone);
  noteZonesPainted();
  return changed;
}

/**
 * Moves the street on by some whole street minutes at once, to reach a busy time of day or the
 * next day.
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
 * A grid's figures as its dial shows them (grid-report.js gridFigures).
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
 * Where a tile's centre is on the screen, in client (viewport) pixels, to press on it.
 *
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {{x: number, y: number}} the point
 */
function tileClientPoint(x, y) {
  const box = view.canvas.getBoundingClientRect();
  return { x: box.left + screenX(x + 0.5), y: box.top + screenY(y + 0.5) };
}

/**
 * The walkers drawn in the last frame and where on the screen, in client pixels.
 *
 * @returns {Array<{id: string, name: string, activity: string, x: number, y: number}>} one entry per walker
 */
function drawnPeople() {
  const box = view.canvas.getBoundingClientRect();
  return view.drawnPeople.map(function (drawn) {
    return { id: drawn.person.id, name: drawn.person.name, activity: drawn.position.activity, x: box.left + drawn.x, y: box.top + drawn.y };
  });
}

/**
 * The trucks drawn in the last frame and where on the screen, in client pixels.
 *
 * @returns {Array<{id: string, vehicleId: number, loaded: boolean, x: number, y: number}>} one entry per truck
 */
function drawnTrucks() {
  const box = view.canvas.getBoundingClientRect();
  return view.drawnTrucks.map(function (drawn) {
    return { id: drawn.truck.id, vehicleId: drawn.vehicleId, loaded: drawn.loaded, x: box.left + drawn.x, y: box.top + drawn.y };
  });
}

/**
 * The status discs drawn in the last frame, each building's with where it is on the screen.
 *
 * @returns {Array<{id: string, cause: (string|null), severity: (string|null), all: Array<string>, opportunity: boolean,
 *   x: number, y: number}>} one entry per building with a disc or the selling-out arrow: its main cause (null with only
 *   the arrow), every cause it has, and x and y in client pixels
 */
function drawnStatus() {
  const box = view.canvas.getBoundingClientRect();
  return view.drawnStatus.map(function (drawn) {
    return {
      id: drawn.id, cause: drawn.cause, severity: drawn.severity, all: drawn.all.slice(), opportunity: drawn.opportunity,
      x: box.left + drawn.x, y: box.top + drawn.y,
    };
  });
}

/**
 * The pylons drawn in the last frame.
 *
 * @returns {Array<{x: number, y: number}>} their tiles
 */
function drawnPylons() {
  return view.drawnPylons;
}

/**
 * The pipes drawn in the last frame.
 *
 * @returns {Array<{x: number, y: number}>} their tiles
 */
function drawnPipes() {
  return view.drawnPipes;
}

/**
 * The ids of the town's own buildings (transformers) drawn in the last frame.
 *
 * @returns {Array<string>} their ids
 */
function drawnCivic() {
  return view.drawnCivic.slice();
}

/**
 * How many lanes the Traffic overlay drew in the last frame.
 *
 * @returns {number} the lanes
 */
function drawnTrafficLanes() {
  return view.drawnTrafficLanes || 0;
}

/**
 * The placed buildings' ghosts drawn in the last frame, and how many buildings were ringed as supplied by them.
 *
 * @returns {{ghosts: Array<object>, ringed: number}} the ghosts and the count
 */
function drawnGhosts() {
  return view.drawnGhosts;
}

/**
 * The road paint drawn in the last frame: how many one-way arrows, wide roads' centre lines, signs, stop lines, zebra
 * crossings and pavements, and how many approaches' lights show each colour.
 *
 * @returns {{arrows: number, wide: number, signs: number, stopLines: number, crossings: number, pavements: number,
 *   lights: Object<string, number>}} the counts
 */
function drawnRoadMarks() {
  return Object.assign({}, view.drawnRoadMarks || { arrows: 0, wide: 0, signs: 0 });
}

/**
 * The claimed tiles on the map, by business id.
 *
 * @returns {Object<string, number>} tiles by the claiming business's id
 */
function drawnClaims() {
  const town = app.town;
  const counts = {};
  if (!town || !town.map.claims) {
    return counts;
  }
  for (const id of town.map.claims) {
    if (id !== null) {
      counts[id] = (counts[id] || 0) + 1;
    }
  }
  return counts;
}

/**
 * The Power or Water overlay's chips drawn in the last frame.
 *
 * @returns {Array<{key: string, text: string}>} each chip's grid key and text
 */
function drawnChips() {
  return view.drawnChips.map(function (chip) {
    return { key: chip.key, text: chip.text };
  });
}

/**
 * The buildings showing as sites now.
 *
 * @returns {Array<{id: string, name: string, progress: number}>} the sites
 */
function constructionSites() {
  const sites = [];
  if (!app.town) {
    return sites;
  }
  noteBuildings();
  for (const building of buildings(app.town)) {
    const progress = constructionProgress(building);
    if (progress < 1) {
      sites.push({ id: building.id, name: building.name, progress });
    }
  }
  return sites;
}

/**
 * Chooses the Road and Upgrade tools' road type, or the junction tool's control.
 *
 * @param {{roadType?: string, oneWayDir?: string, junctionControl?: string}} choices - what to choose
 * @returns {void}
 */
function chooseBuildOptions(choices) {
  if (choices.roadType) {
    build.roadType = choices.roadType;
    build.upgradeType = choices.roadType;
  }
  if (choices.oneWayDir) {
    build.oneWayDir = choices.oneWayDir;
  }
  if (choices.junctionControl) {
    build.junctionControl = choices.junctionControl;
  }
  renderToolOptions();
}

/**
 * The draft as it stands.
 *
 * @returns {{items: Array<object>}} the draft
 */
function currentDraft() {
  return build.draft;
}

/**
 * The bill for the draft as it stands, or null before build mode has opened.
 *
 * @returns {object|null} the bill (engine build.js estimateDraft)
 */
function currentBill() {
  return build.bill;
}

/**
 * The tool chosen now, or null.
 *
 * @returns {string|null} the tool
 */
function currentTool() {
  return build.tool;
}

/**
 * Replaces the draft's items, as one step that undo takes back.
 *
 * @param {Array<object>} items - draft items, e.g. [{kind: 'addRoad', x: 40, y: 82}]
 * @returns {void}
 */
function draftItems(items) {
  changeDraft(copyItems(items));
}

/**
 * The gap between two items' boxes: how far apart they are along the axis they are furthest apart on (negative if
 * they overlap).
 *
 * @param {object} first - an item
 * @param {object} second - another
 * @returns {number} in graph units
 */
function gapBetween(first, second) {
  const gapX = Math.max(first.x - first.box.left, second.x - second.box.left)
    - Math.min(first.x + first.box.right, second.x + second.box.right);
  const gapY = Math.max(first.y - first.box.top, second.y - second.box.top)
    - Math.min(first.y + first.box.bottom, second.y + second.box.bottom);
  return Math.max(gapX, gapY);
}

/**
 * The smallest gap between any two nodes' boxes (negative if two overlap), for checking the layout.
 *
 * @param {object} layout - the layout
 * @returns {number|null} in graph units, or null with fewer than two nodes
 */
function smallestGap(layout) {
  const items = [...layout.items.values()];
  let smallest = null;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const gap = gapBetween(items[i], items[j]);
      if (smallest === null || gap < smallest) {
        smallest = gap;
      }
    }
  }
  return smallest;
}

/**
 * How the graph is laid out and viewed: the view (zoom, and where graph point 0,0 is on the
 * canvas), how many nodes are laid out, whether the layout has settled, the smallest gap between two nodes' boxes (and
 * the least it should be), whether every node's box is inside the canvas, and each node's place.
 *
 * @returns {{scale: number, x: number, y: number, framing: boolean, nodes: number, settled: boolean,
 *   smallestGap: number|null, minimumGap: number, allInside: boolean, places: Array<Array>}} the report; places are
 *   [id, x, y] in graph units
 */
function graphReport() {
  let allInside = true;
  const places = [];
  for (const item of graph.layout.items.values()) {
    places.push([item.id, Math.round(item.x), Math.round(item.y)]);
    const left = toScreenX(item.x - item.box.left);
    const right = toScreenX(item.x + item.box.right);
    const top = toScreenY(item.y - item.box.top);
    const bottom = toScreenY(item.y + item.box.bottom);
    if (left < -1 || top < -1 || right > graph.width + 1 || bottom > graph.height + 1) {
      allInside = false;
    }
  }
  return {
    scale: graph.view.scale,
    x: graph.view.x,
    y: graph.view.y,
    framing: graph.view.framing,
    nodes: graph.layout.items.size,
    settled: graph.layout.settled,
    smallestGap: smallestGap(graph.layout),
    minimumGap: MIN_GAP,
    allInside,
    places,
  };
}

/**
 * The Traffic tab's panel, as text.
 *
 * @returns {string} the text
 */
function panelText() {
  return document.querySelector('.lab-side').innerText;
}

/**
 * Where a vehicle is drawn on the screen, in client pixels, to click it.
 *
 * @param {number} vehicleId - the vehicle
 * @returns {{x: number, y: number}|null} the point, or null if it isn't on the road
 */
function screenPointOf(vehicleId) {
  const view = vehicleViews(townTraffic()).find(each => each.id === vehicleId);
  if (!view) {
    return null;
  }
  const box = lab.canvas.getBoundingClientRect();
  return {
    x: box.left + box.width / 2 + (view.x - lab.camera.x) * lab.camera.scale,
    y: box.top + box.height / 2 + (view.y - lab.camera.y) * lab.camera.scale,
  };
}

/**
 * The automatic save being written, if any, to wait for before reloading the page.
 *
 * @returns {Promise<boolean>} true once written
 */
function autosaveSettled() {
  return saving.pending;
}

window.tinyTown = {
  app, settings: SETTINGS, continued,
  // the engine's own (and one road tile laid at once: town-tools.js)
  buildRoad, engineOf, flowHours, gridOfTile, gridReport, loadTown, waterNetworkMap, zoneAt, conditionsAt, budgetNow, setTaxRate,
  businesses, causesOf, goodsDays, mainCause, outOfWorkCount,
  // starting and running a town
  newGame, skipStreet, setSpeed, paintZone: paintZoneAtOnce, autosaveSettled,
  // moving about the page
  anchorRect, chooseOverlay, frameVillage, selectNode, showPlace, shownPlace, showView, tileClientPoint, zoomBy,
  openTool, closeFlyout, clockShown,
  // projects and the build tools
  startProject, leaveProject,
  chooseBuildOptions, currentBill, currentDraft, currentTool, draftItems, zoneGhost,
  // what the page shows
  constructionSites, cutOffBuildings, drawnChips, drawnCivic, drawnClaims, drawnPeople, drawnPipes, drawnPylons,
  drawnGhosts, drawnRoadMarks, drawnStatus, drawnTrafficLanes, drawnTrucks, graphReport, gridFiguresOf, overlayGridShown,
};
window.trafficLab = { panelText, screenPointOf, select, state: lab, traffic: townTraffic };
noteOpened();
