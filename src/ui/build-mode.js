// build-mode.js: The build tools in the bar, and PROJECTS (stage 5c). A project is a named list of improvements, budgeted
// and built together: roads, road types, junctions, pylons, pipes, transformers, the town's own works, demolitions, and
// taking the zone off land with buildings on it. Choosing any of those tools starts a project, which pauses the town
// (main.js runs nothing while app.buildMode is set) and opens its panel at the right of the map: its name, what is in it,
// its cost against the fund, and what it would do. Build pays for it and builds it at once (engine commitDraft); Discard
// throws it away; Set aside keeps it for later and lets the town run (the panel comes back with the next build tool). A
// project with nothing in it closes by itself when its tool is dropped. The project is plain data (engine world/draft.js).
//
// ZONING IS NOT IN A PROJECT: the zone tools paint land live, free, with the town running. So do the conditions painted
// on zoned land (density, mixed use: config/zoning.jsonc).
//
// THE TOOLS. The bar has a button for each kind of thing (TOOLBAR), which opens a tray of its tools over the bar. With no
// tool the map pans, zooms and selects. With one, a left press and drag on the map is the tool's; the wheel zooms, and the
// map pans with the right or middle button, a left drag with the space bar held, or the arrow or WASD keys (map.js).
// Escape drops the tool; a second Escape sets the project aside.
//
// The zone tools, painting at once:
//   residential, commercial, industrial, agricultural
//                drag a rectangle to zone it. While dragging, the largest building of the zone that would fit is drawn
//                as a ghost ("fits a grocery"), or "too small for anything yet" (zone-tool.js)
//   condition:<key>
//                drag a rectangle to paint a condition on the zoned land in it; the ghost shows what would fit then
//   clearConditions
//                drag a rectangle to take every condition off, leaving the zones
//   dezone       drag a rectangle to take its zone off. Where a private building stands in it, that joins the project,
//                since the building is bought back at its value and demolished (the rectangle says which)
// The project's tools, each drafting while chosen:
//   road         click a tile, or drag a straight line, to lay new road (existing road on the way is skipped); click
//                a drafted new road to take it out of the draft
//   move         drag a drafted road tile (new or to be taken up) to another tile
//   roadType     choose street, one-way, avenue or highway in the options above the tray, then click or drag along road
//                tiles to make them that type. A one-way street goes the way of the drag (a click: the arrow chosen); an
//                avenue or highway is two tiles wide, running the way of the drag (a click: the way the road runs), and
//                its partner tile (south of a road across, east of one down) is drafted as new road where it isn't road
//                yet. Click a drafted one again to take it out
//   junctionControl
//                choose priority, all-way stop or lights in the options, then click a junction of three or more roads;
//                click a drafted one again to take it out
//   pylon        click a tile, or drag a straight line, to lay a pylon on each tile (tiles with a pylon or a building
//                already are skipped: a lot carries power itself); click a drafted pylon to take it out. The map tints
//                the power grids as they would be with the project built
//   transformer  click a tile to draft a transformer with the top-left tile of its lot there (each one dearer than the
//                last); click a drafted one to take it out
//   pipe         the same as pylons, for water pipes on land or forest (roads, which carry water already, and buildings
//                are skipped); the map tints the water networks as they would be
//   townWater, townWind, townPower
//                click a tile to draft one of the town's own works there; click a drafted one to take it out. The water
//                works is disabled, with the reason, when no lot on the map would do
//   demolish     click or drag a straight line, and every road, pylon and pipe on the tiles is drafted to be taken up (a
//                drafted new one leaves the draft instead); click a building to mark it for demolition, or unmark it. A
//                private building is bought back at its value
//   erase        (in the project's panel) drag a rectangle: every drafted item inside it leaves the project
// Undo and redo keep a history of the project's items (plain copies). A new game starts afresh.

