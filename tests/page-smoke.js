// Page smoke test: opens tiny-town.html in headless Chrome, lets it run for a few seconds, and reports any JavaScript
// errors plus a few numbers read off the page (day, households). Fails if there was an error or the day didn't advance.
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
  await client.send('Page.navigate', { url: 'file://' + PAGE });
  await sleep(SECONDS * 1000);
  const read = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify({ day: document.querySelector('#s-day')?.textContent,
                                  households: document.querySelector('#s-pop')?.textContent,
                                  title: document.title })`,
    returnByValue: true,
  });
  const numbers = JSON.parse(read.result.value);
  console.log('page:', numbers);
  client.close();
  if (errors.length) {
    console.log('JavaScript errors:\n  ' + errors.join('\n  '));
    process.exitCode = 1;
  } else if (!(Number(numbers.day) > 0)) {
    console.log('The day did not advance.');
    process.exitCode = 1;
  } else {
    console.log('OK: no errors, and the town is running.');
  }
} finally {
  // wait for Chrome to exit before removing its profile, which it writes to until the end
  const exited = new Promise(resolve => chrome.once('exit', resolve));
  chrome.kill();
  await exited;
  fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
