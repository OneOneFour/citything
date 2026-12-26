// Page smoke test: builds the page with the test's hooks (tests/page-hooks.js, which read and drive it) and opens it in two
// headless Chromes side by side at 1400×900, each with a fresh profile (so the browser's storage starts empty). One plays
// Riverside, the other the empty town. No JavaScript error may be logged, and no card, page, key or bill may show
// "undefined" or "NaN".
//
// On Riverside:
// - The clock and the streets: walkers move at 1×; "Day N" goes up by one at midnight; the speeds are the config's.
// - Cards: a click on a building opens its card; every tab of a business, household, person and home draws; a business's
//   Overview starts with its status pill, shows 4 to 8 big numbers and no "yesterday", and draws every working line with
//   its recipe, what it made today and the one thing holding it back (stage 5c); an input there opens the goods map;
//   Finances starts with money left, profit a day and profit yesterday; staff text is the same on every tab.
// - Words: no "round", "check-in" or "wellbeing" on the page (the debug tool aside), and no removed screen.
// - The full-screen pages (stage 5c): each opens over the map with the bar still there and closes again. Budget shows the
//   engine's figures, and a lever says what it would do before it is applied. Work's groups add up to the bar's figure.
//   Businesses puts each under the main cause the engine gives it. The goods map's bars match the engine's, and its goods
//   are in the same places as in the empty town. The Economy graph settles and can be zoomed and clicked. Traffic shows the
//   town's own lanes. History and prices has its chart, news and a trend for every price.
// - The map: every overlay draws with its key; status discs match the engine's causes; farms draw their land; the Power
//   and Water overlays show a dial, a 24-hour chart and an offer stack for a grid or network.
// - Alerts: a building whose road is taken up is listed as cut off.
// - Saving: Download gives a text loadTown accepts; a file of another format is refused and the town kept; a reload
//   carries the town on at the same minute.
// - Roads: the Road tool lays the chosen type, Upgrade changes a road that is there, junction controls are free; the map
//   paints pavements, lines and crossings, and a sign or live light for each approach.
//
// On the empty town (the page opens on it):
// - Projects: a road drafted with the mouse shows its count and cost; undo and redo work; the clock stands still in a
//   project and runs while it is set aside; Build lays it and takes the bill from the fund. With no tool a drag pans and a
//   click opens a card; Escape drops the tool.
// - Zones and conditions paint at once with the town running; land too far from a road is flagged; the ghost says what
//   would fit. One Demolish drag takes up a road and a pylon; a house shows its buy-back; taking a zone off empty land is
//   free and at once.
// - Power and water: before a transformer a home is short of power and an alert says so; a transformer, a town water works,
//   pylons and pipes are drafted, billed, built and drawn, and join their grids or networks.
// - A building site shows soon after zoning at 3×.
//
// Last, the game's own page, city-game-exp.html as built, opens, draws, runs its clock and has no test hooks.
//   npm run build && node tests/page-smoke.js [seconds=4] [--minify]
// With SMOKE_SHOTS set to a folder, some checks save screenshots there (the town water bill and the budget; stage 3i: the
// Power and Water overlays, a pipe drafted, the water networks with pipes, in light and dark).
// --minify checks a minified page (the readable one otherwise).
// Needs Google Chrome installed. Talks to it over the DevTools protocol with Node's built-in WebSocket.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPage } from '../build-page.js';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const GAME_PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'city-game-exp.html');
const MINIFY = process.argv.includes('--minify');
const SECONDS = Number(process.argv.slice(2).find(argument => argument !== '--minify')) || 4;

// A price as the page writes it: "$1.25".
function priceDollars(price) {
  return '$' + price.toFixed(2);
}

// the most grey paragraphs a one-line business's Finances tab may have (stage 3j: who it pays, and its price line, with
// one to spare)
const FINANCES_GREY_MOST = 3;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Chrome lists its open pages at /json; wait until it answers.
async function findPageSocket(port) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json`);
      const targets = await response.json();
      const page = targets.find(target => target.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (error) {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

// A tiny DevTools protocol client: send(method, params) returns the result; events go to onEvent.
function connect(url, onEvent) {
  const socket = new WebSocket(url);
  let nextId = 1;
  const waiting = new Map();
  socket.onmessage = function (message) {
    const data = JSON.parse(message.data);
    if (data.id && waiting.has(data.id)) {
      // an error thrown in the page comes back as an ordinary result: say so here, or the reader trips over it later
      const thrown = data.result && data.result.exceptionDetails;
      if (thrown) console.log('ERROR IN THE PAGE: ' + ((thrown.exception && thrown.exception.description) || thrown.text));
      waiting.get(data.id)(data.result);
      waiting.delete(data.id);
    } else if (data.method) {
      onEvent(data.method, data.params);
    }
  };
  function send(method, params) {
    const id = nextId++;
    socket.send(JSON.stringify({ id: id, method: method, params: params || {} }));
    return new Promise(resolve => waiting.set(id, resolve));
  }
  return new Promise(resolve => { socket.onopen = () => resolve({ send: send, close: () => socket.close() }); });
}

// Clicks the middle of a business's lot on the map (the grocery, or else the first business), as a mouse would, and
// reads what the card shows.
async function clickABuilding(client) {
  const where = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const page = window.tinyTown;
      const firms = page.app.town.nodes.filter(node => node.kind === 'firm' && node.lot && !node.gone);
      const building = firms.find(node => node.type === 'grocery') || firms[0];
      const box = page.anchorRect(building);
      return JSON.stringify({ name: building.name, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
    })()`,
    returnByValue: true,
  });
  const target = JSON.parse(where.result.value);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', { type: type, x: target.x, y: target.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  }
  await sleep(500);
  const read = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ open: !document.querySelector('#card').hidden,
                                  title: document.querySelector('#card .card-body h2')?.textContent,
                                  length: document.querySelector('#card .card-body').innerHTML.length })`,
    returnByValue: true,
  });
  return Object.assign({ clicked: target.name }, JSON.parse(read.result.value));
}

// For a business (the grocery, or the first), a household (a couple's, if any), a rented home and a person (one seen
// walking), selects each, clicks every tab of its card in turn, and reports any tab whose text shows "undefined" or "NaN" (or is empty).
async function checkEveryTab(client, personId) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const personId = ${JSON.stringify(personId)};
      const page = window.tinyTown;
      const town = page.app.town;
      const nextFrame = () => new Promise(resolve => setTimeout(resolve, 350));
      const firms = town.nodes.filter(node => node.kind === 'firm' && node.open && !node.gone);
      const households = town.nodes.filter(node => node.kind === 'household' && !node.gone);
      const homes = town.nodes.filter(node => node.kind === 'residence' && !node.gone);
      const picks = [
        firms.find(node => node.type === 'grocery') || firms[0],
        firms.find(node => node.lines.length > 1) || firms[1],
        households.find(node => node.members.length === 2) || households[0],
        homes.find(node => node.tenure === 'rent') || homes[0],
        homes.find(node => node.tenure !== 'rent') || homes[1],
        town.byId[personId] || town.nodes.find(node => node.kind === 'person' && !node.gone),
        town.byId.world,
      ].filter(Boolean);
      const results = [];
      for (const node of picks) {
        page.selectNode(node);
        await nextFrame();
        const tabs = [...document.querySelectorAll('#card .card-tabs [role="tab"]')].map(tab => tab.dataset.tab);
        const keys = tabs.length ? tabs : [null];
        for (const key of keys) {
          if (key) {
            document.querySelector('#card .card-tabs [data-tab="' + key + '"]').click();
            await nextFrame();
          }
          const text = document.querySelector('#card .card-body').textContent;
          const bad = /undefined|NaN/.test(text) || text.trim().length < 20;
          results.push({ node: node.name, kind: node.kind, tab: key || '(one section)', bad, sample: bad ? text.slice(0, 300) : '' });
        }
      }
      page.selectNode(null);
      return JSON.stringify(results);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Moves the street on, ten minutes at a time, until walkers are drawn on the map (at 1×), then reads where they are,
// waits a couple of seconds and reads again: at least one walker seen both times should have moved.
async function watchPeople(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.setSpeed(1);
      let skipped = 0;
      while (page.drawnPeople().length < 3 && skipped < 1440) {
        page.skipStreet(10);
        skipped += 10;
        await wait(60);
      }
      const first = page.drawnPeople();
      const time = window.tinyTown.clockShown();
      await wait(2500);
      const second = page.drawnPeople();
      const before = new Map(first.map(walker => [walker.id, walker]));
      let moved = 0;
      for (const walker of second) {
        const earlier = before.get(walker.id);
        if (earlier && Math.hypot(earlier.x - walker.x, earlier.y - walker.y) > 0.5) moved++;
      }
      return JSON.stringify({ skipped, time, walkersFirst: first.length, walkersSecond: second.length, moved,
                              trucks: page.drawnTrucks().length, walker: second[0] ? second[0].id : null });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Opens the card of a person walking (or anyone with stops today) and reads its stops table.
async function checkPersonStops(client, personId) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const town = page.app.town;
      let person = town.byId[${JSON.stringify(personId)}];
      if (!person) {
        const withStops = Object.keys(town.traffic.stops);
        person = town.byId[withStops[0]];
      }
      page.app.inspectorTabs.person = 'today';
      page.selectNode(person);
      await new Promise(resolve => setTimeout(resolve, 400));
      const rows = [...document.querySelectorAll('#card table.stops tr')].map(row => row.textContent.trim());
      const title = document.querySelector('#card .card-body h2')?.textContent;
      page.selectNode(null);
      return JSON.stringify({ name: person.name, title, rows });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Moves the street to 23:50, reads the top bar's day and time, moves it on 20 minutes past midnight and reads them
// again after a frame: the day should go up by one, and the day shown should be the street clock's day + 1.
async function watchDays(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const town = page.app.town;
      const toLateEvening = (23 * 60 + 50) - (town.street.minute % 1440);
      page.skipStreet(toLateEvening > 0 ? toLateEvening : toLateEvening + 1440);
      await wait(300);
      const shownBefore = window.tinyTown.clockShown();
      const dayBefore = Math.floor(town.street.minute / 1440);
      page.skipStreet(20);
      await wait(300);
      const shownAfter = window.tinyTown.clockShown();
      const dayAfter = Math.floor(town.street.minute / 1440);
      return JSON.stringify({ shownBefore, shownAfter, dayBefore, dayAfter });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Shows every page tab in turn and lists any visible text, tooltip or label (the debug tool aside) that says "round",
// "check-in" or "wellbeing" (stage 3f: the page says clock time and "happiness").
async function findRound(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const found = [];
      for (const view of ['map', 'graph', 'budget', 'work', 'business', 'goods', 'town', 'map']) {
        page.showView(view);
        await wait(300);
        const debug = document.querySelector('#fly-debug');
        for (const element of document.querySelectorAll('body *')) {
          if (debug.contains(element) || element.closest('[hidden]') || element.tagName === 'SCRIPT' || element.tagName === 'STYLE') continue;
          const own = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join(' ');
          const texts = [own, element.getAttribute('title') || '', element.getAttribute('aria-label') || ''];
          for (const text of texts) {
            if (/\\bround|check-in|wellbeing/i.test(text) && !found.includes(text.trim().slice(0, 160))) found.push(text.trim().slice(0, 160));
          }
        }
      }
      return JSON.stringify(found);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Looks for the screens that were removed in stage 3: a "How it works" tab, the price board and the shocks tool. Lists
// any it finds.
async function findRemovedScreens(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const found = [];
      const views = [...document.querySelectorAll('#fly-menu button')].map(button => button.textContent.trim());
      if (views.some(label => /how it works|price board|numbers/i.test(label))) found.push('menu: ' + views.join(', '));
      if (document.querySelector('.topbar, .tabs, .palette, .map-legend, .news-strip')) found.push('the top bar, tabs, side palette, legend or news strip');
      if (document.querySelector('#view-how, #view-prices, #world, canvas.spark')) found.push('the price board or How it works');
      const tools = [...document.querySelectorAll('#bar button')].map(tool => tool.textContent.trim());
      if (tools.some(label => /shock/i.test(label)) || document.querySelector('#fly-shocks, .shock')) found.push('the shocks tool');
      const towns = [...document.querySelectorAll('#town option')].map(option => option.value);
      if (!towns.length) found.push('no towns in the picker');
      return JSON.stringify({ found, views, tools, towns });
    })()`,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Shows the Economy graph and the History and prices page in turn and reads what each draws: the graph's canvas
// size, and the page's chart, news and price rows (and whether its text shows
// "undefined" or "NaN"). Then opens the debug tool and its "All the numbers" and checks they draw too.
async function checkTabs(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      document.querySelector('#fly-menu [data-view="graph"]').click();
      await wait(500);
      const graph = document.querySelector('#graph');
      const graphShown = !document.querySelector('#view-graph').hidden && graph.width > 100 && graph.height > 100;
      document.querySelector('#fly-menu [data-view="town"]').click();
      await wait(600);
      const townPage = document.querySelector('#view-town');
      const townText = townPage.textContent;
      const town = {
        shown: !townPage.hidden,
        chartWidth: document.querySelector('#chart').width,
        news: document.querySelectorAll('#log li').length,
        priceRows: document.querySelectorAll('#town-prices tr').length - 1,
        noneSold: townText.includes('none sold'),
        bad: /undefined|NaN/.test(townText),
      };
      // its close button goes back to the map, and the bar is there throughout
      const barOnPage = document.querySelector('#bar').getBoundingClientRect().bottom === window.innerHeight;
      document.querySelector('#view-town .page-close').click();
      const closed = page.app.view === 'map' && townPage.hidden && barOnPage;
      await wait(300);
      window.tinyTown.openTool('fly-debug');
      await wait(300);
      const numbers = document.querySelector('#debug-numbers');
      numbers.open = true;
      await wait(300);
      const debug = document.querySelector('#fly-debug');
      const debugText = debug.textContent;
      const tools = {
        open: !debug.hidden,
        openBusiness: document.querySelectorAll('#open-kind option').length,
        buildHomes: document.querySelectorAll('#build-type option').length,
        worldEvents: Boolean(document.querySelector('#fly-debug #a-crash') && document.querySelector('#fly-debug #a-energy')),
        numbersLength: document.querySelector('#settings-body').innerHTML.length,
        bad: /undefined|NaN/.test(debugText),
      };
      numbers.open = false;
      window.tinyTown.closeFlyout();
      return JSON.stringify({ graphShown, town, tools, closed });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The Economy graph's own layout and view (stage 3b): on the graph tab, waits for the layout to settle and reads its
// report (page-hooks.js graphReport): the canvas has something drawn on it, no two nodes' boxes are closer than the
// layout's minimum gap, and framing puts every node inside the canvas. Then the wheel over the graph zooms it in (the
// scale goes up and it stops framing), Fit frames everything again, and clicking a business on the graph selects it
// and opens its card.
async function checkGraph(client) {
  const evaluate = async function (expression) {
    const read = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return JSON.parse(read.result.value);
  };
  const report = () => evaluate(`JSON.stringify(window.tinyTown.graphReport())`);
  await evaluate(`(async () => { window.tinyTown.showView('graph'); return 'null'; })()`);
  let settled = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    await sleep(250);
    settled = await report();
    if (settled.settled && settled.framing) break;
  }
  await sleep(800);
  const framed = await report();
  const drawn = await evaluate(`(() => {
    const canvas = document.querySelector('#graph');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    for (let index = 3; index < pixels.length; index += 4 * 7) {
      if (pixels[index] > 0) painted++;
    }
    return JSON.stringify(painted);
  })()`);
  const box = await evaluate(`JSON.stringify(document.querySelector('#graph').getBoundingClientRect())`);
  const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  for (let turn = 0; turn < 3; turn++) {
    await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: middle.x, y: middle.y, deltaX: 0, deltaY: -120 });
    await sleep(60);
  }
  await sleep(200);
  const zoomed = await report();
  await evaluate(`(() => { document.querySelector('#graph-fit').click(); return 'null'; })()`);
  await sleep(1500);
  const refit = await report();
  // click the first business's centre on the graph, as a mouse would
  const target = await evaluate(`(() => {
    const town = window.tinyTown.app.town;
    const report = window.tinyTown.graphReport();
    const box = document.querySelector('#graph').getBoundingClientRect();
    const places = new Map(report.places.map(place => [place[0], place]));
    const firm = town.nodes.find(node => node.kind === 'firm' && !node.gone && places.has(node.id));
    const place = places.get(firm.id);
    return JSON.stringify({ id: firm.id, name: firm.name, x: box.left + report.x + place[1] * report.scale, y: box.top + report.y + place[2] * report.scale });
  })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', { type, x: target.x, y: target.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  }
  await sleep(400);
  const clicked = await evaluate(`JSON.stringify({ selected: window.tinyTown.app.selected && window.tinyTown.app.selected.id,
    open: !document.querySelector('#card').hidden, title: document.querySelector('#card .card-body h2')?.textContent || '' })`);
  await evaluate(`(() => { window.tinyTown.selectNode(null); window.tinyTown.showView('map'); return 'null'; })()`);
  await sleep(300);
  /**
   * The report without its list of places, for printing.
   *
   * @param {object} read - a report
   * @returns {object} the same without places
   */
  function brief(read) {
    const { places, ...rest } = read;
    return rest;
  }
  return { framed: brief(framed), drawn, zoomed: brief(zoomed), refit: brief(refit), target, clicked };
}

// Presses the left button on one tile, drags to another and lets go, as a mouse would.
async function dragTiles(client, from, to) {
  const read = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify([window.tinyTown.tileClientPoint(${from.x}, ${from.y}), window.tinyTown.tileClientPoint(${to.x}, ${to.y})])`,
    returnByValue: true,
  });
  const [start, end] = JSON.parse(read.result.value);
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x, y: start.y, button: 'none', buttons: 0 });
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: start.x, y: start.y, button: 'left', buttons: 1, clickCount: 1 });
  const steps = 4;
  for (let step = 1; step <= steps; step++) {
    const x = start.x + (end.x - start.x) * step / steps;
    const y = start.y + (end.y - start.y) * step / steps;
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
  }
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: end.x, y: end.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(150);
}

// Starts the empty town, finds a place beside the road out that the map shows (not under a flyout), and returns the
// tiles to use: a short road running south from the road out, and a rectangle to zone beside it.
async function startEmptyTown(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.showView('map');
      page.newGame('empty');
      await wait(400);
      page.setSpeed(1);
      page.zoomBy(2);
      await wait(200);
      window.tinyTown.startProject();
      await wait(300);
      const map = page.app.town.map;
      const canvas = document.querySelector('#map');
      const shows = (x, y) => {
        const point = page.tileClientPoint(x, y);
        return document.elementFromPoint(point.x, point.y) === canvas;
      };
      let found = null;
      const roadY = map.outside.y;
      for (let x = map.centre.x; x < map.outside.x - 6 && !found; x++) {
        if (map.tiles[roadY * map.width + x] !== 1) continue;
        let clear = true;
        for (let dy = 1; dy <= 4; dy++) {
          for (let dx = 0; dx <= 3; dx++) {
            const index = (roadY + dy) * map.width + x + dx;
            if (map.tiles[index] !== 0 || !shows(x + dx, roadY + dy)) clear = false;
          }
        }
        if (clear) found = { x, y: roadY };
      }
      window.tinyTown.leaveProject();
      await wait(200);
      return JSON.stringify({ town: document.querySelector('#town').value, found, fund: page.app.town.byId.town.cash });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// A project on the empty town (stage 5c): with nothing open the map takes the whole page but for the bar; choosing the Road
// tool starts a project (the clock stops), three tiles of road are drafted south of the road out with the mouse, its panel
// gives the cost; Set aside lets the town run and keeps it, and the tool brings it back; undo and redo; a name typed in;
// then Build lays the road, takes the cost from the fund, keeps the project by its name and lets the clock run again.
async function checkBuildMode(client, place) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return JSON.parse(result.result.value);
  };
  const before = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const canvas = document.querySelector('#map').getBoundingClientRect();
    const bar = document.querySelector('#bar').getBoundingClientRect();
    const mapFills = canvas.top === 0 && canvas.left === 0 && canvas.width === window.innerWidth &&
      Math.abs(canvas.bottom - bar.top) < 1 && bar.bottom === window.innerHeight;
    const covering = [...document.querySelectorAll('#workspace > :not(#stage)')].filter(each => each.offsetHeight > 0 && each.id !== 'build-trays').map(each => each.id);
    const toolOnEntry = page.currentTool();
    const pausedOnEntry = page.app.buildMode;
    document.querySelector('[data-build-category="roads"]').click();
    const pausedByTray = page.app.buildMode;
    document.querySelector('[data-build-tool="road"]').click();
    await wait(100);
    return JSON.stringify({ minute: page.app.town.street.minute, fund: page.app.town.byId.town.cash, mapFills, covering,
                            buildMode: page.app.buildMode, panel: !document.querySelector('#project').hidden,
                            pausedOnEntry, pausedByTray, toolOnEntry, toolAfter: page.currentTool(),
                            name: document.querySelector('#project-name').value });
  })()`);
  const x = place.x;
  const firstY = place.y + 1;
  const lastY = place.y + 3;
  await dragTiles(client, { x, y: firstY }, { x, y: lastY });
  const drafted = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const bill = page.currentBill();
    const text = document.querySelector('#build-bill').textContent;
    const items = page.currentDraft().items.length;
    document.querySelector('#build-undo').click();
    await wait(100);
    const afterUndo = page.currentDraft().items.length;
    document.querySelector('#build-redo').click();
    await wait(100);
    const afterRedo = page.currentDraft().items.length;
    await wait(1500);
    return JSON.stringify({ items, afterUndo, afterRedo, total: bill.total, rows: bill.rows, canCommit: bill.canCommit,
                            hasRow: text.includes('Road, 3 tiles') && text.includes('$300'), bad: /undefined|NaN/.test(text),
                            text: text.slice(0, 300), minute: page.app.town.street.minute,
                            commitEnabled: !document.querySelector('#build-commit').disabled });
  })()`);
  const aside = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    document.querySelector('#build-aside').click();
    await wait(1500);
    const result = { running: !page.app.buildMode && page.app.town.street.minute > ${before.minute},
                     hidden: document.querySelector('#project').hidden, kept: page.currentDraft().items.length };
    document.querySelector('[data-build-tool="road"]').click();
    await wait(100);
    result.back = page.app.buildMode && page.currentDraft().items.length;
    const name = document.querySelector('#project-name');
    name.value = 'Mill Lane';
    name.dispatchEvent(new Event('input'));
    return JSON.stringify(result);
  })()`);
  const built = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const fundBefore = town.byId.town.cash;
    const minute = town.street.minute;
    document.querySelector('#build-commit').click();
    const fundAfter = town.byId.town.cash;
    const map = town.map;
    const roads = [];
    for (let y = ${firstY}; y <= ${lastY}; y++) roads.push(map.tiles[y * map.width + ${x}] === 1);
    const itemsAfter = page.currentDraft().items.length;
    await wait(1500);
    const kept = town.projects && town.projects[town.projects.length - 1];
    return JSON.stringify({ roads, fall: fundBefore - fundAfter, itemsAfter, minuteInBuild: minute, kept,
                            minuteAfterLeaving: town.street.minute, buildMode: page.app.buildMode,
                            notice: document.querySelector('#notice').textContent,
                            panel: !document.querySelector('#project').hidden });
  })()`);
  return { before, drafted, aside, built };
}