import {
  BUSINESS_TYPES, CIVIC_TYPES, CONDITIONS, ROAD_KINDS, SETTINGS, TRAFFIC, ZONE_LABELS, addPipeProblem, addPylonProblem, buildingAt,
  buildingCountWords,  buildingsDezonedBy, buyBackOf, checkDraft, claimAt, commitDraft, conditionsAt, dezoneLand, estimateDraft, estimateItem, findLot, gridMap, hasPipe,
  hasPylon, junctionControlAt, lotProblem, needsZone, newDraft, paintLandCondition, partnerOf, roadGraphOf, roadKindAt,
  roadTypeAt, tileAt, tileKey, townPrice, townPriceMode, goodOfWorks, isTownBuiltType, transformerTier,
  transformers, waterNetworkMap, zoneAt, zoneLand,
} from '../engine/index.js';
import { app } from './state.js';
import { closeFlyout, showView } from './controls.js';
import { refreshMapCursor, setMapTool } from './map.js';
import { money, plural, priceText } from './format.js';
import { hourlyRate, ratePerHour, rateText, unitPriceText } from './grid-report.js';
import { setHtml } from './panels.js';
import { conditionGhost, zoneGhost } from './zone-tool.js';
import { noteZonesPainted, unusableText } from './zone-hatch.js';

// how many names a consequence lists before "and N more"
const NAMES_SHOWN = 4;
// how many different problems the bill lists before "and N more"
const PROBLEMS_SHOWN = 4;
// how many buy-backs the bill lists by name before "and N more"
const BUY_BACKS_SHOWN = 6;

// the zone tools: each paints its zone
const ZONE_TOOLS = ['residential', 'commercial', 'industrial', 'agricultural'];
// a condition's tool is named by its key in zoning.jsonc, after this
const CONDITION_TOOL = 'condition:';

/**
 * The tool that paints a condition.
 *
 * @param {{key: string}} condition - its entry in zoning.jsonc
 * @returns {string} the tool, e.g. 'condition:lowDensity'
 */
function conditionTool(condition) {
  return CONDITION_TOOL + condition.key;
}

// the build tools' categories, in the bar's order, and the tools in each one's tray (Demolish has one tool: no tray)
const TOOLBAR = [
  { key: 'zones', icon: '🖌️', label: 'Zones', tools: [...ZONE_TOOLS, ...CONDITIONS.map(conditionTool), 'clearConditions', 'dezone'] },
  { key: 'roads', icon: '🛣️', label: 'Roads', tools: ['road', 'move', 'roadType', 'junctionControl'] },
  { key: 'power', icon: '⚡', label: 'Power', tools: ['pylon', 'transformer', 'townWind', 'townPower'] },
  { key: 'water', icon: '💧', label: 'Water', tools: ['pipe', 'townWater'] },
  { key: 'demolish', icon: '🚜', label: 'Demolish', tools: ['demolish'] },
];

