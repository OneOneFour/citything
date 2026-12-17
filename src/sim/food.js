// food.js: Food and wants: what a household wants, the value-per-dollar diet planner, and shopping.

import { EATEN_OUT, FOOD_SECTORS, RECIPES, SERVICES, SETTINGS, cuisineOf, qualityIndex, satisfaction, secondaryOf } from './config.js';
import { worldQualities, worldSellPrice } from './world.js';
import { sectorFirms, sellers } from './queries.js';
import { sell, trade } from './ledger.js';
import { appeal, sameKind, usualFirm, usualKey } from './choice.js';
import { buyService } from './production.js';

// GOODS carry TAGS of what they satisfy, each scaled by the quality's satisfaction q (config qualities):
//   a bag of groceries   portion + home            a meal   portion + out + its cuisine (homestyle, french, asian)
//   a cup of coffee      coffee                    (cafés sell cups beside meals: a second product from one kitchen)
// A household has a short list of counted WANTS (settings food.wants), e.g. "3 portions a day", "1 meal out a day",
// "a coffee a day", "Asian food 2 a week". Each sits on a level (Maslow): the level orders the weights and the unlocks.
// A want's value = weight × amount × curve(fill), where fill = (quality-weighted units got) ÷ amount, capped at 1, and
// curve(x) = (1 − e^(−c·x)) ÷ (1 − e^(−c)) flattens as the want fills (c = the want's curve; c ≈ 0 is a straight line).
// So the first Asian meal of the week is worth more than the third, and Poor Asian (q 0.6) still beats no Asian.
// Weekly wants count the last 7 days (h.recent). Daily points = value ÷ the period's days.
// Basic wellbeing counts the portions want (like the old food need); CONTENTMENT = points of all the other wants ÷ the most
// they could be. Worker speed = (1 − share) × basic wellbeing + share × contentment (settings wellbeing.contentmentShare).

export const WANTS=SETTINGS.food.wants, WANT_KEYS=Object.keys(WANTS), EXPOSURE=SETTINGS.food.exposure;
export const curveOf=(c,x)=>{ x=Math.max(0,Math.min(1,x)); return c>1e-6 ? (1-Math.exp(-c*x))/(1-Math.exp(-c)) : x; };
export const periodDays=w=>w.per==='week'?7:1;
// what an option gives towards a want, per unit (before quality)
export function tagOf(o,w){
  if(w.fills==='portion') return o.portion?1:0;
  if(w.fills==='home') return o.home?1:0;
  if(w.fills==='out') return o.out?1:0;
  if(w.fills==='coffee') return o.coffee?1:0;
  if(w.fills==='cuisine') return o.out && o.cuisine===w.cuisine ? 1 : 0;
  if(w.fills==='quality') return o.portion && qualityIndex(o.quality)>=qualityIndex(w.minQuality) ? 1 : 0;   // any portion this good or better
  return 0;
}

// Today's wants, with their amounts. Portions are always on; the rest unlock and grow:
//   a want becomes POSSIBLE once the household has lived here afterDays, earns at least minIncome a day (30-day average),
//   and the always-on wants on the levels below (portions, home cooking, meals out) are met: units had ÷ wanted ≥
//   levelsMetAt, smoothed. It then stays possible.
//   Its STRENGTH starts at exposure.start (starting households: 1) and grows by exposure.perUnit for each unit they
//   consume, up to 1: you come to want what you've tried. Amount = strength × the household's own amount for it.
export function wantsOf(S,h){
  const list=[], mo=h.mealsOut, base={portions:h.portions, home:Math.max(0,h.portions-mo), out:mo, coffee:h.att.coffee*SETTINGS.food.mostCoffee};
  const cuisine={}; let ctot=0;
  for(const k of WANT_KEYS) if(WANTS[k].fills==='cuisine'){ cuisine[k]=h.att[k]*mo*7; ctot+=cuisine[k]; }
  if(ctot>mo*7) for(const k in cuisine) cuisine[k]*=mo*7/ctot;            // cuisines share the meals out
  for(const k of WANT_KEYS){
    const w=WANTS[k], u=w.unlock;
    if(u && h.unlocked[k]==null){
      const met=Object.entries(h.levelFill||{}).every(([lv,f])=>+lv>=w.level || f>=SETTINGS.food.levelsMetAt);
      if(S.day-h.since>=u.afterDays && (h.incomeEMA||0)>=u.minIncome && met) h.unlocked[k]=S.day;
    }
    const on=!u || h.unlocked[k]!=null, strength=!u ? 1 : Math.min(1, h.strength[k]??EXPOSURE.start);
    const amt=(w.fills==='cuisine' ? cuisine[k] : w.fills==='quality' ? (h.att[k]??0)*h.portions*7 : base[w.fills==='portion'?'portions':w.fills])*strength;
    list.push({key:k, w, on, strength, amount:on?amt:0});
  }
  return list;
}

