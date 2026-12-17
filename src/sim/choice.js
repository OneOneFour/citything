// choice.js: Choosing a place: appeal (price, quality, taste), and each household's usual shop or restaurant.

import { SETTINGS, satisfaction } from './config.js';
import { isOpen, sectorFirms } from './queries.js';

// A household's lasting personal taste for a place: a Gumbel draw, so choices between similar places look like a logit.
export function tasteOf(S,h,n){
  h.tastes=h.tastes||{};
  if(h.tastes[n.id]===undefined) h.tastes[n.id]=-Math.log(-Math.log(S.rng()+1e-9)+1e-9)*SETTINGS.choice.personalTasteSpread;
  return h.tastes[n.id];
}
// appeal = −k·log(price) + w·satisfaction + the place's general taste + this household's taste − b·(how often it was too busy)
export function appeal(S,h,n,sat,awayFrac){
  const C=SETTINGS.choice;
  return -C.priceWeight*Math.log(n.price) + C.satisfactionWeight*sat + (n.taste||0) + tasteOf(S,h,n) - C.busyWeight*(awayFrac||0);
}
// For each kind of food, quality and speciality, a household has a usual place. How much it buys there is planFood's job.
export const usualKey=(sec,quality,spec)=>sec+':'+quality+':'+(spec||'');
export const sameKind=(f,quality,spec)=>f.quality===quality && (f.spec||null)===(spec||null);
// the most appealing open firm of a sector, quality and speciality; the current one gets a bonus (the cost of switching)
export function choose(S,h,sec,quality,current,spec){
  const key=usualKey(sec,quality,spec), opts=sectorFirms(S,sec).filter(f=>sameKind(f,quality,spec)); if(!opts.length) return null;
  let best=null, bestU=-1e9;
  for(const f of opts){
    const u=appeal(S,h,f,satisfaction(quality), f===current?(h.away[key]||0):0) + (f===current?SETTINGS.choice.switchCost:0);
    if(u>bestU){ bestU=u; best=f; }
  }
  return best;
}
export function usualFirm(S,h,sec,quality,spec){
  const key=usualKey(sec,quality,spec), cur=S.byId[h.usual[key]];
  if(isOpen(cur) && sameKind(cur,quality,spec)) return cur;
  const f=choose(S,h,sec,quality,null,spec); h.usual[key]=f?f.id:null; h.away[key]=0;
  return f;
}
