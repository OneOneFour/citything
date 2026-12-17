// index.js: Everything the simulation exports, for the page (src/ui/) and Node (src/engine-node.js, the tests).
//
// The simulation is split into engines with narrow interfaces between them:
//   core/      foundations every engine shares: config, the node classes, town queries, money (pay) and the ledger
//   economy/   businesses and production lines, pricing, wages, needs and shopping, homes, the outside market
//   world/     the map: tiles, lots, buildings, finding a lot
//   (traffic/  people moving on the map: schedules, routes, trips — from Phase 2)
// town.js builds a town (economy and world together) and day.js runs a day; they're the only files that orchestrate
// the engines.

export * from './core/util.js';
export * from './core/config.js';
export * from './core/entities.js';
export * from './core/queries.js';
export * from './core/ledger.js';

export * from './economy/market.js';
export * from './economy/choice.js';
export * from './economy/production.js';
export * from './economy/homes.js';
export * from './economy/households.js';
export * from './economy/needs.js';
export * from './economy/shopping.js';
export * from './economy/pricing.js';
export * from './economy/business.js';
export * from './economy/history.js';
export * from './economy/actions.js';

export * from './world/space.js';

export * from './town.js';
export * from './day.js';
