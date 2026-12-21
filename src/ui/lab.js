// lab.js: The Traffic tab (stage 4's Traffic lab; stage 5, owner 20 Dec 2026: a viewer of the town's own traffic and
// nothing else). It draws the town's traffic engine as the street steps it (engineOf: the same state the map draws,
// never a copy with a clock of its own): lanes, junction curves, crosswalks, a light or sign per movement, vehicles
// coloured by their reason and walkers. It never builds or steps a network: the town's clock runs it. Beside the canvas,
// the figures (vehicles moving and stopped, walkers), the longest queues, and the detail of what was clicked: a
// vehicle's sentence and route (linking to its driver or its truck's businesses), a walker's, or a junction's control
// and its movements with their conflicts. A junction's control is changed in Build mode (Roads → Junction), not here.
//
// Its styles are here, not in shell.html, so the shared page files only gain the tab itself.

import { app } from './state.js';
import { TRAFFIC, engineOf, tripRecord } from '../engine/index.js';
import { signalState } from '../engine/traffic/control.js';
import {
  describeVehicle, describeWalker, movementStates, queues, tripSummary, vehicleViews, walkerViews,
} from '../engine/traffic/view.js';
import { clockText, placeName } from './street-view.js';
import { minutesText } from './format.js';
import { selectById, selectNode } from './selection.js';
import { loadWords, loadsOnTruck, streetMinutesOf, truckNode } from './traffic-view.js';

// what each reason is called in the key, and the colour token it is drawn in
const REASONS = [
  { reason: 'cruising', label: 'free road', color: '--good' },
  { reason: 'following', label: 'following', color: '--c-wages' },
  { reason: 'turnAhead', label: 'slowing for a turn', color: '--warn' },
  { reason: 'junction', label: 'held at a junction', color: '--bad' },
  { reason: 'arriving', label: 'pulling in', color: '--best' },
];
// each junction control in words
const CONTROL_WORDS = {
  none: 'No control: everyone goes',
  priority: 'Priority: yield signs on the side roads',
  allWayStop: 'All-way stop',
  signal: 'Lights',
};
// how many of the longest queues the panel lists
const QUEUES_SHOWN = 4;
// how often the panel's figures are written again, in seconds
const PANEL_SECONDS = 0.25;

const STYLE = `
.lab-page{overflow:hidden}
.lab{display:grid;grid-template-columns:minmax(260px,320px) minmax(0,1fr);height:100%}
.lab-side{overflow-y:auto;padding:12px 14px 24px;background:var(--panel);border-right:1px solid var(--line);font-size:.88rem}
.lab-side h2{font:400 1.6rem/1.1 var(--hand);color:var(--ink);margin:0 0 2px}
.lab-side h3{font-size:.9rem;margin:14px 0 4px}
.lab-figures{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px;margin:10px 0 0}
.lab-figures div{display:flex;flex-direction:column}
.lab-figures b{font:400 1.3rem/1.05 var(--hand);color:var(--ink);font-variant-numeric:tabular-nums}
.lab-figures span{font-size:.76rem;color:var(--muted)}
.lab-side ul{margin:4px 0;padding-left:1.1em}
.lab-side li{margin:2px 0}
.lab-detail p{margin:4px 0}
.lab-detail .why{font-size:.95rem;color:var(--text);background:var(--sheet);border:1px dashed var(--line);border-radius:8px;padding:6px 8px}
.lab-moves{max-height:260px;overflow:auto;border:1px solid var(--line);border-radius:8px;margin-top:6px}
.lab-moves button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);border-radius:0;background:none;padding:3px 8px;font-size:.8rem;color:var(--text)}
.lab-moves button[aria-pressed="true"]{background:var(--paper);font-weight:700}
.lab-key{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:.78rem;color:var(--muted);margin-top:6px}
.lab-key i{display:inline-block;width:14px;height:7px;border-radius:2px;margin-right:4px;vertical-align:middle}
.lab-stage{position:relative;min-width:0;min-height:0}
.lab-stage canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
.lab-fit{position:absolute;right:12px;top:8px}
.lab-note{color:var(--muted);font-size:.8rem;margin:6px 0 0}
@media (max-width:720px){.lab{grid-template-columns:1fr;grid-template-rows:minmax(0,45%) minmax(0,1fr)}.lab-side{border-right:0;border-bottom:1px solid var(--line)}}
`;

