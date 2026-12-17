// production.js: Making things: utilities settled jointly, capacity, local materials (sourcing by cost per unit of output), shops' morning plans, deliveries, exports and buying the rest of a recipe.

import { LOCAL_MATERIALS, SERVICES, WORLD, inputYield, isMaterial, linesOf, makesOf, materialOf, qualityIndex, recipeOf, staffSpeed } from './config.js';
import { worldBuyPrice, worldQualities, worldSellPrice } from './world.js';
import { availabilityOf, decide, firms, inputPrice, isOpen, isService, sectorFirms, sellers, staffOf } from './queries.js';
import { sell, trade } from './ledger.js';

export const speedOf=(S,f)=>{ const st=staffOf(S,f); return st.length ? st.reduce((a,h)=>a+staffSpeed(h.wb),0)/st.length : 1; };

// --- Utilities (power, water, transport) are ordinary businesses whose goods have no quality. Local utilities feed each other
// (water needs power, power needs water...), so what each can make today is solved together: plan each one's capacity
// (size, staff × speed, inputs), then work out what share of the demand the town can get, local first and imports for the rest.
// If that share is short (local utilities can't cover demand and the good can't be imported), every buyer gets that share.
export function settleUtilities(S){
  // Utilities get first call on each other's output (it's a small amount), so a shortage can't spiral them all down.
  const U=firms(S).filter(f=>isOpen(f)&&isService(f));
  S.availU={}; for(const g of SERVICES){ S.avail[g]=1; S.availU[g]=1; }
  for(let it=0; it<6; it++){
    for(const f of U) planCapacity(S,f);
    for(const g of SERVICES){
      const D=S.svcDemand[g]||0, L=U.filter(f=>f.sector===g).reduce((a,f)=>a+f.capT,0), imp=WORLD.sells[g]!=null?1:0;
      const supply=L+imp*Math.max(0,D-L), uD=Math.min(D, U.reduce((a,f)=>a+(f.capPlan||0)*(recipeOf(f).inputs[g]||0),0));
      S.availU[g]= uD>1e-9 ? Math.min(1,supply/uD) : 1;
      S.avail[g]= D-uD>1e-9 ? Math.min(1,Math.max(0,supply-uD)/(D-uD)) : 1;
    }
  }
  // demand the town can't meet counts against its local utilities, so they hire (or a new one opens)
  for(const g of SERVICES){
    const D=S.svcDemand[g]||0, mine=U.filter(f=>f.sector===g), short=D*(1-S.avail[g]), L=mine.reduce((a,f)=>a+f.capT,0);
    if(short>1e-6) for(const f of mine) f.unmetT=(f.unmetT||0)+short*(L>0?f.capT/L:1/mine.length);
  }
  // who supplies first: local utilities cheaper than the world, then the world, then dearer local ones
  for(const g of SERVICES){
    const wp=worldSellPrice(S,g)??Infinity, local=U.filter(f=>f.sector===g&&f.capT>0).sort((a,b)=>a.price-b.price);
    for(const f of local) f.left=f.capT;
    S.svcSellers[g]=local;
    let need=S.svcDemand[g]||0, units=0, cost=0;
    for(const f of local.filter(f=>f.price<=wp)){ const u=Math.min(need,f.capT); units+=u; cost+=u*f.price; need-=u; }
    if(need>0 && isFinite(wp)){ units+=need; cost+=need*wp; }
    S.svcPrice[g]= units>0 ? cost/units : local.length ? Math.min(...local.map(f=>f.price)) : isFinite(wp) ? wp : (S.svcPrice[g]||10);
  }
}

