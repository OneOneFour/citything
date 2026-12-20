// build-mode.js: Build mode on the page (stage 3): the player drafts roads, road removals, transformers and
// demolitions as ghosts on the map, sees the bill, and presses Build. Opening the Build tool pauses the town (main.js
// runs nothing while app.buildMode is set) and leaving it lets the town run on. The draft is plain data (engine
// world/draft.js): a list of items, {kind: 'addRoad' | 'removeRoad' | 'transformer', x, y} or {kind: 'demolish',
// buildingId}. The bill and each item's problem come from the engine's estimateDraft, worked out again after every
// change; Build calls commitDraft.
//
// The tools, each a map tool (map.js setMapTool) while chosen:
//   road         click a tile, or drag a straight line, to lay new road (existing road on the way is skipped); click
//                a drafted new road to take it out of the draft
//   remove road  the same, to take up existing road; over a drafted new road it takes that out of the draft
//   transformer  click a tile to draft a transformer with the top-left tile of its lot there (stage 3c: the town's link
//                to the outside power grid; each one dearer than the last); click a drafted one to take it out
//   town water   click a tile to draft a town water works with the top-left tile of its lot there (stage 3d: beside a
//                road and the river or a lake; the town owns it and the player sets its price); click a drafted one to
//                take it out. The button is disabled, with the reason, when no lot on the map would do
//   pylons       (stage 3d) click a tile, or drag a straight line, to lay a pylon on each tile (tiles with a pylon or
//                a building already are skipped: a lot carries power itself); click a drafted pylon to take it out.
//                While a pylon tool is chosen the map tints the power grids as they would be with the draft built, so
//                the player sees grids join
//   remove pylons the same, to take up pylons; over a drafted pylon it takes that out of the draft
//   pipes        (stage 3i) the same as pylons, for water pipes: on land or forest (roads, which carry water already,
//                and buildings are skipped; water is drafted and shown red with the reason). While a pipe tool is
//                chosen the map tints the water networks as they would be with the draft built, so the player sees
//                networks join; the bill says how many networks there are now and after
//   remove pipes the same, to take up pipes
//   bulldozer    click a building to mark it for demolition; click it again to unmark it
//   move         drag a drafted road tile (new or to be taken up) to another tile
//   eraser       drag a rectangle: every drafted item inside it leaves the draft
// Undo and redo keep a history of drafts (plain copies of the items list); Discard draft empties it (and can be
// undone).
// The draft stays while build mode is closed and the town runs on, and is checked afresh against the town when build
// mode opens again; a new game starts a new draft. Zoning is not here: it is a live tool (zone-tool.js).

import {
  BUSINESS_TYPES, CIVIC_TYPES, SETTINGS, addPipeProblem, addPylonProblem, buildingAt, checkDraft, commitDraft,
  estimateDraft, estimateItem, findLot, gridMap, hasPipe, hasPylon, isTownOwned, lotProblem, newDraft, tileAt,
  townWaterPrice, townWaterWorks, transformerTier, transformers, waterNetworkMap,
} from '../engine/index.js';
import { app } from './state.js';
import { closeFlyout, onFlyout } from './controls.js';
import { setMapTool } from './map.js';
import { money, plural, priceText } from './format.js';
import { hourlyRate, ratePerHour, rateText, unitPriceText } from './grid-report.js';
import { setHtml } from './panels.js';

// how many names a consequence lists before "and N more"
const NAMES_SHOWN = 4;
// how many different problems the bill lists before "and N more"
const PROBLEMS_SHOWN = 4;

// what each build tool's hint says
const TOOL_HINTS = {
  road: 'Click a tile, or drag a straight line, to draft new road. Click a drafted road to take it out again.',
  removeRoad: 'Click or drag along existing road to draft taking it up. Buildings that lose their only way out are listed below.',
  transformer: 'Click a tile to draft a transformer: its 2×2 lot runs right and down from there and needs a road beside it. It brings power in from outside, and lets the town’s surplus out. Click a drafted one to take it out.',
  townWater: 'Click a tile to draft a town water works: its 4×4 lot runs right and down from there, and needs a road beside it and the river or a lake beside it too (zoning doesn’t matter). The town owns it and you set its price (Treasury). Click a drafted one to take it out.',
  pylon: 'Click a tile, or drag a straight line, to lay a pylon on each tile. Land near a pylon or a building carries power; a line of pylons joins two grids, or takes power out to new land. The map shows the grids as they would be. Click a drafted pylon to take it out.',
  removePylon: 'Click or drag along pylons to draft taking them up. The map shows the grids as they would be.',
  pipe: 'Click a tile, or drag a straight line, to lay a water pipe on each tile. Water flows along joined-up roads and pipes: pipes join two road networks into one water network, or bring water from one with a water works. The map shows the water networks as they would be. Click a drafted pipe to take it out.',
  removePipe: 'Click or drag along pipes to draft taking them up. The map shows the water networks as they would be.',
  bulldoze: 'Click a building to mark it for demolition (it costs what the building is worth, paid to its owner; the town’s own buildings cost nothing to take down). Click it again to unmark it.',
  move: 'Drag a drafted road tile to another tile.',
  erase: 'Drag a rectangle: every drafted item inside it leaves the draft.',
};

const build = {
  /** the draft being edited: {items: [...]} */
  draft: newDraft(),
  /** earlier items lists, newest last, for undo */
  undoStack: [],
  /** items lists undone, newest last, for redo */
  redoStack: [],
  /** the chosen tool: 'road', 'removeRoad', 'transformer', 'townWater', 'bulldoze', 'move' or 'erase' */
  tool: 'road',
  /** the bill for the draft as it is (estimateDraft), or null before build mode first opens */
  bill: null,
  /** the press on the map in progress: {start, current, movingIndex, buildingId}, or null */
  press: null,
  /** what the last Build did, in words, shown while the draft is empty; or null */
  lastBuilt: null,
  /** the power grids as they would be with the draft built (engine gridMap of the draft's map), worked out while a
   * pylon tool is chosen or the draft has pylons in it; or null */
  gridPreview: null,
  /** the water networks as they would be with the draft built (engine waterNetworkMap of the draft's map), worked out
   * while a pipe tool is chosen or the draft has pipes in it; or null */
  waterPreview: null,
};

// the tools that lay and take up something on single tiles, a line at a time: their draft item kinds
const LINE_FAMILIES = {
  pylon: { add: 'addPylon', remove: 'removePylon' },
  pipe: { add: 'addPipe', remove: 'removePipe' },
};

const hooks = {
  afterBuild: null,
  afterLeave: null,
};

/**
 * Finds an element by CSS selector.
 *
 * @param {string} selector - the selector
 * @returns {HTMLElement} the element
 */
function element(selector) {
  return document.querySelector(selector);
}

/**
 * Sets up build mode: its flyout opens and closes it, its tool buttons, undo, redo, discard, Build and leave, and the
 * undo and redo keys.
 *
 * @param {object} options - what build mode calls back
 * @param {function(): void} options.afterBuild - after a draft was built (to refresh the numbers and the news)
 * @param {function(): void} [options.afterLeave] - after build mode closed (the page writes its automatic save then;
 *   the draft is never part of it)
 * @returns {void}
 */
export function initBuildMode(options) {
  hooks.afterBuild = options.afterBuild;
  hooks.afterLeave = options.afterLeave;
  onFlyout('fly-build', { opened: enterBuildMode, closed: leaveBuildMode });
  for (const button of document.querySelectorAll('[data-build-tool]')) {
    button.addEventListener('click', function () {
      chooseTool(button.dataset.buildTool);
    });
  }
  element('#build-undo').addEventListener('click', undo);
  element('#build-redo').addEventListener('click', redo);
  element('#build-discard').addEventListener('click', discardDraft);
  element('#build-commit').addEventListener('click', commit);
  element('#build-leave').addEventListener('click', function () {
    closeFlyout();
  });
  document.addEventListener('keydown', onBuildKey);
  chooseTool('road');
}