// The zone tools (stage 5c: live, with the town running): open the Zones tray and choose commercial, drag a rectangle
// beside the new road, and read the tiles' zones back; then paint low density over it, which leaves the zones, shows in the
// Zones overlay's key and says what it does; take the conditions off again; and drop the tool.
async function checkZoneTool(client, place) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return JSON.parse(result.result.value);
  };
  const before = await evaluate(`(async () => {
    const page = window.tinyTown;
    document.querySelector('[data-build-category="zones"]').click();
    document.querySelector('[data-build-tool="commercial"]').click();
    await new Promise(resolve => setTimeout(resolve, 200));
    return JSON.stringify({ paused: page.app.buildMode, panel: !document.querySelector('#project').hidden,
                            fund: page.app.town.byId.town.cash, trayOpen: !document.querySelector('[data-build-tray="zones"]').hidden });
  })()`);
  const from = { x: place.x + 1, y: place.y + 1 };
  const to = { x: place.x + 3, y: place.y + 3 };
  await dragTiles(client, from, to);
  const zoned = await evaluate(`(() => {
    const page = window.tinyTown;
    const map = page.app.town.map;
    const zones = [];
    for (let y = ${from.y}; y <= ${to.y}; y++) {
      for (let x = ${from.x}; x <= ${to.x}; x++) zones.push(page.zoneAt(map, x, y));
    }
    const result = { zones, outside: page.zoneAt(map, ${to.x + 1}, ${to.y}), fund: page.app.town.byId.town.cash };
    document.querySelector('[data-build-tool="condition:lowDensity"]').click();
    return JSON.stringify(result);
  })()`);
  await dragTiles(client, from, to);
  const conditioned = await evaluate(`(async () => {
    const page = window.tinyTown;
    const map = page.app.town.map;
    const result = { painted: page.conditionsAt(map, ${from.x}, ${from.y}).join(), stillZoned: page.zoneAt(map, ${from.x}, ${from.y}),
                     hint: document.querySelector('#build-hint').textContent };
    page.chooseOverlay('zones');
    await new Promise(resolve => setTimeout(resolve, 100));
    result.key = document.querySelector('#overlay-key').textContent;
    page.chooseOverlay('none');
    document.querySelector('[data-build-tool="clearConditions"]').click();
    return JSON.stringify(result);
  })()`);
  await dragTiles(client, from, to);
  const cleared = await evaluate(`(() => {
    const page = window.tinyTown;
    const result = { painted: page.conditionsAt(page.app.town.map, ${from.x}, ${from.y}).join(), stillPaused: page.app.buildMode };
    page.leaveProject();
    result.tool = page.currentTool();
    return JSON.stringify(result);
  })()`);
  return { before, zoned, conditioned, cleared };
}

// Zoned land with no road near enough (stage 3b): with the zone tool open, paints a 3 × 4 block residential 17 tiles
// north of the road out (houses and flats reach 3 tiles from a road, so none of it can be built on) and reads the zone
// tool's warning; then lays a road up beside it from the road out, which should clear the warning.
async function checkNoRoadWarning(client, place) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const town = page.app.town;
      const roadY = town.map.outside.y;
      const x = ${place.x};
      document.querySelector('[data-build-tool="residential"]').click();
      page.paintZone(town.map, x + 1, roadY - 20, 3, 4, 'residential');
      await wait(400);
      const warning = document.querySelector('#build-hint');
      const said = () => warning.querySelector('.bad');
      const before = { shown: Boolean(said()), text: said() ? said().textContent : '' };
      for (let y = roadY - 1; y >= roadY - 20; y--) page.buildRoad(town, x, y);
      await wait(600);
      const after = { shown: Boolean(said()), text: said() ? said().textContent : '' };
      window.tinyTown.leaveProject();
      await wait(200);
      return JSON.stringify({ before, after });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The zone tool's ghost and Show me (stage 3e), on the empty town: a 10×2 commercial strip above the road out, on clear
// land with no commercial zone near it, "fits a café" with the ghost inside the strip; a 10×1 strip is "too small for
// anything yet"; and Show me outlines the place it is given.
async function checkZoneGhost(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const map = page.app.town.map;
      const roadY = map.outside.y;
      const commercial = 2;
      let spot = null;
      for (let x = 4; x < map.width - 16 && !spot; x++) {
        let clear = true;
        for (let dx = 0; dx < 10 && clear; dx++) {
          if (map.tiles[roadY * map.width + x + dx] !== 1) clear = false;
          for (let dy = 1; dy <= 2; dy++) {
            const index = (roadY - dy) * map.width + x + dx;
            if (map.tiles[index] !== 0 || map.buildingIds[index] !== null) clear = false;
          }
        }
        for (let y = roadY - 6; y <= roadY + 3 && clear; y++) {
          for (let dx = -4; dx < 14; dx++) {
            if (map.zones[y * map.width + x + dx] === commercial) clear = false;
          }
        }
        if (clear) spot = { x, y: roadY - 2 };
      }
      if (!spot) return JSON.stringify({ spot });
      const wide = page.zoneGhost({ x: spot.x, y: spot.y, w: 10, h: 2, zone: 'commercial' });
      const thin = page.zoneGhost({ x: spot.x, y: spot.y + 1, w: 10, h: 1, zone: 'commercial' });
      const inside = Boolean(wide && wide.lot && wide.lot.x >= spot.x && wide.lot.x + wide.lot.w <= spot.x + 10 &&
        wide.lot.y >= spot.y && wide.lot.y + wide.lot.h <= spot.y + 2);
      const place = { x: spot.x, y: spot.y, w: 2, h: 2 };
      page.showPlace(place);
      const shown = page.shownPlace();
      return JSON.stringify({ spot, wide: wide && wide.text, inside, thin: thin && thin.text,
        shown: Boolean(shown && shown.x === place.x && shown.y === place.y) });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The first number in a text, or null.
function firstNumber(text) {
  const match = /(\d+)/.exec(text || '');
  return match ? Number(match[1]) : null;
}

// Saying why and the price trends (stage 3b), on a test town: each open business's Overview starts with its status
// pill (stage 3f: its main cause, or "Running well"; no "undefined" or "NaN"), shows about six big numbers (4 to 8
// tiles), and says nothing about "yesterday" (now first); stage 3h: its "last hour" tile changes from one street hour to
// the next somewhere in town, and its bars are titled "… last 12 hours"; then the street skips on until the town has
// kept a few days of prices, and every row of the Town tab's price table has a trend line.
async function checkWhyAndTrends(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.showView('map');
      const town = page.app.town;
      const firms = town.nodes.filter(node => node.kind === 'firm' && node.open && !node.gone).slice(0, 6);
      const why = [];
      for (const firm of firms) {
        page.app.inspectorTabs.business = 'overview';
        page.selectNode(firm);
        await wait(250);
        const panel = document.querySelector('#card .card-panel');
        const first = panel && panel.firstElementChild;
        const text = first ? first.textContent : '';
        const whole = panel ? panel.textContent : '';
        const bigNumbers = panel ? panel.querySelectorAll('.tiles .tile').length : 0;
        // each working line (stage 5c): its recipe, what it made today, and one thing holding it back
        const working = panel ? [...panel.querySelectorAll('.wline')] : [];
        const drawn = working.filter(line => line.querySelector('.recipe-line .worker') && line.querySelector('.rout-line')
          && /today/.test(line.querySelector('.wmade').textContent) && line.querySelectorAll('.held').length === 1);
        const lines = { of: firm.lines.length, drawn: drawn.length, held: drawn.map(line => line.querySelector('.held').textContent) };
        why.push({ name: firm.name, first: Boolean(first && first.classList.contains('pill')), text, bigNumbers, lines,
                   yesterday: /yesterday/i.test(whole),
                   bad: /undefined|NaN/.test(whole) || text.trim().length < 5 });
      }
      // an input in a working line's recipe opens the goods map at that good
      let recipeClick = null;
      for (const firm of town.nodes.filter(node => node.kind === 'firm' && node.open && !node.gone)) {
        page.app.inspectorTabs.business = 'overview';
        page.selectNode(firm);
        await wait(250);
        const input = document.querySelector('#card .wline [data-good]');
        if (!input) continue;
        const good = input.dataset.good;
        input.click();
        await wait(250);
        recipeClick = { good, shown: !document.querySelector('#view-goods').hidden, chosen: document.querySelector('.gm-card[aria-pressed="true"]')?.dataset.good };
        document.querySelector('.gm-card[data-good="' + good + '"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        page.showView('map');
        break;
      }
      page.selectNode(null);
      // "last hour" on the cards (stage 3h): read each business's tile, skip a street hour, read again
      const lastHourTexts = async function () {
        const texts = [];
        for (const firm of firms) {
          if (firm.gone || !firm.open) continue;
          page.app.inspectorTabs.business = 'overview';
          page.selectNode(firm);
          await wait(250);
          const tile = [...document.querySelectorAll('#card .card-panel .tile')]
            .find(element => /sold in the last hour/.test(element.textContent));
          texts.push(tile ? tile.textContent : '');
          page.selectNode(null);
        }
        return texts;
      };
      let lastHourChanged = false;
      let lastHourShown = 0;
      let barsTitle = '';
      for (let hour = 0; hour < 6 && !lastHourChanged; hour++) {
        const before = await lastHourTexts();
        page.skipStreet(60);
        await wait(300);
        const after = await lastHourTexts();
        lastHourShown = after.filter(Boolean).length;
        lastHourChanged = after.some((text, index) => text && before[index] && text !== before[index]);
      }
      if (firms.length) {
        page.selectNode(firms[0]);
        await wait(250);
        const title = document.querySelector('#card .card-panel .bars-title');
        barsTitle = title ? title.textContent : '';
        page.selectNode(null);
      }
      // skip the street on a day at a time (with traffic) until the town has kept a few days of prices
      for (let tries = 0; tries < 6 && (page.app.town.priceDays || []).length < 4; tries++) {
        page.skipStreet(1440);
        await wait(50);
      }
      page.showView('town');
      await wait(600);
      const rows = [...document.querySelectorAll('#town-prices tr')].slice(1);
      // a row for something first sold today, with no import or export price, has nothing to draw yet: "new today"
      const withTrend = rows.filter(row => row.querySelector('td.trend svg.spark, td.trend.new')).length;
      const changes = rows.map(row => row.querySelector('td.change')).filter(Boolean).map(cell => cell.textContent);
      const text = document.querySelector('#town-prices').textContent;
      page.showView('map');
      return JSON.stringify({ recipeClick, why, days: (page.app.town.priceDays || []).length, rows: rows.length, withTrend,
                              changes: changes.slice(0, 4), bad: /undefined|NaN/.test(text), lastHourChanged,
                              lastHourShown, barsTitle });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The Finances tab, numbers first (stage 3j), on the test town: for each open business (up to 6), the top row of big
// numbers has money left, profit a day and profit yesterday, and never "reserve kept"; at most 1 + 2 grey paragraphs a
// line (FINANCES_GREY_MOST for a one-line business: who it pays, and each line's price line); and a business made to
// lose money says why in a line with figures ("Losing $13 a day: ... costs $N a day for $M of sales"). With SMOKE_SHOTS
// set, saves that struggling business's Finances in light and dark.
async function checkFinances(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const town = page.app.town;
      const firms = town.nodes.filter(node => node.kind === 'firm' && node.open && !node.gone && node.owner !== 'town').slice(0, 6);
      const cards = [];
      page.app.inspectorTabs.business = 'finances';
      for (const firm of firms) {
        page.selectNode(null);
        page.selectNode(firm);
        await wait(250);
        const panel = document.querySelector('#card .card-panel');
        const top = panel ? panel.querySelector('.tiles') : null;
        const topText = top ? top.textContent : '';
        cards.push({ name: firm.name, lines: firm.lines.length,
                     grey: panel ? panel.querySelectorAll('p.facts').length : -1,
                     bigNumbers: /money left/.test(topText) && /profit a day/.test(topText) && /profit yesterday/.test(topText),
                     reserveOnTop: /reserve/i.test(topText),
                     bad: !panel || /undefined|NaN/.test(panel.textContent) });
      }
      // a struggling one: losing money on its averages, open long enough to count (the clock stopped, so that no
      // review works its average out again before the card is read)
      const playing = page.app.playing;
      page.app.playing = false;
      const grocery = town.nodes.find(node => node.kind === 'firm' && node.open && !node.gone && node.type === 'grocery') || firms[0];
      grocery.profitEMA = -13;
      grocery.days = Math.max(grocery.days || 0, 40);
      page.selectNode(null);
      page.selectNode(grocery);
      await wait(250);
      const why = [...document.querySelectorAll('#card .card-panel .status.why')].map(line => line.textContent);
      page.app.playing = playing;
      return JSON.stringify({ cards, why, struggling: grocery.id });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  const result = JSON.parse(read.result.value);
  await saveShotBothThemes(client, 'finances-struggling');
  await client.send('Runtime.evaluate', {
    expression: "window.tinyTown.app.inspectorTabs.business = 'overview'; window.tinyTown.selectNode(null)",
  });
  return result;
}

// Counts that say what they count (stage 3e), on a test town with the clock stopped: for each open one-line business
// with staff (up to 6), the Overview's staff tile and the Workers + Visitors tab's staff count show the same text, as
// staff / jobs wanted (crew cap) like "1/1 (3 max)". With SMOKE_SHOTS set, saves the first card's Overview there.
async function checkStaffText(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.showView('map');
      const wasPlaying = page.app.playing;
      if (wasPlaying) document.querySelector('#play').click();
      const town = page.app.town;
      const firms = town.nodes.filter(function (node) {
        return node.kind === 'firm' && node.open && !node.gone && node.lines.length === 1
          && town.nodes.some(person => person.job === node.lines[0].id);
      }).slice(0, 6);
      const cards = [];
      for (const firm of firms) {
        page.app.inspectorTabs.business = 'overview';
        page.selectNode(firm);
        await wait(250);
        const tile = [...document.querySelectorAll('#card .card-panel .tile')]
          .find(element => element.querySelector('span') && element.querySelector('span').textContent === 'staff');
        const overview = tile ? tile.querySelector('b').textContent : '';
        page.app.inspectorTabs.business = 'people';
        page.selectNode(null);
        page.selectNode(firm);
        await wait(250);
        const count = document.querySelector('#card .card-panel .staff > b');
        const workers = count ? count.textContent : '';
        cards.push({ name: firm.name, overview, workers });
      }
      page.app.inspectorTabs.business = 'overview';
      page.selectNode(null);
      if (firms.length) {
        page.selectNode(firms[0]);
        await wait(250);
      }
      return JSON.stringify({ cards, wasPlaying });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  const { cards, wasPlaying } = JSON.parse(read.result.value);
  await saveShot(client, 'staff-overview');
  await client.send('Runtime.evaluate', {
    expression: `(() => {
      window.tinyTown.selectNode(null);
      if (${wasPlaying}) document.querySelector('#play').click();
    })()`,
  });
  const shape = /^\d+\/\d+( \(\d+ max\))?( · (hiring \d+|\d+ leaving))?$/;
  const same = cards.filter(card => card.overview === card.workers && shape.test(card.overview));
  return { cards, same: same.length, sample: cards.length ? cards[0].overview : '' };
}

// The town builds by itself: farmland and homes zoned beside the road just built on the empty town, then the street
// skips on an hour at a time (at most two days) until the first building goes up.
async function checkGrowth(client, place) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const town = page.app.town;
      page.paintZone(town.map, ${place.x + 1}, 61, 13, 13, 'agricultural');
      page.paintZone(town.map, ${place.x + 1}, 47, 12, 13, 'residential');
      let standing = [];
      for (let tries = 0; tries < 48 && !standing.length; tries++) {
        page.skipStreet(60);
        await wait(20);
        standing = page.app.town.nodes.filter(node => (node.kind === 'firm' || node.kind === 'residence') && !node.gone);
      }
      // when the first building went up, on the clock (the street skipped an hour at a time)
      const minute = page.app.town.street.minute;
      const when = 'day ' + (Math.floor(minute / 1440) + 1) + ', ' + String(Math.floor((minute % 1440) / 60)).padStart(2, '0') + ':00';
      return JSON.stringify({ count: standing.length, first: standing.length ? standing[0].name : null, when });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// A building going up (stage 3b): a fresh empty town at 3×, farmland and homes zoned beside the road out. The town
// looks at what to build every street hour (20 real seconds at 3×), so within 75 real seconds a building should show
// as a building site (the page's constructionSites), and its card should say when it was built.
async function checkConstructionSite(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.showView('map');
      page.newGame('empty');
      await wait(400);
      if (!page.app.playing) document.querySelector('#play').click();
      const town = page.app.town;
      const before = page.constructionSites().length;
      page.paintZone(town.map, 66, 61, 12, 12, 'agricultural');
      page.paintZone(town.map, 66, 55, 12, 5, 'residential');
      document.querySelector('.speeds button[data-speed="3"]').click();
      const started = performance.now();
      let sites = [];
      while (!sites.length && performance.now() - started < 75000) {
        await wait(250);
        sites = page.constructionSites();
      }
      const seconds = Math.round((performance.now() - started) / 100) / 10;
      let built = '';
      if (sites.length) {
        page.selectNode(town.byId[sites[0].id]);
        await wait(300);
        built = document.querySelector('#card .card-body .sub.built')?.textContent || '';
        page.selectNode(null);
      }
      document.querySelector('.speeds button[data-speed="1"]').click();
      return JSON.stringify({ before, sites: sites.length, first: sites[0] ? sites[0].name : null, seconds, built });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The Budget page (stage 5c): opened from the bar's "town fund", it is a full page over the map with the bar under it. It
// shows the fund, the net a day as the engine works it out, and why; moving the tax slider shows what it would do (the tax,
// the fund's net and its course) with nothing set; letting go sets it; "Balance the budget" brings the net to 0 or a little
// over; the levers of stage 8 show locked; and the bar's button closes it again.
async function checkBudget(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const town = page.app.town;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const text = selector => document.querySelector(selector).textContent;
      const wasPlaying = page.app.playing;
      if (wasPlaying) document.querySelector('#play').click();
      document.querySelector('#s-fund-box').click();
      await wait(400);
      const view = document.querySelector('#view-budget');
      const box = view.getBoundingClientRect();
      const result = { open: !view.hidden, full: box.width === window.innerWidth && Math.abs(box.bottom - document.querySelector('#bar').getBoundingClientRect().top) < 1,
                       rate: document.querySelector('#lever-tax').value, net: page.budgetNow(town).net,
                       head: text('#budget-head'), out: text('#budget-flows'), locked: document.querySelectorAll('.locked li').length };
      const slider = document.querySelector('#lever-tax');
      const courseBefore = document.querySelector('#budget-course .ahead').getAttribute('d');
      slider.value = '0.4';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      result.preview = text('#lever-effect-tax');
      result.previewRate = town.treasury.taxRatePerDay;
      result.courseMoved = document.querySelector('#budget-course .ahead').getAttribute('d') !== courseBefore;
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      result.setRate = town.treasury.taxRatePerDay;
      page.setTaxRate(town, 0);
      await wait(400);
      const balance = document.querySelector('[data-balance="tax"]');
      if (balance) balance.click();
      result.balanced = page.budgetNow(town).net;
      result.taxed = page.budgetNow(town).tax.base.value;
      page.setTaxRate(town, page.settings.treasury.taxRatePerDay);
      result.bad = /undefined|NaN/.test(text('#budget-body'));
      document.querySelector('#s-fund-box').click();
      await wait(200);
      result.closed = view.hidden && page.app.view === 'map';
      if (wasPlaying) document.querySelector('#play').click();
      return JSON.stringify(result);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Starts a new game on a starting town at once (the page's newGame helper, which doesn't ask), and waits a moment.
// Stage 3c on the empty town, after checkGrowth (homes and farmland zoned, no transformer yet): a settler's home whose
// household went without power shows the "power short" status disc (stage 3f); then a transformer drafted in a project
// with the mouse bills $500 ("Transformer" on the bill, without "undefined" or "NaN"), is built for $500, draws on the
// map, and a click on it opens its card (without "undefined" or "NaN"); and the day after, the town's share of power
// is above 0.
async function checkTransformer(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const click = async point => {
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0 });
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(200);
  };
  // 1. a settler's home with the "power short" disc (no transformer: the town's share of power is 0)
  const before = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    page.showView('map');
    page.selectNode(null);
    if (!page.app.playing) document.querySelector('#play').click();
    // a household that went short of power (stage 3i: its count of what it asked for and got, today and yesterday)
    const shortOfPower = () => town.nodes.filter(function (node) {
      const tally = node.kind === 'household' && !node.gone && node.home && node.gridTally && node.gridTally.power;
      return tally && tally.today.short + tally.yesterday.short > 0.02 * (tally.today.asked + tally.yesterday.asked);
    });
    // the best satisfaction of any power grid in its last hour (0 before there is any power)
    const powerShare = () => Math.max(0, ...page.gridReport(town).filter(entry => entry.good === 'power' && entry.lastHour)
      .map(entry => entry.lastHour.s));
    // the street skips on an hour at a time (at most two days) until a settler's household has gone without power
    for (let tries = 0; tries < 48 && !shortOfPower().length; tries++) {
      page.skipStreet(60);
      await wait(20);
    }
    if (page.app.playing) document.querySelector('#play').click();
    page.frameVillage();
    await wait(500);
    const homes = shortOfPower().map(household => household.home);
    const discs = page.drawnStatus().filter(disc => homes.includes(disc.id));
    // a grid with homes on it and no supply is never silent (stage 3f): a standing alert names it, with Show me; and a
    // water network with homes and no water works too (stage 3i), whose Show me opens the Water overlay on it
    const alerts = [...document.querySelectorAll('#alerts button[data-alert="grid"]')];
    const alert = alerts.map(button => button.textContent).filter(text => text.startsWith('⚡'));
    const waterButton = alerts.find(button => button.textContent.startsWith('💧'));
    const water = { alert: waterButton ? waterButton.textContent : '', key: waterButton ? waterButton.dataset.grid : null };
    if (waterButton) {
      waterButton.click();
      await wait(400);
      water.overlay = page.overlayGridShown();
      water.chips = page.drawnChips().map(chip => chip.text);
      water.keyText = document.querySelector('#overlay-key .grid-report')?.textContent || '';
      page.chooseOverlay('none');
    }
    return JSON.stringify({ transformers: town.nodes.filter(node => node.kind === 'civic' && !node.gone).length,
                            share: powerShare(), homes: homes.length,
                            withBadge: discs.filter(disc => disc.cause === 'powerShort').length,
                            alert: alert[0] || '', water });
  })()`);
  // 2. a free 2×2 lot beside the road out, shown on the screen beside the build flyout
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.tinyTown.startProject();
    await wait(300);
    document.querySelector('[data-build-tool="transformer"]').click();
    const map = page.app.town.map;
    const canvas = document.querySelector('#map');
    const free = (x, y) => {
      const point = page.tileClientPoint(x, y);
      // free of buildings and of farms' and logging camps' claimed land (stage 3g)
      return map.tiles[y * map.width + x] === 0 && map.buildingIds[y * map.width + x] === null
        && (!map.claims || map.claims[y * map.width + x] === null)
        && document.elementFromPoint(point.x, point.y) === canvas;
    };
    const roadY = map.outside.y;
    for (let x = map.centre.x; x < map.outside.x - 6; x++) {
      for (const top of [roadY + 1, roadY - 2]) {
        if (free(x, top) && free(x + 1, top) && free(x, top + 1) && free(x + 1, top + 1)) {
          return JSON.stringify({ x, y: top, point: page.tileClientPoint(x, top) });
        }
      }
    }
    return JSON.stringify(null);
  })()`);
  if (!spot || spot.error) {
    await evaluate(`(() => { window.tinyTown.leaveProject(); return 'null'; })()`);
    return { before, spot };
  }
  // 3. draft it with the mouse, read the bill, build it
  await click(spot.point);
  const drafted = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const bill = page.currentBill();
    const text = document.querySelector('#build-bill').textContent;
    const fundBefore = town.byId.town.cash;
    const items = page.currentDraft().items;
    document.querySelector('#build-commit').click();
    await wait(200);
    const built = town.nodes.filter(node => node.kind === 'civic' && !node.gone);
    window.tinyTown.leaveProject();
    await wait(600);
    return JSON.stringify({ items: items.map(item => item.kind), total: bill.total, canCommit: bill.canCommit,
                            hasRow: text.includes('Transformer') && text.includes('$500'), says: text.includes('10 kW'),
                            bad: /undefined|NaN/.test(text), text: text.slice(0, 300), fall: fundBefore - town.byId.town.cash,
                            built: built.map(node => ({ id: node.id, name: node.name })) });
  })()`);
  if (!drafted.built || drafted.built.length !== 1) {
    return { before, spot, drafted };
  }
  // 4. it draws, and a click on it opens its card
  const drawn = await evaluate(`JSON.stringify({ drawn: window.tinyTown.drawnCivic(),
                                                 point: window.tinyTown.tileClientPoint(${spot.x}, ${spot.y}) })`);
  await click(drawn.point);
  const card = await evaluate(`(() => {
    const body = document.querySelector('#card .card-body');
    const text = body ? body.textContent : '';
    const result = { open: !document.querySelector('#card').hidden, title: body?.querySelector('h2')?.textContent,
                     selected: window.tinyTown.app.selected?.id, bad: /undefined|NaN/.test(text), length: text.length };
    window.tinyTown.selectNode(null);
    return JSON.stringify(result);
  })()`);
  // 5. the day after, the town's share of power is above 0
  const after = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    // four check-ins a day
    const day = Math.floor(town.round / 4);
    if (!page.app.playing) document.querySelector('#play').click();
    for (let tries = 0; tries < 30 && Math.floor(town.round / 4) <= day; tries++) {
      page.skipStreet(60);
      await wait(20);
    }
    const share = Math.max(0, ...page.gridReport(town).filter(entry => entry.good === 'power' && entry.lastHour)
      .map(entry => entry.lastHour.s));
    return JSON.stringify({ dayBefore: day, dayAfter: Math.floor(town.round / 4), share,
                            capacity: town.nodes.filter(node => node.kind === 'civic' && !node.gone).length });
  })()`);
  return { before, spot, drafted, drawn: drawn.drawn, card, after };
}