// --- what a business can make today before materials: the smaller of its size and what its staff can make.
//   staff output = worker-days (cut by any input without a quality that didn't fully arrive) × efficiency ÷ worker-days per unit
// A business that uses no local material finishes its plan here: its efficiency is just its staff's speed.
export function planCapacity(S,f){
  const R=recipeOf(f), staff=staffOf(S,f);
  let share=1, by='labour';
  // utilities get first call on each other's output (essential supply)
  for(const g in R.inputs){ if(isMaterial(g)) continue; const a=isService(f) ? (SERVICES.includes(g)?S.availU[g]:1) : availabilityOf(S,g); if(a<share-1e-9){ share=a; by=g; } }
  f.speed=speedOf(S,f); f.from=[];
  f.staffCap=staff.length*share*f.speed/R.labour;
  const size=f.profile.size||Infinity;
  f.capPlan=Math.min(size,f.staffCap);
  f.limitBy=!staff.length ? 'labour' : size<f.staffCap ? 'size' : by;
  if(!materialOf(R)){ f.qualityF=1; f.eff=f.speed; f.inputScale=1/Math.max(1e-9,f.eff); f.capT=f.capPlan; }
}

// per unit of output at 100% efficiency: labour (worker-days at the wage) and qualityless inputs
export const labourAt100=(n,R)=>R.labour>0 ? n.wage*R.labour : 0;
export const labourCostPerUnit=(n,R)=>labourAt100(n,R)/(n.eff||n.speed||1);
export function otherInputsPerUnit(S,R){ let c=0; for(const g in R.inputs) if(!isMaterial(g)) c+=R.inputs[g]*inputPrice(S,g); return c; }

// Every source for one line of a material, ranked by what it would cost the buyer per unit of OUTPUT:
//   (labour + other inputs + this line's material at this price) ÷ the efficiency it would run at (staff speed × the factor).
// The factor is +10% per quality level above what the line expects and −50% per level below. With several lines the worst
// line sets the business's factor, so a better source can't lift it above 100% on its own (it's counted as at most 1).
// So a better quality is worth its premium only if the extra efficiency saves more than it costs, and a worse quality
// only if its discount beats the penalty. Local producers and the outside world compete on the same terms.
export function materialSources(S,g,expect,speed,labour,other,need,capAt1){
  const local=sectorFirms(S,LOCAL_MATERIALS[g].madeBy).filter(f=>f.price>0).map(f=>({id:f.id, quality:f.quality, price:f.price, f}));
  const world=worldQualities('sells',g).map(t=>({id:'world', quality:t, price:worldSellPrice(S,g,t)}));
  return [...local,...world].map(s=>{
    s.qualityYield=inputYield(qualityIndex(s.quality)-qualityIndex(expect));
    const y=capAt1?Math.min(1,s.qualityYield):s.qualityYield;
    s.yield=(speed||1)*s.qualityYield; s.unitCost=(labour+other+need*s.price)/((speed||1)*y); return s;
  }).filter(s=>s.yield>0).sort((a,b)=>a.unitCost-b.unitCost);
}
// each line's sources, ranked, for a buyer (or a would-be buyer) of material g
export function lineSources(S,R,g,speed,labour,other){
  const L=linesOf(R,g);
  return L.map(l=>({line:l, sources:materialSources(S,g,l.quality,speed,labour,other,l.amount,L.length>1)}));
}
// the input quality factor from each line's factor: the worst line
export const worstLine=ys=>ys.length?Math.min(...ys):1;
// the cheapest way to fill every line (for estimates): its factor and the material cost per unit of output
export function bestMaterial(S,R,g,speed,labour,other){
  const ls=lineSources(S,R,g,speed,labour,other), best=ls.map(x=>x.sources[0]);
  if(best.some(b=>!b)) return null;
  const F=worstLine(best.map(b=>b.qualityYield)), eff=(speed||1)*F;
  return {F, eff, perUnit:ls.reduce((a,x,i)=>a+x.line.amount*best[i].price,0)/eff, best, lines:ls.map(x=>x.line)};
}