// the tab's markup, put into its section (shell.html holds only the empty section)
const MARKUP = `<div class="lab">
  <div class="lab-side">
    <h2>Traffic</h2>
    <p class="lab-note" id="lab-clock"></p>
    <div class="lab-figures" id="lab-figures"></div>
    <h3>Longest queues</h3>
    <ul id="lab-queues"></ul>
    <div class="lab-detail" id="lab-detail"></div>
    <h3>Vehicle colours</h3>
    <div class="lab-key" id="lab-key"></div>
    <p class="lab-note">A junction’s stop signs or lights are set in Build mode (Roads → Junction).</p>
  </div>
  <div class="lab-stage">
    <canvas id="lab-canvas" aria-label="The town's traffic. Click a vehicle, a walker or a junction to see it; drag to move, scroll to zoom."></canvas>
    <button id="lab-fit" class="lab-fit">Fit</button>
  </div>
</div>`;

const lab = {
  ready: false,
  open: false,
  /** the engine the view was last fitted to (a new town has a new engine) */
  engine: null,
  selected: null,
  highlight: null,
  camera: { x: 0, y: 0, scale: 2 },
  canvas: null,
  context: null,
  frameId: 0,
  lastTime: 0,
  sincePanel: 0,
  colors: {},
  drag: null,
};

/**
 * An element of the tab by selector.
 *
 * @param {string} selector - a CSS selector
 * @returns {HTMLElement} the element
 */
function element(selector) {
  return document.querySelector(selector);
}

/**
 * Text made safe to put in HTML.
 *
 * @param {*} value - anything
 * @returns {string} the escaped text
 */
function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The town's traffic engine, as the street steps it.
 *
 * @returns {object|null} the engine (sim.js traffic), or null before a town is open
 */
function townTraffic() {
  if (!app.town) {
    return null;
  }
  return engineOf(app.town);
}

/**
 * Sets up the tab: its styles, its panel and the canvas's pointer handling. It draws only while its tab is open.
 *
 * @returns {void}
 */
export function initLab() {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  element('#view-lab').innerHTML = MARKUP;
  element('#lab-key').innerHTML = keyHtml();
  element('#lab-fit').addEventListener('click', fitView);
  element('#lab-detail').addEventListener('click', onDetailClick);
  lab.canvas = element('#lab-canvas');
  lab.context = lab.canvas.getContext('2d');
  bindCanvas(lab.canvas);
  window.addEventListener('resize', function () {
    if (lab.open) {
      draw();
    }
  });
  lab.ready = true;
  // for the smoke test and the browser console
  window.trafficLab = { firstStopped, select, panelText, screenPointOf, state: lab, traffic: townTraffic };
}

/**
 * Tells the tab which tab is showing: it draws only while its own is.
 *
 * @param {string} view - the tab now showing
 * @returns {void}
 */
export function labViewChanged(view) {
  if (!lab.ready) {
    return;
  }
  const opening = view === 'lab';
  if (opening === lab.open) {
    return;
  }
  lab.open = opening;
  if (!opening) {
    cancelAnimationFrame(lab.frameId);
    return;
  }
  lab.lastTime = performance.now();
  if (lab.engine !== townTraffic()) {
    lab.engine = townTraffic();
    lab.selected = null;
    lab.highlight = null;
    fitView();
  }
  renderPanel();
  lab.frameId = requestAnimationFrame(frame);
}

/**
 * One animation frame: draws the town's traffic as it is now, and writes the panel again a few times a second. (The
 * page's loop runs the town; this only looks.)
 *
 * @param {number} now - the frame's time, in milliseconds
 * @returns {void}
 */
function frame(now) {
  if (!lab.open) {
    return;
  }
  const seconds = Math.min(0.1, (now - lab.lastTime) / 1000);
  lab.lastTime = now;
  if (lab.engine !== townTraffic()) {
    // a new town (or one loaded): a new engine
    lab.engine = townTraffic();
    lab.selected = null;
    lab.highlight = null;
    fitView();
  }
  draw();
  lab.sincePanel += seconds;
  if (lab.sincePanel > PANEL_SECONDS) {
    lab.sincePanel = 0;
    renderPanel();
  }
  lab.frameId = requestAnimationFrame(frame);
}