// the ways to buy food today: for each kind of food, quality and speciality on sale, the household's usual place (and a
// cup there, if it's a café); and groceries from out of town (plus one trip)
export function foodOptions(S,h){
  const opts=[];
  for(const sec of FOOD_SECTORS){
    const good=RECIPES[sec].makes, meal=good===EATEN_OUT;
    for(const kk of new Set(sectorFirms(S,sec).map(f=>f.quality+'|'+(f.spec||'')))){
      const [t,sp0]=kk.split('|'), sp=sp0||null, f=usualFirm(S,h,sec,t,sp); if(!f) continue;
      const key=usualKey(sec,t,sp), q=satisfaction(t);
      opts.push({key, sec, quality:t, spec:sp, good, firm:f, price:f.price, q, trip:0, portion:1, home:!meal, out:meal, cuisine:meal?cuisineOf(f):null, coffee:false, share:1});
      const sd=secondaryOf(f);
      if(sd) opts.push({key:key+':'+sd.good, sec, quality:t, spec:sp, good:sd.good, firm:f, price:f.price*sd.share, q, trip:0, portion:0, home:false, out:false, cuisine:null, coffee:sd.good==='coffee', share:sd.share, secondary:true});
    }
  }
  if(S.avail.transport>0.5) for(const t of worldQualities('sells','groceries'))
    opts.push({key:'outside:'+t, sec:null, quality:t, spec:null, good:'groceries', firm:null, price:worldSellPrice(S,'groceries',t), q:satisfaction(t),
               trip:S.svcPrice.transport*S.avail.transport, portion:1, home:true, out:false, cuisine:null, coffee:false, share:1});
  return opts.filter(o=>o.price>0);
}

// The budget: enough for a basic diet (every portion from the cheapest food cooked at home), plus a share of the income left
// after rent, services and that basic diet, plus a little of savings. Never more than the cash in hand.
export function foodBudget(S,h,home,opts){
  const F=SETTINGS.food, N=h.portions;
  const fixed=(home.tenure==='rent'?home.price:0)+SERVICES.reduce((a,s)=>a+S.svcPrice[s],0);
  const atHome=opts.filter(o=>o.portion&&!o.out), pool=atHome.length?atHome:opts.filter(o=>o.portion);
  const basic=pool.length ? Math.min(...pool.map(o=>N*o.price+o.trip)) : 0;
  const fromIncome=F.budgetShareOfSpare*Math.max(0,h.incomeEMA-fixed-basic);
  const fromSavings=F.budgetShareOfSavings*Math.max(0,h.cash-F.savingsReserve);
  return {total:Math.min(Math.max(0,h.cash), basic+fromIncome+fromSavings), basic, fromIncome, fromSavings, fixed};
}

// what a set of units is worth: Σ over wants of weight × amount × curve(fill). 'had' = quality-weighted units already
// counted towards each want (earlier this week for weekly wants, earlier today otherwise).
export function wantsValue(W,had,units,opts){
  let v=0;
  for(const x of W){ if(x.amount<=1e-9) continue;
    let got=had[x.key]||0; for(const o of opts){ const u=units[o.key]; if(u) got+=u*o.q*tagOf(o,x.w); }
    v+=x.w.weight*x.amount*curveOf(x.w.curve, got/x.amount);
  }
  return v;
}