// --- local materials: each buyer reserves material for as much output as its size and staff allow. Every line is filled
// from its own ranked sources (cheapest first); a line's factor is the blend of what filled it, and the business's input
// quality factor is its worst line. Efficiency (staff speed × that factor) divides every line, so a worse factor means more
// material and more staff time per unit. A shortfall on any line lowers what it can make.
export function reserveMaterial(S,g){
  const M=LOCAL_MATERIALS[g];
  for(const f of sectorFirms(S,M.madeBy)) f.left=f.capT||0;
  for(const b of M.boughtBy.flatMap(sec=>sectorFirms(S,sec))){
    const R=recipeOf(b), sp=b.speed||1, size=b.profile.size||Infinity;
    const ls=lineSources(S,R,g,sp,labourAt100(b,R),otherInputsPerUnit(S,R));
    // fill every line for U units at factor F, from a copy of what's left; returns what each line got and its blended factor
    const fill=(U,F,commit)=>{
      const left=new Map(), res=[];
      for(const x of ls){
        const need=U*x.line.amount/(sp*F), ask=need; let got=0, ySum=0; const used=[];
        for(const s of x.sources){
          if(got>=need-1e-9) break;
          const key=s.f?s.f.id:'world|'+s.quality;
          const avail=s.f ? (left.has(key)?left.get(key):s.f.left) : (left.has(key)?left.get(key):Infinity);
          const t=Math.max(0,Math.min(need-got, avail)); if(t<=1e-9) continue;
          left.set(key,avail-t); got+=t; ySum+=t*s.qualityYield; used.push({s,t});
        }
        res.push({x, need, got, y:got>0?ySum/got:(x.sources[0]?x.sources[0].qualityYield:0), used});
      }
      if(commit) for(const r of res) for(const {s,t} of r.used){ if(s.f) s.f.left-=t; }
      return res;
    };
    // the factor depends on which sources fill each line, and how much each line needs depends on the factor: settle it
    let F=worstLine(ls.map(x=>x.sources[0]?x.sources[0].qualityYield:0)), U=0, res=[];
    for(let it=0; it<4 && F>0; it++){
      U=Math.min(size, b.staffCap*F);
      res=fill(U,F,false);
      const Fn=worstLine(res.map(r=>r.y));
      if(Math.abs(Fn-F)<1e-6 || Fn<=0) break;
      F=Fn;
    }
    // what the lines can support at that factor, then reserve for it
    if(F>0) U=Math.min(U, ...res.map(r=>r.need>1e-12 ? U*r.got/r.need : Infinity));
    else U=0;
    res = U>1e-9 ? fill(U,F,true) : [];
    b.from=[];
    for(const r of res) for(const {s,t} of r.used) b.from.push({line:r.x.line.quality, id:s.id, quality:s.quality, price:s.price, qualityYield:s.qualityYield, amount:t});
    b.capT=U; b.qualityF=F>0?F:(ls[0]&&ls[0].sources[0]?ls[0].sources[0].qualityYield:1); b.eff=sp*b.qualityF;
    b.inputScale=1/Math.max(1e-9,b.eff);
    b.lineFactors=res.map(r=>({quality:r.x.line.quality, y:r.y}));
    const roomSize=size-U, roomStaff=b.staffCap*b.qualityF-U;
    if(roomSize>1e-6 && roomStaff>1e-6 && b.staffCap>0) b.limitBy=g; else if(roomSize<=1e-6) b.limitBy='size'; else if(b.limitBy==='size') b.limitBy='labour';
    // what it wanted and got, line by line (for the inspector)
    const wantU=Math.min(size,b.staffCap*b.qualityF);
    b.inputs[g]={need:R.inputs[g], lines:linesOf(R,g).map(l=>({quality:l.quality, amount:l.amount, wanted:wantU*l.amount/Math.max(1e-9,b.eff),
      got:b.from.filter(e=>e.line===l.quality).reduce((a,e)=>a+e.amount,0)}))};
    b.inputs[g].got=b.inputs[g].lines.reduce((a,l)=>a+l.got,0);
  }
}
// --- Shops and restaurants decide each morning how much to make, before customers arrive (the "newsvendor" choice).
// Make the forecast (a week's average of customers, served or turned away) plus a nudge set by the margin: a missed
// sale costs the margin (price − input cost), a wasted unit costs its inputs (wages are paid either way). So a high-margin
// business makes a little extra and a low-margin one a little less. Nothing carries over: leftovers are wasted.
export function planProduction(S,f){
  const c=f.cost, price=f.price||1, inputs=c?Math.max(0,c.total-(c.parts.labour||0)):price*0.5;
  const cr=Math.min(0.95,Math.max(0.05,(price-inputs)/price));          // the share of days it should cover demand
  if(f.demEMA==null){ f.demEMA=f.capT*0.6; f.demVar=Math.pow(f.capT*0.15,2); }
  const z=4.91*(Math.pow(cr,0.14)-Math.pow(1-cr,0.14));                 // ≈ the normal quantile for cr
  f.cr=cr; f.plan=Math.max(0,Math.min(f.capT, f.demEMA+z*Math.sqrt(Math.max(0,f.demVar))));
  f.atCap = f.plan>=f.capT-1e-6;
}
// --- take delivery of the reserved material for the units actually made: each reservation scaled to what was made
export function deliverMaterial(S,b,made){
  const R=recipeOf(b), g=materialOf(R), share=b.capT>1e-9?Math.min(1,made/b.capT):0;
  for(const e of b.from){
    const mat=e.amount*share; if(mat<=1e-12) continue;
    if(e.id==='world') trade(S,'world',b.id,g,mat,e.price,e.quality); else sell(S,S.byId[e.id],b.id,g,mat,e.price,e.quality);
  }
  if(b.inputs[g]) b.inputs[g].used=made*R.inputs[g]*b.inputScale;
}

