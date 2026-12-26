// build-page.js: Makes a page that works opened straight from disk: esbuild bundles a script and everything it imports,
// with the parsed config/*.jsonc put in where src/engine/core/config.js reads globalThis.TOWN_CONFIG, and the result
// goes into src/shell.html in place of /*APP*/. build.js makes the game with it; the page test (tests/page-smoke.js)
// makes its own copy of the page, with the test's hooks added.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { readConfig } from './src/config-files.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

/**
 * Builds a page.
 *
 * @param {string} entry - the script to start from, relative to the project, e.g. 'src/ui/main.js'
 * @param {boolean} minify - whether to minify it, for a smaller file
 * @returns {Promise<string>} the page's HTML
 */
export async function buildPage(entry, minify) {
  const result = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    write: false,
    minify,
    charset: 'utf8',
    legalComments: 'none',
    define: { 'globalThis.TOWN_CONFIG': JSON.stringify(readConfig()) },
  });
  // a literal "</script" inside the code would end the page's script tag early
  const app = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const shell = fs.readFileSync(path.join(ROOT, 'src', 'shell.html'), 'utf8');
  if (!shell.includes('/*APP*/')) {
    throw new Error('src/shell.html has no /*APP*/ placeholder');
  }
  // a function, so "$" in the code isn't read as a replacement pattern
  return shell.replace('/*APP*/', () => app);
}
