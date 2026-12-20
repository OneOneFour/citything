// lab.js: The Traffic lab tab (stage 4): a test bench for the traffic engine, beside the Economy graph tab. It runs
// its own small traffic simulation on a test network (or on the town's roads, built from the map), only while its tab
// is open; the town is untouched. Pick a network and a demand level; play, pause, change speed, or run an hour at once.
// It draws lanes, junction curves, crosswalks, signal lights, vehicles coloured by their reason and walkers. Click a
// vehicle for its route, speed, reason and a sentence explaining it; click a junction for its movements and conflicts,
// and to change its control. Mainly for debugging: it reads the engine only through view.js.
//
// Its styles are here, not in shell.html, so the shared page files only gain the tab itself.

import { app } from './state.js';
import { buildNetwork } from '../engine/traffic/lab/network.js';
import { TEST_NETWORKS } from '../engine/traffic/lab/builder-test.js';
import { buildFromTiles } from '../engine/traffic/lab/builder-tiles.js';
import { createTraffic, replaceNetwork, step } from '../engine/traffic/lab/sim.js';
import { addDemand } from '../engine/traffic/lab/demand.js';
import { signalState } from '../engine/traffic/lab/control.js';
import {
  describeVehicle, describeWalker, movementStates, queues, tripSummary, vehicleViews, walkerViews,
} from '../engine/traffic/lab/view.js';

const CONFIG = globalThis.TOWN_CONFIG.traffic;
// seconds of movement time a real second at the town's speeds: at 1× one street minute a real second, and the street
// clock runs time.timeAcceleration (10) times faster than the movement in it
const MOVEMENT_AT_1X = 60 / 10;
const SPEEDS = [
  { label: 'Real time', perSecond: 1 },
  { label: '1×', perSecond: MOVEMENT_AT_1X },
  { label: '2×', perSecond: MOVEMENT_AT_1X * 2 },
  { label: '3×', perSecond: MOVEMENT_AT_1X * 3 },
  { label: '5×', perSecond: MOVEMENT_AT_1X * 5 },
];
// demand is added this many seconds at a time, ahead of the clock
const DEMAND_CHUNK = 600;
const TOWN_KEY = 'town';
// what each reason is called in the key, and the colour token it is drawn in
const REASONS = [
  { reason: 'cruising', label: 'free road', color: '--good' },
  { reason: 'following', label: 'following', color: '--c-wages' },
  { reason: 'turnAhead', label: 'slowing for a turn', color: '--warn' },
  { reason: 'junction', label: 'held at a junction', color: '--bad' },
  { reason: 'arriving', label: 'pulling in', color: '--best' },
];

const STYLE = `
.lab-page{overflow:hidden}
.lab{display:grid;grid-template-columns:minmax(260px,320px) minmax(0,1fr);height:100%}
.lab-side{overflow-y:auto;padding:12px 14px 24px;background:var(--panel);border-right:1px solid var(--line);font-size:.88rem}
.lab-side h2{font:400 1.6rem/1.1 var(--hand);color:var(--ink);margin:0 0 2px}
.lab-side h3{font-size:.9rem;margin:14px 0 4px}
.lab-side label{display:flex;flex-direction:column;gap:2px;color:var(--muted);font-size:.8rem;margin:8px 0 0}
.lab-side select{font:inherit;font-size:.9rem;padding:4px 6px;border:1.4px solid var(--line);border-radius:8px;background:var(--sheet);color:var(--text)}
.lab-row{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0}
.lab-row button{padding:4px 10px;font-size:.85rem}
.lab-row button[aria-pressed="true"]{background:var(--ink);color:var(--sheet)}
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
    <h2>Traffic lab</h2>
    <p class="lab-note">A test bench for the traffic engine: its own small simulation, apart from the town, running only while this tab is open.</p>
    <label>Network<select id="lab-network"></select></label>
    <label>Demand<select id="lab-demand"></select></label>
    <div class="lab-row"><button id="lab-play">Pause</button><button id="lab-restart">Restart</button><button id="lab-hour">Run an hour</button></div>
    <div class="lab-row" id="lab-speeds" role="group" aria-label="Speed"></div>
    <div class="lab-figures" id="lab-figures"></div>
    <div id="lab-hour-result"></div>
    <h3>Longest queues</h3>
    <ul id="lab-queues"></ul>
    <div class="lab-detail" id="lab-detail"></div>
    <h3>Vehicle colours</h3>
    <div class="lab-key" id="lab-key"></div>
  </div>
  <div class="lab-stage">
    <canvas id="lab-canvas" aria-label="The traffic lab's network. Click a vehicle, a walker or a junction to see it; drag to move, scroll to zoom."></canvas>
    <button id="lab-fit" class="lab-fit">Fit</button>
  </div>
</div>`;