// ----- The panel ------------------------------------------------------------------------------------------------------

/**
 * Draws the panel: the town's clock, the figures, the longest queues and the selection.
 *
 * @returns {void}
 */
function renderPanel() {
  const traffic = townTraffic();
  if (!traffic) {
    return;
  }
  let paused = '';
  if (app.buildMode) {
    paused = ' · the town is paused in Build mode';
  } else if (!app.playing) {
    paused = ' · the town is paused';
  }
  element('#lab-clock').textContent = `The town’s own traffic, live: ${clockText(app.streetTime)} on the streets${paused}.`;
  const summary = tripSummary(traffic);
  let stopped = 0;
  let trucks = 0;
  for (const vehicle of vehicleViews(traffic)) {
    if (vehicle.stopped) {
      stopped++;
    }
    if (vehicle.type === 'truck') {
      trucks++;
    }
  }
  const figures = [
    [summary.onRoad - stopped, 'vehicles moving'],
    [stopped, 'vehicles stopped'],
    [summary.walking, 'walkers'],
    [trucks, 'trucks on the road'],
    [minutesText(streetMinutesOf(summary.longestStop)), 'longest stopped now'],
    [summary.waitingToStart, 'waiting to drive in'],
  ];
  element('#lab-figures').innerHTML = figures.map(item => `<div><b>${escapeHtml(item[0])}</b><span>${escapeHtml(item[1])}</span></div>`).join('');
  const longest = queues(traffic).slice(0, QUEUES_SHOWN);
  let queueHtml = '<li>No queues.</li>';
  if (longest.length) {
    queueHtml = longest.map(function (queue) {
      let word = 'vehicles';
      if (queue.vehicles === 1) {
        word = 'vehicle';
      }
      return `<li><b>${queue.vehicles}</b> ${word} (${Math.round(queue.metres)} m) into <button class="lnk" data-junction="${escapeHtml(queue.junctionId)}">the junction at ${escapeHtml(queue.junctionId)}</button></li>`;
    }).join('');
  }
  element('#lab-queues').innerHTML = queueHtml;
  renderDetail(traffic);
}

/**
 * Draws the selection's details: a vehicle (its speed, the sentence saying why, whose it is and the junctions still on
 * its route), a walker, or a junction (its control and its movements with their conflicts).
 *
 * @param {object} traffic - the town's traffic engine
 * @returns {void}
 */
function renderDetail(traffic) {
  const box = element('#lab-detail');
  const selected = lab.selected;
  if (!selected) {
    box.innerHTML = '<p class="lab-note">Click a vehicle, a walker or a junction to see it here.</p>';
    return;
  }
  if (selected.kind === 'vehicle') {
    box.innerHTML = vehicleDetailHtml(traffic, selected.id);
    return;
  }
  if (selected.kind === 'walker') {
    const walker = describeWalker(traffic, selected.id);
    if (!walker) {
      box.innerHTML = '<p class="lab-note">They have got where they were going.</p>';
      return;
    }
    const record = tripRecord(app.town, walker.trip.id);
    let who = '';
    if (record && record.kind === 'person') {
      who = `<p>${personButton(record.who)}, walking to ${placeButton(record.to)}.</p>`;
    }
    box.innerHTML = `<h3>Walking</h3>${who}<p class="why">${escapeHtml(walker.detail)}</p>`;
    return;
  }
  renderJunctionDetail(box, traffic, selected.id);
}

/**
 * A person as a button to their card.
 *
 * @param {string} personId - the person
 * @returns {string} the HTML
 */
function personButton(personId) {
  const person = app.town.byId[personId];
  if (!person) {
    return 'Someone';
  }
  return `<button class="lnk" data-id="${escapeHtml(personId)}">${escapeHtml(person.name)}</button>`;
}

/**
 * A place as a button to its card, or "the road out".
 *
 * @param {string} placeId - a building's or gateway's id
 * @returns {string} the HTML
 */
function placeButton(placeId) {
  if (!app.town.byId[placeId]) {
    return escapeHtml(placeName(placeId));
  }
  return `<button class="lnk" data-id="${escapeHtml(placeId)}">${escapeHtml(placeName(placeId))}</button>`;
}