/**
 * Opens build mode: the town pauses, the map takes the build tools, and the bill is worked out afresh.
 *
 * @returns {void}
 */
function enterBuildMode() {
  app.buildMode = true;
  build.press = null;
  setMapTool(buildMapTool);
  element('#build-banner').hidden = false;
  checkTownWaterTool();
  draftChanged();
}

/**
 * Enables the town water works tool when some lot on the map would do (beside a road and the river or a lake, free
 * land), and disables it with the reason when none would. Checked when build mode opens and after each Build (it looks
 * over the whole map, so not after every change to the draft).
 *
 * @returns {void}
 */
function checkTownWaterTool() {
  const button = element('[data-build-tool="townWater"]');
  if (!button || !app.town) {
    return;
  }
  const spot = findLot(app.town, BUSINESS_TYPES.townWater.footprint, undefined, true);
  if (spot) {
    button.disabled = false;
    button.title = 'A water works the town owns, beside the river or a lake: you set its price';
    return;
  }
  button.disabled = true;
  button.title = 'No free 4×4 lot has both a road and the river or a lake beside it: lay a road along the water first';
  if (build.tool === 'townWater') {
    chooseTool('road');
  }
}

/**
 * Closes build mode: the town runs on. The draft is kept for next time.
 *
 * @returns {void}
 */
function leaveBuildMode() {
  app.buildMode = false;
  build.press = null;
  setMapTool(null);
  element('#build-banner').hidden = true;
  if (hooks.afterLeave) {
    hooks.afterLeave();
  }
}

/**
 * Starts a new, empty draft with no history (a new game: the old draft names the old town's buildings).
 *
 * @returns {void}
 */
export function resetBuildMode() {
  build.draft = newDraft();
  build.undoStack = [];
  build.redoStack = [];
  build.press = null;
  build.lastBuilt = null;
  build.bill = null;
  if (app.buildMode) {
    draftChanged();
  }
}

/**
 * The draft as it stands (for the smoke test and the browser console).
 *
 * @returns {{items: Array<object>}} the draft
 */
export function currentDraft() {
  return build.draft;
}

/**
 * The bill for the draft as it stands, or null before build mode has opened (for the smoke test and the console).
 *
 * @returns {object|null} the bill (engine build.js estimateDraft)
 */
export function currentBill() {
  return build.bill;
}

/**
 * Chooses a build tool and shows its hint.
 *
 * @param {string} tool - 'road', 'removeRoad', 'transformer', 'townWater', 'pylon', 'removePylon', 'pipe', 'removePipe',
 *   'bulldoze', 'move' or 'erase'
 * @returns {void}
 */
function chooseTool(tool) {
  build.tool = tool;
  build.press = null;
  for (const button of document.querySelectorAll('[data-build-tool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.buildTool === tool));
  }
  element('#build-hint').textContent = TOOL_HINTS[tool];
  if (app.town && lineFamilyOfTool()) {
    refreshGridPreview();
  }
}

/**
 * The line family of the chosen tool: 'pylon' for the pylon tools, 'pipe' for the pipe tools, or null.
 *
 * @returns {string|null} the family
 */
function lineFamilyOfTool() {
  if (build.tool === 'pylon' || build.tool === 'removePylon') {
    return 'pylon';
  }
  if (build.tool === 'pipe' || build.tool === 'removePipe') {
    return 'pipe';
  }
  return null;
}

/**
 * Whether the chosen tool takes something up (road, pylons or pipes) rather than laying it.
 *
 * @returns {boolean} true for the remove tools
 */
function isRemoveTool() {
  return build.tool === 'removeRoad' || build.tool === 'removePylon' || build.tool === 'removePipe';
}

/**
 * Whether the chosen tool lays or takes up pipes.
 *
 * @returns {boolean} true for the pipe tools
 */
function isPipeTool() {
  return lineFamilyOfTool() === 'pipe';
}

/**
 * Whether the draft lays or takes up any pipe.
 *
 * @returns {boolean} true if it has a pipe item
 */
function draftHasPipes() {
  return build.draft.items.some(item => item.kind === 'addPipe' || item.kind === 'removePipe');
}

/**
 * Whether the chosen tool lays or takes up pylons.
 *
 * @returns {boolean} true for the pylon tools
 */
function isPylonTool() {
  return lineFamilyOfTool() === 'pylon';
}

/**
 * Whether the draft lays or takes up any pylon.
 *
 * @returns {boolean} true if it has a pylon item
 */
function draftHasPylons() {
  return build.draft.items.some(item => item.kind === 'addPylon' || item.kind === 'removePylon');
}

/**
 * Works out the power grids as they would be with the draft built (for the map's tints and the bill's count of grids),
 * while a pylon tool is chosen or the draft has pylons, and the water networks the same way for pipes; otherwise
 * forgets them.
 *
 * @returns {void}
 */
function refreshGridPreview() {
  const wantsGrids = isPylonTool() || draftHasPylons();
  const wantsNetworks = isPipeTool() || draftHasPipes();
  build.gridPreview = null;
  build.waterPreview = null;
  if (!wantsGrids && !wantsNetworks) {
    return;
  }
  const checked = checkDraft(app.town, build.draft);
  if (wantsGrids) {
    build.gridPreview = gridMap({ map: checked.view.map });
  }
  if (wantsNetworks) {
    const networks = waterNetworkMap({ map: checked.view.map });
    build.waterPreview = { gridOfTile: networks.networkOfTile, count: networks.count };
  }
}

/**
 * Undo with Ctrl+Z (⌘Z), redo with Ctrl+Shift+Z or Ctrl+Y, while build mode is open and focus isn't in a text box.
 *
 * @param {KeyboardEvent} event - the event
 * @returns {void}
 */
function onBuildKey(event) {
  if (!app.buildMode || !(event.ctrlKey || event.metaKey)) {
    return;
  }
  const target = event.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  const key = event.key.toLowerCase();
  if (key === 'z' && event.shiftKey) {
    event.preventDefault();
    redo();
  } else if (key === 'z') {
    event.preventDefault();
    undo();
  } else if (key === 'y') {
    event.preventDefault();
    redo();
  }
}

// ----- The draft and its history ----------------------------------------------------------------------------------------

/**
 * A plain copy of a list of draft items.
 *
 * @param {Array<object>} items - the items
 * @returns {Array<object>} new item objects with the same fields
 */
function copyItems(items) {
  return items.map(function (item) {
    return Object.assign({}, item);
  });
}

/**
 * Replaces the draft's items as one step of the history (undo brings back the items before it).
 *
 * @param {Array<object>} items - the new items list
 * @returns {void}
 */
function changeDraft(items) {
  build.undoStack.push(copyItems(build.draft.items));
  build.redoStack = [];
  build.draft.items = items;
  build.lastBuilt = null;
  draftChanged();
}

/**
 * Replaces the draft's items, as one step that undo takes back (for the smoke test and the browser console).
 *
 * @param {Array<object>} items - draft items, e.g. [{kind: 'addRoad', x: 40, y: 82}]
 * @returns {void}
 */
export function draftItems(items) {
  changeDraft(copyItems(items));
}

/**
 * Goes back one step in the draft's history.
 *
 * @returns {void}
 */
export function undo() {
  if (!build.undoStack.length) {
    return;
  }
  build.redoStack.push(copyItems(build.draft.items));
  build.draft.items = build.undoStack.pop();
  draftChanged();
}

/**
 * Goes forward one step in the draft's history, after an undo.
 *
 * @returns {void}
 */
export function redo() {
  if (!build.redoStack.length) {
    return;
  }
  build.undoStack.push(copyItems(build.draft.items));
  build.draft.items = build.redoStack.pop();
  draftChanged();
}

/**
 * Empties the draft (one step of the history, so it can be undone).
 *
 * @returns {void}
 */
function discardDraft() {
  if (!build.draft.items.length) {
    return;
  }
  changeDraft([]);
}

/**
 * Works out the bill again and redraws the build flyout.
 *
 * @returns {void}
 */
function draftChanged() {
  if (!app.town) {
    return;
  }
  build.bill = estimateDraft(app.town, build.draft);
  refreshGridPreview();
  renderBuildPanel();
}

/**
 * Builds the draft (the Build button): pays for it and changes the town at once (engine commitDraft). After it is
 * built the draft is empty and its history is cleared.
 *
 * @returns {void}
 */
function commit() {
  const result = commitDraft(app.town, build.draft);
  if (!result.ok) {
    draftChanged();
    return;
  }
  const parts = result.bill.rows.map(row => `${row.label.toLowerCase()} × ${row.count}`);
  build.lastBuilt = `Built ${parts.join(', ')} for ${money(result.bill.total)}.`;
  build.draft = newDraft();
  build.undoStack = [];
  build.redoStack = [];
  checkTownWaterTool();
  draftChanged();
  if (hooks.afterBuild) {
    hooks.afterBuild();
  }
}

/**
 * The index of the last drafted road item (new or to be taken up) on a tile, or −1.
 *
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {string} [kind] - only items of this kind
 * @returns {number} the item's index, or −1
 */
function roadItemAt(items, x, y, kind) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if ((item.kind !== 'addRoad' && item.kind !== 'removeRoad') || item.x !== x || item.y !== y) {
      continue;
    }
    if (!kind || item.kind === kind) {
      return index;
    }
  }
  return -1;
}

