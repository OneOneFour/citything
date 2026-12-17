// day.js: One day: step() runs the day's phases in order, then slowLayer() makes the decisions.

import { FOOD_SECTORS, LOCAL_MATERIALS, SERVICES, SETTINGS, isExporter, materialOf, recipeOf } from './config.js';
import { updateWorld } from './world.js';
import { updateCulture } from './town.js';
import { firms, households, isOpen, isService, residences, sellers, staffOf, townMoney } from './queries.js';
import { pay, ship, updateAverages } from './ledger.js';
import { buyRecipe, deliverMaterial, exportOutput, noteExportPays, planCapacity, planProduction, reserveMaterial, settleUtilities } from './production.js';
import { maintainHomes, renovations } from './homes.js';
import { arrivals, householdDay, householdDecisions } from './households.js';
import { setPrice } from './pricing.js';
import { firmDecisions, newEntrants } from './business.js';
import { recordHistory } from './history.js';

export function step(S){
  S.day++; S.transfers=[]; S.goods=[]; S.worldToday={in:{},out:{}};
  const before=townMoney(S);
  updateWorld(S);
  updateCulture(S);
  for(const g of SERVICES) S.svcDemandT[g]=0;
  const HH=households(S), open=firms(S).filter(isOpen);
  for(const n of [...open, ...residences(S)]){ n.servedT=0; n.exportT=0; n.unmetT=0; n.wasteT=0; n.capT=0; n.made=0; n.revT=0; n.inputs={}; n.atCap=true; n.secondaryY=n.secondaryT||0; n.secondaryT=0; }

  // 1. what each producer can make today (size, staff × speed, inputs × yield), and its yield
  for(const h of HH) if(h.job && isOpen(S.byId[h.job])) ship(S,h.id,h.job,'labour',1,null);
  settleUtilities(S);
  for(const f of open) if(!isService(f)) planCapacity(S,f);
  for(const g in LOCAL_MATERIALS) reserveMaterial(S,g);
  for(const f of open) if(FOOD_SECTORS.includes(f.sector)) planProduction(S,f);

  // 2. wages: the price of labour
  for(const f of open) for(const h of staffOf(S,f)) pay(S,f.id,h.id,f.wage,'wages');

  // 3. businesses that can export make all they can, if the outside price covers what a unit's inputs cost (otherwise they
  // make only what the town buys); those that use a local material take delivery of it first
  const exporters=open.filter(f=>!isService(f) && isExporter(f));
  for(const f of exporters) noteExportPays(S,f);
  for(const f of exporters) if(materialOf(recipeOf(f))){ f.made=f.exportPays?f.capT:0; deliverMaterial(S,f,f.made); }

  // 4. households buy shelter, services and food; shops sell up to their capacity
  const room={}; for(const f of open) if(FOOD_SECTORS.includes(f.sector)) room[f.id]=f.plan;
  for(const h of [...HH].sort(()=>S.rng()-0.5)) householdDay(S,h,room);

  // 5. businesses that sell in town take delivery of the materials they actually used; then their suppliers know what they sold
  const sellsInTown=open.filter(f=>!isService(f) && !isExporter(f));
  for(const f of sellsInTown) if(materialOf(recipeOf(f))){ f.made=FOOD_SECTORS.includes(f.sector)?f.plan:f.servedT; f.wasteT=Math.max(0,f.made-f.servedT); deliverMaterial(S,f,f.made); }   // shops made their plan; what didn't sell is wasted
  for(const f of sellsInTown) if(!materialOf(recipeOf(f))) f.made=f.servedT;
  // ...and exporters send whatever the town didn't buy to the outside world
  for(const f of exporters) exportOutput(S,f,f.exportPays?f.capT:Math.min(f.capT,f.servedT||0));

  // 6. every producer buys the rest of its recipe for what it made: utility units, and qualityless imports
  for(const f of open) if(!isService(f)) buyRecipe(S,f,f.made||0);
  for(const f of open) if(isService(f)){ f.made=f.servedT; buyRecipe(S,f,f.made); }
  for(const f of open) if(isService(f) && isExporter(f)){ noteExportPays(S,f); if(f.exportPays && f.left>1e-6){ const u=f.left; f.left=0; exportOutput(S,f,f.servedT+u); buyRecipe(S,f,u); } }   // e.g. spare power
  for(const g of SERVICES) S.svcDemand[g]+=(S.svcDemandT[g]-S.svcDemand[g])/SETTINGS.utilities.demandSmoothingDays;
  maintainHomes(S);

  // 7. profits to owners; big savings to banks out of town
  for(const f of open) if(f.owner && f.cash>SETTINGS.dividends.buffer) pay(S,f.id,f.owner,(f.cash-SETTINGS.dividends.buffer)*SETTINGS.dividends.share,'dividends');
  for(const h of HH) if(h.cash>SETTINGS.savings.bankAbove){ const x=pay(S,h.id,'world',(h.cash-SETTINGS.savings.bankAbove)*SETTINGS.savings.bankShare,'savings'); h.bank=(h.bank||0)+x; }

  // 8. fold today into the 30-day averages, then the slow layer decides
  for(const n of S.nodes) updateAverages(S,n);
  slowLayer(S);
  recordHistory(S,before);
}

// Every decision has the same shape: a condition on smoothed numbers, often gated by a small daily chance
// so that agents don't all act on the same day. Each one is written to the actor's decision log with its reason.

export function slowLayer(S){
  for(const n of sellers(S)){ setPrice(S,n); (n.ph||(n.ph=[])).push(n.price); if(n.ph.length>31) n.ph.shift(); }   // prices: one rule for everyone who sells (and 30 days of history)
  for(const f of firms(S)) firmDecisions(S,f);    // wages, hiring, layoffs, closing
  renovations(S);                                 // owners fix up homes when it pays
  for(const h of households(S)) householdDecisions(S,h);   // jobs, shops, homes, leaving
  arrivals(S);                                    // jobs pull people in
  newEntrants(S);                                 // full shops and missing qualities attract new businesses
}
