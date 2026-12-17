// households.js: Households: a day's needs and wellbeing, and their slow decisions (jobs, shops, homes, leaving town), plus newcomers.

import { formatPrice } from './util.js';
import { RECIPES, SERVICES, SETTINGS, qualityGood, qualityLabel, satisfaction } from './config.js';
import { newHousehold } from './town.js';
import { decide, freeHomes, isOpen, isOwner, log, occupants, rentals, staffOf, vacancies, wealth } from './queries.js';
import { categoryTotal, pay, withdraw } from './ledger.js';
import { appeal, choose } from './choice.js';
import { buyService } from './production.js';
import { takeShelter } from './homes.js';
import { WANTS, eat } from './food.js';
import { maxWageOf } from './business.js';

// ----- A household's day: shelter, services, food, then wellbeing ----------------------------------
// Each need is met by units × quality satisfaction (services, which have no quality, count fully). Wellbeing is a smoothed average of the five needs.
export function householdDay(S,h,room){
  const home=S.byId[h.home], n={};
  if(h.cash<SETTINGS.savings.cashInHand) withdraw(S,h,SETTINGS.savings.cashInHand-h.cash);   // keep some cash in hand while there are savings in the bank
  n.shelter=takeShelter(S,h,home);
  for(const s of SERVICES){ const b=buyService(S,h.id,s,1); n[s]={units:b.units, level:b.units, price:b.units>0?b.cost/b.units:0, localShare:b.units>0?b.local/b.units:0}; }
  const wage=h.job?S.byId[h.job].wage:0;
  h.incomeEMA+=(wage+categoryTotal(h.inByCategory,'dividends')+categoryTotal(h.inByCategory,'shelter')-h.incomeEMA)/SETTINGS.pricing.averagingDays;
  n.food=eat(S,h,home,room);
  h.needs=n;
  // basic wellbeing: the five basic needs (food = its portions, by quality); then a share of contentment (the other wants)
  const lv=[n.shelter.level, n.food.basic, ...SERVICES.map(s=>n[s].level)];
  h.basicToday=lv.reduce((a,b)=>a+b,0)/lv.length;
  const cs=SETTINGS.wellbeing.contentmentShare;
  h.today=(1-cs)*h.basicToday+cs*n.food.contentment;
  h.wb+=(h.today-h.wb)/SETTINGS.wellbeing.smoothingDays;
  h.contentment+=(n.food.contentment-h.contentment)/SETTINGS.wellbeing.smoothingDays;
  // how well each level of wants is met (smoothed), which gates the unlocking of the levels above
  // (only the always-on wants count: wanting Asian food shouldn't wait on drinking coffee)
  const byLv={}; for(const w of n.food.wants) if(w.on&&w.amount>1e-9&&!WANTS[w.key].unlock){ const b=byLv[w.level]||(byLv[w.level]=[0,0]); b[0]+=Math.min(1,w.n/w.amount); b[1]++; }   // units had, whatever their quality
  byLv[0]=[lv.reduce((a,b)=>a+b,0)/lv.length,1];   // level 0: shelter and services
  for(const l in byLv){ const f=byLv[l][0]/byLv[l][1]; h.levelFill[l]=(h.levelFill[l]??f)+(f-(h.levelFill[l]??f))/SETTINGS.wellbeing.smoothingDays; }
}


// a household's daily cost of living: rent, one of each service and its cheapest diet cooked at home (as of yesterday)
export const livingCost=h=>{ const b=h.needs.food&&h.needs.food.budget; return Math.max(1, b ? b.fixed+b.basic : 40); };
// the daily chance an unemployed household leaves town: dailyChance when broke, falling as savings cover more days of living
export function leaveChance(h){
  const L=SETTINGS.migration.leaving;
  const c=L.discontentBoost*Math.max(0,0.5-(h.contentment??1))/0.5;   // a discontented household (contentment under 50%) is up to discontentBoost more likely to go
  return Math.max(L.minDailyChance, L.dailyChance*(1-wealth(h)/(L.cushionDays*livingCost(h))))*(1+c);
}
export function householdDecisions(S,h){
  const rng=S.rng, M=SETTINGS.migration;
  // the unemployed take the best-paid open job
  if(!h.job){
    h.unempDays++;
    const v=vacancies(S).sort((a,b)=>b.wage-a.wage);
    if(v.length&&rng()<M.jobFindChance){ h.job=v[0].id; h.jobSince=S.day; h.unempDays=0; decide(S,h,`Started at ${v[0].name}: the best-paid open job, $${v[0].wage.toFixed(0)} a day`); log(S,`${h.name} starts work at ${v[0].name}.`,'good'); }
  }
  // a few households a day reconsider where they shop, eat, work and live
  if(rng()<SETTINGS.choice.reconsiderShare){
    reconsiderShops(S,h);
    reconsiderJob(S,h);
    reconsiderHome(S,h);
  }
  // out of work for a while: each day a chance to leave town (taking any cash and leaving any debt), higher the less of a
  // cushion their savings give them. Owners (of an open business, or of homes they rent out) live off that and stay.
  if(!h.job && !isOwner(S,h) && h.unempDays>M.leaving.graceDays && rng()<leaveChance(h)){
    h.gone=true;
    if(h.cash>0) pay(S,h.id,'world',h.cash,'leaves'); else pay(S,'world',h.id,-h.cash,'debt written off');
    decide(S,h,`Left town: out of work for ${h.unempDays} days, with ${Math.round(wealth(h)/livingCost(h))} days of savings`);
    log(S,`${h.name} leaves town to look for work elsewhere.`,'bad');
    for(const m of S.nodes){ if(m.owner===h.id) m.owner='world'; if(m.landlord===h.id) m.landlord='world'; }
  }
}