/**
 * Whether a draft item places a building on a lot: a transformer or a town water works.
 *
 * @param {object} item - a draft item
 * @returns {boolean} true for one
 */
function isLotItem(item) {
  return item.kind === 'transformer' || item.kind === 'townWater';
}

/**
 * The lot a drafted transformer or town water works would stand on.
 *
 * @param {{kind: string, x: number, y: number}} item - the item (its top-left tile)
 * @returns {{x: number, y: number, w: number, h: number}} the lot, in tiles
 */
function transformerLot(item) {
  let footprint = CIVIC_TYPES.transformer.footprint;
  if (item.kind === 'townWater') {
    footprint = BUSINESS_TYPES.townWater.footprint;
  }
  const [w, h] = footprint;
  return { x: item.x, y: item.y, w, h };
}

/**
 * The index of the last drafted transformer or town water works whose lot covers a tile, or −1.
 *
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {number} the item's index, or −1
 */
function transformerItemAt(items, x, y) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (!isLotItem(item)) {
      continue;
    }
    const lot = transformerLot(item);
    if (x >= lot.x && y >= lot.y && x < lot.x + lot.w && y < lot.y + lot.h) {
      return index;
    }
  }
  return -1;
}

/**
 * The index of the demolition of a building in the draft, or −1.
 *
 * @param {Array<object>} items - the draft's items
 * @param {string} buildingId - the building's id
 * @returns {number} the item's index, or −1
 */
function demolitionOf(items, buildingId) {
  for (let index = 0; index < items.length; index++) {
    if (items[index].kind === 'demolish' && items[index].buildingId === buildingId) {
      return index;
    }
  }
  return -1;
}

/**
 * The tiles of a straight line from one tile towards another: along whichever way is further (across or down).
 *
 * @param {{x: number, y: number}} start - the first tile
 * @param {{x: number, y: number}} end - where the pointer is
 * @returns {Array<{x: number, y: number}>} the tiles, from the start
 */
function lineTiles(start, end) {
  const tiles = [];
  const across = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
  if (across) {
    const count = Math.abs(end.x - start.x) + 1;
    let step = 1;
    if (end.x < start.x) {
      step = -1;
    }
    for (let i = 0; i < count; i++) {
      tiles.push({ x: start.x + i * step, y: start.y });
    }
  } else {
    const count = Math.abs(end.y - start.y) + 1;
    let step = 1;
    if (end.y < start.y) {
      step = -1;
    }
    for (let i = 0; i < count; i++) {
      tiles.push({ x: start.x, y: start.y + i * step });
    }
  }
  return tiles;
}

/**
 * The rectangle between two tiles, inclusive.
 *
 * @param {{x: number, y: number}} first - one corner
 * @param {{x: number, y: number}} second - the opposite corner
 * @returns {{x: number, y: number, w: number, h: number}} the rectangle, in tiles
 */
export function rectangleBetween(first, second) {
  const left = Math.min(first.x, second.x);
  const top = Math.min(first.y, second.y);
  return { x: left, y: top, w: Math.abs(second.x - first.x) + 1, h: Math.abs(second.y - first.y) + 1 };
}

/**
 * Whether a tile is a road on the town's map now.
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {boolean} true for a road
 */
function isRoadNow(tile) {
  return tileAt(app.town, tile.x, tile.y) === 'road';
}

/**
 * The road tool's release: a click on a drafted new road takes it out; otherwise every tile of the line that isn't a
 * road already or drafted already becomes a new road item (a drafted removal on the way is taken out instead). Tiles
 * where a road can't go (water, a building) are drafted anyway and shown in red with the reason.
 *
 * @param {Array<{x: number, y: number}>} tiles - the line
 * @returns {void}
 */
function draftRoads(tiles) {
  const items = copyItems(build.draft.items);
  if (tiles.length === 1) {
    const drafted = roadItemAt(items, tiles[0].x, tiles[0].y, 'addRoad');
    if (drafted >= 0) {
      items.splice(drafted, 1);
      changeDraft(items);
      return;
    }
  }
  let changed = false;
  for (const tile of tiles) {
    if (roadItemAt(items, tile.x, tile.y, 'addRoad') >= 0) {
      continue;
    }
    const removal = roadItemAt(items, tile.x, tile.y, 'removeRoad');
    if (removal >= 0) {
      items.splice(removal, 1);
      changed = true;
      continue;
    }
    if (isRoadNow(tile)) {
      continue;
    }
    items.push({ kind: 'addRoad', x: tile.x, y: tile.y });
    changed = true;
  }
  if (changed) {
    changeDraft(items);
  }
}

/**
 * The remove-road tool's release: a click on a drafted removal takes it out; otherwise a drafted new road on the line
 * leaves the draft, and each existing road tile not already drafted becomes a removal item.
 *
 * @param {Array<{x: number, y: number}>} tiles - the line
 * @returns {void}
 */
function draftRemovals(tiles) {
  const items = copyItems(build.draft.items);
  if (tiles.length === 1) {
    const drafted = roadItemAt(items, tiles[0].x, tiles[0].y, 'removeRoad');
    if (drafted >= 0) {
      items.splice(drafted, 1);
      changeDraft(items);
      return;
    }
  }
  let changed = false;
  for (const tile of tiles) {
    const added = roadItemAt(items, tile.x, tile.y, 'addRoad');
    if (added >= 0) {
      items.splice(added, 1);
      changed = true;
      continue;
    }
    if (!isRoadNow(tile) || roadItemAt(items, tile.x, tile.y, 'removeRoad') >= 0) {
      continue;
    }
    items.push({ kind: 'removeRoad', x: tile.x, y: tile.y });
    changed = true;
  }
  if (changed) {
    changeDraft(items);
  }
}