// Saves a screenshot in the light theme and again in the dark (the page follows prefers-color-scheme), if SMOKE_SHOTS is
// set; the page is left in the light theme.
async function saveShotBothThemes(client, name) {
  if (!process.env.SMOKE_SHOTS) {
    return;
  }
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await sleep(500);
  await saveShot(client, name);
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(500);
  await saveShot(client, name + '-dark');
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await sleep(300);
}

// Saves a screenshot of the page to the folder in SMOKE_SHOTS, if it is set (for a person to look at; nothing is checked).
async function saveShot(client, name) {
  if (!process.env.SMOKE_SHOTS) {
    return;
  }
  const shot = await client.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(process.env.SMOKE_SHOTS, { recursive: true });
  fs.writeFileSync(path.join(process.env.SMOKE_SHOTS, name + '.png'), Buffer.from(shot.data, 'base64'));
}

// Stage 5, the Traffic tab (owner, 20 Dec 2026: a viewer of the town's own traffic only), on Riverside: the tab draws
// the town's own lanes (the same engine the map draws: as many lanes as engineOf(app.town) has), with no test network,
// demand picker, Play, Restart or Run an hour on it; the street is moved on to the morning until a vehicle stands still;
// that vehicle clicked with the mouse shows its sentence saying why in the panel (no "undefined" or "NaN"); and a
// junction of three or more roads, selected, lists its movements. The town's clock moves while the tab is open (it
// never steps traffic of its own). With SMOKE_SHOTS set, saves the tab in light and dark.
async function checkLab(client) {
  const evaluate = async function (expression) {
    const read = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return JSON.parse(read.result.value);
  };
  // from the start of the morning commute, a street minute at a time (at most a day) until a vehicle stands still
  const stoppedId = await evaluate(`(() => {
    const page = window.tinyTown;
    const minute = page.app.town.street.minute;
    page.skipStreet((7 * 60 - (minute % 1440) + 1440) % 1440);
    for (let step = 0; step < 1440; step++) {
      const engine = page.engineOf(page.app.town);
      // standing still now (not just setting off again)
      const found = engine.vehicles.find(each => each.stoppedSince !== null && each.speed < engine.config.junctions.stoppedSpeed);
      if (found) return JSON.stringify(found.id);
      page.skipStreet(1);
    }
    return JSON.stringify(null);
  })()`);
  await evaluate(`(() => { window.tinyTown.setSpeed(1); window.tinyTown.app.playing = false; window.tinyTown.showView('lab'); return 'null'; })()`);
  await sleep(500);
  const drawn = await evaluate(`(() => {
    const canvas = document.querySelector('#lab-canvas');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const first = pixels.slice(0, 4).join(',');
    let painted = 0;
    for (let index = 0; index < pixels.length; index += 4 * 11) {
      if (pixels.slice(index, index + 4).join(',') !== first) painted++;
    }
    return JSON.stringify(painted);
  })()`);
  const page = await evaluate(`(() => {
    const engine = window.trafficLab.traffic();
    const town = window.tinyTown.app.town;
    return JSON.stringify({
      sameEngine: engine === window.tinyTown.engineOf(town),
      lanes: engine.network.lanes.size,
      controls: [...document.querySelectorAll('#view-lab select, #view-lab button')].map(each => each.id || each.textContent.trim()).filter(Boolean),
      text: window.trafficLab.panelText(),
    });
  })()`);
  let target = null;
  if (stoppedId !== null) {
    target = await evaluate(`JSON.stringify(Object.assign({ id: ${stoppedId} }, window.trafficLab.screenPointOf(${stoppedId})))`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await client.send('Input.dispatchMouseEvent', { type, x: target.x, y: target.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    }
    await sleep(300);
  }
  const vehicle = await evaluate(`JSON.stringify({ selected: window.trafficLab.state.selected, why: document.querySelector('#lab-detail .why')?.textContent || '',
    text: window.trafficLab.panelText() })`);
  await saveShotBothThemes(client, 'traffic-tab');
  const junction = await evaluate(`(() => {
    const engine = window.trafficLab.traffic();
    let busiest = null;
    for (const each of engine.network.junctions.values()) {
      if (each.kind === 'junction' && (!busiest || each.connections.length > busiest.connections.length)) busiest = each;
    }
    window.trafficLab.select({ kind: 'junction', id: busiest.id });
    return JSON.stringify({ id: busiest.id, arms: busiest.arms.length, moves: document.querySelectorAll('#lab-detail [data-movement]').length,
      expected: busiest.connections.length, text: window.trafficLab.panelText() });
  })()`);
  // the town's clock runs the tab: a few seconds at 1× move the street on
  const before = await evaluate(`JSON.stringify(window.tinyTown.app.town.street.minute)`);
  await evaluate(`(() => { window.tinyTown.app.playing = true; return 'null'; })()`);
  await sleep(1500);
  const after = await evaluate(`JSON.stringify(window.tinyTown.app.town.street.minute)`);
  await evaluate(`(() => { window.tinyTown.showView('map'); return 'null'; })()`);
  return { drawn, page, stoppedId, target, vehicle, junction, clock: { before, after } };
}

// Stage 5 task 7, on Riverside (continued after the reload): the Traffic overlay draws the town's lanes and its key in
// km/h, with Last hour and Yesterday; a truck clicked on the map opens its card (its loads, or that it is going back,
// and the sentence saying why it goes the speed it does), and a car clicked opens its driver's card saying they are
// driving; in a project the Road type tool, dragged along three street tiles as one-way, drafts three road types
// billed at the one-way price, and the Junction tool, clicked on a junction of three or more roads with lights chosen,
// drafts a junction control billed at the lights' price with the upkeep after going up; built, the map draws its sign.
async function checkRoadTools(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const click = async function (point) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await client.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    }
    await sleep(250);
  };
  // a busy hour, paused, the village framed
  await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.showView('map');
    page.selectNode(null);
    // at least an hour and a half of streets (the lane speeds are sampled as the street runs, and a reload starts afresh)
    const minute = page.app.town.street.minute;
    let toMorning = (8 * 60 + 30 - (minute % 1440) + 1440) % 1440;
    if (toMorning < 90) toMorning += 1440;
    page.skipStreet(toMorning);
    if (page.app.playing) document.querySelector('#play').click();
    page.frameVillage();
    page.zoomBy(1.6);
    await wait(300);
    return 'null';
  })()`);
  const overlay = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.chooseOverlay('traffic');
    await wait(400);
    const key = document.querySelector('#overlay-key');
    const lastHour = { text: key.textContent, lanes: page.drawnTrafficLanes(), buttons: key.querySelectorAll('[data-traffic-when]').length };
    key.querySelector('[data-traffic-when="yesterday"]').click();
    await wait(300);
    const yesterday = { text: key.textContent };
    key.querySelector('[data-traffic-when="lastHour"]').click();
    await wait(200);
    return JSON.stringify({ lastHour, yesterday, bad: /undefined|NaN/.test(lastHour.text + yesterday.text) });
  })()`);
  await saveShotBothThemes(client, 'traffic-overlay');
  await evaluate(`(() => { window.tinyTown.chooseOverlay('none'); return 'null'; })()`);
  // a truck on the screen: move the street on a minute at a time (at most a day) until one is drawn
  const truckPoint = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const canvas = document.querySelector('#map');
    const town = page.app.town;
    for (let step = 0; step < 1440; step++) {
      const engine = page.engineOf(town);
      const anyTruck = engine.vehicles.some(each => town.traffic.trips[each.trip.id] && town.traffic.trips[each.trip.id].kind === 'truck');
      if (anyTruck) {
        await wait(60);
        const shown = page.drawnTrucks().find(each => document.elementFromPoint(each.x, each.y) === canvas);
        if (shown) return JSON.stringify(shown);
      }
      page.skipStreet(1);
    }
    return JSON.stringify(null);
  })()`);
  let truck = null;
  if (truckPoint) {
    await click(truckPoint);
    truck = await evaluate(`JSON.stringify({ selected: window.tinyTown.app.selected ? window.tinyTown.app.selected.kind : null,
      text: document.querySelector('#card').hidden ? '' : document.querySelector('#card').textContent })`);
    await saveShotBothThemes(client, 'truck-card');
  }
  // a car on the screen (someone driving: drawn as their car), a street minute at a time (at most a day)
  const carPoint = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.selectNode(null);
    const town = page.app.town;
    const canvas = document.querySelector('#map');
    for (let step = 0; step < 1440; step++) {
      const engine = page.engineOf(town);
      const drivers = new Set();
      for (const vehicle of engine.vehicles) {
        const record = town.traffic.trips[vehicle.trip.id];
        if (record && record.kind === 'person') drivers.add(record.who);
      }
      if (drivers.size) {
        await wait(60);
        const shown = page.drawnPeople().find(each => drivers.has(each.id) && document.elementFromPoint(each.x, each.y) === canvas);
        if (shown) return JSON.stringify(shown);
      }
      page.skipStreet(1);
    }
    return JSON.stringify(null);
  })()`);
  let car = null;
  if (carPoint) {
    await click(carPoint);
    car = await evaluate(`JSON.stringify({ selected: window.tinyTown.app.selected ? window.tinyTown.app.selected.id : null,
      text: document.querySelector('#card').hidden ? '' : document.querySelector('#card').textContent })`);
  }
  // build mode: three street tiles in a row, on the screen, made one-way with a drag
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.selectNode(null);
    window.tinyTown.startProject();
    await wait(300);
    document.querySelector('[data-build-category="roads"]').click();
    document.querySelector('[data-build-tool="upgradeRoad"]').click();
    page.chooseBuildOptions({ roadType: 'oneWay' });
    await wait(100);
    const town = page.app.town;
    const map = town.map;
    const canvas = document.querySelector('#map');
    const street = (x, y) => {
      if (x < 1 || y < 1 || x >= map.width - 1 || y >= map.height - 1) return false;
      if (map.tiles[y * map.width + x] !== 1 || (map.roadKinds && map.roadKinds[x + ',' + y])) return false;
      const point = page.tileClientPoint(x, y);
      return document.elementFromPoint(point.x, point.y) === canvas;
    };
    const engine = page.engineOf(town);
    let run = null;
    for (let y = 0; y < map.height && !run; y++) {
      for (let x = 0; x < map.width - 2 && !run; x++) {
        if (street(x, y) && street(x + 1, y) && street(x + 2, y) && !street(x, y - 1) && !street(x, y + 1)) run = { x, y };
      }
    }
    let junction = null;
    for (const each of engine.network.junctions.values()) {
      if (each.kind !== 'junction' || each.arms.length < 3) continue;
      const [x, y] = each.id.split(',').map(Number);
      const point = page.tileClientPoint(x, y);
      if (document.elementFromPoint(point.x, point.y) === canvas && !(map.junctionControls && map.junctionControls[each.id])) {
        junction = { x, y };
        break;
      }
    }
    return JSON.stringify({ run, junction, tool: page.currentTool(), options: document.querySelectorAll('#build-options [data-road-type]').length });
  })()`);
  let roadType = null;
  let control = null;
  // the Road tool lays the chosen type: an avenue dragged over open land, two tiles wide
  const avenueAt = await evaluate(`(async () => {
    const page = window.tinyTown;
    const map = page.app.town.map;
    const canvas = document.querySelector('#map');
    document.querySelector('[data-build-tool="road"]').click();
    page.chooseBuildOptions({ roadType: 'avenue' });
    const free = (x, y) => {
      const index = y * map.width + x;
      if (map.tiles[index] !== 0 || map.buildingIds[index] !== null || (map.claims && map.claims[index] !== null)) return false;
      const point = page.tileClientPoint(x, y);
      return document.elementFromPoint(point.x, point.y) === canvas;
    };
    for (let y = 2; y < map.height - 3; y++) {
      for (let x = 2; x < map.width - 6; x++) {
        let open = true;
        for (let down = -1; down <= 2 && open; down++) {
          for (let across = -1; across <= 4 && open; across++) open = free(x + across, y + down);
        }
        if (open) return JSON.stringify({ x, y });
      }
    }
    return 'null';
  })()`);
  let avenue = null;
  if (avenueAt) {
    await dragTiles(client, avenueAt, { x: avenueAt.x + 3, y: avenueAt.y });
    avenue = await evaluate(`(() => {
      const page = window.tinyTown;
      const items = page.currentDraft().items;
      const result = { roads: items.filter(item => item.kind === 'addRoad').length,
                       types: items.filter(item => item.kind === 'roadType' && item.type === 'avenue' && item.axis === 'x').length,
                       total: page.currentBill().total,
                       price: page.settings.treasury.roadBuildPerTile + page.settings.treasury.roadTypes.avenue.buildPerTile };
      page.draftItems([]);
      return JSON.stringify(result);
    })()`);
  }
  await evaluate(`(() => {
    document.querySelector('[data-build-tool="upgradeRoad"]').click();
    window.tinyTown.chooseBuildOptions({ roadType: 'oneWay' });
    return 'null';
  })()`);
  if (spot && spot.run) {
    await dragTiles(client, spot.run, { x: spot.run.x + 2, y: spot.run.y });
    await saveShotBothThemes(client, 'road-type-drafted');
    roadType = await evaluate(`(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const items = page.currentDraft().items.map(item => ({ kind: item.kind, type: item.type, dir: item.dir }));
      const bill = page.currentBill();
      const text = document.querySelector('#build-bill').textContent;
      const row = document.querySelector('[data-bill-row="roadType"]');
      const result = { items, total: bill.total, canCommit: bill.canCommit, row: row ? row.textContent : '', bad: /undefined|NaN/.test(text),
                       price: page.settings.treasury.roadTypes.oneWay.buildPerTile };
      window.tinyTown.draftItems([]);
      await wait(100);
      return JSON.stringify(result);
    })()`);
  }
  if (spot && spot.junction) {
    await evaluate(`(() => {
      document.querySelector('[data-build-tool="junctionControl"]').click();
      window.tinyTown.chooseBuildOptions({ junctionControl: 'signal' });
      return 'null';
    })()`);
    await dragTiles(client, spot.junction, spot.junction);
    control = await evaluate(`(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const town = page.app.town;
      const items = page.currentDraft().items.map(item => ({ kind: item.kind, control: item.control, x: item.x, y: item.y }));
      const bill = page.currentBill();
      const text = document.querySelector('#build-bill').textContent;
      const row = document.querySelector('[data-bill-row="junctionControl"]');
      const upkeep = (document.querySelector('[data-bill-upkeep]')?.textContent || '').match(/([0-9.,]+) a day now → [^0-9]*([0-9.,]+) a day after/);
      const fundBefore = town.byId.town.cash;
      const result = { items, total: bill.total, canCommit: bill.canCommit, row: row ? row.textContent : '', bad: /undefined|NaN/.test(text),
                       price: page.settings.treasury.junctionControls.signal.cost,
                       upkeep: upkeep ? [Number(upkeep[1].replace(',', '')), Number(upkeep[2].replace(',', ''))] : null };
      document.querySelector('#build-commit').click();
      await wait(300);
      result.fall = fundBefore - town.byId.town.cash;
      result.set = town.map.junctionControls ? town.map.junctionControls[${spot.junction.x} + ',' + ${spot.junction.y}] : null;
      window.tinyTown.leaveProject();
      page.showPlace({ x: ${spot.junction.x} - 2, y: ${spot.junction.y} - 2, w: 5, h: 5 });
      await wait(800);
      result.paint = page.drawnRoadMarks();
      result.signs = result.paint.signs;
      return JSON.stringify(result);
    })()`);
    await saveShotBothThemes(client, 'junction-lights-built');
  } else {
    await evaluate(`(() => { window.tinyTown.leaveProject(); return 'null'; })()`);
  }
  // the town runs on, as the checks after this expect
  await evaluate(`(() => { window.tinyTown.selectNode(null); if (!window.tinyTown.app.playing) document.querySelector('#play').click(); return 'null'; })()`);
  return { overlay, truck, car, spot, roadType, avenue, control };
}

// Stage 3d on the empty town, after checkTransformer: the town water works tool is enabled (the road out crosses the
// river); a town water works drafted with the mouse on a free 4×4 lot beside the river and the road out bills $8,000
// ("Town water works" on the bill, without "undefined" or "NaN") and is built, owned by the town fund, for $8,000; its
// card says the town owns it; and on the treasury, the water price control shows its price, the + button raises it by
// $0.10 and a price typed in sets it, each reaching the works' own price.
async function checkTownWater(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  // 1. the tool, and a free lot beside the river (just west of it) and the road out, brought on screen
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.showView('map');
    page.selectNode(null);
    if (page.app.playing) document.querySelector('#play').click();
    window.tinyTown.startProject();
    await wait(300);
    const button = document.querySelector('[data-build-tool="townWater"]');
    const enabled = !button.disabled;
    button.click();
    const map = page.app.town.map;
    const canvas = document.querySelector('#map');
    const roadY = map.outside.y;
    let river = -1;
    for (let x = map.centre.x; x < map.width; x++) {
      if (map.tiles[roadY * map.width + x] === 1 && map.tiles[(roadY - 1) * map.width + x] === 2) {
        river = x;
        break;
      }
    }
    const freeLot = (left, top) => {
      for (let y = top; y < top + 4; y++) {
        for (let x = left; x < left + 4; x++) {
          if (map.tiles[y * map.width + x] !== 0 || map.buildingIds[y * map.width + x] !== null) return false;
          if (map.claims && map.claims[y * map.width + x] !== null) return false;
        }
      }
      return true;
    };
    let lot = null;
    for (const top of [roadY - 4, roadY + 1]) {
      if (river > 4 && freeLot(river - 4, top)) {
        lot = { x: river - 4, y: top };
        break;
      }
    }
    if (!lot) return JSON.stringify({ enabled, river, lot: null });
    const onScreen = () => {
      const point = page.tileClientPoint(lot.x, lot.y);
      return document.elementFromPoint(point.x, point.y) === canvas;
    };
    for (let tries = 0; tries < 12 && !onScreen(); tries++) {
      page.zoomBy(0.8);
      await wait(100);
    }
    return JSON.stringify({ enabled, river, lot, onScreen: onScreen(), point: page.tileClientPoint(lot.x, lot.y) });
  })()`);
  if (!spot || spot.error || !spot.lot || !spot.onScreen) {
    await evaluate(`(() => { window.tinyTown.leaveProject(); return 'null'; })()`);
    return { spot };
  }
  // 2. draft it with the mouse, read the bill, build it
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.point.x, y: spot.point.y, button: 'none', buttons: 0 });
  await sleep(300);
  // its ghost under the pointer, as every placed building has: what it adds and who it reaches
  spot.ghost = await evaluate(`(() => {
    const { ghosts, ringed } = window.tinyTown.drawnGhosts();
    return JSON.stringify({ label: ghosts.length ? ghosts[ghosts.length - 1].label : '', ringed });
  })()`);
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: spot.point.x, y: spot.point.y, button: 'left', buttons: 1, clickCount: 1 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: spot.point.x, y: spot.point.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(300);
  await saveShot(client, 'town-water-bill');
  const drafted = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const bill = page.currentBill();
    const text = document.querySelector('#build-bill').textContent;
    const fundBefore = town.byId.town.cash;
    const items = page.currentDraft().items;
    document.querySelector('#build-commit').click();
    await wait(200);
    const built = town.nodes.filter(node => node.kind === 'firm' && node.type === 'townWater' && !node.gone);
    window.tinyTown.leaveProject();
    await wait(400);
    return JSON.stringify({ items: items.map(item => item.kind), total: bill.total, canCommit: bill.canCommit,
                            hasRow: text.includes('Town water works') && text.includes('$8,000'), says: text.includes('public utility') && text.includes('follows the market'),
                            bad: /undefined|NaN/.test(text), text: text.slice(0, 300), fall: fundBefore - town.byId.town.cash,
                            built: built.map(node => ({ id: node.id, name: node.name, owner: node.owner })) });
  })()`);
  if (!drafted.built || drafted.built.length !== 1) {
    return { spot, drafted };
  }
  // 3. its card, and the Budget page's price lever
  const lever = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const works = town.byId['${drafted.built[0].id}'];
    page.app.inspectorTabs.business = 'overview';
    page.selectNode(works);
    await wait(300);
    const body = document.querySelector('#card .card-body');
    const cardText = body ? body.textContent : '';
    const marketButton = document.querySelector('#card [data-water-mode="market"]');
    const card = { owned: cardText.includes('built by the town') && cardText.includes('the town (a public utility)'),
                   bad: /undefined|NaN/.test(cardText), market: Boolean(marketButton) && marketButton.getAttribute('aria-pressed') === 'true',
                   charging: cardText.includes('Charging') };
    // its Finances: a town utility run by public funds, its takings, costs and net, nothing in red
    page.app.inspectorTabs.business = 'finances';
    page.selectNode(null);
    page.selectNode(works);
    await wait(300);
    const finances = document.querySelector('#card .card-panel');
    const financesText = finances ? finances.textContent : '';
    card.utility = financesText.includes('Town utility · run by public funds');
    card.takings = /takings/.test(financesText) && /costs/.test(financesText);
    card.red = finances ? finances.querySelectorAll('.tiles .tile.bad').length : -1;
    card.reserve = /reserve/i.test(financesText);
    page.app.inspectorTabs.business = 'overview';
    page.selectNode(null);
    document.querySelector('#s-fund-box').click();
    await wait(400);
    const control = document.querySelector('#lever-controls-water');
    const slider = document.querySelector('#lever-water');
    const modeBefore = (town.treasury.townPriceModes || {}).water || 'market';
    const setBoxHidden = document.querySelector('#lever-slider-water').hidden;
    const utilityLine = /It takes .* and costs/.test(document.querySelector('#lever-effect-water').textContent);
    document.querySelector('#lever-controls-water [data-price-mode="set"]').click();
    await wait(200);
    const modeAfter = (town.treasury.townPriceModes || {}).water;
    const setBoxShown = !document.querySelector('#lever-slider-water').hidden;
    const start = town.treasury.townPrices.water;
    const shown = Number(slider.value).toFixed(2);
    document.querySelector('[data-lever-step="1"][data-lever="water"]').click();
    await wait(100);
    const raised = town.treasury.townPrices.water;
    const lineAfterRaise = works.lines[0].price;
    slider.value = '2.5';
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(100);
    const typed = town.treasury.townPrices.water;
    const lineAfterTyped = works.lines[0].price;
    const text = document.querySelector('#budget-body').textContent;
    return JSON.stringify({ card, shownControl: !control.hidden, start, shown, raised, lineAfterRaise, typed, lineAfterTyped,
                            modeBefore, modeAfter, setBoxHidden, setBoxShown, utilityLine,
                            says: text.includes('The town’s water price') && text.includes('Follow the market'), bad: /undefined|NaN/.test(text) });
  })()`);
  await saveShotBothThemes(client, 'town-water-budget');
  await client.send('Runtime.evaluate', { expression: `(async () => {
    const page = window.tinyTown;
    page.app.inspectorTabs.business = 'overview';
    page.selectNode(page.app.town.byId['${drafted.built[0].id}']);
    await new Promise(resolve => setTimeout(resolve, 300));
    return 'null';
  })()`, awaitPromise: true });
  await saveShotBothThemes(client, 'town-water-card');
  await client.send('Runtime.evaluate', { expression: 'window.tinyTown.selectNode(null)' });
  await evaluate(`(() => { window.tinyTown.showView('map'); return 'null'; })()`);
  return { spot, drafted, lever };
}

