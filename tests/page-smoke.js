// Page smoke test: opens tiny-town.html in headless Chrome at 1400×900, lets it run for a few seconds, and reports any
// JavaScript errors plus a few numbers read off the top bar (time, day, households, people). Then it checks people are
// drawn walking on the map and move between two frames, clicks a building on the map and checks its inspector card
// opens with content, clicks the card's Production tab and checks it shows (and stays chosen through the card's
// redraws and for the next business), opens a couple's card, chooses its People tab and checks it lists both people,
// opens All the numbers and checks every number in it was read, at ⅛× watches a grocery's card show its stock
// through its third day, and at ⅛× around the farms' closing sees a delivery van drawn on the roads.
// Fails if there was an error, the day didn't advance, nobody walked or moved, or a card didn't open as it should.
//   npm run build && node tests/page-smoke.js [seconds=4]
// Needs Google Chrome installed. Talks to it over the DevTools protocol with Node's built-in WebSocket.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tiny-town.html');
const SECONDS = Number(process.argv[2]) || 4;
const PORT = 9300 + Math.floor(Math.random() * 500);

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Chrome lists its open pages at /json; wait until it answers.
async function findPageSocket() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json`);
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

// Pauses the clock, moves it on half a minute at a time (up to a day) until someone is drawn walking on the map, then a
// quarter of a minute more, and checks that someone drawn in both frames moved.
async function watchPeopleWalk(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const town = page.app.town;
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      page.app.playing = false;
      let first = [];
      for (let tries = 0; tries < 2880 && !first.length; tries++) {
        page.advanceMinutes(town, 0.5);
        await nextFrame();
        first = page.drawnPeople();
      }
      page.advanceMinutes(town, 0.25);
      await nextFrame();
      const second = page.drawnPeople();
      const moved = first.some(before => second.some(after => after.id === before.id && (after.x !== before.x || after.y !== before.y)));
      page.app.playing = true;
      return JSON.stringify({ time: document.querySelector('#s-time').textContent, drawn: first.length,
                              example: first[0] ? first[0].name + ' ' + first[0].activity : null, moved });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// With a business's card open, clicks its Production tab as a mouse would and reads the card: which panel shows,
// whether it has the recipe drawn, whether the tab is still chosen after the card's redraws, and whether another
// business's card then opens on the same tab. Puts the card back on Overview afterwards.
async function clickATab(client) {
  const where = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const tab = document.querySelector('#card .card-tabs [data-tab="production"]');
      if (!tab) return JSON.stringify({ found: false });
      const box = tab.getBoundingClientRect();
      return JSON.stringify({ found: true, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
    })()`,
    returnByValue: true,
  });
  const target = JSON.parse(where.result.value);
  if (!target.found) {
    return { found: false };
  }
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', { type: type, x: target.x, y: target.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  }
  await sleep(200);
  const first = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ panel: document.querySelector('#card .card-panel')?.dataset.panel,
                                  selected: document.querySelector('#card [data-tab="production"]')?.getAttribute('aria-selected'),
                                  recipe: Boolean(document.querySelector('#card .card-panel .flow')) })`,
    returnByValue: true,
  });
  await sleep(1200);
  const later = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const page = window.tinyTown;
      const stillOn = document.querySelector('#card .card-panel')?.dataset.panel;
      const shown = page.app.selected;
      const other = page.app.town.nodes.find(node => node.kind === 'firm' && node.open && !node.gone && node !== shown);
      let otherOpensOn = null;
      if (other) {
        page.selectNode(other);
        otherOpensOn = document.querySelector('#card .card-panel')?.dataset.panel;
      }
      page.app.inspectorTabs.business = 'overview';
      page.selectNode(shown);
      return JSON.stringify({ stillOn, otherOpensOn });
    })()`,
    returnByValue: true,
  });
  return Object.assign({ found: true }, JSON.parse(first.result.value), JSON.parse(later.result.value));
}