/**
 * The index of the last drafted item of a line family (laid or taken up) on a tile, or −1.
 *
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {string} family - 'pylon' or 'pipe'
 * @param {string} [kind] - only items of this kind (such as 'addPylon' or 'removePipe')
 * @returns {number} the item's index, or −1
 */
function lineItemAt(items, x, y, family, kind) {
  const kinds = LINE_FAMILIES[family];
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if ((item.kind !== kinds.add && item.kind !== kinds.remove) || item.x !== x || item.y !== y) {
      continue;
    }
    if (!kind || item.kind === kind) {
      return index;
    }
  }
  return -1;
}

/**
 * Whether a line family's thing stands on a tile now (a pylon, a pipe).
 *
 * @param {string} family - 'pylon' or 'pipe'
 * @param {{x: number, y: number}} tile - the tile
 * @returns {boolean} true if one stands there
 */
function standsOn(family, tile) {
  if (family === 'pipe') {
    return hasPipe(app.town.map, tile.x, tile.y);
  }
  return hasPylon(app.town.map, tile.x, tile.y);
}

/**
 * Whether laying a line family's thing skips a tile: a building's (its lot carries power itself, and water reaches it
 * from the road beside it), and for pipes a road (it carries water already).
 *
 * @param {string} family - 'pylon' or 'pipe'
 * @param {{x: number, y: number}} tile - the tile
 * @returns {boolean} true if the tile is skipped
 */
function layingSkips(family, tile) {
  if (isBuiltOn(tile)) {
    return true;
  }
  return family === 'pipe' && isRoadNow(tile);
}

/**
 * Whether a building stands on a tile now (its lot carries power itself, so the pylon tool skips it).
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {boolean} true if a building stands there
 */
function isBuiltOn(tile) {
  const building = buildingAt(app.town, tile.x, tile.y);
  return Boolean(building && !building.gone);
}

/**
 * The pylon or pipe tool's release: a click on a drafted pylon (pipe) takes it out; otherwise each tile of the line
 * with none standing that laying doesn't skip becomes an item (a drafted removal on the way is taken out instead).
 * Tiles where one can't go (water) are drafted anyway and shown in red with the reason.
 *
 * @param {Array<{x: number, y: number}>} tiles - the line
 * @param {string} family - 'pylon' or 'pipe'
 * @returns {void}
 */
function draftLine(tiles, family) {
  const kinds = LINE_FAMILIES[family];
  const items = copyItems(build.draft.items);
  if (tiles.length === 1) {
    const drafted = lineItemAt(items, tiles[0].x, tiles[0].y, family, kinds.add);
    if (drafted >= 0) {
      items.splice(drafted, 1);
      changeDraft(items);
      return;
    }
  }
  let changed = false;
  for (const tile of tiles) {
    if (lineItemAt(items, tile.x, tile.y, family, kinds.add) >= 0) {
      continue;
    }
    const removal = lineItemAt(items, tile.x, tile.y, family, kinds.remove);
    if (removal >= 0) {
      items.splice(removal, 1);
      changed = true;
      continue;
    }
    if (standsOn(family, tile) || layingSkips(family, tile)) {
      continue;
    }
    items.push({ kind: kinds.add, x: tile.x, y: tile.y });
    changed = true;
  }
  if (changed) {
    changeDraft(items);
  }
}

/**
 * The remove-pylons (remove-pipes) tool's release: a click on a drafted removal takes it out; otherwise a drafted
 * pylon (pipe) on the line leaves the draft, and each one standing that isn't drafted already becomes a removal item.
 *
 * @param {Array<{x: number, y: number}>} tiles - the line
 * @param {string} family - 'pylon' or 'pipe'
 * @returns {void}
 */
function draftLineRemovals(tiles, family) {
  const kinds = LINE_FAMILIES[family];
  const items = copyItems(build.draft.items);
  if (tiles.length === 1) {
    const drafted = lineItemAt(items, tiles[0].x, tiles[0].y, family, kinds.remove);
    if (drafted >= 0) {
      items.splice(drafted, 1);
      changeDraft(items);
      return;
    }
  }
  let changed = false;
  for (const tile of tiles) {
    const added = lineItemAt(items, tile.x, tile.y, family, kinds.add);
    if (added >= 0) {
      items.splice(added, 1);
      changed = true;
      continue;
    }
    if (!standsOn(family, tile) || lineItemAt(items, tile.x, tile.y, family, kinds.remove) >= 0) {
      continue;
    }
    items.push({ kind: kinds.remove, x: tile.x, y: tile.y });
    changed = true;
  }
  if (changed) {
    changeDraft(items);
  }
}

/**
 * The transformer and town water tools' click: takes out a drafted transformer or town water works whose lot covers the
 * tile, or drafts a new one with the top-left tile of its lot there (shown in red with the reason if it can't go there).
 *
 * @param {{x: number, y: number}} tile - the tile clicked
 * @param {string} [kind] - 'transformer' (the default) or 'townWater'
 * @returns {void}
 */
function toggleTransformer(tile, kind) {
  const items = copyItems(build.draft.items);
  const drafted = transformerItemAt(items, tile.x, tile.y);
  if (drafted >= 0) {
    items.splice(drafted, 1);
  } else {
    items.push({ kind: kind || 'transformer', x: tile.x, y: tile.y });
  }
  changeDraft(items);
}

/**
 * The bulldozer's click: marks a building for demolition, or unmarks one already marked.
 *
 * @param {string} buildingId - the building's id
 * @returns {void}
 */
function toggleDemolition(buildingId) {
  const items = copyItems(build.draft.items);
  const drafted = demolitionOf(items, buildingId);
  if (drafted >= 0) {
    items.splice(drafted, 1);
  } else {
    items.push({ kind: 'demolish', buildingId });
  }
  changeDraft(items);
}

/**
 * The eraser's release: every drafted item inside a rectangle leaves the draft (a demolition or a transformer if any
 * tile of its lot is inside).
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {void}
 */
function eraseInside(rectangle) {
  /**
   * Whether a tile is inside the rectangle.
   *
   * @param {number} x - the tile's column
   * @param {number} y - the tile's row
   * @returns {boolean} true if inside
   */
  function inside(x, y) {
    return x >= rectangle.x && y >= rectangle.y && x < rectangle.x + rectangle.w && y < rectangle.y + rectangle.h;
  }
  const kept = build.draft.items.filter(function (item) {
    if (item.kind !== 'demolish' && !isLotItem(item)) {
      return !inside(item.x, item.y);
    }
    let lot = null;
    if (isLotItem(item)) {
      lot = transformerLot(item);
    } else {
      lot = lotOfBuilding(item.buildingId);
    }
    if (!lot) {
      return true;
    }
    const overlaps = lot.x < rectangle.x + rectangle.w && lot.x + lot.w > rectangle.x &&
      lot.y < rectangle.y + rectangle.h && lot.y + lot.h > rectangle.y;
    return !overlaps;
  });
  if (kept.length !== build.draft.items.length) {
    changeDraft(copyItems(kept));
  }
}

/**
 * The move tool's release: the drafted road item picked up moves to the tile it was dropped on.
 *
 * @param {number} index - the item's index in the draft
 * @param {{x: number, y: number}} tile - where it was dropped
 * @returns {void}
 */
