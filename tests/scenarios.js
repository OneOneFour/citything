// Headless scenario runner: runs the simulation for two years under each scenario and checks that money is conserved every day.
//   node tests/scenarios.js [seed] [scenario]
import * as C from '../src/engine-node.js';
// each print: households (pop), people, people out of work (un), the town's money, households' average cash and wellbeing;
// each rented home: occupied/units, rent, its lowest unit's condition (c) and its quality
function sm(S,d){const hh=C.households(S);
 // each business: name[quality]:staff (people working there; X if closed)/cash, then each production line's price/efficiency (with its staff,
 // when it has several lines)
 const b=C.businesses(S).map(function(business){
  const lines=business.lines.map(line=>`${business.lines.length>1?line.key+' '+C.staffOf(S,line).length+' ':''}p${line.price.toFixed(2)}/e${(line.eff||0).toFixed(2)}`).join(',');
  return `${business.name.slice(0,8)}${business.quality?'['+business.quality[0].toUpperCase()+']':''}:${C.staffOf(S,business).length}${C.isOpen(business)?'':'X'}/$${business.cash.toFixed(0)}/${lines}`; }).join(' ');
 const r=S.nodes.filter(n=>n.kind==='residence'&&n.tenure==='rent').map(r=>`${r.name.slice(0,6)}:${C.occupants(S,r)}/${r.cap} $${r.price.toFixed(1)} c${Math.min(...r.units.map(unit=>unit.condition)).toFixed(2)}${r.quality[0].toUpperCase()}`).join(' ');
 console.log(`d${d} pop ${hh.length} people ${C.people(S).length} un ${C.peopleOutOfWork(S).length} $${C.townMoney(S).toFixed(0)} hh$ ${(hh.reduce((a,h)=>a+h.cash,0)/Math.max(1,hh.length)).toFixed(0)} wb ${(hh.reduce((a,h)=>a+h.wb,0)/Math.max(1,hh.length)).toFixed(2)}\n   ${b}\n   ${r}`);}
const plan={base:{}, crash:{150:'crash'}, energy:{150:'energy'}, farm:{60:'farm'}, twogroc:{100:'grocery'}, divers:{80:'workshop',90:'housing',100:'workshop',110:'housing',250:'crash'}, grow:{60:'housing',70:'housing',80:'workshop',90:'restaurant'}, cafe:{60:'cafe'}};
const seed=+process.argv[2]||5, only=process.argv[3];
for(const k in plan){ if(only&&k!==only) continue; console.log('== '+k); const S=C.createTown(seed);
 for(let d=1;d<=720;d++){ if(plan[k][d]) C.actions[plan[k][d]](S); C.step(S);
  if(Math.abs(S.conservationError)>1e-6){console.log('ERR',d,S.conservationError);process.exit(1);} if(d%240===0) sm(S,d);}
}
