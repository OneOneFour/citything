// config-files.js: Reading config/*.jsonc in Node (for the build and the tests). The page never runs this: build.js
// puts the parsed config straight into it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from './engine/core/util.js';

const CONFIG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config');

/**
 * Read and parse the config files.
 *
 * @returns {{economy: object, settings: object, needs: object, town: object, behaviour: object}} each file, parsed
 */
export function readConfig() {
  /**
   * Read and parse one config file.
   *
   * @param {string} name - the file's name in config/, without .jsonc
   * @returns {object} its contents
   */
  function read(name) {
    const text = fs.readFileSync(path.join(CONFIG_DIR, name + '.jsonc'), 'utf8');
    return parseJsonc(text);
  }
  return {
    economy: read('economy'), settings: read('settings'), needs: read('needs'), town: read('town'),
    behaviour: read('behaviour'),
  };
}
