// index.js: Everything the simulation exports, for the page (src/ui/) and the tests (tests/engine-node.js).
//
// The simulation is split into engines with narrow interfaces between them:
//   core/      foundations every engine shares: config, the node classes, the town's indexes and queries, money (pay)
//              and the ledger
//   economy/   counts ROUNDS: every business, home building and household is reviewed once a round, from a queue
//              (round.js): businesses and production lines, pricing, wages, needs and shopping, homes, the outside
//              world through gateways, and travel as the economy sees it (travel messages and the trip table)
//   world/     the map: tiles, lots, buildings, finding a lot, and the road graph (junctions, links, entrances,
//              routes and free-flow travel times)
//   traffic/   the street day: each person's stops from the trip table, people and trucks moving along the road graph,
//              and the travel messages they write when they arrive
// town.js builds a town (economy and world together) and hands the economy its free-flow travel estimate; round.js runs
// the reviews; street.js is the street clock, the one scheduler that runs traffic and the reviews together. They are
// the only files that join the engines.

export * from './core/util.js';
export * from './core/config.js';
export * from './core/entities.js';
export * from './core/town-index.js';
export * from './core/queries.js';
export * from './core/ledger.js';
export * from './core/time.js';

export * from './economy/market.js';
export * from './economy/travel.js';
export * from './economy/trip-table.js';
export * from './economy/choice.js';
export * from './economy/inventory.js';
export * from './economy/production.js';
export * from './economy/homes.js';
export * from './economy/households.js';
export * from './economy/needs.js';
export * from './economy/shopping.js';
export * from './economy/pricing.js';
export * from './economy/business.js';
export * from './economy/history.js';
export * from './economy/actions.js';
export * from './economy/household-review.js';
export * from './economy/business-review.js';
export * from './economy/home-review.js';
export * from './economy/town-review.js';
export * from './economy/treasury.js';
export * from './economy/developers.js';
export * from './economy/grid.js';
export * from './economy/flows.js';
export * from './economy/goods.js';
export * from './economy/dispatch.js';
export * from './economy/grid-till.js';
export * from './economy/plants.js';
export * from './world/coverage.js';
export * from './world/water-networks.js';
export * from './economy/town-works.js';
export * from './economy/wind.js';
export * from './economy/grid-now.js';

export * from './world/space.js';
export * from './world/fit.js';
export * from './world/claims.js';
export * from './world/zones.js';
export * from './world/draft.js';
export * from './world/roadgraph.js';
export * from './world/road-kinds.js';
export * from './world/road-lines.js';

export * from './status.js';
export * from './work.js';

export * from './core/modes.js';
export * from './traffic/demand.js';
export * from './economy/loads.js';
export * from './traffic/town-traffic.js';
export * from './traffic/positions.js';
export { findWalkBetween } from './traffic/walk.js';
export { buildFromTiles } from './traffic/builder-tiles.js';

export * from './town.js';
export * from './round.js';
export * from './street.js';
export * from './build.js';
export * from './budget.js';
export * from './save.js';
