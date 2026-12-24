// build-mode.js: Build mode on the page (stage 3; stage 3j: one toolbar, zones joined in). The player drafts roads,
// zones, pylons, pipes, transformers, the town water works and demolitions as ghosts on the map, sees the bill, and
// presses Build. Opening the Build tool pauses the town (main.js runs nothing while app.buildMode is set) and leaving it
// lets the town run on. The draft is plain data (engine world/draft.js): a list of items. The bill and each item's
// problem come from the engine's estimateDraft, worked out again after every change; Build calls commitDraft.
//
// THE TOOLBAR (stage 3j, owner 20 Dec 2026: "like the well known CS/SimCity UI's where you can freely click between
// different types of infrastructure"). One bar at the bottom of the map, with a category for each kind of thing
// (TOOLBAR): Roads, Zones, Power, Water and Demolish. A category opens a small tray of its tools above the bar; picking a
// tool in any tray switches to it. NOTHING IS CHOSEN when build mode opens: with no tool the map pans, zooms and selects
// exactly as outside build mode (the draft's ghosts still draw). With a tool, a left press and drag on the map is the
// tool's; the wheel zooms, and the map pans with the right or middle button, a left drag with the space bar held, or
// the arrow or WASD keys (map.js). Escape drops the tool; a second Escape leaves build mode (the draft is kept).
// Undo, redo, the eraser, Discard, Build and Leave stay with the bill, in the build flyout.
//
// The tools, each drafting while chosen:
//   road         click a tile, or drag a straight line, to lay new road (existing road on the way is skipped); click
//                a drafted new road to take it out of the draft
//   move         drag a drafted road tile (new or to be taken up) to another tile
//   roadType     (stage 5) choose street, one-way, avenue or highway in the options above the tray, then click or drag
//                along road tiles to draft 'roadType' items: a one-way street goes the way the drag goes (a click uses
//                the arrow chosen); an avenue or highway is two tiles wide, running the way of the drag (a click: the
//                way the road runs), and its partner tile (south of a road across, east of one down) is drafted as new
//                road where it isn't road yet. Click a drafted one again to take it out
//   junctionControl
//                (stage 5) choose priority, all-way stop or lights in the options, then click a junction of three or
//                more roads to draft a 'junctionControl' item; click a drafted one again to take it out
//   residential, commercial, industrial, agricultural
//                drag a rectangle to zone it (a 'zone' item: free, built with the rest of the draft). The map tints
//                the zones as the draft leaves them; while dragging, the largest building of the zone that would fit
//                is drawn as a ghost ("fits a grocery"), or "too small for anything yet" (zone-tool.js)
//   dezone       drag a rectangle to take its zone off (a 'dezone' item): empty land costs nothing; a private building
//                standing on it is bought back at its value and demolished (the rectangle says which, and the bill)
//   pylon        click a tile, or drag a straight line, to lay a pylon on each tile (tiles with a pylon or a building
//                already are skipped: a lot carries power itself); click a drafted pylon to take it out. While it is
//                chosen the map tints the power grids as they would be with the draft built
//   transformer  click a tile to draft a transformer with the top-left tile of its lot there (each one dearer than the
//                last); click a drafted one to take it out
//   pipe         the same as pylons, for water pipes on land or forest (roads, which carry water already, and buildings
//                are skipped); the map tints the water networks as they would be, and the bill counts them
//   townWater    click a tile to draft a town water works there (beside a road and the river or a lake); click a
//                drafted one to take it out. Disabled, with the reason, when no lot on the map would do
//   demolish     one tool for everything (stage 3j): click or drag a straight line, and every road, pylon and pipe on
//                the tiles is drafted to be taken up (a drafted new one leaves the draft instead); click a building to
//                mark it for demolition, or unmark it. A private building is bought back at its value
//   erase        (in the flyout) drag a rectangle: every drafted item inside it leaves the draft
// Undo and redo keep a history of drafts (plain copies of the items list); Discard draft empties it (and can be undone).
// The draft stays while build mode is closed and the town runs on, and is checked afresh against the town when build
// mode opens again; a new game starts a new draft.

import {
  BUSINESS_TYPES, CIVIC_TYPES, ROAD_KINDS, SETTINGS, TRAFFIC, ZONE_LABELS, addPipeProblem, addPylonProblem, buildingAt,
  buildingCountWords,  buildingsDezonedBy, buyBackOf, checkDraft, commitDraft, estimateDraft, estimateItem, findLot, gridMap, hasPipe,
  hasPylon, junctionControlAt, lotProblem, needsZone, newDraft, partnerOf, roadGraphOf, roadKindAt,
  roadTypeAt, tileAt, tileKey, townPrice, townPriceMode, goodOfWorks, isTownBuiltType, transformerTier,
  transformers, waterNetworkMap, zoneAt,
} from '../engine/index.js';
import { app } from './state.js';
import { closeFlyout, onFlyout, openTool } from './controls.js';
import { refreshMapCursor, setMapTool } from './map.js';
import { money, plural, priceText } from './format.js';
import { hourlyRate, ratePerHour, rateText, unitPriceText } from './grid-report.js';
import { setHtml } from './panels.js';
import { renderZoneTool, zoneGhost } from './zone-tool.js';
import { noteZonesPainted } from './zone-hatch.js';

// how many names a consequence lists before "and N more"
const NAMES_SHOWN = 4;
// how many different problems the bill lists before "and N more"
const PROBLEMS_SHOWN = 4;
// how many buy-backs the bill lists by name before "and N more"
const BUY_BACKS_SHOWN = 6;

// the toolbar's categories, in order, and the tools in each one's tray (Demolish has one tool: no tray)
const TOOLBAR = [
  { key: 'roads', icon: '🛣️', label: 'Roads', tools: ['road', 'move', 'roadType', 'junctionControl'] },
  { key: 'zones', icon: '🖌️', label: 'Zones', tools: ['residential', 'lowDensity', 'commercial', 'industrial', 'agricultural', 'dezone'] },
  { key: 'power', icon: '⚡', label: 'Power', tools: ['pylon', 'transformer', 'townWind', 'townPower'] },
  { key: 'water', icon: '💧', label: 'Water', tools: ['pipe', 'townWater'] },
  { key: 'demolish', icon: '🚜', label: 'Demolish', tools: ['demolish'] },
];

// each tool's button: its icon and label (a zone tool shows its zone's colour instead of an icon)
const TOOL_BUTTONS = {
  road: { icon: '🛣️', label: 'Road' },
  move: { icon: '✋', label: 'Move' },
  roadType: { icon: '🚗', label: 'Road type' },
  junctionControl: { icon: '🚦', label: 'Junction' },
  residential: { label: 'Residential' },
  lowDensity: { label: 'Low density' },
  commercial: { label: 'Commercial' },
  industrial: { label: 'Industrial' },
  agricultural: { label: 'Agricultural' },
  dezone: { icon: '🧹', label: 'Dezone' },
  pylon: { icon: '🗼', label: 'Pylons' },
  transformer: { icon: '🔌', label: 'Transformer' },
  pipe: { icon: '🚰', label: 'Pipes' },
  townWater: { icon: '⛲', label: 'Town water works' },
  townWind: { icon: '🌬️', label: 'Wind farm' },
  townPower: { icon: '🏭', label: 'Oil power plant' },
  demolish: { icon: '🚜', label: 'Demolish' },
};

// each road type and junction control in words, for the options, the bill and the pointer's label
const ROAD_TYPE_WORDS = { street: 'Street', oneWay: 'One-way street', avenue: 'Avenue', highway: 'Highway' };
const CONTROL_WORDS = { priority: 'Priority (yield signs)', allWayStop: 'All-way stop', signal: 'Lights' };
// a one-way street's directions, as arrows
const DIRECTION_ARROWS = { E: '→', W: '←', N: '↑', S: '↓' };

// the zone tools: each paints its zone
const ZONE_TOOLS = ['residential', 'lowDensity', 'commercial', 'industrial', 'agricultural'];

// the draft item kinds the Demolish tool makes: the bill shows them as one row (engine bill.demolition)
const DEMOLISH_KINDS = ['removeRoad', 'removePylon', 'removePipe', 'demolish'];

// what the hint says with no tool chosen
const NO_TOOL_HINT = 'Choose a tool from the bar at the bottom of the map. With no tool, drag to move the map and click a building to open its card.';

