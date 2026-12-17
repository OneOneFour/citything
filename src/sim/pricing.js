// pricing.js: Pricing: unit cost, the one pricing rule for every seller, and estimates for businesses that do not exist yet.

import { formatPrice, percent, sum } from './util.js';
import { EATEN_OUT, FOOD_SECTORS, GOODS, LOCAL_MATERIALS, RECIPES, SECTORS, SERVICES, SETTINGS, canExport, cuisineOf, inputYield, isExporter, isMaterial, linesOf, makesOf, materialOf, qualityIndex, recipeOf, satisfaction, secondaryOf, specRecipe } from './config.js';
import { worldBuyPrice, worldSellPrice } from './world.js';
import { decide, households, inputPrice, isService, rentals, sectorFirms, staffOf } from './queries.js';
import { bestMaterial, labourAt100, materialSources, otherInputsPerUnit } from './production.js';
import { foodBar, foodOptions, hadBefore, planFood, wantsOf } from './food.js';
import { expectedWage } from './business.js';

// Unit cost, worked out the same way for every seller: labour per unit (worker-days ÷ speed, at the wage), every other input
// per unit at today's prices ÷ its yield; for a home, its daily upkeep.
export function unitCost(S,n,unitsOverride){
  const R=recipeOf(n), good=makesOf(n), units=Math.max(1, unitsOverride ?? n.servedEMA ?? 0), parts={};
  if(n.kind==='residence'){
    parts.parts=R.inputs.parts*worldSellPrice(S,'parts');      // a home's daily upkeep, by the quality it was built to
  } else {
    const perYield=n.inputScale ?? 1/(n.eff||1);
    // labour: the recipe's worker-days at its wage; like every other line, divided by efficiency. A utility also counts idle
    // staff time: it can't hire part of a worker, so one worker covering a small town's demand must be paid for in full.
    const st=staffOf(S,n).length, sold=Math.max(n.servedEMA||0, 0.5*(n.staffCap||0), 1e-9);
    n.wdpu = R.labour>0 ? Math.max(R.labour/(n.eff||n.speed||1), isService(n)&&st>0&&n.servedEMA>0 ? st/sold : 0) : 0;
    parts.labour = n.wage*n.wdpu;
    for(const g in R.inputs) parts[g] = isMaterial(g) ? materialCostPerUnit(S,n,R,g) : R.inputs[g]*inputPrice(S,g)*perYield;
  }
  return {total:sum(parts), parts, good};
}
// the material in one unit of output: what today's reservations cost per unit it could make; or the best sources if none
export function materialCostPerUnit(S,n,R,g){
  if((n.from||[]).length && n.capT>1e-9) return n.from.reduce((a,e)=>a+e.amount*e.price,0)/n.capT;
  const b=bestMaterial(S,R,g,n.speed||1,labourAt100(n,R),otherInputsPerUnit(S,R));
  return b ? b.perUnit : 0;
}

// The same for every seller (firms, services and landlords):
//   aim for cost × (1 + markup); go above it only when sold out; cut towards cost when under-used with a same-quality rival;
//   never go below cost; move at most a small step a day. Sellers to the outside world take the world price for their quality.
export function setPrice(S,n){
  const C=SETTINGS.pricing;
  const c=unitCost(S,n), target=c.total*(1+n.profile.markup); n.cost=c; n.target=target;
  // a business that can export never sells in town for less than exporting would bring it, nor for more than importing
  // would cost its customers (so local trade always wins first and only the surplus goes abroad)
  const floor = isExporter(n) ? worldBuyPrice(S,makesOf(n),n.quality) : 0;
  const cap = isExporter(n) ? (worldSellPrice(S,makesOf(n),n.quality) ?? Infinity) : Infinity;
  if(floor && target<=floor){ n.price=floor; n.priceWhy=`Charging what exporting would bring (${formatPrice(floor)}), which is more than cost plus markup`; n.util=1; n.margin=n.revEMA>0?n.profitEMA/n.revEMA:0; return; }
  const util = isFinite(n.capEMA)&&n.capEMA>0 ? n.servedEMA/n.capEMA : null;
  // someone to lose customers to: another seller of the same quality; for food, also every other kind and quality of food
  const rivals = n.kind==='residence' ? rentals(S).some(r=>r!==n) : FOOD_SECTORS.includes(n.sector) ? true : sectorFirms(S,n.sector).filter(f=>f.quality===n.quality).length>1;
  let next=n.price, why;
  if(util!==null && n.unmetEMA > C.soldOutAbove*n.capEMA){
    next=n.price*(1+C.step);
    why = n.kind==='residence' ? `Full, with people wanting to move in, so raising the rent` : `Sold out: customers want about ${n.unmetEMA.toFixed(1)} more a day than it can make, so raising the price`;
  } else if(util!==null && util<C.underUsedBelow && rivals){
    next=Math.max(c.total, n.price*(1-C.step));
    why=`Only ${percent(util)} busy, with rivals, so cutting the price to win customers`;
  } else {
    next = n.price<target ? Math.min(target,n.price*(1+C.step)) : Math.max(target,n.price*(1-C.step));
    why = Math.abs(n.price/target-1)<0.01 ? 'Charging cost plus its markup'
        : n.price<target ? 'Raising the price towards cost plus markup' : 'Lowering the price towards cost plus markup';
  }
  next=Math.min(Math.max(next,c.total,floor),cap);            // never below cost or the export price; never above what importing would cost
  const up = n.price<c.total ? C.belowCostStep : C.step;       // even a jump in cost passes through gradually (faster while under cost)
  if(next>n.price*(1+up)) next=n.price*(1+up);
  n.price=next; n.priceWhy=why; n.util=util; n.margin=n.revEMA>0?n.profitEMA/n.revEMA:0;
  if(Math.abs(n.price/n.priceLogged-1)>0.05){
    decide(S,n,`${n.price>n.priceLogged?'Raised':'Cut'} the price to ${formatPrice(n.price)} a ${GOODS[c.good].unit}: ${why.toLowerCase()}`);
    n.priceLogged=n.price;
  }
}