/**
 * A vehicle's details: whose it is (a person driving, or a truck with its loads, linking to their cards), its speed,
 * how long it has stood still, the sentence saying why, and the junctions still on its route.
 *
 * @param {object} traffic - the town's traffic engine
 * @param {number} vehicleId - the vehicle
 * @returns {string} the HTML
 */
function vehicleDetailHtml(traffic, vehicleId) {
  const vehicle = describeVehicle(traffic, vehicleId);
  if (!vehicle) {
    return '<p class="lab-note">That vehicle has finished its trip.</p>';
  }
  const record = tripRecord(app.town, vehicle.trip.id);
  let heading = vehicle.type === 'truck' ? 'Truck' : 'Car';
  let who = '';
  if (record && record.kind === 'person') {
    heading = 'Car';
    who = `<p>${personButton(record.who)} driving to ${placeButton(record.to)}.</p>`;
  } else if (record && record.kind === 'truck') {
    heading = 'Truck';
    const loads = loadsOnTruck(record).map(load => escapeHtml(loadWords(load)));
    let carrying = 'empty, going back';
    if (loads.length) {
      carrying = `carrying ${loads.join(', ')}`;
    }
    who = `<p>From ${placeButton(record.from)} to ${placeButton(record.to)}, ${carrying}. <button class="lnk" data-truck="${vehicleId}">Its card</button></p>`;
  }
  const junctions = [];
  for (let index = vehicle.at; index < vehicle.route.length; index++) {
    const lane = traffic.network.lanes.get(vehicle.route[index]);
    if (lane.kind === 'connection') {
      junctions.push(lane.junctionId);
    }
  }
  let stopped = '';
  if (streetMinutesOf(vehicle.stoppedFor) >= 1) {
    stopped = `, stopped for ${minutesText(streetMinutesOf(vehicle.stoppedFor))}`;
  }
  return `<h3>${heading}</h3>${who}`
    + `<p><b>${vehicle.speedKmh} km/h</b>${stopped} · ${escapeHtml(reasonLabel(vehicle.reason))}</p>`
    + `<p class="why">${escapeHtml(vehicle.detail)}</p>`
    + `<p>On the road ${minutesText(streetMinutesOf(vehicle.secondsOnRoad))}. Junctions still ahead: ${escapeHtml(junctions.join(' · ') || 'none')}.</p>`;
}

/**
 * A reason's name in the key.
 *
 * @param {string} reason - the reason
 * @returns {string} its label
 */
function reasonLabel(reason) {
  const entry = REASONS.find(each => each.reason === reason);
  return entry ? entry.label : reason;
}

/**
 * Draws a junction's details: its control in words (a signal's phase now; a priority junction's main road), and its
 * movements, each a button that highlights it and its conflicts on the canvas.
 *
 * @param {HTMLElement} box - where to draw
 * @param {object} traffic - the town's traffic engine
 * @param {string} junctionId - the junction
 * @returns {void}
 */
function renderJunctionDetail(box, traffic, junctionId) {
  const network = traffic.network;
  const junction = network.junctions.get(junctionId);
  if (!junction) {
    box.innerHTML = '<p class="lab-note">That junction is no longer on the roads.</p>';
    return;
  }
  const plan = junction.control;
  const kinds = { junction: 'A junction', terminal: 'The road out', deadEnd: 'A dead end', turnaround: 'A turning place' };
  let controlHtml = `<p>${kinds[junction.kind] || 'A junction'} of ${junction.arms.length} ${junction.arms.length === 1 ? 'road' : 'roads'}.</p>`;
  if (junction.kind === 'junction') {
    controlHtml += `<p><b>${escapeHtml(CONTROL_WORDS[plan.type] || plan.type)}</b></p>`;
    if (plan.type === 'signal') {
      const state = signalState(plan, traffic.time);
      controlHtml += `<p>${plan.phases.length} phases, a ${plan.cycle} s cycle. Now phase ${state.phase + 1} (${state.stage}, ${Math.ceil(state.left)} s left).</p>`;
    }
    if (plan.type === 'priority' && plan.major) {
      controlHtml += `<p>Main road: ${escapeHtml(plan.major.join(' and '))}.</p>`;
    }
  }
  const moves = junction.connections.map(function (id) {
    const connection = network.lanes.get(id);
    const conflicts = junction.conflicts.get(id).length;
    const pressed = lab.highlight === id;
    let conflictWord = 'conflicts';
    if (conflicts === 1) {
      conflictWord = 'conflict';
    }
    return `<button data-movement="${escapeHtml(id)}" aria-pressed="${pressed}">${escapeHtml(connection.fromArm)} → ${escapeHtml(connection.toArm)} · ${connection.turn} · ${conflicts} ${conflictWord}</button>`;
  }).join('');
  let movesHtml = '<p class="lab-note">No movements (vehicles appear and leave here).</p>';
  if (junction.connections.length) {
    movesHtml = `<p class="lab-note">Click a movement to show it (orange) and the movements it conflicts with (red).</p><div class="lab-moves">${moves}</div>`;
  }
  box.innerHTML = `<h3>Junction ${escapeHtml(junction.id)}</h3>${controlHtml}<h3>${junction.connections.length} movements, ${junction.crosswalks.length} crosswalks</h3>${movesHtml}`;
}