// THE PLANNER. One greedy rule across every want:
//   1. fill every empty portion, each with whatever adds the most value per dollar (nobody skips a portion to save money);
//   2. then make the single change (swap one portion for another option, or add or drop a cup) with the most value per
//      extra dollar, as long as that beats the household's value of money (foodBar) and the budget allows; changes that
//      save money are made when the money saved is worth more to them than the value lost. Repeat until nothing pays.
// A trip out of town is paid once, if anything is bought outside. Returns units per option key.
// (Internally each option is a vector of what one unit adds to each want, so a change is costed want by want.)
export function planFood(W,had,opts,portions,budget,bar){
  const A=W.filter(x=>x.amount>1e-9), n=A.length;
  const vec=opts.map(o=>A.map(x=>o.q*tagOf(o,x.w)));
  const got=A.map(x=>had[x.key]||0);
  const val=g=>{ let v=0; for(let i=0;i<n;i++) v+=A[i].w.weight*A[i].amount*curveOf(A[i].w.curve,g[i]/A[i].amount); return v; };
  const cnt=opts.map(()=>0), P1=[], X=[]; opts.forEach((o,i)=>(o.portion?P1:X).push(i));
  let money=0; const tripOf=()=>{ let t=0; opts.forEach((o,i)=>{ if(cnt[i]>1e-9&&o.trip) t=Math.max(t,o.trip); }); return t; };
  const cost=()=>money+tripOf();
  const addU=(i,x)=>{ cnt[i]+=x; money+=x*opts[i].price; for(let k=0;k<n;k++) got[k]+=x*vec[i][k]; };
  const slots=[];
  // 1. fill the portions
  let left=portions;
  while(left>1e-6 && P1.length){
    const x=Math.min(1,left), v0=val(got), c0=cost();
    let best=-1, bestR=-Infinity;
    for(const i of P1){ addU(i,x); const dv=val(got)-v0, dc=cost()-c0; addU(i,-x);
      if(c0+dc>budget+1e-9) continue; const r=dv/Math.max(1e-9,dc); if(r>bestR){ bestR=r; best=i; } }
    if(best<0){   // can't afford a whole one: as much of the cheapest as the money left buys
      const i=[...P1].sort((a,b)=>opts[a].price+opts[a].trip-opts[b].price-opts[b].trip)[0];
      const t0=tripOf(); cnt[i]+=1e-12; const extraTrip=tripOf()-t0; cnt[i]-=1e-12;
      const y=Math.min(x,Math.max(0,budget-c0-extraTrip)/opts[i].price); if(y>1e-6){ addU(i,y); slots.push({i,x:y}); } break;
    }
    addU(best,x); slots.push({i:best,x}); left-=x;
  }
  // 2. improve, one change at a time
  for(let it=0; it<4*slots.length+8; it++){
    const v0=val(got), c0=cost();
    let best=null, bestKey=-Infinity;
    const consider=(doIt,undo,move)=>{ doIt(); const dv=val(got)-v0, dc=cost()-c0; undo();
      if(c0+dc>budget+1e-9 || dv-bar*dc<=1e-9) return;                       // over budget, or not worth the money
      const k = dc<=1e-9 ? 1e9+(dv-bar*dc) : dv/dc;                          // free or money-saving changes first, then value per dollar
      if(k>bestKey){ bestKey=k; best=move; } };
    for(const sl of slots) for(const j of P1) if(j!==sl.i){ const a=sl.i;
      consider(()=>{addU(a,-sl.x); addU(j,sl.x);},()=>{addU(j,-sl.x); addU(a,sl.x);},()=>{addU(a,-sl.x); addU(j,sl.x); sl.i=j;}); }
    for(const j of X){ consider(()=>addU(j,1),()=>addU(j,-1),()=>addU(j,1));
      if(cnt[j]>=1-1e-9) consider(()=>addU(j,-1),()=>addU(j,1),()=>addU(j,-1)); }
    if(!best) break; best();
  }
  const units={}; opts.forEach((o,i)=>{ if(cnt[i]>1e-9) units[o.key]=(units[o.key]||0)+cnt[i]; });
  return {units, cost:cost(), value:val(got)};
}
// The least value an extra dollar on food must buy for this household to pay it: its own draw (food.moneyValue, at
// $100 a day of income), scaled by 100 ÷ its income, so a richer household upgrades more readily and a poorer one less.
export const foodBar=h=>h.moneyValue*100/Math.max(SETTINGS.food.incomeFloor, h.incomeEMA||0);
// what counts already towards each want before today's shopping: the last 6 days for weekly wants
export function hadBefore(h,W){ const had={}; for(const x of W) if(x.w.per==='week') had[x.key]=(h.recent[x.key]||[]).reduce((a,b)=>a+b,0); return had; }
// the same, counting units whatever their quality (for ✓/✗ and for unlocking: a want is met when enough units were had)
export function countBefore(h,W){ const c={}; for(const x of W) if(x.w.per==='week') c[x.key]=((h.recentN||{})[x.key]||[]).reduce((a,b)=>a+b,0); return c; }

