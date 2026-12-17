// town.js: Building a town: createSim from config/town.jsonc, and constructors for businesses, homes and households (with their attitudes).

import { makeRng } from './util.js';
import { HOMES, QUALITY_KEYS, RECIPES, SECTORS, SERVICES, SETTINGS, SPECS, STARTING_TOWNS, STARTING_WELLBEING, WORLD, canExport, qualityIndex } from './config.js';
import { TownIndex, makeEntity } from './entities.js';
import { INDEX_KEYS, worldBuyPrice, worldSellPrice } from './world.js';
import { firms, households, isService, log, residences, sectorFirms, staffOf } from './queries.js';
import { resetFlows } from './ledger.js';
import { WANT_KEYS } from './food.js';
import { estimateCost, unitCost } from './pricing.js';

export function createSim(seed,townKey){
  const TOWN=STARTING_TOWNS.towns[townKey||STARTING_TOWNS.default];
  const rng=makeRng(seed||7);
  const W={idx:{}, mean:{}, depth:{}, netImports:{}}; for(const k of INDEX_KEYS){ W.idx[k]=1; W.mean[k]=1; }
  for(const g in WORLD.depth){ const [lo,hi]=WORLD.depth[g]; W.depth[g]=lo+(hi-lo)*rng(); W.netImports[g]=0; }   // each run draws how deep each outside market is
  const S={ town:TOWN, day:0, nodes:[], byId:{}, rng, log:[], culture:newCulture(), transfers:[], goods:[], history:[], nextId:1, world:W, worldHist:[], 
            worldToday:{in:{},out:{}}, priceHist:[], nameUse:{}, avail:{}, svcPrice:{}, svcSellers:{}, svcDemand:{}, svcDemandT:{} };
  for(const g of SERVICES){ S.avail[g]=1; S.svcPrice[g]=worldSellPrice(S,g)??10; S.svcSellers[g]=[]; S.svcDemandT[g]=0; }
  S.index=new TownIndex();
  S.add=o=>{ const n=makeEntity(S.index,o); n.id=n.id||('n'+(S.nextId++)); n.cash=n.cash??0; resetFlows(n); n.inE={}; n.outE={}; n.decisions=[];
             S.nodes.push(n); S.byId[n.id]=n; S.index.invalidate(); return n; };
  S.add({id:'world', kind:'world', name:'Outside world', emoji:'🌍', x:0.93, y:0.5, cash:Infinity});

  const ref={}, homes={};
  for(const o of TOWN.firms){ const {ref:r, sector, owner, ...rest}=o; ref[r]=newFirm(S,sector,rest); }
  for(const r of TOWN.homes){ const {landlord, ...rest}=r; homes[r.name]=newHome(S,rest); }
  const names=TOWN.householdNames; let ni=0;
  S.newName=()=>{ const n=names[ni%names.length]+(ni>=names.length?' '+(Math.floor(ni/names.length)+1):''); ni++; return n; };
  const H=TOWN.households.map(x=>newHousehold(S, homes[x.home].id, x.job?ref[x.job].id:null, x.cash));
  for(const h of H){ h.since=-ATTITUDES.startingDaysInTown; for(const k of WANT_KEYS) h.strength[k]=1; }   // the starting town is settled: its wants are full strength

  // who owns what: 'world', 'occupant' or 'household:N'
  const resolve=(who,home)=> who==null ? null : who==='world' ? 'world'
    : who==='occupant' ? (households(S).find(h=>h.home===home.id)?.id||null) : H[+who.split(':')[1]].id;
  for(const o of TOWN.firms) ref[o.ref].owner=resolve(o.owner);
  for(const r of TOWN.homes) homes[r.name].landlord=resolve(r.landlord, homes[r.name]);
  for(const f of firms(S)) f.wanted=staffOf(S,f).length;
  // opening prices: services' come from the town file; everyone else opens at its estimated cost plus markup
  for(const g of SERVICES) S.svcDemand[g]=households(S).length*1.6;
  for(const f of firms(S)) if(f.price==null) f.price=f.priceLogged=openingPrice(S,f);
  for(const r of residences(S)) r.price=r.priceLogged=unitCost(S,r,r.cap).total*(1+r.profile.markup);
  log(S,TOWN.welcome||'Welcome to town.');
  return S;
}

// A business's set-up: its sector's typical profile, varied for new businesses unless created 'exact'
export function makeProfile(S,sector,exact){
  const T=SECTORS[sector], pf={...T.profile};
  if(T.vary && !exact){
    const v=(x,share)=>x*(1-share+2*share*S.rng());
    if(pf.size) pf.size=Math.max(1,Math.round(v(pf.size,SETTINGS.variation.share)));
    pf.baseWage=Math.round(v(pf.baseWage,SETTINGS.variation.share));
    pf.markup=Math.round(v(pf.markup,SETTINGS.variation.share)*100)/100;
  }
  return pf;
}

