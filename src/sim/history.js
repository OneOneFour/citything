// history.js: The money check, history for the charts, the price board's history, and the needs report.

import { sum } from './util.js';
import { GOODS, QUALITY_KEYS, SETTINGS, WORLD, makesOf } from './config.js';
import { worldBuyPrice, worldSellPrice } from './world.js';
import { ATTITUDE_KEYS, logistic, residentMeans } from './town.js';
import { households, sellers, townMoney } from './queries.js';
import { sell } from './ledger.js';
import { WANTS } from './food.js';

// --- the money check and the history used by the charts
export function recordHistory(S,before){
  const after=townMoney(S);
  S.conservationError=(after-before)-(sum(S.worldToday.in)-sum(S.worldToday.out));
  const hh=households(S); let receipts=0;
  for(const t of S.transfers) if(t.to!=='world'&&t.cat!=='arrives') receipts+=t.amt;
  const exports=Object.keys(WORLD.buys).reduce((a,g)=>a+(S.worldToday.in[g]||0),0);
  S.history.push({day:S.day, money:after, pop:hh.length, unemp:hh.filter(h=>!h.job).length,
                  wIn:sum(S.worldToday.in), wOut:sum(S.worldToday.out), exports, receipts,
                  wb:hh.reduce((a,h)=>a+h.wb,0)/Math.max(1,hh.length)});
  if(S.history.length>1000) S.history.shift();
  S.worldHist.push({...S.world.idx}); if(S.worldHist.length>540) S.worldHist.shift();
  recordPrices(S);
}
// The price board's history: for every good and quality, the cheapest seller in town, the outside world's prices,
// and net imports today in units (negative = the town exported more than it imported).
export function recordPrices(S){
  const net={};
  for(const x of S.goods){ if(x.good==='labour') continue; const k=x.good+'|'+(x.quality||'');
    if(x.from==='world' && x.to!=='world') net[k]=(net[k]||0)+x.units; else if(x.to==='world' && x.from!=='world') net[k]=(net[k]||0)-x.units; }
  const local={}; for(const n of sellers(S)){ const k=makesOf(n)+'|'+(n.quality||''); if(n.price>0 && !(local[k]<=n.price)) local[k]=n.price; }
  const row={day:S.day};
  for(const g in GOODS){ if(g==='labour') continue;
    for(const t of GOODS[g].hasQuality?QUALITY_KEYS:[null]){ const k=g+'|'+(t||''), sell=worldSellPrice(S,g,t), buy=worldBuyPrice(S,g,t);
      if(local[k]==null && sell==null && buy==null && !net[k]) continue;
      row[k]={local:local[k]??null, sell, buy, net:net[k]||0}; } }
  S.priceHist.push(row); if(S.priceHist.length>540) S.priceHist.shift();
  // the town's net imports of each good (all qualities), averaged, which pull its outside price
  const byGood={}; for(const k in net){ const g=k.split('|')[0]; byGood[g]=(byGood[g]||0)+net[k]; }
  for(const g in S.world.netImports) S.world.netImports[g]+=((byGood[g]||0)-S.world.netImports[g])/SETTINGS.world.tradeDays;
}

// For the harness and the town panel: how well each want is met on average (points got ÷ points possible, over the households
// that have it), and the residents' mean attitudes (plus the outside culture's mean, which newcomers half draw from).
export function needReport(S){
  const hh=households(S), acc={};
  const add=(k,v)=>{ (acc[k]=acc[k]||[0,0]); acc[k][0]+=v; acc[k][1]++; };
  for(const h of hh){ const f=h.needs.food; if(!f||!f.wants) continue;
    add('basic',h.basicToday??f.basic); add('contentment',f.contentment);
    for(const w of f.wants) if(w.on&&w.amount>1e-9) add(w.key,Math.min(1,w.n/w.amount));   // units had ÷ wanted
    for(const w of f.wants) if(WANTS[w.key].unlock) add('on:'+w.key, w.on?1:0);
  }
  const needs={}; for(const k in acc) needs[k]=acc[k][0]/acc[k][1];
  const res=residentMeans(Object.assign({},S,{day:1}))||{}, attitudes={};
  for(const k of ATTITUDE_KEYS) attitudes[k]=res[k]??NaN;
  attitudes.mealsOut=hh.reduce((a,h)=>a+h.mealsOut,0)/Math.max(1,hh.length);
  for(const k of ATTITUDE_KEYS) attitudes['outside_'+k]=logistic(S.culture.outside[k]);
  return {needs, attitudes};
}
