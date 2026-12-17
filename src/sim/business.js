// business.js: Businesses' slow decisions: wages, hiring, layoffs, closing, and new businesses opening.

import { formatPrice, percent } from './util.js';
import { FOOD_SECTORS, LOCAL_MATERIALS, RECIPES, SECTORS, SERVICES, SETTINGS, SPECS, isExporter, isLocalOnly, kindLabel, makesOf, maxWorkersOf, recipeOf } from './config.js';
import { worldBuyPrice } from './world.js';
import { makeProfile, newFirm, openingPrice } from './town.js';
import { cachedQuery, decide, firms, freeHomes, households, isOpen, isService, localInvestor, log, occupants, sectorFirms, staffCount, staffOf, unemployedCount, vacancies, wealth } from './queries.js';
import { pay, spend } from './ledger.js';
import { sameKind } from './choice.js';
import { reconsiderJob } from './households.js';
import { WANTS } from './food.js';
import { bestQuality, expectedProfit } from './pricing.js';

// The lowest wage any business in town pays (counting only businesses with staff), or null if nobody works here.
export function lowestWage(town) {
  return cachedQuery(town, 'lowestWage', function () {
    let lowest = Infinity;
    for (const business of firms(town)) {
      if (isOpen(business) && staffCount(town, business) > 0) lowest = Math.min(lowest, business.wage);
    }
    return isFinite(lowest) ? lowest : null;
  });
}

// The typical (median) wage a worker in town earns, or null if nobody works here.
export function typicalWage(town) {
  return cachedQuery(town, 'typicalWage', function () {
    const wages = [];
    for (const household of households(town)) {
      const employer = household.job && town.byId[household.job];
      if (employer) wages.push(employer.wage);
    }
    if (!wages.length) return null;
    wages.sort((a, b) => a - b);
    return wages[Math.floor(wages.length / 2)];
  });
}

// What a new business offers at first: startBelowLowest under the lowest wage in town. When people are out of work
// those jobs fill at that offer, so wages drift down; when nobody takes them, the offer rises in steps.
export function startingOffer(town) {
  const lowest = lowestWage(town);
  if (lowest == null) return null;
  return lowest * (1 - SETTINGS.wages.startBelowLowest);
}

// What a new business expects to end up paying: the town's typical wage (its sector's base wage until anyone works here).
export function expectedWage(town, profile) {
  return typicalWage(town) ?? profile.baseWage;
}

// A number for a sentence: whole above 10, otherwise to one decimal place ("12", "2.5").
export function roundForText(x) {
  if (x >= 10) return Math.round(x).toString();
  return (Math.round(x * 10) / 10).toString();
}