const lab = {
  ready: false,
  open: false,
  traffic: null,
  networkKey: 'gridStop',
  demandIndex: 1,
  demandUntil: 0,
  demandChunks: 0,
  playing: true,
  speedIndex: 1,
  selected: null,
  highlight: null,
  camera: { x: 0, y: 0, scale: 2 },
  canvas: null,
  context: null,
  frameId: 0,
  lastTime: 0,
  stepMs: 0,
  sincePanel: 0,
  colors: {},
  hourResult: null,
  running: false,
  drag: null,
};

/**
 * An element of the lab by selector.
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
 * Seconds of movement time as a clock, h:mm:ss.
 *
 * @param {number} seconds - seconds
 * @returns {string} the clock
 */
function clockOf(seconds) {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/**
 * Sets up the lab: its styles, its panel's controls and the canvas's pointer handling. The simulation starts when
 * the tab first opens.
 *
 * @returns {void}
 */
export function initLab() {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  element('#view-lab').innerHTML = MARKUP;
  element('#lab-key').innerHTML = keyHtml();
  const networkPicker = element('#lab-network');
  for (const entry of TEST_NETWORKS) {
    networkPicker.add(new Option(entry.name, entry.key));
  }
  networkPicker.add(new Option('The town’s roads (from the map)', TOWN_KEY));
  networkPicker.value = lab.networkKey;
  networkPicker.addEventListener('change', function () {
    chooseNetwork(networkPicker.value);
  });
  const demandPicker = element('#lab-demand');
  CONFIG.lab.demandLevels.forEach(function (level, index) {
    demandPicker.add(new Option(`${level.name}: ${level.vehiclesPerHourPerTerminal} vehicles an hour from each road in`, String(index)));
  });
  demandPicker.value = String(lab.demandIndex);
  demandPicker.addEventListener('change', function () {
    setDemand(Number(demandPicker.value));
  });
  element('#lab-play').addEventListener('click', function () {
    lab.playing = !lab.playing;
    renderPanel();
  });
  element('#lab-restart').addEventListener('click', function () {
    chooseNetwork(lab.networkKey);
  });
  element('#lab-hour').addEventListener('click', runAnHour);
  const speeds = element('#lab-speeds');
  SPEEDS.forEach(function (speed, index) {
    const button = document.createElement('button');
    button.textContent = speed.label;
    button.dataset.speed = String(index);
    button.addEventListener('click', function () {
      lab.speedIndex = index;
      renderPanel();
    });
    speeds.appendChild(button);
  });
  element('#lab-fit').addEventListener('click', fitView);
  element('#lab-detail').addEventListener('click', onDetailClick);
  element('#lab-detail').addEventListener('change', onDetailChange);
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
  window.trafficLab = { choose: chooseNetwork, setDemand, runFor, summary: () => tripSummary(lab.traffic), firstStopped, select, panelText, state: lab };
}

/**
 * Tells the lab which tab is showing: it runs only while its own is.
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
  if (!lab.traffic) {
    chooseNetwork(lab.networkKey);
  }
  lab.lastTime = performance.now();
  lab.frameId = requestAnimationFrame(frame);
}

/**
 * Starts a fresh simulation on a network: a test network by key, or the town's roads.
 *
 * @param {string} key - a key from TEST_NETWORKS, or 'town'
 * @returns {void}
 */
function chooseNetwork(key) {
  lab.networkKey = key;
  element('#lab-network').value = key;
  let network = null;
  if (key === TOWN_KEY) {
    network = buildFromTiles(app.town.map, CONFIG);
  } else {
    const entry = TEST_NETWORKS.find(each => each.key === key);
    network = buildNetwork(entry.spec(), CONFIG);
  }
  lab.traffic = createTraffic(network, CONFIG);
  lab.demandUntil = 0;
  lab.demandChunks = 0;
  lab.selected = null;
  lab.highlight = null;
  lab.hourResult = null;
  topUpDemand();
  fitView();
  renderPanel();
}

/**
 * Changes the demand level from now on: trips not yet started are dropped and new ones added at the new rate.
 *
 * @param {number} index - the level's index in traffic.jsonc lab.demandLevels
 * @returns {void}
 */
function setDemand(index) {
  lab.demandIndex = index;
  element('#lab-demand').value = String(index);
  const traffic = lab.traffic;
  traffic.pending = traffic.pending.filter(trip => trip.departAt <= traffic.time);
  lab.demandUntil = traffic.time;
  topUpDemand();
  renderPanel();
}

/**
 * Keeps demand added at least a minute ahead of the clock, a chunk at a time.
 *
 * @returns {void}
 */
function topUpDemand() {
  const traffic = lab.traffic;
  const level = CONFIG.lab.demandLevels[lab.demandIndex];
  while (lab.demandUntil < traffic.time + 60) {
    addDemand(traffic, {
      vehiclesPerHourPerTerminal: level.vehiclesPerHourPerTerminal, walkersPerHourPerCorner: level.walkersPerHourPerCorner,
      from: lab.demandUntil, seconds: DEMAND_CHUNK, seed: 1000 + lab.demandChunks, truckShare: CONFIG.lab.truckShare,
      prefix: `c${lab.demandChunks}-`,
    });
    lab.demandUntil += DEMAND_CHUNK;
    lab.demandChunks++;
  }
}

/**
 * Moves the lab's simulation on by some seconds of movement time (topping up demand as it goes), timing the steps.
 *
 * @param {number} seconds - seconds of movement time
 * @returns {void}
 */
function runFor(seconds) {
  let left = seconds;
  while (left > 0) {
    const chunk = Math.min(left, 30);
    topUpDemand();
    const started = performance.now();
    const steps = step(lab.traffic, chunk);
    if (steps) {
      const perStep = (performance.now() - started) / steps;
      lab.stepMs = lab.stepMs ? lab.stepMs * 0.9 + perStep * 0.1 : perStep;
    }
    left -= chunk;
  }
}

/**
 * Runs an hour of movement time at once, a little each frame so the page stays responsive, then reports whether it
 * got through without a deadlock (no vehicle stopped for more than 5 minutes).
 *
 * @returns {void}
 */
function runAnHour() {
  if (lab.running) {
    return;
  }
  lab.running = true;
  const target = lab.traffic.time + 3600;
  let longestStop = 0;
  const before = tripSummary(lab.traffic);

  /**
   * Runs the next piece of the hour.
   *
   * @returns {void}
   */
  function piece() {
    const until = Math.min(target, lab.traffic.time + 120);
    while (lab.traffic.time < until - 1e-9) {
      runFor(Math.min(10, until - lab.traffic.time));
      longestStop = Math.max(longestStop, tripSummary(lab.traffic).longestStop);
    }
    element('#lab-hour').textContent = `Running… ${Math.round(100 - (target - lab.traffic.time) / 36)}%`;
    if (lab.traffic.time < target - 1e-9) {
      setTimeout(piece, 0);
      return;
    }
    const after = tripSummary(lab.traffic);
    lab.hourResult = {
      drives: after.drivesThrough - before.drivesThrough,
      failed: after.drivesFailed - before.drivesFailed,
      walks: after.walksThrough - before.walksThrough,
      longestStop,
    };
    lab.running = false;
    element('#lab-hour').textContent = 'Run an hour';
    renderPanel();
    draw();
  }

  setTimeout(piece, 0);
}

/**
 * One animation frame: moves the simulation on at the chosen speed, draws, and refreshes the panel a few times a second.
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
  if (lab.playing && !lab.running) {
    runFor(seconds * SPEEDS[lab.speedIndex].perSecond);
  }
  draw();
  lab.sincePanel += seconds;
  if (lab.sincePanel > 0.25) {
    lab.sincePanel = 0;
    renderPanel();
  }
  lab.frameId = requestAnimationFrame(frame);
}

// ----- The panel ------------------------------------------------------------------------------------------------------

/**
 * Draws the panel: the play controls' state, the figures, the longest queues, the selection and the last hour run.
 *
 * @returns {void}
 */
function renderPanel() {
  if (!lab.traffic) {
    return;
  }
  element('#lab-play').textContent = lab.playing ? 'Pause' : 'Play';
  for (const button of document.querySelectorAll('#lab-speeds button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === lab.speedIndex));
  }
  const summary = tripSummary(lab.traffic);
  const figures = [
    [clockOf(lab.traffic.time), 'movement time'],
    [summary.onRoad, 'vehicles on the road'],
    [summary.walking, 'walkers'],
    [summary.drivesThrough, 'drives finished'],
    [summary.drivesFailed, 'drives failed'],
    [summary.waitingToStart, 'waiting to drive in'],
    [`${Math.round(summary.longestStop)} s`, 'longest stopped now'],
    [`${lab.stepMs.toFixed(2)} ms`, 'a step takes'],
  ];
  element('#lab-figures').innerHTML = figures.map(item => `<div><b>${escapeHtml(item[0])}</b><span>${escapeHtml(item[1])}</span></div>`).join('');
  const longest = queues(lab.traffic).slice(0, 4);
  let queueHtml = '<li>No queues.</li>';
  if (longest.length) {
    queueHtml = longest.map(queue => `<li><b>${queue.vehicles}</b> ${queue.vehicles === 1 ? 'vehicle' : 'vehicles'} (${Math.round(queue.metres)} m) on ${escapeHtml(queue.laneId)} into ${escapeHtml(queue.junctionId)}</li>`).join('');
  }
  element('#lab-queues').innerHTML = queueHtml;
  let hourHtml = '';
  if (lab.hourResult) {
    const result = lab.hourResult;
    let verdict = 'no deadlock: no vehicle stood still for more than 5 minutes.';
    if (result.longestStop > 300) {
      verdict = `a vehicle stood still for ${Math.round(result.longestStop / 60)} minutes: look for a deadlock.`;
    }
    result.verdict = verdict;
    hourHtml = `<p class="lab-note">Last hour run: <b>${result.drives}</b> drives and <b>${result.walks}</b> walks finished, <b>${result.failed}</b> drives failed; longest stop ${Math.round(result.longestStop)} s; ${verdict}</p>`;
  }
  element('#lab-hour-result').innerHTML = hourHtml;
  renderDetail();
}

/**
 * Draws the selection's details: a vehicle (speed, reason, the sentence, its trip and the junctions on its route), a
 * walker, or a junction (its control, which can be changed, and its movements with their conflicts).
 *
 * @returns {void}
 */
function renderDetail() {
  const box = element('#lab-detail');
  const selected = lab.selected;
  if (!selected) {
    box.innerHTML = '<p class="lab-note">Click a vehicle, a walker or a junction to see it here.</p>';
    return;
  }
  if (selected.kind === 'vehicle') {
    const vehicle = describeVehicle(lab.traffic, selected.id);
    if (!vehicle) {
      box.innerHTML = `<p class="lab-note">Vehicle ${selected.id} has finished its trip.</p>`;
      return;
    }
    const junctions = [];
    for (let index = vehicle.at; index < vehicle.route.length; index++) {
      const lane = lab.traffic.network.lanes.get(vehicle.route[index]);
      if (lane.kind === 'connection') {
        junctions.push(lane.junctionId);
      }
    }
    let stopped = '';
    if (vehicle.stoppedFor > 0) {
      stopped = `, stopped for ${Math.round(vehicle.stoppedFor)} s`;
    }
    box.innerHTML = `<h3>Vehicle ${vehicle.id} · ${vehicle.type}</h3>`
      + `<p><b>${vehicle.speedKmh} km/h</b>${stopped} · ${escapeHtml(reasonLabel(vehicle.reason))}</p>`
      + `<p class="why">${escapeHtml(vehicle.detail)}</p>`
      + `<p>From ${escapeHtml(placeName(vehicle.trip.from))} to ${escapeHtml(placeName(vehicle.trip.to))}, ${Math.round(vehicle.secondsOnRoad)} s on the road.</p>`
      + `<p>Junctions still ahead: ${escapeHtml(junctions.join(', ') || 'none')}.</p>`;
    return;
  }
  if (selected.kind === 'walker') {
    const walker = describeWalker(lab.traffic, selected.id);
    if (!walker) {
      box.innerHTML = `<p class="lab-note">Walker ${selected.id} has got where they were going.</p>`;
      return;
    }
    box.innerHTML = `<h3>Walker ${walker.id}</h3><p class="why">${escapeHtml(walker.detail)}</p>`
      + `<p>${walker.path.length - walker.at} stretches of pavement and crossings to go.</p>`;
    return;
  }
  renderJunctionDetail(box, selected.id);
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
 * A trip's start or end, in words.
 *
 * @param {object} place - {terminal} or {lane, distance}
 * @returns {string} the words
 */
function placeName(place) {
  if (place.terminal) {
    return `the road in at ${place.terminal}`;
  }
  return `the kerb on ${place.lane}`;
}

/**
 * Draws a junction's details: its kind, its control (a picker to change it; a signal's phase now), and its movements,
 * each a button that highlights it and its conflicts on the map.
 *
 * @param {HTMLElement} box - where to draw
 * @param {string} junctionId - the junction
 * @returns {void}
 */
function renderJunctionDetail(box, junctionId) {
  const network = lab.traffic.network;
  const junction = network.junctions.get(junctionId);
  if (!junction) {
    box.innerHTML = '';
    return;
  }
  const plan = junction.control;
  const controls = [['none', 'No control (everyone goes)'], ['priority', 'Priority (yield signs on the side roads)'], ['allWayStop', 'All-way stop'], ['signal', 'Signal']];
  let controlHtml = `<p>${escapeHtml(junction.kind)}, ${junction.arms.length} roads.</p>`;
  if (junction.kind === 'junction') {
    const options = controls.map(item => `<option value="${item[0]}"${item[0] === plan.type ? ' selected' : ''}>${item[1]}</option>`).join('');
    controlHtml += `<label>Control<select data-junction-control="${escapeHtml(junction.id)}">${options}</select></label>`;
    if (plan.type === 'signal') {
      const turnOptions = [['protected', 'Turns across get their own green'], ['permissive', 'Turns across go in a gap'], ['both', 'Their own green, then in a gap']]
        .map(item => `<option value="${item[0]}"${item[0] === plan.turnsAcross ? ' selected' : ''}>${item[1]}</option>`).join('');
      const state = signalState(plan, lab.traffic.time);
      controlHtml += `<label>Turns across oncoming traffic<select data-junction-turns="${escapeHtml(junction.id)}">${turnOptions}</select></label>`;
      controlHtml += `<p>${plan.phases.length} phases, a ${plan.cycle} s cycle. Now phase ${state.phase + 1} (${state.stage}, ${Math.ceil(state.left)} s left).</p>`;
    }
    if (plan.type === 'priority') {
      controlHtml += `<p>Main road: ${escapeHtml(plan.major.join(' and '))}.</p>`;
    }
  }
  const moves = junction.connections.map(function (id) {
    const connection = network.lanes.get(id);
    const conflicts = junction.conflicts.get(id).length;
    const pressed = lab.highlight === id;
    return `<button data-movement="${escapeHtml(id)}" aria-pressed="${pressed}">${escapeHtml(connection.fromArm)} → ${escapeHtml(connection.toArm)} · ${connection.turn} · ${conflicts} conflicts</button>`;
  }).join('');
  let movesHtml = '<p class="lab-note">No movements (vehicles appear and leave here).</p>';
  if (junction.connections.length) {
    movesHtml = `<p class="lab-note">Click a movement to show it (orange) and the movements it conflicts with (red).</p><div class="lab-moves">${moves}</div>`;
  }
  box.innerHTML = `<h3>Junction ${escapeHtml(junction.id)}</h3>${controlHtml}<h3>${junction.connections.length} movements, ${junction.crosswalks.length} crosswalks</h3>${movesHtml}`;
}

/**
 * A click in the detail box: a movement button highlights that movement.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onDetailClick(event) {
  const button = event.target.closest('[data-movement]');
  if (!button) {
    return;
  }
  const id = button.dataset.movement;
  lab.highlight = lab.highlight === id ? null : id;
  renderPanel();
  draw();
}

/**
 * A change in the detail box: a junction's control or a signal's turns across, which builds the network again with
 * that junction changed (the vehicles are kept, re-placed by lane).
 *
 * @param {Event} event - the change
 * @returns {void}
 */
function onDetailChange(event) {
  const target = event.target;
  if (target.dataset.junctionControl) {
    changeJunction(target.dataset.junctionControl, { control: target.value });
  } else if (target.dataset.junctionTurns) {
    changeJunction(target.dataset.junctionTurns, { turnsAcross: target.value });
  }
}

/**
 * Rebuilds the network with one junction's spec changed, and swaps it in.
 *
 * @param {string} junctionId - the junction
 * @param {object} change - control and/or turnsAcross
 * @returns {void}
 */
function changeJunction(junctionId, change) {
  const old = lab.traffic.network;
  const nodes = Array.from(old.spec.nodes.values()).map(function (node) {
    if (node.id !== junctionId) {
      return node;
    }
    return Object.assign({}, node, change);
  });
  const spec = { nodes, links: Array.from(old.spec.links.values()) };
  const network = buildNetwork(spec, CONFIG, old, { links: new Set(), nodes: new Set([junctionId]) });
  replaceNetwork(lab.traffic, network);
  lab.highlight = null;
  renderPanel();
  draw();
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
 * The first vehicle that is standing still, or null.
 *
 * @returns {number|null} its id
 */
function firstStopped() {
  const found = lab.traffic.vehicles.find(vehicle => vehicle.stoppedSince !== null);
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
 * Frames the whole network in the canvas.
 *
 * @returns {void}
 */
function fitView() {
  if (!lab.traffic || !lab.canvas) {
    return;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const lane of lab.traffic.network.lanes.values()) {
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
 * Wires the canvas: drag to pan, wheel to zoom (about the pointer), click to select.
 *
 * @param {HTMLCanvasElement} canvas - the canvas
 * @returns {void}
 */
function bindCanvas(canvas) {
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
 * Selects what is under a point: the nearest vehicle within 3 m, else walker within 2 m, else junction within 12 m of
 * its centre; or nothing.
 *
 * @param {{x: number, y: number}} point - in metres
 * @returns {void}
 */
function pick(point) {
  const near = 3 + 6 / lab.camera.scale;
  let best = null;
  let bestDistance = near;
  for (const vehicle of vehicleViews(lab.traffic)) {
    const distance = Math.hypot(vehicle.x - point.x, vehicle.y - point.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { kind: 'vehicle', id: vehicle.id };
    }
  }
  if (!best) {
    bestDistance = near;
    for (const walker of walkerViews(lab.traffic)) {
      const distance = Math.hypot(walker.x - point.x, walker.y - point.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { kind: 'walker', id: walker.id };
      }
    }
  }
  if (!best) {
    bestDistance = 12 + 6 / lab.camera.scale;
    for (const junction of lab.traffic.network.junctions.values()) {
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
 * Strokes a polyline in metres.
 *
 * @param {CanvasRenderingContext2D} context - where to draw (already scaled to metres)
 * @param {Array<{x: number, y: number}>} points - the line
 * @returns {void}
 */
function strokeLine(context, points) {
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    context.lineTo(points[i].x, points[i].y);
  }
  context.stroke();
}

/**
 * Draws the lab's canvas: pavements, lanes and junction curves, crosswalks, the selected vehicle's route or junction's
 * movements, signal lights and signs, vehicles and walkers.
 *
 * @returns {void}
 */
function draw() {
  const canvas = lab.canvas;
  if (!canvas || !lab.traffic || !lab.open) {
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
  const network = lab.traffic.network;
  const graph = lab.traffic.walkGraph;

  // pavements and corners
  context.strokeStyle = colors['--grid'];
  context.lineWidth = CONFIG.pavementWidth;
  for (const edge of graph.edges.values()) {
    if (edge.kind !== 'crossing') {
      strokeLine(context, edge.points);
    }
  }
  // road: every lane's surface, links and junction curves alike
  context.strokeStyle = colors['--map-road'];
  context.lineWidth = CONFIG.laneWidth;
  context.lineCap = 'butt';
  for (const lane of network.lanes.values()) {
    strokeLine(context, lane.points);
  }
  context.lineCap = 'round';
  // lane centre lines, faint, so lanes and turns can be told apart
  context.strokeStyle = colors['--map-road-line'];
  context.globalAlpha = 0.45;
  context.lineWidth = Math.max(0.12, 1 / scale);
  for (const lane of network.lanes.values()) {
    strokeLine(context, lane.points);
  }
  context.globalAlpha = 1;
  // crosswalks: zebra stripes where marked, a dashed line where not
  for (const junction of network.junctions.values()) {
    for (const crosswalk of junction.crosswalks) {
      context.strokeStyle = colors['--map-road-line'];
      if (crosswalk.marked) {
        context.lineWidth = CONFIG.pavementWidth * 0.9;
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
  drawSelection(context);
  drawLights(context);
  // vehicles
  for (const vehicle of vehicleViews(lab.traffic)) {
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
  for (const walker of walkerViews(lab.traffic)) {
    context.beginPath();
    context.arc(walker.x, walker.y, 0.7, 0, Math.PI * 2);
    context.fillStyle = colors['--person-walking'];
    context.fill();
    if (walker.waiting || (lab.selected && lab.selected.kind === 'walker' && lab.selected.id === walker.id)) {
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
 * @returns {void}
 */
function drawSelection(context) {
  const colors = lab.colors;
  const network = lab.traffic.network;
  const selected = lab.selected;
  if (!selected) {
    return;
  }
  if (selected.kind === 'vehicle') {
    const vehicle = lab.traffic.vehicles.find(each => each.id === selected.id);
    if (!vehicle) {
      return;
    }
    context.strokeStyle = colors['--map-select'];
    context.globalAlpha = 0.7;
    context.lineWidth = 1.2;
    for (let index = vehicle.index; index < vehicle.route.length; index++) {
      strokeLine(context, network.lanes.get(vehicle.route[index]).points);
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
 * @returns {void}
 */
function drawLights(context) {
  const colors = lab.colors;
  const network = lab.traffic.network;
  const states = movementStates(lab.traffic);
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
