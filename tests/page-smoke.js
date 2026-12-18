// Page smoke test: opens city-game-exp.html in headless Chrome at 1400×900, lets it run for a few seconds, and checks:
// the page loads with no JavaScript errors; clicking a building on the map opens its card; every tab of a business, a
// household and a home card renders without "undefined" or "NaN"; and the round counter advances (the reviews run).
//   npm run build && node tests/page-smoke.js [seconds=4]
// Needs Google Chrome installed. Talks to it over the DevTools protocol with Node's built-in WebSocket.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'city-game-exp.html');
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

// For a business (the grocery, or the first), a household (a couple's, if any) and a rented home, selects each, clicks
// every tab of its card in turn, and reports any tab whose text shows "undefined" or "NaN" (or is empty).
async function checkEveryTab(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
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

// Reads the round counter now and again after a moment at 60×, to check the reviews run and the rounds advance.
async function watchRounds(client) {
  const read = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      const page = window.tinyTown;
      const before = page.app.town.round;
      const shownBefore = document.querySelector('#s-round').textContent;
      page.setSpeed(60);
      await new Promise(resolve => setTimeout(resolve, 3000));
      page.setSpeed(1);
      const after = page.app.town.round;
      return JSON.stringify({ before, after, shownBefore, shownAfter: document.querySelector('#s-round').textContent });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return JSON.parse(read.result.value);
}

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'city-game-exp-chrome-'));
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
    expression: `JSON.stringify({ round: document.querySelector('#s-round')?.textContent,
                                  households: document.querySelector('#s-pop')?.textContent,
                                  people: document.querySelector('#s-people')?.textContent,
                                  title: document.title })`,
    returnByValue: true,
  });
  const numbers = JSON.parse(read.result.value);
  console.log('page:', numbers);
  if (errors.length) {
    console.log('errors so far:', errors.slice(0, 3).join(' | '));
  }
  const card = await clickABuilding(client);
  console.log('card:', card);
  const tabs = await checkEveryTab(client);
  for (const tab of tabs) {
    console.log(`tab: ${tab.kind} ${tab.node} / ${tab.tab}${tab.bad ? ' BAD: ' + tab.sample : ''}`);
  }
  const rounds = await watchRounds(client);
  console.log('rounds:', rounds);
  client.close();
  const badTabs = tabs.filter(tab => tab.bad);
  const kindsChecked = new Set(tabs.map(tab => tab.kind));
  if (errors.length) {
    console.log('JavaScript errors:\n  ' + errors.join('\n  '));
    process.exitCode = 1;
  } else if (!card.open || !card.title || card.length < 200) {
    console.log('Clicking a building on the map did not open its card with content.');
    process.exitCode = 1;
  } else if (badTabs.length || !kindsChecked.has('firm') || !kindsChecked.has('household') || !kindsChecked.has('residence')) {
    console.log('A card tab showed "undefined" or "NaN", or a business, household or home card wasn’t checked.');
    process.exitCode = 1;
  } else if (!(rounds.after > rounds.before) || rounds.shownAfter === rounds.shownBefore) {
    console.log('The round counter did not advance.');
    process.exitCode = 1;
  } else {
    console.log(`OK: no errors, a building’s card opens, ${tabs.length} card tabs render without undefined or NaN, and the round counter advances (${rounds.shownBefore} → ${rounds.shownAfter}).`);
  }
} finally {
  // wait for Chrome to exit before removing its profile, which it writes to until the end
  const exited = new Promise(resolve => chrome.once('exit', resolve));
  chrome.kill();
  await exited;
  fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