function moveItem(index, tile) {
  const item = build.draft.items[index];
  if (!item || (item.x === tile.x && item.y === tile.y)) {
    return;
  }
  if (roadItemAt(build.draft.items, tile.x, tile.y) >= 0 || transformerItemAt(build.draft.items, tile.x, tile.y) >= 0) {
    // something is drafted there already
    return;
  }
  const items = copyItems(build.draft.items);
  items[index].x = tile.x;
  items[index].y = tile.y;
  changeDraft(items);
}

/**
 * A building's lot, if it is still standing.
 *
 * @param {string} buildingId - the building's id
 * @returns {{x: number, y: number, w: number, h: number}|null} the lot, or null
 */
function lotOfBuilding(buildingId) {
  const building = app.town.byId[buildingId];
  if (!building || building.gone || !building.lot) {
    return null;
  }
  return building.lot;
}

/**
 * Each drafted item's problem, in the draft's order (null for none), from the bill.
 *
 * @returns {Array<string|null>} the problems (empty before the first bill)
 */
function itemProblems() {
  if (!build.bill) {
    return [];
  }
  return build.bill.problems;
}

// ----- The map tool -----------------------------------------------------------------------------------------------------

/** Build mode's map tool (map.js setMapTool): presses on the map draft items with the chosen tool. */
const buildMapTool = {
  press(tile) {
    build.press = { start: tile, current: tile, movingIndex: -1, buildingId: null };
    if (build.tool === 'move') {
      build.press.movingIndex = roadItemAt(build.draft.items, tile.x, tile.y);
    } else if (build.tool === 'bulldoze') {
      const building = buildingAt(app.town, tile.x, tile.y);
      if (building && !building.gone) {
        build.press.buildingId = building.id;
      }
    }
  },
  drag(tile) {
    if (build.press) {
      build.press.current = tile;
    }
  },
  release(tile) {
    const press = build.press;
    build.press = null;
    if (!press) {
      return;
    }
    press.current = tile;
    if (build.tool === 'road') {
      draftRoads(lineTiles(press.start, press.current));
    } else if (build.tool === 'removeRoad') {
      draftRemovals(lineTiles(press.start, press.current));
    } else if (build.tool === 'pylon') {
      draftLine(lineTiles(press.start, press.current), 'pylon');
    } else if (build.tool === 'removePylon') {
      draftLineRemovals(lineTiles(press.start, press.current), 'pylon');
    } else if (build.tool === 'pipe') {
      draftLine(lineTiles(press.start, press.current), 'pipe');
    } else if (build.tool === 'removePipe') {
      draftLineRemovals(lineTiles(press.start, press.current), 'pipe');
    } else if (build.tool === 'transformer') {
      if (press.start.x === tile.x && press.start.y === tile.y) {
        toggleTransformer(tile);
      }
    } else if (build.tool === 'townWater') {
      if (press.start.x === tile.x && press.start.y === tile.y) {
        toggleTransformer(tile, 'townWater');
      }
    } else if (build.tool === 'bulldoze') {
      const building = buildingAt(app.town, tile.x, tile.y);
      if (press.buildingId && building && building.id === press.buildingId) {
        toggleDemolition(press.buildingId);
      }
    } else if (build.tool === 'move') {
      if (press.movingIndex >= 0) {
        moveItem(press.movingIndex, press.current);
      }
    } else if (build.tool === 'erase') {
      eraseInside(rectangleBetween(press.start, press.current));
    }
  },
  cancel() {
    build.press = null;
  },
  hoverText(tile) {
    return buildHoverText(tile);
  },
  scene() {
    return buildScene();
  },
};

/**
 * What the pointer's label says over a tile in build mode: a drafted item's problem, or what it is and costs; with the
 * bulldozer over a building, what demolishing it would cost; with the transformer tool over empty land, what one there
 * would cost and bring. Empty for the map's usual label.
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {string} the text, or ''
 */
function buildHoverText(tile) {
  const items = build.draft.items;
  const problems = itemProblems();
  const roadIndex = roadItemAt(items, tile.x, tile.y);
  if (roadIndex >= 0) {
    const item = items[roadIndex];
    if (problems[roadIndex]) {
      return `Can't build: ${problems[roadIndex]}`;
    }
    if (item.kind === 'addRoad') {
      return 'New road (drafted)';
    }
    return 'Road to be taken up (drafted)';
  }
  const transformerIndex = transformerItemAt(items, tile.x, tile.y);
  if (transformerIndex >= 0 && items[transformerIndex].kind === 'townWater') {
    if (problems[transformerIndex]) {
      return `Can't build a town water works here: ${problems[transformerIndex]}`;
    }
    return `Town water works (drafted): ${money(BUSINESS_TYPES.townWater.cost)}, ${townWaterText()}`;
  }
  if (transformerIndex >= 0) {
    if (problems[transformerIndex]) {
      return `Can't build a transformer here: ${problems[transformerIndex]}`;
    }
    const tier = draftedTiers()[transformerIndex];
    return `Transformer (drafted): ${money(tier.cost)}, ${tierText(tier)}`;
  }
  const pipeIndex = lineItemAt(items, tile.x, tile.y, 'pipe');
  if (pipeIndex >= 0 && (isPipeTool() || lineItemAt(items, tile.x, tile.y, 'pylon') < 0)) {
    if (problems[pipeIndex]) {
      return `Can't lay a pipe here: ${problems[pipeIndex]}`;
    }
    if (items[pipeIndex].kind === 'addPipe') {
      return `Pipe (drafted): ${money(SETTINGS.water.pipeCost)}, carries water between the roads and pipes beside it`;
    }
    return 'Pipe to be taken up (drafted)';
  }
  const pylonIndex = lineItemAt(items, tile.x, tile.y, 'pylon');
  if (pylonIndex >= 0) {
    if (problems[pylonIndex]) {
      return `Can't lay a pylon here: ${problems[pylonIndex]}`;
    }
    if (items[pylonIndex].kind === 'addPylon') {
      return `Pylon (drafted): ${money(SETTINGS.grid.pylonCost)}, carries power ${SETTINGS.grid.coverTiles} tiles around it`;
    }
    return 'Pylon to be taken up (drafted)';
  }
  if (isPylonTool()) {
    return pylonHereText(tile);
  }
  if (isPipeTool()) {
    return pipeHereText(tile);
  }
  const building = buildingAt(app.town, tile.x, tile.y);
  if (!building || building.gone) {
    if (build.tool === 'transformer') {
      return transformerHereText(tile);
    }
    if (build.tool === 'townWater') {
      return townWaterHereText(tile);
    }
    return '';
  }
  const demolition = demolitionOf(items, building.id);
  if (demolition >= 0) {
    if (problems[demolition]) {
      return `Can't demolish ${building.name}: ${problems[demolition]}`;
    }
    return `${building.name}: to be demolished for ${money(demolitionCost(building))}`;
  }
  if (build.tool === 'bulldoze') {
    if (building.kind === 'civic' || isTownOwned(building)) {
      return `${building.name}: the town owns it, so taking it down costs nothing`;
    }
    return `${building.name}: demolishing it costs ${money(demolitionCost(building))}`;
  }
  return '';
}

/**
 * What demolishing a building costs now (engine estimateItem: its value, paid to its owner; nothing for one the town
 * owns).
 *
 * @param {object} building - a business, home or civic building
 * @returns {number} $
 */
function demolitionCost(building) {
  return estimateItem(app.town, { kind: 'demolish', buildingId: building.id }).cost;
}

/**
 * The tier each drafted transformer would be built at, in the draft's order (as estimateDraft prices them: the
 * town's transformers standing, then each one earlier in the draft that can be built); null for other items and for
 * transformers that can't be built.
 *
 * @returns {Array<object|null>} one entry per item: {cost, capacity, jobs, upkeep} or null
 */