// The most a business will pay each worker: (1 − keepShare) of what each brings in, so it keeps a margin for bad days.
// What they bring in = what it expects to sell a day × its margin before wages, shared over the staff it wants.
// An exporter can sell everything they make (at the export price). A business selling in town sells only what its
// customers want (served + sold out); a new one goes by the demand it expected when it opened until it has a month of
// its own figures.
export function maxWageOf(S,f,staffCount){
  const R=recipeOf(f), c=f.cost; if(!c || !(R.labour>0)) return Infinity;
  const nonLabour=c.total-(c.parts.labour||0), perWorker=(f.eff||f.speed||1)/R.labour, n=staffCount||Math.max(1,f.wanted,staffOf(S,f).length);
  const canMake=Math.min(f.profile.size||Infinity, n*perWorker);
  let sells, price=f.price;
  if(isExporter(f)){ sells=canMake; price=Math.min(f.price, worldBuyPrice(S,makesOf(f),f.quality)??f.price); }
  else { const wanted=(f.servedEMA||0)+(f.unmetEMA||0); sells=Math.min(canMake, (f.days||0)<SETTINGS.pricing.averagingDays ? Math.max(wanted, f.expectUnits||0) : wanted); }
  return Math.max(0,(price-nonLabour)*sells/n*(1-SETTINGS.wages.keepShare));
}
export function firmDecisions(S,f){
  const T=SECTORS[f.sector], staff=staffOf(S,f), rng=S.rng, W=S.world;
  if(!f.open){
    f.closedDays=(f.closedDays||0)+1;
    // a closed sawmill can be reopened by outside money once timber prices recover; other closed firms disappear
    const L=SETTINGS.world.loggingReopen;
    if(f.sector==='logging' && f.closedDays>L.afterClosedDays && W.idx.timber>L.timberIndexAbove && rng()<L.dailyChance){
      f.open=true; f.closedDays=0; f.age=0; f.lossDays=0; f.profitEMA=0; f.wanted=L.workers; f.owner='world'; pay(S,'world',f.id,L.investment,'investment');
      decide(S,f,'Reopened by an outside company: timber prices have recovered'); log(S,'Timber prices have recovered, and an outside company reopens the logging operation.','good');
    }
    if(f.sector!=='logging' && f.closedDays>SETTINGS.closing.goneAfterDays) f.gone=true;
    return;
  }
  f.age++; f.lossDays=f.profitEMA<0?f.lossDays+1:0;

  // wages: the pricing rule from the buyer's side. A job left unfilled means labour is scarce, so the wage rises.
  const Wg=SETTINGS.wages;
  if(f.wanted>staff.length){
    f.vacantDays++;
    // nobody has taken the job for raiseAfterVacantDays: raise the offer by raiseStep, but never above what it can afford
    if(f.vacantDays%Wg.raiseAfterVacantDays===0){
      const next=f.wage*(1+Wg.raiseStep), mw=maxWageOf(S,f);
      if(next<=mw){ f.wage=next; decide(S,f,`Raised its offer to $${f.wage.toFixed(0)} a day: nobody took the job in ${Wg.raiseAfterVacantDays} days`); }
    }
    // a business with no staff at all, when the only way to find someone is to tempt them from another job (nobody is out of
    // work and there's no free home for a newcomer), offers a premium over the town's median wage, if it can afford it
    if(staff.length===0 && !unemployedCount(S)>0 && !freeHomes(S).length){
      const w=households(S).filter(h=>h.job&&S.byId[h.job]).map(h=>S.byId[h.job].wage).sort((a,b)=>a-b);
      const offer=Math.min(maxWageOf(S,f), (w.length?w[Math.floor(w.length/2)]:f.wage)*(1+Wg.poachPremium));
      if(offer>f.wage*1.001){ f.wage=offer; decide(S,f,`Offering $${f.wage.toFixed(0)} a worker-day to tempt someone from another job`); } }
    // a job nobody takes for long enough is withdrawn; a business nobody will work at at all closes
    if(staff.length>0 && f.vacantDays>Wg.giveUpAfterDays){ f.wanted=staff.length; f.vacantDays=0; decide(S,f,`Stopped trying to hire: the job went unfilled for ${Wg.giveUpAfterDays} days`); }
    if(staff.length===0 && f.vacantDays>Wg.giveUpAfterDays && f.open){ closeFirm(S,f,`no one would work there for ${Wg.giveUpAfterDays} days`); return; }
  } else {
    f.vacantDays=0;
    // pay cuts, in one step: a business that's losing money, or pays more than each worker brings in, cuts its wage by
    // cutShare (at most once every cutEveryDays, never below the starting offer). Every worker then checks the open jobs at
    // once, and anyone who can get betterJobPremium more leaves; it hires again at the lower wage. With one wage for
    // everyone, that's what "letting people go and re-advertising cheaper" amounts to.
    const breakEven=maxWageOf(S,f)/(1-Wg.keepShare), floor=startingOffer(S)??0;
    if(staff.length && f.age>SETTINGS.pricing.averagingDays && (f.profitEMA<0 || f.wage>breakEven) && S.day-(f.lastCut??-1e9)>=Wg.cutEveryDays && f.wage*(1-Wg.cutShare)>=floor){
      const was=f.wage; f.wage*=1-Wg.cutShare; f.lastCut=S.day;
      decide(S,f,`Cut the wage ${percent(Wg.cutShare)}, $${was.toFixed(0)} → $${f.wage.toFixed(0)} a day: ${f.profitEMA<0?`losing $${Math.round(-f.profitEMA)} a day`:`each worker brings in only about $${Math.round(breakEven)} a day`}`);
      for(const h of staff){ decide(S,h,`Pay cut at ${f.name}: $${was.toFixed(0)} → $${f.wage.toFixed(0)} a day`); reconsiderJob(S,h,true); }
      staff.splice(0,staff.length,...staffOf(S,f));
    }
  }

  // hiring: when labour is what limits it, it isn't losing money, and the extra output would sell: a business selling in town
  // hires only while it keeps selling out; one that can export (the outside world takes any amount) while it makes good money
  const Hr=SETTINGS.hiring;
  const laborBound=f.limitBy==='labour';
  const busy=f.unmetEMA>SETTINGS.pricing.soldOutAbove*(f.capEMA||1);
  const earning=f.profitEMA>Hr.profitShareOfWage*f.wage && (f.util??1)>Hr.minUse;
  // a utility hires ahead of demand when nearly full, and quickly while the town is short of what it makes: a shortage of
  // power, water or transport holds back every business in town
  const nearFull=isService(f) && f.servedEMA>Hr.utilityFullAbove*(f.capEMA||Infinity);
  const short=isService(f) && (S.avail[f.sector]??1)<0.999;
  // ...and only if it could pay one more worker today's wage (so a business that pays over the odds doesn't grow on it)
  if(laborBound && (busy || nearFull || (isExporter(f) && earning)) && (f.profitEMA>=0 || (busy && f.cost && f.price>f.cost.total)) && f.wage<=maxWageOf(S,f,f.wanted+1) && f.cash>Hr.minCash && f.wanted<maxWorkersOf(f) && staff.length>=f.wanted && rng()<(short?Hr.shortageDailyChance:Hr.dailyChance)){
    f.wanted++; decide(S,f,`Decided to hire: ${busy?'it keeps selling out':nearFull?`it sells ${percent(f.servedEMA/f.capEMA)} of what it can make`:`making $${Math.round(f.profitEMA)} a day with its staff fully used`}`);
  }
  if(staff.length===0) f.wanted=1;      // with no staff at all, it starts again from one worker

  // making less: a business lets its last worker go when that worker's output isn't worth their wage. For a business that
  // sells only in town: one fewer worker could still make everything its customers buy (with spareShare to spare). For one
  // that also exports (utilities included): one fewer could still cover the town, so the last worker's output would only
  // be exported, and at the outside price less a unit's inputs it's worth less than the wage. One at a time, gently.
  { const R=recipeOf(f), perW=R.labour>0?(f.eff||f.speed||1)/R.labour:0;
    const town=Math.max(0,(f.servedEMA||0)-(f.exportEMA||0))+(f.unmetEMA||0), covers=(staff.length-1)*perW>=town*(1+SETTINGS.layoffs.spareShare);
    let why=null;
    if(perW && staff.length>1 && f.wanted<=staff.length && covers){
      if(!isExporter(f)) why=`${staff.length-1} staff can make the ${Math.round(town)} a day customers buy`;
      else {
        const wp=worldBuyPrice(S,makesOf(f),f.quality)??0, inputs=f.exportInputs??0, worth=Math.max(0,wp-inputs)*perW;
        if(worth<f.wage) why=`the last worker's ${roundForText(perW)} a day would only be exported, worth $${Math.round(worth)} after inputs, less than the $${Math.round(f.wage)} wage`;
      }
    }
    if(why && rng()<SETTINGS.layoffs.dailyChance){
      const h=staff[staff.length-1]; h.job=null; h.unempDays=0; f.wanted=staff.length-1;
      decide(S,f,`Let ${h.name} go: ${why}`); decide(S,h,`Let go by ${f.name}: it is making less`);
      log(S,`${f.name} lets ${h.name} go to make less.`,'warn'); staff.pop();
    } }
  // layoffs: when losing money; but not a utility while the town is short of what it makes (that would only deepen the
  // shortage, which holds back every business; its price is rising instead)
  if(f.profitEMA<-SETTINGS.layoffs.lossShareOfWage*f.wage && !short && staff.length>1 && rng()<SETTINGS.layoffs.dailyChance){
    const h=staff[staff.length-1]; h.job=null; h.unempDays=0; f.wanted=staff.length-1;
    decide(S,f,`Laid off ${h.name}: losing $${Math.round(-f.profitEMA)} a day`); decide(S,h,`Laid off by ${f.name}, which was losing money`);
    log(S,`${f.name} lays off ${h.name}.`,'warn');
  }

  // bankruptcy: a month of losses and deep in debt. A closed utility's customers buy from outside instead.
  const Cl=SETTINGS.closing;
  if(f.cash<Cl.cashBelow && f.lossDays>Cl.lossDays && f.age>Cl.minAgeDays){
    closeFirm(S,f,`a month of losses and over $${Math.round(-Cl.cashBelow)} in debt`);
  }
  f.status = !f.open ? 'Closed'
    : staff.length===0 ? 'No staff, so it can’t make anything'
    : f.wanted>staff.length ? (unemployedCount(S)>0||freeHomes(S).length ? 'Hiring' : 'Wants to hire, but no one is free and there are no empty homes')
    : f.profitEMA<0 ? 'Losing money' : 'Making money';
}