// --- does exporting pay? Only if the outside price (less haulage) covers what a unit's inputs cost; wages are paid anyway,
// so they don't count today. When it doesn't pay, the business makes only what the town buys: idle staff, losses, and in
// time layoffs. So flooding the outside market (which pushes its price down) stops paying.
export function noteExportPays(S,f){
  const c=f.cost, inputs=c?c.total-(c.parts.labour||0):0, wp=worldBuyPrice(S,makesOf(f),f.quality)??0, pays=wp>=inputs;
  if(f.exportPays!==undefined && pays!==f.exportPays) decide(S,f, pays ? `Exporting again: the outside price ($${wp.toFixed(2)}) covers a unit's inputs ($${inputs.toFixed(2)})`
                                                                     : `Stopped exporting: the outside price ($${wp.toFixed(2)}) is below a unit's inputs ($${inputs.toFixed(2)})`);
  f.exportPays=pays; f.exportInputs=inputs;
}
// --- a business that can export makes all it can; the outside world buys whatever the town didn't, at the world price less haulage
export function exportOutput(S,f,made){
  const g=makesOf(f), toWorld=Math.max(0,made-(f.servedT||0));
  f.made=made;
  if(toWorld>0){ sell(S,f,'world',g,toWorld,worldBuyPrice(S,g,f.quality),f.quality); f.exportT=(f.exportT||0)+toWorld; }
}

// --- buying a utility: the town's share of whatever is asked today, from the cheapest local utility with room, then the
// outside world, then dearer local ones. Households can only take what they can pay for.
export function buyService(S,buyer,g,units){
  S.svcDemandT[g]+=units;
  const node=S.byId[buyer], wp=worldSellPrice(S,g)??Infinity, hh=node.kind==='household', sellers=S.svcSellers[g]||[];
  let want=units*S.avail[g], got=0, cost=0, local=0;
  const take=(u,price)=>{ u=Math.min(u,want); if(hh) u=Math.min(u,Math.max(0,node.cash)/price); return Math.max(0,u); };
  const fromLocal=f=>{ const u=take(f.left,f.price); if(u>0){ sell(S,f,buyer,g,u,f.price,null); f.left-=u; want-=u; got+=u; cost+=u*f.price; local+=u; } };
  sellers.filter(f=>f.price<=wp).forEach(fromLocal);
  if(isFinite(wp)){ const u=take(units,wp); if(u>0){ trade(S,'world',buyer,g,u,wp,null); want-=u; got+=u; cost+=u*wp; } }
  sellers.filter(f=>f.price>wp).forEach(fromLocal);
  return {units:got, cost, local};
}

// --- every producer buys the rest of its recipe for what it made, divided by its yield: service units and qualityless imports
export function buyRecipe(S,f,made){
  const R=recipeOf(f);
  for(const g in R.inputs){
    if(isMaterial(g)) continue;
    const units=made*R.inputs[g]*f.inputScale;
    if(SERVICES.includes(g)) buyService(S,f.id,g,units/Math.max(1e-9,S.avail[g]));
    else trade(S,'world',f.id,g,units,worldSellPrice(S,g),null);
  }
}