// Stage 3d on Riverside: the Power overlay draws its key; the pointer over a grid's land (a tile no building stands on,
// shown on the screen) makes the key show that grid's report. Stage 3f: the report is a dial in kW whose numbers are
// the engine's gridReport's, with the price a kWh and a row per source, and no percentage; the map draws a chip for
// each grid. Stage 3i: the dial's "using X kW of Y kW" is the grid's last hour (gridReport's lastHour: what it
// delivered and what was offered, ÷ the flow's hours); the report draws its 24-hour chart (a bar an hour) and its
// offer stack (a block per source and a line at what is in use); the Water overlay shows its dial in litres an hour,
// a chip per water network ("Water network N · X of Y litres an hour") and no percentage. With SMOKE_SHOTS set, saves
// the Power and Water overlays in light and dark.
async function checkPowerOverlay(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.showView('map');
    page.selectNode(null);
    if (page.app.playing) document.querySelector('#play').click();
    page.frameVillage();
    document.querySelector('[data-overlay="power"]').click();
    await wait(400);
    const town = page.app.town;
    const map = town.map;
    const canvas = document.querySelector('#map');
    const key = document.querySelector('#overlay-key');
    for (let radius = 0; radius < 40; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = map.centre.x + dx;
          const y = map.centre.y + dy;
          if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
          if (map.buildingIds[y * map.width + x] !== null || page.gridOfTile(town, x, y) < 0) continue;
          const point = page.tileClientPoint(x, y);
          if (document.elementFromPoint(point.x, point.y) !== canvas) continue;
          return JSON.stringify({ x, y, point, grid: page.gridOfTile(town, x, y), keyShown: !key.hidden,
                                  keyText: key.textContent.slice(0, 120) });
        }
      }
    }
    return JSON.stringify({ keyShown: !key.hidden, keyText: key.textContent.slice(0, 120) });
  })()`);
  if (!spot.point) {
    return { spot };
  }
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.point.x, y: spot.point.y, button: 'none', buttons: 0 });
  await sleep(400);
  const hovered = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const text = document.querySelector('#overlay-key .grid-report')?.textContent || '';
    const shown = page.overlayGridShown();
    const figures = page.gridFiguresOf(shown.key);
    const using = text.match(/using ([0-9][0-9.,]*) kW of ([0-9][0-9.,]*) kW/);
    const near = (shownNumber, value) => Math.abs(shownNumber - value) <= (value >= 10 ? 0.5 : 0.051);
    // the grid's last hour, from the engine, in kW (a unit of power is display.kWhPerPowerUnit kWh)
    const entry = page.gridReport(page.app.town).find(item => item.key === shown.key);
    let lastHour = null;
    if (entry && entry.lastHour) {
      const perUnit = page.settings.display.kWhPerPowerUnit;
      lastHour = { inUse: entry.lastHour.got / page.flowHours() * perUnit, supply: entry.lastHour.supply / page.flowHours() * perUnit };
    }
    const chart = document.querySelector('#overlay-key svg.day-chart');
    const stack = document.querySelector('#overlay-key svg.offer-stack');
    const result = { shown, figures, lastHour,
                     chart: chart ? chart.querySelectorAll('g').length : 0,
                     stack: stack ? { blocks: stack.querySelectorAll('rect.offer').length, line: Boolean(stack.querySelector('line.in-use')) } : null,
                     using: using ? [Number(using[1]), Number(using[2])] : null,
                     dial: Boolean(document.querySelector('#overlay-key svg.dial')),
                     percent: /%/.test(text), price: /[$][0-9.]+ a kWh/.test(text),
                     sources: document.querySelectorAll('#overlay-key .gr-sources li').length,
                     chips: page.drawnChips(), bad: /undefined|NaN/.test(text), sample: text.slice(0, 240) };
    result.matches = Boolean(using && figures && near(result.using[0], figures.inUse) && near(result.using[1], figures.supply));
    result.matchesLastHour = Boolean(using && lastHour && near(result.using[0], lastHour.inUse) && near(result.using[1], lastHour.supply));
    return JSON.stringify(result);
  })()`);
  await saveShotBothThemes(client, 'power-overlay');
  const water = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    document.querySelector('[data-overlay="water"]').click();
    await wait(400);
    const water = document.querySelector('#overlay-key .grid-report')?.textContent || '';
    const keyText = document.querySelector('#overlay-key')?.textContent || '';
    const chips = page.drawnChips().map(chip => chip.text);
    return JSON.stringify({ dial: Boolean(document.querySelector('#overlay-key svg.dial')), litres: /L\\/h/.test(water),
                            percent: /%/.test(keyText), bad: /undefined|NaN/.test(keyText), sample: water.slice(0, 160),
                            chips, shown: page.overlayGridShown() });
  })()`);
  await saveShotBothThemes(client, 'water-overlay-riverside');
  await evaluate(`(() => { document.querySelector('[data-overlay="none"]').click(); return 'null'; })()`);
  hovered.water = water;
  return { spot, hovered };
}

// Stage 3d on the empty town (after the transformer check): the pylon tool drafts a 4-tile line dragged with the mouse
// on clear land well away from every building and pylon (so it covers land of its own), the bill shows 4 new pylons for
// $160 and one more power grid after than now; undo and redo change the draft; Build lays the 4 pylons and takes $160;
// and the map draws them.
async function checkPylons(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.showView('map');
    page.selectNode(null);
    if (page.app.playing) document.querySelector('#play').click();
    page.frameVillage();
    await wait(200);
    window.tinyTown.startProject();
    await wait(300);
    document.querySelector('[data-build-tool="pylon"]').click();
    const map = page.app.town.map;
    const canvas = document.querySelector('#map');
    // a tile is clear if no building or pylon is within 6 tiles (so its cover can't touch theirs) and it is land
    const clear = (x, y) => {
      if (x < 6 || y < 6 || x >= map.width - 6 || y >= map.height - 6) return false;
      if (map.tiles[y * map.width + x] !== 0) return false;
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const index = (y + dy) * map.width + x + dx;
          if (map.buildingIds[index] !== null || (map.pylons && map.pylons[index] === 1)) return false;
        }
      }
      const point = page.tileClientPoint(x, y);
      return document.elementFromPoint(point.x, point.y) === canvas;
    };
    for (let radius = 6; radius < 60; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = map.centre.x + dx;
          const y = map.centre.y + dy;
          if (clear(x, y) && clear(x + 1, y) && clear(x + 2, y) && clear(x + 3, y)) {
            return JSON.stringify({ x, y, grids: page.gridOfTile(page.app.town, x, y) });
          }
        }
      }
    }
    window.tinyTown.leaveProject();
    return JSON.stringify(null);
  })()`);
  if (!spot || spot.error) {
    return { spot };
  }
  await dragTiles(client, { x: spot.x, y: spot.y }, { x: spot.x + 3, y: spot.y });
  const drafted = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const bill = page.currentBill();
    const text = document.querySelector('#build-bill').textContent;
    const items = page.currentDraft().items.map(item => item.kind);
    const grids = text.match(/Power grids: ([0-9]+) now → ([0-9]+) after/);
    document.querySelector('#build-undo').click();
    await wait(100);
    const afterUndo = page.currentDraft().items.length;
    document.querySelector('#build-redo').click();
    await wait(100);
    const afterRedo = page.currentDraft().items.length;
    return JSON.stringify({ items, total: bill.total, canCommit: bill.canCommit, afterUndo, afterRedo,
                            hasRow: text.includes('New pylons, 4') && text.includes('$160'),
                            gridsBefore: grids ? Number(grids[1]) : null, gridsAfter: grids ? Number(grids[2]) : null,
                            bad: /undefined|NaN/.test(text), text: text.slice(0, 300) });
  })()`);
  const built = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const fundBefore = town.byId.town.cash;
    document.querySelector('#build-commit').click();
    await wait(200);
    const map = town.map;
    const laid = [0, 1, 2, 3].map(dx => map.pylons[${spot.y} * map.width + ${spot.x} + dx] === 1);
    window.tinyTown.leaveProject();
    await wait(400);
    const drawn = page.drawnPylons().filter(pylon => pylon.y === ${spot.y} && pylon.x >= ${spot.x} && pylon.x <= ${spot.x + 3});
    return JSON.stringify({ laid, fall: fundBefore - town.byId.town.cash, drawn: drawn.length,
                            itemsAfter: page.currentDraft().items.length,
                            grid: page.gridOfTile(town, ${spot.x}, ${spot.y}) });
  })()`);
  return { spot, drafted, built };
}

// Stage 3i on the empty town (after the pylon check): water networks and pipes. Two short road stubs laid on clear land
// away from every road (buildRoad, free) are two more water networks; the pipe tool drafts the 3-tile gap between them
// dragged with the mouse, the bill shows "New pipes, 3" for 3 × water.pipeCost, upkeep after up by 3 ×
// water.pipeUpkeepPerDay, and "Water networks: N now → N − 1 after"; Build lays the pipes for that, the map draws them,
// and the two stubs are one water network. With SMOKE_SHOTS set, saves build mode with the pipes drafted and the Water
// overlay with the networks and the pipes, in light and dark.
async function checkPipes(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.showView('map');
    page.selectNode(null);
    page.chooseOverlay('none');
    if (page.app.playing) document.querySelector('#play').click();
    page.frameVillage();
    await wait(200);
    window.tinyTown.startProject();
    await wait(300);
    document.querySelector('[data-build-tool="pipe"]').click();
    const town = page.app.town;
    const map = town.map;
    const canvas = document.querySelector('#map');
    // a tile is clear if it and the tiles around it (2 tiles) are land with no building, road, pipe or claimed field
    const clear = (x, y) => {
      if (x < 3 || y < 3 || x >= map.width - 3 || y >= map.height - 3) return false;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const index = (y + dy) * map.width + x + dx;
          if (map.tiles[index] !== 0 || map.buildingIds[index] !== null) return false;
          if ((map.pipes && map.pipes[index] === 1) || (map.claims && map.claims[index] !== null)) return false;
        }
      }
      const point = page.tileClientPoint(x, y);
      return document.elementFromPoint(point.x, point.y) === canvas;
    };
    for (let radius = 4; radius < 60; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = map.centre.x + dx;
          const y = map.centre.y + dy;
          let ok = true;
          for (let step = 0; step <= 6 && ok; step++) {
            ok = clear(x + step, y);
          }
          if (!ok) continue;
          const before = page.waterNetworkMap(town).count;
          for (const step of [0, 1, 5, 6]) {
            page.buildRoad(town, x + step, y);
          }
          await wait(100);
          const networks = page.waterNetworkMap(town);
          const left = networks.networkOfTile[y * map.width + x];
          const right = networks.networkOfTile[y * map.width + x + 6];
          return JSON.stringify({ x, y, before, after: networks.count, apart: left >= 0 && right >= 0 && left !== right });
        }
      }
    }
    window.tinyTown.leaveProject();
    return JSON.stringify(null);
  })()`);
  if (!spot || spot.error) {
    return { spot };
  }
  // drag a pipe line across the gap: 3 tiles
  await dragTiles(client, { x: spot.x + 2, y: spot.y }, { x: spot.x + 4, y: spot.y });
  await sleep(200);
  const drafted = await evaluate(`(async () => {
    const page = window.tinyTown;
    const bill = page.currentBill();
    const text = document.querySelector('#build-bill').textContent;
    const items = page.currentDraft().items.map(item => item.kind);
    const networks = text.match(/Water networks: ([0-9]+) now → ([0-9]+) after/);
    return JSON.stringify({ items, total: bill.total, canCommit: bill.canCommit,
                            pipeCost: page.settings.water.pipeCost, pipeUpkeep: page.settings.water.pipeUpkeepPerDay,
                            upkeepAdded: bill.upkeepAfter - bill.upkeepBefore,
                            hasRow: text.includes('New pipes, 3'), upkeepLine: /pipe upkeep/i.test(text),
                            networksBefore: networks ? Number(networks[1]) : null, networksAfter: networks ? Number(networks[2]) : null,
                            bad: /undefined|NaN/.test(text), text: text.slice(0, 300) });
  })()`);
  if (process.env.SMOKE_SHOTS) {
    // brought closer for the picture (the drafting is done; Build is a button)
    await evaluate(`(async () => {
      window.tinyTown.zoomBy(2.5);
      window.tinyTown.showPlace({ x: ${spot.x - 2}, y: ${spot.y - 2}, w: 11, h: 5 });
      await new Promise(resolve => setTimeout(resolve, 400));
      return 'null';
    })()`);
  }
  await saveShotBothThemes(client, 'pipe-drafted');
  const built = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const map = town.map;
    const fundBefore = town.byId.town.cash;
    document.querySelector('#build-commit').click();
    await wait(300);
    const laid = [2, 3, 4].map(dx => Boolean(map.pipes) && map.pipes[${spot.y} * map.width + ${spot.x} + dx] === 1);
    const networks = page.waterNetworkMap(town);
    const left = networks.networkOfTile[${spot.y} * map.width + ${spot.x}];
    const right = networks.networkOfTile[${spot.y} * map.width + ${spot.x} + 6];
    // the pipe tool in hand shows the pipes laid
    document.querySelector('[data-build-tool="pipe"]').click();
    await wait(200);
    const drawnInBuild = page.drawnPipes().filter(pipe => pipe.y === ${spot.y}).length;
    window.tinyTown.leaveProject();
    await wait(300);
    page.chooseOverlay('water');
    page.showPlace({ x: ${spot.x - 2}, y: ${spot.y - 2}, w: 11, h: 5 });
    await wait(400);
    const drawnOnOverlay = page.drawnPipes().filter(pipe => pipe.y === ${spot.y}).length;
    const chips = page.drawnChips().map(chip => chip.text);
    return JSON.stringify({ laid, fall: fundBefore - town.byId.town.cash, count: networks.count, joined: left >= 0 && left === right,
                            drawnInBuild, drawnOnOverlay, chips, itemsAfter: page.currentDraft().items.length });
  })()`);
  await saveShotBothThemes(client, 'water-networks-pipe');
  await evaluate(`(() => { window.tinyTown.chooseOverlay('none'); return 'null'; })()`);
  return { spot, drafted, built };
}

