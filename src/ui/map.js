// map.js: The top-down map, drawn with Canvas 2D: flat tiles (land, roads, water, woodland), buildings as rounded
// blocks filling their lots with a count of the people inside, the street day's walkers (dots coloured by what they're
// doing, on the right-hand side of the road) and trucks, a gentle evening and night tint by the street's time of day,
// and the selected building's connections. Everyone's position comes from street-view.js, worked out once a frame.
// The camera pans by dragging, zooms with the wheel, a pinch or a double-click (around the pointer), and can follow a
// person (any manual pan stops it); only what is in view is drawn. Clicking a walker opens their card.
// A MAP TOOL (build-mode.js) can take over the left button and one finger (setMapTool): then a press and drag on the map
// belongs to the tool, panning is by the right or middle button, a left drag with the space bar held, two fingers or the
// keys (arrows or WASD), the wheel still zooms, and the map draws the tool's scene over the town: zone tints, the draft's
// ghosts and the rectangle being painted. A tool whose takesPresses() says false (a project with no tool chosen: stage
// 3j) only draws its scene: the map pans, zooms and selects as usual. With the
// zone tints showing (a zone tool or the zones overlay), zoned land no lot could use for want of a road near enough
// (zone-hatch.js) is hatched red under the buildings. A building the page has just seen go up shows as a building site
// for its first few street hours (construction.js), the finished building easing in over it.
// The town's transformers (stage 3c, civic buildings the town owns) are drawn and clicked like any other building.
// Stage 3f: a building held back by something wears ONE status disc on its top edge, the icon of its main cause
// (status-view.js, from the engine's causesOf): red when the cause stops it working, amber when it holds it back; a
// business selling out wears a small green arrow at its corner, a sign of opportunity. Both are drawn over the night
// tint so they read at any hour. While any overlay is on, each business has an activity bar under its block: how busy
// it is (line.util, smoothed, so a café shut for the night doesn't go grey).
// Stage 3d: pylons are always drawn, a small tower on their tile; stage 5b: with wires to the next pylons and drops to
// the buildings they cover, lit while the grid has supply. With the pylon
// tools, each power grid of the draft's map is tinted in its own colour and outlined where it ends. With the Power
// overlay (stage 3f), each grid is outlined thinly in its colour over a faint tint (the grid whose report the key shows a
// little stronger), with a chip at its top-left corner: a small ring and "Grid 2 · 19 of 23 kW".
// Stage 3g: a farm or logging camp is a 3×3 yard drawn like any building, and the land it claims (any shape) is drawn
// under the buildings: crop rows for a farm, a thinned, worked stand of trees for a logging camp, with a thin outline
// round each claim (in the selection colour when its business is selected). Clicking claimed land selects its business.

import {
  CAUSES, CONDITIONS, HOME_TYPES, SETTINGS, TILES, TRAFFIC, ZONE_NAMES, buildingAt, buildings, claimAt, conditionsAt, coverTiles, gridOfTile, engineOf, households, mainCause, minuteOfDay,
  qualityIndex, residentOf, tileAt, transformers, trucksAt,
} from '../engine/index.js';
import { app } from './state.js';
import { EDGE_COLOR, edges, isVisible } from './relations.js';
import { BODY_FONT, QUALITY_STYLE, drawEmoji, drawQualityMark } from './canvas-kit.js';
import { goodName, qualityMarkOf } from './format.js';
import { selectNode } from './selection.js';
import { doingText, placeName, positionOfPerson, positionsNow } from './street-view.js';
import {
  clickOverlayTile, currentOverlay, hoverOverlayTile, overlayGridChips, overlayGridGood, overlayGridShown, overlayHoverText,
  overlayMark, overlayShowsZones, overlayTrafficLanes, unmeasuredAlpha,
} from './overlays.js';
import { gridBoxes, gridColorToken, gridNumberOf, gridTilesOf } from './grid-report.js';
import { unusableFlags } from './zone-hatch.js';
import { builtShare, constructionProgress, noteBuildings } from './construction.js';
import { CAUSE_ICONS, causesNow, gridReportNow, severityTone } from './status-view.js';
import { truckNode, vehicleById, vehicleTile } from './traffic-view.js';
import { addOneWayArrow, drawJunctionSign, lightNow, roadPaint } from './road-marks.js';

// pixels per tile: the camera's zoom range
const MIN_SCALE = 3;
const MAX_SCALE = 72;
// a pointer that moves less than this between down and up is a click, not a drag
const CLICK_SLOP = 5;
// the closest "fit village" zooms in, in pixels per tile
const FRAME_MAX_SCALE = 18;
// names show under businesses' lots from this zoom, and under blocks of flats from the next
const BUSINESS_NAMES_FROM_SCALE = 14;
const HOME_NAMES_FROM_SCALE = 24;
// how long a pan to a building takes, in seconds
const PAN_SECONDS = 0.35;
// walkers and trucks are drawn from this zoom (pixels per tile)
const PEOPLE_FROM_SCALE = 4;
// a building shows the count of people inside once its block is at least this many pixels across
const INSIDE_BADGE_FROM_PIXELS = 34;
// a status disc's size on the screen, in pixels: it grows with the zoom between these, so it reads at village zoom
// and doesn't swamp a house close up; a block smaller than BADGES_FROM_PIXELS shows none
const BADGE_MIN_PIXELS = 19;
const BADGE_MAX_PIXELS = 24;
const BADGES_FROM_PIXELS = 6;
// a business's activity bar (while an overlay is on): its height and gap under the block, in pixels, and the share busy
// from which it is drawn green (under it, grey)
const ACTIVITY_BAR_PIXELS = 4;
const ACTIVITY_BAR_GAP = 2;
const ACTIVITY_GOOD_FROM = 0.5;
// an overlay's number is drawn on a building once its block is at least this many pixels across
const OVERLAY_LABEL_FROM_PIXELS = 22;
// the roads' pavements and lines are drawn from this zoom (pixels per tile); each approach's sign or lights from the next,
// and below it one sign for each junction with a control set, from the last
const ROAD_LINES_FROM_SCALE = 9;
const APPROACH_SIGNS_FROM_SCALE = 13;
const JUNCTION_SIGNS_FROM_SCALE = 6;
// the wires' drops to buildings, and the pulse along lit ones, are drawn from this many pixels a tile
const WIRE_DROPS_FROM_SCALE = 7;
// pylons are drawn as a small tower from this zoom (pixels per tile), and as a dot below it
const PYLON_TOWER_FROM_SCALE = 7;
// on a road, a pylon stands this far into its tile, across and down: on the pavement
const PYLON_ON_ROAD_AT = 0.12;
// how strongly a power grid's land is tinted, and the grid the key shows: with the pylon tools, and (fainter) with the
// Power overlay, which outlines each grid thinly instead
const GRID_TINT_ALPHA = 0.32;
const GRID_SHOWN_ALPHA = 0.5;
const OVERLAY_TINT_ALPHA = 0.07;
// a water network is its roads and pipes, narrow lines on the map, so its tint is stronger (the Water overlay)
const WATER_TINT_ALPHA = 0.3;
const WATER_SHOWN_ALPHA = 0.55;
const OVERLAY_SHOWN_ALPHA = 0.16;
// a grid chip's text size and padding, in pixels, and how far below the top of the map it is kept (clear of the news
// strip and the overlay buttons)
const CHIP_FONT_PIXELS = 12;
const CHIP_PADDING = 5;
const CHIP_TOP_MARGIN = 76;
// each activity's colour token, for walkers
const ACTIVITY_COLOR = {
  home: 'person-home',
  toWork: 'person-towork',
  working: 'person-working',
  lunch: 'person-lunch',
  shopping: 'person-shopping',
  walking: 'person-walking',
};
// the evening and night tint, in hours of the street day: it deepens from dusk to its darkest, stays there through the
// night, and lifts by morning
const DUSK_FROM_HOUR = 18;
const DARKEST_FROM_HOUR = 23;
const DARKEST_UNTIL_HOUR = 4;
const DAWN_DONE_HOUR = 7;
export const view = {
  canvas: null,
  context: null,
  width: 0,
  height: 0,
  ratio: 1,
  // the tile at the screen's top-left corner, and pixels per tile
  camera: { x: 0, y: 0, scale: 10 },
  // bumped whenever the camera moves, so the card knows to follow its building
  cameraVersion: 0,
  pointers: new Map(),
  drag: null,
  pinch: null,
  hover: null,
  hoverPoint: null,
  // the walker under the pointer, if any: {person, position, x, y, radius}
  hoverPerson: null,
  // the walkers drawn in the last frame, with where on the screen: [{person, position, x, y, radius}]
  drawnPeople: [],
  // the trucks drawn in the last frame, with where on the screen: [{truck, loaded, x, y, radius}]; and the one under the
  // pointer
  drawnTrucks: [],
  // the status discs drawn in the last frame: [{id, cause, severity, all, opportunity, x, y}] (cause: the main cause
  // shown, all: every cause the building has, opportunity: whether it wears the selling-out arrow; x and y the disc's
  // centre, in canvas pixels)
  drawnStatus: [],
  // the Power or Water overlay's grid chips drawn in the last frame: [{key, text, x, y, width, height}] (canvas pixels)
  drawnChips: [],
  // the ids of the town's own buildings (transformers) drawn in the last frame
  drawnCivic: [],
  // the pylons drawn in the last frame: [{x, y}] (tiles)
  drawnPylons: [],
  // the placed buildings' ghosts drawn in the last frame, and how many buildings were ringed as supplied by them
  drawnGhosts: { ghosts: [], ringed: 0 },
  // the pipes drawn in the last frame: [{x, y}] (tiles)
  drawnPipes: [],
  hoverTruck: null,
  pan: null,
  framed: false,
  // whether the pointer down now belongs to the map tool (a press and drag that paints or drafts, not a pan)
  toolPress: false,
  // whether the space bar is held, so a left drag pans even with a map tool (stage 3j)
  spaceHeld: false,
  // the tile under the pointer, for the map tool's hover text: {x, y}, or null
  hoverTile: null,
};

// the map tool, if one is open (a project's or the zone tool): see setMapTool
let mapTool = null;

/**
 * Sets up the map on its canvas: pointer, wheel and keyboard controls, and resizing with its container.
 *
 * @param {HTMLCanvasElement} canvas - the map's canvas
 * @returns {void}
 */
export function initMap(canvas) {
  view.canvas = canvas;
  view.context = canvas.getContext('2d');
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', function () {
    view.hover = null;
    view.hoverPoint = null;
    view.hoverPerson = null;
    view.hoverTruck = null;
    view.hoverTile = null;
    hoverOverlayTile(null);
  });
  canvas.addEventListener('contextmenu', function (event) {
    // with a map tool open the right button pans, so it doesn't open the browser's menu
    if (mapTool) {
      event.preventDefault();
    }
  });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', function (event) {
    const point = canvasPoint(event);
    zoomAt(point.x, point.y, 2);
  });
  canvas.addEventListener('keydown', onKeyDown);
  window.addEventListener('keydown', onSpaceKey);
  window.addEventListener('keyup', onSpaceKey);
  window.addEventListener('blur', function () {
    view.spaceHeld = false;
  });
  new ResizeObserver(resizeMap).observe(canvas.parentElement);
  resizeMap();
}

/**
 * Matches the canvas to its container's size (at the screen's pixel ratio), keeping the centre of the view where it was.
 *
 * @returns {void}
 */
export function resizeMap() {
  const box = view.canvas.parentElement.getBoundingClientRect();
  if (!box.width || !box.height) {
    return;
  }
  const camera = view.camera;
  const centreX = camera.x + view.width / 2 / camera.scale;
  const centreY = camera.y + view.height / 2 / camera.scale;
  view.ratio = window.devicePixelRatio || 1;
  view.width = box.width;
  view.height = box.height;
  view.canvas.width = Math.round(box.width * view.ratio);
  view.canvas.height = Math.round(box.height * view.ratio);
  if (view.framed) {
    camera.x = centreX - view.width / 2 / camera.scale;
    camera.y = centreY - view.height / 2 / camera.scale;
  }
  cameraMoved();
}

/**
 * Notes that the camera moved (so the card follows its building), after keeping it near the map.
 *
 * @returns {void}
 */
function cameraMoved() {
  const map = app.town && app.town.map;
  const camera = view.camera;
  if (map && view.width) {
    const spanX = view.width / camera.scale;
    const spanY = view.height / camera.scale;
    camera.x = Math.min(Math.max(camera.x, -spanX * 0.6), map.width - spanX * 0.4);
    camera.y = Math.min(Math.max(camera.y, -spanY * 0.6), map.height - spanY * 0.4);
  }
  view.cameraVersion++;
}

/**
 * How many times the camera has moved: the card repositions when this changes.
 *
 * @returns {number} the count
 */
export function cameraVersion() {
  return view.cameraVersion;
}

/**
 * Frames the village: every building but the farms and logging camps (which sprawl), with a margin, as large as fits
 * up to a comfortable zoom. Falls back on every building, then the whole map.
 *
 * @returns {void}
 */
export function frameVillage() {
  const town = app.town;
  if (!town || !town.map || !view.width) {
    return;
  }
  const all = buildings(town);
  let framed = all.filter(building => !isRuralBusiness(building));
  if (!framed.length) {
    framed = all;
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const building of framed) {
    const lot = building.lot;
    left = Math.min(left, lot.x);
    top = Math.min(top, lot.y);
    right = Math.max(right, lot.x + lot.w);
    bottom = Math.max(bottom, lot.y + lot.h);
  }
  if (!isFinite(left)) {
    left = 0;
    top = 0;
    right = town.map.width;
    bottom = town.map.height;
  }
  const margin = 4;
  left -= margin;
  top -= margin;
  right += margin;
  bottom += margin;
  const camera = view.camera;
  const scale = Math.min(view.width / (right - left), view.height / (bottom - top), FRAME_MAX_SCALE);
  camera.scale = Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
  camera.x = (left + right) / 2 - view.width / 2 / camera.scale;
  camera.y = (top + bottom) / 2 - view.height / 2 / camera.scale;
  view.framed = true;
  view.pan = null;
  cameraMoved();
}

/**
 * Whether the map has been framed on a town yet (it frames itself once it has a size).
 *
 * @returns {boolean} true once framed
 */
export function isFramed() {
  return view.framed;
}

/**
 * Forgets the framing and moving goods (for a new town), so the map frames the new village.
 *
 * @returns {void}
 */
export function resetMapView() {
  view.framed = false;
  view.pan = null;
}

/**
 * Zooms around a point on the screen, keeping the tile under it in place.
 *
 * @param {number} screenX - in CSS pixels from the canvas's left
 * @param {number} screenY - in CSS pixels from the canvas's top
 * @param {number} factor - more than 1 zooms in
 * @returns {void}
 */
export function zoomAt(screenX, screenY, factor) {
  const camera = view.camera;
  const tileX = camera.x + screenX / camera.scale;
  const tileY = camera.y + screenY / camera.scale;
  camera.scale = Math.min(Math.max(camera.scale * factor, MIN_SCALE), MAX_SCALE);
  camera.x = tileX - screenX / camera.scale;
  camera.y = tileY - screenY / camera.scale;
  view.pan = null;
  cameraMoved();
}

/**
 * Zooms around the centre of the view (the + and − buttons).
 *
 * @param {number} factor - more than 1 zooms in
 * @returns {void}
 */
export function zoomBy(factor) {
  zoomAt(view.width / 2, view.height / 2, factor);
}

/**
 * Moves the camera by some pixels (the player panning: it stops following a person).
 *
 * @param {number} dx - pixels to move the view right
 * @param {number} dy - pixels to move the view down
 * @returns {void}
 */
function panBy(dx, dy) {
  view.camera.x += dx / view.camera.scale;
  view.camera.y += dy / view.camera.scale;
  view.pan = null;
  app.following = null;
  cameraMoved();
}

/**
 * Whether the open map tool takes the left button now: a tool is open, it takes presses (a project with a tool
 * chosen), and the space bar isn't held (space-drag pans).
 *
 * @returns {boolean} true if a left press belongs to the tool
 */
function toolTakesPresses() {
  if (!mapTool || view.spaceHeld) {
    return false;
  }
  if (typeof mapTool.takesPresses === 'function') {
    return mapTool.takesPresses();
  }
  return true;
}

/**
 * The pointer's look over the map: a crosshair while a tool takes presses, a grab hand otherwise (a pointing hand over
 * something to click is set where the hover is known).
 *
 * @returns {string} the CSS cursor
 */
function restingCursor() {
  if (toolTakesPresses()) {
    return 'crosshair';
  }
  return 'grab';
}

/**
 * Holding the space bar lets a left drag pan while a map tool is open (stage 3j). Ignored while typing in a box; while
 * a tool takes presses, the space bar's own action (pressing a focused button, scrolling) is stopped.
 *
 * @param {KeyboardEvent} event - a keydown or keyup
 * @returns {void}
 */
function onSpaceKey(event) {
  if (event.key !== ' ') {
    return;
  }
  const target = event.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  if (event.type === 'keyup') {
    view.spaceHeld = false;
  } else if (mapTool && !view.spaceHeld && toolTakesPresses()) {
    view.spaceHeld = true;
    event.preventDefault();
  } else if (view.spaceHeld) {
    event.preventDefault();
  }
  if (view.canvas && !view.pointers.size) {
    view.canvas.style.cursor = restingCursor();
  }
}

