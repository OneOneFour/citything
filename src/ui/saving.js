// saving.js: Keeping the town (stage 3). The page keeps one automatic save in the browser's IndexedDB (not
// localStorage: a big town's save is several MB, past its limit), written every AUTOSAVE_CHECK_INS check-ins (two and
// a half days on the clock), on leaving build mode, when a new game starts or a file is loaded, and, as best the
// browser allows, when the page is hidden or closed. On page load main.js continues it if there is one. The New game
// tool's flyout offers Download (the save as a .json file named after the town and the day) and Load from file (a
// refused file shows loadTown's plain message, and the town in play is kept). The save itself is the engine's
// saveTown / loadTown (src/engine/save.js). An open draft is never saved: it isn't part of the town (build-mode.js).
// Every IndexedDB call is wrapped so that the page still works when the browser's storage is blocked; then nothing is
// kept between visits, and the flyout says so.

import { STARTING_TOWNS, loadTown, saveTown, streetDayOf, streetOf } from '../engine/index.js';
import { app } from './state.js';
import { clockText } from './street-view.js';

const DATABASE_NAME = 'city-game-exp';
const STORE_NAME = 'saves';
const AUTOSAVE_KEY = 'automatic';
// the automatic save is written every this many check-ins (4 a day), and no more often than every so many real seconds
// (at Very fast, ten check-ins can pass in a moment)
const AUTOSAVE_CHECK_INS = 10;
const LEAST_SECONDS_BETWEEN_SAVES = 3;
// how long the page waits for the browser's storage on load before giving up and opening a new town, in milliseconds
const OPEN_TIMEOUT_MS = 3000;

const saving = {
  /** the database, once opened: a promise of an IDBDatabase, or of null when storage is blocked */
  database: null,
  /** whether this town is saved automatically (not a synthetic town from the debug tool) */
  enabled: true,
  /** the check-in (town.round) of the last automatic save, or when this town started */
  lastRound: 0,
  /** when the last automatic save was written, in performance.now() milliseconds */
  lastSavedAt: -Infinity,
  /** the last automatic save written: {day, minute}, or null */
  lastSaved: null,
  /** whether the browser's storage refused to open or write */
  blocked: false,
  /** the automatic save being written, if any: a promise of true (written) or false */
  pending: Promise.resolve(false),
};

const hooks = {
  onLoaded: null,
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
 * Sets up Download and Load from file in the New game flyout, and a last automatic save when the page is hidden.
 *
 * @param {object} options - what saving calls back
 * @param {function(Town, string): void} options.onLoaded - a town was loaded from a file (to put it on the page), with
 *   the file's name
 * @returns {void}
 */
export function initSaving(options) {
  hooks.onLoaded = options.onLoaded;
  element('#a-download').addEventListener('click', downloadSave);
  element('#a-load').addEventListener('click', function () {
    element('#load-file').click();
  });
  element('#load-file').addEventListener('change', function (event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) {
      loadFromFile(file);
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      autosaveNow();
    }
  });
  window.addEventListener('pagehide', autosaveNow);
  renderSaveStatus();
}

// ----- The browser's storage ------------------------------------------------------------------------------------------

/**
 * Opens the page's database (once), making its one store the first time. Resolves to null if the browser's storage
 * is blocked or doesn't answer.
 *
 * @returns {Promise<IDBDatabase|null>} the database, or null
 */
function openDatabase() {
  if (saving.database) {
    return saving.database;
  }
  saving.database = new Promise(function (resolve) {
    let settled = false;
    /**
     * Resolves once: the database, or null.
     *
     * @param {IDBDatabase|null} database - the database, or null
     * @returns {void}
     */
    function finish(database) {
      if (settled) {
        return;
      }
      settled = true;
      if (!database) {
        saving.blocked = true;
      }
      resolve(database);
    }
    setTimeout(function () {
      finish(null);
    }, OPEN_TIMEOUT_MS);
    try {
      const request = window.indexedDB.open(DATABASE_NAME, 1);
      request.onupgradeneeded = function () {
        request.result.createObjectStore(STORE_NAME);
      };
      request.onsuccess = function () {
        finish(request.result);
      };
      request.onerror = function () {
        finish(null);
      };
      request.onblocked = function () {
        finish(null);
      };
    } catch (error) {
      finish(null);
    }
  });
  return saving.database;
}

/**
 * Reads the automatic save, if there is one.
 *
 * @returns {Promise<{text: string, day: number, minute: number}|null>} the save and when it was made, or null
 */
async function readAutosave() {
  const database = await openDatabase();
  if (!database) {
    return null;
  }
  return new Promise(function (resolve) {
    try {
      const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(AUTOSAVE_KEY);
      request.onsuccess = function () {
        const record = request.result;
        if (record && typeof record.text === 'string') {
          resolve(record);
        } else {
          resolve(null);
        }
      };
      request.onerror = function () {
        resolve(null);
      };
    } catch (error) {
      resolve(null);
    }
  });
}

/**
 * Writes the automatic save, replacing the one before.
 *
 * @param {{text: string, day: number, minute: number}} record - the save and when it was made
 * @returns {Promise<boolean>} true once it is written, false if the browser refused
 */
async function writeAutosave(record) {
  const database = await openDatabase();
  if (!database) {
    return false;
  }
  return new Promise(function (resolve) {
    try {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(record, AUTOSAVE_KEY);
      transaction.oncomplete = function () {
        resolve(true);
      };
      transaction.onerror = function () {
        resolve(false);
      };
      transaction.onabort = function () {
        resolve(false);
      };
    } catch (error) {
      resolve(false);
    }
  });
}