// --- estimates for a business that doesn't exist yet: its cost and price at a quality, with a given number of staff at 100% speed
export function estimateCost(S,sector,quality,profile,workers,spec){
  const R=specRecipe(sector,quality,spec), probe={wage:expectedWage(S,profile), quality, speed:1}, g=materialOf(R);
  const labour100=labourAt100(probe,R), other=otherInputsPerUnit(S,R);
  let eff=1, material=0;
  if(g){ const b=bestMaterial(S,R,g,1,labour100,other);
         if(b){ eff=b.eff; material=b.perUnit; } }
  const labour=labour100/eff, yld=eff;
  const variable=labour+other/eff+material, perWorker=eff/R.labour, capacity=Math.min(profile.size||Infinity, workers*perWorker);
  const unit=variable;
  const makes=RECIPES[sector].makes;
  return {variable, labour, unit, yield:yld, perWorker, capacity, price:canExport(sector,quality)?Math.max(unit*(1+profile.markup),worldBuyPrice(S,makes,quality)):unit*(1+profile.markup)};
}
// What each quality would earn a day. Demand comes from the buyers' own rules:
//   exporters sell all one worker makes; food firms ask each household's diet planner what it would buy at that price;
//   material makers check which local buyers would find them the cheapest source. Never more than its size.
export function expectedProfit(S,sector,quality,profile,spec){
  const est=estimateCost(S,sector,quality,profile,1,spec), makes=RECIPES[sector].makes, maxUnits=profile.size||Infinity;
  const nonLabour=est.variable-est.labour;
  let units;
  if(canExport(sector,quality) && !SERVICES.includes(makes)) units=Math.min(maxUnits,est.perWorker);
  else if(FOOD_SECTORS.includes(sector)) units=Math.min(maxUnits, foodDemandAt(S,sector,quality,est.price,spec));
  else if(SERVICES.includes(makes)) units=Math.min(maxUnits, utilityDemandAt(S,makes,est.price));
  else units=Math.min(maxUnits, materialDemandAt(S,makes,quality,est.price));
  const workers=Math.max(1,Math.ceil(units/est.perWorker-1e-9));
  const profit=units*(est.price-nonLabour)-workers*expectedWage(S,profile);
  return {quality, spec:spec||null, units, price:est.price, workers, profit};
}
export function foodDemandAt(S,sec,quality,price,spec){
  const good=RECIPES[sec].makes, meal=good===EATEN_OUT, probe={spec}, sd=secondaryOf(probe), q=satisfaction(quality);
  const cand=[{key:'candidate', sec, quality, spec:spec||null, good, firm:{}, price, q, trip:0, portion:1, home:!meal, out:meal, cuisine:meal?cuisineOf(probe):null, coffee:false, share:1}];
  if(sd) cand.push({key:'candidate2', sec, quality, spec:spec||null, good:sd.good, firm:{}, price:price*sd.share, q, trip:0, portion:0, home:false, out:false, cuisine:null, coffee:sd.good==='coffee', share:sd.share, secondary:true});
  let d=0;
  for(const h of households(S)){
    const b=h.needs.food&&h.needs.food.budget; if(!b) continue;
    const W=h.wantsToday||wantsOf(S,h), opts=[...foodOptions(S,h), ...cand];
    const u=planFood(W,hadBefore(h,W),opts,h.portions,b.total,foodBar(h)).units;
    d+=(u.candidate||0)+(u.candidate2||0)*(sd?sd.share:0);
  }
  return d;
}
// a utility at this price sells what the town asks for, less what cheaper local utilities supply; nothing if the world is cheaper
export function utilityDemandAt(S,g,price){
  if(price>(worldSellPrice(S,g)??Infinity)) return 0;
  const cheaper=sectorFirms(S,g).filter(f=>f.price<price).reduce((a,f)=>a+(f.capT||0),0);
  return Math.max(0,(S.svcDemand[g]||0)-cheaper);
}
export function materialDemandAt(S,g,quality,price){
  let d=0;
  for(const b of LOCAL_MATERIALS[g].boughtBy.flatMap(sec=>sectorFirms(S,sec))){
    const R=recipeOf(b), labour=labourAt100(b,R), other=otherInputsPerUnit(S,R), sp=b.speed||1, L=linesOf(R,g), units=Math.max(b.servedEMA||0,b.capT||0);
    // for each line: would this source be its cheapest? then it gets that line's material
    for(const l of L){
      const y=inputYield(qualityIndex(quality)-qualityIndex(l.quality)), yEff=sp*(L.length>1?Math.min(1,y):y);
      const best=materialSources(S,g,l.quality,sp,labour,other,l.amount,L.length>1)[0];
      if(y>0 && (!best || (labour+other+l.amount*price)/yEff < best.unitCost)) d+=units*l.amount/Math.max(1e-9,b.eff||sp);
    }
  }
  return d;
}
export function bestQuality(S,sector,profile){
  return (SECTORS[sector].qualities||[null]).map(t=>expectedProfit(S,sector,t,profile)).sort((a,b)=>b.profit-a.profit)[0];
}
