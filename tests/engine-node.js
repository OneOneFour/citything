// engine-node.js: The simulation for the tests and scripts: reads config/*.jsonc, then loads src/engine/ and the tests'
// own tools for running and reading a town (town-tools.js).
//   import * as C from './engine-node.js';
// The config has to be loaded first, and imports run in the order they're written, so node-config.js comes first.

import './node-config.js';
export * from '../src/engine/index.js';
export * from './town-tools.js';
