// config-files.js: Reading config/*.jsonc and config/buildings/*.jsonc in Node (for the build and the tests). The page
// never runs this: build.js puts the parsed config straight into it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from './engine/core/util.js';

const CONFIG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config');
const BUILDINGS_DIR = path.join(CONFIG_DIR, 'buildings');

/**
 * Read and parse one JSONC file.
 *
 * @param {string} file - the file's full path
 * @returns {object} its contents
 */
function readJsoncFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  try {
    return parseJsonc(text);
  } catch (error) {
    throw new Error(`${path.relative(path.join(CONFIG_DIR, '..'), file)}: ${error.message}`);
  }
}

/**
 * Read every building file economy.jsonc lists (buildings.homes and buildings.businesses), in the order listed, each
 * from config/buildings/<key>.jsonc. A file in config/buildings that isn't listed, or a listed key with no file, is an
 * error, so nothing is left out by accident.
 *
 * @param {{homes: Array<string>, businesses: Array<string>}} lists - economy.jsonc buildings
 * @returns {{homes: Object<string, object>, businesses: Object<string, object>}} each building file, parsed, by key, in
 *   the order listed
 */
function readBuildings(lists) {
  if (!lists || !Array.isArray(lists.homes) || !Array.isArray(lists.businesses)) {
    throw new Error('economy.jsonc: "buildings" needs a list of "homes" and a list of "businesses"');
  }
  const listed = new Set();
  const buildings = { homes: {}, businesses: {}, civic: {} };
  for (const group of ['homes', 'businesses', 'civic']) {
    for (const key of lists[group] || []) {
      if (listed.has(key)) {
        throw new Error(`economy.jsonc buildings: "${key}" is listed twice`);
      }
      listed.add(key);
      const file = path.join(BUILDINGS_DIR, key + '.jsonc');
      if (!fs.existsSync(file)) {
        throw new Error(`economy.jsonc buildings lists "${key}", but there is no config/buildings/${key}.jsonc`);
      }
      buildings[group][key] = readJsoncFile(file);
    }
  }
  for (const fileName of fs.readdirSync(BUILDINGS_DIR).sort()) {
    if (!fileName.endsWith('.jsonc')) {
      continue;
    }
    const key = fileName.slice(0, -'.jsonc'.length);
    if (!listed.has(key)) {
      throw new Error(`config/buildings/${fileName} isn't listed in economy.jsonc buildings (homes, businesses or civic)`);
    }
  }
  return buildings;
}

/**
 * Read and parse the config files and the building files.
 *
 * @returns {{economy: object, settings: object, needs: object, town: object, behaviour: object, traffic: object,
 *   zoning: object, buildings: object}}
 *   each file, parsed; buildings holds the building files, {homes: {...}, businesses: {...}}, by key
 */
export function readConfig() {
  /**
   * Read and parse one of the config files in config/.
   *
   * @param {string} name - the file's name in config/, without .jsonc
   * @returns {object} its contents
   */
  function read(name) {
    return readJsoncFile(path.join(CONFIG_DIR, name + '.jsonc'));
  }
  const economy = read('economy');
  return {
    economy: economy,
    settings: read('settings'),
    needs: read('needs'),
    town: read('town'),
    behaviour: read('behaviour'),
    traffic: read('traffic'),
    zoning: read('zoning'),
    buildings: readBuildings(economy.buildings),
  };
}
