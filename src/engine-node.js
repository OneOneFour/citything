// engine-node.js: The simulation for Node (tests and scripts): reads config/*.jsonc, then loads src/engine/.
//   import * as C from './src/engine-node.js';
// The config has to be loaded first, and imports run in the order they're written, so node-config.js comes first.

import './node-config.js';
export * from './engine/index.js';