// switch usual place (per kind and quality of food) when another is more appealing by more than the switching cost
export function reconsiderShops(S,h){
  for(const key in h.usual){
    const [sec,quality,spec]=key.split(':'), cur=S.byId[h.usual[key]]; if(!isOpen(cur)) continue;
    const nx=choose(S,h,sec,quality,cur,spec||null); if(!nx || nx===cur) continue;
    const why = (h.away[key]||0)>0.2 ? `${cur.name} was often too busy`
              : nx.price<cur.price*0.97 ? `cheaper (${formatPrice(nx.price)} against ${formatPrice(cur.price)})` : 'they like it better';
    decide(S,h,`Switched from ${cur.name} to ${nx.name} for ${qualityGood(quality,RECIPES[sec].makes)}: ${why}`);
    h.usual[key]=nx.id; h.away[key]=0;
  }
}

// take an open job that pays enough more
export function reconsiderJob(S,h,justCut){
  if(!h.job) return;
  const cur=S.byId[h.job].wage;
  const better=vacancies(S).filter(f=>f.wage>=(1+SETTINGS.migration.betterJobPremium)*cur).sort((a,b)=>b.wage-a.wage)[0];
  if(!better) return;
  // the employer counter-offers if it can pay everyone it employs or wants to the new wage and still make money
  const f=S.byId[h.job], staff=Math.max(staffOf(S,f).length,f.wanted), raise=(better.wage-f.wage)*staff;
  if(!justCut && f.profitEMA-raise >= 0 && better.wage<=maxWageOf(S,f)){
    f.wage=better.wage; decide(S,f,`Matched ${h.name}'s offer from ${better.name}: wage now $${f.wage.toFixed(0)}`); decide(S,h,`Stayed at ${f.name}, which matched ${better.name}'s $${better.wage.toFixed(0)}`); return;
  }
  decide(S,h,`Left ${f.name} for ${better.name}: $${better.wage.toFixed(0)} a day instead of $${cur.toFixed(0)}`); decide(S,f,`${h.name} left for better pay at ${better.name}`); h.job=better.id; h.jobSince=S.day;
}

// renters use the same appeal rule as for shops, with a bigger cost to move.
// A full home they would have preferred counts as unmet demand, which lets its rent rise.
export function reconsiderHome(S,h){
  const home=S.byId[h.home]; if(home.tenure!=='rent') return;
  const val=r=>appeal(S,h,r,satisfaction(r.quality),0);
  const best=freeHomes(S).filter(r=>r!==home).sort((a,b)=>val(b)-val(a))[0];
  for(const r of rentals(S).filter(r=>r!==home&&occupants(S,r)>=r.cap)) if(val(r)>val(home)+SETTINGS.choice.moveCost) r.unmetT=(r.unmetT||0)+1;
  if(best && val(best)>val(home)+SETTINGS.choice.moveCost){
    decide(S,h,`Moved from ${home.name} to ${best.name}: ${qualityLabel(best.quality)} at ${formatPrice(best.price)} a night, against ${qualityLabel(home.quality)} at ${formatPrice(home.price)}`);
    decide(S,home,`${h.name} moved out to ${best.name}`); h.home=best.id;
  }
}

// jobs pull people in; if every home is full, landlords see that as unmet demand
export function arrivals(S){
  const M=SETTINGS.migration, v=vacancies(S), fh=freeHomes(S);
  if(v.length && !fh.length) for(const r of rentals(S)) r.unmetT=(r.unmetT||0)+M.fullHomesUnmet;
  // each open job has its own chance a day of drawing someone in (one newcomer a day at most)
  const jobs=v.reduce((a,f)=>a+f.wanted-staffOf(S,f).length,0);
  if(v.length&&fh.length&&S.rng()<1-Math.pow(1-M.arriveChance,jobs)){
    const r=fh.sort((a,b)=>satisfaction(b.quality)/b.price-satisfaction(a.quality)/a.price)[0], f=v[0];
    const h=newHousehold(S,r.id,f.id,0); pay(S,'world',h.id,M.arriveCash,'arrives'); h.jobSince=S.day;
    decide(S,h,`Moved to ${r.name} from outside for a job at ${f.name}`); log(S,`${h.name} moves into ${r.name} for a job at ${f.name}.`,'good');
  }
}