/**
 * A click in the panel: a movement button highlights that movement; a person or place opens its card on the map; a
 * truck's "Its card" opens the truck card; a queue's junction is selected.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onDetailClick(event) {
  const movement = event.target.closest('[data-movement]');
  if (movement) {
    const id = movement.dataset.movement;
    lab.highlight = lab.highlight === id ? null : id;
    renderPanel();
    draw();
    return;
  }
  const node = event.target.closest('[data-id]');
  if (node) {
    selectById(node.dataset.id);
    return;
  }
  const truck = event.target.closest('[data-truck]');
  if (truck) {
    selectNode(truckNode(Number(truck.dataset.truck)), { pan: true });
  }
}

/**
 * A click on a queue's junction in the list.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onQueueClick(event) {
  const button = event.target.closest('[data-junction]');
  if (button) {
    select({ kind: 'junction', id: button.dataset.junction });
  }
}

/**
 * The panel's text (for the smoke test).
 *
 * @returns {string} the text
 */
function panelText() {
  return element('.lab-side').innerText;
}

/**
 * The first vehicle standing still, or null.
 *
 * @returns {number|null} its id
 */
function firstStopped() {
  const traffic = townTraffic();
  const found = traffic.vehicles.find(vehicle => vehicle.stoppedSince !== null);
  return found ? found.id : null;
}

/**
 * Selects something and shows its details.
 *
 * @param {{kind: string, id: *}|null} selection - a vehicle, walker or junction, or null
 * @returns {void}
 */
function select(selection) {
  lab.selected = selection;
  lab.highlight = null;
  renderPanel();
  draw();
}

/**
 * Where a vehicle is drawn on the screen, in client pixels (for the smoke test, which clicks it).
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

// ----- The canvas -----------------------------------------------------------------------------------------------------

/**
 * Reads the colour tokens the canvas draws with (they change with light and dark).
 *
 * @returns {void}
 */
function readLabColors() {
  const style = getComputedStyle(document.documentElement);
  const names = ['--sheet', '--grid', '--line', '--muted', '--map-road', '--map-road-line', '--map-land', '--good', '--bad', '--warn',
    '--best', '--c-wages', '--c-spend', '--map-select', '--person-walking', '--ink', '--text'];
  for (const name of names) {
    lab.colors[name] = style.getPropertyValue(name).trim() || '#888';
  }
}

/**
 * Frames the town's whole network in the canvas.
 *
 * @returns {void}
 */