// what each build tool's hint says
const TOOL_HINTS = {
  road: 'Click a tile, or drag a straight line, to draft new road. Click a drafted road to take it out again.',
  move: 'Drag a drafted road tile to another tile.',
  roadType: 'Choose a road type above, then click or drag along a road to make it that type. A one-way street goes the way you drag (a click uses the arrow chosen). An avenue or highway is two tiles wide and runs the way you drag: the tile beside it (south of a road running across, east of one running down) becomes road too. Street makes it a plain street again. Click a drafted one to take it out.',
  junctionControl: 'Choose a control above, then click a junction of three or four roads: yield signs on the side roads (priority), a stop sign on every road (all-way stop), or lights. Click a drafted one again to take it out.',
  residential: 'Drag a rectangle to zone it residential: houses and flats go up on it beside a road. Zoning is free and happens when you press Build.',
  lowDensity: 'Drag a rectangle to zone it low-density residential: only houses with gardens go up on it, never flats. Zoning is free and happens when you press Build.',
  commercial: 'Drag a rectangle to zone it commercial: shops and cafés open on it beside a road. Zoning is free and happens when you press Build.',
  industrial: 'Drag a rectangle to zone it industrial: workshops, and power and water works by the river. Zoning is free and happens when you press Build.',
  agricultural: 'Drag a rectangle to zone it agricultural: farms on clear land, logging camps in the woods. Zoning is free and happens when you press Build.',
  dezone: 'Drag a rectangle to take its zone off. Empty land costs nothing; a private building on it is bought back at its value and demolished, and a farm or logging camp loses the land.',
  pylon: 'Click a tile, or drag a straight line, to lay a pylon on each tile. Land near a pylon or a building carries power; a line of pylons joins two grids, or takes power out to new land. The map shows the grids as they would be. Click a drafted pylon to take it out.',
  transformer: 'Click a tile to draft a transformer: its 2×2 lot runs right and down from there and needs a road beside it. It brings power in from outside, and lets the town’s surplus out. Click a drafted one to take it out.',
  pipe: 'Click a tile, or drag a straight line, to lay a water pipe on each tile. Water flows along joined-up roads and pipes: pipes join two road networks into one water network, or bring water from one with a water works. The map shows the water networks as they would be. Click a drafted pipe to take it out.',
  townWater: 'Click a tile to draft a town water works: its 4×4 lot runs right and down from there, and needs a road beside it and the river or a lake beside it too (zoning doesn’t matter). The town owns it as a public utility; its price follows the market unless you set one. Click a drafted one to take it out.',
  townWind: 'Click a tile to draft a town wind farm: its 3×3 lot runs right and down from there and needs a road beside it. It makes up to 20 kW with no fuel, less as the wind drops. Click a drafted one to take it out.',
  townPower: 'Click a tile to draft a town oil power plant: its 4×4 lot runs right and down from there and needs a road beside it. It makes up to 50 kW round the clock, from oil that comes by truck. Click a drafted one to take it out.',
  demolish: 'Click or drag along roads, pylons and pipes to take them up; click a building to demolish it. A private building is bought back at its value, paid to its owner; the town’s own buildings cost nothing. Click a marked one again to unmark it.',
  erase: 'Drag a rectangle: every drafted item inside it leaves the draft.',
};

const build = {
  /** the draft being edited: {items: [...]} */
  draft: newDraft(),
  /** earlier items lists, newest last, for undo */
  undoStack: [],
  /** items lists undone, newest last, for redo */
  redoStack: [],
  /** the chosen tool (a key of TOOL_HINTS), or null for none: the map then moves and selects as outside build mode */
  tool: null,
  /** the toolbar category whose tray is open, or null */
  category: null,
  /** the bill for the draft as it is (estimateDraft), or null before build mode first opens */
  bill: null,
  /** the press on the map in progress: {start, current, movingIndex, buildingId}, or null */
  press: null,
  /** what the last Build did, in words, shown while the draft is empty; or null */
  lastBuilt: null,
  /** the power grids as they would be with the draft built (engine gridMap of the draft's map), worked out while the
   * pylon tool is chosen or the draft has pylons in it; or null */
  gridPreview: null,
  /** the water networks as they would be with the draft built (engine waterNetworkMap of the draft's map), worked out
   * while the pipe tool is chosen or the draft has pipes in it; or null */
  waterPreview: null,
  /** the zones as they would be with the draft built (the draft's map's zone layer), worked out while a zone tool is
   * chosen or the draft has zone items; or null */
  zonePreview: null,
  /** a count that goes up whenever the previews are worked out again (the zone ghost's cache key) */
  previewVersion: 0,
  /** the road type tool's choice: 'street', 'oneWay', 'avenue' or 'highway' */
  roadType: 'avenue',
  /** the way a one-way street drafted with a click goes: 'E', 'W', 'N' or 'S' (a drag goes the way it is dragged) */
  oneWayDir: 'E',
  /** the junction tool's choice: 'priority', 'allWayStop' or 'signal' */
  junctionControl: 'allWayStop',
};