// New businesses. Shops and restaurants open when a kind has none, or when every one of a quality is full, fully staffed and
// still turning people away. Shops, restaurants and local material makers (farms) also open, occasionally, when a quality
// nobody in town makes looks profitable: judged by expectedProfit, i.e. by asking the buyers' own rules what they'd buy.
// sectors that open by themselves: food, utilities, and makers of a material that in-town sellers buy (farms)
export const ENTRY_SECTORS=[...FOOD_SECTORS, ...Object.values(LOCAL_MATERIALS).filter(m=>m.boughtBy.some(b=>isLocalOnly(RECIPES[b].makes))).map(m=>m.madeBy), ...SERVICES];
export function newEntrants(S){
  const E=SETTINGS.entry;
  // only if someone could work there: people out of work plus room for newcomers, beyond the jobs already open
  const free=households(S).filter(h=>!h.job).length + freeHomes(S).reduce((a,r)=>a+r.cap-occupants(S,r),0);
  const open=vacancies(S).reduce((a,f)=>a+f.wanted-staffOf(S,f).length,0);
  if(free<=open) return;
  for(const sec of ENTRY_SECTORS){
    const fs=sectorFirms(S,sec), food=FOOD_SECTORS.includes(sec);
    // a local-only good (meals) nobody in town makes can't be bought anywhere, so someone soon steps in; anything else can be
    // imported, so a business opens only when it looks profitable (the missing-quality check below)
    const localOnly=isLocalOnly(RECIPES[sec].makes);
    if(localOnly && !fs.length){
      if(households(S).length>E.minHouseholds && S.rng()<E.noneDailyChance){ openFirm(S,sec,'because the town has none'); continue; } }
    if(fs.length===0 && localOnly) continue;
    // businesses that sell only in town: when every one of a quality keeps selling out at full staff, another opens
    for(const kk of new Set(fs.filter(f=>!isExporter(f)).map(f=>f.quality+'|'+(f.spec||'')))){
      const [t,sp]=kk.split('|'), tf=fs.filter(f=>sameKind(f,t,sp||null)), away=tf.reduce((a,f)=>a+f.unmetEMA,0), cap=tf.reduce((a,f)=>a+f.capEMA,0);
      if(away>E.soldOutShare*Math.max(cap,1) && tf.every(f=>f.wanted>=maxWorkersOf(f)) && S.rng()<E.dailyChance)
        openFirm(S,sec,'because the existing ones keep selling out',t,undefined,sp||null);
    }
    // kinds nobody makes: each quality it opens at, plus each speciality at its qualities (restaurants)
    const kinds=[...(SECTORS[sec].qualities||[null]).map(t=>[t,null]), ...Object.entries(SECTORS[sec].specs||{}).flatMap(([sp,qs])=>qs.map(t=>[t,sp]))];
    const missing=kinds.filter(([t,sp])=>!fs.some(f=>sameKind(f,t,sp)));
    if(missing.length && S.rng()<E.newQualityDailyChance){
      const pf=makeProfile(S,sec,false), best=missing.map(([t,sp])=>expectedProfit(S,sec,t,pf,sp)).sort((a,b)=>b.profit-a.profit)[0];
      if(best.profit>E.newQualityMinProfitShareOfWage*expectedWage(S,pf))
        openFirm(S,sec,wantReason(S,best.spec)||`because no one in town makes ${kindLabel(best.quality,RECIPES[sec].makes,best.spec)}: about ${best.units.toFixed(1)} a day would sell at ${formatPrice(best.price)}`,best.quality,pf,best.spec);
    }
  }
}