// At ⅛× speed with the grocery's card open on its Store / Stockpile tab, moves the clock on hour by hour through one
// day (the page runs at ⅛× for a moment each time, then pauses) and reads the stock the card shows each time, after
// the card has refreshed by itself: it should change through the day and fall at least once (shoppers buying), and match the
// engine's own figure.
async function watchGroceryStock(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const town = page.app.town;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const grocery = town.nodes.find(node => node.kind === 'firm' && node.type === 'grocery' && node.open && !node.gone);
      if (!grocery) return JSON.stringify({ found: false });
      page.setSpeed('0.125');
      page.app.playing = true;
      page.app.inspectorTabs.business = 'stock';
      page.selectNode(grocery);
      // to 07:30 on the town’s third day (on its first, a new town’s lines hold no inputs yet, so the grocery waits
      // for its first vans, the outside world's leaving the road out 6 hours after the order, and its morning shoppers
      // take what it makes as it makes it; on its second it makes little, having kept the first day’s), then hour by
      // hour to 20:30
      const toNext = minuteOfDay => ((minuteOfDay - town.clock % 1440) % 1440 + 1440) % 1440;
      page.advanceMinutes(town, toNext(7.5 * 60) + 2 * 1440);
      const readings = [];
      for (let hour = 0; hour <= 13; hour++) {
        if (hour > 0) page.advanceMinutes(town, 60);
        // paused while the card refreshes and is read, so a big purchase (a pantry's worth) can't fall in between
        page.app.playing = true;
        await wait(300);
        page.app.playing = false;
        await wait(700);
        const cell = document.querySelector('#card .card-panel .ledger.kept td.num b');
        const shown = cell ? Number(cell.textContent.replace(/[^0-9.]/g, '')) : null;
        const line = grocery.lines[0];
        readings.push({ time: document.querySelector('#s-time').textContent, shown, engine: Math.round(page.stockAt(town, line, town.clock)) });
      }
      page.app.playing = true;
      page.setSpeed('1');
      page.app.inspectorTabs.business = 'overview';
      return JSON.stringify({ found: true, name: grocery.name, readings });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  const result = JSON.parse(read.result.value);
  if (!result.found) {
    return result;
  }
  const shown = result.readings.map(reading => reading.shown);
  result.changes = new Set(shown).size > 1;
  result.falls = shown.some((value, i) => i > 0 && value < shown[i - 1]);
  // the card was drawn at its last refresh, a moment before the engine is read: a unit may have been made in between
  result.matches = result.readings.every(reading => Math.abs(reading.shown - reading.engine) <= 1);
  result.readings = result.readings.map(reading => `${reading.time} ${reading.shown}`).join(', ');
  return result;
}

// Selects a household of two people, chooses its People tab and reads its card: whether it shows the "People" list
// with both names.
async function openACouple(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const page = window.tinyTown;
      const town = page.app.town;
      const couple = town.nodes.find(node => node.kind === 'household' && !node.gone && node.members.length === 2);
      if (!couple) return JSON.stringify({ found: false });
      page.selectNode(couple);
      document.querySelector('#card .card-tabs [data-tab="people"]').click();
      const body = document.querySelector('#card .card-body');
      const html = body ? body.innerHTML : '';
      const names = couple.members.map(id => town.byId[id].name);
      return JSON.stringify({ found: true, name: couple.name, people: html.includes('<h3>People</h3>'),
                              bothNamed: names.every(name => html.includes(name)) });
    })()`,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// Opens the Numbers tab, waits for All the numbers to be drawn, and checks it lists people's activities from
// config/behaviour.jsonc and has no number that failed to read (undefined or NaN); then goes back to the map.
async function openTheNumbers(client) {
  await client.send('Runtime.evaluate', { expression: `document.querySelector('#tab-numbers').click()` });
  await sleep(1500);
  const read = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const text = document.querySelector('#settings-body')?.textContent || '';
      document.querySelector('[data-view="map"]')?.click();
      return JSON.stringify({ length: text.length, activities: text.includes('Lunch') && text.includes('Coffee') && text.includes('Groceries'),
                              broken: /undefined|NaN/.test(text) });
    })()`,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