export function eat(S,h,home,room){
  const W=wantsOf(S,h), opts=foodOptions(S,h), budget=foodBudget(S,h,home,opts), bar=foodBar(h);
  h.wantsToday=W;
  const had=hadBefore(h,W), cnt=countBefore(h,W), bought=[], outside={units:0, level:0}, turned={}, got={};   // got: units bought per option key
  let portions=h.portions, money=budget.total, eaten=0, plan=null, trip=(opts.find(o=>o.trip>0)||{}).trip||0;
  const short=new Set(), add=(o,x)=>{ got[o.key]=(got[o.key]||0)+x; for(const w of W){ const t=tagOf(o,w.w); if(t){ had[w.key]=(had[w.key]||0)+x*o.q*t; cnt[w.key]=(cnt[w.key]||0)+x*t; } } };
  for(let round=0; round<3 && money>1e-6; round++){
    const avail=opts.filter(o=>!short.has(o.key)).map(o=>trip>0||!o.trip?o:{...o,trip:0});
    const p=planFood(W,had,avail,portions,money,bar); if(!plan) plan=p;
    let missing=false;
    for(const o of avail){
      const want=p.units[o.key]||0; if(want<=1e-6) continue;
      const cash0=h.cash; let x=0;
      if(!o.firm){                                           // out of town: make the trip once, then buy bags
        if(trip>0){
          if(buyService(S,h.id,'transport',1).units>0.5) trip=0;
          else { for(const y of opts) if(!y.firm) short.add(y.key); missing=true; continue; }
        }
        x=Math.min(want, Math.max(0,h.cash)/o.price); trade(S,'world',h.id,o.good,x,o.price,o.quality);
        outside.units+=x; outside.level+=x*o.q;
        if(x>1e-6) bought.push({id:'world', good:o.good, quality:o.quality, units:x});
      } else {
        const b=buyFood(S,h,o,want,money,room); x=b.bought; bought.push(...b.from);
        if(b.turned) turned[o.key]=true;
      }
      if(x>1e-9) add(o,x);
      if(o.portion){ eaten+=x; portions-=x; }
      money-=cash0-h.cash;
      if(x<want-1e-6){ short.add(o.key); missing=true; }
    }
    if(!missing || portions<=1e-6) break;
  }
  for(const k in h.usual) h.away[k]=(h.away[k]||0)+((turned[k]?1:0)-(h.away[k]||0))/10;
  // the shop and restaurant used most today, for the map
  for(const [sec,key] of [['grocery','shop'],['restaurant','eat']]){
    const by={}; for(const b of bought) if(b.id!=='world' && S.byId[b.id].sector===sec) by[b.id]=(by[b.id]||0)+b.units;
    const top=Object.entries(by).sort((a,b)=>b[1]-a[1])[0]; h[key]=top?top[0]:null;
  }
  // exposure: every unit tried strengthens that want (up to 1); and today's units join the weekly window
  for(const x of W){ const today=(had[x.key]||0)-(x.w.per==='week'?(hadBefore(h,[x])[x.key]||0):0);
    if(x.w.unlock && today>1e-9) h.strength[x.key]=Math.min(1,(h.strength[x.key]??EXPOSURE.start)+EXPOSURE.perUnit*today/Math.max(1e-9,satisfaction('standard')));
    if(x.w.per==='week'){ const r=h.recent[x.key]||(h.recent[x.key]=[]); r.push(Math.max(0,today)); while(r.length>6) r.shift();
      const rn=(h.recentN||(h.recentN={}))[x.key]||(h.recentN[x.key]=[]); rn.push(Math.max(0,(cnt[x.key]||0)-(countBefore(h,[x])[x.key]||0))); while(rn.length>6) rn.shift(); } }
  return scoreWants(S,h,W,had,cnt,opts,turned,{eaten, budget, plan, bought, outside, units:got});
}