function fitView() {
  const traffic = townTraffic();
  if (!traffic || !lab.canvas) {
    return;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const lane of traffic.network.lanes.values()) {
    for (const point of lane.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  if (minX === Infinity) {
    minX = 0;
    minY = 0;
    maxX = 100;
    maxY = 100;
  }
  const width = lab.canvas.clientWidth || 600;
  const height = lab.canvas.clientHeight || 400;
  const margin = 20;
  lab.camera.scale = Math.min((width - 40) / Math.max(1, maxX - minX + margin * 2), (height - 40) / Math.max(1, maxY - minY + margin * 2));
  lab.camera.x = (minX + maxX) / 2;
  lab.camera.y = (minY + maxY) / 2;
  draw();
}

/**
 * A point on the canvas (CSS pixels) in metres.
 *
 * @param {number} px - pixels from the left
 * @param {number} py - pixels from the top
 * @returns {{x: number, y: number}} the point in metres
 */
function toWorld(px, py) {
  const width = lab.canvas.clientWidth;
  const height = lab.canvas.clientHeight;
  return { x: lab.camera.x + (px - width / 2) / lab.camera.scale, y: lab.camera.y + (py - height / 2) / lab.camera.scale };
}

/**
 * Wires the canvas: drag to pan, wheel to zoom (about the pointer), click to select; and the queue list's junctions.
 *
 * @param {HTMLCanvasElement} canvas - the canvas
 * @returns {void}
 */
function bindCanvas(canvas) {
  element('#lab-queues').addEventListener('click', onQueueClick);
  canvas.addEventListener('pointerdown', function (event) {
    lab.drag = { x: event.clientX, y: event.clientY, cameraX: lab.camera.x, cameraY: lab.camera.y, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', function (event) {
    if (!lab.drag) {
      return;
    }
    const dx = event.clientX - lab.drag.x;
    const dy = event.clientY - lab.drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      lab.drag.moved = true;
    }
    lab.camera.x = lab.drag.cameraX - dx / lab.camera.scale;
    lab.camera.y = lab.drag.cameraY - dy / lab.camera.scale;
    draw();
  });
  canvas.addEventListener('pointerup', function (event) {
    const drag = lab.drag;
    lab.drag = null;
    if (drag && !drag.moved) {
      const rect = canvas.getBoundingClientRect();
      pick(toWorld(event.clientX - rect.left, event.clientY - rect.top));
    }
  });
  canvas.addEventListener('wheel', function (event) {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const before = toWorld(event.clientX - rect.left, event.clientY - rect.top);
    const factor = Math.exp(-event.deltaY * 0.0015);
    lab.camera.scale = Math.max(0.2, Math.min(40, lab.camera.scale * factor));
    const after = toWorld(event.clientX - rect.left, event.clientY - rect.top);
    lab.camera.x += before.x - after.x;
    lab.camera.y += before.y - after.y;
    draw();
  }, { passive: false });
}

/**
 * Selects what is under a point: the nearest vehicle within a few metres, else walker, else junction near its centre;
 * or nothing.
 *
 * @param {{x: number, y: number}} point - in metres
 * @returns {void}
 */
function pick(point) {
  const traffic = townTraffic();
  const near = 3 + 6 / lab.camera.scale;
  let best = null;
  let bestDistance = near;
  for (const vehicle of vehicleViews(traffic)) {
    const distance = Math.hypot(vehicle.x - point.x, vehicle.y - point.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { kind: 'vehicle', id: vehicle.id };
    }
  }
  if (!best) {
    bestDistance = near;
    for (const walker of walkerViews(traffic)) {
      const distance = Math.hypot(walker.x - point.x, walker.y - point.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { kind: 'walker', id: walker.id };
      }
    }
  }
  if (!best) {
    bestDistance = TRAFFIC.tileMetres + 6 / lab.camera.scale;
    for (const junction of traffic.network.junctions.values()) {
      const distance = Math.hypot(junction.x - point.x, junction.y - point.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { kind: 'junction', id: junction.id };
      }
    }
  }
  select(best);
}

/**
 * Adds a polyline in metres to the current path.
 *
 * @param {CanvasRenderingContext2D} context - where to draw (already scaled to metres)
 * @param {Array<{x: number, y: number}>} points - the line
 * @returns {void}
 */
function addLine(context, points) {
  context.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    context.lineTo(points[i].x, points[i].y);
  }
}

/**
 * Strokes a polyline in metres.
 *
 * @param {CanvasRenderingContext2D} context - where to draw (already scaled to metres)
 * @param {Array<{x: number, y: number}>} points - the line
 * @returns {void}
 */
function strokeLine(context, points) {
  context.beginPath();
  addLine(context, points);
  context.stroke();
}

/**
 * Draws the canvas: pavements, lanes and junction curves, crosswalks, the selected vehicle's route or junction's
 * movements, lights and signs, vehicles and walkers, all from the town's engine as it is now.
 *
 * @returns {void}
 */
function draw() {
  const canvas = lab.canvas;
  const traffic = townTraffic();
  if (!canvas || !traffic || !lab.open) {
    return;
  }
  readLabColors();
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = lab.context;
  const colors = lab.colors;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = colors['--sheet'];
  context.fillRect(0, 0, width, height);
  const scale = lab.camera.scale;
  context.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * (width / 2 - lab.camera.x * scale), ratio * (height / 2 - lab.camera.y * scale));
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const network = traffic.network;
  const graph = traffic.walkGraph;

  // pavements and corners (one path: a town has many)
  context.strokeStyle = colors['--grid'];
  context.lineWidth = TRAFFIC.pavementWidth;
  context.beginPath();
  for (const edge of graph.edges.values()) {
    if (edge.kind !== 'crossing') {
      addLine(context, edge.points);
    }
  }
  context.stroke();
  // road: every lane's surface, links and junction curves alike
  context.strokeStyle = colors['--map-road'];
  context.lineWidth = TRAFFIC.laneWidth;
  context.lineCap = 'butt';
  context.beginPath();
  for (const lane of network.lanes.values()) {
    addLine(context, lane.points);
  }
  context.stroke();
  context.lineCap = 'round';
  // lane centre lines, faint, so lanes and turns can be told apart
  context.strokeStyle = colors['--map-road-line'];
  context.globalAlpha = 0.45;
  context.lineWidth = Math.max(0.12, 1 / scale);
  context.beginPath();
  for (const lane of network.lanes.values()) {
    addLine(context, lane.points);
  }
  context.stroke();
  context.globalAlpha = 1;
  // crosswalks: zebra stripes where marked, a dashed line where not
  for (const junction of network.junctions.values()) {
    for (const crosswalk of junction.crosswalks) {
      context.strokeStyle = colors['--map-road-line'];
      if (crosswalk.marked) {
        context.lineWidth = TRAFFIC.pavementWidth * 0.9;
        context.setLineDash([0.5, 0.5]);
        context.lineCap = 'butt';
      } else {
        context.lineWidth = Math.max(0.15, 1.2 / scale);
        context.setLineDash([1, 1]);
      }
      strokeLine(context, crosswalk.points);
      context.setLineDash([]);
      context.lineCap = 'round';
    }
  }
  drawSelection(context, traffic);
  drawLights(context, traffic);
  // vehicles
  for (const vehicle of vehicleViews(traffic)) {
    const reason = REASONS.find(each => each.reason === vehicle.reason) || REASONS[0];
    context.save();
    context.translate(vehicle.x, vehicle.y);
    context.rotate(Math.atan2(vehicle.dy, vehicle.dx));
    context.fillStyle = colors[reason.color];
    context.fillRect(-vehicle.length / 2, -0.95, vehicle.length, 1.9);
    if (lab.selected && lab.selected.kind === 'vehicle' && lab.selected.id === vehicle.id) {
      context.strokeStyle = colors['--ink'];
      context.lineWidth = 0.5;
      context.strokeRect(-vehicle.length / 2 - 0.4, -1.35, vehicle.length + 0.8, 2.7);
    }
    context.restore();
  }
  // walkers
  context.fillStyle = colors['--person-walking'];
  context.beginPath();
  for (const walker of walkerViews(traffic)) {
    context.moveTo(walker.x + 0.7, walker.y);
    context.arc(walker.x, walker.y, 0.7, 0, Math.PI * 2);
  }
  context.fill();
  for (const walker of walkerViews(traffic)) {
    if (walker.waiting || (lab.selected && lab.selected.kind === 'walker' && lab.selected.id === walker.id)) {
      context.beginPath();
      context.arc(walker.x, walker.y, 0.7, 0, Math.PI * 2);
      context.strokeStyle = colors['--ink'];
      context.lineWidth = 0.3;
      context.stroke();
    }
  }
}