// Stage 3f on Riverside, after a few days (drawnStatus, in place of stage 3c's badges): every building in view wears
// the status disc the engine's own figures say it should, worked out here from the raw state for three causes: a
// business open at least 2 days (8 check-ins) losing money on its average shows "losing money" among its causes; an
// open business with nobody on its staff shows "no staff"; a home where a household (not an owner living off profits
// or rent) has had nobody in work for 8 check-ins or more shows "out of work". Each disc shows the building's first
// cause that isn't selling out. One such business's and one such home's card say it with the cause's icon, without
// "undefined" or "NaN".
// Claimed land on Riverside (stage 3g): every farm's and logging camp's claim is drawn (the map's count matches the
// engine's lists), a click on a claimed tile opens its business's card, whose Overview says "N tiles: M% of a full
// farm", and a road drafted across a farm's fields puts "Cuts N tiles from … (output −M%)" on the bill.
async function checkClaims(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const found = await evaluate(`(async () => {
    const page = window.tinyTown;
    const town = page.app.town;
    const drawn = page.drawnClaims();
    const claimers = town.nodes.filter(node => node.kind === 'firm' && !node.gone && node.claim && node.claim.length);
    const matches = claimers.every(node => drawn[node.id] === node.claim.length);
    const farm = claimers.find(node => node.type === 'farm');
    if (!farm) return JSON.stringify({ claimers: claimers.length, matches });
    // the claimed tile furthest from the yard, put on the screen
    const tile = farm.claim[farm.claim.length - 1];
    page.showView('map');
    page.selectNode(null);
    page.showPlace({ x: tile[0], y: tile[1], w: 1, h: 1 });
    await new Promise(resolve => setTimeout(resolve, 400));
    return JSON.stringify({ claimers: claimers.length, matches, farm: farm.id, name: farm.name, tile,
                            point: page.tileClientPoint(tile[0], tile[1]), yard: farm.lot });
  })()`);
  if (!found.farm) {
    return found;
  }
  // click the claimed tile: its farm's card opens
  const point = found.point;
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0 });
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(300);
  const card = await evaluate(`(async () => {
    const page = window.tinyTown;
    const overview = document.querySelector('#card .card-tabs [data-tab="overview"]');
    if (overview) {
      overview.click();
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    const body = document.querySelector('#card .card-body');
    const text = body ? body.textContent : '';
    const tileMatch = /(\\d+)tiles: (\\d+)% of a full farm/.exec(text);
    const result = { selected: page.app.selected ? page.app.selected.id : null, landTile: tileMatch ? tileMatch[0] : null,
                     bad: /undefined|NaN/.test(text), sample: tileMatch ? '' : text.slice(0, 300) };
    page.selectNode(null);
    return JSON.stringify(result);
  })()`);
  // a road across the farm's fields, one row below its yard's bottom, on the bill
  const bill = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const town = page.app.town;
    const farm = town.byId['${found.farm}'];
    const row = farm.lot.y + farm.lot.h + 1;
    const items = farm.claim.filter(([x, y]) => y === row).map(([x, y]) => ({ kind: 'addRoad', x, y }));
    window.tinyTown.startProject();
    await wait(300);
    page.draftItems(items);
    await wait(200);
    const text = document.querySelector('#build-bill').textContent;
    const cuts = (page.currentBill().consequences.claimsCut || []).map(cut => cut.text);
    page.draftItems([]);
    window.tinyTown.leaveProject();
    await wait(300);
    return JSON.stringify({ items: items.length, cuts, shown: cuts.length > 0 && text.includes('Cuts ' + cuts[0].slice(5)),
                            bad: /undefined|NaN/.test(text) });
  })()`);
  return { ...found, card, bill };
}

async function checkRiversideBadges(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.showView('map');
      page.selectNode(null);
      const wasPlaying = page.app.playing;
      if (wasPlaying) document.querySelector('#play').click();
      page.frameVillage();
      await wait(500);
      const town = page.app.town;
      const view = document.querySelector('#map').getBoundingClientRect();
      const inView = node => {
        const box = page.anchorRect(node);
        return box && box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom;
      };
      const owners = new Set();
      const staffed = new Set();
      for (const node of town.nodes) {
        if (node.gone) continue;
        if (node.kind === 'firm' && node.open && node.owner) owners.add(node.owner);
        if (node.kind === 'residence' && node.tenure === 'rent' && node.landlord) owners.add(node.landlord);
        if (node.kind === 'person' && node.job && town.byId[node.job]) staffed.add(town.byId[node.job].business.id);
      }
      const expected = { struggle: new Set(), work: new Set() };
      const expectedCause = {};
      for (const node of town.nodes) {
        if (node.gone) continue;
        if (node.kind === 'firm' && node.open && inView(node)) {
          if (!staffed.has(node.id)) {
            expected.struggle.add(node.id);
            expectedCause[node.id] = 'noStaff';
          } else if ((node.days || 0) >= 8 && node.profitEMA < 0) {
            expected.struggle.add(node.id);
            expectedCause[node.id] = 'losingMoney';
          }
        }
        if (node.kind === 'household' && node.home && (node.unempRounds || 0) >= 8 && !owners.has(node.id)) {
          const home = town.byId[node.home];
          if (home && inView(home)) {
            expected.work.add(home.id);
            expectedCause[home.id] = 'outOfWork';
          }
        }
      }
      const drawn = { struggle: new Set(), work: new Set() };
      let mainWrong = [];
      for (const disc of page.drawnStatus()) {
        const node = town.byId[disc.id];
        if (!inView(node)) continue;
        const first = disc.all.find(cause => cause !== 'sellingOut') || null;
        if (first !== disc.cause) mainWrong.push(node.name);
        if (node.kind === 'firm' && (disc.all.includes('noStaff') || disc.all.includes('losingMoney'))) drawn.struggle.add(node.id);
        if (node.kind === 'residence' && disc.all.includes('outOfWork')) drawn.work.add(node.id);
      }
      const differ = (a, b) => [...a].filter(id => !b.has(id)).map(id => town.byId[id].name);
      const icons = { noStaff: '👷', losingMoney: '💸', outOfWork: '💼' };
      const cards = [];
      for (const id of [[...expected.struggle][0], [...expected.work][0]]) {
        if (!id) continue;
        page.app.inspectorTabs.business = 'overview';
        page.app.inspectorTabs.home = 'overview';
        page.selectNode(town.byId[id]);
        await wait(250);
        const text = document.querySelector('#card .card-body').textContent;
        cards.push({ name: town.byId[id].name, says: text.includes(icons[expectedCause[id]]), bad: /undefined|NaN/.test(text) });
      }
      page.selectNode(null);
      if (wasPlaying) document.querySelector('#play').click();
      return JSON.stringify({
        struggle: expected.struggle.size, work: expected.work.size, discs: page.drawnStatus().length, mainWrong,
        missing: differ(expected.struggle, drawn.struggle).concat(differ(expected.work, drawn.work)),
        extra: differ(drawn.struggle, expected.struggle).concat(differ(drawn.work, expected.work)),
        cards,
      });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Starts a new game on a starting town at once (the page's newGame helper, which doesn't ask), and waits a moment.
async function startTown(client, key) {
  await client.send('Runtime.evaluate', {
    expression: `(async () => {
      window.tinyTown.showView('map');
      window.tinyTown.newGame(${JSON.stringify(key)});
      await new Promise(resolve => setTimeout(resolve, 600));
    })()`,
    awaitPromise: true,
  });
}

// Chooses each overlay from the map's button row in turn and reads its key: none may show "undefined" or "NaN", and
// each but "None" shows a key with some text in it.
async function checkOverlays(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      window.tinyTown.showView('map');
      window.tinyTown.frameVillage();
      const results = [];
      for (const button of document.querySelectorAll('[data-overlay]')) {
        button.click();
        await wait(350);
        const key = document.querySelector('#overlay-key');
        const text = key.hidden ? '' : key.textContent;
        const kind = button.dataset.overlay;
        const bad = /undefined|NaN/.test(text) || (kind !== 'none' && text.trim().length < 20) || button.getAttribute('aria-pressed') !== 'true';
        results.push({ kind, bad, sample: text.slice(0, 160) });
      }
      document.querySelector('[data-overlay="none"]').click();
      return JSON.stringify(results);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The goods map (stage 5c): opened from the menu, a card for every good at its fixed place, whose bars are the town's own
// figures (the engine's goodsDays: made here, brought in and missing, as shares of what is wanted). A click on meals lights
// produce and dims timber, and the panel lists its recipes and makers. Gives each card's place, to compare between towns.
async function checkGoodsMap(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const wasPlaying = page.app.playing;
      if (wasPlaying) document.querySelector('#play').click();
      document.querySelector('#fly-menu [data-view="goods"]').click();
      await wait(400);
      const days = page.goodsDays(page.app.town);
      const cards = [...document.querySelectorAll('.gm-card')];
      const wrong = [];
      for (const card of cards) {
        const day = days[card.dataset.good];
        if (Math.abs(Number(card.dataset.wanted) - day.wanted) > 1e-6) wrong.push(card.dataset.good);
        const track = Number(card.querySelector('.gm-track').getAttribute('width'));
        for (const [part, units] of [['here', day.inTown], ['came', day.cameIn], ['gone', day.missed]]) {
          const bar = card.querySelector('.gm-' + part);
          const width = bar ? Number(bar.getAttribute('width')) : 0;
          const should = day.wanted >= 0.5 ? units / day.wanted * track : 0;
          if (Math.abs(width - should) > 2.1) wrong.push(card.dataset.good + ' ' + part);
        }
      }
      const places = cards.map(card => card.dataset.good + '@' + card.querySelector('.gm-box').getAttribute('x') + ',' + card.querySelector('.gm-box').getAttribute('y')).join(' ');
      document.querySelector('.gm-card[data-good="meals"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await wait(200);
      const classOf = good => document.querySelector('.gm-card[data-good="' + good + '"]').getAttribute('class');
      const panel = document.querySelector('#goods-panel');
      const result = { cards: cards.length, goods: Object.keys(days).length, wrong, places, lit: classOf('produce').includes('lit'),
                       dim: classOf('timber').includes('dim'), recipes: panel.querySelectorAll('.recipe-line').length,
                       bad: /undefined|NaN/.test(document.querySelector('#goods-body').textContent) };
      document.querySelector('.gm-card[data-good="meals"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      page.showView('map');
      if (wasPlaying) document.querySelector('#play').click();
      return JSON.stringify(result);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The Work and Businesses pages (stage 5c), on Riverside. Work, opened from the bar's "out of work": its groups add up to the
// engine's count, a name opens that person's card on the map. Businesses, from the link beside its title: every business is
// in one group, under the main cause the engine gives it, and Show me goes to the map and frames a place.
async function checkWorkPages(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const town = page.app.town;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const wasPlaying = page.app.playing;
      if (wasPlaying) document.querySelector('#play').click();
      await wait(300);
      document.querySelector('#s-unemp-box').click();
      await wait(300);
      const result = { open: !document.querySelector('#view-work').hidden, out: page.outOfWorkCount(town),
                       groups: [...document.querySelectorAll('#work-body .why-group')].map(group => [group.dataset.reason, Number(group.querySelector('.wg-count').textContent)]),
                       bad: /undefined|NaN/.test(document.querySelector('#work-body').textContent) };
      const name = document.querySelector('#work-body .wg-names .lnk');
      if (name) {
        const id = name.dataset.id;
        name.click();
        await wait(300);
        result.person = { asked: id, selected: page.app.selected && page.app.selected.id, view: page.app.view };
        page.selectNode(null);
        document.querySelector('#s-unemp-box').click();
        await wait(200);
      }
      document.querySelector('#view-work .page-switch').click();
      await wait(300);
      const wrong = [];
      let listed = 0;
      for (const group of document.querySelectorAll('#business-body .cause-group')) {
        for (const link of group.querySelectorAll('.lnk')) {
          listed++;
          const main = page.mainCause(page.causesOf(town, town.byId[link.dataset.id]));
          if ((main ? main.cause : undefined) !== group.dataset.cause) wrong.push(link.textContent);
        }
      }
      result.businesses = { listed, standing: page.businesses(town).length, wrong,
                            bad: /undefined|NaN/.test(document.querySelector('#business-body').textContent) };
      const show = document.querySelector('#business-body [data-cause-show]');
      if (show) {
        show.click();
        await wait(300);
        result.shown = { view: page.app.view, place: page.shownPlace() };
      }
      page.showView('map');
      if (wasPlaying) document.querySelector('#play').click();
      return JSON.stringify(result);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Opens "What the town wants" and reads it (after a day or more of a test town, something is usually wanted).
async function checkWants(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      window.tinyTown.showView('business');
      await new Promise(resolve => setTimeout(resolve, 400));
      const flyout = document.querySelector('#view-business');
      const text = document.querySelector('#wants-body').textContent;
      const heldBack = document.querySelector('#wants-body .held-back');
      // one row per want, as the panel counted them when it drew (the town keeps running during the wait, so a want
      // can come or go before this reads town.wants)
      const list = document.querySelector('#wants-body ul.wants[data-want-count]');
      const drawn = list ? list.querySelectorAll('li[data-want]').length : 0;
      const meant = list ? Number(list.dataset.wantCount) : 0;
      const result = { open: !flyout.hidden, rows: drawn, meant,
                       heldBack: heldBack ? heldBack.textContent.slice(0, 160) : null,
                       wants: Object.keys(window.tinyTown.app.town.wants || {}), bad: /undefined|NaN/.test(text),
                       length: text.trim().length, sample: text.slice(0, 200) };
      window.tinyTown.showView('map');
      return JSON.stringify(result);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Moving with the build tools, on Riverside: with no tool a left drag on the map pans it and a click on a building opens its
// card; a zone tool doesn't pause the town and the road tool does; with it chosen the wheel still zooms; Escape drops the
// tool and closes the empty project, and a second Escape closes the tray. Saves screenshots of the toolbar closed and the Zones tray open.
async function checkMovingInBuildMode(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  const opened = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.selectNode(null);
    page.frameVillage();
    await wait(300);
    const canvas = document.querySelector('#map');
    const box = canvas.getBoundingClientRect();
    // a point on the map clear of the flyout, the toolbar and the buildings' cards
    let start = null;
    for (const share of [0.62, 0.7, 0.55, 0.78]) {
      const point = { x: box.left + box.width * share, y: box.top + box.height * 0.42 };
      if (document.elementFromPoint(point.x, point.y) === canvas) {
        start = point;
        break;
      }
    }
    return JSON.stringify({ entered: page.app.buildMode, toolOnEntry: page.currentTool(), start,
                            before: page.tileClientPoint(60, 60) });
  })()`);
  await saveShotBothThemes(client, 'build-toolbar');
  if (!opened.start) {
    return opened;
  }
  // a left drag with no tool pans the map
  const start = opened.start;
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x, y: start.y, button: 'none', buttons: 0 });
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: start.x, y: start.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let step = 1; step <= 6; step++) {
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x + step * 20, y: start.y, button: 'left', buttons: 1 });
  }
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: start.x + 120, y: start.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(200);
  const panned = await evaluate(`(() => {
    const page = window.tinyTown;
    const after = page.tileClientPoint(60, 60);
    const canvas = document.querySelector('#map');
    // a business shown on the map, clear of the flyout and the toolbar, to click
    let target = null;
    for (const node of page.app.town.nodes) {
      if (node.kind !== 'firm' || !node.lot || node.gone) continue;
      const box = page.anchorRect(node);
      if (!box) continue;
      const point = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
      if (document.elementFromPoint(point.x, point.y) === canvas) {
        target = { id: node.id, x: point.x, y: point.y };
        break;
      }
    }
    return JSON.stringify({ panned: after.x - ${opened.before.x}, target });
  })()`);
  let selected = null;
  let cardOpen = false;
  if (panned.target) {
    const target = panned.target;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await client.send('Input.dispatchMouseEvent', { type, x: target.x, y: target.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    }
    await sleep(400);
    const read = await evaluate(`JSON.stringify({ selected: window.tinyTown.app.selected && window.tinyTown.app.selected.id,
                                                  cardOpen: !document.querySelector('#card').hidden })`);
    selected = read.selected;
    cardOpen = read.cardOpen;
  }
  // with the road tool, the wheel zooms: the distance between two tiles on the screen grows
  const chosen = await evaluate(`(async () => {
    const page = window.tinyTown;
    page.selectNode(null);
    document.querySelector('[data-build-category="zones"]').click();
    document.querySelector('[data-build-tool="residential"]').click();
    await new Promise(resolve => setTimeout(resolve, 200));
    return JSON.stringify({ tray: !document.querySelector('[data-build-tray="zones"]').hidden, pausedByZones: page.app.buildMode });
  })()`);
  await saveShotBothThemes(client, 'build-zones-tray');
  const zoom = await evaluate(`(() => {
    const page = window.tinyTown;
    document.querySelector('[data-build-category="roads"]').click();
    document.querySelector('[data-build-tool="road"]').click();
    const first = page.tileClientPoint(60, 60);
    const second = page.tileClientPoint(70, 60);
    return JSON.stringify({ tool: page.currentTool(), gap: second.x - first.x, pausedByRoad: page.app.buildMode });
  })()`);
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x, y: start.y, button: 'none', buttons: 0 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: start.x, y: start.y, deltaX: 0, deltaY: -240 });
  await sleep(200);
  const zoomed = await evaluate(`(() => {
    const page = window.tinyTown;
    const first = page.tileClientPoint(60, 60);
    const second = page.tileClientPoint(70, 60);
    return JSON.stringify({ gap: second.x - first.x });
  })()`);
  // Escape drops the tool, and with nothing drafted the project closes; a second Escape closes the tray
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(150);
  const afterFirstEscape = await evaluate(`JSON.stringify({ tool: window.tinyTown.currentTool(), buildMode: window.tinyTown.app.buildMode })`);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);
  const afterSecondEscape = await evaluate(`JSON.stringify({ buildMode: window.tinyTown.app.buildMode, tray: !document.querySelector('[data-build-tray="roads"]').hidden })`);
  if (afterSecondEscape.buildMode) {
    await evaluate(`(() => { window.tinyTown.leaveProject(); return '""'; })()`);
  }
  return {
    entered: opened.entered, toolOnEntry: opened.toolOnEntry, panned: panned.panned,
    target: panned.target && panned.target.id, selected, cardOpen, tray: chosen.tray, toolChosen: zoom.tool,
    pausedByZones: chosen.pausedByZones, pausedByRoad: zoom.pausedByRoad,
    zoomedBy: zoomed.gap / zoom.gap, afterFirstEscape, afterSecondEscape,
  };
}

