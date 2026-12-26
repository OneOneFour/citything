// node-config.js: Makes the config available to the simulation in Node. Import it before anything in src/engine/ (as
// engine-node.js does). A script that wants a different config can set globalThis.TOWN_CONFIG before importing.

import { readConfig } from '../src/config-files.js';

if (!globalThis.TOWN_CONFIG) globalThis.TOWN_CONFIG = readConfig();