/**
 * Draws the selection's lines: a selected vehicle's route ahead, or a selected junction's movements (the highlighted
 * one in orange and its conflicts in red).
 *
 * @param {CanvasRenderingContext2D} context - where to draw
 * @param {object} traffic - the town's traffic engine
 * @returns {void}
 */
function drawSelection(context, traffic) {
  const colors = lab.colors;
  const network = traffic.network;
  const selected = lab.selected;
  if (!selected) {
    return;
  }
  if (selected.kind === 'vehicle') {
    const vehicle = traffic.vehicles.find(each => each.id === selected.id);
    if (!vehicle) {
      return;
    }
    context.strokeStyle = colors['--map-select'];
    context.globalAlpha = 0.7;
    context.lineWidth = 1.2;
    for (let index = vehicle.index; index < vehicle.route.length; index++) {
      const lane = network.lanes.get(vehicle.route[index]);
      if (lane) {
        strokeLine(context, lane.points);
      }
    }
    context.globalAlpha = 1;
    return;
  }
  if (selected.kind !== 'junction') {
    return;
  }
  const junction = network.junctions.get(selected.id);
  if (!junction) {
    return;
  }
  context.lineWidth = 0.35;
  context.strokeStyle = colors['--ink'];
  for (const id of junction.connections) {
    strokeLine(context, network.lanes.get(id).points);
  }
  if (lab.highlight && junction.conflicts.has(lab.highlight)) {
    context.lineWidth = 0.8;
    context.strokeStyle = colors['--bad'];
    for (const id of junction.conflicts.get(lab.highlight)) {
      strokeLine(context, network.lanes.get(id).points);
    }
    context.strokeStyle = colors['--c-spend'];
    context.lineWidth = 1.1;
    strokeLine(context, network.lanes.get(lab.highlight).points);
  }
}