// The Demolish and Dezone tools (stage 3j), on the empty town after the pipe check. A road tile and a pylon beside it
// are laid (drafted and built). With the no-zone tool, a click on an empty zoned tile frees it at once.
// With Demolish, one drag over the road and the pylon drafts taking both up ("1 road tile, 1 pylon"), and a click on a
// house (Show me brings it into view) bills its buy-back at its value. Then, with the no-zone tool, a click on the
// house's lot joins a project that bills its buy-back. Neither project is built.
async function checkDemolishAndDezone(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      return { error: JSON.stringify(result.exceptionDetails).slice(0, 400) };
    }
    return JSON.parse(result.result.value);
  };
  // whether a tile shows on the map, clear of the flyout (its bill grows as items are drafted) and the toolbar
  const showsFunction = `const canvas = document.querySelector('#map');
    const panelLeft = window.innerWidth - 400;
    const traysTop = document.querySelector('#build-trays').getBoundingClientRect().top - 60;
    const shows = (x, y) => {
      const point = page.tileClientPoint(x, y);
      return document.elementFromPoint(point.x, point.y) === canvas && point.x < panelLeft && point.y < traysTop;
    };`;
  const spot = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.selectNode(null);
    page.frameVillage();
    window.tinyTown.startProject();
    await wait(300);
    const town = page.app.town;
    const map = town.map;
    ${showsFunction}
    const at = (x, y) => y * map.width + x;
    const clearLand = (x, y) => map.tiles[at(x, y)] === 0 && map.buildingIds[at(x, y)] === null &&
      !(map.pylons && map.pylons[at(x, y)]) && !(map.pipes && map.pipes[at(x, y)]) && shows(x, y);
    // two clear land tiles side by side, the first below a road
    let pair = null;
    for (let y = 2; y < map.height - 2 && !pair; y++) {
      for (let x = 2; x < map.width - 3 && !pair; x++) {
        if (map.tiles[at(x, y - 1)] === 1 && clearLand(x, y) && clearLand(x + 1, y)) pair = { x, y };
      }
    }
    // an empty zoned tile shown on the map, nobody's claim
    let zoned = null;
    for (let index = 0; index < map.zones.length && !zoned; index++) {
      const x = index % map.width;
      const y = Math.floor(index / map.width);
      if (map.zones[index] !== 0 && map.tiles[index] === 0 && map.buildingIds[index] === null &&
        (!map.claims || map.claims[index] === null) && shows(x, y) && !(pair && y === pair.y && (x === pair.x || x === pair.x + 1))) {
        zoned = { x, y };
      }
    }
    const house = town.nodes.find(node => node.kind === 'residence' && node.lot && !node.gone);
    if (!pair || !house || !zoned) {
      window.tinyTown.leaveProject();
      return JSON.stringify({ spot: null, pair, house: Boolean(house), zoned });
    }
    page.draftItems([{ kind: 'addRoad', x: pair.x, y: pair.y }, { kind: 'addPylon', x: pair.x + 1, y: pair.y }]);
    await wait(100);
    document.querySelector('#build-commit').click();
    await wait(200);
    document.querySelector('[data-build-category="zones"]').click();
    document.querySelector('[data-build-tool="dezone"]').click();
    return JSON.stringify({ spot: pair, laid: map.tiles[at(pair.x, pair.y)] === 1 && Boolean(map.pylons[at(pair.x + 1, pair.y)]),
                            houseId: house.id, houseTile: { x: house.lot.x, y: house.lot.y }, zoned });
  })()`);
  if (!spot.spot) {
    return spot;
  }
  // Dezone an empty zoned tile: at once and free, with the town running
  await dragTiles(client, spot.zoned, spot.zoned);
  const dezoneEmpty = await evaluate(`(async () => {
    const page = window.tinyTown;
    const result = { paused: page.app.buildMode, items: page.currentDraft().items.length,
                     after: page.zoneAt(page.app.town.map, ${spot.zoned.x}, ${spot.zoned.y}) };
    document.querySelector('[data-build-category="demolish"]').click();
    return JSON.stringify(result);
  })()`);
  // Demolish: one drag over the road and the pylon
  await dragTiles(client, spot.spot, { x: spot.spot.x + 1, y: spot.spot.y });
  const removed = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const removals = page.currentDraft().items.filter(item => item.kind.startsWith('remove')).map(item => item.kind);
    // bring the house into view, right of the flyout
    page.showPlace(page.app.town.byId['${spot.houseId}'].lot);
    await wait(1500);
    ${showsFunction}
    return JSON.stringify({ removals, houseShows: shows(${spot.houseTile.x}, ${spot.houseTile.y}) });
  })()`);
  await dragTiles(client, spot.houseTile, spot.houseTile);
  const demolished = await evaluate(`(() => {
    const page = window.tinyTown;
    const bill = page.currentBill();
    const house = page.app.town.byId['${spot.houseId}'];
    const buyBack = bill.consequences.buyBacks.find(each => each.id === house.id);
    const text = document.querySelector('#build-bill').textContent;
    return JSON.stringify({ group: bill.demolition.text,
                            house: { buyBack: (bill.demolition.buildings.find(each => each.id === house.id) || {}).buyBack || 0,
                                     billed: buyBack ? buyBack.amount : 0, text: text.slice(0, 600) } });
  })()`);
  await saveShotBothThemes(client, 'build-demolish-bill');
  // Dezone under the house: its buy-back
  await evaluate(`(() => {
    const page = window.tinyTown;
    page.draftItems([]);
    document.querySelector('[data-build-category="zones"]').click();
    document.querySelector('[data-build-tool="dezone"]').click();
    return '""';
  })()`);
  await dragTiles(client, spot.houseTile, spot.houseTile);
  const dezoneHouse = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const bill = page.currentBill();
    const text = document.querySelector('#build-bill').textContent;
    const house = page.app.town.byId['${spot.houseId}'];
    const buyBack = bill.consequences.buyBacks.find(each => each.id === house.id);
    const result = { buyBack: buyBack ? buyBack.amount : 0, total: bill.total, listed: Boolean(buyBack && buyBack.by === 'dezone'),
                     paused: page.app.buildMode, stands: !house.gone, text: text.slice(0, 600) };
    page.draftItems([]);
    window.tinyTown.leaveProject();
    await wait(200);
    return JSON.stringify(result);
  })()`);
  return { spot: spot.spot, laid: spot.laid, removals: removed.removals, houseShows: removed.houseShows,
           group: demolished.group, house: demolished.house, dezoneEmpty, dezoneHouse };
}

// Build mode on a test town: finds a building that touches the road on one side only (shown on the screen, not under
// the build flyout), drafts taking those road tiles up with the Demolish tool (and the mouse), builds it and leaves build mode; the building should
// then be in the alerts as cut off.
async function checkCutOffAlert(client) {
  const evaluate = async expression => {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return JSON.parse(result.result.value);
  };
  const target = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.frameVillage();
    window.tinyTown.startProject();
    await wait(300);
    document.querySelector('[data-build-category="demolish"]').click();
    const town = page.app.town;
    const map = town.map;
    const canvas = document.querySelector('#map');
    const shows = (x, y) => {
      const point = page.tileClientPoint(x, y);
      return document.elementFromPoint(point.x, point.y) === canvas;
    };
    const isRoad = (x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height && map.tiles[y * map.width + x] === 1;
    for (const building of town.nodes) {
      if (!building.lot || building.gone || (building.kind !== 'residence' && building.kind !== 'firm')) continue;
      const lot = building.lot;
      const touching = [];
      for (let x = lot.x; x < lot.x + lot.w; x++) {
        if (isRoad(x, lot.y - 1)) touching.push({ x, y: lot.y - 1 });
        if (isRoad(x, lot.y + lot.h)) touching.push({ x, y: lot.y + lot.h });
      }
      for (let y = lot.y; y < lot.y + lot.h; y++) {
        if (isRoad(lot.x - 1, y)) touching.push({ x: lot.x - 1, y });
        if (isRoad(lot.x + lot.w, y)) touching.push({ x: lot.x + lot.w, y });
      }
      const first = touching[0];
      const last = touching[touching.length - 1];
      // on one side only, so one drag takes them all up
      const oneSide = touching.length && (touching.every(tile => tile.y === first.y) || touching.every(tile => tile.x === first.x));
      if (oneSide && touching.length <= 3 && touching.every(tile => shows(tile.x, tile.y)
          && !(tile.x === map.outside.x && tile.y === map.outside.y)) && !page.cutOffBuildings().includes(building)) {
        return JSON.stringify({ id: building.id, name: building.name, first, last, tiles: touching.length });
      }
    }
    return JSON.stringify(null);
  })()`);
  if (!target) {
    await evaluate(`(() => { window.tinyTown.leaveProject(); return '""'; })()`);
    return { target: null };
  }
  await dragTiles(client, target.first, target.last);
  const result = await evaluate(`(async () => {
    const page = window.tinyTown;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const bill = page.currentBill();
    // the Demolish tool takes up everything on the tile (a pylon or a pipe there too)
    const items = page.currentDraft().items.filter(item => item.kind === 'removeRoad').length;
    document.querySelector('#build-commit').click();
    await wait(200);
    window.tinyTown.leaveProject();
    await wait(600);
    const alerts = document.querySelector('#alerts');
    const button = alerts.querySelector('button[data-id="${target.id}"]');
    const text = alerts.textContent;
    let selected = null;
    if (button) {
      button.click();
      await wait(300);
      selected = page.app.selected && page.app.selected.id;
      page.selectNode(null);
    }
    return JSON.stringify({ items, canCommit: bill && bill.canCommit, alert: Boolean(button), selected,
                            mentions: text.includes(${JSON.stringify(target.name)}) && text.includes('cut off'),
                            bad: /undefined|NaN/.test(text), text: text.slice(0, 300) });
  })()`);
  // the road goes back, so the checks after this one still have trucks on their way
  await evaluate(`(() => {
    const page = window.tinyTown;
    const [first, last] = [${JSON.stringify(target.first)}, ${JSON.stringify(target.last)}];
    for (let y = first.y; y <= last.y; y++) {
      for (let x = first.x; x <= last.x; x++) page.buildRoad(page.app.town, x, y);
    }
    return '""';
  })()`);
  return Object.assign({ target }, result);
}

// Download: clicks the button (catching the file it would save), reads the file back and checks loadTown accepts it.
// Then the same save with a wrong format number, given to "Load from file", should be refused with loadTown's message,
// keeping the town on the page.
async function checkDownloadAndLoad(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      window.tinyTown.openTool('fly-new-game');
      await wait(300);
      const caught = [];
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { caught.push({ href: this.href, name: this.download }); };
      document.querySelector('#a-download').click();
      HTMLAnchorElement.prototype.click = click;
      const file = caught[0];
      let text = '';
      let accepted = false;
      let households = null;
      if (file) {
        text = await (await fetch(file.href)).text();
        try {
          const loaded = page.loadTown(text);
          accepted = true;
          households = loaded.nodes.filter(node => node.kind === 'household' && !node.gone).length;
        } catch (error) {
          accepted = 'refused: ' + error.message;
        }
      }
      const townBefore = page.app.town;
      const saved = JSON.parse(text);
      saved.format = 999;
      const transfer = new DataTransfer();
      transfer.items.add(new File([JSON.stringify(saved)], 'wrong-format.json', { type: 'application/json' }));
      const input = document.querySelector('#load-file');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
      await wait(800);
      const message = document.querySelector('#load-message');
      const result = { name: file && file.name, length: text.length, accepted, households,
                       townHouseholds: townBefore.nodes.filter(node => node.kind === 'household' && !node.gone).length,
                       refusal: message.hidden ? '' : message.textContent, kept: page.app.town === townBefore };
      window.tinyTown.closeFlyout();
      return JSON.stringify(result);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// The automatic save: pauses the town, opens and leaves build mode (which writes the save), waits for it to be
// written, reloads the page and reads the town it continued.
async function checkReload(client) {
  const before = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      if (page.app.playing) document.querySelector('#play').click();
      window.tinyTown.startProject();
      await wait(200);
      window.tinyTown.leaveProject();
      const written = await page.autosaveSettled();
      const town = page.app.town;
      return JSON.stringify({ written, minute: town.street.minute, day: window.tinyTown.clockShown().split(' · ')[0],
                              households: town.nodes.filter(node => node.kind === 'household' && !node.gone).length });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  const saved = JSON.parse(before.result.value);
  await client.send('Page.reload');
  await sleep(3000);
  const after = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ continued: window.tinyTown.continued,
                                  households: window.tinyTown.app.town.nodes.filter(node => node.kind === 'household' && !node.gone).length,
                                  day: window.tinyTown.clockShown().split(' · ')[0],
                                  notice: document.querySelector('#notice').textContent })`,
    returnByValue: true,
  });
  return { saved, after: JSON.parse(after.result.value) };
}

// Opens the game's own page, as built, and reads whether it runs: the clock's text a second apart (at 5×), how many
// different colours the map has, and whether any of the test's hooks are in it.
async function checkGamePage(client) {
  await client.send('Page.navigate', { url: 'file://' + GAME_PAGE });
  await sleep(SECONDS * 1000);
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const clock = () => document.querySelector('#s-time-note').textContent + ' · ' + document.querySelector('#s-time').textContent;
      document.querySelector('.speeds button[data-speed="5"]').click();
      const before = clock();
      await new Promise(resolve => setTimeout(resolve, 3000));
      const map = document.querySelector('#map');
      const pixels = map.getContext('2d').getImageData(0, 0, map.width, map.height).data;
      const colours = new Set();
      for (let at = 0; at < pixels.length; at += 4 * 97) colours.add(pixels[at] + ',' + pixels[at + 1] + ',' + pixels[at + 2]);
      return JSON.stringify({ before, after: clock(), colours: colours.size, hooks: 'tinyTown' in window || 'trafficLab' in window });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

const errors = [];

// Starts a headless Chrome of its own (a fresh profile, so its storage is empty) at 1400×900, listening for errors.
async function startChrome() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'city-game-exp-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`, 'about:blank'], { stdio: 'ignore' });
  // stops it, and waits for it to exit before removing its profile, which it writes to until the end
  async function stop() {
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill();
    await exited;
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  try {
    // Chrome picks a free port and writes it in its profile
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await sleep(100);
    await sleep(100);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const client = await connect(await findPageSocket(port), function (method, params) {
      if (method === 'Runtime.exceptionThrown') {
        const details = params.exceptionDetails;
        errors.push((details.exception && details.exception.description) || details.text);
      }
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
        errors.push('console.error: ' + params.args.map(arg => arg.value ?? arg.description).join(' '));
      }
    });
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    return { client, profileDir, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Opens the page under test (with the test's hooks) in a Chrome, and lets it run for a few seconds.
async function openTestPage(browser, html) {
  const testPage = path.join(browser.profileDir, 'page-under-test.html');
  fs.writeFileSync(testPage, html);
  await browser.client.send('Page.navigate', { url: 'file://' + testPage });
  await sleep(SECONDS * 1000);
}

// The checks on Riverside, from the page's first opening to the road tools.
async function checkRiverside(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ clock: window.tinyTown.clockShown(),
                                  unemployed: document.querySelector('#s-unemp')?.textContent,
                                  people: document.querySelector('#s-people')?.textContent,
                                  title: document.title })`,
    returnByValue: true,
  });
  const numbers = JSON.parse(read.result.value);
  const opening = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ picker: document.querySelector('#town').value,
                                  households: window.tinyTown.app.town.nodes.filter(node => node.kind === 'household').length,
                                  firstTown: document.querySelector('#town option')?.value })`,
    returnByValue: true,
  });
  const opened = JSON.parse(opening.result.value);
  console.log('page:', numbers, 'opened on:', opened);
  if (errors.length) {
    console.log('errors so far:', errors.slice(0, 3).join(' | '));
  }
  await startTown(client, 'riverside');
  const walking = await watchPeople(client);
  console.log('people:', walking);
  const card = await clickABuilding(client);
  console.log('card:', card);
  const tabs = await checkEveryTab(client, walking.walker);
  for (const tab of tabs) {
    console.log(`tab: ${tab.kind} ${tab.node} / ${tab.tab}${tab.bad ? ' BAD: ' + tab.sample : ''}`);
  }
  const stops = await checkPersonStops(client, walking.walker);
  console.log('person:', stops);
  const days = await watchDays(client);
  console.log('days:', days);
  const rounds = await findRound(client);
  console.log('"round", "check-in" or "wellbeing" on the page:', rounds.length ? rounds : 'none');
  const removed = await findRemovedScreens(client);
  console.log('removed screens:', removed.found.length ? removed.found : 'none found', '· menu:', removed.views.join(', '),
    '· towns:', removed.towns.join(', '));
  const views = await checkTabs(client);
  console.log('tabs:', views);
  const graphView = await checkGraph(client);
  console.log('graph:', JSON.stringify(graphView));
  const labView = await checkLab(client);
  console.log('traffic tab:', JSON.stringify({ drawn: labView.drawn, lanes: labView.page.lanes, sameEngine: labView.page.sameEngine, controls: labView.page.controls, selected: labView.vehicle.selected, why: labView.vehicle.why, junction: { id: labView.junction.id, moves: labView.junction.moves }, clock: labView.clock }));
  const whyAndTrends = await checkWhyAndTrends(client);
  console.log('why and trends:', JSON.stringify(whyAndTrends));
  const staffText = await checkStaffText(client);
  console.log('staff text:', JSON.stringify(staffText));
  const finances = await checkFinances(client);
  console.log('finances:', JSON.stringify(finances));
  const riversideBadges = await checkRiversideBadges(client);
  console.log('Riverside badges:', JSON.stringify(riversideBadges));
  const claims = await checkClaims(client);
  console.log('claims:', JSON.stringify(claims));
  const overlays = await checkOverlays(client);
  for (const overlay of overlays) {
    console.log(`overlay: ${overlay.kind}${overlay.bad ? ' BAD: ' + overlay.sample : ''}`);
  }
  const power = await checkPowerOverlay(client);
  console.log('power overlay:', JSON.stringify(power));
  const work = await checkWorkPages(client);
  console.log('work and businesses:', JSON.stringify(work));
  const goodsMap = await checkGoodsMap(client);
  console.log('goods map:', JSON.stringify(goodsMap));
  const wants = await checkWants(client);
  console.log('wants:', wants);
  const cutOff = await checkCutOffAlert(client);
  console.log('cut-off alert:', cutOff);
  const moving = await checkMovingInBuildMode(client);
  console.log('moving in a project:', JSON.stringify(moving));
  const files = await checkDownloadAndLoad(client);
  console.log('download and load:', files);
  const reload = await checkReload(client);
  console.log('reload:', JSON.stringify(reload));
  const roadTools = await checkRoadTools(client);
  console.log('road tools:', JSON.stringify({ overlay: roadTools.overlay.lastHour ? roadTools.overlay.lastHour.lanes : roadTools.overlay, truck: roadTools.truck, car: roadTools.car ? roadTools.car.selected : null, spot: roadTools.spot, roadType: roadTools.roadType, control: roadTools.control }));
  // the speed buttons are settings.jsonc time.speeds (1× 2× 3× 5×, owner 19 Dec 2026), and nothing else; pressing 5× runs
  // at 5×
  const speedRead = await client.send('Runtime.evaluate', {
    expression: `(function () {
      const labels = [...document.querySelectorAll('.speeds button')].map(button => button.textContent);
      const five = [...document.querySelectorAll('.speeds button')].find(button => button.dataset.speed === '5');
      if (five) five.click();
      const speed = window.tinyTown.app.speed;
      const standard = [...document.querySelectorAll('.speeds button')].find(button => button.dataset.speed === '1');
      if (standard) standard.click();
      return JSON.stringify({ labels, speed });
    })()`,
    returnByValue: true,
  });
  const speeds = JSON.parse(speedRead.result.value);
  console.log('speeds:', speeds);
  return { numbers, opened, walking, card, tabs, stops, days, rounds, removed, views, graphView, labView, whyAndTrends, staffText,
    finances, riversideBadges, claims, overlays, power, work, goodsMap, wants, cutOff, moving, files, reload, roadTools, speeds };
}

// The checks on the empty town: projects, zones and the first buildings, then the game's own page.
async function checkEmptyTown(client) {
  const empty = await startEmptyTown(client);
  console.log('empty town:', empty);
  let building = null;
  let zoning = null;
  let growth = null;
  let noRoad = null;
  let ghost = null;
  let transformer = null;
  let townWater = null;
  let pylons = null;
  let pipes = null;
  let demolishing = null;
  if (empty.found) {
    building = await checkBuildMode(client, empty.found);
    console.log('build mode:', JSON.stringify(building));
    zoning = await checkZoneTool(client, empty.found);
    console.log('zone tool:', zoning);
    noRoad = await checkNoRoadWarning(client, empty.found);
    console.log('no road near enough:', noRoad);
    ghost = await checkZoneGhost(client);
    console.log('zone ghost:', ghost);
    growth = await checkGrowth(client, empty.found);
    console.log('growth:', growth);
    transformer = await checkTransformer(client);
    console.log('transformer:', JSON.stringify(transformer));
    townWater = await checkTownWater(client);
    console.log('town water:', JSON.stringify(townWater));
    pylons = await checkPylons(client);
    console.log('pylons:', JSON.stringify(pylons));
    pipes = await checkPipes(client);
    console.log('pipes:', JSON.stringify(pipes));
    demolishing = await checkDemolishAndDezone(client);
    console.log('demolish and dezone:', JSON.stringify(demolishing));
  }
  const emptyGoods = await checkGoodsMap(client);
  const budget = await checkBudget(client);
  console.log('budget:', budget);
  const site = await checkConstructionSite(client);
  console.log('building site:', site);
  const gamePage = await checkGamePage(client);
  console.log('the game’s own page:', JSON.stringify(gamePage));
  return { empty, building, zoning, growth, noRoad, ghost, transformer, townWater, pylons, pipes, demolishing, budget, emptyGoods, site, gamePage };
}

