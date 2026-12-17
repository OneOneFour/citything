// config-files.js: Reading config/*.jsonc in Node (for the build and the tests). The page never runs this: build.js
// puts the parsed config straight into it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from './sim/util.js';

const CONFIG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config');

/**
 * Read and parse the three config files.
 * @returns {{economy: object, settings: object, town: object}}
 */
export function readConfig() {
  function read(name) {
    const text = fs.readFileSync(path.join(CONFIG_DIR, name + '.jsonc'), 'utf8');
    return parseJsonc(text);
  }
  return { economy: read('economy'), settings: read('settings'), town: read('town') };
}