export function newFirm(S,sector,o){
  const T=SECTORS[sector], spec=o.spec||null, N=spec?SPECS[spec]:T, nk=spec?sector+'|'+spec:sector, k=S.nameUse[nk]=(S.nameUse[nk]||0)+1;
  const pf=o.profile ? {...o.profile} : makeProfile(S,sector,o.exact);
  const quality=T.service ? null : (o.quality || T.qualities[0]);
  const taste=o.taste ?? (S.rng()*2-1)*SETTINGS.choice.placeTasteSpread;
  const {profile, exact, ...rest}=o;
  return S.add({kind:'firm', sector, spec, name:N.names?N.names[(k-1)%N.names.length]:N.label, emoji:(N.emojis?N.emojis[(k-1)%N.emojis.length]:(N.emoji||T.emoji)),
    open:true, owner:null, wanted:0, price:null, wage:pf.baseWage,
    profitEMA:0, revEMA:0, age:0, lossDays:0, vacantDays:0, servedEMA:0, capEMA:0, unmetEMA:0, made:0, from:[],
    ...rest, profile:pf, quality, taste, speed:1, eff:1, qualityF:1, inputScale:1,
    priceLogged:rest.price??null});
}
export function openingPrice(S,f){
  const E=estimateCost(S,f.sector,f.quality,f.profile,Math.max(1,f.wanted),f.spec);
  let est=E.price;
  // a utility pays whole workers however little it sells, so it opens priced for its share of the town's demand
  if(isService(f)){
    const rivals=Math.max(1,sectorFirms(S,f.sector).length), units=Math.max(1,Math.min(E.capacity,(S.svcDemand[f.sector]||0)/rivals));
    const idle=Math.max(0, Math.max(1,f.wanted)*f.wage/units - E.labour);
    est+=idle*(1+f.profile.markup);
  }
  return canExport(f.sector,f.quality) ? Math.max(est, worldBuyPrice(S,RECIPES[f.sector].makes,f.quality)) : est;
}

// A home is built to a quality (its quality cap). Its condition can drop it below that: one level below each threshold in qualityDrops.
export const homeQuality=(built,cond)=>QUALITY_KEYS[Math.max(0, qualityIndex(built)-HOMES.qualityDrops.filter(c=>cond<c-1e-12).length)];
export function setHomeQuality(r){ r.quality=homeQuality(r.built,r.condition); }
export function newHome(S,r){
  const flat=r.tenure==='rent';
  const home=S.add({kind:'residence', built:'standard', condition:1, ...r, landlord:null, price:null, priceLogged:null,
    profile:{homes:r.cap, markup:flat?HOMES.markupFlat:HOMES.markupHouse},
    profitEMA:0, servedEMA:0, capEMA:r.cap, unmetEMA:0, revEMA:0});
  setHomeQuality(home);
  return home;
}

// --- attitudes (settings.attitudes): each household draws a liking in [0,1] per item, logistic(m + spread·normal), where m
// blends the outside culture with the town's residents. The outside culture random-walks slowly (updateCulture).
export const ATTITUDES=SETTINGS.attitudes, ATTITUDE_KEYS=Object.keys(ATTITUDES.mean);
export const logit=p=>Math.log(Math.max(1e-6,p)/Math.max(1e-6,1-p)), logistic=x=>1/(1+Math.exp(-x));
export const gauss=S=>Math.sqrt(-2*Math.log(S.rng()+1e-12))*Math.cos(2*Math.PI*S.rng());
export function newCulture(){ const c={}; for(const k of ATTITUDE_KEYS) c[k]=logit(ATTITUDES.mean[k]); return {outside:c, base:{...c}}; }
export function updateCulture(S){
  const C=S.culture; for(const k of ATTITUDE_KEYS) C.outside[k]+=ATTITUDES.drift*gauss(S)+ATTITUDES.revert*(C.base[k]-C.outside[k]);
}
// the town's residents' mean liking for each item, and the mean of its logit (the residents' typical liking, which newcomers
// blend in; blending the logit of the plain mean would ratchet medians towards ½ generation after generation)
export function residentMeans(S,inLogits){ const hh=households(S); if(!hh.length || S.day===0) return null;   // the starting town draws from the outside culture
  const m={}; for(const k of ATTITUDE_KEYS) m[k]=hh.reduce((a,h)=>a+(inLogits?logit(h.att[k]):h.att[k]),0)/hh.length; return m; }
export function drawAttitudes(S){
  const res=residentMeans(S,true), a={};
  for(const k of ATTITUDE_KEYS){
    const m=res ? (1-ATTITUDES.residentsPull)*S.culture.outside[k]+ATTITUDES.residentsPull*res[k] : S.culture.outside[k];
    a[k]=logistic(m+ATTITUDES.spread[k]*gauss(S));
  }
  return a;
}
// each household draws how many portions it eats a day; each portion is one it would eat out with chance att.eatOut
export const drawInt=(S,[lo,hi])=>lo+Math.floor(S.rng()*(hi-lo+1));
export function newHousehold(S,home,job,cash){
  const portions=drawInt(S,SETTINGS.food.portions), att=drawAttitudes(S);
  let mealsOut=0; for(let i=0;i<portions;i++) if(S.rng()<att.eatOut) mealsOut++;
  const [mlo,mhi]=SETTINGS.food.moneyValue, moneyValue=mlo*Math.pow(mhi/mlo,S.rng());   // log-uniform: as many thrifty as lavish
  return S.add({kind:'household', name:S.newName(), cash, home, job, usual:{}, away:{}, shop:null, eat:null, needs:{}, wb:STARTING_WELLBEING, unempDays:0,
                portions, mealsOut, moneyValue, att, since:S.day, unlocked:{}, strength:{}, recent:{}, levelFill:{}, contentment:1, incomeEMA: job?S.byId[job].wage:0});
}
