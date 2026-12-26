// build.js: Builds city-game-exp.html, a single page that works opened straight from disk (build-page.js).
//
//   npm run build          readable output (the default; easy to debug in the browser)
//   npm run build:min      minified, for a smaller file

import fs from 'node:fs';
import { buildPage } from './build-page.js';

const minify = process.argv.includes('--minify');
const page = await buildPage('src/ui/main.js', minify);
fs.writeFileSync('city-game-exp.html', page);
console.log(`wrote city-game-exp.html (${page.length.toLocaleString()} bytes${minify ? ', minified' : ''})`);