// each tool's button: its icon and label (a zone tool shows its zone's colour instead of an icon, and a condition's its
// pattern: toolButtonHtml)
const TOOL_BUTTONS = {
  road: { icon: '🛣️', label: 'Road' },
  move: { icon: '✋', label: 'Move' },
  roadType: { icon: '🚗', label: 'Road type' },
  junctionControl: { icon: '🚦', label: 'Junction' },
  residential: { label: 'Residential' },
  commercial: { label: 'Commercial' },
  industrial: { label: 'Industrial' },
  agricultural: { label: 'Agricultural' },
  clearConditions: { icon: '🧽', label: 'No conditions' },
  dezone: { icon: '🧹', label: 'No zone' },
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

// the draft item kinds the Demolish tool makes: the bill shows them as one row (engine bill.demolition)
const DEMOLISH_KINDS = ['removeRoad', 'removePylon', 'removePipe', 'demolish'];

// what each build tool's hint says
const TOOL_HINTS = {
  road: 'Click a tile, or drag a straight line, to draft new road. Click a drafted road to take it out again.',
  move: 'Drag a drafted road tile to another tile.',
  roadType: 'Choose a road type above, then click or drag along a road to make it that type. A one-way street goes the way you drag (a click uses the arrow chosen). An avenue or highway is two tiles wide and runs the way you drag: the tile beside it (south of a road running across, east of one running down) becomes road too. Street makes it a plain street again. Click a drafted one to take it out.',
  junctionControl: 'Choose a control above, then click a junction of three or four roads: yield signs on the side roads (priority), a stop sign on every road (all-way stop), or lights. Click a drafted one again to take it out.',
  residential: 'Drag to zone land for homes. Free, and at once.',
  commercial: 'Drag to zone land for shops and cafés. Free, and at once.',
  industrial: 'Drag to zone land for workshops, power plants and, by the river or a lake, water works. Free, and at once.',
  agricultural: 'Drag to zone land for farms (clear land) and logging camps (forest). Free, and at once.',
  clearConditions: 'Drag to take the conditions off land. Its zone stays.',
  dezone: 'Drag to take the zone off land. Free on empty land; a building on it would be bought back and demolished, so that joins a project.',
  pylon: 'Click a tile, or drag a straight line, to lay a pylon on each tile. Land near a pylon or a building carries power; a line of pylons joins two grids, or takes power out to new land. The map shows the grids as they would be. Click a drafted pylon to take it out.',
  transformer: 'Click a tile to draft a transformer: its 2×2 lot runs right and down from there and needs a road beside it. It brings power in from outside, and lets the town’s surplus out. Click a drafted one to take it out.',
  pipe: 'Click a tile, or drag a straight line, to lay a water pipe on each tile. Water flows along joined-up roads and pipes: pipes join two road networks into one water network, or bring water from one with a water works. The map shows the water networks as they would be. Click a drafted pipe to take it out.',
  townWater: 'Click a tile to draft a town water works: its 4×4 lot runs right and down from there, and needs a road beside it and the river or a lake beside it too (zoning doesn’t matter). The town owns it as a public utility; its price follows the market unless you set one. Click a drafted one to take it out.',
  townWind: 'Click a tile to draft a town wind farm: its 3×3 lot runs right and down from there and needs a road beside it. It makes up to 20 kW with no fuel, less as the wind drops. Click a drafted one to take it out.',
  townPower: 'Click a tile to draft a town oil power plant: its 4×4 lot runs right and down from there and needs a road beside it. It makes up to 50 kW round the clock, from oil that comes by truck. Click a drafted one to take it out.',
  demolish: 'Click or drag along roads, pylons and pipes to take them up; click a building to demolish it. A private building is bought back at its value, paid to its owner; the town’s own buildings cost nothing. Click a marked one again to unmark it.',
  erase: 'Drag a rectangle: every drafted item inside it leaves the draft.',
};

export const build = {
  /** the draft being edited: {items: [...]} */
  draft: newDraft(),
  /** earlier items lists, newest last, for undo */
  undoStack: [],
  /** items lists undone, newest last, for redo */
  redoStack: [],
  /** the chosen tool (a key of TOOL_HINTS), or null for none: the map then moves and selects */
  tool: null,
  /** the toolbar category whose tray is open, or null */
  category: null,
  /** the bill for the draft as it is (estimateDraft), or null before the first project */
  bill: null,
  /** the press on the map in progress: {start, current, movingIndex, buildingId}, or null */
  press: null,
  /** whether land was painted since the last automatic save */
  painted: false,
  /** the power grids as they would be with the draft built (engine gridMap of the draft's map), worked out while the
   * pylon tool is chosen or the draft has pylons in it; or null */
  gridPreview: null,
  /** the water networks as they would be with the draft built (engine waterNetworkMap of the draft's map), worked out
   * while the pipe tool is chosen or the draft has pipes in it; or null */
  waterPreview: null,
  /** the land as it would be with the draft built (the draft's map: its zones and conditions), worked out while the
   * draft takes a zone off land with buildings on it; or null */
  landPreview: null,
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
  afterPaint: null,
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
 * Sets up the build tools and projects: the bar's build buttons and their trays, the project's panel (its name, undo,
 * redo, the eraser, Build, Set aside and Discard), and the keys (Escape, undo and redo).
 *
 * @param {object} options - what this file calls back
 * @param {function(string): void} options.afterBuild - after a project was built, with what was built in words
 * @param {function(): void} options.afterPaint - after land was painted
 * @param {function(): void} options.afterLeave - after a project closed or a zone tool that painted was dropped (the page
 *   writes its automatic save then; a project not yet built is never part of it)
 * @returns {void}
 */
export function initBuildMode(options) {
  Object.assign(hooks, options);
  renderToolbar();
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
  element('#build-discard').addEventListener('click', discardProject);
  element('#build-commit').addEventListener('click', commit);
  element('#build-aside').addEventListener('click', closeProject);
  element('#project-name').addEventListener('input', function (event) {
    build.draft.name = event.target.value;
  });
  document.addEventListener('keydown', onBuildKey);
  chooseTool(null);
}

/**
 * Draws the build buttons in the bar and a tray for each over it (hidden until its button opens it), with a line above
 * the trays saying what the chosen tool does.
 *
 * @returns {void}
 */
function renderToolbar() {
  const categories = TOOLBAR.map(function (category) {
    let expanded = '';
    if (category.tools.length > 1) {
      expanded = ' aria-expanded="false"';
    }
    return `<button class="bb" data-build-category="${category.key}"${expanded} aria-pressed="false">` +
      `<span class="ti" aria-hidden="true">${category.icon}</span>${category.label}</button>`;
  });
  element('#build-categories').innerHTML = categories.join('');
  const trays = TOOLBAR.filter(category => category.tools.length > 1).map(function (category) {
    const buttons = category.tools.map(function (tool, index) {
      // the zones, their conditions and what takes them off are set apart
      const before = category.tools[index - 1];
      const apart = index > 0 && isConditionTool(tool) !== isConditionTool(before);
      return (apart ? '<span class="sep" aria-hidden="true"></span>' : '') + toolButtonHtml(tool);
    });
    return `<div class="build-tray" data-build-tray="${category.key}" role="group" aria-label="${category.label}" hidden>` +
      `${buttons.join('')}</div>`;
  });
  // the road type and junction tools' choices, shown above the trays while one of them is chosen
  element('#build-trays').innerHTML = '<p class="tray-hint" id="build-hint" hidden></p>' +
    '<div class="build-tray" id="build-options" role="group" aria-label="Choices" hidden></div>' + trays.join('');
  element('#build-options').addEventListener('click', onOptionClick);
}

/**
 * Draws the choices of the road type or junction tool above the trays (hidden for any other tool): each road type
 * with its price a tile (and, for a one-way street, the arrows), or each junction control with its price and upkeep.
 *
 * @returns {void}
 */
export function renderToolOptions() {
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
  focusMap();
}

/**
 * Whether a tool paints a condition or takes them off.
 *
 * @param {string} tool - the tool
 * @returns {boolean} true if it does
 */
function isConditionTool(tool) {
  return tool === 'clearConditions' || tool.startsWith(CONDITION_TOOL);
}

/**
 * Moves the keyboard's focus to the map, so the arrow and WASD keys pan it while a tool is in hand.
 *
 * @returns {void}
 */
function focusMap() {
  element('#map').focus({ preventScroll: true });
}

/**
 * One tool's button in a tray: its icon (or its zone's colour, or its condition's pattern) and label.
 *
 * @param {string} tool - the tool
 * @returns {string} the HTML
 */
function toolButtonHtml(tool) {
  if (tool.startsWith(CONDITION_TOOL)) {
    const condition = conditionOf(tool);
    return `<button data-build-tool="${tool}" aria-pressed="false" title="${condition.says}">` +
      `<span class="cp ${condition.pattern}" aria-hidden="true"></span>${condition.label}</button>`;
  }
  const look = TOOL_BUTTONS[tool];
  let mark = `<span class="ti" aria-hidden="true">${look.icon}</span>`;
  if (ZONE_TOOLS.includes(tool)) {
    mark = `<span class="zs" style="--zc:var(--zone-${tool})" aria-hidden="true"></span>`;
  }
  return `<button data-build-tool="${tool}" aria-pressed="false">${mark}${look.label}</button>`;
}

/**
 * The condition a condition tool paints.
 *
 * @param {string} tool - the tool, e.g. 'condition:lowDensity'
 * @returns {object} its entry in zoning.jsonc
 */
function conditionOf(tool) {
  return CONDITIONS.find(condition => conditionTool(condition) === tool);
}

/**
 * Opens the project's panel, starting a project if there is none: the town pauses and the bill is worked out afresh.
 *
 * @returns {void}
 */
function openProject() {
  if (!build.draft.name) {
    const built = app.town.projects || [];
    build.draft.name = `Project ${built.length + 1}`;
  }
  app.buildMode = true;
  element('#project-name').value = build.draft.name;
  element('#project').hidden = false;
  element('#workspace').classList.add('project-open');
  checkTownWaterTool();
  draftChanged();
}

/**
 * Enables the town water works tool when some lot on the map would do (beside a road and the river or a lake, free
 * land), and disables it with the reason when none would. Checked when the Water tray or a project opens (it looks over
 * the whole map, so not after every change to the draft).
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
 * Closes the project's panel and lets the town run on. What was drafted is kept (Set aside, or a second Escape) unless it
 * was built or thrown away first; the tool is dropped.
 *
 * @returns {void}
 */
function closeProject() {
  app.buildMode = false;
  build.press = null;
  element('#project').hidden = true;
  element('#workspace').classList.remove('project-open');
  chooseTool(null);
  hooks.afterLeave();
}

/**
 * Whether a tool drafts into the project (every one but those that paint land at once).
 *
 * @param {string|null} tool - the tool
 * @returns {boolean} true if it does
 */
function isProjectTool(tool) {
  return tool !== null && !ZONE_TOOLS.includes(tool) && !isConditionTool(tool) && tool !== 'dezone';
}

/**
 * Chooses a zone tool, with the Zones tray open (from the "What the town wants" panel or an alert: "zone some").
 *
 * @param {string} zone - a zone's name
 * @returns {void}
 */
export function openZoneTool(zone) {
  closeFlyout();
  showView('map');
  build.category = 'zones';
  showTrays();
  if (ZONE_TOOLS.includes(zone)) {
    chooseTool(zone);
  }
}

/**
 * Starts afresh with no project and no history (a new game: the old project names the old town's buildings).
 *
 * @returns {void}
 */
export function resetBuildMode() {
  build.draft = newDraft();
  build.undoStack = [];
  build.redoStack = [];
  build.press = null;
  build.bill = null;
  build.painted = false;
  if (app.buildMode) {
    closeProject();
  }
}

// ----- The toolbar and the chosen tool ----------------------------------------------------------------------------------

/**
 * A build button in the bar was clicked: Demolish (one tool) is chosen at once, or dropped if chosen; another opens its
 * tray, or closes it (dropping its tool) if it was open.
 *
 * @param {string} key - the category's key
 * @returns {void}
 */
function openCategory(key) {
  const category = TOOLBAR.find(each => each.key === key);
  closeFlyout();
  showView('map');
  if (category.tools.length === 1) {
    build.category = null;
    showTrays();
    onToolButton(category.tools[0]);
    return;
  }
  if (build.category === key) {
    build.category = null;
    chooseTool(null);
  } else {
    build.category = key;
    if (key === 'water') {
      checkTownWaterTool();
    }
    showTrays();
  }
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
  focusMap();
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
 * Chooses a build tool (or none, with null), marks it and its category, and says what it does. A tool that drafts opens
 * the project (and pauses the town). With none chosen, a project with nothing in it closes.
 *
 * @param {string|null} tool - a tool of TOOLBAR, 'erase', or null
 * @returns {void}
 */
function chooseTool(tool) {
  if (tool === null && app.buildMode && !build.draft.items.length) {
    closeProject();
    return;
  }
  build.tool = tool;
  build.press = null;
  if (isProjectTool(tool) && !app.buildMode) {
    openProject();
  }
  // the map is the tools' while one is chosen or a project's ghosts are to be drawn
  setMapTool(tool || app.buildMode ? buildMapTool : null);
  for (const button of document.querySelectorAll('[data-build-tool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.buildTool === tool));
  }
  const category = categoryOfTool(tool);
  if (category && category !== build.category) {
    build.category = category;
  }
  showTrays();
  for (const button of document.querySelectorAll('[data-build-category]')) {
    button.setAttribute('aria-pressed', String(button.dataset.buildCategory === category));
  }
  renderHint();
  renderToolOptions();
  refreshMapCursor();
  if (app.town && app.buildMode) {
    refreshPreviews();
  }
  if (build.painted && !paintsLand()) {
    // land painted with a tool now dropped is worth an automatic save
    build.painted = false;
    hooks.afterLeave();
  }
}

/**
 * Says what the chosen tool does, over the trays, and for a tool that paints land how many zoned tiles nothing could be
 * built on (hatched red on the map). The page calls it whenever it refreshes its numbers.
 *
 * @returns {void}
 */
export function renderHint() {
  const line = element('#build-hint');
  let html = '';
  if (build.tool && build.tool.startsWith(CONDITION_TOOL)) {
    html = `${conditionOf(build.tool).says}. Drag over zoned land. Free, and at once; it changes only what is built next.`;
  } else if (build.tool) {
    html = TOOL_HINTS[build.tool];
  }
  if (paintsLand() && app.town) {
    const unusable = unusableText();
    if (unusable) {
      html += ` <span class="bad">${unusable}</span>`;
    }
  }
  line.hidden = !html;
  setHtml(line, html);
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
 * Whether the chosen tool paints land at once: a zone, a condition, or taking either off.
 *
 * @returns {boolean} true if it does
 */
function paintsLand() {
  return build.tool !== null && !isProjectTool(build.tool);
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
 * Works out what the draft would leave, for the map: the power grids (while the pylon tool is chosen or the draft has
 * pylons), the water networks (the same for pipes) and the land (while the draft takes zones off); otherwise forgets
 * them.
 *
 * @returns {void}
 */
function refreshPreviews() {
  const wantsGrids = build.tool === 'pylon' || draftHasPylons();
  const wantsNetworks = build.tool === 'pipe' || draftHasPipes();
  const wantsLand = draftHas(['dezone']);
  build.gridPreview = null;
  build.waterPreview = null;
  build.landPreview = null;
  build.previewVersion++;
  if (!wantsGrids && !wantsNetworks && !wantsLand) {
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
  if (wantsLand) {
    build.landPreview = checked.view.map;
  }
}

/**
 * The build tools' keys, when focus isn't in a text box: Escape drops the chosen tool, then closes its tray, then sets the
 * project aside (an open panel or card goes first: main.js); in a project, undo with Ctrl+Z (⌘Z) and redo with
 * Ctrl+Shift+Z or Ctrl+Y.
 *
 * @param {KeyboardEvent} event - the event
 * @returns {void}
 */
function onBuildKey(event) {
  const target = event.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  if (event.key === 'Escape') {
    if (!build.tool && !build.category && !app.buildMode) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (build.tool) {
      chooseTool(null);
    } else if (build.category) {
      build.category = null;
      showTrays();
    } else {
      closeProject();
    }
    return;
  }
  if (!app.buildMode || !(event.ctrlKey || event.metaKey)) {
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
export function copyItems(items) {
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
export function changeDraft(items) {
  build.undoStack.push(copyItems(build.draft.items));
  build.redoStack = [];
  build.draft.items = items;
  draftChanged();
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
 * Throws the project away and lets the town run on. Its history is kept, so undo in the next project brings its items
 * back.
 *
 * @returns {void}
 */
function discardProject() {
  if (build.draft.items.length) {
    build.undoStack.push(copyItems(build.draft.items));
    build.redoStack = [];
  }
  build.draft = newDraft();
  closeProject();
}

/**
 * Works out the bill and the previews again and redraws the project's panel.
 *
 * @returns {void}
 */
function draftChanged() {
  if (!app.town || !app.buildMode) {
    return;
  }
  build.bill = estimateDraft(app.town, build.draft);
  refreshPreviews();
  renderBuildPanel();
}

/**
 * Builds the project (the Build button): pays for it and changes the town at once (engine commitDraft), then closes it, so
 * the town runs on.
 *
 * @returns {void}
 */
function commit() {
  if (!build.draft.name.trim()) {
    build.draft.name = `Project ${(app.town.projects || []).length + 1}`;
  }
  const result = commitDraft(app.town, build.draft);
  if (!result.ok) {
    draftChanged();
    return;
  }
  if (draftHas(['dezone'])) {
    noteZonesPainted();
  }
  const parts = result.bill.rows.map(builtText);
  const built = `Built ${build.draft.name}: ${parts.join(', ')}, for ${money(result.bill.total)}.`;
  build.draft = newDraft();
  build.undoStack = [];
  build.redoStack = [];
  closeProject();
  hooks.afterBuild(built);
}

/**
 * One row of a built bill in a few words, for the notice after Build: "road × 3", "dezoned 40 tiles".
 *
 * @param {{kind: string, label: string, count: number, tiles: number}} row - the bill's row
 * @returns {string} the words
 */
function builtText(row) {
  if (row.kind === 'dezone') {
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
 * A land tool's release: the rectangle dragged (its part on the map) is painted at once. Taking the zone off land with a
 * private building on it joins the project instead (a 'dezone' item), since the building is bought back.
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {void}
 */
function paintLand(rectangle) {
  const area = onMap(rectangle);
  if (!area) {
    return;
  }
  let changed = 0;
  if (build.tool === 'dezone') {
    const result = dezoneLand(app.town, area);
    changed = result.changed;
    if (result.buildings.length) {
      openProject();
      const items = copyItems(build.draft.items);
      items.push({ kind: 'dezone', x: area.x, y: area.y, w: area.w, h: area.h });
      changeDraft(items);
    }
  } else if (build.tool === 'clearConditions') {
    changed = paintLandCondition(app.town, area, null);
  } else if (isConditionTool(build.tool)) {
    changed = paintLandCondition(app.town, area, conditionOf(build.tool).key);
  } else {
    changed = zoneLand(app.town, area, build.tool);
  }
  if (!changed) {
    return;
  }
  build.painted = true;
  noteZonesPainted();
  if (app.buildMode) {
    // the project's bill may count land the paint changed (a farm's fields its road would cut)
    draftChanged();
  }
  hooks.afterPaint();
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
 * tile of its lot is inside, a dezone rectangle if it overlaps).
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @returns {void}
 */
function eraseInside(rectangle) {
  const kept = build.draft.items.filter(function (item) {
    let area = null;
    if (item.kind === 'dezone') {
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

/** The build tools' map tool (map.js setMapTool): presses on the map paint land or draft items with the chosen tool; with
 * none chosen the map moves and selects as usual and only the project's ghosts are drawn. */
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
    } else if (paintsLand()) {
      paintLand(rectangleBetween(press.start, press.current));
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
 * What the pointer's label says over a tile with a build tool or in a project: a drafted item's problem, or what it is and costs; with the
 * Demolish tool over a building, what taking it down would cost (its buy-back); with the transformer tool over empty
 * land, what one there would cost and bring; with a tool that paints land, the tile's zone and conditions. Empty for the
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
  if (paintsLand()) {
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
 * A land tool's label over a tile: its zone and the conditions on it, and whether the project would take them off.
 *
 * @param {{x: number, y: number}} tile - the tile under the pointer
 * @returns {string} the text
 */
function zoneHereText(tile) {
  const map = app.town.map;
  const zone = zoneAt(map, tile.x, tile.y);
  if (zone === 'none') {
    return 'Not zoned';
  }
  const painted = conditionsAt(map, tile.x, tile.y);
  const words = CONDITIONS.filter(condition => painted.includes(condition.key)).map(condition => condition.label.toLowerCase());
  let text = [ZONE_LABELS[zone], ...words].join(' · ');
  if (build.landPreview && zoneAt(build.landPreview, tile.x, tile.y) === 'none') {
    text += ' (to be dezoned)';
  }
  return text;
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
  let price = 'its price follows the market (the rule private works use) unless you set one on its card or the Budget page';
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
 * What the map draws with a build tool or in a project: the land's zones and conditions (as the project leaves them), the pipes laid, every drafted item (red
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
    if (item.kind === 'dezone') {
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
  } else if (press && paintsLand()) {
    const painting = landPainting(rectangleBetween(press.start, press.current));
    rectangle = painting.rectangle;
    zoneGhosts = painting.zoneGhosts;
    for (const building of painting.boughtBack) {
      demolitions.push({ lot: building.lot, problem: null });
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
  let land = null;
  if (!lineFamilyOfTool()) {
    land = build.landPreview || app.town.map;
  }
  return {
    land, roads, pylons, pipes, demolitions, transformers: ghosts, zoneGhosts, rectangle, powerGrids,
    waterNetworks, showPipes: true, roadTypes, controls, reached,
  };
}

/**
 * What the map draws while a land tool's rectangle is dragged: the rectangle in its zone's colour or its condition's
 * pattern, with the largest building that would then fit, the land it would take from a farm or logging camp, and for the
 * dezone tool the buildings it would buy back.
 *
 * @param {{x: number, y: number, w: number, h: number}} area - the rectangle, in tiles
 * @returns {{rectangle: object, zoneGhosts: Array<object>, boughtBack: Array<object>}} the rectangle and ghosts to draw,
 *   and the buildings
 */
function landPainting(area) {
  const zone = zoneOfTool() || 'none';
  const rectangle = Object.assign({ zone, pattern: null }, area);
  const painting = { rectangle, zoneGhosts: [], boughtBack: [] };
  const notes = [];
  let ghost = null;
  if (zone !== 'none') {
    ghost = zoneGhost(rectangle);
  } else if (build.tool.startsWith(CONDITION_TOOL)) {
    const condition = conditionOf(build.tool);
    rectangle.pattern = condition.pattern;
    ghost = conditionGhost(rectangle, condition.key);
  } else if (build.tool === 'dezone') {
    const buyBacks = dezoneBuyBacks(rectangle);
    painting.boughtBack = buyBacks.buildings;
    if (buyBacks.buildings.length) {
      notes.push(`buys back ${namesText(buyBacks.buildings.map(each => each.name))} for ${money(buyBacks.total)}`);
    }
  }
  if (ghost && ghost.lot) {
    painting.zoneGhosts = [{ lot: ghost.lot, icon: ghost.icon, label: ghost.text }];
  } else if (ghost) {
    notes.push(ghost.text);
  }
  if (zone !== 'none' || build.tool === 'dezone') {
    const taken = claimedLandTaken(area, zone);
    if (taken) {
      notes.push(taken);
    }
  }
  rectangle.note = notes.join(' · ');
  return painting;
}

/**
 * The land painting a zone (or taking it off) would take from farms and logging camps, in words: "takes 12 tiles from
 * Hill Farm".
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - in tiles
 * @param {string} zone - the zone painted, or 'none'
 * @returns {string} the words, or '' when it takes none
 */
function claimedLandTaken(rectangle, zone) {
  const area = onMap(rectangle);
  if (!area) {
    return '';
  }
  const map = app.town.map;
  const taken = new Map();
  for (let y = area.y; y < area.y + area.h; y++) {
    for (let x = area.x; x < area.x + area.w; x++) {
      const owner = claimAt(map, y * map.width + x);
      if (owner !== null && zoneAt(map, x, y) !== zone) {
        taken.set(owner, (taken.get(owner) || 0) + 1);
      }
    }
  }
  const parts = [...taken].map(([id, count]) => `${countText(count, 'tile')} from ${app.town.byId[id].name}`);
  return parts.length ? `takes ${parts.join(', ')}` : '';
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
 * The bill's rows as table rows: one per kind, with what the Demolish tool takes down as one row ("Demolish: 3 road
 * tiles, 2 pylons, 1 pipe, Hill Farm (buy back $8,000)") and land dezoned by its tiles.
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
 * @returns {string} the HTML, or '' when it does none of these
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
    return '';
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
 * The project's cost against the fund, as a bar: the fund, with the share the project takes marked from its right end
 * (all of it, in red, when it costs more than there is), and both figures in words.
 *
 * @param {object} bill - the bill
 * @returns {string} the HTML
 */
function fundBarHtml(bill) {
  let share = 0;
  if (bill.total > 0) {
    share = 1;
  }
  if (bill.fundNow > 0) {
    share = Math.min(1, bill.total / bill.fundNow);
  }
  const over = bill.total > bill.fundNow || bill.fundNow < 0;
  let after = `<span>leaves <b>${money(bill.fundAfter)}</b> of ${money(bill.fundNow)}</span>`;
  if (over) {
    after = `<span class="bad">the fund has only <b>${money(bill.fundNow)}</b></span>`;
  }
  return `<div class="fund-bar${over ? ' over' : ''}" aria-hidden="true"><span class="cost" style="width:${(share * 100).toFixed(1)}%"></span></div>` +
    `<p class="fund-words"><span>costs <b>${money(bill.total)}</b></span>${after}</p>`;
}

/**
 * Draws the project's panel: its cost against the fund, what is in it, its upkeep, what it would do and what can't be
 * built; and enables undo, redo and Build.
 *
 * @returns {void}
 */
function renderBuildPanel() {
  const bill = build.bill;
  const items = build.draft.items;
  element('#build-undo').disabled = !build.undoStack.length;
  element('#build-redo').disabled = !build.redoStack.length;
  element('#build-commit').disabled = !(bill && bill.canCommit);
  if (!bill) {
    return;
  }
  if (!items.length) {
    setHtml(element('#build-bill'), `<p class="facts">Nothing in it yet: click or drag on the map.</p>${fundBarHtml(bill)}`);
    return;
  }
  let html = fundBarHtml(bill) + '<table class="bill">';
  if (bill.rows.length) {
    html += billRowsHtml(bill);
  } else {
    html += '<tr><td class="none" colspan="2">Nothing in it can be built yet</td></tr>';
  }
  html += '</table>';
  html += transformersHtml();
  html += townWorksBillHtml();
  html += pylonsHtml();
  html += pipesHtml();
  html += `<p class="facts" data-bill-upkeep>${upkeepLabel()}: <b>${dailyText(bill.upkeepBefore)} a day</b> now → <b>${dailyText(bill.upkeepAfter)} a day</b> after</p>`;
  html += consequencesHtml(bill.consequences);
  html += problemsHtml(bill);
  if (!bill.canCommit && bill.whyNot && !bill.problemCount) {
    html += `<p class="why-not">Can't build yet: ${bill.whyNot}.</p>`;
  }
  setHtml(element('#build-bill'), html);
}
