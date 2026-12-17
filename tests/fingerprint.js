// Regression fingerprint: runs every scenario for several seeds and hashes the full daily state
// (each node's cash, price, wage, job, household, home, quality). A refactor that changes no behaviour prints identical
// hashes. People are nodes, so each person's job and household are hashed along with every household.
// A household's job is hashed by business (a job names a production line, 'n12:kitchen'), and a business's price and
// wage are each of its lines' in turn.
//   node tests/fingerprint.js [days=360] [seeds=5,9,13]
import crypto from 'node:crypto';
import * as C from '../src/engine-node.js';
const days=+process.argv[2]||360, seeds=(process.argv[3]||'5,9,13').split(',').map(Number);
const plan={base:{}, crash:{150:'crash'}, energy:{150:'energy'}, farm:{60:'farm'}, twogroc:{100:'grocery'}, divers:{80:'workshop',90:'housing',100:'workshop',110:'housing',250:'crash'}, grow:{60:'housing',70:'housing',80:'workshop',90:'restaurant'}, cafe:{60:'cafe'}};
const r=x=>x==null?'-':typeof x==='number'?(Number.isFinite(x)?x.toFixed(6):String(x)):String(x);
// the business a job id belongs to: 'n12:kitchen' -> 'n12' (an id without a line part is already the business's)
function employerOf(job){ if(!job) return ''; return String(job).split(':')[0]; }
// a node's price and wage: each of a business's production lines in turn; otherwise the node's own
function pricesAndWages(node){ const priced=node.lines||[node]; return priced.map(p=>`${r(p.price)},${r(p.wage)}`).join('/'); }
for(const town of ['riverside','tiny']) for(const seed of seeds) for(const k in plan){
  const S=C.createTown(seed,town), h=crypto.createHash('sha1');
  for(let d=1;d<=days;d++){ if(plan[k][d]) C.actions[plan[k][d]](S); C.step(S);
    for(const n of S.nodes){ h.update(`${n.id}|${n.gone?1:0}|${r(n.cash)}|${pricesAndWages(n)}|${employerOf(n.job)}|${n.household||''}|${n.home||''}|${n.quality||''}|${r(n.wb)};`); }
  }
  console.log(`${town} s${seed} ${k.padEnd(8)} ${h.digest('hex').slice(0,16)} pop ${C.households(S).length} people ${C.people(S).length}`);
}