function draftedTiers() {
  const problems = itemProblems();
  let before = transformers(app.town).length;
  return build.draft.items.map(function (item, index) {
    if (item.kind !== 'transformer' || problems[index]) {
      return null;
    }
    const tier = transformerTier(before);
    before++;
    return tier;
  });
}

/**
 * What a transformer tier brings, in plain words: "brings up to 4.2 kW; no staff needed", or "brings up to 12.5 kW;
 * needs 1 operator (a town job paid from the fund)".
 *
 * @param {{capacity: number, jobs: number}} tier - the tier
 * @returns {string} the text
 */
function tierText(tier) {
  const most = rateText('power', hourlyRate('power', tier.capacity));
  if (!tier.jobs) {
    return `brings up to ${most}; no staff needed`;
  }
  let operators = `${tier.jobs} operators (town jobs paid from the fund)`;
  if (tier.jobs === 1) {
    operators = '1 operator (a town job paid from the fund)';
  }
  return `brings up to ${most}; needs ${operators}`;
}

/**
 * The transformer tool's label over an empty tile: what a transformer there would cost and bring, or why it can't go
 * there (on the town's map as it is, before the draft).
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function transformerHereText(tile) {
  const problem = lotProblem(app.town, tile.x, tile.y, CIVIC_TYPES.transformer.footprint);
  if (problem) {
    return `Can't build a transformer here: ${problem}`;
  }
  let drafted = 0;
  for (const tier of draftedTiers()) {
    if (tier) {
      drafted++;
    }
  }
  const tier = transformerTier(transformers(app.town).length + drafted);
  return `Transformer here: ${money(tier.cost)}, ${tierText(tier)}`;
}

/**
 * What a town water works is, in plain words, for the labels and the bill: who owns it, who sets its price and what
 * happens to its profit or loss.
 *
 * @returns {string} the text
 */
function townWaterText() {
  const line = BUSINESS_TYPES.townWater.lines[0];
  let price = 'starts at its cost price';
  if (townWaterWorks(app.town).length && townWaterPrice(app.town) !== null) {
    price = `charges the town’s price, ${unitPriceText('water', townWaterPrice(app.town))}`;
  }
  return `the town owns it; up to ${rateText('water', ratePerHour('water', line.maxOutput))} with ${line.maxCrew} operators; you set its price (it ${price}); its profit goes to the fund, which covers its losses`;
}

/**
 * The town water tool's label over an empty tile: what a town water works there would cost, or why it can't go there
 * (on the town's map as it is, before the draft).
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function townWaterHereText(tile) {
  const typeEntry = BUSINESS_TYPES.townWater;
  const problem = lotProblem(app.town, tile.x, tile.y, typeEntry.footprint, undefined, typeEntry.needsFreshWater);
  if (problem) {
    return `Can't build a town water works here: ${problem}`;
  }
  return `Town water works here: ${money(typeEntry.cost)}, ${townWaterText()}`;
}

/**
 * The pylon tools' label over a tile with nothing drafted on it: what a pylon there would cost, or why it can't go
 * there, or (to take up) what taking the pylon there up costs.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function pylonHereText(tile) {
  const prices = SETTINGS.grid;
  const building = buildingAt(app.town, tile.x, tile.y);
  if (building && !building.gone) {
    return `${building.name}: its lot carries power itself`;
  }
  if (build.tool === 'removePylon') {
    if (!hasPylon(app.town.map, tile.x, tile.y)) {
      return '';
    }
    if (prices.pylonRemoveCost > 0) {
      return `Pylon: taking it up costs ${money(prices.pylonRemoveCost)} and saves ${priceText(prices.pylonUpkeepPerDay)} a day`;
    }
    return `Pylon: taking it up costs nothing and saves ${priceText(prices.pylonUpkeepPerDay)} a day`;
  }
  if (hasPylon(app.town.map, tile.x, tile.y)) {
    return 'A pylon stands here';
  }
  const problem = addPylonProblem(app.town, tile.x, tile.y);
  if (problem) {
    return `Can't lay a pylon here: ${problem}`;
  }
  return `Pylon here: ${money(prices.pylonCost)}, and ${priceText(prices.pylonUpkeepPerDay)} a day; it carries power ${prices.coverTiles} tiles around it`;
}

/**
 * The pipe tools' label over a tile with nothing drafted on it: what a pipe there would cost, or why it can't go there,
 * or (to take up) what taking the pipe there up costs.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function pipeHereText(tile) {
  const prices = SETTINGS.water;
  if (build.tool === 'removePipe') {
    if (!hasPipe(app.town.map, tile.x, tile.y)) {
      return '';
    }
    if (prices.pipeRemoveCost > 0) {
      return `Pipe: taking it up costs ${money(prices.pipeRemoveCost)} and saves ${priceText(prices.pipeUpkeepPerDay)} a day`;
    }
    return `Pipe: taking it up costs nothing and saves ${priceText(prices.pipeUpkeepPerDay)} a day`;
  }
  const problem = addPipeProblem(app.town, tile.x, tile.y);
  if (problem) {
    return `Can't lay a pipe here: ${problem}`;
  }
  return `Pipe here: ${money(prices.pipeCost)}, and ${priceText(prices.pipeUpkeepPerDay)} a day; it carries water between the roads and pipes beside it`;
}

/**
 * What the map draws in build mode: the zone tints, the pipes laid, every drafted item (red where it has a problem:
 * roads, pylons, pipes, transformers and demolitions), and the line, moved tile or eraser rectangle being dragged.
 *
 * @returns {object} the scene (map.js setMapTool)
 */
function buildScene() {
  const items = build.draft.items;
  const problems = itemProblems();
  const press = build.press;
  const roads = [];
  const pylons = [];
  const pipes = [];
  const demolitions = [];
  const ghosts = [];
  items.forEach(function (item, index) {
    if (press && build.tool === 'move' && press.movingIndex === index) {
      return;
    }
    const problem = problems[index] || null;
    if (item.kind === 'addPylon' || item.kind === 'removePylon') {
      pylons.push({ x: item.x, y: item.y, remove: item.kind === 'removePylon', problem, pending: false });
      return;
    }
    if (item.kind === 'addPipe' || item.kind === 'removePipe') {
      pipes.push({ x: item.x, y: item.y, remove: item.kind === 'removePipe', problem, pending: false });
      return;
    }
    if (item.kind === 'transformer') {
      ghosts.push({ lot: transformerLot(item), icon: CIVIC_TYPES.transformer.icon, problem });
      return;
    }
    if (item.kind === 'townWater') {
      ghosts.push({ lot: transformerLot(item), icon: BUSINESS_TYPES.townWater.icons[0], problem });
      return;
    }
    if (item.kind === 'demolish') {
      const lot = lotOfBuilding(item.buildingId);
      if (lot) {
        demolitions.push({ lot, problem });
      }
      return;
    }
    roads.push({ x: item.x, y: item.y, remove: item.kind === 'removeRoad', problem, pending: false });
  });
  let rectangle = null;
  if (press && (build.tool === 'road' || build.tool === 'removeRoad')) {
    for (const tile of lineTiles(press.start, press.current)) {
      if (build.tool === 'road' && isRoadNow(tile)) {
        continue;
      }
      if (build.tool === 'removeRoad' && !isRoadNow(tile)) {
        continue;
      }
      roads.push({ x: tile.x, y: tile.y, remove: build.tool === 'removeRoad', problem: null, pending: true });
    }
  } else if (press && lineFamilyOfTool()) {
    const family = lineFamilyOfTool();
    const remove = isRemoveTool();
    let ghosts = pylons;
    if (family === 'pipe') {
      ghosts = pipes;
    }
    for (const tile of lineTiles(press.start, press.current)) {
      const standing = standsOn(family, tile);
      if (!remove && (standing || layingSkips(family, tile))) {
        continue;
      }
      if (remove && !standing) {
        continue;
      }
      ghosts.push({ x: tile.x, y: tile.y, remove, problem: null, pending: true });
    }
  } else if (press && build.tool === 'move' && press.movingIndex >= 0) {
    const item = items[press.movingIndex];
    roads.push({ x: press.current.x, y: press.current.y, remove: item.kind === 'removeRoad', problem: null, pending: true });
  } else if (press && build.tool === 'erase') {
    rectangle = Object.assign(rectangleBetween(press.start, press.current), { zone: 'none' });
  }
  let powerGrids = null;
  if (isPylonTool()) {
    powerGrids = build.gridPreview;
  }
  let waterNetworks = null;
  if (isPipeTool()) {
    waterNetworks = build.waterPreview;
  }
  return {
    zoneTints: !lineFamilyOfTool(), roads, pylons, pipes, demolitions, transformers: ghosts, rectangle, powerGrids,
    waterNetworks, showPipes: true,
  };
}

