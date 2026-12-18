// index.js: Everything the simulation exports, for the page (src/ui/) and Node (src/engine-node.js, the tests).
//
// The simulation is split into engines with narrow interfaces between them:
//   core/      foundations every engine shares: config, the node classes, town queries, money (pay) and the ledger
//   economy/   businesses and production lines, pricing, wages, needs and shopping, homes, the outside market
//   world/     the map: tiles, lots, buildings, finding a lot, entrances and routes along the roads
//   traffic/   people and vans on the map: trips on request, with room checked before setting off and queues at places
//              (trips.js), and where everyone is at any minute (movement.js); it reads the economy and the world but
//              never changes them, and the economy never imports it (it asks for trips and vans through
//              town.tripRequests)
// town.js builds a town (economy and world together), day.js runs the economy's day in its pieces (the rollover, the
// fast step, the slow reviews) and clock.js runs the one scheduler that calls them, and the traffic, in game-time
// order; they're the only files that orchestrate the engines.

export * from './core/util.js';
export * from './core/config.js';
export * from './core/entities.js';
export * from './core/queries.js';
export * from './core/ledger.js';
export * from './core/fingerprint.js';

export * from './economy/market.js';
export * from './economy/travel.js';
export * from './economy/trip-table.js';
export * from './economy/choice.js';
export * from './economy/inventory.js';
export * from './economy/production.js';
export * from './economy/making.js';
export * from './economy/deliveries.js';
export * from './economy/cover.js';
export * from './economy/errands.js';
export * from './economy/people.js';
export * from './economy/homes.js';
export * from './economy/households.js';
export * from './economy/needs.js';
export * from './economy/shopping.js';
export * from './economy/pricing.js';
export * from './economy/business.js';
export * from './economy/history.js';
export * from './economy/actions.js';
export * from './economy/events.js';

export * from './world/space.js';
export * from './world/routes.js';

export * from './traffic/trips.js';
export * from './traffic/movement.js';

export * from './town.js';
export * from './day.js';
export * from './clock.js';
export * from './round.js';