/**
 * Where a pointer event is, in CSS pixels from the canvas's top-left.
 *
 * @param {MouseEvent} event - the event
 * @returns {{x: number, y: number}} the point
 */
function canvasPoint(event) {
  const box = view.canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

/**
 * Starts a drag (one pointer) or a pinch (two).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerDown(event) {
  view.canvas.setPointerCapture(event.pointerId);
  const point = canvasPoint(event);
  view.pointers.set(event.pointerId, point);
  if (toolTakesPresses() && view.pointers.size === 1 && event.button === 0) {
    view.toolPress = true;
    mapTool.press(tileAtScreen(point.x, point.y));
    return;
  }
  if (view.toolPress && view.pointers.size === 2) {
    // a second finger turns the tool's press into a pinch
    view.toolPress = false;
    mapTool.cancel();
  }
  if (view.pointers.size === 1) {
    view.drag = { startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, moved: false };
  } else if (view.pointers.size === 2) {
    const [first, second] = [...view.pointers.values()];
    view.pinch = { distance: Math.hypot(first.x - second.x, first.y - second.y), centreX: (first.x + second.x) / 2, centreY: (first.y + second.y) / 2 };
    if (view.drag) {
      view.drag.moved = true;
    }
  }
}

/**
 * Drags, pinches, or (with no button down) updates what's under the pointer.
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerMove(event) {
  const point = canvasPoint(event);
  if (!view.pointers.has(event.pointerId)) {
    view.hoverPoint = point;
    view.hoverPerson = personAtScreen(point.x, point.y);
    view.hover = nodeAtScreen(point.x, point.y);
    view.hoverTile = tileAtScreen(point.x, point.y);
    if (!toolTakesPresses()) {
      hoverOverlayTile(view.hoverTile);
    }
    let cursor = restingCursor();
    if (cursor !== 'crosshair' && !view.spaceHeld && (view.hover || view.hoverPerson || truckAtScreen(point.x, point.y))) {
      cursor = 'pointer';
    }
    view.canvas.style.cursor = cursor;
    return;
  }
  view.pointers.set(event.pointerId, point);
  if (view.toolPress) {
    view.hoverPoint = point;
    view.hoverTile = tileAtScreen(point.x, point.y);
    mapTool.drag(view.hoverTile);
    return;
  }
  if (view.pinch && view.pointers.size >= 2) {
    const [first, second] = [...view.pointers.values()];
    const distance = Math.hypot(first.x - second.x, first.y - second.y);
    const centreX = (first.x + second.x) / 2;
    const centreY = (first.y + second.y) / 2;
    panBy(view.pinch.centreX - centreX, view.pinch.centreY - centreY);
    if (view.pinch.distance > 0) {
      zoomAt(centreX, centreY, distance / view.pinch.distance);
    }
    view.pinch = { distance, centreX, centreY };
    return;
  }
  const drag = view.drag;
  if (!drag) {
    return;
  }
  if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > CLICK_SLOP) {
    drag.moved = true;
  }
  if (drag.moved) {
    panBy(drag.lastX - point.x, drag.lastY - point.y);
    view.canvas.style.cursor = 'grabbing';
  }
  drag.lastX = point.x;
  drag.lastY = point.y;
}

/**
 * Ends a drag or pinch; a pointer that barely moved is a click, which selects the walker under it (their own card),
 * or else the building under it (or clears the selection on empty map).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerUp(event) {
  const point = canvasPoint(event);
  if (view.toolPress) {
    view.toolPress = false;
    endPointer(event);
    mapTool.release(tileAtScreen(point.x, point.y));
    return;
  }
  const drag = view.drag;
  const wasClick = drag && !drag.moved && view.pointers.size === 1 && !toolTakesPresses() && !view.spaceHeld;
  endPointer(event);
  if (wasClick) {
    // a walker opens their card, and so does someone driving (their car is drawn as them)
    const walker = personAtScreen(point.x, point.y);
    if (walker) {
      selectNode(walker.person, { from: 'map' });
      return;
    }
    const truck = truckAtScreen(point.x, point.y);
    if (truck) {
      selectNode(truckNode(truck.vehicleId), { from: 'map' });
      return;
    }
    const node = nodeAtScreen(point.x, point.y);
    selectNode(node, { from: 'map' });
    if (!node) {
      // with the Power overlay, a click on land chooses the grid there for the key's report
      clickOverlayTile(tileAtScreen(point.x, point.y));
    }
  }
}

/**
 * Forgets a pointer that was cancelled (a touch taken over by the browser).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function onPointerCancel(event) {
  if (view.toolPress) {
    view.toolPress = false;
    mapTool.cancel();
  }
  endPointer(event);
}

/**
 * Forgets a pointer; a pinch that loses a finger carries on as a drag with the other (never a click).
 *
 * @param {PointerEvent} event - the event
 * @returns {void}
 */
function endPointer(event) {
  view.pointers.delete(event.pointerId);
  if (view.pointers.size < 2) {
    view.pinch = null;
  }
  if (view.pointers.size === 0) {
    view.drag = null;
    view.canvas.style.cursor = restingCursor();
  } else if (view.pointers.size === 1) {
    const remaining = [...view.pointers.values()][0];
    view.drag = { startX: remaining.x, startY: remaining.y, lastX: remaining.x, lastY: remaining.y, moved: true };
  }
}

/**
 * Zooms with the wheel or a trackpad pinch, around the pointer.
 *
 * @param {WheelEvent} event - the event
 * @returns {void}
 */
function onWheel(event) {
  event.preventDefault();
  const point = canvasPoint(event);
  let delta = event.deltaY;
  if (event.deltaMode === 1) {
    delta = delta * 16;
  }
  zoomAt(point.x, point.y, Math.exp(-delta * 0.0018));
}

/**
 * Keyboard control of the camera (the map must have focus): arrows or W, A, S and D pan, + and − zoom, 0 frames the
 * village. Ctrl or ⌘ with a key is left alone (undo and redo).
 *
 * @param {KeyboardEvent} event - the event
 * @returns {void}
 */
function onKeyDown(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  const step = 60;
  const moves = {
    ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    a: [-step, 0], d: [step, 0], w: [0, -step], s: [0, step],
  };
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (moves[key]) {
    event.preventDefault();
    panBy(moves[key][0], moves[key][1]);
  } else if (event.key === '+' || event.key === '=') {
    event.preventDefault();
    zoomBy(1.4);
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault();
    zoomBy(1 / 1.4);
  } else if (event.key === '0') {
    event.preventDefault();
    frameVillage();
  }
}

/**
 * The lot a node is drawn on: its own; for a household its home's; for the outside world the tile where the road
 * leaves the map; for a person walking, the tile around them, and for someone indoors the lot of where they are (their
 * home's while the streets are paused).
 *
 * @param {object} node - any node
 * @returns {{x: number, y: number, w: number, h: number}|null} the lot, or null
 */
export function lotOf(node) {
  if (!node) {
    return null;
  }
  const town = app.town;
  if (node.kind === 'person') {
    const position = positionOfPerson(node);
    if (position && position.moving) {
      return { x: position.x - 0.5, y: position.y - 0.5, w: 1, h: 1 };
    }
    if (position && town.byId[position.place]) {
      return lotOf(town.byId[position.place]);
    }
    return lotOf(town.byId[node.household]);
  }
  if (node.kind === 'household') {
    const home = town.byId[node.home];
    if (home && home.lot) {
      return home.lot;
    }
    return null;
  }
  if (node.kind === 'world') {
    const outside = town.map.outside;
    return { x: outside.x, y: outside.y, w: 1, h: 1 };
  }
  if (node.kind === 'truck') {
    // a truck on the road, around where it is now (none once it has arrived)
    const vehicle = vehicleById(node.vehicleId);
    if (!vehicle) {
      return null;
    }
    const at = vehicleTile(vehicle);
    return { x: at.x - 0.5, y: at.y - 0.5, w: 1, h: 1 };
  }
  return node.lot || null;
}

/**
 * The centre of a lot, in tiles.
 *
 * @param {{x: number, y: number, w: number, h: number}} lot - the lot
 * @returns {{x: number, y: number}} its centre
 */
function lotCentre(lot) {
  return { x: lot.x + lot.w / 2, y: lot.y + lot.h / 2 };
}

/**
 * The building (or the outside world's road) under a point on the screen.
 *
 * @param {number} screenX - in CSS pixels from the canvas's left
 * @param {number} screenY - in CSS pixels from the canvas's top
 * @returns {object|null} the node, or null for empty map
 */
function nodeAtScreen(screenX, screenY) {
  const town = app.town;
  if (!town || !town.map) {
    return null;
  }
  const camera = view.camera;
  const tileX = Math.floor(camera.x + screenX / camera.scale);
  const tileY = Math.floor(camera.y + screenY / camera.scale);
  const building = buildingAt(town, tileX, tileY);
  if (building && !building.gone) {
    return building;
  }
  // a farm's fields and a logging camp's woods belong to it (stage 3g)
  if (tileX >= 0 && tileY >= 0 && tileX < town.map.width && tileY < town.map.height) {
    const claimant = town.byId[claimAt(town.map, tileY * town.map.width + tileX)];
    if (claimant && !claimant.gone) {
      return claimant;
    }
  }
  const marker = outsideMarker();
  if (Math.hypot(screenX - marker.x, screenY - marker.y) <= marker.radius + 6) {
    return town.byId.world;
  }
  return null;
}

/**
 * The tile under a point on the screen (it may be off the map: the tool decides what that means).
 *
 * @param {number} pointX - in CSS pixels from the canvas's left
 * @param {number} pointY - in CSS pixels from the canvas's top
 * @returns {{x: number, y: number}} the tile's column and row
 */
export function tileAtScreen(pointX, pointY) {
  const camera = view.camera;
  return { x: Math.floor(camera.x + pointX / camera.scale), y: Math.floor(camera.y + pointY / camera.scale) };
}

/**
 * Opens a map tool, or closes it (null). While a tool is open, a left-button press (or one finger) on the map is the
 * tool's, not a pan or a click on a building (unless its takesPresses() says false, or the space bar is held), and the
 * map draws the tool's scene. A tool is an object with:
 *   takesPresses()                         (optional) whether a left press is the tool's now; true if left out
 *   press(tile), drag(tile), release(tile)  the left button went down, moved and came up, over these tiles
 *   cancel()                               the press was taken over (a second finger, a cancelled touch)
 *   hoverText(tile)                        text for the pointer's label over a tile, or '' for the usual label
 *   scene()                                what to draw: {land: the map whose zones and conditions to show (the
 *                                          town's, or a draft's view of it) or null, roads: [{x, y, remove, problem,
 *                                          pending}], pylons: [{x, y, remove, problem, pending}], pipes: [the same],
 *                                          demolitions: [{lot, problem}], transformers: [{lot, icon, problem}],
 *                                          rectangle: {x, y, w, h, zone, pattern, note} or null, powerGrids: the grids to tint
 *                                          (engine gridMap's result, e.g. for the draft) or null, waterNetworks: the
 *                                          water networks to tint ({gridOfTile, count}) or null, showPipes: whether
 *                                          to draw the pipes laid}; any of them may be left out
 *
 * @param {object|null} tool - the tool, or null to close it
 * @returns {void}
 */
export function setMapTool(tool) {
  if (view.toolPress && mapTool) {
    mapTool.cancel();
  }
  view.toolPress = false;
  mapTool = tool;
  if (view.canvas) {
    view.canvas.style.cursor = restingCursor();
  }
}

/**
 * Brings the pointer's look up to date after the map tool starts or stops taking presses (build-mode.js chose or dropped
 * a tool).
 *
 * @returns {void}
 */
export function refreshMapCursor() {
  if (view.canvas && !view.pointers.size) {
    view.canvas.style.cursor = restingCursor();
  }
}

/**
 * A node's place on the screen, as a rectangle in client (viewport) pixels: what the card sits next to.
 *
 * @param {object} node - any node
 * @returns {{left: number, top: number, right: number, bottom: number}|null} the rectangle, or null
 */
export function anchorRect(node) {
  if (!node || !view.canvas) {
    return null;
  }
  const box = view.canvas.getBoundingClientRect();
  if (node.kind === 'world') {
    const marker = outsideMarker();
    return { left: box.left + marker.x - marker.radius, top: box.top + marker.y - marker.radius, right: box.left + marker.x + marker.radius, bottom: box.top + marker.y + marker.radius };
  }
  const lot = lotOf(node);
  if (!lot) {
    return null;
  }
  const camera = view.camera;
  const left = box.left + (lot.x - camera.x) * camera.scale;
  const top = box.top + (lot.y - camera.y) * camera.scale;
  return { left, top, right: left + lot.w * camera.scale, bottom: top + lot.h * camera.scale };
}

/**
 * Pans (and if need be zooms in) so a node's lot sits where the card leaves room for it: left of centre beside a
 * floating card, or in the middle of the strip above a bottom sheet.
 *
 * @param {object} node - any node
 * @param {number|null} sheetTop - where a bottom sheet starts, in client pixels (null for a floating card)
 * @returns {void}
 */
export function panToNode(node, sheetTop) {
  const lot = lotOf(node);
  if (!lot) {
    return;
  }
  panToLot(lot, sheetTop);
}

// how long a place shown with Show me stays outlined, in milliseconds
const SHOWN_PLACE_MS = 6000;

/**
 * Show me (stage 3e): pans the map to a patch of tiles (the largest patch of a zone, from the engine's fit check) and
 * outlines it for a few seconds.
 *
 * @param {{x: number, y: number, w: number, h: number}} place - the tiles
 * @returns {void}
 */
export function showPlace(place) {
  if (!place) {
    return;
  }
  view.shownPlace = { place, until: performance.now() + SHOWN_PLACE_MS };
  panToLot(place, null);
}

/**
 * The place Show me is outlining now, if any.
 *
 * @returns {{x: number, y: number, w: number, h: number}|null} the tiles, or null
 */
export function shownPlace() {
  if (!view.shownPlace || performance.now() > view.shownPlace.until) {
    return null;
  }
  return view.shownPlace.place;
}

/**
 * Pans (and if need be zooms in) so a rectangle of tiles sits where a card leaves room for it (see panToNode).
 *
 * @param {{x: number, y: number, w: number, h: number}} lot - the tiles
 * @param {number|null} sheetTop - where a bottom sheet starts, in client pixels (null for a floating card)
 * @returns {void}
 */
function panToLot(lot, sheetTop) {
  if (!view.width) {
    return;
  }
  const camera = view.camera;
  const centre = lotCentre(lot);
  const targetScale = Math.max(camera.scale, Math.min(22, 140 / Math.max(lot.w, lot.h)));
  let screenX = view.width * 0.36;
  let screenY = view.height / 2;
  if (sheetTop != null) {
    const canvasTop = view.canvas.getBoundingClientRect().top;
    const visible = Math.max(40, Math.min(view.height, sheetTop - canvasTop));
    screenX = view.width / 2;
    screenY = visible / 2;
  }
  const target = { x: centre.x - screenX / targetScale, y: centre.y - screenY / targetScale, scale: targetScale };
  if (app.reduceMotion) {
    camera.x = target.x;
    camera.y = target.y;
    camera.scale = target.scale;
    cameraMoved();
    return;
  }
  view.pan = { from: { x: camera.x, y: camera.y, scale: camera.scale }, to: target, time: 0 };
}

/**
 * Moves things on: any pan in progress, and the camera with the person it follows.
 *
 * @param {number} seconds - real time since the last frame
 * @returns {void}
 */
export function updateMap(seconds) {
  followPerson();
  const pan = view.pan;
  if (pan) {
    pan.time += seconds;
    const progress = Math.min(1, pan.time / PAN_SECONDS);
    const eased = progress * progress * (3 - 2 * progress);
    const camera = view.camera;
    // move in a straight line on screen: interpolate the view's centre and the zoom
    const fromCentreX = pan.from.x + view.width / 2 / pan.from.scale;
    const fromCentreY = pan.from.y + view.height / 2 / pan.from.scale;
    const toCentreX = pan.to.x + view.width / 2 / pan.to.scale;
    const toCentreY = pan.to.y + view.height / 2 / pan.to.scale;
    camera.scale = pan.from.scale + (pan.to.scale - pan.from.scale) * eased;
    camera.x = fromCentreX + (toCentreX - fromCentreX) * eased - view.width / 2 / camera.scale;
    camera.y = fromCentreY + (toCentreY - fromCentreY) * eased - view.height / 2 / camera.scale;
    if (progress >= 1) {
      view.pan = null;
    }
    cameraMoved();
  }
}

/**
 * Keeps the person being followed in the middle of the view (once any pan to them has finished). Someone who has left
 * town is no longer followed.
 *
 * @returns {void}
 */
function followPerson() {
  if (!app.following || view.pan || !view.width) {
    return;
  }
  const person = app.town.byId[app.following];
  if (!person || person.gone) {
    app.following = null;
    return;
  }
  const lot = lotOf(person);
  if (!lot) {
    return;
  }
  const camera = view.camera;
  const centre = lotCentre(lot);
  const x = centre.x - view.width / 2 / camera.scale;
  const y = centre.y - view.height / 2 / camera.scale;
  if (Math.abs(x - camera.x) > 1e-6 || Math.abs(y - camera.y) > 1e-6) {
    camera.x = x;
    camera.y = y;
    cameraMoved();
  }
}

// ----- Drawing ----------------------------------------------------------------------------------------------------------

/**
 * Draws the whole map: terrain, roads, buildings, the selected building's connections, goods in transit, the road to
 * the outside world and the name of what's under the pointer.
 *
 * @returns {void}
 */
export function drawMap() {
  const town = app.town;
  const context = view.context;
  if (!town || !town.map || !view.width) {
    return;
  }
  context.setTransform(view.ratio, 0, 0, view.ratio, 0, 0);
  const colors = app.colors;
  context.fillStyle = colors.paper;
  context.fillRect(0, 0, view.width, view.height);
  const camera = view.camera;
  const map = town.map;
  const range = {
    left: Math.max(0, Math.floor(camera.x)),
    top: Math.max(0, Math.floor(camera.y)),
    right: Math.min(map.width - 1, Math.ceil(camera.x + view.width / camera.scale)),
    bottom: Math.min(map.height - 1, Math.ceil(camera.y + view.height / camera.scale)),
  };
  context.fillStyle = colors['map-land'];
  context.fillRect(screenX(0), screenY(0), map.width * camera.scale, map.height * camera.scale);
  drawTerrain(range);
  drawTileGrid(range);
  drawRoadLines(range);
  drawTrafficLanes(range);
  let scene = null;
  if (mapTool) {
    scene = mapTool.scene(view.hoverTile);
  }
  const gridGood = overlayGridGood();
  if (scene && scene.powerGrids) {
    drawGridTints(range, scene.powerGrids, -1, 'tool');
  } else if (scene && scene.waterNetworks) {
    drawGridTints(range, scene.waterNetworks, -1, 'water');
  } else if (gridGood === 'power') {
    drawGridTints(range, gridTilesOf(town, 'power'), overlayGridShown().number, 'overlay');
  } else if (gridGood === 'water') {
    drawGridTints(range, gridTilesOf(town, 'water'), overlayGridShown().number, 'water');
  }
  if ((scene && scene.land) || overlayShowsZones()) {
    let land = town.map;
    if (scene && scene.land) {
      land = scene.land;
    }
    drawZoneTints(range, land);
    drawUnusableHatch(range);
  }
  drawClaims(range);
  view.drawnPipes = [];
  if (gridGood === 'water' || (scene && scene.showPipes)) {
    drawPipes(range);
  }
  drawPylons(range);
  drawJunctionSigns(range);
  const connections = selectedConnections();
  let related = null;
  if (connections) {
    related = connections.related;
  }
  noteBuildings();
  const occupancy = occupancyByHome();
  const positions = positionsNow();
  const badges = [];
  const statusDiscs = [];
  view.drawnCivic = [];
  const showActivity = currentOverlay() !== 'none';
  for (const building of buildings(town).concat(transformers(town))) {
    const block = drawBuilding(building, related, occupancy, positions.inside, badges);
    if (!block) {
      continue;
    }
    if (building.kind === 'civic') {
      view.drawnCivic.push(building.id);
    }
    if (showActivity && building.kind === 'firm' && building.open) {
      drawActivityBar(building, block);
    }
    const causes = causesNow(building);
    if (causes.length) {
      statusDiscs.push({ building, block, causes });
    }
  }
  drawNightTint();
  for (const badge of badges) {
    drawInsideBadge(badge.count, badge.block);
  }
  view.drawnStatus = [];
  for (const entry of statusDiscs) {
    drawStatusDisc(entry);
  }
  view.drawnChips = [];
  if (gridGood && !(scene && (scene.powerGrids || scene.waterNetworks))) {
    drawGridChips(gridGood);
  }
  drawTrucks();
  drawPeople(positions.walkers);
  if (scene) {
    drawToolScene(scene);
  }
  if (connections) {
    drawConnections(connections);
  }
  drawOutsideMarker();
  drawShownPlace();
  drawHoverLabel();
}

/**
 * Outlines the place Show me is showing (showPlace), while it lasts: a thick dashed outline in the selection colour.
 *
 * @returns {void}
 */
function drawShownPlace() {
  const place = shownPlace();
  if (!place) {
    return;
  }
  const context = view.context;
  const scale = view.camera.scale;
  context.save();
  context.strokeStyle = app.colors['map-select'];
  context.lineWidth = 3;
  context.setLineDash([6, 4]);
  context.strokeRect(screenX(place.x), screenY(place.y), place.w * scale, place.h * scale);
  context.restore();
}

/**
 * How dark the evening and night tint is at a time of day: none by day, deepening from dusk (DUSK_FROM_HOUR) to its
 * darkest (DARKEST_FROM_HOUR), darkest through the night, lifting from DARKEST_UNTIL_HOUR to none by DAWN_DONE_HOUR.
 *
 * @param {number} minute - minutes after midnight
 * @returns {number} from 0 (day) to 1 (darkest)
 */
function nightShade(minute) {
  const hour = minute / 60;
  /**
   * An eased step from 0 to 1 as a value goes from one end to the other.
   *
   * @param {number} from - where it starts rising
   * @param {number} to - where it reaches 1
   * @param {number} value - the value
   * @returns {number} from 0 to 1
   */
  function easedStep(from, to, value) {
    const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
    return share * share * (3 - 2 * share);
  }
  if (hour >= DAWN_DONE_HOUR && hour < DUSK_FROM_HOUR) {
    return 0;
  }
  if (hour >= DUSK_FROM_HOUR) {
    return easedStep(DUSK_FROM_HOUR, DARKEST_FROM_HOUR, hour);
  }
  if (hour < DARKEST_UNTIL_HOUR) {
    return 1;
  }
  return 1 - easedStep(DARKEST_UNTIL_HOUR, DAWN_DONE_HOUR, hour);
}

/**
 * Draws the evening and night tint over the land and buildings (the counts of people inside, walkers, trucks and the
 * labels above them stay on top, as if lit),
 * in the map-night colour at the strength of the time of day.
 *
 * @returns {void}
 */
function drawNightTint() {
  const shade = nightShade(minuteOfDay(app.streetTime));
  if (shade <= 0.001) {
    return;
  }
  const context = view.context;
  context.globalAlpha = shade;
  context.fillStyle = app.colors['map-night'];
  context.fillRect(0, 0, view.width, view.height);
  context.globalAlpha = 1;
}

/**
 * Whether walkers and trucks are drawn: zoomed in enough to see them.
 *
 * @returns {boolean} true to draw them
 */
function moversShown() {
  return view.camera.scale >= PEOPLE_FROM_SCALE;
}

/**
 * Draws everyone walking, as small round figures on the right-hand side of the road, coloured by what they're doing
 * (one path per colour, so a big town draws quickly); the selected person gets a ring. Remembers where each was drawn
 * (for hovering and clicking), and who is under the pointer.
 *
 * @param {Array<{person: Person, position: PersonPosition}>} walkers - everyone walking (street-view.js)
 * @returns {void}
 */
function drawPeople(walkers) {
  view.drawnPeople = [];
  view.hoverPerson = null;
  if (!moversShown()) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const radius = Math.max(2.5, Math.min(7, view.camera.scale * 0.2));
  const byActivity = {};
  for (const walker of walkers) {
    const position = walker.position;
    // positions are on their pavement or lane already (the traffic engine's, stage 5)
    const x = screenX(position.x);
    const y = screenY(position.y);
    if (x < -radius || y < -radius || x > view.width + radius || y > view.height + radius) continue;
    const drawn = { person: walker.person, position, x, y, radius };
    if (!byActivity[position.activity]) {
      byActivity[position.activity] = [];
    }
    byActivity[position.activity].push(drawn);
    view.drawnPeople.push(drawn);
  }
  context.lineWidth = Math.max(1, radius * 0.4);
  context.strokeStyle = colors['person-edge'];
  for (const activity of Object.keys(byActivity)) {
    context.fillStyle = colors[ACTIVITY_COLOR[activity]] || colors.muted;
    context.beginPath();
    for (const drawn of byActivity[activity]) {
      if (drawn.position.driving) {
        // someone driving is drawn as their car: a small box along the way it's going
        vehiclePath(context, drawn.x, drawn.y, drawn.position.headingX, drawn.position.headingY, radius * 2.6, radius * 1.6);
      } else {
        context.moveTo(drawn.x + radius, drawn.y);
        context.arc(drawn.x, drawn.y, radius, 0, Math.PI * 2);
      }
    }
    context.fill();
    context.stroke();
  }
  const selected = app.selected;
  if (selected && selected.kind === 'person') {
    for (const drawn of view.drawnPeople) {
      if (drawn.person === selected) {
        context.strokeStyle = colors['map-select'];
        context.lineWidth = 2.5;
        context.beginPath();
        context.arc(drawn.x, drawn.y, radius + 3.5, 0, Math.PI * 2);
        context.stroke();
      }
    }
  }
  // people move under a still pointer, so what's under it is looked at again every frame
  if (view.hoverPoint) {
    view.hoverPerson = personAtScreen(view.hoverPoint.x, view.hoverPoint.y);
  }
}

/**
 * Adds a vehicle's outline to the current path: a box centred on a point, its length along a heading.
 *
 * @param {CanvasRenderingContext2D} context - the canvas
 * @param {number} x - its centre, in CSS pixels
 * @param {number} y - its centre, in CSS pixels
 * @param {number} headingX - the direction it's going, across
 * @param {number} headingY - the direction it's going, down
 * @param {number} length - its length, in CSS pixels
 * @param {number} width - its width, in CSS pixels
 * @returns {void}
 */
function vehiclePath(context, x, y, headingX, headingY, length, width) {
  const along = Math.hypot(headingX, headingY);
  let ux = 1;
  let uy = 0;
  if (along > 1e-9) {
    ux = headingX / along;
    uy = headingY / along;
  }
  const halfLength = length / 2;
  const halfWidth = width / 2;
  const corners = [
    [halfLength, halfWidth], [-halfLength, halfWidth], [-halfLength, -halfWidth], [halfLength, -halfWidth],
  ];
  corners.forEach(function (offsets, index) {
    const px = x + ux * offsets[0] - uy * offsets[1];
    const py = y + uy * offsets[0] + ux * offsets[1];
    if (index === 0) {
      context.moveTo(px, py);
    } else {
      context.lineTo(px, py);
    }
  });
  context.closePath();
}

/**
 * Draws every truck on the roads as a small vehicle in the supply colour, longer along the way it's driving, on the
 * right-hand side of the road (an empty one on its way back is drawn hollow); remembers where each was drawn (for
 * hovering). Shown when walkers are.
 *
 * @returns {void}
 */
function drawTrucks() {
  view.drawnTrucks = [];
  view.hoverTruck = null;
  if (!moversShown()) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const size = Math.max(3.5, Math.min(10, view.camera.scale * 0.34));
  context.lineWidth = Math.max(1, size * 0.3);
  for (const truck of trucksAt(app.town)) {
    const x = screenX(truck.x);
    const y = screenY(truck.y);
    if (x < -size * 2 || y < -size * 2 || x > view.width + size * 2 || y > view.height + size * 2) continue;
    context.beginPath();
    vehiclePath(context, x, y, truck.headingX, truck.headingY, size * 2.6, size * 1.4);
    if (truck.loaded) {
      context.fillStyle = colors['c-supplies'];
      context.strokeStyle = colors['person-edge'];
    } else {
      context.fillStyle = colors.panel;
      context.strokeStyle = colors['c-supplies'];
    }
    context.fill();
    context.stroke();
    view.drawnTrucks.push({ truck: truck.truck, loaded: truck.loaded, vehicleId: truck.vehicleId, x, y, radius: size * 1.1 });
    if (app.selected && app.selected.kind === 'truck' && app.selected.vehicleId === truck.vehicleId) {
      context.save();
      context.strokeStyle = colors['map-select'];
      context.lineWidth = 2.5;
      context.beginPath();
      context.arc(x, y, size * 1.6 + 3, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
  }
  if (view.hoverPoint) {
    for (const drawn of view.drawnTrucks) {
      if (Math.hypot(drawn.x - view.hoverPoint.x, drawn.y - view.hoverPoint.y) <= drawn.radius + 4) {
        view.hoverTruck = drawn;
      }
    }
  }
}

/**
 * The walker drawn nearest a point on the screen, if one is close enough to point at.
 *
 * @param {number} pointX - in CSS pixels from the canvas's left
 * @param {number} pointY - in CSS pixels from the canvas's top
 * @returns {{person: Person, position: PersonPosition, x: number, y: number, radius: number}|null} the walker, or null
 */
function personAtScreen(pointX, pointY) {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const drawn of view.drawnPeople) {
    const distance = Math.hypot(drawn.x - pointX, drawn.y - pointY);
    if (distance <= drawn.radius + 4 && distance < nearestDistance) {
      nearest = drawn;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/**
 * The truck drawn nearest a point on the screen, if one is close enough to point at.
 *
 * @param {number} pointX - in CSS pixels from the canvas's left
 * @param {number} pointY - in CSS pixels from the canvas's top
 * @returns {{truck: object, vehicleId: number, x: number, y: number, radius: number}|null} the truck, or null
 */
function truckAtScreen(pointX, pointY) {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const drawn of view.drawnTrucks) {
    const distance = Math.hypot(drawn.x - pointX, drawn.y - pointY);
    if (distance <= drawn.radius + 4 && distance < nearestDistance) {
      nearest = drawn;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/**
 * A tile column's left edge on the screen.
 *
 * @param {number} tileX - the column (may be fractional)
 * @returns {number} CSS pixels from the canvas's left
 */
export function screenX(tileX) {
  return (tileX - view.camera.x) * view.camera.scale;
}

/**
 * A tile row's top edge on the screen.
 *
 * @param {number} tileY - the row (may be fractional)
 * @returns {number} CSS pixels from the canvas's top
 */
export function screenY(tileY) {
  return (tileY - view.camera.y) * view.camera.scale;
}

/**
 * A number between 0 and 1 that is always the same for a tile (for scattering trees).
 *
 * @param {number} x - tile column
 * @param {number} y - tile row
 * @param {number} salt - a different salt gives a different number
 * @returns {number} from 0 to 1
 */
function tileNoise(x, y, salt) {
  const value = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Draws the visible water, woodland and road tiles (land is the background), with tree marks when zoomed in.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawTerrain(range) {
  const town = app.town;
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const size = Math.ceil(scale) + 0.5;
  const trees = [];
  for (let y = range.top; y <= range.bottom; y++) {
    for (let x = range.left; x <= range.right; x++) {
      const kind = tileAt(town, x, y);
      if (kind === 'land') {
        continue;
      }
      if (kind === 'water') {
        context.fillStyle = colors['map-water'];
      } else if (kind === 'forest') {
        context.fillStyle = colors['map-forest'];
        trees.push(x, y);
      } else {
        context.fillStyle = colors['map-road'];
      }
      context.fillRect(Math.floor(screenX(x)), Math.floor(screenY(y)), size, size);
    }
  }
  if (scale >= 10) {
    context.fillStyle = colors['map-tree'];
    context.beginPath();
    for (let i = 0; i < trees.length; i += 2) {
      addTreeMarks(trees[i], trees[i + 1]);
    }
    context.fill();
  }
}

/**
 * Adds a tile's tree marks (two small crowns, scattered the same way every frame) to the current path.
 *
 * @param {number} x - tile column
 * @param {number} y - tile row
 * @returns {void}
 */
function addTreeMarks(x, y) {
  const context = view.context;
  const scale = view.camera.scale;
  for (let i = 0; i < 2; i++) {
    const offsetX = 0.2 + tileNoise(x, y, i) * 0.6;
    const offsetY = 0.2 + tileNoise(x, y, i + 7) * 0.6;
    const radius = scale * (0.14 + tileNoise(x, y, i + 3) * 0.08);
    const centreX = screenX(x + offsetX);
    const centreY = screenY(y + offsetY);
    context.moveTo(centreX + radius, centreY);
    context.arc(centreX, centreY, radius, 0, Math.PI * 2);
  }
}

/**
 * Draws faint tile lines when zoomed in far enough to place things by eye.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawTileGrid(range) {
  if (view.camera.scale < 22) {
    return;
  }
  const context = view.context;
  context.strokeStyle = app.colors['map-land-alt'];
  context.lineWidth = 1;
  context.beginPath();
  for (let x = range.left; x <= range.right + 1; x++) {
    const left = Math.round(screenX(x)) + 0.5;
    context.moveTo(left, screenY(range.top));
    context.lineTo(left, screenY(range.bottom + 1));
  }
  for (let y = range.top; y <= range.bottom + 1; y++) {
    const top = Math.round(screenY(y)) + 0.5;
    context.moveTo(screenX(range.left), top);
    context.lineTo(screenX(range.right + 1), top);
  }
  context.stroke();
}

/**
 * Adds the lines of paint in view to a path and strokes it.
 *
 * @param {Array<object>} lines - the lines (road-marks.js PaintLine)
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @param {string} color - the colour
 * @param {number} metres - how wide the line is, in metres on the ground
 * @param {Array<number>} [dash] - its dashes and gaps, in metres
 * @returns {number} how many it drew
 */
function strokePaint(lines, range, color, metres, dash) {
  const context = view.context;
  const perMetre = view.camera.scale / TRAFFIC.tileMetres;
  let drawn = 0;
  context.strokeStyle = color;
  context.lineWidth = Math.max(1, metres * perMetre);
  context.setLineDash((dash || []).map(length => length * perMetre));
  context.beginPath();
  for (const line of lines) {
    if (line.right < range.left - 1 || line.left > range.right + 2 || line.bottom < range.top - 1 || line.top > range.bottom + 2) {
      continue;
    }
    context.moveTo(screenX(line.points[0].x), screenY(line.points[0].y));
    for (let index = 1; index < line.points.length; index++) {
      context.lineTo(screenX(line.points[index].x), screenY(line.points[index].y));
    }
    drawn++;
  }
  context.stroke();
  context.setLineDash([]);
  return drawn;
}

/**
 * Draws the roads' paint (road-marks.js) when zoomed in far enough: pavements, centre and lane lines, one-way arrows, zebra
 * crossings, and stop and give-way lines. Notes how much it drew (view.drawnRoadMarks).
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawRoadLines(range) {
  const scale = view.camera.scale;
  view.drawnRoadMarks = { arrows: 0, wide: 0, signs: 0, stopLines: 0, crossings: 0, pavements: 0, lights: {} };
  if (scale < ROAD_LINES_FROM_SCALE) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const drawn = view.drawnRoadMarks;
  const paint = roadPaint(engineOf(app.town));
  const white = colors['map-road-line'];
  context.save();
  context.lineCap = 'butt';
  context.lineJoin = 'round';
  drawn.pavements = strokePaint(paint.pavements, range, colors['map-pavement'], TRAFFIC.pavementWidth);
  strokePaint(paint.dashed, range, white, 0.35, [2.5, 2.5]);
  drawn.wide = strokePaint(paint.solid, range, white, 0.35);
  drawn.crossings = strokePaint(paint.crossings, range, white, TRAFFIC.pavementWidth * 0.85, [0.75, 0.75]);
  drawn.stopLines = strokePaint(paint.stopLines, range, white, 0.7);
  drawn.stopLines += strokePaint(paint.giveWayLines, range, white, 0.7, [0.6, 0.5]);
  context.lineWidth = Math.max(1, scale * 0.04);
  context.lineCap = 'round';
  context.strokeStyle = white;
  context.beginPath();
  for (const arrow of paint.arrows) {
    if (arrow.x < range.left - 1 || arrow.x > range.right + 2 || arrow.y < range.top - 1 || arrow.y > range.bottom + 2) {
      continue;
    }
    addOneWayArrow(context, screenX(arrow.x), screenY(arrow.y), arrow.dir, scale * 0.32);
    drawn.arrows++;
  }
  context.stroke();
  context.restore();
}

/**
 * Draws the junctions' signs and lights: zoomed in, one beside each approach, its lights showing what the traffic engine's
 * signal shows now; from further out, one at the corner of each junction with a control set.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawJunctionSigns(range) {
  const scale = view.camera.scale;
  if (scale < APPROACH_SIGNS_FROM_SCALE) {
    drawSetControls(range);
    return;
  }
  const traffic = engineOf(app.town);
  const drawn = view.drawnRoadMarks;
  const size = Math.max(7, Math.min(20, scale * 0.4));
  for (const approach of roadPaint(traffic).approaches) {
    if (approach.x < range.left - 1 || approach.x > range.right + 2 || approach.y < range.top - 1 || approach.y > range.bottom + 2) {
      continue;
    }
    let light;
    let height = size;
    if (approach.control === 'signal') {
      light = lightNow(approach, traffic.time);
      height = size * 1.7;
      drawn.lights[light] = (drawn.lights[light] || 0) + 1;
    }
    drawJunctionSign(view.context, approach.control, screenX(approach.x), screenY(approach.y), height, app.colors, light);
    drawn.signs++;
  }
}

/**
 * Draws one sign at the corner of each junction in view that has a control set in a project.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawSetControls(range) {
  const scale = view.camera.scale;
  if (scale < JUNCTION_SIGNS_FROM_SCALE) {
    return;
  }
  const controls = app.town.map.junctionControls || {};
  const size = 9;
  for (const key in controls) {
    const [x, y] = key.split(',').map(Number);
    if (x < range.left - 1 || x > range.right + 1 || y < range.top - 1 || y > range.bottom + 1) {
      continue;
    }
    if (tileAt(app.town, x, y) !== 'road') {
      continue;
    }
    drawJunctionSign(view.context, controls[key], screenX(x + 1), screenY(y), size, app.colors);
    view.drawnRoadMarks.signs++;
  }
}

/**
 * With the Traffic overlay (stage 5), draws each lane driven over the stretch it shows in its band's colour (overlays.js
 * overlayTrafficLanes): the town's engine lanes, on the side of the road they run, a little wider for the slower
 * bands. Notes how many lanes it drew (view.drawnTrafficLanes).
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawTrafficLanes(range) {
  view.drawnTrafficLanes = 0;
  const shown = overlayTrafficLanes();
  if (!shown || !shown.laneBands.size) {
    return;
  }
  const context = view.context;
  const scale = view.camera.scale;
  const tile = TRAFFIC.tileMetres;
  const network = engineOf(app.town).network;
  const byBand = shown.bands.map(() => []);
  for (const [laneId, bandIndex] of shown.laneBands) {
    const lane = network.lanes.get(laneId);
    if (!lane) {
      continue;
    }
    const first = lane.points[0];
    const last = lane.points[lane.points.length - 1];
    const left = Math.min(first.x, last.x) / tile;
    const right = Math.max(first.x, last.x) / tile;
    const top = Math.min(first.y, last.y) / tile;
    const bottom = Math.max(first.y, last.y) / tile;
    if (right < range.left - 1 || left > range.right + 1 || bottom < range.top - 1 || top > range.bottom + 1) {
      continue;
    }
    byBand[bandIndex].push(lane);
  }
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  byBand.forEach(function (lanes, bandIndex) {
    if (!lanes.length) {
      return;
    }
    context.strokeStyle = app.colors[shown.bands[bandIndex].token];
    context.lineWidth = Math.max(1.5, scale * (0.14 + bandIndex * 0.03));
    context.beginPath();
    for (const lane of lanes) {
      context.moveTo(screenX(lane.points[0].x / tile), screenY(lane.points[0].y / tile));
      for (let index = 1; index < lane.points.length; index++) {
        context.lineTo(screenX(lane.points[index].x / tile), screenY(lane.points[index].y / tile));
      }
    }
    context.stroke();
    view.drawnTrafficLanes += lanes.length;
  });
  context.restore();
}

/**
 * How many households live in each home.
 *
 * @returns {Map<string, number>} by home id
 */
function occupancyByHome() {
  const counts = new Map();
  for (const household of households(app.town)) {
    counts.set(household.home, (counts.get(household.home) || 0) + 1);
  }
  return counts;
}

/**
 * The block a building draws within its lot: the whole lot, or for a farm or logging camp a yard building a little in
 * from its yard's edge (stage 3g: the yard is the lot; its fields or woods are its claim), or for a house the house in
 * its garden.
 *
 * @param {object} building - the business or home
 * @returns {{x: number, y: number, w: number, h: number}} the block, in tiles
 */
function blockOf(building) {
  const lot = building.lot;
  if (isRuralBusiness(building)) {
    const margin = Math.min(0.4, lot.w / 6);
    return { x: lot.x + margin, y: lot.y + margin, w: lot.w - margin * 2, h: lot.h - margin * 2 };
  }
  const house = houseSize(building);
  if (house) {
    // the house stands towards the top of its lot, in the middle, its garden round it and below
    const above = Math.min(0.25, (lot.h - house[1]) / 2);
    return { x: lot.x + (lot.w - house[0]) / 2, y: lot.y + above, w: house[0], h: house[1] };
  }
  return lot;
}

/**
 * How big a house is drawn on its lot, in tiles (its home file's "drawn"): the rest of the lot is its garden (stage 5b).
 *
 * @param {object} building - a business or home
 * @returns {Array<number>|null} [across, down], or null for a building that fills its lot
 */
function houseSize(building) {
  if (building.kind !== 'residence') {
    return null;
  }
  return HOME_TYPES[building.homeType].drawn || null;
}

/**
 * Whether a building is a farm or a logging camp (a yard, with fields or woods it claims).
 *
 * @param {object} building - the business or home
 * @returns {boolean} true if rural
 */
function isRuralBusiness(building) {
  return building.kind === 'firm' && (building.type === 'farm' || building.type === 'logging');
}

/**
 * Draws one building: its fields or woodland if rural, then a rounded block outlined by its quality, with its icon and,
 * zoomed in, its name, quality mark, occupancy dots (homes) and the count of people inside. Closed businesses are
 * faded; with something selected, unrelated buildings are dimmed.
 *
 * @param {object} building - the business or home
 * @param {Set<string>|null} related - ids connected to the selection, or null with nothing selected
 * @param {Map<string, number>} occupancy - households living in each home
 * @param {Map<string, number>} inside - people inside each building now
 * @param {Array<{count: number, block: object}>} badges - where the counts of people inside go (drawn later, over the
 *   night tint)
 * @returns {{left: number, top: number, width: number, height: number}|null} its block on the screen, or null when it
 *   is out of view
 */
function drawBuilding(building, related, occupancy, inside, badges) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const lot = building.lot;
  const lotLeft = screenX(lot.x);
  const lotTop = screenY(lot.y);
  const lotWidth = lot.w * scale;
  const lotHeight = lot.h * scale;
  if (lotLeft > view.width || lotTop > view.height || lotLeft + lotWidth < 0 || lotTop + lotHeight < 0) {
    return null;
  }
  const closed = building.kind === 'firm' && !building.open;
  const overlay = overlayMark(building);
  let alpha = 1;
  if (related && !related.has(building.id)) {
    alpha = alpha * 0.4;
  }
  if (overlay && overlay.faded) {
    alpha = alpha * unmeasuredAlpha();
  }
  if (closed) {
    alpha = alpha * 0.45;
  }
  const progress = constructionProgress(building);
  if (progress < 1) {
    const built = builtShare(progress);
    drawConstructionSite(lotLeft, lotTop, lotWidth, lotHeight, alpha * (1 - built * 0.85));
    alpha = alpha * built;
  }
  context.globalAlpha = alpha;
  if (isRuralBusiness(building)) {
    // the yard's ground under its building (its fields or woods are drawn with the claims)
    context.fillStyle = colors['map-rural-yard'];
    context.fillRect(lotLeft, lotTop, lotWidth, lotHeight);
  }
  if (houseSize(building)) {
    drawGarden(building, lotLeft, lotTop, lotWidth, lotHeight);
  }
  const block = blockOf(building);
  const inset = Math.max(1, scale * 0.09);
  const left = screenX(block.x) + inset;
  const top = screenY(block.y) + inset;
  const width = block.w * scale - inset * 2;
  const height = block.h * scale - inset * 2;
  const radius = Math.min(10, Math.min(width, height) * 0.2);
  const isHome = building.kind === 'residence';
  const style = QUALITY_STYLE[building.quality] || QUALITY_STYLE.standard;
  context.fillStyle = colors['map-building'];
  let edgeColor = colors['map-building-edge'];
  if (isHome) {
    context.fillStyle = colors['map-home'];
    edgeColor = colors['map-home-edge'];
  } else if (building.kind === 'civic') {
    // the town's own buildings: outlined in ink, so they stand apart from businesses
    edgeColor = colors.ink;
  }
  context.beginPath();
  context.roundRect(left, top, width, height, radius);
  context.fill();
  if (isHome && !closed) {
    drawWear(building, left, top, width, height, radius, alpha);
  }
  // outline by quality: Standard plain, Poor dashed red, Good green, Enhanced double purple
  const lineWidth = Math.min(2.5, Math.max(1, scale * 0.09));
  context.lineWidth = lineWidth;
  context.strokeStyle = edgeColor;
  if (building.quality && building.quality !== 'standard') {
    context.strokeStyle = colors[style.color];
    context.lineWidth = lineWidth * 1.2;
  }
  if (closed) {
    context.strokeStyle = colors.muted;
    context.setLineDash([4, 3]);
  } else if (building.quality === 'poor') {
    context.setLineDash([Math.max(2, scale * 0.2), Math.max(1.5, scale * 0.15)]);
  }
  context.stroke();
  context.setLineDash([]);
  if (style.double && !closed && width > 8) {
    context.beginPath();
    context.roundRect(left + lineWidth * 2, top + lineWidth * 2, width - lineWidth * 4, height - lineWidth * 4, Math.max(1, radius - lineWidth));
    context.lineWidth = 1;
    context.stroke();
  }
  if (app.selected && lotOf(app.selected) === building.lot) {
    context.globalAlpha = 1;
    context.strokeStyle = colors['map-select'];
    context.lineWidth = 3;
    context.beginPath();
    context.roundRect(lotLeft - 2, lotTop - 2, lotWidth + 4, lotHeight + 4, Math.min(12, radius + 3));
    context.stroke();
    context.globalAlpha = alpha;
  }
  drawBuildingContents(building, { left, top, width, height }, occupancy, closed, alpha);
  if (overlay && overlay.color) {
    drawOverlayMark(overlay, { left, top, width, height, radius }, alpha);
  }
  context.globalAlpha = 1;
  const count = inside.get(building.id) || 0;
  if (count > 0) {
    badges.push({ count, block: { left, top, width, height } });
  }
  return { left, top, width, height };
}

/**
 * A house's garden: its lot in lawn green with a hedge round it and, zoomed in, a few shrubs along its foot (always in
 * the same places for a house).
 *
 * @param {Home} building - the house
 * @param {number} left - its lot's left edge, in pixels
 * @param {number} top - its top edge
 * @param {number} width - its width
 * @param {number} height - its height
 * @returns {void}
 */
function drawGarden(building, left, top, width, height) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const inset = Math.max(0.5, scale * 0.05);
  context.fillStyle = colors['map-garden'];
  context.beginPath();
  context.roundRect(left + inset, top + inset, width - inset * 2, height - inset * 2, Math.min(5, scale * 0.2));
  context.fill();
  if (scale < 9) {
    return;
  }
  context.strokeStyle = colors['zone-residential'];
  context.lineWidth = Math.max(1, scale * 0.06);
  context.stroke();
  context.fillStyle = colors['zone-residential'];
  const shrubs = building.lot.w * 2;
  for (let index = 0; index < shrubs; index++) {
    const across = (index + 0.5) / shrubs * width;
    const wobble = ((building.lot.x * 7 + building.lot.y * 13 + index * 5) % 10) / 10;
    context.beginPath();
    context.arc(left + across, top + height - scale * (0.22 + wobble * 0.12), scale * (0.07 + wobble * 0.05), 0, Math.PI * 2);
    context.fill();
  }
}

/**
 * How busy a business is, from its lines' smoothed share busy (line.util; an exporter that sells all it makes counts as
 * busy): the average over its lines that have a figure, or null with none yet.
 *
 * @param {Business} business - the business
 * @returns {number|null} from 0 up (1 = all it could make), or null
 */
function activityOf(business) {
  let total = 0;
  let counted = 0;
  for (const line of business.lines) {
    if (line.util != null && Number.isFinite(line.util)) {
      total += Math.min(1, line.util);
      counted++;
    }
  }
  if (!counted) {
    return null;
  }
  return total / counted;
}

/**
 * A business's activity bar, under its block while an overlay is on: a thin track filled to its share busy, green from
 * ACTIVITY_GOOD_FROM and grey under it.
 *
 * @param {Business} business - the business
 * @param {{left: number, top: number, width: number, height: number}} block - its block on the screen
 * @returns {void}
 */
function drawActivityBar(business, block) {
  const util = activityOf(business);
  if (util === null || block.width < BADGES_FROM_PIXELS) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const top = block.top + block.height + ACTIVITY_BAR_GAP;
  context.save();
  context.globalAlpha = 1;
  context.fillStyle = colors.line;
  context.beginPath();
  context.roundRect(block.left, top, block.width, ACTIVITY_BAR_PIXELS, ACTIVITY_BAR_PIXELS / 2);
  context.fill();
  context.fillStyle = colors.muted;
  if (util >= ACTIVITY_GOOD_FROM) {
    context.fillStyle = colors.good;
  }
  context.beginPath();
  context.roundRect(block.left, top, Math.max(ACTIVITY_BAR_PIXELS, block.width * util), ACTIVITY_BAR_PIXELS, ACTIVITY_BAR_PIXELS / 2);
  context.fill();
  context.restore();
}

/**
 * A building's status disc (status-view.js), centred on its block's top edge: a round disc in its main cause's colour
 * (red when it stops the building working, amber when it holds it back) with the cause's icon; and, for a business
 * selling out, a small green arrow at its top-right corner. Drawn over the night tint. Notes where it drew them
 * (view.drawnStatus).
 *
 * @param {{building: object, block: object, causes: Array<{cause: string, severity: string}>}} entry - the building,
 *   its block on the screen and its causes
 * @returns {void}
 */
function drawStatusDisc(entry) {
  const block = entry.block;
  if (Math.min(block.width, block.height) < BADGES_FROM_PIXELS) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const size = Math.max(BADGE_MIN_PIXELS, Math.min(BADGE_MAX_PIXELS, view.camera.scale * 0.7));
  const radius = size / 2;
  const main = mainCause(entry.causes);
  const opportunity = entry.causes.some(found => found.cause === 'sellingOut');
  const centreX = block.left + block.width / 2;
  const centreY = block.top + 1;
  context.save();
  context.globalAlpha = 1;
  if (main) {
    context.beginPath();
    context.arc(centreX, centreY, radius, 0, Math.PI * 2);
    context.fillStyle = colors[severityTone(main.severity)];
    context.fill();
    context.lineWidth = Math.max(1.5, size * 0.1);
    context.strokeStyle = colors.panel;
    context.stroke();
    drawEmoji(context, CAUSE_ICONS[main.cause], centreX, centreY, size * 0.64);
  }
  if (opportunity) {
    const arrowSize = size * 0.7;
    const arrowX = block.left + block.width - arrowSize * 0.3;
    const arrowY = block.top + arrowSize * 0.3;
    context.beginPath();
    context.arc(arrowX, arrowY, arrowSize / 2, 0, Math.PI * 2);
    context.fillStyle = colors.good;
    context.fill();
    context.strokeStyle = colors.panel;
    context.lineWidth = Math.max(1, arrowSize * 0.1);
    context.stroke();
    context.beginPath();
    context.moveTo(arrowX, arrowY - arrowSize * 0.28);
    context.lineTo(arrowX + arrowSize * 0.22, arrowY + arrowSize * 0.05);
    context.lineTo(arrowX - arrowSize * 0.22, arrowY + arrowSize * 0.05);
    context.closePath();
    context.moveTo(arrowX - arrowSize * 0.07, arrowY + arrowSize * 0.05);
    context.lineTo(arrowX - arrowSize * 0.07, arrowY + arrowSize * 0.26);
    context.lineTo(arrowX + arrowSize * 0.07, arrowY + arrowSize * 0.26);
    context.lineTo(arrowX + arrowSize * 0.07, arrowY + arrowSize * 0.05);
    context.fillStyle = colors.panel;
    context.fill();
  }
  context.restore();
  let cause = null;
  let severity = null;
  if (main) {
    cause = main.cause;
    severity = main.severity;
  }
  view.drawnStatus.push({
    id: entry.building.id, cause, severity, all: entry.causes.map(found => found.cause), opportunity,
    x: centreX, y: centreY,
  });
}

/**
 * A building site on a lot (construction.js): bare earth, a scaffolding cross-hatch, a dashed edge and, when the lot is
 * big enough on the screen, a roadworks sign in the middle.
 *
 * @param {number} left - the lot's left edge on the screen
 * @param {number} top - its top edge
 * @param {number} width - its width in pixels
 * @param {number} height - its height in pixels
 * @param {number} alpha - how strongly the site is drawn, 0 to 1
 * @returns {void}
 */
function drawConstructionSite(left, top, width, height, alpha) {
  if (alpha <= 0.01) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const inset = Math.max(1, scale * 0.06);
  const siteLeft = left + inset;
  const siteTop = top + inset;
  const siteWidth = width - inset * 2;
  const siteHeight = height - inset * 2;
  context.save();
  context.globalAlpha = alpha * 0.55;
  context.fillStyle = colors.warn;
  context.fillRect(siteLeft, siteTop, siteWidth, siteHeight);
  context.beginPath();
  context.rect(siteLeft, siteTop, siteWidth, siteHeight);
  context.clip();
  // the scaffolding: poles both ways across the lot
  context.globalAlpha = alpha * 0.8;
  context.strokeStyle = colors['map-building-edge'];
  context.lineWidth = Math.max(1, Math.min(2, scale * 0.07));
  const step = Math.max(5, scale * 0.45);
  context.beginPath();
  for (let offset = -siteHeight; offset < siteWidth; offset += step) {
    context.moveTo(siteLeft + offset, siteTop + siteHeight);
    context.lineTo(siteLeft + offset + siteHeight, siteTop);
    context.moveTo(siteLeft + offset, siteTop);
    context.lineTo(siteLeft + offset + siteHeight, siteTop + siteHeight);
  }
  context.stroke();
  context.restore();
  context.save();
  context.globalAlpha = alpha;
  context.strokeStyle = colors.warn;
  context.lineWidth = Math.max(1.5, Math.min(2.5, scale * 0.1));
  context.setLineDash([Math.max(3, scale * 0.25), Math.max(2, scale * 0.18)]);
  context.strokeRect(siteLeft, siteTop, siteWidth, siteHeight);
  context.setLineDash([]);
  const iconSize = Math.min(34, Math.min(siteWidth, siteHeight) * 0.75);
  if (iconSize >= 8) {
    drawEmoji(context, '🚧', left + width / 2, top + height / 2, iconSize);
  }
  context.restore();
}

/**
 * An overlay's mark on a building (overlays.js): its block covered in the overlay's colour and, when the block is big
 * enough to read, its number in the middle.
 *
 * @param {{color: string, alpha: number, label: string}} mark - the overlay's mark
 * @param {{left: number, top: number, width: number, height: number, radius: number}} block - the block on screen
 * @param {number} alpha - how faded the building is drawn (with something selected, unrelated ones are)
 * @returns {void}
 */
function drawOverlayMark(mark, block, alpha) {
  const context = view.context;
  context.save();
  context.globalAlpha = alpha * mark.alpha;
  context.fillStyle = mark.color;
  context.beginPath();
  context.roundRect(block.left, block.top, block.width, block.height, block.radius);
  context.fill();
  context.globalAlpha = alpha;
  context.strokeStyle = mark.color;
  context.lineWidth = 2;
  context.stroke();
  context.restore();
  if (Math.min(block.width, block.height) >= OVERLAY_LABEL_FROM_PIXELS) {
    const size = Math.max(10, Math.min(14, block.height * 0.28));
    drawHaloLabel(mark.label, block.left + block.width / 2, block.top + block.height / 2 - size / 2, size);
  }
}

/**
 * A small count, top left of a building, of the people inside it right now (at home, at work, eating or shopping).
 * Shown only when zoomed in far enough and someone is in.
 *
 * @param {number} count - people inside
 * @param {{left: number, top: number, width: number, height: number}} block - the building's block on screen
 * @returns {void}
 */
function drawInsideBadge(count, block) {
  if (count <= 0 || Math.min(block.width, block.height) < INSIDE_BADGE_FROM_PIXELS) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const text = String(count);
  context.font = `700 10px ${BODY_FONT}`;
  const width = Math.max(14, context.measureText(text).width + 8);
  const left = block.left + 3;
  const top = block.top + 3;
  context.fillStyle = colors.ink;
  context.beginPath();
  context.roundRect(left, top, width, 14, 7);
  context.fill();
  context.fillStyle = colors.panel;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, left + width / 2, top + 7.5);
}

/**
 * Draws what's on a building's block: its icon, and as room allows its name, quality mark or occupancy
 * dots. Its name goes under the lot when the block is too small to hold it.
 *
 * @param {object} building - the business or home
 * @param {{left: number, top: number, width: number, height: number}} block - the block, in pixels
 * @param {Map<string, number>} occupancy - households living in each home
 * @param {boolean} closed - whether it's a closed business
 * @param {number} alpha - its opacity
 * @returns {void}
 */
function drawBuildingContents(building, block, occupancy, closed, alpha) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const isHome = building.kind === 'residence';
  const shortest = Math.min(block.width, block.height);
  const nameInside = block.width >= 70 && block.height >= 52;
  const centreX = block.left + block.width / 2;
  let iconY = block.top + block.height / 2;
  if (nameInside) {
    iconY = block.top + block.height * 0.42;
  }
  let iconSize = Math.min(44, shortest * 0.55);
  if (isHome && block.height < 52) {
    // leave room for the occupancy dots underneath
    iconSize = iconSize * 0.85;
    iconY -= Math.min(3.2, Math.max(1.4, scale * 0.08)) * 1.3;
  }
  if (iconSize >= 6) {
    const style = QUALITY_STYLE[building.quality] || QUALITY_STYLE.standard;
    if (isHome) {
      context.globalAlpha = alpha * style.fade;
    }
    drawEmoji(context, building.emoji, centreX, iconY, iconSize);
    context.globalAlpha = alpha;
  }
  let name = building.name;
  if (closed) {
    name += ' · closed';
  }
  if (nameInside) {
    const fontSize = Math.min(13, Math.max(10, block.width / 9));
    context.font = `700 ${fontSize}px ${BODY_FONT}`;
    context.fillStyle = colors['map-label'];
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillText(fitText(name, block.width - 8), centreX, iconY + iconSize * 0.62);
  } else if (showsNameUnder(building)) {
    drawHaloLabel(name, centreX, block.top + block.height + 3, 11);
  }
  const markSize = Math.min(12, Math.max(8, scale * 0.32));
  let decayMarkX = block.left + block.width - markSize * 0.6;
  if (qualityMarkOf(building.quality) && shortest >= 18) {
    drawQualityMark(context, building.quality, block.left + block.width - markSize * 0.6, block.top + markSize * 0.55, markSize);
    decayMarkX -= markSize * 1.9;
  }
  if (isHome && unitsBelow(building).length && shortest >= 12) {
    drawDecayMark(decayMarkX - markSize * 0.2, block.top + markSize * 0.75, markSize * 1.4);
  }
  if (isHome) {
    drawOccupancy(building, block, occupancy.get(building.id) || 0);
  }
}

/**
 * A home building's units whose quality has dropped below the quality the building was built to (its upkeep went
 * unpaid: the building has one condition, so either all of them or none).
 *
 * @param {Home} home - the home building
 * @returns {Array<HomeUnit>} the units below it
 */
function unitsBelow(home) {
  return home.units.filter(unit => qualityIndex(unit.quality) < qualityIndex(home.built));
}

/**
 * Makes a run-down home building look worn, so it shows at village zoom: its block tinted in the Poor colour with
 * diagonal streaks, once its quality has dropped below the quality it was built to. It leaves
 * the block's outline as the current path, as it found it.
 *
 * @param {Home} home - the home building
 * @param {number} left - the block's left edge, in pixels
 * @param {number} top - the block's top edge, in pixels
 * @param {number} width - the block's width, in pixels
 * @param {number} height - the block's height, in pixels
 * @param {number} radius - its corner radius, in pixels
 * @param {number} alpha - the building's opacity
 * @returns {void}
 */
function drawWear(home, left, top, width, height, radius, alpha) {
  const share = unitsBelow(home).length / home.units.length;
  if (share <= 0) {
    return;
  }
  const context = view.context;
  const color = app.colors[QUALITY_STYLE.poor.color];
  context.save();
  context.beginPath();
  context.roundRect(left, top, width, height, radius);
  context.clip();
  context.fillStyle = color;
  context.globalAlpha = alpha * (0.1 + 0.25 * share);
  context.fillRect(left, top, width, height);
  context.globalAlpha = alpha * (0.2 + 0.4 * share);
  context.strokeStyle = color;
  context.lineWidth = Math.max(1, view.camera.scale * 0.06);
  const gap = Math.max(5, view.camera.scale * 0.4);
  context.beginPath();
  for (let offset = -height; offset < width; offset += gap) {
    context.moveTo(left + offset, top + height);
    context.lineTo(left + offset + height, top);
  }
  context.stroke();
  context.restore();
  // leave the block's outline as the current path: the caller strokes it next
  context.beginPath();
  context.roundRect(left, top, width, height, radius);
}

/**
 * Draws the mark for a home building decayed below the quality it was built to: a "▾" badge filled in the
 * Poor colour, top right (left of its quality mark, if it has one).
 *
 * @param {number} x - the badge's centre, in pixels
 * @param {number} y - the badge's centre, in pixels
 * @param {number} size - its font size, in pixels
 * @returns {void}
 */
function drawDecayMark(x, y, size) {
  const context = view.context;
  const colors = app.colors;
  const color = colors[QUALITY_STYLE.poor.color];
  context.font = `700 ${size}px ${BODY_FONT}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const width = context.measureText('▾').width + size * 0.5;
  context.fillStyle = color;
  context.beginPath();
  context.roundRect(x - width / 2, y - size * 0.55, width, size * 1.1, size * 0.3);
  context.fill();
  context.strokeStyle = colors.panel;
  context.lineWidth = 1;
  context.stroke();
  context.fillStyle = colors.panel;
  context.fillText('▾', x, y + size * 0.05);
}

/**
 * Whether a building's name goes under its lot at this zoom: businesses from one zoom, blocks of flats from a closer
 * one, single houses never (they're all "House").
 *
 * @param {object} building - the business or home
 * @returns {boolean} true to label it
 */
function showsNameUnder(building) {
  const scale = view.camera.scale;
  if (building.kind === 'firm' || building.kind === 'civic') {
    return scale >= BUSINESS_NAMES_FROM_SCALE;
  }
  return building.cap > 1 && scale >= HOME_NAMES_FROM_SCALE;
}

/**
 * Draws a home's units as dots along the bottom of its block, one per unit in order (filled = a household lives
 * there; a unit decayed below the quality it was built to is drawn in the Poor colour), or as "3/6" when the dots won't
 * fit.
 *
 * @param {Home} home - the home
 * @param {{left: number, top: number, width: number, height: number}} block - its block, in pixels
 * @param {number} living - how many households live there
 * @returns {void}
 */
function drawOccupancy(home, block, living) {
  const context = view.context;
  const colors = app.colors;
  const capacity = Math.max(home.cap || 1, living);
  const radius = Math.min(3.2, Math.max(1.4, view.camera.scale * 0.08));
  const spacing = radius * 2.8;
  const rowWidth = capacity * spacing;
  if (rowWidth <= block.width - 4 && block.height >= 14) {
    const firstX = block.left + block.width / 2 - rowWidth / 2 + spacing / 2;
    const dotY = block.top + block.height - radius - 3;
    context.lineWidth = 1;
    const below = unitsBelow(home);
    for (let i = 0; i < capacity; i++) {
      const unit = home.units[i];
      let dotColor = colors.ink;
      if (unit && below.includes(unit)) {
        dotColor = colors[QUALITY_STYLE.poor.color];
      }
      context.strokeStyle = dotColor;
      context.beginPath();
      context.arc(firstX + i * spacing, dotY, radius, 0, Math.PI * 2);
      let occupied = i < living;
      if (unit) {
        occupied = Boolean(residentOf(app.town, home, unit));
      }
      if (occupied) {
        context.fillStyle = dotColor;
        context.fill();
      } else {
        context.fillStyle = colors.panel;
        context.fill();
        context.stroke();
      }
    }
  } else if (block.width >= 26 && block.height >= 20) {
    context.font = `700 9px ${BODY_FONT}`;
    context.fillStyle = colors['map-label'];
    context.textAlign = 'center';
    context.textBaseline = 'bottom';
    context.fillText(`${living}/${capacity}`, block.left + block.width / 2, block.top + block.height - 1);
  }
}

/**
 * Shortens text with an ellipsis until it fits a width (in the context's current font).
 *
 * @param {string} text - the text
 * @param {number} width - the most pixels it may take
 * @returns {string} the text, shortened if need be
 */
function fitText(text, width) {
  const context = view.context;
  if (context.measureText(text).width <= width) {
    return text;
  }
  let shortened = text;
  while (shortened.length > 1 && context.measureText(shortened + '…').width > width) {
    shortened = shortened.slice(0, -1);
  }
  return shortened + '…';
}

/**
 * Draws a label with a halo, so it reads on any tile.
 *
 * @param {string} text - the label
 * @param {number} x - its centre, in pixels
 * @param {number} y - its top, in pixels
 * @param {number} size - font size, in pixels
 * @returns {void}
 */
function drawHaloLabel(text, x, y, size) {
  const context = view.context;
  context.font = `700 ${size}px ${BODY_FONT}`;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.lineJoin = 'round';
  context.lineWidth = 3;
  context.strokeStyle = app.colors['map-label-halo'];
  context.strokeText(text, x, y);
  context.fillStyle = app.colors['map-label'];
  context.fillText(text, x, y);
}

/**
 * Draws the land farms and logging camps claim (stage 3g), in view: a farm's tiles as crop rows, a logging camp's as a
 * worked stand (a light tint over the woods, with fewer trees), each claim faded when its business is closed; then a
 * thin outline along each claim's edge (where the next tile isn't the same business's), in the selection colour for
 * the selected business.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawClaims(range) {
  const town = app.town;
  const map = town.map;
  if (!map.claims) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const size = Math.ceil(scale) + 0.5;
  const edges = [];
  const trees = [];
  for (let y = range.top; y <= range.bottom; y++) {
    for (let x = range.left; x <= range.right; x++) {
      const id = map.claims[y * map.width + x];
      if (id === null) {
        continue;
      }
      const business = town.byId[id];
      if (!business) {
        continue;
      }
      const left = Math.floor(screenX(x));
      const top = Math.floor(screenY(y));
      context.globalAlpha = business.open ? 1 : 0.5;
      if (business.type === 'farm') {
        // crop rows: two stripes across each tile, lined up from tile to tile
        context.fillStyle = colors['map-field'];
        context.fillRect(left, top, size, size);
        context.fillStyle = colors['map-field-alt'];
        context.fillRect(left, top + scale * 0.15, size, Math.max(1, scale * 0.2));
        context.fillRect(left, top + scale * 0.6, size, Math.max(1, scale * 0.2));
      } else {
        // a worked stand: the woods lightened, with some of its trees felled
        context.globalAlpha = (business.open ? 1 : 0.5) * 0.45;
        context.fillStyle = colors['map-rural-yard'];
        context.fillRect(left, top, size, size);
        if (tileNoise(x, y, 5) < 0.5) {
          trees.push(x, y);
        }
      }
      // its edges: where the tile beside isn't the same business's
      for (const [dx, dy, side] of [[0, -1, 'top'], [0, 1, 'bottom'], [-1, 0, 'left'], [1, 0, 'right']]) {
        const nx = x + dx;
        const ny = y + dy;
        const inside = nx >= 0 && ny >= 0 && nx < map.width && ny < map.height;
        if (!inside || map.claims[ny * map.width + nx] !== id) {
          edges.push({ x, y, side, id });
        }
      }
    }
  }
  context.globalAlpha = 1;
  if (trees.length && scale >= 10) {
    context.fillStyle = colors['map-tree'];
    context.beginPath();
    for (let i = 0; i < trees.length; i += 2) {
      addTreeMarks(trees[i], trees[i + 1]);
    }
    context.fill();
  }
  const selectedId = app.selected ? app.selected.id : null;
  for (const selectedPass of [false, true]) {
    context.beginPath();
    for (const edge of edges) {
      if ((edge.id === selectedId) !== selectedPass) continue;
      const left = screenX(edge.x);
      const top = screenY(edge.y);
      if (edge.side === 'top') {
        context.moveTo(left, top);
        context.lineTo(left + scale, top);
      } else if (edge.side === 'bottom') {
        context.moveTo(left, top + scale);
        context.lineTo(left + scale, top + scale);
      } else if (edge.side === 'left') {
        context.moveTo(left, top);
        context.lineTo(left, top + scale);
      } else {
        context.moveTo(left + scale, top);
        context.lineTo(left + scale, top + scale);
      }
    }
    context.strokeStyle = selectedPass ? colors['map-select'] : colors['map-building-edge'];
    context.lineWidth = selectedPass ? 2.5 : Math.min(1.5, Math.max(0.75, scale * 0.06));
    context.stroke();
  }
}

/**
 * The selected node's connections on the map, each to another building's lot: for a business, where its staff and
 * customers live, its suppliers and owner; for a home, its residents' workplaces and shops, and its landlord; for a
 * household, its home, work and shops; for the outside world, who trades with it (a person has none: their dot is
 * ringed instead). Lines to the same lot of the same kind are merged and counted.
 *
 * @returns {{from: object, lines: Array<object>, related: Set<string>}|null} the selected lot, the lines and the ids of
 *   every building connected, or null with nothing selected
 */
function selectedConnections() {
  const selected = app.selected;
  if (!selected || selected.kind === 'person' || selected.kind === 'truck') {
    return null;
  }
  const fromLot = lotOf(selected);
  if (!fromLot) {
    return null;
  }
  const town = app.town;
  const subjects = new Set([selected]);
  if (selected.kind === 'residence') {
    for (const household of households(town)) {
      if (household.home === selected.id) {
        subjects.add(household);
      }
    }
  }
  const lines = new Map();
  const related = new Set([selected.id]);
  for (const edge of edges()) {
    let other = null;
    if (subjects.has(edge.a)) {
      other = edge.b;
    } else if (subjects.has(edge.b)) {
      other = edge.a;
    }
    if (!other || !isVisible(other)) {
      continue;
    }
    let building = other;
    if (other.kind === 'household') {
      building = town.byId[other.home];
    }
    const toLot = lotOf(building);
    if (!building || !toLot || toLot === fromLot) {
      continue;
    }
    related.add(building.id);
    const key = building.id + '|' + edge.type;
    const line = lines.get(key);
    if (line) {
      line.count++;
    } else {
      lines.set(key, { toLot, type: edge.type, count: 1 });
    }
  }
  return { fromLot, lines: [...lines.values()], related };
}

/**
 * Draws the selected building's connections as thin lines from its lot to each connected lot, coloured by kind (work,
 * shopping and eating, supply, ownership); more households down one line make it a little thicker.
 *
 * @param {{fromLot: object, lines: Array<object>}} connections - from selectedConnections()
 * @returns {void}
 */
function drawConnections(connections) {
  const context = view.context;
  const colors = app.colors;
  const from = lotCentre(connections.fromLot);
  const startX = screenX(from.x);
  const startY = screenY(from.y);
  const dashes = { own: [5, 4], eat: [2, 4] };
  for (const line of connections.lines) {
    const to = lotCentre(line.toLot);
    const endX = screenX(to.x);
    const endY = screenY(to.y);
    context.strokeStyle = colors[EDGE_COLOR[line.type]];
    context.fillStyle = context.strokeStyle;
    context.globalAlpha = 0.85;
    context.lineWidth = Math.min(4, 1.3 + Math.log2(line.count) * 0.7);
    context.setLineDash(dashes[line.type] || []);
    context.beginPath();
    context.moveTo(startX, startY);
    context.lineTo(endX, endY);
    context.stroke();
    context.setLineDash([]);
    context.beginPath();
    context.arc(endX, endY, 3, 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;
}

/**
 * Where the road to the outside world is marked: a globe badge just inside the map edge, by the road, on the screen.
 *
 * @returns {{x: number, y: number, radius: number, arrow: string}} the badge's centre and radius, and the arrow pointing
 *   off the map
 */
function outsideMarker() {
  const map = app.town.map;
  const outside = map.outside;
  const scale = view.camera.scale;
  let inwardX = 0;
  let inwardY = 0;
  let arrow = '→';
  if (outside.x <= 0) {
    inwardX = 1;
    arrow = '←';
  } else if (outside.x >= map.width - 1) {
    inwardX = -1;
    arrow = '→';
  } else if (outside.y <= 0) {
    inwardY = 1;
    arrow = '↑';
  } else {
    inwardY = -1;
    arrow = '↓';
  }
  const radius = Math.min(16, Math.max(9, scale * 0.6));
  const offset = Math.max(1.5, radius * 1.6 / scale);
  const x = screenX(outside.x + 0.5 + inwardX * offset);
  const y = screenY(outside.y + 0.5 + inwardY * offset) - radius - scale * 0.6;
  return { x, y, radius, arrow };
}

/**
 * Marks where the road leaves the map: a globe badge and "To the outside world".
 *
 * @returns {void}
 */
function drawOutsideMarker() {
  const context = view.context;
  const colors = app.colors;
  const marker = outsideMarker();
  if (marker.x < -200 || marker.y < -60 || marker.x > view.width + 200 || marker.y > view.height + 60) {
    return;
  }
  context.fillStyle = colors.panel;
  context.strokeStyle = colors.ink;
  context.lineWidth = 2;
  if (app.selected && app.selected.kind === 'world') {
    context.strokeStyle = colors['map-select'];
    context.lineWidth = 3;
  }
  context.beginPath();
  context.arc(marker.x, marker.y, marker.radius, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  drawEmoji(context, '🌍', marker.x, marker.y, marker.radius * 1.3);
  const label = `To the outside world ${marker.arrow}`;
  context.font = `700 12px ${BODY_FONT}`;
  const labelWidth = context.measureText(label).width;
  let labelX = marker.x - marker.radius - 6 - labelWidth / 2;
  if (marker.arrow === '←') {
    labelX = marker.x + marker.radius + 6 + labelWidth / 2;
  }
  drawHaloLabel(label, labelX, marker.y - 7, 12);
}

/**
 * A truck under the pointer, in words: what it carries and where it's going.
 *
 * @param {{truck: Truck, loaded: boolean}} drawn - the truck as drawn
 * @returns {string} e.g. 'Truck with produce from Hill Farm to Corner Grocery', 'Truck going back to Hill Farm'
 */
function truckText(drawn) {
  const truck = drawn.truck;
  if (!drawn.loaded) {
    return `Truck going back to ${placeName(truck.from)}`;
  }
  const goods = truck.goods.map(good => goodName(good, null)).join(', ');
  return `Truck with ${goods} from ${placeName(truck.from)} to ${placeName(truck.to)}`;
}

/**
 * Shows the name and doing of the walker under the pointer, or what a truck carries, or else the name of the building
 * under it (not the selected one: its card names it).
 *
 * @returns {void}
 */
function drawHoverLabel() {
  const hover = view.hover;
  const point = view.hoverPoint;
  if (!point || view.drag) {
    return;
  }
  if (view.toolPress && !(mapTool && view.hoverTile && mapTool.hoverText(view.hoverTile))) {
    return;
  }
  let text = '';
  if (mapTool && view.hoverTile) {
    text = mapTool.hoverText(view.hoverTile) || '';
  }
  const walker = view.hoverPerson;
  if (text) {
    // the tool's own label (a drafted item's problem, a tile's zone) comes first
  } else if (walker) {
    text = `${walker.person.name} · ${doingText(walker.position, placeName)}`;
  } else if (view.hoverTruck) {
    text = truckText(view.hoverTruck);
  } else if (hover && hover.kind !== 'world' && hover !== app.selected) {
    // its name and its main cause in a few words (status-view.js), so the map alone says why
    text = hover.name;
    const main = mainCause(causesNow(hover));
    if (main) {
      text += ` · ${CAUSES[main.cause].label}`;
    }
  } else if (!hover && !toolTakesPresses()) {
    // the Power overlay names the grid under the pointer
    text = overlayHoverText(view.hoverTile);
  }
  if (!text) {
    return;
  }
  const context = view.context;
  const colors = app.colors;
  context.font = `700 12px ${BODY_FONT}`;
  const width = context.measureText(text).width + 14;
  const left = Math.min(view.width - width - 4, point.x + 14);
  const top = Math.max(4, point.y - 30);
  context.fillStyle = colors.panel;
  context.strokeStyle = colors.line;
  context.lineWidth = 1;
  context.beginPath();
  context.roundRect(left, top, width, 22, 6);
  context.fill();
  context.stroke();
  context.fillStyle = colors.text;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillText(text, left + 7, top + 11.5);
}

// ----- Map tools: zone tints and the draft's ghosts ---------------------------------------------------------------------

/**
 * A zone's colour token (state.js reads them from the page's CSS).
 *
 * @param {string} zone - 'residential', 'commercial', 'industrial' or 'agricultural'
 * @returns {string} the colour
 */
export function zoneColor(zone) {
  return app.colors['zone-' + zone];
}

/**
 * Tints every visible zoned tile its zone's colour, and draws the pattern of each condition painted on it (not on roads
 * or water: a zone under a road comes back if the road is taken up). Buildings are drawn over the tint, so their zone
 * shows as a rim around them.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @param {object} land - the map whose zones and conditions to show (the town's, or a project's view of it)
 * @returns {void}
 */
function drawZoneTints(range, land) {
  const map = app.town.map;
  const context = view.context;
  const scale = view.camera.scale;
  const size = Math.ceil(scale) + 0.5;
  const patterned = new Map();
  context.save();
  context.globalAlpha = 0.36;
  for (let y = range.top; y <= range.bottom; y++) {
    for (let x = range.left; x <= range.right; x++) {
      const code = land.zones[y * map.width + x];
      if (!code) {
        continue;
      }
      const kind = tileAt(app.town, x, y);
      if (kind === 'road' || kind === 'water') {
        continue;
      }
      context.fillStyle = zoneColor(ZONE_NAMES[code]);
      context.fillRect(Math.floor(screenX(x)), Math.floor(screenY(y)), size, size);
      if (land.conditions[y * map.width + x] !== 0) {
        for (const condition of CONDITIONS) {
          if (conditionsAt(land, x, y).includes(condition.key)) {
            if (!patterned.has(condition.pattern)) {
              patterned.set(condition.pattern, new Path2D());
            }
            patterned.get(condition.pattern).rect(Math.floor(screenX(x)), Math.floor(screenY(y)), size, size);
          }
        }
      }
    }
  }
  context.restore();
  for (const [pattern, area] of patterned) {
    fillWithPattern(area, pattern);
  }
}

// each condition pattern as a small repeating picture, by pattern and colour (made once)
const patternTiles = new Map();
// the side of a pattern's repeating picture, in pixels
const PATTERN_SIZE = 12;

/**
 * Fills an area of the map with a condition's pattern: dots, lines, crossed lines or checks. The pattern is fixed to the
 * map, so it moves with it.
 *
 * @param {Path2D} area - the area, in screen pixels
 * @param {string} pattern - the pattern's name in zoning.jsonc
 * @returns {void}
 */
function fillWithPattern(area, pattern) {
  const context = view.context;
  const key = pattern + app.colors.text;
  if (!patternTiles.has(key)) {
    patternTiles.set(key, patternPicture(pattern));
  }
  const fill = context.createPattern(patternTiles.get(key), 'repeat');
  fill.setTransform(new DOMMatrix().translate(screenX(0), screenY(0)));
  context.save();
  context.globalAlpha = 0.5;
  context.fillStyle = fill;
  context.fill(area);
  context.restore();
}

/**
 * Draws one repeat of a condition's pattern.
 *
 * @param {string} pattern - 'dots', 'lines', 'crossed' or 'checks'
 * @returns {HTMLCanvasElement} the picture
 */
function patternPicture(pattern) {
  const picture = document.createElement('canvas');
  const size = PATTERN_SIZE;
  picture.width = size;
  picture.height = size;
  const pen = picture.getContext('2d');
  pen.fillStyle = app.colors.text;
  pen.strokeStyle = app.colors.text;
  pen.lineWidth = 1.3;
  if (pattern === 'dots') {
    pen.beginPath();
    pen.arc(size / 2, size / 2, 1.7, 0, Math.PI * 2);
    pen.fill();
    return picture;
  }
  if (pattern === 'checks') {
    pen.fillRect(0, 0, size / 3, size / 3);
    pen.fillRect(size / 2, size / 2, size / 3, size / 3);
    return picture;
  }
  // a diagonal, with its ends carried into the corners so the repeats join up
  pen.beginPath();
  for (const shift of [-size, 0, size]) {
    pen.moveTo(shift, size);
    pen.lineTo(shift + size, 0);
    if (pattern === 'crossed') {
      pen.moveTo(shift, 0);
      pen.lineTo(shift + size, size);
    }
  }
  pen.stroke();
  return picture;
}

/**
 * Tints every visible tile of a grid in its grid's colour (by its number, grid-report.js), stronger for the grid the
 * key shows, and outlines each grid where its tiles end, so separate grids read apart even side by side. With the
 * pylon tools the tint is strong ('tool'); for the Power overlay it is faint and the outline thin and dashed
 * ('overlay'), so the buildings' own tints read first; a water network's roads and pipes are narrow, so its tint is
 * stronger, with the same thin dashed outline ('water').
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @param {{gridOfTile: Int32Array}} grids - each tile's grid number, −1 for none (grid-report.js gridTilesOf)
 * @param {number} shownNumber - the grid drawn stronger, or −1
 * @param {string} look - 'tool', 'overlay' or 'water'
 * @returns {void}
 */
function drawGridTints(range, grids, shownNumber, look) {
  const thin = look !== 'tool';
  const map = app.town.map;
  const context = view.context;
  const scale = view.camera.scale;
  const size = Math.ceil(scale) + 0.5;
  const fills = new Map();
  const edges = new Map();
  for (let y = range.top; y <= range.bottom; y++) {
    for (let x = range.left; x <= range.right; x++) {
      const grid = grids.gridOfTile[y * map.width + x];
      if (grid < 0) {
        continue;
      }
      const token = gridColorToken(grid);
      const shown = grid === shownNumber;
      let fillKey = token;
      if (shown) {
        fillKey = token + '|shown';
      }
      if (!fills.has(fillKey)) {
        fills.set(fillKey, { token, shown, path: new Path2D() });
      }
      const left = Math.floor(screenX(x));
      const top = Math.floor(screenY(y));
      fills.get(fillKey).path.rect(left, top, size, size);
      if (!edges.has(token)) {
        edges.set(token, new Path2D());
      }
      const edge = edges.get(token);
      const right = screenX(x + 1);
      const bottom = screenY(y + 1);
      if (x === 0 || grids.gridOfTile[y * map.width + x - 1] !== grid) {
        edge.moveTo(screenX(x), screenY(y));
        edge.lineTo(screenX(x), bottom);
      }
      if (x === map.width - 1 || grids.gridOfTile[y * map.width + x + 1] !== grid) {
        edge.moveTo(right, screenY(y));
        edge.lineTo(right, bottom);
      }
      if (y === 0 || grids.gridOfTile[(y - 1) * map.width + x] !== grid) {
        edge.moveTo(screenX(x), screenY(y));
        edge.lineTo(right, screenY(y));
      }
      if (y === map.height - 1 || grids.gridOfTile[(y + 1) * map.width + x] !== grid) {
        edge.moveTo(screenX(x), bottom);
        edge.lineTo(right, bottom);
      }
    }
  }
  context.save();
  let tint = GRID_TINT_ALPHA;
  let shownTint = GRID_SHOWN_ALPHA;
  if (look === 'overlay') {
    tint = OVERLAY_TINT_ALPHA;
    shownTint = OVERLAY_SHOWN_ALPHA;
  } else if (look === 'water') {
    tint = WATER_TINT_ALPHA;
    shownTint = WATER_SHOWN_ALPHA;
  }
  for (const fill of fills.values()) {
    context.globalAlpha = tint;
    if (fill.shown) {
      context.globalAlpha = shownTint;
    }
    context.fillStyle = app.colors[fill.token];
    context.fill(fill.path);
  }
  context.globalAlpha = 0.95;
  context.lineWidth = Math.max(1.25, Math.min(2.5, scale * 0.12));
  if (thin) {
    context.lineWidth = 1.5;
    context.setLineDash([6, 4]);
  }
  for (const [token, path] of edges) {
    context.strokeStyle = app.colors[token];
    context.stroke(path);
  }
  context.restore();
}

/**
 * The Power or Water overlay's chips (overlays.js overlayGridChips), one per grid with buildings, at its top-left
 * corner (kept on the screen): a panel-coloured pill outlined in the grid's colour (red when it has no supply or has
 * been short long enough to warn), a small ring filled to its use, and its text. Notes them
 * (view.drawnChips).
 *
 * @param {string} good - 'power' or 'water'
 * @returns {void}
 */
function drawGridChips(good) {
  const chips = overlayGridChips();
  if (!chips.length) {
    return;
  }
  const corners = gridBoxes(app.town, good);
  const context = view.context;
  const colors = app.colors;
  const keyBox = overlayKeyBox();
  context.save();
  context.font = `700 ${CHIP_FONT_PIXELS}px ${BODY_FONT}`;
  context.textBaseline = 'middle';
  const ringSize = CHIP_FONT_PIXELS + 2;
  const height = CHIP_FONT_PIXELS + CHIP_PADDING * 2;
  for (const chip of chips) {
    const corner = corners[chip.number];
    if (!corner || !Number.isFinite(corner.x)) {
      continue;
    }
    const width = context.measureText(chip.text).width + ringSize + CHIP_PADDING * 3;
    let left = Math.max(4, Math.min(view.width - width - 4, screenX(corner.x) + 4));
    const top = Math.max(CHIP_TOP_MARGIN, Math.min(view.height - height - 4, screenY(corner.y) + 4));
    // a chip the overlay's key would cover moves out to its right
    if (keyBox && left < keyBox.right && left + width > keyBox.left && top < keyBox.bottom && top + height > keyBox.top) {
      left = keyBox.right + 6;
      if (left + width > view.width - 4) {
        continue;
      }
    }
    if (screenX(corner.x) > view.width || screenY(corner.y) > view.height) {
      continue;
    }
    let edge = colors[gridColorToken(chip.number)];
    if (chip.tone === 'bad') {
      edge = colors.bad;
    }
    context.globalAlpha = 0.94;
    context.fillStyle = colors.panel;
    context.beginPath();
    context.roundRect(left, top, width, height, height / 2);
    context.fill();
    context.globalAlpha = 1;
    context.lineWidth = 1.5;
    context.strokeStyle = edge;
    context.stroke();
    const ringX = left + CHIP_PADDING + ringSize / 2;
    const ringY = top + height / 2;
    context.lineWidth = 3;
    context.strokeStyle = colors.line;
    context.beginPath();
    context.arc(ringX, ringY, ringSize / 2 - 2, 0, Math.PI * 2);
    context.stroke();
    if (chip.share > 0) {
      context.strokeStyle = colors[chip.tone];
      context.beginPath();
      context.arc(ringX, ringY, ringSize / 2 - 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * chip.share);
      context.stroke();
    }
    context.fillStyle = colors.text;
    if (chip.tone === 'bad') {
      context.fillStyle = colors.bad;
    }
    context.textAlign = 'left';
    context.fillText(chip.text, left + CHIP_PADDING * 2 + ringSize, ringY);
    view.drawnChips.push({ key: chip.key, text: chip.text, x: left, y: top, width, height });
  }
  context.restore();
}

/**
 * Where the overlay's key covers the map, in the canvas's pixels, or null while it is hidden.
 *
 * @returns {{left: number, top: number, right: number, bottom: number}|null} the box
 */
function overlayKeyBox() {
  const key = document.querySelector('#overlay-key');
  if (!key || key.hidden) {
    return null;
  }
  const box = key.getBoundingClientRect();
  const canvas = view.canvas.getBoundingClientRect();
  return { left: box.left - canvas.left, top: box.top - canvas.top, right: box.right - canvas.left, bottom: box.bottom - canvas.top };
}

/**
 * A small pylon tower centred in a tile: two legs from its top, a cross-arm and a brace, over a pale halo so it reads
 * on any ground.
 *
 * @param {number} centreX - the tile's centre on the screen
 * @param {number} centreY - the tile's centre on the screen
 * @param {number} scale - pixels per tile
 * @param {string} color - the tower's colour
 * @returns {void}
 */
function drawPylonTower(centreX, centreY, scale, color) {
  const context = view.context;
  const height = Math.min(30, scale * 0.72);
  const width = height * 0.62;
  const top = centreY - height / 2;
  const bottom = centreY + height / 2;
  const tower = new Path2D();
  tower.moveTo(centreX, top);
  tower.lineTo(centreX - width / 2, bottom);
  tower.moveTo(centreX, top);
  tower.lineTo(centreX + width / 2, bottom);
  tower.moveTo(centreX - width * 0.6, top + height * 0.24);
  tower.lineTo(centreX + width * 0.6, top + height * 0.24);
  tower.moveTo(centreX - width * 0.3, top + height * 0.62);
  tower.lineTo(centreX + width * 0.3, top + height * 0.62);
  const line = Math.max(1.2, Math.min(2.6, scale * 0.07));
  context.lineCap = 'round';
  context.strokeStyle = app.colors['map-label-halo'];
  context.lineWidth = line + 2;
  context.stroke(tower);
  context.strokeStyle = color;
  context.lineWidth = line;
  context.stroke(tower);
}

/**
 * How each power grid stands now, by its number: 'on', 'short', or 'none' with nothing supplying it (from the figures
 * the page last refreshed; a grid of pylons alone has none).
 *
 * @returns {Map<number, string>} the states
 */
function gridStates() {
  const states = new Map();
  for (const entry of gridReportNow()) {
    if (entry.good !== 'power') {
      continue;
    }
    let state = 'on';
    if (entry.noSupply) {
      state = 'none';
    } else if (entry.now.s < SETTINGS.status.okShare) {
      state = 'short';
    }
    states.set(gridNumberOf(entry.key), state);
  }
  return states;
}

/**
 * The next pylon along a row or column that a pylon's wire runs to: the nearest one whose cover touches its own.
 *
 * @param {TownMap} map - the map
 * @param {number} x - the pylon's column
 * @param {number} y - its row
 * @param {number} stepX - 1 to look along the row, or 0
 * @param {number} stepY - 1 to look down the column, or 0
 * @returns {{x: number, y: number}|null} the pylon, or null
 */
function nextPylon(map, x, y, stepX, stepY) {
  const reach = coverTiles() * 2 + 1;
  for (let along = 1; along <= reach; along++) {
    const nextX = x + stepX * along;
    const nextY = y + stepY * along;
    if (nextX >= map.width || nextY >= map.height) {
      return null;
    }
    if (map.pylons[nextY * map.width + nextX] === 1) {
      return { x: nextX, y: nextY };
    }
  }
  return null;
}

/**
 * Where a pylon stands in its tile: the middle, or on a road the pavement at the tile's corner, so that it and its wires
 * run along the roadside and leave the lanes and their paint clear.
 *
 * @param {number} x - its tile's column
 * @param {number} y - its tile's row
 * @returns {{x: number, y: number}} the point, in tiles
 */
function pylonPoint(x, y) {
  if (tileAt(app.town, x, y) === 'road') {
    return { x: x + PYLON_ON_ROAD_AT, y: y + PYLON_ON_ROAD_AT };
  }
  return { x: x + 0.5, y: y + 0.5 };
}

/**
 * Draws the power lines (stage 5b): a wire from each visible pylon to the next along its row and column, and a drop to
 * each building within its cover (from its nearest pylon). A grid's wires are lit while something supplies it, with a
 * pulse running along them; red and dashed while it can't meet the hour; dull grey with no supply, so what is
 * connected, and what isn't, shows on the map without an overlay. Then a small tower on each pylon (a dot when zoomed
 * out). Notes which were drawn (view.drawnPylons).
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawPylons(range) {
  view.drawnPylons = [];
  const town = app.town;
  const map = town.map;
  if (!map.pylons) {
    return;
  }
  const context = view.context;
  const scale = view.camera.scale;
  const found = [];
  const paths = { on: new Path2D(), short: new Path2D(), none: new Path2D() };
  const states = gridStates();
  const stateAt = (x, y) => states.get(gridOfTile(town, x, y)) || 'none';
  const lift = scale * 0.2;
  // pylons a little off the screen too, for the wires that come in from them
  const margin = coverTiles() * 2 + 1;
  const nearest = new Map();
  for (let y = Math.max(0, range.top - margin); y <= range.bottom; y++) {
    for (let x = Math.max(0, range.left - margin); x <= range.right; x++) {
      if (map.pylons[y * map.width + x] !== 1) {
        continue;
      }
      if (x >= range.left && y >= range.top) {
        found.push({ x, y });
      }
      const path = paths[stateAt(x, y)];
      const across = nextPylon(map, x, y, 1, 0);
      const down = nextPylon(map, x, y, 0, 1);
      for (const next of [across, down]) {
        if (next) {
          const from = pylonPoint(x, y);
          const to = pylonPoint(next.x, next.y);
          path.moveTo(screenX(from.x), screenY(from.y) - lift);
          path.lineTo(screenX(to.x), screenY(to.y) - lift);
        }
      }
      noteDrops(map, x, y, nearest);
    }
  }
  if (!found.length) {
    return;
  }
  if (scale >= WIRE_DROPS_FROM_SCALE) {
    for (const drop of nearest.values()) {
      const path = paths[stateAt(drop.x, drop.y)];
      const from = pylonPoint(drop.x, drop.y);
      path.moveTo(screenX(from.x), screenY(from.y) - lift);
      path.lineTo(screenX(drop.toX), screenY(drop.toY));
    }
  }
  context.save();
  const width = Math.max(1.2, Math.min(2.4, scale * 0.07));
  context.lineWidth = width;
  context.globalAlpha = 0.6;
  context.strokeStyle = app.colors['map-pylon'];
  context.setLineDash([3, 3]);
  context.stroke(paths.none);
  context.globalAlpha = 0.95;
  context.strokeStyle = app.colors.bad;
  context.setLineDash([6, 4]);
  context.stroke(paths.short);
  context.setLineDash([]);
  context.strokeStyle = app.colors['map-wire-on'];
  context.stroke(paths.on);
  if (!app.reduceMotion && scale >= WIRE_DROPS_FROM_SCALE) {
    // the pulse: short bright dashes moving along the lit wires
    context.strokeStyle = app.colors['map-wire-pulse'];
    context.lineWidth = width * 1.3;
    context.setLineDash([scale * 0.3, scale * 2.7]);
    context.lineDashOffset = -(performance.now() / 1000 * scale * 2) % (scale * 3);
    context.stroke(paths.on);
    context.setLineDash([]);
  }
  context.globalAlpha = 1;
  const color = app.colors['map-pylon'];
  for (const pylon of found) {
    const place = pylonPoint(pylon.x, pylon.y);
    const centreX = screenX(place.x);
    const centreY = screenY(place.y);
    if (scale >= PYLON_TOWER_FROM_SCALE) {
      drawPylonTower(centreX, centreY, scale, color);
    } else {
      context.fillStyle = color;
      context.beginPath();
      context.arc(centreX, centreY, Math.max(1.2, scale * 0.26), 0, Math.PI * 2);
      context.fill();
    }
  }
  context.restore();
  view.drawnPylons = found;
}

/**
 * Notes the buildings within a pylon's cover, each with its nearest pylon so far and the point on the building's edge
 * its wire drops to.
 *
 * @param {TownMap} map - the map
 * @param {number} x - the pylon's column
 * @param {number} y - its row
 * @param {Map<string, {x: number, y: number, toX: number, toY: number, distance: number}>} nearest - by building id;
 *   added to
 * @returns {void}
 */
function noteDrops(map, x, y, nearest) {
  const reach = coverTiles();
  for (let tileY = Math.max(0, y - reach); tileY <= Math.min(map.height - 1, y + reach); tileY++) {
    for (let tileX = Math.max(0, x - reach); tileX <= Math.min(map.width - 1, x + reach); tileX++) {
      const id = map.buildingIds[tileY * map.width + tileX];
      if (id === null) {
        continue;
      }
      const distance = Math.abs(tileX - x) + Math.abs(tileY - y);
      const before = nearest.get(id);
      if (before && before.distance <= distance) {
        continue;
      }
      nearest.set(id, {
        x, y, distance, toX: Math.max(tileX, Math.min(tileX + 1, x + 0.5)), toY: Math.max(tileY, Math.min(tileY + 1, y + 0.5)),
      });
    }
  }
}

/**
 * Draws every visible pipe (the Water overlay and the Water tools; pipes are underground otherwise): a thick rounded line
 * from each pipe tile's centre to each pipe or road tile beside it (so where pipes join a road shows), over a pale
 * halo, with a dot on each pipe tile. Notes which were drawn (view.drawnPipes).
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawPipes(range) {
  view.drawnPipes = [];
  const map = app.town.map;
  if (!map.pipes) {
    return;
  }
  const scale = view.camera.scale;
  const found = [];
  const path = new Path2D();
  /**
   * Whether a tile carries water (a pipe or a road), for joining a pipe to it.
   *
   * @param {number} x - the tile's column
   * @param {number} y - the tile's row
   * @returns {boolean} true if it does
   */
  function carries(x, y) {
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
      return false;
    }
    const index = y * map.width + x;
    return map.pipes[index] === 1 || map.tiles[index] === TILES.road;
  }
  const left = Math.max(0, range.left - 1);
  const top = Math.max(0, range.top - 1);
  for (let y = top; y <= range.bottom; y++) {
    for (let x = left; x <= range.right; x++) {
      if (map.pipes[y * map.width + x] !== 1) {
        continue;
      }
      if (x >= range.left && y >= range.top) {
        found.push({ x, y });
      }
      const centreX = screenX(x + 0.5);
      const centreY = screenY(y + 0.5);
      path.moveTo(centreX, centreY);
      path.lineTo(centreX + 0.01, centreY);
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const otherX = x + dx;
        const otherY = y + dy;
        if (!carries(otherX, otherY)) {
          continue;
        }
        // a pipe beside a pipe is joined once (right and down); a pipe beside a road reaches to the road's middle
        const isPipe = map.pipes[otherY * map.width + otherX] === 1;
        if (isPipe && (dx < 0 || dy < 0)) {
          continue;
        }
        path.moveTo(centreX, centreY);
        path.lineTo(centreX + dx * scale, centreY + dy * scale);
      }
    }
  }
  if (!found.length) {
    return;
  }
  const context = view.context;
  const width = Math.max(2, Math.min(7, scale * 0.24));
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = app.colors['map-label-halo'];
  context.lineWidth = width + 2.5;
  context.stroke(path);
  context.strokeStyle = app.colors['map-pipe'];
  context.lineWidth = width;
  context.stroke(path);
  context.restore();
  view.drawnPipes = found;
}

/**
 * One drafted pipe: a pale pipe dot with a dashed outline round its tile, crossed out to be taken up; red and crossed
 * out if it can't go there; fainter while it is still being dragged out.
 *
 * @param {{x: number, y: number, remove: boolean, problem: (string|null), pending: boolean}} pipe - the tile
 * @returns {void}
 */
function drawPipeGhost(pipe) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const left = screenX(pipe.x);
  const top = screenY(pipe.y);
  let edge = colors['map-pipe'];
  if (pipe.remove) {
    edge = colors.warn;
  }
  if (pipe.problem) {
    edge = colors.bad;
  }
  let alpha = 0.9;
  if (pipe.pending) {
    alpha = 0.6;
  }
  context.save();
  context.globalAlpha = alpha;
  if (pipe.problem) {
    context.fillStyle = colors.bad;
    context.globalAlpha = alpha * 0.45;
    context.fillRect(left, top, scale, scale);
    context.globalAlpha = alpha;
  }
  if (!pipe.remove) {
    context.fillStyle = edge;
    context.beginPath();
    context.arc(left + scale / 2, top + scale / 2, Math.max(1.5, scale * 0.16), 0, Math.PI * 2);
    context.fill();
  }
  const inset = Math.max(1, scale * 0.08);
  context.strokeStyle = edge;
  context.lineWidth = Math.max(1.2, Math.min(2.5, scale * 0.08));
  context.setLineDash([Math.max(2, scale * 0.18), Math.max(2, scale * 0.12)]);
  context.strokeRect(left + inset, top + inset, scale - inset * 2, scale - inset * 2);
  context.setLineDash([]);
  if (pipe.remove || pipe.problem) {
    const pad = scale * 0.28;
    context.beginPath();
    context.moveTo(left + pad, top + pad);
    context.lineTo(left + scale - pad, top + scale - pad);
    context.moveTo(left + scale - pad, top + pad);
    context.lineTo(left + pad, top + scale - pad);
    context.stroke();
  }
  context.restore();
}

/**
 * Hatches red every visible zoned tile no building of its zone could use (zone-hatch.js): a faint
 * red wash with diagonal stripes, the stripes lined up across neighbouring tiles.
 *
 * @param {{left: number, top: number, right: number, bottom: number}} range - the visible tiles
 * @returns {void}
 */
function drawUnusableHatch(range) {
  const flags = unusableFlags();
  if (!flags) {
    return;
  }
  const map = app.town.map;
  const context = view.context;
  const scale = view.camera.scale;
  const size = Math.ceil(scale) + 0.5;
  context.save();
  context.beginPath();
  let any = false;
  for (let y = range.top; y <= range.bottom; y++) {
    for (let x = range.left; x <= range.right; x++) {
      if (!flags[y * map.width + x]) {
        continue;
      }
      context.rect(Math.floor(screenX(x)), Math.floor(screenY(y)), size, size);
      any = true;
    }
  }
  if (!any) {
    context.restore();
    return;
  }
  context.clip();
  const left = screenX(range.left);
  const top = screenY(range.top);
  const width = (range.right - range.left + 1) * scale;
  const height = (range.bottom - range.top + 1) * scale;
  context.globalAlpha = 0.3;
  context.fillStyle = app.colors.bad;
  context.fillRect(left, top, width, height);
  context.globalAlpha = 0.9;
  context.strokeStyle = app.colors.bad;
  context.lineWidth = Math.max(1.6, Math.min(3, scale * 0.12));
  // stripes every 0.7 of a tile (at least 7 pixels apart), starting from the map's corner so they line up as it pans
  const step = Math.max(7, scale * 0.7);
  const origin = screenX(0) + screenY(0);
  const first = origin + Math.floor((left + top - origin) / step) * step;
  context.beginPath();
  for (let offset = first; offset < left + top + width + height; offset += step) {
    // the line x + y = offset across the visible block
    context.moveTo(offset - top, top);
    context.lineTo(offset - (top + height), top + height);
  }
  context.stroke();
  context.restore();
}

/**
 * Draws a map tool's scene over the town: drafted roads (new ones as pale road, ones to be taken up crossed out),
 * drafted transformers, buildings marked for demolition (hatched), each in red if it has a problem, and the rectangle
 * being painted.
 *
 * @param {object} scene - the tool's scene (see setMapTool)
 * @returns {void}
 */
function drawToolScene(scene) {
  for (const road of scene.roads || []) {
    drawRoadGhost(road);
  }
  for (const roadType of scene.roadTypes || []) {
    drawRoadTypeGhost(roadType);
  }
  for (const control of scene.controls || []) {
    drawControlGhost(control);
  }
  for (const pylon of scene.pylons || []) {
    drawPylonGhost(pylon);
  }
  for (const pipe of scene.pipes || []) {
    drawPipeGhost(pipe);
  }
  view.drawnGhosts = { ghosts: scene.transformers || [], ringed: (scene.reached || []).length };
  for (const { lot, good } of scene.reached || []) {
    drawReached(lot, good);
  }
  for (const transformer of scene.transformers || []) {
    drawBuildingGhost(transformer);
    if (transformer.label) {
      const scale = view.camera.scale;
      drawHaloLabel(transformer.label, screenX(transformer.lot.x) + transformer.lot.w * scale / 2,
        screenY(transformer.lot.y + transformer.lot.h) + 14, 12);
    }
  }
  for (const demolition of scene.demolitions || []) {
    drawDemolitionGhost(demolition);
  }
  for (const ghost of scene.zoneGhosts || []) {
    drawBuildingGhost(ghost);
    const scale = view.camera.scale;
    drawHaloLabel(ghost.label, screenX(ghost.lot.x) + ghost.lot.w * scale / 2, screenY(ghost.lot.y + ghost.lot.h) + 14, 12);
  }
  if (scene.rectangle) {
    drawPaintRectangle(scene.rectangle);
  }
}

/**
 * A building that the one about to be placed would supply: ringed in the colour of a lit wire, or of a pipe for water.
 *
 * @param {{x: number, y: number, w: number, h: number}} lot - its lot
 * @param {string} good - 'power' or 'water'
 * @returns {void}
 */
function drawReached(lot, good) {
  const context = view.context;
  const scale = view.camera.scale;
  context.save();
  context.strokeStyle = app.colors[good === 'water' ? 'map-pipe' : 'map-wire-on'];
  context.lineWidth = Math.max(2, Math.min(4, scale * 0.14));
  context.beginPath();
  context.roundRect(screenX(lot.x) - 1, screenY(lot.y) - 1, lot.w * scale + 2, lot.h * scale + 2, Math.min(10, scale * 0.25));
  context.stroke();
  context.globalAlpha = 0.18;
  context.fillStyle = app.colors['map-wire-on'];
  context.fill();
  context.restore();
}

/**
 * One drafted road tile: a new road in pale road colour with a dashed outline, a road to be taken up crossed out; red
 * if it has a problem; fainter while it is still being dragged out.
 *
 * @param {{x: number, y: number, remove: boolean, problem: (string|null), pending: boolean}} road - the tile
 * @returns {void}
 */
function drawRoadGhost(road) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const left = screenX(road.x);
  const top = screenY(road.y);
  let edge = colors.ink;
  if (road.remove) {
    edge = colors.warn;
  }
  if (road.problem) {
    edge = colors.bad;
  }
  let alpha = 1;
  if (road.pending) {
    alpha = 0.7;
  }
  context.save();
  if (road.problem) {
    context.fillStyle = colors.bad;
    context.globalAlpha = alpha * 0.45;
    context.fillRect(left, top, scale, scale);
  } else if (!road.remove) {
    context.fillStyle = colors['map-road'];
    context.globalAlpha = alpha * 0.8;
    context.fillRect(left, top, scale, scale);
  }
  if (road.typed && !road.problem) {
    // its type's ghost draws the outline, round the whole width
    context.restore();
    return;
  }
  context.globalAlpha = alpha;
  const inset = Math.max(1, scale * 0.08);
  context.strokeStyle = edge;
  context.lineWidth = Math.max(1.2, Math.min(2.5, scale * 0.08));
  context.setLineDash([Math.max(2, scale * 0.18), Math.max(2, scale * 0.12)]);
  context.strokeRect(left + inset, top + inset, scale - inset * 2, scale - inset * 2);
  context.setLineDash([]);
  if (road.remove || road.problem) {
    // a cross: to be taken up, or can't be done
    const pad = scale * 0.28;
    context.beginPath();
    context.moveTo(left + pad, top + pad);
    context.lineTo(left + scale - pad, top + scale - pad);
    context.moveTo(left + scale - pad, top + pad);
    context.lineTo(left + pad, top + scale - pad);
    context.stroke();
  }
  context.restore();
}

/**
 * One drafted road type (stage 5): a dashed outline in the selection colour round its tile, or round both tiles of an
 * avenue or highway with its median down the middle; a one-way street's arrow; red and crossed out if it can't be done;
 * fainter while it is still being dragged out.
 *
 * @param {{x: number, y: number, type: string, dir: (string|null), axis: (string|null), problem: (string|null),
 *   pending: boolean}} ghost - the item
 * @returns {void}
 */
function drawRoadTypeGhost(ghost) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  let width = 1;
  let height = 1;
  if (ghost.axis === 'x') {
    height = 2;
  } else if (ghost.axis === 'y') {
    width = 2;
  }
  const left = screenX(ghost.x);
  const top = screenY(ghost.y);
  // new road is drawn as road; a change to a road that stands, in the selection colour
  let edge = colors['map-select'];
  if (ghost.problem) {
    edge = colors.bad;
  } else if (ghost.laid) {
    edge = colors.ink;
  }
  let alpha = 1;
  if (ghost.pending) {
    alpha = 0.7;
  }
  context.save();
  if (!ghost.laid || ghost.problem) {
    context.fillStyle = edge;
    context.globalAlpha = alpha * 0.22;
    context.fillRect(left, top, width * scale, height * scale);
  }
  context.globalAlpha = alpha;
  const inset = Math.max(1, scale * 0.06);
  context.strokeStyle = edge;
  context.lineWidth = Math.max(1.2, Math.min(2.5, scale * 0.08));
  context.setLineDash([Math.max(2, scale * 0.18), Math.max(2, scale * 0.12)]);
  context.strokeRect(left + inset, top + inset, width * scale - inset * 2, height * scale - inset * 2);
  context.setLineDash([]);
  context.lineCap = 'round';
  if (ghost.laid && !ghost.problem) {
    context.strokeStyle = colors['map-road-line'];
  }
  context.beginPath();
  if (ghost.axis === 'x') {
    context.moveTo(left + scale * 0.15, top + scale);
    context.lineTo(left + scale * 0.85, top + scale);
  } else if (ghost.axis === 'y') {
    context.moveTo(left + scale, top + scale * 0.15);
    context.lineTo(left + scale, top + scale * 0.85);
  } else if (ghost.dir) {
    addOneWayArrow(context, left + scale / 2, top + scale / 2, ghost.dir, scale * 0.55);
  }
  context.stroke();
  if (ghost.problem) {
    const pad = scale * 0.28;
    context.beginPath();
    context.moveTo(left + pad, top + pad);
    context.lineTo(left + scale - pad, top + scale - pad);
    context.moveTo(left + scale - pad, top + pad);
    context.lineTo(left + pad, top + scale - pad);
    context.stroke();
  }
  context.restore();
}

/**
 * One drafted junction control (stage 5): its sign at the junction tile's corner, with a dashed ring round the tile in
 * the selection colour (red and crossed out if it can't go there).
 *
 * @param {{x: number, y: number, control: string, problem: (string|null)}} ghost - the item
 * @returns {void}
 */
function drawControlGhost(ghost) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const centreX = screenX(ghost.x + 0.5);
  const centreY = screenY(ghost.y + 0.5);
  let edge = colors['map-select'];
  if (ghost.problem) {
    edge = colors.bad;
  }
  context.save();
  context.strokeStyle = edge;
  context.lineWidth = Math.max(1.2, Math.min(2.5, scale * 0.08));
  context.setLineDash([Math.max(2, scale * 0.18), Math.max(2, scale * 0.12)]);
  context.beginPath();
  context.arc(centreX, centreY, scale * 0.75, 0, Math.PI * 2);
  context.stroke();
  context.setLineDash([]);
  context.restore();
  const size = Math.max(9, Math.min(18, scale * 0.5));
  drawJunctionSign(context, ghost.control, screenX(ghost.x + 1) - size * 0.2, screenY(ghost.y) + size * 0.2, size, colors);
  if (ghost.problem) {
    context.save();
    context.strokeStyle = colors.bad;
    context.lineWidth = 2;
    const pad = scale * 0.3;
    context.beginPath();
    context.moveTo(centreX - pad, centreY - pad);
    context.lineTo(centreX + pad, centreY + pad);
    context.moveTo(centreX + pad, centreY - pad);
    context.lineTo(centreX - pad, centreY + pad);
    context.stroke();
    context.restore();
  }
}

/**
 * One drafted pylon: a pale tower with a dashed outline round its tile, crossed out to be taken up; red and crossed out
 * if it can't go there; fainter while it is still being dragged out.
 *
 * @param {{x: number, y: number, remove: boolean, problem: (string|null), pending: boolean}} pylon - the tile
 * @returns {void}
 */
function drawPylonGhost(pylon) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const left = screenX(pylon.x);
  const top = screenY(pylon.y);
  let edge = colors.ink;
  if (pylon.remove) {
    edge = colors.warn;
  }
  if (pylon.problem) {
    edge = colors.bad;
  }
  let alpha = 0.9;
  if (pylon.pending) {
    alpha = 0.6;
  }
  context.save();
  context.globalAlpha = alpha;
  if (pylon.problem) {
    context.fillStyle = colors.bad;
    context.globalAlpha = alpha * 0.45;
    context.fillRect(left, top, scale, scale);
    context.globalAlpha = alpha;
  }
  if (!pylon.remove && scale >= PYLON_TOWER_FROM_SCALE) {
    drawPylonTower(left + scale / 2, top + scale / 2, scale, edge);
  }
  const inset = Math.max(1, scale * 0.08);
  context.strokeStyle = edge;
  context.lineWidth = Math.max(1.2, Math.min(2.5, scale * 0.08));
  context.setLineDash([Math.max(2, scale * 0.18), Math.max(2, scale * 0.12)]);
  context.strokeRect(left + inset, top + inset, scale - inset * 2, scale - inset * 2);
  context.setLineDash([]);
  if (pylon.remove || pylon.problem) {
    const pad = scale * 0.28;
    context.beginPath();
    context.moveTo(left + pad, top + pad);
    context.lineTo(left + scale - pad, top + scale - pad);
    context.moveTo(left + scale - pad, top + pad);
    context.lineTo(left + pad, top + scale - pad);
    context.stroke();
  }
  context.restore();
}

/**
 * A drafted building (a transformer): its lot as a pale block with a dashed outline and its icon, red and crossed out
 * if it can't be built there.
 *
 * @param {{lot: {x: number, y: number, w: number, h: number}, icon: string, problem: (string|null)}} ghost - the lot
 * @returns {void}
 */
function drawBuildingGhost(ghost) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const lot = ghost.lot;
  const inset = Math.max(1, scale * 0.09);
  const left = screenX(lot.x) + inset;
  const top = screenY(lot.y) + inset;
  const width = lot.w * scale - inset * 2;
  const height = lot.h * scale - inset * 2;
  const radius = Math.min(10, Math.min(width, height) * 0.2);
  let edge = colors.ink;
  let fill = colors['map-building'];
  if (ghost.problem) {
    edge = colors.bad;
    fill = colors.bad;
  }
  context.save();
  context.globalAlpha = 0.55;
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(left, top, width, height, radius);
  context.fill();
  context.globalAlpha = 1;
  context.strokeStyle = edge;
  context.lineWidth = Math.max(1.5, Math.min(2.5, scale * 0.1));
  context.setLineDash([Math.max(3, scale * 0.25), Math.max(2, scale * 0.18)]);
  context.stroke();
  context.setLineDash([]);
  const iconSize = Math.min(40, Math.min(width, height) * 0.55);
  if (iconSize >= 6) {
    context.globalAlpha = 0.85;
    context.fillStyle = colors.text;
    drawEmoji(context, ghost.icon, left + width / 2, top + height / 2, iconSize);
  }
  if (ghost.problem) {
    const pad = Math.min(width, height) * 0.2;
    context.globalAlpha = 1;
    context.beginPath();
    context.moveTo(left + pad, top + pad);
    context.lineTo(left + width - pad, top + height - pad);
    context.moveTo(left + width - pad, top + pad);
    context.lineTo(left + pad, top + height - pad);
    context.stroke();
  }
  context.restore();
}

/**
 * A building marked for demolition: its lot hatched and outlined (red if the demolition has a problem).
 *
 * @param {{lot: {x: number, y: number, w: number, h: number}, problem: (string|null)}} demolition - the lot
 * @returns {void}
 */
function drawDemolitionGhost(demolition) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const lot = demolition.lot;
  const left = screenX(lot.x);
  const top = screenY(lot.y);
  const width = lot.w * scale;
  const height = lot.h * scale;
  let color = colors.warn;
  if (demolition.problem) {
    color = colors.bad;
  }
  context.save();
  context.beginPath();
  context.rect(left, top, width, height);
  context.clip();
  context.globalAlpha = 0.35;
  context.fillStyle = color;
  context.fillRect(left, top, width, height);
  context.globalAlpha = 1;
  context.strokeStyle = color;
  context.lineWidth = Math.max(1.5, scale * 0.12);
  const step = Math.max(6, scale * 0.6);
  context.beginPath();
  for (let offset = -height; offset < width; offset += step) {
    context.moveTo(left + offset, top + height);
    context.lineTo(left + offset + height, top);
  }
  context.stroke();
  context.restore();
  context.strokeStyle = color;
  context.lineWidth = Math.max(2, scale * 0.1);
  context.setLineDash([Math.max(3, scale * 0.3), Math.max(2, scale * 0.2)]);
  context.strokeRect(left + 1, top + 1, width - 2, height - 2);
  context.setLineDash([]);
}

/**
 * The rectangle a land tool is painting: filled in the zone's colour or the condition's pattern (or outlined only, for
 * clearing), with its size and the tool's note over it.
 *
 * @param {{x: number, y: number, w: number, h: number, zone: string, pattern: (string|null|undefined),
 *   note: (string|undefined)}} rectangle - tiles, the zone's name or 'none', and the condition's pattern if it is one
 * @returns {void}
 */
function drawPaintRectangle(rectangle) {
  const context = view.context;
  const colors = app.colors;
  const scale = view.camera.scale;
  const left = screenX(rectangle.x);
  const top = screenY(rectangle.y);
  const width = rectangle.w * scale;
  const height = rectangle.h * scale;
  let color = colors.ink;
  if (rectangle.zone !== 'none') {
    color = zoneColor(rectangle.zone);
  }
  context.save();
  if (rectangle.zone !== 'none') {
    context.globalAlpha = 0.45;
    context.fillStyle = color;
    context.fillRect(left, top, width, height);
    context.globalAlpha = 1;
  }
  if (rectangle.pattern) {
    const area = new Path2D();
    area.rect(left, top, width, height);
    fillWithPattern(area, rectangle.pattern);
  }
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.setLineDash([6, 4]);
  context.strokeRect(left, top, width, height);
  context.restore();
  let label = `${rectangle.w} × ${rectangle.h}`;
  // too small for anything, the land it takes from a farm, what it would buy back
  if (rectangle.note) {
    label += ` · ${rectangle.note}`;
  }
  drawHaloLabel(label, left + width / 2, top - 18, 12);
}