// a speciality opens to serve a want: "because 8 households want Asian food and nobody sells it"
export function wantReason(S,spec){
  const k=spec&&SPECS[spec].fills; if(!k) return null;
  const n=households(S).filter(h=>(h.wantsToday||[]).some(x=>x.key===k&&x.amount>1e-6)).length;
  return n ? `because ${n} households want ${WANTS[k].fills==='cuisine'?WANTS[k].label:WANTS[k].label.toLowerCase()} and nobody sells it` : null;
}
// closing: staff lose their jobs, debts are written off (by the outside world), and the firm's remaining cash goes to its owner
export function closeFirm(S,f,why){
  const staff=staffOf(S,f);
  f.open=false; f.closedDays=0; f.wanted=0;
  for(const h of staff){ h.job=null; h.unempDays=0; decide(S,h,`Lost job: ${f.name} closed`); }
  // debts: a local owner pays what they can (cash, then bank savings); outside creditors write off the rest
  const owner=f.owner&&S.byId[f.owner]&&!S.byId[f.owner].gone?S.byId[f.owner]:null;
  if(f.cash<0){
    const debt=-f.cash, byOwner=owner&&owner.kind==='household'?Math.min(debt,Math.max(0,wealth(owner))):0;
    if(byOwner>0.005){ spend(S,owner,f.id,byOwner,'debts paid'); decide(S,owner,`Paid $${Math.round(byOwner)} of ${f.name}'s debts when it closed${byOwner<debt-0.5?`; $${Math.round(debt-byOwner)} was written off`:''}`); }
    if(f.cash<0) pay(S,'world',f.id,-f.cash,'debt written off');
  } else if(f.cash>0) pay(S,f.id,owner?owner.id:'world',f.cash,'dividends');
  decide(S,f,`Closed: ${why}`);
  log(S,`${f.name} closes. ${staff.length} job${staff.length===1?'':'s'} lost.`,'bad');
}