// At ⅛× from just before 14:00 (when farms shut and their vans set off), waits for a delivery van to be drawn on the
// map, and checks it moves.
async function watchVans(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const town = page.app.town;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      page.app.selected = null;
      const toNext = minuteOfDay => ((minuteOfDay - town.clock % 1440) % 1440 + 1440) % 1440;
      page.advanceMinutes(town, toNext(13.95 * 60));
      page.setSpeed('0.125');
      page.app.playing = true;
      let first = [];
      for (let tries = 0; tries < 60 && !first.length; tries++) {
        await wait(250);
        first = page.drawnVans();
      }
      await wait(600);
      const later = page.drawnVans();
      const same = first.length ? later.find(van => van.id === first[0].id) : null;
      const moved = Boolean(same) && (Math.abs(same.x - first[0].x) + Math.abs(same.y - first[0].y) > 0.5);
      return JSON.stringify({ drawn: first.length, moved: moved || (first.length > 0 && !same) });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiny-town-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profileDir}`, 'about:blank'], { stdio: 'ignore' });

const errors = [];
try {
  const client = await connect(await findPageSocket(), function (method, params) {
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
  await client.send('Page.navigate', { url: 'file://' + PAGE });
  await sleep(SECONDS * 1000);
  const read = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ time: document.querySelector('#s-time')?.textContent,
                                  day: document.querySelector('#s-day')?.textContent,
                                  households: document.querySelector('#s-pop')?.textContent,
                                  people: document.querySelector('#s-people')?.textContent,
                                  title: document.title })`,
    returnByValue: true,
  });
  const numbers = JSON.parse(read.result.value);
  console.log('page:', numbers);
  const walking = await watchPeopleWalk(client);
  console.log('people:', walking);
  const card = await clickABuilding(client);
  console.log('card:', card);
  const tab = await clickATab(client);
  console.log('tab:', tab);
  await sleep(300);
  const couple = await openACouple(client);
  console.log('couple:', couple);
  const numbers2 = await openTheNumbers(client);
  console.log('numbers tab:', numbers2);
  const stock = await watchGroceryStock(client);
  console.log('grocery stock at ⅛×:', stock);
  const vans = await watchVans(client);
  console.log('vans at ⅛×:', vans);
  client.close();
  if (errors.length) {
    console.log('JavaScript errors:\n  ' + errors.join('\n  '));
    process.exitCode = 1;
  } else if (!(Number(numbers.day) > 0)) {
    console.log('The day did not advance.');
    process.exitCode = 1;
  } else if (!walking.drawn || !walking.moved) {
    console.log('Nobody was drawn walking on the map, or nobody moved between two frames.');
    process.exitCode = 1;
  } else if (!card.open || !card.title || card.length < 200) {
    console.log('Clicking a building on the map did not open its card with content.');
    process.exitCode = 1;
  } else if (!tab.found || tab.panel !== 'production' || tab.selected !== 'true' || !tab.recipe) {
    console.log('Clicking the card’s Production tab did not show its section.');
    process.exitCode = 1;
  } else if (tab.stillOn !== 'production' || tab.otherOpensOn !== 'production') {
    console.log('The chosen tab did not survive the card’s redraws, or the next business did not open on it.');
    process.exitCode = 1;
  } else if (!couple.found || !couple.people || !couple.bothNamed) {
    console.log('A couple’s card did not list both of its people.');
    process.exitCode = 1;
  } else if (numbers2.length < 1000 || !numbers2.activities || numbers2.broken) {
    console.log('All the numbers did not list people’s activities, or showed a number that failed to read (undefined or NaN).');
    process.exitCode = 1;
  } else if (stock.found && (!stock.changes || !stock.falls || !stock.matches)) {
    console.log('At ⅛× the grocery’s card did not show its stock changing and falling through the day, as the engine has it.');
    process.exitCode = 1;
  } else if (!vans.drawn || !vans.moved) {
    console.log('At ⅛× around the farms’ closing no delivery van was drawn moving on the roads.');
    process.exitCode = 1;
  } else {
    console.log('OK: no errors, the town is running, people walk the roads, a building’s card opens, its tabs work, a couple’s card lists its people, All the numbers reads every number, at ⅛× a grocery’s card shows its stock rise and fall through the day, and delivery vans drive the roads.');
  }
} finally {
  // wait for Chrome to exit before removing its profile, which it writes to until the end
  const exited = new Promise(resolve => chrome.once('exit', resolve));
  chrome.kill();
  await exited;
  fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
