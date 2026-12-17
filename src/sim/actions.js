// actions.js: Player actions (shocks, opening businesses, building flats) and debug actions.

import { HOMES, SECTORS, SETTINGS, qualityLabel, satisfaction } from './config.js';
import { newHome, newHousehold } from './town.js';
import { decide, freeHomes, isOpen, localInvestor, log, rentals, residences, staffOf } from './queries.js';
import { pay, spend } from './ledger.js';
import { unitCost } from './pricing.js';
import { closeFirm, openFirm } from './business.js';

export const actions={
  crash(S){ S.world.mean.timber*=SETTINGS.shocks.timberCrash; log(S,'World timber prices collapse. Logging Co.’s accountants reach for the antacids.','bad'); },
  energy(S){ S.world.mean.energy=Math.min(SETTINGS.shocks.oilSpikeCap,S.world.mean.energy*SETTINGS.shocks.oilSpike); log(S,'World oil prices spike. Power and Transport, which run on imported oil, see their costs jump.','bad'); },
  logging(S){ openFirm(S,'logging','to cut timber for the outside world'); },
  power(S){ openFirm(S,'power','to sell power to the town'); },
  water(S){ openFirm(S,'water','to sell water to the town'); },
  transport(S){ openFirm(S,'transport','to run transport in town'); },
  // open any kind of business at any quality that has a recipe (no quality: it picks the most profitable)
  open(S,sector,quality,spec){ return openFirm(S,sector,'opened by the player',quality||(SECTORS[sector].service?null:undefined),undefined,spec||null); },
  workshop(S,t){ return actions.open(S,'workshop',t); },
  farm(S,t){ return actions.open(S,'farm',t); },
  grocery(S,t){ return actions.open(S,'grocery',t); },
  restaurant(S,t){ return actions.open(S,'restaurant',t); },
  // build a block of apartments at a quality; a local investor pays if one is rich enough, otherwise an outside developer
  housing(S,quality='standard'){
    const A=SETTINGS.housingAction, taken=residences(S).map(n=>n.x+','+n.y), sp=S.town.housingSpots.find(p=>!taken.includes(p[0]+','+p[1]));
    if(!sp){ log(S,'There’s no more land for apartments.','warn'); return; }
    S.blocks=(S.blocks||0)+1;
    const cost=HOMES.buildCostPerHome[quality]*A.homes, inv=localInvestor(S,cost*A.investorWealthMultiple);
    const r=newHome(S,{name:'New block '+S.blocks,emoji:'🏗️',x:sp[0],y:sp[1],cap:A.homes,tenure:'rent',built:quality,condition:1});
    r.landlord=inv?inv.id:'world'; r.price=r.priceLogged=unitCost(S,r,r.cap).total*(1+r.profile.markup);
    if(inv){ spend(S,inv,'world',cost,'construction'); log(S,`${inv.name} builds ${r.name}: ${A.homes} ${qualityLabel(quality)} flats for $${cost}, with a local landlord.`,'good'); }
    else log(S,`An outside developer builds ${r.name}: ${A.homes} ${qualityLabel(quality)} flats, rent paid out of town.`,'good');
    return r;
  },
  // debug: shut a business now; or bring in a new worker from outside to work there
  close(S,id){ const f=S.byId[id]; if(isOpen(f)) closeFirm(S,f,'closed by the player'); },
  addWorker(S,id){
    const f=S.byId[id]; if(!isOpen(f)) return;
    const home=freeHomes(S).sort((a,b)=>satisfaction(b.quality)/b.price-satisfaction(a.quality)/a.price)[0] || rentals(S)[0];
    if(!home){ log(S,'There’s nowhere for a new worker to live.','warn'); return; }
    const h=newHousehold(S,home.id,f.id,0); pay(S,'world',h.id,SETTINGS.migration.arriveCash,'arrives'); h.jobSince=S.day;
    f.wanted=Math.max(f.wanted,staffOf(S,f).length);
    decide(S,h,`Moved to ${home.name} to work at ${f.name} (added by the player)`); decide(S,f,`${h.name} joined (added by the player)`);
    log(S,`${h.name} moves into ${home.name} to work at ${f.name}.`,'good');
  },
};
