// build.js: Builds city-game-exp.html, a single page that works opened straight from disk.
//
//   npm run build          readable output (the default; easy to debug in the browser)
//   npm run build:min      minified, for a smaller file
//
// esbuild bundles src/ui/main.js and everything it imports (src/engine/) into one script, with the parsed config/*.jsonc put in
// where src/engine/config.js reads globalThis.TOWN_CONFIG. The script goes into src/shell.html in place of /*APP*/.

import fs from 'node:fs';
import * as esbuild from 'esbuild';
import { readConfig } from './src/config-files.js';

const minify = process.argv.includes('--minify');

const result = await esbuild.build({
  entryPoints: ['src/ui/main.js'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  minify: minify,
  charset: 'utf8',
  legalComments: 'none',
  define: { 'globalThis.TOWN_CONFIG': JSON.stringify(readConfig()) },
});

// a literal "</script" inside the code would end the page's script tag early
const app = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const shell = fs.readFileSync('src/shell.html', 'utf8');
if (!shell.includes('/*APP*/')) throw new Error('src/shell.html has no /*APP*/ placeholder');
const page = shell.replace('/*APP*/', () => app);   // a function, so "$" in the code isn't read as a replacement pattern
fs.writeFileSync('city-game-exp.html', page);
console.log(`wrote city-game-exp.html (${page.length.toLocaleString()} bytes${minify ? ', minified' : ''})`);
