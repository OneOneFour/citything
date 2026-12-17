// homes.js: Homes: daily upkeep and condition, a night's shelter, and repairs.

import { percent } from './util.js';
import { SETTINGS, qualityLabel, recipeOf, satisfaction } from './config.js';
import { worldSellPrice } from './world.js';
import { setHomeQuality } from './town.js';
import { decide, log, occupants, rentals, residences, wealth } from './queries.js';
import { pay, ship, spend } from './ledger.js';

// --- owners pay each home's daily upkeep (parts, by its built quality), occupied or not. Unpaid upkeep lets condition fall,
// and the home drops a level below each threshold. Households pay when they can afford it; outside owners pay only part.
export function maintainHomes(S){
  const H=SETTINGS.homes, price=worldSellPrice(S,'parts');
  for(const r of residences(S)){
    const ll=r.landlord&&S.byId[r.landlord], parts=r.cap*recipeOf(r).inputs.parts, cost=parts*price;
    let share=0;
    if(ll && !ll.gone){
      if(ll.kind==='world') share=H.outsideOwner.upkeepShare;
      else if(wealth(ll)>=cost) share=1;
      if(share>0){ if(ll.kind==='world') ship(S,'world',r.id,'parts',parts*share,null); else { spend(S,ll,'world',cost,'parts'); ship(S,'world',ll.id,'parts',parts,null); } }
    }
    r.upkeepT=cost*share; r.upkeepShare=share;
    const was=r.quality;
    r.condition=Math.max(H.minCondition, r.condition-H.decayPerDay*(1-share)); setHomeQuality(r);
    if(r.quality!==was) decide(S,r,`Dropped from ${qualityLabel(was)} to ${qualityLabel(r.quality)}: upkeep not fully paid, condition ${percent(r.condition)}`);
  }
}

// a night at home: renters pay what they can of the rent; owners just live there
export function takeShelter(S,h,home){
  const sat=satisfaction(home.quality);
  if(home.tenure==='rent'){
    const nights=Math.min(1,Math.max(0,h.cash)/home.price);
    pay(S,h.id,home.landlord,nights*home.price,'shelter'); ship(S,home.id,h.id,'shelter',nights,home.quality);
    home.servedT+=nights; home.revT+=nights*home.price;
    return {level:nights*sat, quality:home.quality, from:home.id};
  }
  ship(S,home.id,h.id,'shelter',1,home.quality); home.servedT+=1;
  return {level:sat, quality:home.quality, from:home.id};
}

// Any owner (landlord or owner-occupier) repairs a home back to 100% condition when the quality it regains pays back the cost in
// time. For a landlord the value is the extra rent the better quality commands; for an owner-occupier, what that much extra
// satisfaction would cost to rent. A repair never lifts a home above the quality it was built to. Outside owners only patch it up.
export function renovations(S){
  const Rn=SETTINGS.homes.repair, O=SETTINGS.homes.outsideOwner, rented=rentals(S);
  const rentPerSat = rented.length ? rented.reduce((a,r)=>a+r.price/satisfaction(r.quality),0)/rented.length : 10;
  for(const r of residences(S)){
    if(S.rng()>Rn.dailyChance) continue;
    const ll=r.landlord&&S.byId[r.landlord]; if(!ll) continue;
    if(!(r.condition<Rn.considerBelow)) { r.renoWhy=''; continue; }
    const cost=Math.round(Rn.costPerHome*r.cap*(1-r.condition)), newQuality=r.built;
    const dSat=satisfaction(newQuality)-satisfaction(r.quality);
    const nights = r.tenure==='rent' ? Math.max(occupants(S,r), r.cap*0.6) : 1;
    const perNight = r.tenure==='rent' ? r.price*dSat/satisfaction(r.quality) : rentPerSat*dSat;
    const payback = cost/Math.max(1e-9,perNight*nights);
    if(ll.kind==='world'){
      if(r.condition<O.repairBelow){ decide(S,r,`The outside owner patched it up: condition ${percent(r.condition)} → ${percent(r.condition+O.repairGain)}`); r.condition+=O.repairGain; setHomeQuality(r); }
      else r.renoWhy=`The outside owner only patches it up below ${percent(O.repairBelow)} condition`;
    } else if(dSat<=0) r.renoWhy='A repair wouldn’t lift it a quality';
    else if(payback>=Rn.paybackDays) r.renoWhy=`A repair to ${qualityLabel(newQuality)} would take ${Math.round(payback)} days to pay back, more than ${Rn.paybackDays}`;
    else if(wealth(ll)>cost*Rn.investorWealthMultiple){
      spend(S,ll,'world',cost,'repairs');
      decide(S,r,`${ll.name} repaired it: ${qualityLabel(r.quality)} → ${qualityLabel(newQuality)} for $${cost}, paying back in ${Math.round(payback)} days`);
      decide(S,ll,`Repaired ${r.name}`); log(S,`${ll.name} repairs ${r.name} back to ${qualityLabel(newQuality)}.`,'good');
      r.condition=1; setHomeQuality(r); r.renoWhy='';
    } else r.renoWhy=`${ll.name} would repair it, but can’t afford the $${cost}`;
  }
}