// a local household invests if one is rich enough; otherwise an outside company does, and the profits leave town.
// Unless told, a new business picks the quality with the best expected profit.
export function openFirm(S,sector,why,quality,profile,spec){
  const taken=firms(S).map(f=>f.x+','+f.y), sp=S.town.businessSpots.find(p=>!taken.includes(p[0]+','+p[1]));
  if(!sp){ log(S,'There’s no space left for another business.','warn'); return null; }
  const pf=profile||makeProfile(S,sector,false), est=quality!==undefined&&(quality||SECTORS[sector].service)?expectedProfit(S,sector,quality,pf,spec):bestQuality(S,sector,pf);
  const f=newFirm(S,sector,{x:sp[0],y:sp[1],cash:0,wanted:1,quality:est.quality,profile:pf,spec:est.spec||null}); f.price=f.priceLogged=openingPrice(S,f); f.expectUnits=est.units;
  const offer=startingOffer(S); if(offer!=null) f.wage=offer;   // it starts low: below the lowest wage in town
  const capital=pf.openingCost||0, what=`making ${kindLabel(f.quality,RECIPES[sector].makes,f.spec)}`;
  const plan=`Expected about ${est.units.toFixed(1)} a day at ${formatPrice(est.price)}, $${Math.round(est.profit)} a day after costs`;
  const inv=localInvestor(S,capital*SETTINGS.entry.localInvestorWealthMultiple);
  if(inv){
    spend(S,inv,f.id,capital,'investment'); f.owner=inv.id;
    log(S,`${inv.name} invests $${capital} and opens ${f.name}, ${what}, ${why}. Profits stay in town.`,'good');
    decide(S,f,`Opened with $${capital} from ${inv.name}, ${what}, ${why}. ${plan}`); decide(S,inv,`Invested $${capital} in ${f.name}`);
  } else {
    pay(S,'world',f.id,capital,'investment'); f.owner='world';
    log(S,`An outside company opens ${f.name}, ${what}, ${why}. Profits will leave town.`,'warn'); decide(S,f,`Opened by an outside company, ${what}, ${why}. ${plan}`);
  }
  return f;
}