// ----- The bill panel ---------------------------------------------------------------------------------------------------

/**
 * An amount a day: whole dollars from $10, to the cent below.
 *
 * @param {number} value - $ a day
 * @returns {string} the text
 */
function dailyText(value) {
  if (Math.abs(value) >= 10) {
    return money(value);
  }
  return priceText(value);
}

/**
 * A count with its word: "1 tile", "42 tiles".
 *
 * @param {number} count - how many
 * @param {string} word - the word for one
 * @returns {string} the text
 */
function countText(count, word) {
  if (count === 1) {
    return `1 ${word}`;
  }
  return `${count} ${word}s`;
}

/**
 * Names in a list: the first few, then "and N more".
 *
 * @param {Array<string>} names - the names
 * @returns {string} the text
 */
function namesText(names) {
  const shown = names.slice(0, NAMES_SHOWN);
  let text = shown.join(', ');
  if (names.length > NAMES_SHOWN) {
    text += ` and ${names.length - NAMES_SHOWN} more`;
  }
  return text;
}

/**
 * One row of the bill: "Road, 42 tiles" and its cost.
 *
 * @param {{kind: string, label: string, count: number, cost: number}} row - the bill's row
 * @returns {string} the HTML
 */
function billRow(row) {
  if (row.kind === 'transformer' || row.kind === 'townWater') {
    let label = row.label;
    if (row.count > 1) {
      label = `${plural(row.label)} × ${row.count}`;
    }
    return `<tr><td>${label}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  const lineLabels = {
    addPylon: 'New pylons', removePylon: 'Pylons taken up', addPipe: 'New pipes', removePipe: 'Pipes taken up',
  };
  if (lineLabels[row.kind]) {
    return `<tr><td>${lineLabels[row.kind]}, ${row.count}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  let word = 'tile';
  if (row.kind === 'demolish') {
    word = 'building';
  }
  return `<tr><td>${row.label}, ${countText(row.count, word)}</td><td class="num">${money(row.cost)}</td></tr>`;
}

/**
 * A count in words as an ordinal: "1st", "2nd", "3rd", "4th", "11th", "22nd".
 *
 * @param {number} count - a whole number from 1
 * @returns {string} the text
 */
function ordinal(count) {
  const lastTwo = count % 100;
  if (lastTwo >= 11 && lastTwo <= 13) {
    return `${count}th`;
  }
  const last = count % 10;
  if (last === 1) {
    return `${count}st`;
  }
  if (last === 2) {
    return `${count}nd`;
  }
  if (last === 3) {
    return `${count}rd`;
  }
  return `${count}th`;
}

/**
 * What the drafted transformers would bring, one line each, and their upkeep: "The town's 1st transformer, $500:
 * brings up to 100 power a day; no staff needed."
 *
 * @returns {string} the HTML, or '' with no transformer that can be built in the draft
 */
function transformersHtml() {
  const standing = transformers(app.town);
  const lines = [];
  let upkeepAdded = 0;
  for (const tier of draftedTiers()) {
    if (!tier) {
      continue;
    }
    const number = standing.length + lines.length + 1;
    lines.push(`<li>The town’s ${ordinal(number)} transformer, ${money(tier.cost)}: ${tierText(tier)}.</li>`);
    upkeepAdded += tier.upkeep;
  }
  if (!lines.length) {
    return '';
  }
  let upkeepNow = 0;
  for (const transformer of standing) {
    upkeepNow += transformer.upkeep;
  }
  let html = `<ul class="bill-list">${lines.join('')}</ul>`;
  html += `<p class="facts">Transformers’ upkeep, from the fund: <b>${dailyText(upkeepNow)} a day</b> now → <b>${dailyText(upkeepNow + upkeepAdded)} a day</b> after. Power through them comes in, or goes out, up to their capacity a day.</p>`;
  return html;
}

/**
 * What the drafted town water works would be, one line for however many can be built: "Town water works, $8,000:
 * the town owns it; ...".
 *
 * @returns {string} the HTML, or '' with none in the draft that can be built
 */
function townWaterBillHtml() {
  const problems = itemProblems();
  let count = 0;
  build.draft.items.forEach(function (item, index) {
    if (item.kind === 'townWater' && !problems[index]) {
      count++;
    }
  });
  if (!count) {
    return '';
  }
  let what = 'A town water works';
  if (count > 1) {
    what = `${count} town water works`;
  }
  return `<ul class="bill-list"><li>${what}, ${money(BUSINESS_TYPES.townWater.cost)} each: ${townWaterText()}.</li></ul>`;
}

/**
 * What the bill's upkeep covers: road upkeep, and pylons' and pipes' once the town has any or the draft lays some (the
 * engine adds them together).
 *
 * @returns {string} 'Road upkeep', 'Road and pylon upkeep', 'Road and pipe upkeep' or 'Road, pylon and pipe upkeep'
 */
function upkeepLabel() {
  const map = app.town.map;
  const anyPylon = (map.pylons && map.pylons.includes(1)) || draftHasPylons();
  const anyPipe = (map.pipes && map.pipes.includes(1)) || draftHasPipes();
  if (anyPylon && anyPipe) {
    return 'Road, pylon and pipe upkeep';
  }
  if (anyPylon) {
    return 'Road and pylon upkeep';
  }
  if (anyPipe) {
    return 'Road and pipe upkeep';
  }
  return 'Road upkeep';
}

/**
 * What the drafted pipes do to the water networks: how many there are now and would be after ("2 now → 1 after: the
 * pipes join networks"), from the networks worked out on the draft's map.
 *
 * @returns {string} the HTML, or '' with no pipe in the draft
 */
function pipesHtml() {
  if (!draftHasPipes() || !build.waterPreview) {
    return '';
  }
  const before = waterNetworkMap(app.town).count;
  const after = build.waterPreview.count;
  let effect = 'no networks joined';
  if (after < before) {
    effect = 'the pipes join networks';
  } else if (after > before) {
    effect = 'new pipes stand on their own: lay more to join them to a road';
    if (build.draft.items.some(item => item.kind === 'removePipe')) {
      effect = 'taking pipes up splits a network, or new pipes stand on their own';
    }
  }
  return `<p class="facts">Water networks: <b>${before}</b> now → <b>${after}</b> after (${effect}). Each pipe costs ${money(SETTINGS.water.pipeCost)} and ${priceText(SETTINGS.water.pipeUpkeepPerDay)} a day.</p>`;
}

/**
 * What the drafted pylons do to the power grids: how many grids there are now and would be after ("2 now → 1 after:
 * the pylons join grids"), from the grids worked out on the draft's map.
 *
 * @returns {string} the HTML, or '' with no pylon in the draft
 */
function pylonsHtml() {
  if (!draftHasPylons() || !build.gridPreview) {
    return '';
  }
  const before = gridMap(app.town).count;
  const after = build.gridPreview.count;
  let effect = 'no grids joined';
  if (after < before) {
    effect = 'the pylons join grids';
  } else if (after > before) {
    effect = 'new pylons stand on their own: lay more to join them to a grid';
    if (build.draft.items.some(item => item.kind === 'removePylon')) {
      effect = 'taking pylons up splits a grid, or new pylons stand on their own';
    }
  }
  return `<p class="facts">Power grids: <b>${before}</b> now → <b>${after}</b> after (${effect}). Each pylon costs ${money(SETTINGS.grid.pylonCost)} and ${priceText(SETTINGS.grid.pylonUpkeepPerDay)} a day.</p>`;
}

/**
 * The draft's consequences as a list: buildings it would cut off, buildings it demolishes (and the households and jobs
 * in them), farms' and logging camps' land its roads would cut, and zoned tiles left with no road beside them.
 *
 * @param {object} consequences - the bill's consequences
 * @returns {string} the HTML
 */
function consequencesHtml(consequences) {
  const lines = [];
  if (consequences.cutOff.length) {
    lines.push(`<li class="bad">Cuts off ${namesText(consequences.cutOff)}: no road would lead from there to the road out, so nobody could get there and nothing would be delivered.</li>`);
  }
  if (consequences.demolished.length) {
    const effects = [];
    if (consequences.households) {
      effects.push(`${countText(consequences.households, 'household')} would move or leave town`);
    }
    if (consequences.jobs) {
      effects.push(`${countText(consequences.jobs, 'job')} would go`);
    }
    let effectText = '';
    if (effects.length) {
      effectText = `: ${effects.join(', and ')}`;
    }
    lines.push(`<li class="warn">Demolishes ${namesText(consequences.demolished)}${effectText}.</li>`);
  }
  // a road across a farm's fields or a logging camp's woods (stage 3g): "Cuts 12 tiles from Hill Farm (output −8%)"
  for (const cut of consequences.claimsCut || []) {
    lines.push(`<li class="warn">${cut.text.charAt(0).toUpperCase()}${cut.text.slice(1)}: its land beyond the road is let go at its next review.</li>`);
  }
  if (consequences.zonedWithoutRoad) {
    let pronoun = 'them';
    if (consequences.zonedWithoutRoad === 1) {
      pronoun = 'it';
    }
    lines.push(`<li class="warn">${countText(consequences.zonedWithoutRoad, 'zoned tile')} would be left with no road beside ${pronoun}, so nothing can be built there.</li>`);
  }
  if (!lines.length) {
    return '<p class="facts">Cuts nothing off and demolishes nothing.</p>';
  }
  return `<ul class="bill-list">${lines.join('')}</ul>`;
}

/**
 * The items that can't be built, each different reason once with how many items it stops: the first few, then "and N
 * more".
 *
 * @param {object} bill - the bill
 * @returns {string} the HTML, or '' when every item can be built
 */
function problemsHtml(bill) {
  if (!bill.problemCount) {
    return '';
  }
  const items = build.draft.items;
  const counts = new Map();
  bill.problems.forEach(function (problem, index) {
    if (!problem) {
      return;
    }
    const item = items[index];
    let what = 'New road';
    if (item.kind === 'removeRoad') {
      what = 'Taking up road';
    } else if (item.kind === 'addPylon') {
      what = 'Pylon';
    } else if (item.kind === 'removePylon') {
      what = 'Taking up a pylon';
    } else if (item.kind === 'addPipe') {
      what = 'Pipe';
    } else if (item.kind === 'removePipe') {
      what = 'Taking up a pipe';
    } else if (item.kind === 'transformer') {
      what = 'Transformer';
    } else if (item.kind === 'townWater') {
      what = 'Town water works';
    } else if (item.kind === 'demolish') {
      const building = app.town.byId[item.buildingId];
      let name = 'a building';
      if (building) {
        name = building.name;
      }
      what = `Demolishing ${name}`;
    }
    const text = `${what}: ${problem}`;
    counts.set(text, (counts.get(text) || 0) + 1);
  });
  const lines = [];
  for (const [text, count] of counts) {
    if (lines.length >= PROBLEMS_SHOWN) {
      break;
    }
    let times = '';
    if (count > 1) {
      times = ` (${count} tiles)`;
    }
    lines.push(`<li class="bad">${text}${times}</li>`);
  }
  if (counts.size > PROBLEMS_SHOWN) {
    lines.push(`<li class="bad">and ${counts.size - PROBLEMS_SHOWN} more</li>`);
  }
  let heading = 'One item can\'t be built (in red on the map; take it out to build)';
  if (bill.problemCount > 1) {
    heading = `${bill.problemCount} items can't be built (in red on the map; take them out to build)`;
  }
  return `<h4>${heading}</h4><ul class="bill-list">${lines.join('')}</ul>`;
}

/**
 * Draws the build flyout's bill, and enables undo, redo, discard and Build.
 *
 * @returns {void}
 */
function renderBuildPanel() {
  const bill = build.bill;
  const items = build.draft.items;
  element('#build-undo').disabled = !build.undoStack.length;
  element('#build-redo').disabled = !build.redoStack.length;
  element('#build-discard').disabled = !items.length;
  element('#build-commit').disabled = !(bill && bill.canCommit);
  if (!bill) {
    return;
  }
  let html = '';
  if (!items.length) {
    if (build.lastBuilt) {
      html += `<p class="status" style="--tone:var(--good)">${build.lastBuilt}</p>`;
    }
    html += '<p class="facts">Nothing drafted yet. Choose a tool and click or drag on the map.</p>';
    html += `<p class="facts">Town fund: <b>${money(bill.fundNow)}</b> · ${upkeepLabel().toLowerCase()} <b>${dailyText(bill.upkeepBefore)} a day</b></p>`;
    setHtml(element('#build-bill'), html);
    return;
  }
  html += '<h4>The bill</h4><table class="bill">';
  if (bill.rows.length) {
    html += bill.rows.map(billRow).join('');
  } else {
    html += '<tr><td class="none" colspan="2">Nothing in the draft can be built yet</td></tr>';
  }
  html += `<tr class="tot"><td>Total</td><td class="num">${money(bill.total)}</td></tr></table>`;
  html += transformersHtml();
  html += townWaterBillHtml();
  html += pylonsHtml();
  html += pipesHtml();
  html += `<p class="facts">${upkeepLabel()}: <b>${dailyText(bill.upkeepBefore)} a day</b> now → <b>${dailyText(bill.upkeepAfter)} a day</b> after</p>`;
  let fundAfterClass = '';
  if (bill.fundAfter < 0) {
    fundAfterClass = ' class="bad"';
  }
  html += `<p class="facts">Town fund: <b>${money(bill.fundNow)}</b> now → <b${fundAfterClass}>${money(bill.fundAfter)}</b> after</p>`;
  html += '<h4>What it would do</h4>' + consequencesHtml(bill.consequences);
  html += problemsHtml(bill);
  if (!bill.canCommit && bill.whyNot && !bill.problemCount) {
    html += `<p class="why-not">Can't build yet: ${bill.whyNot}.</p>`;
  }
  setHtml(element('#build-bill'), html);
}