// the tools that lay something on single tiles, a line at a time, and the Demolish tool that takes it up: their draft
// item kinds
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
 * Sets up build mode: the toolbar, its flyout opening and closing it, undo, redo, the eraser, discard, Build and leave,
 * and the keys (Escape, undo and redo).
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
  renderToolbar();
  onFlyout('fly-build', { opened: enterBuildMode, closed: leaveBuildMode });
  for (const button of document.querySelectorAll('[data-build-category]')) {
    button.addEventListener('click', function () {
      openCategory(button.dataset.buildCategory);
    });
  }
  for (const button of document.querySelectorAll('[data-build-tool]')) {
    button.addEventListener('click', function () {
      onToolButton(button.dataset.buildTool);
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
  chooseTool(null);
}

/**
 * Draws the toolbar's categories and a tray for each (hidden until its category opens it).
 *
 * @returns {void}
 */
function renderToolbar() {
  const categories = TOOLBAR.map(function (category) {
    let expanded = '';
    if (category.tools.length > 1) {
      expanded = ' aria-expanded="false"';
    }
    return `<button data-build-category="${category.key}"${expanded} aria-pressed="false">` +
      `<span class="ti" aria-hidden="true">${category.icon}</span><span class="tl">${category.label}</span></button>`;
  });
  element('#build-categories').innerHTML = categories.join('');
  const trays = TOOLBAR.filter(category => category.tools.length > 1).map(function (category) {
    const buttons = category.tools.map(toolButtonHtml);
    return `<div class="build-tray" data-build-tray="${category.key}" role="group" aria-label="${category.label}" hidden>` +
      `${buttons.join('')}</div>`;
  });
  // the road type and junction tools' choices, shown above the trays while one of them is chosen
  element('#build-trays').innerHTML = '<div class="build-tray" id="build-options" role="group" aria-label="Choices" hidden></div>' + trays.join('');
  element('#build-options').addEventListener('click', onOptionClick);
}

/**
 * Draws the choices of the road type or junction tool above the trays (hidden for any other tool): each road type
 * with its price a tile (and, for a one-way street, the arrows), or each junction control with its price and upkeep.
 *
 * @returns {void}
 */
function renderToolOptions() {
  const box = element('#build-options');
  if (!box) {
    return;
  }
  const prices = SETTINGS.treasury;
  let html = '';
  if (build.tool === 'roadType') {
    for (const type of Object.keys(ROAD_KINDS)) {
      let price = 'free';
      if (type !== 'street') {
        price = `${money(prices.roadTypes[type].buildPerTile)} a tile`;
      }
      html += `<button data-road-type="${type}" aria-pressed="${build.roadType === type}">${ROAD_TYPE_WORDS[type]} <small>${price}</small></button>`;
    }
    if (build.roadType === 'oneWay') {
      for (const dir of Object.keys(DIRECTION_ARROWS)) {
        html += `<button data-one-way-dir="${dir}" aria-pressed="${build.oneWayDir === dir}" title="A click makes the street one-way this way">${DIRECTION_ARROWS[dir]}</button>`;
      }
    }
  } else if (build.tool === 'junctionControl') {
    for (const control of Object.keys(CONTROL_WORDS)) {
      const price = prices.junctionControls[control];
      let upkeep = '';
      if (price.upkeepPerDay > 0) {
        upkeep = ` + ${priceText(price.upkeepPerDay)} a day`;
      }
      html += `<button data-junction-control="${control}" aria-pressed="${build.junctionControl === control}">${CONTROL_WORDS[control]} <small>${money(price.cost)}${upkeep}</small></button>`;
    }
  }
  box.hidden = !html;
  if (box.innerHTML !== html) {
    box.innerHTML = html;
  }
}

/**
 * A click among the road type or junction tool's choices.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onOptionClick(event) {
  const type = event.target.closest('[data-road-type]');
  const dir = event.target.closest('[data-one-way-dir]');
  const control = event.target.closest('[data-junction-control]');
  if (type) {
    build.roadType = type.dataset.roadType;
  } else if (dir) {
    build.oneWayDir = dir.dataset.oneWayDir;
  } else if (control) {
    build.junctionControl = control.dataset.junctionControl;
  } else {
    return;
  }
  renderToolOptions();
  const canvas = element('#map');
  if (canvas && app.buildMode) {
    canvas.focus({ preventScroll: true });
  }
}

/**
 * Chooses the road type tool's road type (for the smoke test and the console), or the junction tool's control.
 *
 * @param {{roadType?: string, oneWayDir?: string, junctionControl?: string}} choices - what to choose
 * @returns {void}
 */
export function chooseBuildOptions(choices) {
  if (choices.roadType) {
    build.roadType = choices.roadType;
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
 * One tool's button in a tray: its icon (or its zone's colour) and label.
 *
 * @param {string} tool - the tool
 * @returns {string} the HTML
 */
function toolButtonHtml(tool) {
  const look = TOOL_BUTTONS[tool];
  let mark = `<span class="ti" aria-hidden="true">${look.icon}</span>`;
  if (ZONE_TOOLS.includes(tool)) {
    mark = `<span class="zs" style="--zc:var(--zone-${tool})" aria-hidden="true"></span>`;
  }
  return `<button data-build-tool="${tool}" aria-pressed="false">${mark}${look.label}</button>`;
}

/**
 * Opens build mode: the town pauses, no tool is chosen (the map moves and selects as usual), the toolbar shows, and the
 * bill is worked out afresh.
 *
 * @returns {void}
 */
function enterBuildMode() {
  app.buildMode = true;
  build.press = null;
  build.category = null;
  chooseTool(null);
  setMapTool(buildMapTool);
  element('#build-banner').hidden = false;
  element('#build-toolbar').hidden = false;
  element('#view-map').classList.add('building');
  showTrays();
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
    button.title = 'A water works the town owns as a public utility, beside the river or a lake';
    return;
  }
  button.disabled = true;
  button.title = 'No free 4×4 lot has both a road and the river or a lake beside it: lay a road along the water first';
  if (build.tool === 'townWater') {
    chooseTool(null);
  }
}

/**
 * Closes build mode: the town runs on. The draft is kept for next time; the tool is dropped (none is chosen when build
 * mode opens again).
 *
 * @returns {void}
 */
function leaveBuildMode() {
  app.buildMode = false;
  build.press = null;
  build.category = null;
  chooseTool(null);
  setMapTool(null);
  element('#build-banner').hidden = true;
  element('#build-toolbar').hidden = true;
  element('#view-map').classList.remove('building');
  showTrays();
  if (hooks.afterLeave) {
    hooks.afterLeave();
  }
}

/**
 * Opens build mode with a zone tool chosen and the Zones tray open (from the "What the town wants" panel or an alert:
 * "zone some").
 *
 * @param {string} zone - a zone's name
 * @returns {void}
 */
export function openZoneTool(zone) {
  openTool('fly-build');
  build.category = 'zones';
  showTrays();
  if (ZONE_TOOLS.includes(zone)) {
    chooseTool(zone);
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
 * The tool chosen now, or null (for the smoke test and the console).
 *
 * @returns {string|null} the tool
 */
export function currentTool() {
  return build.tool;
}

// ----- The toolbar and the chosen tool ----------------------------------------------------------------------------------

/**
 * A toolbar category was clicked: Demolish (one tool) is chosen at once, or dropped if chosen; another category opens
 * its tray, or closes it if it was open.
 *
 * @param {string} key - the category's key
 * @returns {void}
 */
function openCategory(key) {
  const category = TOOLBAR.find(each => each.key === key);
  if (category.tools.length === 1) {
    build.category = null;
    showTrays();
    onToolButton(category.tools[0]);
    return;
  }
  if (build.category === key) {
    build.category = null;
  } else {
    build.category = key;
  }
  showTrays();
}

/**
 * Shows the open category's tray (and only it), and marks which category is open.
 *
 * @returns {void}
 */
function showTrays() {
  for (const tray of document.querySelectorAll('[data-build-tray]')) {
    tray.hidden = tray.dataset.buildTray !== build.category;
  }
  for (const button of document.querySelectorAll('[data-build-category]')) {
    if (button.hasAttribute('aria-expanded')) {
      button.setAttribute('aria-expanded', String(button.dataset.buildCategory === build.category));
    }
  }
}

/**
 * A tool's button was clicked: it is chosen (and the map takes the keys, so arrows and WASD pan it), or dropped if it
 * was chosen already.
 *
 * @param {string} tool - the tool
 * @returns {void}
 */
function onToolButton(tool) {
  if (build.tool === tool) {
    chooseTool(null);
    return;
  }
  chooseTool(tool);
  const canvas = element('#map');
  if (canvas && app.buildMode) {
    canvas.focus({ preventScroll: true });
  }
}

/**
 * The toolbar category a tool belongs to, or null (the eraser, in the flyout).
 *
 * @param {string|null} tool - the tool
 * @returns {string|null} the category's key
 */
function categoryOfTool(tool) {
  for (const category of TOOLBAR) {
    if (category.tools.includes(tool)) {
      return category.key;
    }
  }
  return null;
}

/**
 * Chooses a build tool (or none, with null), marks it and its category, and shows its hint and, for a zone tool, the
 * zone notes.
 *
 * @param {string|null} tool - a key of TOOL_HINTS, or null
 * @returns {void}
 */
function chooseTool(tool) {
  build.tool = tool;
  build.press = null;
  for (const button of document.querySelectorAll('[data-build-tool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.buildTool === tool));
  }
  const category = categoryOfTool(tool);
  for (const button of document.querySelectorAll('[data-build-category]')) {
    button.setAttribute('aria-pressed', String(button.dataset.buildCategory === category));
  }
  let hint = NO_TOOL_HINT;
  if (tool) {
    hint = TOOL_HINTS[tool];
  }
  element('#build-hint').textContent = hint;
  renderToolOptions();
  const zoneNotes = element('#build-zone-notes');
  if (zoneNotes) {
    zoneNotes.hidden = !isZoneTool();
    renderZoneTool();
  }
  refreshMapCursor();
  if (app.town && app.buildMode) {
    refreshPreviews();
  }
}

/**
 * The zone the chosen tool paints, or null (not a zone tool).
 *
 * @returns {string|null} the zone's name
 */
function zoneOfTool() {
  if (ZONE_TOOLS.includes(build.tool)) {
    return build.tool;
  }
  return null;
}

/**
 * Whether the chosen tool paints zones or takes them off.
 *
 * @returns {boolean} true for a zone tool or dezone
 */
function isZoneTool() {
  return zoneOfTool() !== null || build.tool === 'dezone';
}

/**
 * The line family of the chosen tool: 'pylon' for the pylon tool, 'pipe' for the pipe tool, or null.
 *
 * @returns {string|null} the family
 */
function lineFamilyOfTool() {
  if (build.tool === 'pylon') {
    return 'pylon';
  }
  if (build.tool === 'pipe') {
    return 'pipe';
  }
  return null;
}

/**
 * Whether the draft has any item of some kinds.
 *
 * @param {Array<string>} kinds - draft item kinds
 * @returns {boolean} true if it has one
 */
function draftHas(kinds) {
  return build.draft.items.some(item => kinds.includes(item.kind));
}

/**
 * Whether the draft lays or takes up any pipe.
 *
 * @returns {boolean} true if it has a pipe item
 */
function draftHasPipes() {
  return draftHas(['addPipe', 'removePipe']);
}

/**
 * Whether the draft lays or takes up any pylon.
 *
 * @returns {boolean} true if it has a pylon item
 */
function draftHasPylons() {
  return draftHas(['addPylon', 'removePylon']);
}

/**
 * Whether the draft paints or takes off any zone.
 *
 * @returns {boolean} true if it has a zone item
 */
function draftHasZones() {
  return draftHas(['zone', 'dezone']);
}

/**
 * Works out what the draft would leave, for the map: the power grids (while the pylon tool is chosen or the draft has
 * pylons), the water networks (the same for pipes) and the zones (while a zone tool is chosen or the draft has zone
 * items); otherwise forgets them.
 *
 * @returns {void}
 */
function refreshPreviews() {
  const wantsGrids = build.tool === 'pylon' || draftHasPylons();
  const wantsNetworks = build.tool === 'pipe' || draftHasPipes();
  const wantsZones = isZoneTool() || draftHasZones();
  build.gridPreview = null;
  build.waterPreview = null;
  build.zonePreview = null;
  build.previewVersion++;
  if (!wantsGrids && !wantsNetworks && !wantsZones) {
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
  if (wantsZones) {
    build.zonePreview = checked.view.map.zones;
  }
}

/**
 * Build mode's keys, while it is open and focus isn't in a text box: Escape drops the chosen tool (a second Escape,
 * with no tool, leaves build mode: main.js closes the flyout); undo with Ctrl+Z (⌘Z), redo with Ctrl+Shift+Z or
 * Ctrl+Y.
 *
 * @param {KeyboardEvent} event - the event
 * @returns {void}
 */
function onBuildKey(event) {
  if (!app.buildMode) {
    return;
  }
  const target = event.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  if (event.key === 'Escape') {
    if (build.tool) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chooseTool(null);
    }
    return;
  }
  if (!(event.ctrlKey || event.metaKey)) {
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
 * Works out the bill and the previews again and redraws the build flyout.
 *
 * @returns {void}
 */
function draftChanged() {
  if (!app.town) {
    return;
  }
  build.bill = estimateDraft(app.town, build.draft);
  refreshPreviews();
  renderBuildPanel();
}

/**
 * Builds the draft (the Build button): pays for it and changes the town at once (engine commitDraft). After it is
 * built the draft is empty and its history is cleared.
 *
 * @returns {void}
 */
function commit() {
  const zonesChanged = draftHasZones();
  const result = commitDraft(app.town, build.draft);
  if (!result.ok) {
    draftChanged();
    return;
  }
  if (zonesChanged) {
    noteZonesPainted();
  }
  const parts = result.bill.rows.map(builtText);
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
 * One row of a built bill in a few words, for the line after Build: "road × 3", "zoned 40 tiles".
 *
 * @param {{kind: string, label: string, count: number, tiles: number}} row - the bill's row
 * @returns {string} the words
 */
function builtText(row) {
  if (row.kind === 'zone' || row.kind === 'dezone') {
    return `${row.label.toLowerCase()} ${countText(row.tiles, 'tile')}`;
  }
  return `${row.label.toLowerCase()} × ${row.count}`;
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
  return item.kind === 'transformer' || isTownBuiltType(item.kind);
}

/**
 * Whether a draft item is a zone rectangle (painting a zone or taking it off).
 *
 * @param {object} item - a draft item
 * @returns {boolean} true for one
 */
function isZoneItem(item) {
  return item.kind === 'zone' || item.kind === 'dezone';
}

/**
 * The lot a drafted transformer or town works would stand on.
 *
 * @param {{kind: string, x: number, y: number}} item - the item (its top-left tile)
 * @returns {{x: number, y: number, w: number, h: number}} the lot, in tiles
 */
function transformerLot(item) {
  let footprint = CIVIC_TYPES.transformer.footprint;
  if (isTownBuiltType(item.kind)) {
    footprint = BUSINESS_TYPES[item.kind].footprint;
  }
  const [w, h] = footprint;
  return { x: item.x, y: item.y, w, h };
}

/**
 * The index of the last drafted transformer or town works whose lot covers a tile, or −1.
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
 * The part of a rectangle on the map, or null when none of it is.
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {{x: number, y: number, w: number, h: number}|null} the part on the map
 */
function onMap(rectangle) {
  const map = app.town.map;
  const left = Math.max(0, rectangle.x);
  const top = Math.max(0, rectangle.y);
  const right = Math.min(map.width, rectangle.x + rectangle.w);
  const bottom = Math.min(map.height, rectangle.y + rectangle.h);
  if (right <= left || bottom <= top) {
    return null;
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Whether two rectangles of tiles overlap.
 *
 * @param {{x: number, y: number, w: number, h: number}} first - one rectangle
 * @param {{x: number, y: number, w: number, h: number}} second - the other
 * @returns {boolean} true if they share a tile
 */
function overlaps(first, second) {
  return first.x < second.x + second.w && first.x + first.w > second.x &&
    first.y < second.y + second.h && first.y + first.h > second.y;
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
 * The index of the last drafted item of a kind on a tile, or −1.
 *
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {string} kind - the item kind ('roadType', 'junctionControl')
 * @returns {number} the item's index, or −1
 */
function itemOfKindAt(items, x, y, kind) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item.kind === kind && item.x === x && item.y === y) {
      return index;
    }
  }
  return -1;
}

/**
 * Whether a tile is road now or drafted as new road.
 *
 * @param {Array<object>} items - the draft's items
 * @param {{x: number, y: number}} tile - the tile
 * @returns {boolean} true if it is, or will be, road
 */
function isRoadOrDrafted(items, tile) {
  return isRoadNow(tile) || roadItemAt(items, tile.x, tile.y, 'addRoad') >= 0;
}

/**
 * The way a road runs through a tile, for an avenue or highway drafted with a click: across ('x') if it has road on
 * either side across, otherwise down ('y'); a tile of a wide road already keeps its way.
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {string} 'x' or 'y'
 */
function axisOfRoadAt(tile) {
  const kind = roadKindAt(app.town.map, tile.x, tile.y);
  if (kind && kind.axis) {
    return kind.axis;
  }
  if (isRoadNow({ x: tile.x - 1, y: tile.y }) || isRoadNow({ x: tile.x + 1, y: tile.y })) {
    return 'x';
  }
  return 'y';
}

/**
 * Whether a tile is already the kind of road an item would make it (so drafting it would change nothing).
 *
 * @param {object} item - a roadType item
 * @returns {boolean} true if it already is
 */
function isAlreadyKind(item) {
  const map = app.town.map;
  if (roadTypeAt(map, item.x, item.y) !== item.type) {
    return false;
  }
  const kind = roadKindAt(map, item.x, item.y);
  if (item.type === 'street') {
    return !kind;
  }
  if (item.type === 'oneWay') {
    return kind.dir === item.dir;
  }
  return Boolean(kind.axis) && kind.axis === item.axis;
}

/**
 * The road type tool's release: a click on a drafted road type of the chosen type takes it out; otherwise every road
 * tile of the line (road now or drafted) becomes a 'roadType' item of the chosen type, replacing any drafted before on
 * that tile, and skipping a tile that is that kind already. A one-way street goes the way of the drag (a click: the
 * arrow chosen); an avenue or highway runs the way of the drag (a click: the way the road runs), and its partner tile
 * is drafted as new road where it isn't road yet. A click on a tile that isn't road is drafted anyway, so its problem shows.
 *
 * @param {{x: number, y: number}} start - where the drag began
 * @param {{x: number, y: number}} end - where it ended
 * @returns {void}
 */
function draftRoadTypes(start, end) {
  const items = copyItems(build.draft.items);
  const tiles = lineTiles(start, end);
  const clicked = tiles.length === 1;
  const type = build.roadType;
  if (clicked) {
    const drafted = itemOfKindAt(items, start.x, start.y, 'roadType');
    if (drafted >= 0 && items[drafted].type === type) {
      removeRoadType(items, drafted);
      changeDraft(items);
      return;
    }
  }
  const across = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
  let dir = build.oneWayDir;
  let axis = axisOfRoadAt(start);
  if (!clicked && across) {
    axis = 'x';
    dir = 'E';
    if (end.x < start.x) {
      dir = 'W';
    }
  } else if (!clicked) {
    axis = 'y';
    dir = 'S';
    if (end.y < start.y) {
      dir = 'N';
    }
  }
  let changed = false;
  for (const tile of tiles) {
    if (!clicked && !isRoadOrDrafted(items, tile)) {
      continue;
    }
    const item = { kind: 'roadType', x: tile.x, y: tile.y, type };
    if (type === 'oneWay') {
      item.dir = dir;
    } else if (ROAD_KINDS[type] === 2) {
      item.axis = axis;
    }
    const drafted = itemOfKindAt(items, tile.x, tile.y, 'roadType');
    if (drafted >= 0) {
      removeRoadType(items, drafted);
      changed = true;
    }
    if (isAlreadyKind(item)) {
      continue;
    }
    if (item.axis) {
      const partner = partnerOf(tile.x, tile.y, item.axis);
      const onMap = partner.x >= 0 && partner.y >= 0 && partner.x < app.town.map.width && partner.y < app.town.map.height;
      // the partner tile becomes road too (where it can't, water or a building, the new road shows why in red)
      if (onMap && !isRoadOrDrafted(items, partner)) {
        items.push({ kind: 'addRoad', x: partner.x, y: partner.y, forRoadType: true });
      }
    }
    items.push(item);
    changed = true;
  }
  if (changed) {
    changeDraft(items);
  }
}

/**
 * Takes a drafted road type out of a list of items, with the new road it drafted for an avenue's or highway's partner
 * tile.
 *
 * @param {Array<object>} items - the items (changed in place)
 * @param {number} index - the roadType item's index
 * @returns {void}
 */
function removeRoadType(items, index) {
  const item = items[index];
  items.splice(index, 1);
  if (!item.axis) {
    return;
  }
  const partner = partnerOf(item.x, item.y, item.axis);
  const road = roadItemAt(items, partner.x, partner.y, 'addRoad');
  if (road >= 0 && items[road].forRoadType) {
    items.splice(road, 1);
  }
}

/**
 * The junction of three or more roads at a tile, or failing that beside it (an avenue's crossing spans two tiles), on
 * the town's road graph; or null.
 *
 * @param {{x: number, y: number}} tile - the tile clicked
 * @returns {{x: number, y: number, roads: number}|null} the junction's tile and how many roads meet there
 */
function junctionNear(tile) {
  const map = app.town.map;
  if (tile.x < 0 || tile.y < 0 || tile.x >= map.width || tile.y >= map.height) {
    return null;
  }
  const junctions = roadGraphOf(map).junctions;
  const here = junctions.get(tileKey(tile.x, tile.y));
  if (here && here.links.length >= 3) {
    return { x: here.x, y: here.y, roads: here.links.length };
  }
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = tile.x + dx;
      const y = tile.y + dy;
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
        continue;
      }
      const near = junctions.get(tileKey(x, y));
      if (near && near.links.length >= 3) {
        return { x: near.x, y: near.y, roads: near.links.length };
      }
    }
  }
  return null;
}

/**
 * The junction tool's click: on a junction (or beside one), drafts the chosen control there, replacing a different one
 * drafted before; a click on a drafted one of the same control takes it out. A click away from any junction drafts it
 * on the tile anyway, so its problem shows.
 *
 * @param {{x: number, y: number}} tile - the tile clicked
 * @returns {void}
 */
function draftJunctionControl(tile) {
  const items = copyItems(build.draft.items);
  const junction = junctionNear(tile);
  let at = tile;
  if (junction) {
    at = { x: junction.x, y: junction.y };
  }
  const drafted = itemOfKindAt(items, at.x, at.y, 'junctionControl');
  if (drafted >= 0) {
    const same = items[drafted].control === build.junctionControl;
    items.splice(drafted, 1);
    if (same) {
      changeDraft(items);
      return;
    }
  }
  if (junction && junctionControlAt(app.town.map, at.x, at.y) === build.junctionControl) {
    // it has that control already
    changeDraft(items);
    return;
  }
  items.push({ kind: 'junctionControl', x: at.x, y: at.y, control: build.junctionControl });
  changeDraft(items);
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
 * The standing building on a tile now, or null.
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {object|null} the building
 */
function standingBuildingAt(tile) {
  const building = buildingAt(app.town, tile.x, tile.y);
  if (building && !building.gone) {
    return building;
  }
  return null;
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
  if (standingBuildingAt(tile) !== null) {
    return true;
  }
  return family === 'pipe' && isRoadNow(tile);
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
 * The indexes of the drafted items on a tile of some kinds, highest first (so they can be taken out in turn).
 *
 * @param {Array<object>} items - the draft's items
 * @param {{x: number, y: number}} tile - the tile
 * @param {Array<string>} kinds - draft item kinds with x and y
 * @returns {Array<number>} the indexes
 */
function itemIndexesAt(items, tile, kinds) {
  const found = [];
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (kinds.includes(item.kind) && item.x === tile.x && item.y === tile.y) {
      found.push(index);
    }
  }
  return found;
}

/**
 * What the Demolish tool would take up on a tile now: road, a pylon and a pipe, for each that stands there and isn't
 * drafted to be taken up already.
 *
 * @param {Array<object>} items - the draft's items
 * @param {{x: number, y: number}} tile - the tile
 * @returns {Array<string>} draft item kinds: 'removeRoad', 'removePylon', 'removePipe'
 */
function removalsOn(items, tile) {
  const kinds = [];
  if (isRoadNow(tile) && roadItemAt(items, tile.x, tile.y, 'removeRoad') < 0) {
    kinds.push('removeRoad');
  }
  if (standsOn('pylon', tile) && lineItemAt(items, tile.x, tile.y, 'pylon', 'removePylon') < 0) {
    kinds.push('removePylon');
  }
  if (standsOn('pipe', tile) && lineItemAt(items, tile.x, tile.y, 'pipe', 'removePipe') < 0) {
    kinds.push('removePipe');
  }
  return kinds;
}

/**
 * The Demolish tool's release (stage 3j: one tool for everything). A click on a tile with drafted removals takes them
 * out; a click on a building marks it for demolition, or unmarks it. Otherwise, on every tile of the line, a drafted
 * new road, pylon or pipe leaves the draft, and every road, pylon and pipe standing there is drafted to be taken up.
 *
 * @param {{start: object, current: object, buildingId: (string|null)}} press - the press, from its first tile to its
 *   last
 * @returns {void}
 */
function draftDemolition(press) {
  const tiles = lineTiles(press.start, press.current);
  const items = copyItems(build.draft.items);
  if (tiles.length === 1) {
    const tile = tiles[0];
    const drafted = itemIndexesAt(items, tile, ['removeRoad', 'removePylon', 'removePipe']);
    if (drafted.length) {
      for (const index of drafted) {
        items.splice(index, 1);
      }
      changeDraft(items);
      return;
    }
    const building = standingBuildingAt(tile);
    if (press.buildingId && building && building.id === press.buildingId) {
      toggleDemolition(building.id);
      return;
    }
  }
  let changed = false;
  for (const tile of tiles) {
    const added = itemIndexesAt(items, tile, ['addRoad', 'addPylon', 'addPipe']);
    if (added.length) {
      for (const index of added) {
        items.splice(index, 1);
      }
      changed = true;
      continue;
    }
    for (const kind of removalsOn(items, tile)) {
      items.push({ kind, x: tile.x, y: tile.y });
      changed = true;
    }
  }
  if (changed) {
    changeDraft(items);
  }
}

/**
 * A zone tool's release: the rectangle dragged (its part on the map) becomes a 'zone' item of the tool's zone, or a
 * 'dezone' item.
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {void}
 */
function draftZone(rectangle) {
  const area = onMap(rectangle);
  if (!area) {
    return;
  }
  const items = copyItems(build.draft.items);
  if (build.tool === 'dezone') {
    items.push({ kind: 'dezone', x: area.x, y: area.y, w: area.w, h: area.h });
  } else {
    items.push({ kind: 'zone', x: area.x, y: area.y, w: area.w, h: area.h, zone: zoneOfTool() });
  }
  changeDraft(items);
}

/**
 * The transformer and town works tools' click: takes out a drafted transformer or town works whose lot covers the
 * tile, or drafts a new one with the top-left tile of its lot there (shown in red with the reason if it can't go there).
 *
 * @param {{x: number, y: number}} tile - the tile clicked
 * @param {string} [kind] - 'transformer' (the default) or a town works' file, e.g. 'townWind'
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
 * Marks a building for demolition, or unmarks one already marked (the Demolish tool's click on a building).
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
 * tile of its lot is inside, a zone rectangle if it overlaps).
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {void}
 */
function eraseInside(rectangle) {
  const kept = build.draft.items.filter(function (item) {
    let area = null;
    if (isZoneItem(item)) {
      area = item;
    } else if (isLotItem(item)) {
      area = transformerLot(item);
    } else if (item.kind === 'demolish') {
      area = lotOfBuilding(item.buildingId);
      if (!area) {
        return true;
      }
    } else {
      area = { x: item.x, y: item.y, w: 1, h: 1 };
    }
    return !overlaps(area, rectangle);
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

/** Build mode's map tool (map.js setMapTool): presses on the map draft items with the chosen tool; with none chosen the
 * map moves and selects as usual and only the draft's ghosts are drawn. */
const buildMapTool = {
  takesPresses() {
    return build.tool !== null;
  },
  press(tile) {
    build.press = { start: tile, current: tile, movingIndex: -1, buildingId: null };
    if (build.tool === 'move') {
      build.press.movingIndex = roadItemAt(build.draft.items, tile.x, tile.y);
    } else if (build.tool === 'demolish') {
      const building = standingBuildingAt(tile);
      if (building) {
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
    const clicked = press.start.x === tile.x && press.start.y === tile.y;
    if (build.tool === 'road') {
      draftRoads(lineTiles(press.start, press.current));
    } else if (build.tool === 'roadType') {
      draftRoadTypes(press.start, press.current);
    } else if (build.tool === 'junctionControl') {
      if (clicked) {
        draftJunctionControl(tile);
      }
    } else if (build.tool === 'pylon') {
      draftLine(lineTiles(press.start, press.current), 'pylon');
    } else if (build.tool === 'pipe') {
      draftLine(lineTiles(press.start, press.current), 'pipe');
    } else if (build.tool === 'transformer') {
      if (clicked) {
        toggleTransformer(tile);
      }
    } else if (isTownBuiltType(build.tool)) {
      if (clicked) {
        toggleTransformer(tile, build.tool);
      }
    } else if (build.tool === 'demolish') {
      draftDemolition(press);
    } else if (isZoneTool()) {
      draftZone(rectangleBetween(press.start, press.current));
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
  scene(hoverTile) {
    return buildScene(hoverTile);
  },
};

/**
 * What the pointer's label says over a tile in build mode: a drafted item's problem, or what it is and costs; with the
 * Demolish tool over a building, what taking it down would cost (its buy-back); with the transformer tool over empty
 * land, what one there would cost and bring; with a zone tool, the tile's zone as the draft leaves it. Empty for the
 * map's usual label (always, with no tool, unless a drafted item is there).
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {string} the text, or ''
 */
function buildHoverText(tile) {
  const items = build.draft.items;
  const problems = itemProblems();
  const typeIndex = itemOfKindAt(items, tile.x, tile.y, 'roadType');
  if (typeIndex >= 0 && (build.tool === 'roadType' || roadItemAt(items, tile.x, tile.y) < 0)) {
    const item = items[typeIndex];
    if (problems[typeIndex]) {
      return `Can't make it ${roadTypeText(item).toLowerCase()}: ${problems[typeIndex]}`;
    }
    const price = estimateItem(app.town, item);
    return `${roadTypeText(item)} (drafted): ${money(price.cost)}, upkeep ${signedDailyText(price.upkeepPerDay)} a day`;
  }
  const controlIndex = itemOfKindAt(items, tile.x, tile.y, 'junctionControl');
  if (controlIndex >= 0) {
    const item = items[controlIndex];
    if (problems[controlIndex]) {
      return `Can't set ${CONTROL_WORDS[item.control].toLowerCase()} here: ${problems[controlIndex]}`;
    }
    const price = estimateItem(app.town, item);
    return `${CONTROL_WORDS[item.control]} (drafted): ${money(price.cost)}, upkeep ${signedDailyText(price.upkeepPerDay)} a day`;
  }
  if (build.tool === 'roadType') {
    return roadTypeHereText(tile);
  }
  if (build.tool === 'junctionControl') {
    return junctionHereText(tile);
  }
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
  if (transformerIndex >= 0 && isTownBuiltType(items[transformerIndex].kind)) {
    const type = items[transformerIndex].kind;
    const typeEntry = BUSINESS_TYPES[type];
    if (problems[transformerIndex]) {
      return `Can't build a ${typeEntry.label.toLowerCase()} here: ${problems[transformerIndex]}`;
    }
    return `${typeEntry.label} (drafted): ${money(typeEntry.cost)}`;
  }
  if (transformerIndex >= 0) {
    if (problems[transformerIndex]) {
      return `Can't build a transformer here: ${problems[transformerIndex]}`;
    }
    const tier = draftedTiers()[transformerIndex];
    return `Transformer (drafted): ${money(tier.cost)}, ${tierText(tier)}`;
  }
  const pipeIndex = lineItemAt(items, tile.x, tile.y, 'pipe');
  if (pipeIndex >= 0 && (build.tool === 'pipe' || lineItemAt(items, tile.x, tile.y, 'pylon') < 0)) {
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
  if (build.tool === 'pylon') {
    return pylonHereText(tile);
  }
  if (build.tool === 'pipe') {
    return pipeHereText(tile);
  }
  const building = standingBuildingAt(tile);
  if (building) {
    const demolition = demolitionOf(items, building.id);
    if (demolition >= 0) {
      if (problems[demolition]) {
        return `Can't demolish ${building.name}: ${problems[demolition]}`;
      }
      return `${building.name}: to be demolished; it ${buyBackText(building)}`;
    }
    if (build.tool === 'demolish') {
      return `${building.name}: demolishing it ${buyBackText(building)}`;
    }
    if (build.tool === 'dezone' && needsZone(building)) {
      return `${building.name}: dezoning its land ${buyBackText(building)}`;
    }
  }
  if (isZoneTool()) {
    return zoneHereText(tile);
  }
  if (build.tool === 'demolish') {
    return demolishHereText(tile);
  }
  if (!building && build.tool === 'transformer') {
    return transformerHereText(tile);
  }
  if (!building && isTownBuiltType(build.tool)) {
    return townWorksHereText(build.tool, tile);
  }
  return '';
}

/**
 * A road type item in words: "One-way street →", "Avenue", "Street".
 *
 * @param {{type: string, dir?: string}} item - the item (or a tile's kind)
 * @returns {string} the words
 */
function roadTypeText(item) {
  if (item.type === 'oneWay' && item.dir) {
    return `${ROAD_TYPE_WORDS.oneWay} ${DIRECTION_ARROWS[item.dir]}`;
  }
  return ROAD_TYPE_WORDS[item.type] || item.type;
}

/**
 * An upkeep change a day with its sign: "+$1.25", "−$0.50", "$0".
 *
 * @param {number} value - $ a day
 * @returns {string} the text
 */
function signedDailyText(value) {
  if (value > 0.004) {
    return `+${dailyText(value)}`;
  }
  if (value < -0.004) {
    return `−${dailyText(-value)}`;
  }
  return '$0';
}

/**
 * What the pointer's label says over a tile with the road type tool: the road's type now and what the chosen type
 * would cost there, or that only a road can be given a type.
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {string} the text
 */
function roadTypeHereText(tile) {
  if (!isRoadNow(tile)) {
    return '';
  }
  const map = app.town.map;
  const kind = roadKindAt(map, tile.x, tile.y) || { type: 'street' };
  const now = roadTypeText({ type: roadTypeAt(map, tile.x, tile.y), dir: kind.dir });
  const chosen = { kind: 'roadType', x: tile.x, y: tile.y, type: build.roadType };
  const price = estimateItem(app.town, chosen);
  return `${now} now · as ${ROAD_TYPE_WORDS[build.roadType].toLowerCase()}: ${money(price.cost)}, upkeep ${signedDailyText(price.upkeepPerDay)} a day`;
}

/**
 * What the pointer's label says with the junction tool: the junction under it (or beside it), how many roads meet
 * there and its control now, and what the chosen control would cost; or that only a junction can have one.
 *
 * @param {{x: number, y: number}} tile - the tile
 * @returns {string} the text
 */
function junctionHereText(tile) {
  if (!isRoadNow(tile)) {
    return '';
  }
  const junction = junctionNear(tile);
  if (!junction) {
    return 'Not a junction: a stop sign or lights go where three or four roads meet';
  }
  const set = junctionControlAt(app.town.map, junction.x, junction.y);
  let now = `${CONTROL_WORDS[TRAFFIC.junctions.defaultControl] || 'no control'} (as every junction starts)`;
  if (set) {
    now = CONTROL_WORDS[set];
  }
  const price = SETTINGS.treasury.junctionControls[build.junctionControl];
  return `Junction of ${junction.roads} roads: ${now.charAt(0).toLowerCase()}${now.slice(1)} · ${CONTROL_WORDS[build.junctionControl].toLowerCase()}: ${money(price.cost)}`;
}

/**
 * What taking a building down costs, in words (engine buyBackOf): "buys it back for $1,400" for a private building,
 * "costs nothing (the town owns it)" for the town's own.
 *
 * @param {object} building - a business, home or civic building
 * @returns {string} the words
 */
function buyBackText(building) {
  const buyBack = buyBackOf(building);
  if (buyBack > 0) {
    return `buys it back for ${money(buyBack)}`;
  }
  return 'costs nothing (the town owns it)';
}

/**
 * A zone tool's label over a tile: its zone as the draft leaves it, and whether that is drafted.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function zoneHereText(tile) {
  const map = app.town.map;
  if (tile.x < 0 || tile.y < 0 || tile.x >= map.width || tile.y >= map.height) {
    return '';
  }
  const now = zoneAt(map, tile.x, tile.y);
  let after = now;
  if (build.zonePreview) {
    after = zoneAt({ width: map.width, height: map.height, zones: build.zonePreview }, tile.x, tile.y);
  }
  if (after !== now) {
    if (after === 'none') {
      return `${ZONE_LABELS[now]} zone, to be dezoned (drafted)`;
    }
    return `${ZONE_LABELS[after]} zone (drafted; ${ZONE_LABELS[now].toLowerCase()} now)`;
  }
  if (now === 'none') {
    return 'Not zoned';
  }
  return `${ZONE_LABELS[now]} zone`;
}

/**
 * The Demolish tool's label over a tile with no building: what taking up its road, pylon and pipe would cost.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text, or '' with nothing to take up
 */
function demolishHereText(tile) {
  const parts = [];
  let cost = 0;
  if (isRoadNow(tile)) {
    parts.push('road');
    cost += SETTINGS.treasury.roadRemovePerTile;
  }
  if (standsOn('pylon', tile)) {
    parts.push('a pylon');
    cost += SETTINGS.grid.pylonRemoveCost;
  }
  if (standsOn('pipe', tile)) {
    parts.push('a pipe');
    cost += SETTINGS.water.pipeRemoveCost;
  }
  if (!parts.length) {
    return '';
  }
  let costText = 'costs nothing';
  if (cost > 0) {
    costText = `costs ${money(cost)}`;
  }
  return `Taking up ${parts.join(' and ')} here ${costText}`;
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
 * What a transformer tier brings, in plain words: "brings up to 10 kW; no staff needed", or "brings up to 25 kW;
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
 * What one of the town's works is, in plain words, for the labels and the bill: a public utility (stage 3j), how much
 * it can make, and how its price is set.
 *
 * @param {string} type - its building file: 'townWater', 'townWind' or 'townPower'
 * @returns {string} the text
 */
function townWorksText(type) {
  const line = BUSINESS_TYPES[type].lines[0];
  const good = goodOfWorks(type);
  let price = 'its price follows the market (the rule private works use) unless you set one on its card or the Town screen';
  if (townPriceMode(app.town, good) === 'set' && townPrice(app.town, good) !== null) {
    price = `it charges the price you set, ${unitPriceText(good, townPrice(app.town, good))}`;
  }
  let most = `up to ${rateText(good, ratePerHour(good, line.maxOutput))} with ${line.maxCrew} ${line.maxCrew === 1 ? 'operator' : 'operators'}`;
  if (line.wind) {
    most = `${most}, less as the wind drops; no fuel`;
  } else if (good === 'power') {
    most = `${most}, steady; its oil comes by truck`;
  }
  return `${most}. The town owns it as a public utility (its takings go to the fund, its costs come from it, and it never closes); ${price}`;
}

/**
 * A town works tool's label over an empty tile: what one there would cost, or why it can't go there (on the town's map
 * as it is, before the draft).
 *
 * @param {string} type - its building file
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function townWorksHereText(type, tile) {
  const typeEntry = BUSINESS_TYPES[type];
  const problem = lotProblem(app.town, tile.x, tile.y, typeEntry.footprint, undefined, typeEntry.needsFreshWater);
  if (problem) {
    return `Can't build a ${typeEntry.label.toLowerCase()} here: ${problem}`;
  }
  return `${typeEntry.label} here: ${money(typeEntry.cost)}`;
}

/**
 * The pylon tool's label over a tile with nothing drafted on it: what a pylon there would cost, or why it can't go
 * there.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function pylonHereText(tile) {
  const prices = SETTINGS.grid;
  const building = standingBuildingAt(tile);
  if (building) {
    return `${building.name}: its lot carries power itself`;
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
 * The pipe tool's label over a tile with nothing drafted on it: what a pipe there would cost, or why it can't go there.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function pipeHereText(tile) {
  const prices = SETTINGS.water;
  if (hasPipe(app.town.map, tile.x, tile.y)) {
    return 'A pipe is laid here';
  }
  const problem = addPipeProblem(app.town, tile.x, tile.y);
  if (problem) {
    return `Can't lay a pipe here: ${problem}`;
  }
  return `Pipe here: ${money(prices.pipeCost)}, and ${priceText(prices.pipeUpkeepPerDay)} a day; it carries water between the roads and pipes beside it`;
}

/**
 * The private buildings a dezone rectangle would buy back, and what that comes to (on the town's map, leaving out
 * buildings already marked for demolition).
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {{buildings: Array<object>, total: number}} the buildings and their buy-backs in all
 */
function dezoneBuyBacks(rectangle) {
  const area = onMap(rectangle);
  const found = { buildings: [], total: 0 };
  if (!area) {
    return found;
  }
  for (const id of buildingsDezonedBy(app.town, area)) {
    if (demolitionOf(build.draft.items, id) >= 0) {
      continue;
    }
    const building = app.town.byId[id];
    found.buildings.push(building);
    found.total += buyBackOf(building);
  }
  return found;
}

/**
 * What the map draws in build mode: the zone tints (as the draft leaves them), the pipes laid, every drafted item (red
 * where it has a problem: roads, pylons, pipes, transformers and demolitions, a dezone's buildings among them), and the
 * line, moved tile or rectangle being dragged; and a plant about to be placed, with the buildings it would supply.
 *
 * @param {{x: number, y: number}|null} hoverTile - the tile under the pointer
 * @returns {object} the scene (map.js setMapTool)
 */
function buildScene(hoverTile) {
  const items = build.draft.items;
  const problems = itemProblems();
  const press = build.press;
  const roads = [];
  const pylons = [];
  const pipes = [];
  const demolitions = [];
  const ghosts = [];
  const roadTypes = [];
  const controls = [];
  let zoneGhosts = [];
  items.forEach(function (item, index) {
    if (press && build.tool === 'move' && press.movingIndex === index) {
      return;
    }
    const problem = problems[index] || null;
    if (item.kind === 'roadType') {
      roadTypes.push({ x: item.x, y: item.y, type: item.type, dir: item.dir, axis: item.axis, problem, pending: false });
      return;
    }
    if (item.kind === 'junctionControl') {
      controls.push({ x: item.x, y: item.y, control: item.control, problem });
      return;
    }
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
    if (isTownBuiltType(item.kind)) {
      ghosts.push({ lot: transformerLot(item), icon: BUSINESS_TYPES[item.kind].icons[0], problem });
      return;
    }
    if (item.kind === 'demolish') {
      const lot = lotOfBuilding(item.buildingId);
      if (lot) {
        demolitions.push({ lot, problem });
      }
      return;
    }
    if (isZoneItem(item)) {
      // a dezone's buildings are bought back and demolished (the zone itself shows in the tints)
      let demolished = [];
      if (build.bill && build.bill.demolishedBy && build.bill.demolishedBy[index]) {
        demolished = build.bill.demolishedBy[index];
      }
      for (const id of demolished) {
        const lot = lotOfBuilding(id);
        if (lot) {
          demolitions.push({ lot, problem });
        }
      }
      return;
    }
    roads.push({ x: item.x, y: item.y, remove: item.kind === 'removeRoad', problem, pending: false });
  });
  let rectangle = null;
  if (press && build.tool === 'roadType') {
    for (const ghost of pendingRoadTypes(press)) {
      roadTypes.push(ghost);
    }
  } else if (press && build.tool === 'road') {
    for (const tile of lineTiles(press.start, press.current)) {
      if (isRoadNow(tile)) {
        continue;
      }
      roads.push({ x: tile.x, y: tile.y, remove: false, problem: null, pending: true });
    }
  } else if (press && lineFamilyOfTool()) {
    const family = lineFamilyOfTool();
    let pending = pylons;
    if (family === 'pipe') {
      pending = pipes;
    }
    for (const tile of lineTiles(press.start, press.current)) {
      if (standsOn(family, tile) || layingSkips(family, tile)) {
        continue;
      }
      pending.push({ x: tile.x, y: tile.y, remove: false, problem: null, pending: true });
    }
  } else if (press && build.tool === 'demolish') {
    const tiles = lineTiles(press.start, press.current);
    for (const tile of tiles) {
      for (const kind of removalsOn(items, tile)) {
        const ghost = { x: tile.x, y: tile.y, remove: true, problem: null, pending: true };
        if (kind === 'removeRoad') {
          roads.push(ghost);
        } else if (kind === 'removePylon') {
          pylons.push(ghost);
        } else {
          pipes.push(ghost);
        }
      }
    }
    if (tiles.length === 1 && press.buildingId) {
      const lot = lotOfBuilding(press.buildingId);
      if (lot) {
        demolitions.push({ lot, problem: null });
      }
    }
  } else if (press && isZoneTool()) {
    rectangle = Object.assign(rectangleBetween(press.start, press.current), { zone: zoneOfTool() || 'none' });
    if (build.tool === 'dezone') {
      const buyBacks = dezoneBuyBacks(rectangle);
      for (const building of buyBacks.buildings) {
        demolitions.push({ lot: building.lot, problem: null });
      }
      if (buyBacks.buildings.length) {
        rectangle.note = `buys back ${namesText(buyBacks.buildings.map(each => each.name))} for ${money(buyBacks.total)}`;
      }
    } else {
      const ghost = zoneGhost(rectangle, { zones: build.zonePreview, version: build.previewVersion });
      if (ghost) {
        rectangle.fitText = ghost.text;
        if (ghost.lot) {
          zoneGhosts = [{ lot: ghost.lot, icon: ghost.icon, label: ghost.text }];
        }
      }
    }
  } else if (press && build.tool === 'move' && press.movingIndex >= 0) {
    const item = items[press.movingIndex];
    roads.push({ x: press.current.x, y: press.current.y, remove: item.kind === 'removeRoad', problem: null, pending: true });
  } else if (press && build.tool === 'erase') {
    rectangle = Object.assign(rectangleBetween(press.start, press.current), { zone: 'none' });
  }
  // a plant or transformer about to be placed: its ghost under the pointer, and every building it would supply
  let reached = [];
  const placing = supplyPlacing(hoverTile);
  if (placing) {
    ghosts.push({ lot: placing.lot, icon: placing.icon, problem: placing.problem, label: placing.label });
    reached = placing.reached;
  }
  let powerGrids = null;
  if (build.tool === 'pylon') {
    powerGrids = build.gridPreview;
  }
  let waterNetworks = null;
  if (build.tool === 'pipe') {
    waterNetworks = build.waterPreview;
  }
  let zoneTints = !lineFamilyOfTool();
  if (zoneTints && build.zonePreview) {
    zoneTints = build.zonePreview;
  }
  return {
    zoneTints, roads, pylons, pipes, demolitions, transformers: ghosts, zoneGhosts, rectangle, powerGrids,
    waterNetworks, showPipes: true, roadTypes, controls, reached,
  };
}

// what the plant about to be placed would supply, worked out last, and what it was for
const placingCache = { key: '', placing: null };

/**
 * The plant or transformer about to be placed with the chosen tool, under the pointer (stage 5b): its lot, its problem
 * if it can't go there, the power it would add, and the buildings on the grid it would join (with the rest of the draft
 * built), so the player sees who it would supply before paying for it. Null with another tool, off the map, or over
 * something already drafted.
 *
 * @param {{x: number, y: number}|null} tile - the tile under the pointer
 * @returns {{lot: object, icon: string, problem: (string|null), label: string, reached: Array<object>}|null} the
 *   ghost, its label and the lots it would supply
 */
function supplyPlacing(tile) {
  const isPower = build.tool === 'transformer' || (isTownBuiltType(build.tool) && goodOfWorks(build.tool) === 'power');
  if (!isPower || !tile || transformerItemAt(build.draft.items, tile.x, tile.y) >= 0) {
    return null;
  }
  const map = app.town.map;
  const key = `${build.tool}|${tile.x},${tile.y}|${build.previewVersion}|${build.draft.items.length}|${map.layoutVersion}|${map.roadsVersion}`;
  if (placingCache.key === key) {
    return placingCache.placing;
  }
  const item = { kind: build.tool, x: tile.x, y: tile.y };
  const items = build.draft.items.concat([item]);
  const checked = checkDraft(app.town, { items });
  const problem = checked.problems[items.length - 1];
  const lot = transformerLot(item);
  let icon = CIVIC_TYPES.transformer.icon;
  let added = 0;
  if (build.tool === 'transformer') {
    const before = transformers(app.town).length + build.draft.items.filter(each => each.kind === 'transformer').length;
    added = hourlyRate('power', transformerTier(before).capacity);
  } else {
    icon = BUSINESS_TYPES[build.tool].icons[0];
    added = ratePerHour('power', BUSINESS_TYPES[build.tool].lines[0].maxOutput);
  }
  let label = '';
  let reached = [];
  if (!problem) {
    const grids = gridMap({ map: checked.view.map });
    const number = grids.gridOfTile[lot.y * map.width + lot.x];
    const supplied = app.town.nodes.filter(node => !node.gone && node.lot && (node.kind === 'residence' || node.kind === 'firm') &&
      grids.gridOfTile[node.lot.y * map.width + node.lot.x] === number);
    reached = supplied.map(node => node.lot);
    const upTo = build.tool === 'townWind' ? 'Up to ' : '';
    const who = supplied.length ? `reaches ${buildingCountWords(supplied)}` : 'reaches nothing yet: lay pylons to it';
    label = `${upTo || '+'}${rateText('power', added)} · ${who}`;
  }
  placingCache.key = key;
  placingCache.placing = { lot, icon, problem, label, reached };
  return placingCache.placing;
}

/**
 * The road types a drag of the road type tool would draft, as ghosts while it is dragged: each road tile of the line,
 * a one-way street the way of the drag, an avenue or highway running that way.
 *
 * @param {{start: {x: number, y: number}, current: {x: number, y: number}}} press - the drag
 * @returns {Array<object>} the ghosts: {x, y, type, dir, axis, problem: null, pending: true}
 */
function pendingRoadTypes(press) {
  const tiles = lineTiles(press.start, press.current);
  const across = Math.abs(press.current.x - press.start.x) >= Math.abs(press.current.y - press.start.y);
  let axis = 'y';
  let dir = 'S';
  if (tiles.length === 1) {
    axis = axisOfRoadAt(press.start);
    dir = build.oneWayDir;
  } else if (across) {
    axis = 'x';
    dir = 'E';
    if (press.current.x < press.start.x) {
      dir = 'W';
    }
  } else if (press.current.y < press.start.y) {
    dir = 'N';
  }
  const ghosts = [];
  for (const tile of tiles) {
    if (!isRoadOrDrafted(build.draft.items, tile)) {
      continue;
    }
    const ghost = { x: tile.x, y: tile.y, type: build.roadType, dir: null, axis: null, problem: null, pending: true };
    if (build.roadType === 'oneWay') {
      ghost.dir = dir;
    } else if (ROAD_KINDS[build.roadType] === 2) {
      ghost.axis = axis;
    }
    ghosts.push(ghost);
  }
  return ghosts;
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
 * The zone every buildable 'zone' item in the draft paints, or null when they paint different zones.
 *
 * @returns {string|null} the zone's name
 */
function draftedZoneName() {
  const problems = itemProblems();
  const zones = new Set();
  build.draft.items.forEach(function (item, index) {
    if (item.kind === 'zone' && !problems[index]) {
      zones.add(item.zone);
    }
  });
  if (zones.size === 1) {
    return [...zones][0];
  }
  return null;
}

/**
 * The bill's rows as table rows: one per kind, with what the Demolish tool takes down as one row ("Demolish: 3 road
 * tiles, 2 pylons, 1 pipe, Hill Farm (buy back $8,000)") and zones by their tiles ("Zoned residential, 40 tiles").
 *
 * @param {object} bill - the bill
 * @returns {string} the HTML rows
 */
function billRowsHtml(bill) {
  const html = [];
  let demolishCost = 0;
  let demolishAt = -1;
  for (const row of bill.rows) {
    if (DEMOLISH_KINDS.includes(row.kind)) {
      demolishCost += row.cost;
      if (demolishAt < 0) {
        demolishAt = html.length;
        html.push('');
      }
      continue;
    }
    html.push(billRow(row, bill));
  }
  if (demolishAt >= 0) {
    html[demolishAt] = `<tr data-bill-row="demolish"><td>Demolish: ${bill.demolition.text}</td><td class="num">${money(demolishCost)}</td></tr>`;
  }
  return html.join('');
}

/**
 * One row of the bill: "Road, 42 tiles" and its cost.
 *
 * @param {{kind: string, label: string, count: number, tiles: number, cost: number}} row - the bill's row
 * @param {object} bill - the bill (for the buy-backs a dezone makes)
 * @returns {string} the HTML
 */
function billRow(row, bill) {
  if (row.kind === 'transformer' || isTownBuiltType(row.kind)) {
    let label = row.label;
    if (row.count > 1) {
      label = `${plural(row.label)} × ${row.count}`;
    }
    return `<tr><td>${label}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  if (row.kind === 'zone') {
    let label = 'Zoned';
    const zone = draftedZoneName();
    if (zone) {
      label = `Zoned ${ZONE_LABELS[zone].toLowerCase()}`;
    }
    return `<tr data-bill-row="zone"><td>${label}, ${countText(row.tiles, 'tile')}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  if (row.kind === 'dezone') {
    const buyBacks = bill.consequences.buyBacks.filter(each => each.by === 'dezone' && each.amount > 0).length;
    let buying = '';
    if (buyBacks) {
      buying = ` (buys back ${countText(buyBacks, 'building')})`;
    }
    return `<tr data-bill-row="dezone"><td>Dezoned, ${countText(row.tiles, 'tile')}${buying}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  if (row.kind === 'roadType') {
    return `<tr data-bill-row="roadType"><td>Road types: ${draftedCountsText('roadType')}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  if (row.kind === 'junctionControl') {
    return `<tr data-bill-row="junctionControl"><td>Junction controls: ${draftedCountsText('junctionControl')}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  const lineLabels = { addPylon: 'New pylons', addPipe: 'New pipes' };
  if (lineLabels[row.kind]) {
    return `<tr><td>${lineLabels[row.kind]}, ${row.count}</td><td class="num">${money(row.cost)}</td></tr>`;
  }
  return `<tr><td>${row.label}, ${countText(row.count, 'tile')}</td><td class="num">${money(row.cost)}</td></tr>`;
}

/**
 * The drafted road types or junction controls that can be built, counted by type in words: "avenue 6 (two tiles
 * wide), one-way street 3"; "all-way stop 1, lights 2".
 *
 * @param {string} kind - 'roadType' or 'junctionControl'
 * @returns {string} the words
 */
function draftedCountsText(kind) {
  const problems = itemProblems();
  const counts = new Map();
  build.draft.items.forEach(function (item, index) {
    if (item.kind !== kind || problems[index]) {
      return;
    }
    let word = '';
    if (kind === 'roadType') {
      word = ROAD_TYPE_WORDS[item.type].toLowerCase();
    } else {
      word = CONTROL_WORDS[item.control].toLowerCase();
    }
    counts.set(word, (counts.get(word) || 0) + 1);
  });
  const parts = [];
  for (const [word, count] of counts) {
    let wide = '';
    if (word === 'avenue' || word === 'highway') {
      wide = ' (two tiles wide)';
    }
    parts.push(`${word} ${count}${wide}`);
  }
  return parts.join(', ');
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
 * brings up to 10 kW; no staff needed."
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
  html += `<p class="facts">Transformers’ upkeep, from the fund: <b>${dailyText(upkeepNow)} a day</b> now → <b>${dailyText(upkeepNow + upkeepAdded)} a day</b> after. Power through them comes in, or goes out, up to their capacity.</p>`;
  return html;
}

/**
 * What the drafted town works would be, one line for each kind: "Town wind farm, $4,000: up to 20 kW ...".
 *
 * @returns {string} the HTML, or '' with none in the draft that can be built
 */
function townWorksBillHtml() {
  const problems = itemProblems();
  const counts = {};
  build.draft.items.forEach(function (item, index) {
    if (isTownBuiltType(item.kind) && !problems[index]) {
      counts[item.kind] = (counts[item.kind] || 0) + 1;
    }
  });
  const lines = Object.keys(counts).map(function (type) {
    const typeEntry = BUSINESS_TYPES[type];
    const what = counts[type] > 1 ? `${typeEntry.label} × ${counts[type]}` : typeEntry.label;
    return `<li>${what}, ${money(typeEntry.cost)} each: ${townWorksText(type)}.</li>`;
  });
  return lines.length ? `<ul class="bill-list">${lines.join('')}</ul>` : '';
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
    if (draftHas(['removePipe'])) {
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
    if (draftHas(['removePylon'])) {
      effect = 'taking pylons up splits a grid, or new pylons stand on their own';
    }
  }
  return `<p class="facts">Power grids: <b>${before}</b> now → <b>${after}</b> after (${effect}). Each pylon costs ${money(SETTINGS.grid.pylonCost)} and ${priceText(SETTINGS.grid.pylonUpkeepPerDay)} a day.</p>`;
}

/**
 * What the town buys back, one line a building: "House 5: buy back $1,400, paid to its owner" (the first few, then
 * "and N more").
 *
 * @param {Array<{id: string, name: string, amount: number}>} buyBacks - the bill's buy-backs
 * @returns {Array<string>} the list items' HTML
 */
function buyBackLines(buyBacks) {
  const paid = buyBacks.filter(each => each.amount > 0);
  const lines = paid.slice(0, BUY_BACKS_SHOWN).map(function (each) {
    return `<li class="warn" data-buy-back="${each.id}">${each.name}: buy back ${money(each.amount)}, paid to its owner</li>`;
  });
  if (paid.length > BUY_BACKS_SHOWN) {
    let rest = 0;
    for (const each of paid.slice(BUY_BACKS_SHOWN)) {
      rest += each.amount;
    }
    lines.push(`<li class="warn">and ${paid.length - BUY_BACKS_SHOWN} more, ${money(rest)}</li>`);
  }
  return lines;
}

/**
 * The draft's consequences as a list: buildings it would cut off, buildings it demolishes (and the households and jobs
 * in them), what it buys back, farms' and logging camps' land it would cut, and zoned tiles left with no road beside
 * them.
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
  for (const line of buyBackLines(consequences.buyBacks || [])) {
    lines.push(line);
  }
  // a road or a zone change across a farm's fields or a logging camp's woods: "Cuts 12 tiles from Hill Farm (output −8%)"
  for (const cut of consequences.claimsCut || []) {
    lines.push(`<li class="warn">${cut.text.charAt(0).toUpperCase()}${cut.text.slice(1)}: that land is let go at its next review.</li>`);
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
 * What a drafted item is, in a few words, for the list of problems.
 *
 * @param {object} item - a draft item
 * @returns {string} the words
 */
function itemWords(item) {
  const words = {
    addRoad: 'New road', removeRoad: 'Taking up road', addPylon: 'Pylon', removePylon: 'Taking up a pylon',
    addPipe: 'Pipe', removePipe: 'Taking up a pipe', transformer: 'Transformer', townWater: 'Town water works', townWind: 'Town wind farm',
    townPower: 'Town oil power plant',
    dezone: 'Dezoning', roadType: 'Road type', junctionControl: 'Junction control',
  };
  if (item.kind === 'zone') {
    return `Zoning ${ZONE_LABELS[item.zone].toLowerCase()}`;
  }
  if (item.kind === 'demolish') {
    const building = app.town.byId[item.buildingId];
    let name = 'a building';
    if (building) {
      name = building.name;
    }
    return `Demolishing ${name}`;
  }
  return words[item.kind] || item.kind;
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
    const text = `${itemWords(items[index])}: ${problem}`;
    counts.set(text, (counts.get(text) || 0) + 1);
  });
  const lines = [];
  for (const [text, count] of counts) {
    if (lines.length >= PROBLEMS_SHOWN) {
      break;
    }
    let times = '';
    if (count > 1) {
      times = ` (${count} times)`;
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
    html += '<p class="facts">Nothing drafted yet. Choose a tool from the bar at the bottom of the map, then click or drag on the map.</p>';
    html += `<p class="facts">Town fund: <b>${money(bill.fundNow)}</b> · ${upkeepLabel().toLowerCase()} <b>${dailyText(bill.upkeepBefore)} a day</b></p>`;
    setHtml(element('#build-bill'), html);
    return;
  }
  html += '<h4>The bill</h4><table class="bill">';
  if (bill.rows.length) {
    html += billRowsHtml(bill);
  } else {
    html += '<tr><td class="none" colspan="2">Nothing in the draft can be built yet</td></tr>';
  }
  html += `<tr class="tot"><td>Total</td><td class="num">${money(bill.total)}</td></tr></table>`;
  html += transformersHtml();
  html += townWorksBillHtml();
  html += pylonsHtml();
  html += pipesHtml();
  html += `<p class="facts" data-bill-upkeep>${upkeepLabel()}: <b>${dailyText(bill.upkeepBefore)} a day</b> now → <b>${dailyText(bill.upkeepAfter)} a day</b> after</p>`;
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
