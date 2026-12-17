// Regression fingerprint: runs every scenario for several seeds and hashes the full daily state
// (each node's cash, price, wage, job, home, quality). A refactor that changes no behaviour prints identical hashes.
//   node tests/fingerprint.js [days=360] [seeds=5,9,13]
import crypto from 'node:crypto';
import * as C from '../src/sim-node.js';
const days=+process.argv[2]||360, seeds=(process.argv[3]||'5,9,13').split(',').map(Number);
const plan={base:{}, crash:{150:'crash'}, energy:{150:'energy'}, farm:{60:'farm'}, twogroc:{100:'grocery'}, divers:{80:'workshop',90:'housing',100:'workshop',110:'housing',250:'crash'}, grow:{60:'housing',70:'housing',80:'workshop',90:'restaurant'}};
const r=x=>x==null?'-':typeof x==='number'?(Number.isFinite(x)?x.toFixed(6):String(x)):String(x);
for(const town of ['riverside','tiny']) for(const seed of seeds) for(const k in plan){
  const S=C.createTown(seed,town), h=crypto.createHash('sha1');
  for(let d=1;d<=days;d++){ if(plan[k][d]) C.actions[plan[k][d]](S); C.step(S);
    for(const n of S.nodes) h.update(`${n.id}|${n.gone?1:0}|${r(n.cash)}|${r(n.price)}|${r(n.wage)}|${n.job||''}|${n.home||''}|${n.quality||''}|${r(n.wb)};`);
  }
  console.log(`${town} s${seed} ${k.padEnd(8)} ${h.digest('hex').slice(0,16)} pop ${C.households(S).length}`);
}