/**
 * Draws the lights and signs at each lane's stop line: at a signal, a small light per movement, side by side across
 * the lane (turn across, straight, near turn), green, amber or red (a turn that may go in a gap: green with a ring);
 * a red square for an all-way stop; a hollow triangle for a movement that gives way at a priority junction.
 *
 * @param {CanvasRenderingContext2D} context - where to draw
 * @param {object} traffic - the town's traffic engine
 * @returns {void}
 */
function drawLights(context, traffic) {
  const colors = lab.colors;
  const network = traffic.network;
  const states = movementStates(traffic);
  const fills = { green: '--good', gap: '--good', amber: '--warn', red: '--bad' };
  const across = { across: -1, uTurn: -1, straight: 0, near: 1 };
  for (const junction of network.junctions.values()) {
    const type = junction.control.type;
    if (type === 'none') {
      continue;
    }
    for (const [laneId, connectionIds] of junction.outgoing) {
      const lane = network.lanes.get(laneId);
      const last = lane.points.length - 1;
      const end = lane.points[last];
      const before = lane.points[last - 1];
      const length = Math.hypot(end.x - before.x, end.y - before.y) || 1;
      const headingX = (end.x - before.x) / length;
      const headingY = (end.y - before.y) / length;
      // to the right of the direction of travel
      const rightX = -headingY;
      const rightY = headingX;
      if (type === 'allWayStop') {
        context.fillStyle = colors['--bad'];
        context.fillRect(end.x - 0.8, end.y - 0.8, 1.6, 1.6);
        continue;
      }
      for (const id of connectionIds) {
        const state = states.get(id);
        const turn = network.lanes.get(id).turn;
        const sideways = across[turn] * network.side * 0.95;
        const x = end.x + rightX * sideways;
        const y = end.y + rightY * sideways;
        context.beginPath();
        if (state === 'yield') {
          context.strokeStyle = colors['--bad'];
          context.lineWidth = 0.25;
          context.moveTo(x - 0.5, y - 0.35);
          context.lineTo(x + 0.5, y - 0.35);
          context.lineTo(x, y + 0.5);
          context.closePath();
          context.stroke();
          continue;
        }
        if (!fills[state]) {
          continue;
        }
        context.arc(x, y, 0.45, 0, Math.PI * 2);
        context.fillStyle = colors[fills[state]];
        context.fill();
        if (state === 'gap') {
          context.strokeStyle = colors['--ink'];
          context.lineWidth = 0.18;
          context.stroke();
        }
      }
    }
  }
}

/**
 * The key to the vehicle colours, as HTML (for the panel).
 *
 * @returns {string} the HTML
 */
function keyHtml() {
  return REASONS.map(item => `<span><i style="background:var(${item.color})"></i>${item.label}</span>`).join('');
}
