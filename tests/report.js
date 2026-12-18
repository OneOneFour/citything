// The report: a town's figures for a person to read. It never passes or fails.
//   node tests/report.js [town=riverside] [seed=5] [rounds=500] [every=50]
// Every `every` rounds it prints households, people, people out of work, businesses open, the median wage, each
// tradable good's cheapest local price next to its import and export price at the gateway, and the money check.
import * as C from '../src/engine-node.js';

const townKey = process.argv[2] || 'riverside';
const seed = Number(process.argv[3]) || 5;
const rounds = Number(process.argv[4]) || 500;
const every = Number(process.argv[5]) || 50;

/**
 * A price for the table: two decimals, or '-' for none.
 *
 * @param {number|null|undefined} price - the price
 * @returns {string} the text
 */
function money(price) {
  if (price == null || !Number.isFinite(price)) {
    return '-';
  }
  return price.toFixed(2);
}

/**
 * Each tradable good and quality someone in town makes: its cheapest local price, and the gateway's import and export
 * prices, with where the local price sits in the band.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<string>} one line per good and quality
 */
function priceLines(town) {
  const lines = [];
  for (const good of Object.keys(C.GOODS)) {
    if (C.isLocalOnly(good) || C.isUtilityGood(good)) {
      continue;
    }
    for (const row of C.priceLadder(town, good)) {
      if (!row.sellers.length) {
        continue;
      }
      const local = row.sellers[0].price;
      let where = '';
      if (row.world != null && row.worldBuys != null) {
        const share = (local - row.worldBuys) / (row.world - row.worldBuys);
        where = ` (${Math.round(share * 100)}% up the band)`;
      } else if (row.world != null) {
        where = local <= row.world + 1e-9 ? ' (below import)' : ' (ABOVE import)';
      }
      const label = C.qualityGoodLabel(row.quality, good);
      lines.push(`    ${label.padEnd(22)} local ${money(local).padStart(8)}   export ${money(row.worldBuys).padStart(8)}   ` +
        `import ${money(row.world).padStart(8)}${where}`);
    }
  }
  return lines;
}

const town = C.createTown(seed, townKey);
const started = Date.now();
let worstError = 0;
for (let round = 0; round < rounds; round++) {
  C.runRound(town);
  worstError = Math.max(worstError, Math.abs(town.conservationError));
  if ((round + 1) % every === 0 || round === rounds - 1) {
    const row = town.history[town.history.length - 1];
    const open = C.businesses(town).filter(business => business.open);
    const median = C.typicalWage(town);
    console.log(`round ${town.round}: ${row.pop} households, ${row.people} people, ${row.unemp} out of work, ` +
      `${open.length} businesses open (${open.map(business => business.name).join(', ')}), median wage ` +
      `${money(median)}, wellbeing ${(row.wb * 100).toFixed(0)}%, money check ${town.conservationError.toExponential(1)}`);
    for (const line of priceLines(town)) {
      console.log(line);
    }
  }
}
const seconds = (Date.now() - started) / 1000;
const ok = worstError < 1e-6 ? 'OK' : 'FAILED';
console.log(`${townKey} seed ${seed}: ${rounds} rounds in ${seconds.toFixed(1)} s; money check ${ok} throughout ` +
  `(worst ${worstError.toExponential(1)})`);