// The two halves share nothing, so each has a browser of its own and they run at the same time.
const browsers = await Promise.all([startChrome(), startChrome()]);
try {
  const html = await buildPage('tests/page-hooks.js', MINIFY);
  await Promise.all(browsers.map(browser => openTestPage(browser, html)));
  const [riverside, emptyTown] = await Promise.all([checkRiverside(browsers[0].client), checkEmptyTown(browsers[1].client)]);
  const {
    opened, walking, card, tabs, stops, days, rounds, removed, views, graphView, labView, whyAndTrends, staffText, finances,
    riversideBadges, claims, overlays, power, work, goodsMap, wants, cutOff, moving, files, reload, roadTools, speeds,
  } = riverside;
  const {
    empty, building, zoning, growth, noRoad, ghost, transformer, townWater, pylons, pipes, demolishing, budget, emptyGoods, site, gamePage,
  } = emptyTown;
  for (const browser of browsers) browser.client.close();
  const badTabs = tabs.filter(tab => tab.bad);
  const kindsChecked = new Set(tabs.map(tab => tab.kind));
  if (errors.length) {
    console.log('JavaScript errors:\n  ' + errors.join('\n  '));
    process.exitCode = 1;
  } else if (gamePage.hooks || gamePage.before === gamePage.after || !/^Day \d+ · \d\d:\d\d/.test(gamePage.after) || gamePage.colours < 5) {
    console.log('The game’s own page (city-game-exp.html) did not run, or has the test’s hooks in it: ' + JSON.stringify(gamePage));
    process.exitCode = 1;
  } else if (opened.picker !== 'empty' || opened.households !== 0 || opened.firstTown !== 'empty') {
    console.log('The page did not open on the empty map, or the New game picker does not offer it first.');
    process.exitCode = 1;
  } else if (!walking.walkersFirst || !walking.moved) {
    console.log('Nobody walked on the map at 1× (no walkers drawn, or none moved in a couple of seconds).');
    process.exitCode = 1;
  } else if (!card.open || !card.title || card.length < 200) {
    console.log('Clicking a building on the map did not open its card with content.');
    process.exitCode = 1;
  } else if (badTabs.length || !['firm', 'household', 'residence', 'person'].every(kind => kindsChecked.has(kind))) {
    console.log('A card tab showed "undefined" or "NaN", or a business, household, home or person card wasn’t checked.');
    process.exitCode = 1;
  } else if (!stops.rows.length || !stops.title || !stops.title.includes(stops.name)) {
    console.log('A person’s card did not list their stops today.');
    process.exitCode = 1;
  } else if (days.dayAfter !== days.dayBefore + 1 || !days.shownBefore.startsWith(`Day ${days.dayBefore + 1} · 23:5`)
    || !days.shownAfter.startsWith(`Day ${days.dayAfter + 1} · 00:`)) {
    console.log('The top bar’s day did not go up by one at midnight, or did not show the street day + 1.');
    process.exitCode = 1;
  } else if (rounds.length) {
    console.log('The word "round", "check-in" or "wellbeing" shows on the page.');
    process.exitCode = 1;
  } else if (removed.found.length) {
    console.log('A removed screen can still be reached: ' + removed.found.join('; '));
    process.exitCode = 1;
  } else if (!views.graphShown) {
    console.log('The Economy graph did not draw.');
    process.exitCode = 1;
  } else if (labView.drawn < 1000 || !labView.page.sameEngine || labView.page.lanes < 10) {
    console.log('The Traffic page did not draw the town’s own lanes.');
    process.exitCode = 1;
  } else if (labView.page.controls.some(each => /^(lab-network|lab-demand|lab-hour|lab-play|lab-restart|Play|Pause|Restart|Run an hour|Real time|[1-5]×)$/.test(each))
    || /Run an hour|test network|Demand/.test(labView.page.text)) {
    console.log(`The Traffic page still has a lab control: ${labView.page.controls.join(', ')}.`);
    process.exitCode = 1;
  } else if (labView.stoppedId === null || !labView.vehicle.selected || labView.vehicle.selected.id !== labView.stoppedId
    || labView.vehicle.why.length < 10 || /undefined|NaN/.test(labView.vehicle.text)) {
    console.log(`A stopped vehicle clicked on the Traffic tab did not explain itself: ${JSON.stringify(labView.vehicle)}.`);
    process.exitCode = 1;
  } else if (labView.junction.moves < 3 || labView.junction.moves !== labView.junction.expected || /undefined|NaN/.test(labView.junction.text)) {
    console.log(`A junction on the Traffic tab did not list its movements: ${JSON.stringify(labView.junction)}.`);
    process.exitCode = 1;
  } else if (!(labView.clock.after > labView.clock.before)) {
    console.log('The town’s clock did not run while the Traffic tab was open.');
    process.exitCode = 1;
  } else if (graphView.drawn < 1000 || graphView.framed.nodes < 5) {
    console.log('The Economy graph tab did not draw its nodes.');
    process.exitCode = 1;
  } else if (!graphView.framed.settled || graphView.framed.smallestGap < graphView.framed.minimumGap - 1) {
    console.log(`The Economy graph's layout did not settle with every node at least ${graphView.framed.minimumGap} apart.`);
    process.exitCode = 1;
  } else if (!graphView.framed.framing || !graphView.framed.allInside) {
    console.log('The Economy graph did not frame every node inside its canvas.');
    process.exitCode = 1;
  } else if (!(graphView.zoomed.scale > graphView.framed.scale * 1.2) || graphView.zoomed.framing) {
    console.log('The wheel over the Economy graph did not zoom it in.');
    process.exitCode = 1;
  } else if (!graphView.refit.framing || !graphView.refit.allInside || Math.abs(graphView.refit.scale - graphView.framed.scale) > graphView.framed.scale * 0.1) {
    console.log('Fit did not frame every node of the Economy graph again.');
    process.exitCode = 1;
  } else if (graphView.clicked.selected !== graphView.target.id || !graphView.clicked.open || !graphView.clicked.title.includes(graphView.target.name)) {
    console.log('Clicking a business on the Economy graph did not select it and open its card.');
    process.exitCode = 1;
  } else if (!views.town.shown || views.town.bad || !views.town.chartWidth || !views.town.news || views.town.priceRows < 5) {
    console.log('The Town tab did not show its chart, news and prices, or showed "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (!views.closed) {
    console.log('A full-screen page’s close button did not go back to the map, or the bar was not under the page.');
    process.exitCode = 1;
  } else if (!views.tools.open || views.tools.bad || !views.tools.openBusiness || !views.tools.buildHomes
    || !views.tools.worldEvents || views.tools.numbersLength < 1000) {
    console.log('The debug tool is missing "Open a business", "Build homes", the world events or "All the numbers".');
    process.exitCode = 1;
  } else if (!whyAndTrends.why.length || whyAndTrends.why.some(entry => !entry.first || entry.bad)) {
    console.log('A business card’s Overview did not start with its status pill, or it showed "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (whyAndTrends.why.some(entry => !entry.lines.of || entry.lines.drawn !== entry.lines.of)) {
    console.log('A business card did not draw every working line with its recipe, what it made today and the one thing holding it back: '
      + JSON.stringify(whyAndTrends.why.map(entry => [entry.name, entry.lines])));
    process.exitCode = 1;
  } else if (!whyAndTrends.recipeClick || !whyAndTrends.recipeClick.shown || whyAndTrends.recipeClick.chosen !== whyAndTrends.recipeClick.good) {
    console.log('A click on an input in a working line’s recipe did not open the goods map at that good: ' + JSON.stringify(whyAndTrends.recipeClick));
    process.exitCode = 1;
  } else if (whyAndTrends.why.some(entry => entry.yesterday || entry.bigNumbers < 4 || entry.bigNumbers > 8)) {
    console.log('A business card’s Overview said "yesterday", or didn’t show about six big numbers: '
      + JSON.stringify(whyAndTrends.why.map(entry => [entry.name, entry.bigNumbers, entry.yesterday])));
    process.exitCode = 1;
  } else if (!whyAndTrends.lastHourShown || !whyAndTrends.lastHourChanged || !/sold.*last 12 hours$/.test(whyAndTrends.barsTitle)) {
    console.log('The business cards should show "sold in the last hour", changing from one street hour to the next, and bars titled "… sold, last 12 hours": ' + JSON.stringify({ shown: whyAndTrends.lastHourShown, changed: whyAndTrends.lastHourChanged, title: whyAndTrends.barsTitle }));
    process.exitCode = 1;
  } else if (whyAndTrends.days < 3 || !whyAndTrends.rows || whyAndTrends.withTrend !== whyAndTrends.rows || whyAndTrends.bad) {
    console.log('After a few days of prices, not every row of the price table had a trend line (or it showed "undefined" or "NaN").');
    process.exitCode = 1;
  } else if (!staffText.cards.length || staffText.same !== staffText.cards.length) {
    console.log('A business card’s Overview staff tile and its Workers tab did not show the same staff text, as "1/1 (3 max)".');
    process.exitCode = 1;
  } else if (!claims.claimers || !claims.matches || !claims.card || claims.card.selected !== claims.farm
    || !claims.card.landTile || claims.card.bad || !claims.bill || !claims.bill.items || !claims.bill.cuts.length
    || !/^cuts \d+ tiles? from .+ \(output −\d+%\)$/.test(claims.bill.cuts[0]) || !claims.bill.shown || claims.bill.bad) {
    console.log('On Riverside, the farms’ and logging camp’s land was not drawn as the engine claims it, a click on a field did not open its farm’s card with "N tiles: M% of a full farm", or a road drafted across the fields did not say "Cuts N tiles from … (output −M%)" on the bill: ' + JSON.stringify(claims).slice(0, 500));
    process.exitCode = 1;
  } else if (overlays.length !== 9 || overlays.some(overlay => overlay.bad)) {
    console.log('An overlay did not show its key, or its key showed "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (!power.spot || !power.spot.point || !power.spot.keyShown) {
    console.log('On Riverside, the Power overlay did not show its key, or no grid land was found on the screen to hover over.');
    process.exitCode = 1;
  } else if (!power.hovered.shown.hovered || power.hovered.shown.number !== power.spot.grid || !power.hovered.dial
    || !power.hovered.matches || power.hovered.percent || !power.hovered.price || !power.hovered.sources
    || !power.hovered.chips.length || power.hovered.bad || !power.hovered.water.dial || !power.hovered.water.litres
    || power.hovered.water.percent || power.hovered.water.bad) {
    console.log('On Riverside, hovering over a grid did not show its dial in kW with the engine’s numbers, the price a kWh and its sources (no percentage), the map’s grid chips, or the Water overlay’s dial in litres an hour: ' + JSON.stringify(power.hovered).slice(0, 400));
    process.exitCode = 1;
  } else if (!power.hovered.matchesLastHour || power.hovered.chart < 12 || !power.hovered.stack || !power.hovered.stack.blocks
    || !power.hovered.stack.line) {
    console.log('On Riverside, the Power overlay’s dial did not read the grid’s last hour from gridReport, or its 24-hour chart (a bar an hour) or offer stack (a block per source, a line at what is in use) did not draw: ' + JSON.stringify({ lastHour: power.hovered.lastHour, using: power.hovered.using, chart: power.hovered.chart, stack: power.hovered.stack }));
    process.exitCode = 1;
  } else if (!power.hovered.water.chips.length
    || !power.hovered.water.chips.every(text => /^Water network \d+ · ([\d,]+ of [\d,]+ litres an hour|no supply|short by .+)$/.test(text))) {
    console.log('On Riverside, the Water overlay did not draw a chip per water network, as "Water network N · X of Y litres an hour": ' + JSON.stringify(power.hovered.water.chips));
    process.exitCode = 1;
  } else if (goodsMap.bad || goodsMap.wrong.length || emptyGoods.wrong.length || goodsMap.cards !== goodsMap.goods || goodsMap.cards < 8) {
    console.log('The goods map did not show every good with bars matching the town’s figures: ' + JSON.stringify({ goodsMap, emptyGoods }));
    process.exitCode = 1;
  } else if (goodsMap.places !== emptyGoods.places) {
    console.log('The goods map is not the same picture in two towns: ' + JSON.stringify({ riverside: goodsMap.places, empty: emptyGoods.places }));
    process.exitCode = 1;
  } else if (!goodsMap.lit || !goodsMap.dim || goodsMap.recipes < 4) {
    console.log('A click on meals did not light produce, dim timber and list its recipes: ' + JSON.stringify(goodsMap));
    process.exitCode = 1;
  } else if (!work.open || work.bad || !(work.out > 0) || work.groups.reduce((sum, group) => sum + group[1], 0) !== work.out
    || !work.person || work.person.selected !== work.person.asked || work.person.view !== 'map') {
    console.log('The Work page’s groups did not add up to the people out of work, or a name did not open its card on the map: ' + JSON.stringify(work));
    process.exitCode = 1;
  } else if (work.businesses.bad || work.businesses.wrong.length || work.businesses.listed !== work.businesses.standing
    || (work.shown && (work.shown.view !== 'map' || !work.shown.place))) {
    console.log('The Businesses page did not list every business once under its main cause, or Show me did not frame a place on the map: ' + JSON.stringify(work));
    process.exitCode = 1;
  } else if (!wants.open || wants.bad || wants.length < 20 || wants.rows !== wants.meant) {
    console.log('"What the town wants" did not render one row per want without "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (!wants.heldBack || !wants.heldBack.includes('holding the town back')) {
    console.log('"What the town wants" did not show its "What’s holding the town back" section.');
    process.exitCode = 1;
  } else if (!cutOff.target) {
    console.log('No building touching the road on one side only was found on screen for the cut-off alert check.');
    process.exitCode = 1;
  } else if (cutOff.items !== cutOff.target.tiles || !cutOff.canCommit || !cutOff.alert || !cutOff.mentions || cutOff.bad
    || cutOff.selected !== cutOff.target.id) {
    console.log('Taking up the road by a building in a project did not put it in the alerts as cut off (selectable).');
    process.exitCode = 1;
  } else if (files.accepted !== true || !/-day-\d+\.json$/.test(files.name || '') || files.households !== files.townHouseholds) {
    console.log('Download did not give a file named after the town and day that loadTown accepts with the same households.');
    process.exitCode = 1;
  } else if (!files.kept || !files.refusal.includes('save format 999') || !files.refusal.includes('Your town is still here')) {
    console.log('A file with a wrong format number was not refused with its message, or the town was not kept.');
    process.exitCode = 1;
  } else if (!reload.saved.written || reload.after.continued.minute !== reload.saved.minute
    || reload.after.continued.households !== reload.saved.households || reload.after.day !== reload.saved.day
    || !reload.after.notice.includes('Continued your saved town from day')) {
    console.log('After the automatic save, reloading the page did not continue the town as it was.');
    process.exitCode = 1;
  } else if (roadTools.overlay.error || roadTools.overlay.bad || roadTools.overlay.lastHour.buttons !== 2 || !/km\/h/.test(roadTools.overlay.lastHour.text)
    || !/last hour/.test(roadTools.overlay.lastHour.text) || !/yesterday/.test(roadTools.overlay.yesterday.text) || roadTools.overlay.lastHour.lanes < 1) {
    console.log(`The Traffic overlay did not draw the lanes and its key in km/h, last hour then yesterday: ${JSON.stringify(roadTools.overlay)}.`);
    process.exitCode = 1;
  } else if (!roadTools.truck || roadTools.truck.selected !== 'truck' || !/Truck/.test(roadTools.truck.text)
    || !/(Its loads|going back|got where it was going)/.test(roadTools.truck.text) || /undefined|NaN/.test(roadTools.truck.text)) {
    console.log(`A truck clicked on the map did not open its card: ${JSON.stringify(roadTools.truck)}.`);
    process.exitCode = 1;
  } else if (!roadTools.car || !/driving|In their car/.test(roadTools.car.text) || /undefined|NaN/.test(roadTools.car.text)) {
    console.log(`A car clicked on the map did not open its driver's card saying they are driving: ${JSON.stringify(roadTools.car)}.`);
    process.exitCode = 1;
  } else if (!roadTools.spot || roadTools.spot.tool !== 'upgradeRoad' || roadTools.spot.options !== 4 || !roadTools.roadType
    || roadTools.roadType.items.filter(item => item.kind === 'roadType' && item.type === 'oneWay' && item.dir === 'E').length !== 3
    || Math.abs(roadTools.roadType.total - 3 * roadTools.roadType.price) > 0.01 || !roadTools.roadType.canCommit
    || !/one-way street 3/.test(roadTools.roadType.row) || roadTools.roadType.bad) {
    console.log(`The Upgrade tool did not draft and bill three one-way tiles: ${JSON.stringify({ spot: roadTools.spot, roadType: roadTools.roadType })}.`);
    process.exitCode = 1;
  } else if (!roadTools.avenue || roadTools.avenue.roads !== 8 || roadTools.avenue.types !== 4
    || Math.abs(roadTools.avenue.total - 8 * roadTools.avenue.price) > 0.01) {
    console.log(`The Road tool did not lay and bill a 4-tile avenue as 8 tiles of road: ${JSON.stringify(roadTools.avenue)}.`);
    process.exitCode = 1;
  } else if (roadTools.control && (!roadTools.control.paint.pavements || !roadTools.control.paint.crossings || !roadTools.control.paint.stopLines
    || Object.values(roadTools.control.paint.lights).reduce((sum, count) => sum + count, 0) < 3)) {
    console.log(`The map did not paint pavements, crossings, stop lines and a light for each approach: ${JSON.stringify(roadTools.control.paint)}.`);
    process.exitCode = 1;
  } else if (!roadTools.control || roadTools.control.items.length !== 1 || roadTools.control.items[0].control !== 'signal'
    || Math.abs(roadTools.control.total - roadTools.control.price) > 0.01 || !/lights 1/.test(roadTools.control.row) || roadTools.control.bad
    || !roadTools.control.upkeep || !(roadTools.control.upkeep[1] > roadTools.control.upkeep[0])
    || Math.abs(roadTools.control.fall - roadTools.control.price) > 0.01 || roadTools.control.set !== 'signal' || roadTools.control.signs < 1) {
    console.log(`The Junction tool did not draft, bill and build lights, or the map did not draw their sign: ${JSON.stringify(roadTools.control)}.`);
    process.exitCode = 1;
  } else if (finances.cards.some(card => card.bad || !card.bigNumbers || card.reserveOnTop
    || card.grey > (card.lines === 1 ? FINANCES_GREY_MOST : 1 + 2 * card.lines))) {
    console.log('A Finances tab did not start with money left, profit a day and profit yesterday, put "reserve" in its top row, or had too many grey paragraphs: ' + JSON.stringify(finances.cards));
    process.exitCode = 1;
  } else if (!finances.why.length || !/^Losing \$13 a day/.test(finances.why[0])) {
    console.log('A business losing money did not say why in a line on its Finances tab: ' + JSON.stringify(finances.why));
    process.exitCode = 1;
  } else if (moving.entered || moving.toolOnEntry !== null || !(moving.panned > 60) || moving.selected !== moving.target
    || !moving.cardOpen) {
    console.log('With no build tool, a drag did not pan the map, or a click on a building did not open its card: ' + JSON.stringify(moving));
    process.exitCode = 1;
  } else if (moving.pausedByZones || !moving.pausedByRoad) {
    console.log('A zone tool paused the town, or the road tool did not: ' + JSON.stringify(moving));
    process.exitCode = 1;
  } else if (moving.toolChosen !== 'road' || !(moving.zoomedBy > 1.2)) {
    console.log('With the road tool chosen, the wheel did not zoom the map: ' + JSON.stringify(moving));
    process.exitCode = 1;
  } else if (moving.afterFirstEscape.tool !== null || moving.afterFirstEscape.buildMode || moving.afterSecondEscape.tray) {
    console.log('Escape did not drop the tool and close the empty project, then close the tray: ' + JSON.stringify(moving));
    process.exitCode = 1;
  } else if (speeds.labels.join(' ') !== '1× 2× 3× 5×' || speeds.speed !== 5) {
    console.log('The speed buttons are not exactly 1× 2× 3× 5×, or 5× did not set the speed.');
    process.exitCode = 1;
  } else if (!empty.found) {
    console.log('No clear place beside the empty town’s road out was found on the screen for the build mode check.');
    process.exitCode = 1;
  } else if (!building.before.mapFills || building.before.covering.length) {
    console.log('With nothing open, the map did not take the whole page but for the bar: ' + JSON.stringify(building.before));
    process.exitCode = 1;
  } else if (building.before.toolOnEntry !== null || building.before.pausedOnEntry || building.before.pausedByTray
    || building.before.toolAfter !== 'road' || !building.before.buildMode || !building.before.panel || !/^Project \d+$/.test(building.before.name)) {
    console.log('Choosing the Road tool (and nothing before it) did not start a named project and pause the town: ' + JSON.stringify(building.before));
    process.exitCode = 1;
  } else if (!building.aside.running || !building.aside.hidden || building.aside.kept !== 3 || building.aside.back !== 3) {
    console.log('Set aside did not keep the project and let the town run, or the next tool did not bring it back: ' + JSON.stringify(building.aside));
    process.exitCode = 1;
  } else if (building.drafted.items !== 3 || building.drafted.total !== 300 || !building.drafted.hasRow
    || building.drafted.bad || !building.drafted.canCommit || !building.drafted.commitEnabled) {
    console.log('Dragging a 3-tile road did not show "Road, 3 tiles" and $300 on the bill, ready to build, without undefined or NaN.');
    process.exitCode = 1;
  } else if (building.drafted.afterUndo !== 0 || building.drafted.afterRedo !== 3) {
    console.log('Undo and redo did not change the draft’s item count (the drag is one step: 3 → 0 → 3).');
    process.exitCode = 1;
  } else if (building.drafted.minute !== building.before.minute) {
    console.log('The street clock moved while a project was open.');
    process.exitCode = 1;
  } else if (!building.built.roads.every(Boolean) || Math.abs(building.built.fall - 300) > 1e-6 || building.built.itemsAfter !== 0) {
    console.log('Build did not lay the 3 road tiles, take $300 from the fund and empty the draft.');
    process.exitCode = 1;
  } else if (!building.built.kept || building.built.kept.name !== 'Mill Lane' || building.built.kept.cost !== 300
    || !building.built.notice.includes('Built Mill Lane')) {
    console.log('The project built was not kept, and named in a notice, by the name typed in: ' + JSON.stringify(building.built));
    process.exitCode = 1;
  } else if (building.built.buildMode || building.built.panel || !(building.built.minuteAfterLeaving > building.built.minuteInBuild)) {
    console.log('Build did not close the project and let the street clock run again.');
    process.exitCode = 1;
  } else if (zoning.before.paused || zoning.before.panel || !zoning.before.trayOpen || !zoning.zoned.zones.every(zone => zone === 'commercial')
    || zoning.zoned.outside !== 'none' || zoning.zoned.fund !== zoning.before.fund) {
    console.log('The commercial zone tool did not zone the dragged rectangle (and only it) at once and free, with the town running: ' + JSON.stringify(zoning));
    process.exitCode = 1;
  } else if (zoning.conditioned.painted !== 'lowDensity' || zoning.conditioned.stillZoned !== 'commercial' || !/houses and small shops/.test(zoning.conditioned.hint)
    || !/Low density9 tiles/.test(zoning.conditioned.key) || zoning.cleared.painted !== '' || zoning.cleared.stillPaused || zoning.cleared.tool !== null) {
    console.log('Low density was not painted over the zone, named in the key and the hint, and taken off again: ' + JSON.stringify(zoning));
    process.exitCode = 1;
  } else if (!ghost || !ghost.spot || ghost.wide !== 'fits a café' || !ghost.inside || ghost.thin !== 'too small for anything yet' || !ghost.shown) {
    console.log('FAIL: the zone tool\'s ghost should say a 10×2 commercial strip fits a café (inside it) and a 10×1 strip is too small, and Show me should outline its place: ' + JSON.stringify(ghost));
    process.exitCode = 1;
  } else if (!noRoad.before.shown || firstNumber(noRoad.before.text) !== 12 || !noRoad.before.text.includes('can’t be built on yet')
    || (noRoad.after.shown && !(firstNumber(noRoad.after.text) < 12))) {
    console.log('Zoning land far from a road did not show "12 zoned tiles have no road near enough", or a road beside it did not clear it.');
    process.exitCode = 1;
  } else if (!growth || !growth.count) {
    console.log('No building went up on the empty town within two street days of a road and zones.');
    process.exitCode = 1;
  } else if (transformer.before.transformers !== 0 || transformer.before.share !== 0 || !transformer.before.homes
    || transformer.before.withBadge !== transformer.before.homes
    || !/^⚡ Grid \d+ has no power: \d+ homes?.*Show me$/.test(transformer.before.alert)) {
    console.log('Before a transformer, a settler’s home that went without power did not show the "power short" disc, or no alert named its grid with no power: ' + JSON.stringify(transformer.before));
    process.exitCode = 1;
  } else if (!/^💧 Water network \d+ has no water: \d+ homes?.*Show me$/.test(transformer.before.water.alert)
    || !transformer.before.water.overlay || transformer.before.water.overlay.key !== transformer.before.water.key
    || transformer.before.water.overlay.good !== 'water' || /undefined|NaN|%/.test(transformer.before.water.keyText || '')) {
    console.log('Before any water works, no alert said "💧 Water network N has no water: … homes. Show me", or its Show me did not open the Water overlay on that network (without "undefined", "NaN" or "%"): ' + JSON.stringify(transformer.before.water).slice(0, 400));
    process.exitCode = 1;
  } else if (!transformer.spot || transformer.spot.error) {
    console.log('No free 2×2 lot beside the empty town’s road out was found on the screen for the transformer check.');
    process.exitCode = 1;
  } else if ((transformer.drafted.items || []).join() !== 'transformer' || transformer.drafted.total !== 500 || !transformer.drafted.hasRow
    || !transformer.drafted.says || transformer.drafted.bad || !transformer.drafted.canCommit) {
    console.log('Drafting a transformer with the mouse did not show "Transformer", $500 and what it brings on the bill, ready to build, without undefined or NaN.');
    process.exitCode = 1;
  } else if (transformer.drafted.built.length !== 1 || Math.abs(transformer.drafted.fall - 500) > 1e-6) {
    console.log('Build did not build the drafted transformer for $500.');
    process.exitCode = 1;
  } else if (!transformer.drawn.includes(transformer.drafted.built[0].id)) {
    console.log('The transformer built was not drawn on the map.');
    process.exitCode = 1;
  } else if (!transformer.card.open || transformer.card.selected !== transformer.drafted.built[0].id || transformer.card.bad
    || !(transformer.card.title || '').includes(transformer.drafted.built[0].name) || transformer.card.length < 200) {
    console.log('Clicking the transformer on the map did not open its card, or its card showed "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (!(transformer.after.dayAfter > transformer.after.dayBefore) || !(transformer.after.share > 0)) {
    console.log('The day after the transformer was built, the town’s share of power was still 0.');
    process.exitCode = 1;
  } else if (!townWater.spot || !townWater.spot.enabled || !townWater.spot.lot || !townWater.spot.onScreen) {
    console.log('The town water works tool was disabled, or no free 4×4 lot beside the river and the road out was found on the screen.');
    process.exitCode = 1;
  } else if (!/L\/h · reaches/.test(townWater.spot.ghost.label)) {
    console.log('The town water works showed no ghost under the pointer saying what it adds and who it reaches: ' + JSON.stringify(townWater.spot.ghost));
    process.exitCode = 1;
  } else if ((townWater.drafted.items || []).join() !== 'townWater' || townWater.drafted.total !== 8000 || !townWater.drafted.hasRow
    || !townWater.drafted.says || townWater.drafted.bad || !townWater.drafted.canCommit) {
    console.log('Drafting a town water works with the mouse did not show "Town water works", $8,000 and that it is a public utility whose price follows the market on the bill, ready to build, without undefined or NaN.');
    process.exitCode = 1;
  } else if (townWater.drafted.built.length !== 1 || townWater.drafted.built[0].owner !== 'town' || Math.abs(townWater.drafted.fall - 8000) > 1e-6) {
    console.log('Build did not build the drafted town water works for $8,000, owned by the town.');
    process.exitCode = 1;
  } else if (!townWater.lever.card.owned || townWater.lever.card.bad) {
    console.log('The town water works’ card did not say the town owns it, or showed "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (!townWater.lever.card.market || !townWater.lever.card.charging || !townWater.lever.card.utility
    || !townWater.lever.card.takings || townWater.lever.card.red !== 0 || townWater.lever.card.reserve) {
    console.log('The town water works’ card did not show Follow the market chosen and its price, or its Finances did not say it is a town utility with its takings and costs, nothing red and no reserve: ' + JSON.stringify(townWater.lever.card));
    process.exitCode = 1;
  } else if (townWater.lever.modeBefore !== 'market' || !townWater.lever.setBoxHidden || !townWater.lever.utilityLine
    || townWater.lever.modeAfter !== 'set' || !townWater.lever.setBoxShown) {
    console.log('The Budget page did not start the town water in Follow the market with no slider and its own line in the money, or Set price did not show the slider: ' + JSON.stringify(townWater.lever));
    process.exitCode = 1;
  } else if (!townWater.lever.shownControl || !townWater.lever.says || townWater.lever.bad
    || townWater.lever.shown !== townWater.lever.start.toFixed(2)
    || Math.abs(townWater.lever.raised - (townWater.lever.start + 0.05)) > 0.006 || townWater.lever.lineAfterRaise !== townWater.lever.raised
    || townWater.lever.typed !== 2.5 || townWater.lever.lineAfterTyped !== 2.5) {
    console.log('The Budget page’s town water price did not show the price, or its + button or its slider did not change the works’ price.');
    process.exitCode = 1;
  } else if (!pylons.spot || pylons.spot.error) {
    console.log('No clear 4-tile line of land away from the village was found on the screen for the pylon check.');
    process.exitCode = 1;
  } else if (pylons.drafted.items.join() !== 'addPylon,addPylon,addPylon,addPylon' || pylons.drafted.total !== 160
    || !pylons.drafted.hasRow || pylons.drafted.bad || !pylons.drafted.canCommit) {
    console.log('Dragging a 4-tile line with the pylon tool did not show "New pylons, 4" and $160 on the bill, ready to build, without undefined or NaN.');
    process.exitCode = 1;
  } else if (pylons.drafted.gridsAfter !== pylons.drafted.gridsBefore + 1 || pylons.drafted.afterUndo !== 0 || pylons.drafted.afterRedo !== 4) {
    console.log('The pylon line apart from the village did not add one grid on the bill’s count, or undo and redo did not change the draft (4 → 0 → 4).');
    process.exitCode = 1;
  } else if (!pylons.built.laid.every(Boolean) || Math.abs(pylons.built.fall - 160) > 1e-6 || pylons.built.drawn !== 4
    || pylons.built.itemsAfter !== 0 || pylons.built.grid < 0) {
    console.log('Build did not lay the 4 pylons for $160 and cover their land, or the map did not draw them.');
    process.exitCode = 1;
  } else if (!pipes || !pipes.spot || pipes.spot.error) {
    console.log('No clear 7-tile line of land away from the roads was found on the screen for the pipe check: ' + JSON.stringify(pipes));
    process.exitCode = 1;
  } else if (pipes.spot.after !== pipes.spot.before + 2 || !pipes.spot.apart) {
    console.log('Two road stubs with no road between them were not two more water networks: ' + JSON.stringify(pipes.spot));
    process.exitCode = 1;
  } else if (pipes.drafted.items.join() !== 'addPipe,addPipe,addPipe' || Math.abs(pipes.drafted.total - 3 * pipes.drafted.pipeCost) > 1e-6
    || !pipes.drafted.hasRow || pipes.drafted.bad || !pipes.drafted.canCommit || !pipes.drafted.upkeepLine
    || Math.abs(pipes.drafted.upkeepAdded - 3 * pipes.drafted.pipeUpkeep) > 1e-9
    || pipes.drafted.networksBefore !== pipes.spot.after || pipes.drafted.networksAfter !== pipes.spot.after - 1) {
    console.log('Dragging 3 tiles with the pipe tool did not show "New pipes, 3" for 3 × the pipe cost, the pipes’ upkeep, and one water network fewer after, ready to build: ' + JSON.stringify(pipes.drafted));
    process.exitCode = 1;
  } else if (!pipes.built.laid.every(Boolean) || Math.abs(pipes.built.fall - 3 * pipes.drafted.pipeCost) > 1e-6
    || !pipes.built.joined || pipes.built.count !== pipes.spot.after - 1 || pipes.built.drawnInBuild !== 3
    || pipes.built.drawnOnOverlay !== 3 || pipes.built.itemsAfter !== 0) {
    console.log('Build did not lay the 3 pipes for their cost and join the two stubs into one water network, or the map did not draw them with the pipe tool in hand and on the Water overlay: ' + JSON.stringify(pipes.built));
    process.exitCode = 1;
  } else if (!demolishing || demolishing.error || !demolishing.spot || !demolishing.laid) {
    console.log('The demolish and dezone check found no place to work: ' + JSON.stringify(demolishing));
    process.exitCode = 1;
  } else if (!demolishing.removals.includes('removeRoad') || !demolishing.removals.includes('removePylon')
    || demolishing.removals.length !== 2 || !/1 road tile, 1 pylon/.test(demolishing.group)) {
    console.log('One drag of the Demolish tool did not draft taking up a road and a pylon ("1 road tile, 1 pylon"): ' + JSON.stringify(demolishing));
    process.exitCode = 1;
  } else if (!(demolishing.house.buyBack > 0) || demolishing.house.billed !== demolishing.house.buyBack
    || !demolishing.house.text.includes('buy back') || /undefined|NaN/.test(demolishing.house.text)) {
    console.log('Clicking a house with the Demolish tool did not bill its buy-back: ' + JSON.stringify(demolishing.house));
    process.exitCode = 1;
  } else if (demolishing.dezoneEmpty.paused || demolishing.dezoneEmpty.items !== 0 || demolishing.dezoneEmpty.after !== 'none') {
    console.log('Dezone did not free empty zoned land at once, outside any project: ' + JSON.stringify(demolishing.dezoneEmpty));
    process.exitCode = 1;
  } else if (!(demolishing.dezoneHouse.buyBack > 0) || demolishing.dezoneHouse.total !== demolishing.dezoneHouse.buyBack
    || !demolishing.dezoneHouse.listed || !demolishing.dezoneHouse.paused || !demolishing.dezoneHouse.stands || !demolishing.dezoneHouse.text.includes('buy back')) {
    console.log('Dezone under a house did not start a project billing its buy-back, with the house left standing: ' + JSON.stringify(demolishing.dezoneHouse));
    process.exitCode = 1;
  } else if (riversideBadges.missing.length || riversideBadges.extra.length || riversideBadges.mainWrong.length) {
    console.log('On Riverside, the status discs did not match the engine’s figures (missing: '
      + riversideBadges.missing.join(', ') + '; extra: ' + riversideBadges.extra.join(', ') + '; wrong main cause: '
      + riversideBadges.mainWrong.join(', ') + ').');
    process.exitCode = 1;
  } else if (riversideBadges.cards.some(card => !card.says || card.bad)) {
    console.log('On Riverside, a struggling business’s or out-of-work home’s card did not show its cause, or showed "undefined" or "NaN".');
    process.exitCode = 1;
  } else if (!budget.open || !budget.full || budget.bad || budget.rate !== '0.1' || !budget.head.includes('in the town fund')
    || !/The fund is (rising|falling)/.test(budget.head) || !/Roads/.test(budget.out) || budget.locked < 4 || !budget.closed) {
    console.log('The Budget page did not open over the map from the bar with the fund, why it moves, its roads, a 0.1% tax and the locked levers, or did not close: ' + JSON.stringify(budget));
    process.exitCode = 1;
  } else if (!/→/.test(budget.preview) || budget.previewRate !== 0.001 || !budget.courseMoved || Math.abs(budget.setRate - 0.004) > 1e-9
    || !(budget.taxed > 0) || budget.balanced < -0.01 || budget.balanced > budget.taxed * 0.0001 + 0.01) {
    console.log('Moving the tax slider did not preview its effect before setting it, or Balance the budget did not balance it: ' + JSON.stringify(budget));
    process.exitCode = 1;
  } else if (site.before !== 0 || !site.sites || !/^🚧 Built today at \d\d:\d\d/.test(site.built)) {
    console.log('On the empty town at 3×, no building site showed within 75 seconds of zoning, or its card did not say when it was built.');
    process.exitCode = 1;
  } else {
    console.log(`OK: no errors, ${walking.walkersFirst} walkers drawn at ${walking.time} and ${walking.moved} moved at 1×, a building’s card opens, ${tabs.length} card tabs render without undefined or NaN, ${stops.name}’s card lists ${stops.rows.length} stops, the day goes up at midnight (${days.shownBefore} → ${days.shownAfter}), no "round", "check-in" or "wellbeing" on the page, no removed screen, the graph draws, the goods map shows its ${goodsMap.cards} goods in the same places in both towns, the Traffic tab drew the town’s ${labView.page.lanes} lanes with no lab controls, a stopped vehicle clicked said “${labView.vehicle.why}”, junction ${labView.junction.id} listed ${labView.junction.moves} movements and the town’s clock ran on under it, the graph's ${graphView.framed.nodes} nodes settle at least ${Math.floor(graphView.framed.smallestGap)} apart, the wheel zooms it (${graphView.framed.scale.toFixed(2)} → ${graphView.zoomed.scale.toFixed(2)}), Fit frames it again and a click on ${graphView.target.name} opens its card, the Town tab shows ${views.town.priceRows} prices and ${views.town.news} news items, ${whyAndTrends.why.length} business cards start with their status pill and show ${whyAndTrends.why.map(entry => entry.bigNumbers).join('/')} big numbers and no "yesterday", each working line drew its recipe and what holds it back (“${whyAndTrends.why[0].lines.held[0].trim()}”), their "last hour" changed within a street hour and the bars read “${whyAndTrends.barsTitle}”, after ${whyAndTrends.days} days every price row has a trend, ${finances.cards.length} Finances tabs start with money left, profit a day and profit yesterday (no reserve on top, at most ${FINANCES_GREY_MOST} grey paragraphs a one-line business), a business losing money says “${finances.why[0]}”, ${staffText.cards.length} business cards show the same staff text on the Overview and the Workers tab (“${staffText.sample}”), the debug tool has its tools, and the speeds are ${speeds.labels.join(' ')}; the page opened on the empty map; ${overlays.length} overlays drew their keys; the town wants ${wants.rows} things; ${cutOff.target.name} showed in the alerts once cut off; ${files.name} (${Math.round(files.length / 1024)} kB) loads, a wrong format is refused and the town kept; a reload continued the town at ${reload.after.day} with ${reload.after.households} households; the Traffic overlay drew ${roadTools.overlay.lastHour.lanes} lanes with its key in km/h (last hour, then yesterday), a truck clicked opened its card and a car its driver’s, the Road tool laid an avenue two tiles wide, the Upgrade tool billed three one-way tiles $${Math.round(roadTools.roadType.total)} and the Junction tool lights $${Math.round(roadTools.control.total)} (upkeep $${roadTools.control.upkeep[0]} → $${roadTools.control.upkeep[1]} a day), built and painted on the map with a light for each approach; in a project a 3-tile road drafted with the mouse billed $300, undo and redo worked, Build laid it and took $300 from the fund, the clock stood still in a project and ran while it was set aside and after; with no tool a drag panned the map ${Math.round(moving.panned)} px and a click opened a card, the wheel zoomed ×${moving.zoomedBy.toFixed(2)} with the road tool, and Escape dropped the tool and closed the empty project; the commercial zone tool zoned ${zoning.zoned.zones.length} tiles at once with the town running, and low density went over them and off again; one Demolish drag drafted “${demolishing.group}”, a house clicked billed its buy-back of $${demolishing.house.buyBack}, taking a zone off an empty tile was free and at once, and billed $${demolishing.dezoneHouse.buyBack} under a house; 12 tiles zoned far from a road were flagged (${noRoad.after.shown ? 'fewer' : 'none'} once a road reached them); while zoning, a 10×2 commercial strip ${ghost.wide} and a 10×1 strip is ${ghost.thin}, and Show me outlined its place; with farmland and homes zoned, ${growth.first} went up by ${growth.when}; a settler’s home showed the "power short" disc before the town had power (${transformer.before.homes} homes short) and an alert said “${transformer.before.alert}”, a transformer drafted with the mouse billed $500, was built, drawn and its card opened, and the day after a grid had power in its last hour; a town water works drafted beside the river billed $8,000, was built for the town as a public utility following the market (its Finances a town utility's takings and costs, nothing red), the Budget page showed what it takes and costs and Set price showed its slider, and the lever took its price from ${priceDollars(townWater.lever.start)} to ${priceDollars(townWater.lever.raised)} (+) and to $5 (typed); the Power overlay drew its key and ${power.hovered.chips.length} grid chips, and hovering over grid ${power.spot.grid + 1} showed its dial (“${power.hovered.chips[0] ? power.hovered.chips[0].text : ''}”, using ${power.hovered.using.join(' of ')} kW, as gridReport says), and the Water overlay its dial in litres an hour; a 4-pylon line apart from the village billed $160, took the grids from ${pylons.drafted.gridsBefore} to ${pylons.drafted.gridsAfter} on the bill, was built and drawn; two road stubs were ${pipes.spot.after - pipes.spot.before} more water networks until 3 pipes drafted with the mouse ($${Math.round(pipes.built.fall)}) joined them, drawn in a project and on the Water overlay; before any water works an alert said “${transformer.before.water.alert}” and its Show me opened the Water overlay; the Power overlay’s dial read the last hour (${power.hovered.using ? power.hovered.using.join(' of ') : ''} kW), with its 24-hour chart (${power.hovered.chart} hours) and offer stack (${power.hovered.stack ? power.hovered.stack.blocks : 0} blocks); on Riverside ${riversideBadges.discs} status discs were drawn, ${claims.claimers} farms and logging camps drew their land, a click on ${claims.name}’s field opened its card (“${claims.card.landTile}”) and a road across it billed “${claims.bill.cuts[0]}”, and ${riversideBadges.struggle} struggling businesses and ${riversideBadges.work} out-of-work homes in view${riversideBadges.struggle + riversideBadges.work ? ' wore the causes the engine’s figures say' : ' (none qualified)'}; the Budget page opened over the map with a ${budget.rate}% tax rate, previewed a new one and balanced the budget; at 3× on a fresh empty town ${site.first} showed as a building site ${site.seconds} s after zoning (“${site.built}”); and the game’s own page opens, runs and has none of the test’s hooks.`);
  }
} finally {
  await Promise.all(browsers.map(browser => browser.stop()));
}