// Today's points, want by want, for wellbeing and the household panel: got, amount, ✓/✗ and the one-line why not.
export function scoreWants(S,h,W,had,cnt,opts,turned,extra){
  const wants=[]; let pts=0, max=0, hp=0, hmax=0;
  for(const x of W){
    const d=periodDays(x.w), g=had[x.key]||0, nU=cnt[x.key]||0;
    const p=x.amount>1e-9 ? x.w.weight*x.amount*curveOf(x.w.curve,g/x.amount)/d : 0, m=x.w.weight*x.amount/d;
    let why='';
    if(x.on && x.amount>1e-9 && nU<x.amount*0.95){
      const sellers=opts.filter(o=>tagOf(o,x.w)>0);
      why = !sellers.length ? 'nobody in town sells it'
          : sellers.some(o=>turned[o.key]) ? 'sold out'
          : `not worth $${Math.min(...sellers.map(o=>o.price)).toFixed(2)} to them`;
    }
    wants.push({key:x.key, label:x.w.label, level:x.w.level, per:x.w.per, on:x.on, strength:x.strength, unlocked:h.unlocked[x.key]??null, amount:x.amount, got:g, n:nU, quality:nU>1e-9?g/nU:0, points:p, max:m, why});
    if(x.w.fills==='portion') continue;
    hp+=p; hmax+=m;
  }
  const por=wants.find(w=>w.key==='portions'), basic=por&&por.amount>0?Math.min(1,por.got/por.amount):0;   // like the old food need: portions × their quality
  const contentment=hmax>1e-9?hp/hmax:1;
  return {level:basic, basic, contentment, wants, ...extra};
}

// One line for the household panel, e.g. "3 portions ✓ · 1 meal out ✓ · Asian 2/wk ✗ (nobody in town sells it)"
export function wantsLine(h){
  const f=h.needs&&h.needs.food; if(!f||!f.wants) return '';
  return f.wants.filter(w=>w.on&&w.amount>1e-6).map(w=>{
    const ok=w.n>=w.amount*0.95, wk=w.per==='week';
    const n=v=>wk?`${v.toFixed(1)}/wk`:`${+v.toFixed(1)}`;
    return `${w.label} ${n(w.amount)} ${ok?'✓':w.n>1e-3?`½ (${n(w.n)})`:'✗'}${w.why?` (${w.why})`:''}`;
  }).join(' · ');
}

// buy from the usual place for a kind of food first, then the most appealing others of the same kind with room left.
// A secondary product (a cup at a café) takes its share of a meal's room in the kitchen.
// Records when the usual place had to turn them away.
export function buyFood(S,h,o,units,maxSpend,room){
  const pref=o.firm, sat=o.q, sh=o.share||1;
  const order=sectorFirms(S,o.sec).filter(f=>sameKind(f,o.quality,o.spec)).sort((a,b)=>(b===pref)-(a===pref)||appeal(S,h,b,sat)-appeal(S,h,a,sat));
  let left=units, cash=Math.max(0,Math.min(maxSpend,h.cash)), turned=false; const from=[];
  for(const f of order){
    if(left<=1e-6||cash<=1e-6) break;
    const price=f.price*sh, affordable=Math.min(left,cash/price), r=(room[f.id]||0)/sh;
    if(f===pref && r<affordable-1e-6){ turned=true; f.unmetT+=(affordable-r)*sh; }
    const can=Math.min(affordable,r);
    if(can>0){ room[f.id]-=can*sh; left-=can;
      if(o.secondary){ const paid=trade(S,f.id,h.id,o.good,can,price,f.quality); f.servedT+=can*sh; f.revT+=paid; f.secondaryT=(f.secondaryT||0)+can; cash-=paid; }
      else cash-=sell(S,f,h.id,o.good,can,f.price,f.quality);
      from.push({id:f.id, good:o.good, quality:f.quality, units:can, spec:f.spec||null}); }
  }
  return {bought:units-left, from, turned};
}