// ----- The automatic save -------------------------------------------------------------------------------------------

/**
 * The automatic save to continue on page load, loaded: the town, or why it couldn't be loaded, or null if there is
 * none (or the browser's storage is blocked).
 *
 * @returns {Promise<{town: Town, day: number}|{error: string}|null>} what was found
 */
export async function continueSavedTown() {
  const record = await readAutosave();
  if (!record) {
    return null;
  }
  try {
    const town = loadTown(record.text);
    return { town, day: streetDayOf(streetOf(town).minute) + 1 };
  } catch (error) {
    return { error: error.message };
  }
}

/**
 * Tells saving that a town is now on the page: it counts check-ins from here. A synthetic town (the debug tool) isn't
 * saved automatically.
 *
 * @param {{synthetic?: boolean}} [options] - synthetic: don't save this town automatically
 * @returns {void}
 */
export function townStarted(options) {
  saving.enabled = !(options && options.synthetic);
  saving.lastRound = app.town.round;
  renderSaveStatus();
}

/**
 * Writes the automatic save now (unless this town isn't saved automatically). The town is turned into text at once;
 * the browser writes it a moment later.
 *
 * @returns {Promise<boolean>} true once written
 */
export function autosaveNow() {
  if (!saving.enabled || !app.town) {
    return Promise.resolve(false);
  }
  const town = app.town;
  const minute = streetOf(town).minute;
  const record = { text: saveTown(town), day: streetDayOf(minute) + 1, minute };
  saving.lastRound = town.round;
  saving.lastSavedAt = performance.now();
  saving.pending = writeAutosave(record).then(function (written) {
    if (written) {
      saving.lastSaved = { day: record.day, minute: record.minute };
    } else {
      saving.blocked = true;
    }
    renderSaveStatus();
    return written;
  });
  return saving.pending;
}

/**
 * The automatic save being written, if any (for the smoke test: wait for it before reloading the page).
 *
 * @returns {Promise<boolean>} true once written
 */
export function autosaveSettled() {
  return saving.pending;
}

/**
 * Writes the automatic save if AUTOSAVE_CHECK_INS check-ins have passed since the last one (not in build mode, and not
 * more often than every LEAST_SECONDS_BETWEEN_SAVES real seconds). Called whenever the page refreshes its numbers.
 *
 * @returns {void}
 */
export function checkAutosave() {
  if (!saving.enabled || !app.town || app.buildMode) {
    return;
  }
  if (app.town.round - saving.lastRound < AUTOSAVE_CHECK_INS) {
    return;
  }
  if ((performance.now() - saving.lastSavedAt) / 1000 < LEAST_SECONDS_BETWEEN_SAVES) {
    return;
  }
  autosaveNow();
}

/**
 * Says in the flyout when the town was last saved in the browser, or that the browser's storage is blocked.
 *
 * @returns {void}
 */
function renderSaveStatus() {
  const status = element('#save-status');
  if (!status) {
    return;
  }
  let text = 'Your town is saved in this browser now and then (every two and a half days on the clock, and when you leave build mode), and continued when you come back.';
  if (saving.lastSaved) {
    text = `Saved in this browser at day ${saving.lastSaved.day}, ${clockText(saving.lastSaved.minute)}. It is saved again every two and a half days on the clock and when you leave build mode, and continued when you come back.`;
  }
  if (!saving.enabled) {
    text = 'This synthetic town isn’t saved in the browser. Start a new game to go back to saving.';
  } else if (saving.blocked) {
    text = 'This browser won’t let the page keep anything, so nothing is saved between visits. Download your town to keep it.';
  }
  status.textContent = text;
}

// ----- Files ------------------------------------------------------------------------------------------------------

/**
 * A name for the town's file: its starting town's name in lower case with dashes, and the day ("riverside-day-4.json").
 *
 * @param {Town} town - the town
 * @returns {string} the file name
 */
export function saveFileName(town) {
  let name = 'town';
  for (const key of Object.keys(STARTING_TOWNS.towns)) {
    if (STARTING_TOWNS.towns[key] === town.town) {
      name = STARTING_TOWNS.towns[key].label.split(' (')[0];
    }
  }
  if (name === 'town' && town.town && town.town.label) {
    name = town.town.label.split(' (')[0];
  }
  let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) {
    slug = 'town';
  }
  const day = streetDayOf(streetOf(town).minute) + 1;
  return `${slug}-day-${day}.json`;
}

/**
 * Offers the town as a .json file to download.
 *
 * @returns {void}
 */
function downloadSave() {
  const text = saveTown(app.town);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = saveFileName(app.town);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 60000);
  showLoadMessage(`Downloaded ${link.download}.`, 'good');
}

/**
 * Loads a town from a file the player chose. A file that isn't a save, or one from another version, is refused with
 * loadTown's plain message, and the town in play is kept.
 *
 * @param {File} file - the chosen file
 * @returns {Promise<void>} once read
 */
async function loadFromFile(file) {
  let town;
  try {
    const text = await file.text();
    town = loadTown(text);
  } catch (error) {
    showLoadMessage(`${error.message}. Your town is still here.`, 'bad');
    return;
  }
  showLoadMessage('', null);
  hooks.onLoaded(town, file.name);
}

/**
 * Shows (or hides, with no text) the line under Download and Load from file.
 *
 * @param {string} text - the line
 * @param {string|null} tone - 'good' or 'bad'
 * @returns {void}
 */
function showLoadMessage(text, tone) {
  const message = element('#load-message');
  message.hidden = !text;
  message.textContent = text;
  let color = 'var(--line)';
  if (tone) {
    color = `var(--${tone})`;
  }
  message.style.setProperty('--tone', color);
}
