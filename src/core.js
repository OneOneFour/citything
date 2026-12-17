// ===== Tiny town economy: one set of rules for everything =====
//
//  • Every good has a unit and a unit price in $. Goods with a quality come in quality levels (Poor, Standard, Good, Enhanced),
//    and each quality is sold at its own price. Goods without a quality (power, water, transport, oil, parts, seed, labour) are all alike.
//  • A quality sets how much a unit satisfies a household: a Good meal meets 80% of a portion's worth of the food need.
//  • Every producer follows a RECIPE for the quality it makes: inputs per unit of output, including worker-days.
//  • Two things set how much a business makes and what each unit costs:
//      SIZE        (its set-up)                       the most units a day; also how many workers it can use
//      EFFICIENCY  (staff wellbeing × input quality)     every line of the recipe ÷ efficiency: at 80%, a unit takes
//                                                     1/0.8 of each input and worker-day. It never changes the quality.
//  • Every seller sets its price with the same rule:          setPrice()  — cost × (1 + markup), nudged by demand.
//  • Every buyer buys with the same rule: the cheapest way to get what it actually wants.
//      households: the most value for their wants within a budget              (planFood, appeal)
//      businesses: the lowest cost per unit of output, yield included           (materialSources)
//  • Money moves only through pay(), so it is conserved; it enters or leaves town only via the World node.
//
// Configuration (all recipes, qualities, set-ups, world prices, behaviour settings and the starting town) is read from
// config/economy.jsonc, config/settings.jsonc and config/town.jsonc. build.py inlines them into the page.
//
// File layout
//   0. Configuration          loading the JSON, qualities, derived tables
//   1. Building a town        createSim, newFirm, newHome, newHousehold
//   2. Helpers and queries
//   3. Money and goods        pay, ship, trade, sell
//   4. Choosing a place       appeal, choose, usualFirm
//   5. The fast layer         step() and its phases
//   6. Food                   the budget, the diet planner, shopping
//   7. Pricing                unitCost, setPrice, estimates for new businesses
//   8. The slow layer         decisions by businesses, owners and households
//   9. Player actions

function makeRng(seed){let s=seed>>>0||1;return()=>{s^=s<<13;s>>>=0;s^=s>>17;s^=s<<5;s>>>=0;return s/4294967296;};}

// =====================================================================================================
// 0. CONFIGURATION
// =====================================================================================================

// The config files are JSON with comments (// and /* */) and trailing commas. In the page, build.py has already parsed them.
function parseJsonc(text){
  let out='', i=0;
  const skipGap=j=>{ for(;;){ while(j<text.length && /\s/.test(text[j])) j++;
    if(text.startsWith('//',j)){ while(j<text.length && text[j]!=='\n') j++; } else if(text.startsWith('/*',j)){ const e=text.indexOf('*/',j+2); j=e<0?text.length:e+2; } else return j; } };
  while(i<text.length){
    const c=text[i];
    if(c==='"'){ let j=i+1; while(j<text.length && text[j]!=='"') j+= text[j]==='\\' ? 2 : 1; out+=text.slice(i,j+1); i=j+1; continue; }
    if(text.startsWith('//',i) || text.startsWith('/*',i)){ i=skipGap(i); out+=' '; continue; }
    if(c===','){ const j=skipGap(i+1); if(text[j]==='}'||text[j]===']'){ i=j; continue; } }   // a trailing comma
    out+=c; i++;
  }
  return JSON.parse(out);
}
const readConfig=name=>parseJsonc(require('fs').readFileSync(require('path').join(__dirname,'..','config',name+'.jsonc'),'utf8'));
const CONFIG = typeof TOWN_CONFIG!=='undefined' ? TOWN_CONFIG : { economy:readConfig('economy'), settings:readConfig('settings'), town:readConfig('town') };
const ECON=CONFIG.economy, P=CONFIG.settings, TOWNS=CONFIG.town;
const GOODS=ECON.goods, RECIPES=ECON.recipes, SECTORS=ECON.sectors, WORLD=ECON.world, HOMES=ECON.homes, QUALITIES=ECON.qualities;
// A recipe in the config is a batch: 'labour' worker-days and 'inputs' make 'output' units (1 if not given), e.g. one worker's
// day. The simulation works per unit, so each batch is divided through; the batch itself is kept (R.batch) for display.
// An input with a quality lists an amount per quality, e.g. "produce": {"standard": 6, "good": 4}; each is a LINE, sourced on
// its own. A plain number means the recipe's own quality. R.inputs[g] holds the total; R.lines the lines.
const QUALITY_KEYS0=ECON.qualities.map(q=>q.key);
for(const sec in RECIPES){ const R0=RECIPES[sec];
  for(const [rq,R] of R0.qualities ? Object.entries(R0.qualities) : [[null,R0]]){
    const k=R.output||1; R.batch={output:k, labour:R.labour, inputs:JSON.parse(JSON.stringify(R.inputs))};
    R.lines=[];
    for(const g in R.inputs){
      const x=R.inputs[g];
      if(!GOODS[g]) throw new Error(`Recipe "${sec}${rq?' / '+rq:''}" uses "${g}", which isn't a good in economy.jsonc`);
      if(typeof x==='object'){
        if(!GOODS[g].hasQuality) throw new Error(`Recipe "${sec}${rq?' / '+rq:''}" gives ${g} a quality, but ${g} has none`);
        for(const q in x){ if(!QUALITY_KEYS0.includes(q)) throw new Error(`Recipe "${sec}${rq?' / '+rq:''}": "${q}" isn't a quality`); R.lines.push({good:g, quality:q, amount:x[q]/k}); }
        R.inputs[g]=Object.values(x).reduce((a,b)=>a+b,0)/k;
      } else {
        if(GOODS[g].hasQuality) R.lines.push({good:g, quality:rq, amount:x/k});
        R.inputs[g]=x/k;
      }
    }
    R.labour/=k; delete R.output;
  } }
// catch typos in the config early: every recipe must make a known product (inputs are checked as they're read, above)
for(const sec in RECIPES) if(!GOODS[RECIPES[sec].makes]) throw new Error(`Recipe "${sec}" makes "${RECIPES[sec].makes}", which isn't a good in economy.jsonc`);
// the food eaten away from home (meals), which each household limits to its own mealsOut a day
const EATEN_OUT=Object.keys(GOODS).find(g=>GOODS[g].eatenOut);
// The outside market trades every good that isn't local-only (meals, homes), at one base price per good and quality; haulage
// is added to imports and taken off exports. importOnly goods (groceries) are sold to the town but never bought from it.
const LOCAL_ONLY=new Set([...WORLD.localOnly,'labour']);
const isLocalOnly=g=>LOCAL_ONLY.has(g);
WORLD.sells=Object.fromEntries(Object.entries(WORLD.prices).filter(([g])=>!isLocalOnly(g)));
WORLD.buys=Object.fromEntries(Object.entries(WORLD.sells).filter(([g])=>!(WORLD.importOnly||[]).includes(g)));

// --- qualities
const QUALITY_KEYS=QUALITIES.map(t=>t.key);
const qualityIndex=t=>QUALITY_KEYS.indexOf(t);
const satisfaction=t=> t==null ? 1 : QUALITIES[qualityIndex(t)].satisfaction;      // a unit without a quality meets its need fully
const qualityLabel=t=> t==null ? '' : QUALITIES[qualityIndex(t)].label;
const GAPS=Object.keys(ECON.inputQualityYield).map(Number);
const inputYield=gap=>ECON.inputQualityYield[String(Math.max(Math.min(...GAPS),Math.min(Math.max(...GAPS),gap)))];

// --- derived tables
const SERVICES=Object.keys(SECTORS).filter(s=>SECTORS[s].service);
const FOOD_SECTORS=Object.keys(SECTORS).filter(s=>GOODS[RECIPES[s].makes].meets==='food');
const qualityRecipe=(sec,quality)=>{ const R=RECIPES[sec]; return R.qualities ? R.qualities[quality] : R; };
// --- restaurant specialities (economy.jsonc specs): the quality's recipe with each batch making outputFactor as many meals,
// plus extraInputs a batch. Built once per (quality, speciality) and cached.
const SPECS=ECON.specs||{};
const specCache={};
function specRecipe(sec,quality,spec){
  const base=qualityRecipe(sec,quality); if(!spec || !base) return base;
  const key=sec+'|'+quality+'|'+spec; if(specCache[key]) return specCache[key];
  const M=SPECS[spec]; if(!M) throw new Error(`"${spec}" isn't a speciality in economy.jsonc`);
  const k=1/(M.outputFactor||1), perBatch=1/(base.batch.output*(M.outputFactor||1)), inputs={};
  for(const g in base.inputs) inputs[g]=base.inputs[g]*k;
  for(const g in M.extraInputs||{}) inputs[g]=(inputs[g]||0)+M.extraInputs[g]*perBatch;
  const batchIn={...base.batch.inputs}; for(const g in M.extraInputs||{}) batchIn[g]=(batchIn[g]||0)+M.extraInputs[g];
  return specCache[key]={labour:base.labour*k, inputs, lines:base.lines.map(l=>({...l, amount:l.amount*k})),
    batch:{output:base.batch.output*(M.outputFactor||1), labour:base.batch.labour, inputs:batchIn}};
}
const cuisineOf=n=>n&&n.spec ? SPECS[n.spec].cuisine : 'homestyle';
// a second product from the same kitchen (a café's cups of coffee): {good, share}; a unit takes share of a main unit's
// kitchen time and inputs and is priced at share of the main price, so one capacity and one pricing rule cover both
const secondaryOf=n=>n&&n.spec&&SPECS[n.spec].secondary ? SPECS[n.spec].secondary : null;
const recipeOf=n=>n.kind==='residence' ? qualityRecipe('residence', n.built) : specRecipe(n.sector, n.quality, n.spec);
const makesOf=n=>n.kind==='residence' ? 'shelter' : RECIPES[n.sector].makes;
const recipeQualities=sec=>RECIPES[sec].qualities ? Object.keys(RECIPES[sec].qualities) : [null];
// local materials: goods with a quality a town business makes that other businesses use as an input (produce, timber)
const LOCAL_MATERIALS={};
for(const sec in SECTORS){
  const g=RECIPES[sec].makes; if(SECTORS[sec].service || !GOODS[g].hasQuality) continue;
  const boughtBy=Object.keys(SECTORS).filter(b=>recipeQualities(b).some(t=>g in qualityRecipe(b,t).inputs));
  if(boughtBy.length) LOCAL_MATERIALS[g]={madeBy:sec, boughtBy};
}
const isMaterial=g=>g in LOCAL_MATERIALS;
const materialOf=R=>Object.keys(R.inputs).find(isMaterial);
for(const sec in RECIPES) for(const t of recipeQualities(sec)){
  const n=Object.keys(qualityRecipe(sec,t).inputs).filter(isMaterial).length;
  if(n>1) throw new Error(`Recipe ${sec}/${t} uses ${n} local materials; at most one is supported`);
}
// the lines of a recipe for one material (produce or timber): what quality each expects, and how much per unit
const linesOf=(R,g)=>R.lines.filter(l=>l.good===g);
// a business can export if the outside world buys its good at its quality
const canExport=(sec,quality)=>{ const p=WORLD.buys[RECIPES[sec].makes]; return p!=null && (typeof p==='number' || (quality!=null && p[quality]!=null)); };
const isExporter=f=>f.kind==='firm' && canExport(f.sector,f.quality);

// --- a worker's speed is simply their wellbeing: at 86% wellbeing they get 86% of a worker-day's work done
const PAR_WELLBEING=0.85;                   // a starting household's wellbeing
const staffSpeed=wb=>wb;
// --- EFFICIENCY = staff wellbeing (their speed) × the input quality factor (inputYield). Every line of the recipe, labour
// included, is divided by it. There are no economies of scale for now.
// --- SIZE caps output: the most units a day; with the recipe's labour line it sets how many workers a business can use
const maxWorkersOf=f=>{ const R=recipeOf(f); return f.profile.size && R.labour>0 ? Math.max(1,Math.ceil(f.profile.size*R.labour-1e-9)) : (f.profile.maxWorkers||1); };

// --- the outside world
// the drifting index a good's outside price follows; [index, share] follows it for only that share of the price
const worldIdx=(S,g)=>{ const x=WORLD.index[g]; if(Array.isArray(x)) return 1-x[1]+x[1]*(S.world.idx[x[0]]??1); return S.world.idx[x] ?? 1; };
const INDEX_KEYS=[...new Set(Object.values(WORLD.index).map(x=>Array.isArray(x)?x[0]:x))];
const worldQualities=(side,g)=>{ const p=WORLD[side][g]; return p==null ? [] : typeof p==='number' ? [null] : Object.keys(p); };
function worldPrice(S,side,g,quality){
  const p=WORLD[side][g]; if(p==null) return null;
  const base=typeof p==='number' ? p : p[quality];
  return base==null ? null : base*worldIdx(S,g)*tradePull(S,g);
}
// the town's own pull on the outside price: net imports push it up, net exports push it down, by how deep that market is
function tradePull(S,g){
  const d=S.world.depth&&S.world.depth[g]; if(!d) return 1;
  const [lo,hi]=P.world.tradePullLimits;
  return Math.min(hi,Math.max(lo,Math.exp((S.world.netImports[g]||0)/d)));
}
// haulage on outside trade only, both ways: the town imports at the price + haulage and exports at the price − haulage
const worldSellPrice=(S,g,quality=null)=>{ const p=worldPrice(S,'sells',g,quality); return p==null?null:p*(1+WORLD.haulage); };
const worldBuyPrice=(S,g,quality=null)=>{ const p=worldPrice(S,'buys',g,quality); return p==null?null:p*(1-WORLD.haulage); };

// =====================================================================================================
// 1. BUILDING A TOWN (from config/town.json)
// =====================================================================================================

function createSim(seed,townKey){
  const TOWN=TOWNS.towns[townKey||TOWNS.default];
  const rng=makeRng(seed||7);
  const W={idx:{}, mean:{}, depth:{}, netImports:{}}; for(const k of INDEX_KEYS){ W.idx[k]=1; W.mean[k]=1; }
  for(const g in WORLD.depth){ const [lo,hi]=WORLD.depth[g]; W.depth[g]=lo+(hi-lo)*rng(); W.netImports[g]=0; }   // each run draws how deep each outside market is
  const S={ town:TOWN, day:0, nodes:[], byId:{}, rng, log:[], culture:newCulture(), transfers:[], goods:[], history:[], nextId:1, world:W, worldHist:[], 
            worldToday:{in:{},out:{}}, priceHist:[], nameUse:{}, avail:{}, svcPrice:{}, svcSellers:{}, svcDemand:{}, svcDemandT:{} };
  for(const g of SERVICES){ S.avail[g]=1; S.svcPrice[g]=worldSellPrice(S,g)??10; S.svcSellers[g]=[]; S.svcDemandT[g]=0; }
  S.add=o=>{ o.id=o.id||('n'+(S.nextId++)); o.cash=o.cash??0; o.inE={}; o.outE={}; o.inT={}; o.outT={}; o.decisions=[]; S.nodes.push(o); S.byId[o.id]=o; return o; };
  S.add({id:'world', kind:'world', name:'Outside world', emoji:'🌍', x:0.93, y:0.5, cash:Infinity});

  const ref={}, homes={};
  for(const o of TOWN.firms){ const {ref:r, sector, owner, ...rest}=o; ref[r]=newFirm(S,sector,rest); }
  for(const r of TOWN.homes){ const {landlord, ...rest}=r; homes[r.name]=newHome(S,rest); }
  const names=TOWN.householdNames; let ni=0;
  S.newName=()=>{ const n=names[ni%names.length]+(ni>=names.length?' '+(Math.floor(ni/names.length)+1):''); ni++; return n; };
  const H=TOWN.households.map(x=>newHousehold(S, homes[x.home].id, x.job?ref[x.job].id:null, x.cash));
  for(const h of H){ h.since=-ATT.startingDaysInTown; for(const k of WANT_KEYS) h.strength[k]=1; }   // the starting town is settled: its wants are full strength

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
function makeProfile(S,sector,exact){
  const T=SECTORS[sector], pf={...T.profile};
  if(T.vary && !exact){
    const v=(x,share)=>x*(1-share+2*share*S.rng());
    if(pf.size) pf.size=Math.max(1,Math.round(v(pf.size,P.variation.share)));
    pf.baseWage=Math.round(v(pf.baseWage,P.variation.share));
    pf.markup=Math.round(v(pf.markup,P.variation.share)*100)/100;
  }
  return pf;
}

function newFirm(S,sector,o){
  const T=SECTORS[sector], spec=o.spec||null, N=spec?SPECS[spec]:T, nk=spec?sector+'|'+spec:sector, k=S.nameUse[nk]=(S.nameUse[nk]||0)+1;
  const pf=o.profile ? {...o.profile} : makeProfile(S,sector,o.exact);
  const quality=T.service ? null : (o.quality || T.qualities[0]);
  const taste=o.taste ?? (S.rng()*2-1)*P.choice.placeTasteSpread;
  const {profile, exact, ...rest}=o;
  return S.add({kind:'firm', sector, spec, name:N.names?N.names[(k-1)%N.names.length]:N.label, emoji:(N.emojis?N.emojis[(k-1)%N.emojis.length]:(N.emoji||T.emoji)),
    open:true, owner:null, wanted:0, price:null, priceLogged:null, wage:pf.baseWage,
    profitEMA:0, revEMA:0, age:0, lossDays:0, vacantDays:0, servedEMA:0, capEMA:0, unmetEMA:0, made:0, from:[],
    ...rest, profile:pf, quality, taste, speed:1, eff:1, qualityF:1, inputScale:1,
    priceLogged:rest.price??null});
}
function openingPrice(S,f){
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
const homeQuality=(built,cond)=>QUALITY_KEYS[Math.max(0, qualityIndex(built)-HOMES.qualityDrops.filter(c=>cond<c-1e-12).length)];
function setHomeQuality(r){ r.quality=homeQuality(r.built,r.condition); }
function newHome(S,r){
  const flat=r.tenure==='rent';
  const home=S.add({kind:'residence', built:'standard', condition:1, ...r, landlord:null, price:null, priceLogged:null,
    profile:{homes:r.cap, markup:flat?HOMES.markupFlat:HOMES.markupHouse},
    profitEMA:0, servedEMA:0, capEMA:r.cap, unmetEMA:0, revEMA:0});
  setHomeQuality(home);
  return home;
}

// --- attitudes (settings.attitudes): each household draws a liking in [0,1] per item, logistic(m + spread·normal), where m
// blends the outside culture with the town's residents. The outside culture random-walks slowly (updateCulture).
const ATT=P.attitudes, ATT_KEYS=Object.keys(ATT.mean);
const logit=p=>Math.log(Math.max(1e-6,p)/Math.max(1e-6,1-p)), logistic=x=>1/(1+Math.exp(-x));
const gauss=S=>Math.sqrt(-2*Math.log(S.rng()+1e-12))*Math.cos(2*Math.PI*S.rng());
function newCulture(){ const c={}; for(const k of ATT_KEYS) c[k]=logit(ATT.mean[k]); return {outside:c, base:{...c}}; }
function updateCulture(S){
  const C=S.culture; for(const k of ATT_KEYS) C.outside[k]+=ATT.drift*gauss(S)+ATT.revert*(C.base[k]-C.outside[k]);
}
// the town's residents' mean liking for each item, and the mean of its logit (the residents' typical liking, which newcomers
// blend in; blending the logit of the plain mean would ratchet medians towards ½ generation after generation)
function residentMeans(S,inLogits){ const hh=households(S); if(!hh.length || S.day===0) return null;   // the starting town draws from the outside culture
  const m={}; for(const k of ATT_KEYS) m[k]=hh.reduce((a,h)=>a+(inLogits?logit(h.att[k]):h.att[k]),0)/hh.length; return m; }
function drawAttitudes(S){
  const res=residentMeans(S,true), a={};
  for(const k of ATT_KEYS){
    const m=res ? (1-ATT.residentsPull)*S.culture.outside[k]+ATT.residentsPull*res[k] : S.culture.outside[k];
    a[k]=logistic(m+ATT.spread[k]*gauss(S));
  }
  return a;
}
// each household draws how many portions it eats a day; each portion is one it would eat out with chance att.eatOut
const drawInt=(S,[lo,hi])=>lo+Math.floor(S.rng()*(hi-lo+1));
function newHousehold(S,home,job,cash){
  const portions=drawInt(S,P.food.portions), att=drawAttitudes(S);
  let mealsOut=0; for(let i=0;i<portions;i++) if(S.rng()<att.eatOut) mealsOut++;
  const [mlo,mhi]=P.food.moneyValue, moneyValue=mlo*Math.pow(mhi/mlo,S.rng());   // log-uniform: as many thrifty as lavish
  return S.add({kind:'household', name:S.newName(), cash, home, job, usual:{}, away:{}, shop:null, eat:null, needs:{}, wb:PAR_WELLBEING, unempDays:0,
                portions, mealsOut, moneyValue, att, since:S.day, unlocked:{}, strength:{}, recent:{}, levelFill:{}, contentment:1, incomeEMA: job?S.byId[job].wage:0});
}

// =====================================================================================================
// 2. HELPERS AND QUERIES
// =====================================================================================================

const households=S=>S.nodes.filter(n=>n.kind==='household'&&!n.gone);
const firms=S=>S.nodes.filter(n=>n.kind==='firm'&&!n.gone);
const residences=S=>S.nodes.filter(n=>n.kind==='residence');
const rentals=S=>S.nodes.filter(n=>n.kind==='residence'&&n.tenure==='rent');
const sellers=S=>S.nodes.filter(n=>(n.kind==='firm'&&isOpen(n))||(n.kind==='residence'&&n.tenure==='rent'));
const sectorFirms=(S,sec)=>firms(S).filter(f=>f.sector===sec&&f.open);
const staffOf=(S,f)=>households(S).filter(h=>h.job===f.id);
const isOpen=f=>f&&f.kind==='firm'&&f.open&&!f.gone;
const isService=f=>f.kind==='firm'&&!!SECTORS[f.sector].service;
const occupants=(S,r)=>households(S).filter(h=>h.home===r.id).length;
const vacancies=S=>firms(S).filter(f=>isOpen(f)&&f.wanted>staffOf(S,f).length);
const freeHomes=S=>rentals(S).filter(r=>occupants(S,r)<r.cap);
const wealth=h=>h.cash+(h.bank||0);
const localInvestor=(S,amt)=>households(S).filter(h=>wealth(h)>=amt).sort((a,b)=>wealth(b)-wealth(a))[0];
function townMoney(S){ let t=0; for(const n of S.nodes) if(n.kind!=='world'&&!n.gone) t+=n.cash; return t; }

const sum=o=>{let t=0;for(const k in o)t+=o[k];return t;};
const sumCat=(o,c)=>{let t=0;for(const k in o)if(k.startsWith(c+'|'))t+=o[k];return t;};   // flows are keyed 'category|counterparty'
const pct=x=>Math.round(x*100)+'%';
const $u=(x)=> x>=100?`$${Math.round(x)}`:`$${x.toFixed(2)}`;
const qualityGood=(quality,g)=>quality?`${qualityLabel(quality)} ${GOODS[g].label.toLowerCase()}`:GOODS[g].label.toLowerCase();
const kindLabel=(quality,g,spec)=>qualityGood(quality,g)+(spec?` (${SPECS[spec].label.toLowerCase()})`:'');

function log(S,msg,tone){ S.log.unshift({day:S.day,msg,tone:tone||'note'}); if(S.log.length>80) S.log.pop(); }
function decide(S,n,text){ n.decisions.unshift({day:S.day,text}); if(n.decisions.length>20) n.decisions.pop(); }

// how much of an ordered qualityless input actually arrives today
const availabilityOf=(S,g)=> SERVICES.includes(g) ? S.avail[g] : 1;
// what a unit of a qualityless input costs today: for utilities, the blend of local and imported supply; otherwise the world price
const inputPrice=(S,g)=> SERVICES.includes(g) ? S.svcPrice[g] : worldSellPrice(S,g);

// every price list for a good, quality by quality: who sells it in town, and what the outside world charges
function priceLadder(S,g){
  const qualities=GOODS[g].hasQuality ? QUALITY_KEYS : [null];
  return qualities.map(t=>({quality:t,
    sellers:sellers(S).filter(n=>makesOf(n)===g && n.quality===t).map(n=>({id:n.id, price:n.price})).sort((a,b)=>a.price-b.price),
    world:worldSellPrice(S,g,t), worldBuys:worldBuyPrice(S,g,t)})).filter(r=>r.sellers.length||r.world!=null||r.worldBuys!=null);
}

// =====================================================================================================
// 3. MONEY AND GOODS
// =====================================================================================================

// The only place money moves. Flows are recorded on both ends as 'category|counterparty' for the inspector and the 30-day averages.
function pay(S,from,to,amt,cat){
  if(!(amt>0)) return 0;
  const a=S.byId[from], b=S.byId[to];
  if(a.kind!=='world') a.cash-=amt;
  if(b.kind!=='world') b.cash+=amt;
  b.inT[cat+'|'+from]=(b.inT[cat+'|'+from]||0)+amt;
  a.outT[cat+'|'+to]=(a.outT[cat+'|'+to]||0)+amt;
  if(from==='world') S.worldToday.in[cat]=(S.worldToday.in[cat]||0)+amt;
  if(to==='world') S.worldToday.out[cat]=(S.worldToday.out[cat]||0)+amt;
  S.transfers.push({from,to,amt,cat});
  return amt;
}
// bring savings back from the bank out of town (that money re-enters the town)
function withdraw(S,h,amt){
  const x=Math.min(h.bank||0, amt);
  if(x>0){ h.bank-=x; pay(S,'world',h.id,x,'savings withdrawn'); }
}
// spend from cash, drawing on bank savings if needed
function spend(S,h,to,amt,cat){
  if(h.cash<amt) withdraw(S,h,amt-h.cash);
  return pay(S,h.id,to,amt,cat);
}
// goods movements are only recorded (for drawing); they carry no money. quality is null for goods without a quality.
function ship(S,from,to,good,units,quality){ if(units>0.001) S.goods.push({from,to,good,units,quality}); }
// one purchase: units of a good at a unit price, money one way and goods the other
function trade(S,seller,buyer,good,units,price,quality){
  if(units<=0) return 0;
  const paid=pay(S,buyer,seller,units*price,good);
  ship(S,seller,buyer,good,units,quality);
  return paid;
}
// a sale by a town seller: the trade, plus the seller's daily tallies of units served and revenue
function sell(S,seller,buyer,good,units,price,quality){
  const paid=trade(S,seller.id,buyer,good,units,price,quality);
  seller.servedT+=units; seller.revT+=units*price;
  return paid;
}

// =====================================================================================================
// 4. CHOOSING A PLACE: which shop of a quality, which restaurant, which home
// =====================================================================================================
// A household's lasting personal taste for a place: a Gumbel draw, so choices between similar places look like a logit.
function tasteOf(S,h,n){
  h.tastes=h.tastes||{};
  if(h.tastes[n.id]===undefined) h.tastes[n.id]=-Math.log(-Math.log(S.rng()+1e-9)+1e-9)*P.choice.personalTasteSpread;
  return h.tastes[n.id];
}
// appeal = −k·log(price) + w·satisfaction + the place's general taste + this household's taste − b·(how often it was too busy)
function appeal(S,h,n,sat,awayFrac){
  const C=P.choice;
  return -C.priceWeight*Math.log(n.price) + C.satisfactionWeight*sat + (n.taste||0) + tasteOf(S,h,n) - C.busyWeight*(awayFrac||0);
}
// For each kind of food, quality and speciality, a household has a usual place. How much it buys there is planFood's job.
const usualKey=(sec,quality,spec)=>sec+':'+quality+':'+(spec||'');
const sameKind=(f,quality,spec)=>f.quality===quality && (f.spec||null)===(spec||null);
// the most appealing open firm of a sector, quality and speciality; the current one gets a bonus (the cost of switching)
function choose(S,h,sec,quality,current,spec){
  const key=usualKey(sec,quality,spec), opts=sectorFirms(S,sec).filter(f=>sameKind(f,quality,spec)); if(!opts.length) return null;
  let best=null, bestU=-1e9;
  for(const f of opts){
    const u=appeal(S,h,f,satisfaction(quality), f===current?(h.away[key]||0):0) + (f===current?P.choice.switchCost:0);
    if(u>bestU){ bestU=u; best=f; }
  }
  return best;
}
function usualFirm(S,h,sec,quality,spec){
  const key=usualKey(sec,quality,spec), cur=S.byId[h.usual[key]];
  if(isOpen(cur) && sameKind(cur,quality,spec)) return cur;
  const f=choose(S,h,sec,quality,null,spec); h.usual[key]=f?f.id:null; h.away[key]=0;
  return f;
}

// =====================================================================================================
// 5. THE FAST LAYER: one day
// =====================================================================================================

function step(S){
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
  for(const g of SERVICES) S.svcDemand[g]+=(S.svcDemandT[g]-S.svcDemand[g])/P.utilities.demandSmoothingDays;
  maintainHomes(S);

  // 7. profits to owners; big savings to banks out of town
  for(const f of open) if(f.owner && f.cash>P.dividends.buffer) pay(S,f.id,f.owner,(f.cash-P.dividends.buffer)*P.dividends.share,'dividends');
  for(const h of HH) if(h.cash>P.savings.bankAbove){ const x=pay(S,h.id,'world',(h.cash-P.savings.bankAbove)*P.savings.bankShare,'savings'); h.bank=(h.bank||0)+x; }

  // 8. fold today into the 30-day averages, then the slow layer decides
  for(const n of S.nodes) updateAverages(S,n);
  slowLayer(S);
  recordHistory(S,before);
}

// --- world prices drift around a level; shocks move the level, which recovers slowly.
function updateWorld(S){
  const W=S.world, C=P.world;
  for(const k in W.idx){ W.mean[k]+=(1-W.mean[k])/C.recoverDays; W.idx[k]+=C.revert*(W.mean[k]-W.idx[k])+(S.rng()*2-1)*C.dailyNoise; }
}

const speedOf=(S,f)=>{ const st=staffOf(S,f); return st.length ? st.reduce((a,h)=>a+staffSpeed(h.wb),0)/st.length : 1; };

// --- Utilities (power, water, transport) are ordinary businesses whose goods have no quality. Local utilities feed each other
// (water needs power, power needs water...), so what each can make today is solved together: plan each one's capacity
// (size, staff × speed, inputs), then work out what share of the demand the town can get, local first and imports for the rest.
// If that share is short (local utilities can't cover demand and the good can't be imported), every buyer gets that share.
function settleUtilities(S){
  // Utilities get first call on each other's output (it's a small amount), so a shortage can't spiral them all down.
  const U=firms(S).filter(f=>isOpen(f)&&isService(f));
  S.availU={}; for(const g of SERVICES){ S.avail[g]=1; S.availU[g]=1; }
  for(let it=0; it<6; it++){
    for(const f of U) planCapacity(S,f);
    for(const g of SERVICES){
      const D=S.svcDemand[g]||0, L=U.filter(f=>f.sector===g).reduce((a,f)=>a+f.capT,0), imp=WORLD.sells[g]!=null?1:0;
      const supply=L+imp*Math.max(0,D-L), uD=Math.min(D, U.reduce((a,f)=>a+(f.capPlan||0)*(recipeOf(f).inputs[g]||0),0));
      S.availU[g]= uD>1e-9 ? Math.min(1,supply/uD) : 1;
      S.avail[g]= D-uD>1e-9 ? Math.min(1,Math.max(0,supply-uD)/(D-uD)) : 1;
    }
  }
  // demand the town can't meet counts against its local utilities, so they hire (or a new one opens)
  for(const g of SERVICES){
    const D=S.svcDemand[g]||0, mine=U.filter(f=>f.sector===g), short=D*(1-S.avail[g]), L=mine.reduce((a,f)=>a+f.capT,0);
    if(short>1e-6) for(const f of mine) f.unmetT=(f.unmetT||0)+short*(L>0?f.capT/L:1/mine.length);
  }
  // who supplies first: local utilities cheaper than the world, then the world, then dearer local ones
  for(const g of SERVICES){
    const wp=worldSellPrice(S,g)??Infinity, local=U.filter(f=>f.sector===g&&f.capT>0).sort((a,b)=>a.price-b.price);
    for(const f of local) f.left=f.capT;
    S.svcSellers[g]=local;
    let need=S.svcDemand[g]||0, units=0, cost=0;
    for(const f of local.filter(f=>f.price<=wp)){ const u=Math.min(need,f.capT); units+=u; cost+=u*f.price; need-=u; }
    if(need>0 && isFinite(wp)){ units+=need; cost+=need*wp; }
    S.svcPrice[g]= units>0 ? cost/units : local.length ? Math.min(...local.map(f=>f.price)) : isFinite(wp) ? wp : (S.svcPrice[g]||10);
  }
}

// --- what a business can make today before materials: the smaller of its size and what its staff can make.
//   staff output = worker-days (cut by any input without a quality that didn't fully arrive) × efficiency ÷ worker-days per unit
// A business that uses no local material finishes its plan here: its efficiency is just its staff's speed.
function planCapacity(S,f){
  const R=recipeOf(f), staff=staffOf(S,f);
  let share=1, by='labour';
  // utilities get first call on each other's output (essential supply)
  for(const g in R.inputs){ if(isMaterial(g)) continue; const a=isService(f) ? (SERVICES.includes(g)?S.availU[g]:1) : availabilityOf(S,g); if(a<share-1e-9){ share=a; by=g; } }
  f.speed=speedOf(S,f); f.from=[];
  f.staffCap=staff.length*share*f.speed/R.labour;
  const size=f.profile.size||Infinity;
  f.capPlan=Math.min(size,f.staffCap);
  f.limitBy=!staff.length ? 'labour' : size<f.staffCap ? 'size' : by;
  if(!materialOf(R)){ f.qualityF=1; f.eff=f.speed; f.inputScale=1/Math.max(1e-9,f.eff); f.capT=f.capPlan; }
}

// per unit of output at 100% efficiency: labour (worker-days at the wage) and qualityless inputs
const labourAt100=(n,R)=>R.labour>0 ? n.wage*R.labour : 0;
const labourCostPerUnit=(n,R)=>labourAt100(n,R)/(n.eff||n.speed||1);
function otherInputsPerUnit(S,R){ let c=0; for(const g in R.inputs) if(!isMaterial(g)) c+=R.inputs[g]*inputPrice(S,g); return c; }

// Every source for one line of a material, ranked by what it would cost the buyer per unit of OUTPUT:
//   (labour + other inputs + this line's material at this price) ÷ the efficiency it would run at (staff speed × the factor).
// The factor is +10% per quality level above what the line expects and −50% per level below. With several lines the worst
// line sets the business's factor, so a better source can't lift it above 100% on its own (it's counted as at most 1).
// So a better quality is worth its premium only if the extra efficiency saves more than it costs, and a worse quality
// only if its discount beats the penalty. Local producers and the outside world compete on the same terms.
function materialSources(S,g,expect,speed,labour,other,need,capAt1){
  const local=sectorFirms(S,LOCAL_MATERIALS[g].madeBy).filter(f=>f.price>0).map(f=>({id:f.id, quality:f.quality, price:f.price, f}));
  const world=worldQualities('sells',g).map(t=>({id:'world', quality:t, price:worldSellPrice(S,g,t)}));
  return [...local,...world].map(s=>{
    s.qualityYield=inputYield(qualityIndex(s.quality)-qualityIndex(expect));
    const y=capAt1?Math.min(1,s.qualityYield):s.qualityYield;
    s.yield=(speed||1)*s.qualityYield; s.unitCost=(labour+other+need*s.price)/((speed||1)*y); return s;
  }).filter(s=>s.yield>0).sort((a,b)=>a.unitCost-b.unitCost);
}
// each line's sources, ranked, for a buyer (or a would-be buyer) of material g
function lineSources(S,R,g,speed,labour,other){
  const L=linesOf(R,g);
  return L.map(l=>({line:l, sources:materialSources(S,g,l.quality,speed,labour,other,l.amount,L.length>1)}));
}
// the input quality factor from each line's factor: the worst line
const worstLine=ys=>ys.length?Math.min(...ys):1;
// the cheapest way to fill every line (for estimates): its factor and the material cost per unit of output
function bestMaterial(S,R,g,speed,labour,other){
  const ls=lineSources(S,R,g,speed,labour,other), best=ls.map(x=>x.sources[0]);
  if(best.some(b=>!b)) return null;
  const F=worstLine(best.map(b=>b.qualityYield)), eff=(speed||1)*F;
  return {F, eff, perUnit:ls.reduce((a,x,i)=>a+x.line.amount*best[i].price,0)/eff, best, lines:ls.map(x=>x.line)};
}

// --- local materials: each buyer reserves material for as much output as its size and staff allow. Every line is filled
// from its own ranked sources (cheapest first); a line's factor is the blend of what filled it, and the business's input
// quality factor is its worst line. Efficiency (staff speed × that factor) divides every line, so a worse factor means more
// material and more staff time per unit. A shortfall on any line lowers what it can make.
function reserveMaterial(S,g){
  const M=LOCAL_MATERIALS[g];
  for(const f of sectorFirms(S,M.madeBy)) f.left=f.capT||0;
  for(const b of M.boughtBy.flatMap(sec=>sectorFirms(S,sec))){
    const R=recipeOf(b), sp=b.speed||1, size=b.profile.size||Infinity;
    const ls=lineSources(S,R,g,sp,labourAt100(b,R),otherInputsPerUnit(S,R));
    // fill every line for U units at factor F, from a copy of what's left; returns what each line got and its blended factor
    const fill=(U,F,commit)=>{
      const left=new Map(), res=[];
      for(const x of ls){
        const need=U*x.line.amount/(sp*F), ask=need; let got=0, ySum=0; const used=[];
        for(const s of x.sources){
          if(got>=need-1e-9) break;
          const key=s.f?s.f.id:'world|'+s.quality;
          const avail=s.f ? (left.has(key)?left.get(key):s.f.left) : (left.has(key)?left.get(key):Infinity);
          const t=Math.max(0,Math.min(need-got, avail)); if(t<=1e-9) continue;
          left.set(key,avail-t); got+=t; ySum+=t*s.qualityYield; used.push({s,t});
        }
        res.push({x, need, got, y:got>0?ySum/got:(x.sources[0]?x.sources[0].qualityYield:0), used});
      }
      if(commit) for(const r of res) for(const {s,t} of r.used){ if(s.f) s.f.left-=t; }
      return res;
    };
    // the factor depends on which sources fill each line, and how much each line needs depends on the factor: settle it
    let F=worstLine(ls.map(x=>x.sources[0]?x.sources[0].qualityYield:0)), U=0, res=[];
    for(let it=0; it<4 && F>0; it++){
      U=Math.min(size, b.staffCap*F);
      res=fill(U,F,false);
      const Fn=worstLine(res.map(r=>r.y));
      if(Math.abs(Fn-F)<1e-6 || Fn<=0) break;
      F=Fn;
    }
    // what the lines can support at that factor, then reserve for it
    if(F>0) U=Math.min(U, ...res.map(r=>r.need>1e-12 ? U*r.got/r.need : Infinity));
    else U=0;
    res = U>1e-9 ? fill(U,F,true) : [];
    b.from=[];
    for(const r of res) for(const {s,t} of r.used) b.from.push({line:r.x.line.quality, id:s.id, quality:s.quality, price:s.price, qualityYield:s.qualityYield, amount:t});
    b.capT=U; b.qualityF=F>0?F:(ls[0]&&ls[0].sources[0]?ls[0].sources[0].qualityYield:1); b.eff=sp*b.qualityF;
    b.inputScale=1/Math.max(1e-9,b.eff);
    b.lineFactors=res.map(r=>({quality:r.x.line.quality, y:r.y}));
    const roomSize=size-U, roomStaff=b.staffCap*b.qualityF-U;
    if(roomSize>1e-6 && roomStaff>1e-6 && b.staffCap>0) b.limitBy=g; else if(roomSize<=1e-6) b.limitBy='size'; else if(b.limitBy==='size') b.limitBy='labour';
    // what it wanted and got, line by line (for the inspector)
    const wantU=Math.min(size,b.staffCap*b.qualityF);
    b.inputs[g]={need:R.inputs[g], lines:linesOf(R,g).map(l=>({quality:l.quality, amount:l.amount, wanted:wantU*l.amount/Math.max(1e-9,b.eff),
      got:b.from.filter(e=>e.line===l.quality).reduce((a,e)=>a+e.amount,0)}))};
    b.inputs[g].got=b.inputs[g].lines.reduce((a,l)=>a+l.got,0);
  }
}
// --- Shops and restaurants decide each morning how much to make, before customers arrive (the "newsvendor" choice).
// Make the forecast (a week's average of customers, served or turned away) plus a nudge set by the margin: a missed
// sale costs the margin (price − input cost), a wasted unit costs its inputs (wages are paid either way). So a high-margin
// business makes a little extra and a low-margin one a little less. Nothing carries over: leftovers are wasted.
function planProduction(S,f){
  const c=f.cost, price=f.price||1, inputs=c?Math.max(0,c.total-(c.parts.labour||0)):price*0.5;
  const cr=Math.min(0.95,Math.max(0.05,(price-inputs)/price));          // the share of days it should cover demand
  if(f.demEMA==null){ f.demEMA=f.capT*0.6; f.demVar=Math.pow(f.capT*0.15,2); }
  const z=4.91*(Math.pow(cr,0.14)-Math.pow(1-cr,0.14));                 // ≈ the normal quantile for cr
  f.cr=cr; f.plan=Math.max(0,Math.min(f.capT, f.demEMA+z*Math.sqrt(Math.max(0,f.demVar))));
  f.atCap = f.plan>=f.capT-1e-6;
}
// --- take delivery of the reserved material for the units actually made: each reservation scaled to what was made
function deliverMaterial(S,b,made){
  const R=recipeOf(b), g=materialOf(R), share=b.capT>1e-9?Math.min(1,made/b.capT):0;
  for(const e of b.from){
    const mat=e.amount*share; if(mat<=1e-12) continue;
    if(e.id==='world') trade(S,'world',b.id,g,mat,e.price,e.quality); else sell(S,S.byId[e.id],b.id,g,mat,e.price,e.quality);
  }
  if(b.inputs[g]) b.inputs[g].used=made*R.inputs[g]*b.inputScale;
}

// --- does exporting pay? Only if the outside price (less haulage) covers what a unit's inputs cost; wages are paid anyway,
// so they don't count today. When it doesn't pay, the business makes only what the town buys: idle staff, losses, and in
// time layoffs. So flooding the outside market (which pushes its price down) stops paying.
function noteExportPays(S,f){
  const c=f.cost, inputs=c?c.total-(c.parts.labour||0):0, wp=worldBuyPrice(S,makesOf(f),f.quality)??0, pays=wp>=inputs;
  if(f.exportPays!==undefined && pays!==f.exportPays) decide(S,f, pays ? `Exporting again: the outside price ($${wp.toFixed(2)}) covers a unit's inputs ($${inputs.toFixed(2)})`
                                                                     : `Stopped exporting: the outside price ($${wp.toFixed(2)}) is below a unit's inputs ($${inputs.toFixed(2)})`);
  f.exportPays=pays; f.exportInputs=inputs;
}
// --- a business that can export makes all it can; the outside world buys whatever the town didn't, at the world price less haulage
function exportOutput(S,f,made){
  const g=makesOf(f), toWorld=Math.max(0,made-(f.servedT||0));
  f.made=made;
  if(toWorld>0){ sell(S,f,'world',g,toWorld,worldBuyPrice(S,g,f.quality),f.quality); f.exportT=(f.exportT||0)+toWorld; }
}

// --- buying a utility: the town's share of whatever is asked today, from the cheapest local utility with room, then the
// outside world, then dearer local ones. Households can only take what they can pay for.
function buyService(S,buyer,g,units){
  S.svcDemandT[g]+=units;
  const node=S.byId[buyer], wp=worldSellPrice(S,g)??Infinity, hh=node.kind==='household', sellers=S.svcSellers[g]||[];
  let want=units*S.avail[g], got=0, cost=0, local=0;
  const take=(u,price)=>{ u=Math.min(u,want); if(hh) u=Math.min(u,Math.max(0,node.cash)/price); return Math.max(0,u); };
  const fromLocal=f=>{ const u=take(f.left,f.price); if(u>0){ sell(S,f,buyer,g,u,f.price,null); f.left-=u; want-=u; got+=u; cost+=u*f.price; local+=u; } };
  sellers.filter(f=>f.price<=wp).forEach(fromLocal);
  if(isFinite(wp)){ const u=take(units,wp); if(u>0){ trade(S,'world',buyer,g,u,wp,null); want-=u; got+=u; cost+=u*wp; } }
  sellers.filter(f=>f.price>wp).forEach(fromLocal);
  return {units:got, cost, local};
}

// --- every producer buys the rest of its recipe for what it made, divided by its yield: service units and qualityless imports
function buyRecipe(S,f,made){
  const R=recipeOf(f);
  for(const g in R.inputs){
    if(isMaterial(g)) continue;
    const units=made*R.inputs[g]*f.inputScale;
    if(SERVICES.includes(g)) buyService(S,f.id,g,units/Math.max(1e-9,S.avail[g]));
    else trade(S,'world',f.id,g,units,worldSellPrice(S,g),null);
  }
}

// --- owners pay each home's daily upkeep (parts, by its built quality), occupied or not. Unpaid upkeep lets condition fall,
// and the home drops a level below each threshold. Households pay when they can afford it; outside owners pay only part.
function maintainHomes(S){
  const H=P.homes, price=worldSellPrice(S,'parts');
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
    if(r.quality!==was) decide(S,r,`Dropped from ${qualityLabel(was)} to ${qualityLabel(r.quality)}: upkeep not fully paid, condition ${pct(r.condition)}`);
  }
}

// ----- A household's day: shelter, services, food, then wellbeing ----------------------------------
// Each need is met by units × quality satisfaction (services, which have no quality, count fully). Wellbeing is a smoothed average of the five needs.
function householdDay(S,h,room){
  const home=S.byId[h.home], n={};
  if(h.cash<P.savings.cashInHand) withdraw(S,h,P.savings.cashInHand-h.cash);   // keep some cash in hand while there are savings in the bank
  n.shelter=takeShelter(S,h,home);
  for(const s of SERVICES){ const b=buyService(S,h.id,s,1); n[s]={units:b.units, level:b.units, price:b.units>0?b.cost/b.units:0, localShare:b.units>0?b.local/b.units:0}; }
  const wage=h.job?S.byId[h.job].wage:0;
  h.incomeEMA+=(wage+sumCat(h.inT,'dividends')+sumCat(h.inT,'shelter')-h.incomeEMA)/P.pricing.averagingDays;
  n.food=eat(S,h,home,room);
  h.needs=n;
  // basic wellbeing: the five basic needs (food = its portions, by quality); then a share of contentment (the other wants)
  const lv=[n.shelter.level, n.food.basic, ...SERVICES.map(s=>n[s].level)];
  h.basicToday=lv.reduce((a,b)=>a+b,0)/lv.length;
  const cs=P.wellbeing.contentmentShare;
  h.today=(1-cs)*h.basicToday+cs*n.food.contentment;
  h.wb+=(h.today-h.wb)/P.wellbeing.smoothingDays;
  h.contentment+=(n.food.contentment-h.contentment)/P.wellbeing.smoothingDays;
  // how well each level of wants is met (smoothed), which gates the unlocking of the levels above
  // (only the always-on wants count: wanting Asian food shouldn't wait on drinking coffee)
  const byLv={}; for(const w of n.food.wants) if(w.on&&w.amount>1e-9&&!WANTS[w.key].unlock){ const b=byLv[w.level]||(byLv[w.level]=[0,0]); b[0]+=Math.min(1,w.n/w.amount); b[1]++; }   // units had, whatever their quality
  byLv[0]=[lv.reduce((a,b)=>a+b,0)/lv.length,1];   // level 0: shelter and services
  for(const l in byLv){ const f=byLv[l][0]/byLv[l][1]; h.levelFill[l]=(h.levelFill[l]??f)+(f-(h.levelFill[l]??f))/P.wellbeing.smoothingDays; }
}

// a night at home: renters pay what they can of the rent; owners just live there
function takeShelter(S,h,home){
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

// --- 30-day averages of every flow, and of each seller's profit, revenue, units served, capacity and demand it couldn't meet
// While a node is younger than the window these are plain averages of the days so far, so nothing starts out at zero.
function updateAverages(S,n){
  n.days=(n.days||0)+1;
  const D=Math.min(P.pricing.averagingDays, n.days);
  for(const side of ['in','out']){
    const E=n[side+'E'], T=n[side+'T'];
    for(const k of new Set([...Object.keys(E),...Object.keys(T)])) E[k]=(E[k]||0)+((T[k]||0)-(E[k]||0))/D;
  }
  if(isOpen(n) || (n.kind==='residence'&&n.tenure==='rent')){
    const profit = n.kind==='residence' ? (n.revT||0) - (n.upkeepT||0)
                 : sum(n.inT)-sum(n.outT)+sumCat(n.outT,'dividends')-sumCat(n.inT,'investment')-sumCat(n.inT,'debt written off')-sumCat(n.inT,'debts paid');
    n.profitEMA+=(profit-n.profitEMA)/D;
    n.revEMA+=((n.revT||0)-n.revEMA)/D;
    const cap = n.kind==='residence' ? n.cap : (isFinite(n.capT)?n.capT:Infinity);
    n.servedEMA+=((n.servedT||0)-n.servedEMA)/D;
    n.exportEMA=(n.exportEMA||0)+((n.exportT||0)-(n.exportEMA||0))/D;      // the part of servedEMA that went abroad
    n.capEMA = isFinite(cap) ? n.capEMA+(cap-n.capEMA)/D : Infinity;
    // sold out = customers turned away while making all it could (a shop that planned too little isn't sold out)
    n.unmetEMA+=((n.atCap!==false?(n.unmetT||0):0)-n.unmetEMA)/D;
    n.wasteEMA=(n.wasteEMA||0)+((n.wasteT||0)-(n.wasteEMA||0))/D;
    if(n.demEMA!=null){ const d=(n.servedT||0)+(n.unmetT||0); n.demEMA+=(d-n.demEMA)/7; n.demVar+=((d-n.demEMA)**2-n.demVar)/14; }
  }
  n.yIn=n.inT; n.yOut=n.outT;                       // yesterday's flows, for the inspector's ledger
  n.inT={}; n.outT={};
}

// --- the money check and the history used by the charts
function recordHistory(S,before){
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
function recordPrices(S){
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
  for(const g in S.world.netImports) S.world.netImports[g]+=((byGood[g]||0)-S.world.netImports[g])/P.world.tradeDays;
}

// =====================================================================================================
// 6. FOOD AND WANTS: what a household wants, and the most value its money buys
// =====================================================================================================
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

const WANTS=P.food.wants, WANT_KEYS=Object.keys(WANTS), EXPO=P.food.exposure;
const curveOf=(c,x)=>{ x=Math.max(0,Math.min(1,x)); return c>1e-6 ? (1-Math.exp(-c*x))/(1-Math.exp(-c)) : x; };
const periodDays=w=>w.per==='week'?7:1;
// what an option gives towards a want, per unit (before quality)
function tagOf(o,w){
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
function wantsOf(S,h){
  const list=[], mo=h.mealsOut, base={portions:h.portions, home:Math.max(0,h.portions-mo), out:mo, coffee:h.att.coffee*P.food.mostCoffee};
  const cuisine={}; let ctot=0;
  for(const k of WANT_KEYS) if(WANTS[k].fills==='cuisine'){ cuisine[k]=h.att[k]*mo*7; ctot+=cuisine[k]; }
  if(ctot>mo*7) for(const k in cuisine) cuisine[k]*=mo*7/ctot;            // cuisines share the meals out
  for(const k of WANT_KEYS){
    const w=WANTS[k], u=w.unlock;
    if(u && h.unlocked[k]==null){
      const met=Object.entries(h.levelFill||{}).every(([lv,f])=>+lv>=w.level || f>=P.food.levelsMetAt);
      if(S.day-h.since>=u.afterDays && (h.incomeEMA||0)>=u.minIncome && met) h.unlocked[k]=S.day;
    }
    const on=!u || h.unlocked[k]!=null, strength=!u ? 1 : Math.min(1, h.strength[k]??EXPO.start);
    const amt=(w.fills==='cuisine' ? cuisine[k] : w.fills==='quality' ? (h.att[k]??0)*h.portions*7 : base[w.fills==='portion'?'portions':w.fills])*strength;
    list.push({key:k, w, on, strength, amount:on?amt:0});
  }
  return list;
}

// the ways to buy food today: for each kind of food, quality and speciality on sale, the household's usual place (and a
// cup there, if it's a café); and groceries from out of town (plus one trip)
function foodOptions(S,h){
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
function foodBudget(S,h,home,opts){
  const F=P.food, N=h.portions;
  const fixed=(home.tenure==='rent'?home.price:0)+SERVICES.reduce((a,s)=>a+S.svcPrice[s],0);
  const atHome=opts.filter(o=>o.portion&&!o.out), pool=atHome.length?atHome:opts.filter(o=>o.portion);
  const basic=pool.length ? Math.min(...pool.map(o=>N*o.price+o.trip)) : 0;
  const fromIncome=F.budgetShareOfSpare*Math.max(0,h.incomeEMA-fixed-basic);
  const fromSavings=F.budgetShareOfSavings*Math.max(0,h.cash-F.savingsReserve);
  return {total:Math.min(Math.max(0,h.cash), basic+fromIncome+fromSavings), basic, fromIncome, fromSavings, fixed};
}

// what a set of units is worth: Σ over wants of weight × amount × curve(fill). 'had' = quality-weighted units already
// counted towards each want (earlier this week for weekly wants, earlier today otherwise).
function wantsValue(W,had,units,opts){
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
function planFood(W,had,opts,portions,budget,bar){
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
const foodBar=h=>h.moneyValue*100/Math.max(P.food.incomeFloor, h.incomeEMA||0);
// what counts already towards each want before today's shopping: the last 6 days for weekly wants
function hadBefore(h,W){ const had={}; for(const x of W) if(x.w.per==='week') had[x.key]=(h.recent[x.key]||[]).reduce((a,b)=>a+b,0); return had; }
// the same, counting units whatever their quality (for ✓/✗ and for unlocking: a want is met when enough units were had)
function countBefore(h,W){ const c={}; for(const x of W) if(x.w.per==='week') c[x.key]=((h.recentN||{})[x.key]||[]).reduce((a,b)=>a+b,0); return c; }

function eat(S,h,home,room){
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
    if(x.w.unlock && today>1e-9) h.strength[x.key]=Math.min(1,(h.strength[x.key]??EXPO.start)+EXPO.perUnit*today/Math.max(1e-9,satisfaction('standard')));
    if(x.w.per==='week'){ const r=h.recent[x.key]||(h.recent[x.key]=[]); r.push(Math.max(0,today)); while(r.length>6) r.shift();
      const rn=(h.recentN||(h.recentN={}))[x.key]||(h.recentN[x.key]=[]); rn.push(Math.max(0,(cnt[x.key]||0)-(countBefore(h,[x])[x.key]||0))); while(rn.length>6) rn.shift(); } }
  return scoreWants(S,h,W,had,cnt,opts,turned,{eaten, budget, plan, bought, outside, units:got});
}

// Today's points, want by want, for wellbeing and the household panel: got, amount, ✓/✗ and the one-line why not.
function scoreWants(S,h,W,had,cnt,opts,turned,extra){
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
function wantsLine(h){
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
function buyFood(S,h,o,units,maxSpend,room){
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

// =====================================================================================================
// 7. PRICING: the one pricing rule
// =====================================================================================================

// Unit cost, worked out the same way for every seller: labour per unit (worker-days ÷ speed, at the wage), every other input
// per unit at today's prices ÷ its yield; for a home, its daily upkeep.
function unitCost(S,n,unitsOverride){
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
function materialCostPerUnit(S,n,R,g){
  if((n.from||[]).length && n.capT>1e-9) return n.from.reduce((a,e)=>a+e.amount*e.price,0)/n.capT;
  const b=bestMaterial(S,R,g,n.speed||1,labourAt100(n,R),otherInputsPerUnit(S,R));
  return b ? b.perUnit : 0;
}

// The same for every seller (firms, services and landlords):
//   aim for cost × (1 + markup); go above it only when sold out; cut towards cost when under-used with a same-quality rival;
//   never go below cost; move at most a small step a day. Sellers to the outside world take the world price for their quality.
function setPrice(S,n){
  const C=P.pricing;
  const c=unitCost(S,n), target=c.total*(1+n.profile.markup); n.cost=c; n.target=target;
  // a business that can export never sells in town for less than exporting would bring it, nor for more than importing
  // would cost its customers (so local trade always wins first and only the surplus goes abroad)
  const floor = isExporter(n) ? worldBuyPrice(S,makesOf(n),n.quality) : 0;
  const cap = isExporter(n) ? (worldSellPrice(S,makesOf(n),n.quality) ?? Infinity) : Infinity;
  if(floor && target<=floor){ n.price=floor; n.priceWhy=`Charging what exporting would bring (${$u(floor)}), which is more than cost plus markup`; n.util=1; n.margin=n.revEMA>0?n.profitEMA/n.revEMA:0; return; }
  const util = isFinite(n.capEMA)&&n.capEMA>0 ? n.servedEMA/n.capEMA : null;
  // someone to lose customers to: another seller of the same quality; for food, also every other kind and quality of food
  const rivals = n.kind==='residence' ? rentals(S).some(r=>r!==n) : FOOD_SECTORS.includes(n.sector) ? true : sectorFirms(S,n.sector).filter(f=>f.quality===n.quality).length>1;
  let next=n.price, why;
  if(util!==null && n.unmetEMA > C.soldOutAbove*n.capEMA){
    next=n.price*(1+C.step);
    why = n.kind==='residence' ? `Full, with people wanting to move in, so raising the rent` : `Sold out: customers want about ${n.unmetEMA.toFixed(1)} more a day than it can make, so raising the price`;
  } else if(util!==null && util<C.underUsedBelow && rivals){
    next=Math.max(c.total, n.price*(1-C.step));
    why=`Only ${pct(util)} busy, with rivals, so cutting the price to win customers`;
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
    decide(S,n,`${n.price>n.priceLogged?'Raised':'Cut'} the price to ${$u(n.price)} a ${GOODS[c.good].unit}: ${why.toLowerCase()}`);
    n.priceLogged=n.price;
  }
}

// --- estimates for a business that doesn't exist yet: its cost and price at a quality, with a given number of staff at 100% speed
function estimateCost(S,sector,quality,profile,workers,spec){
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
function expectedProfit(S,sector,quality,profile,spec){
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
function foodDemandAt(S,sec,quality,price,spec){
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
function utilityDemandAt(S,g,price){
  if(price>(worldSellPrice(S,g)??Infinity)) return 0;
  const cheaper=sectorFirms(S,g).filter(f=>f.price<price).reduce((a,f)=>a+(f.capT||0),0);
  return Math.max(0,(S.svcDemand[g]||0)-cheaper);
}
function materialDemandAt(S,g,quality,price){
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
function bestQuality(S,sector,profile){
  return (SECTORS[sector].qualities||[null]).map(t=>expectedProfit(S,sector,t,profile)).sort((a,b)=>b.profit-a.profit)[0];
}

// =====================================================================================================
// 8. THE SLOW LAYER: decisions, made from 30-day averages
// =====================================================================================================
// Every decision has the same shape: a condition on smoothed numbers, often gated by a small daily chance
// so that agents don't all act on the same day. Each one is written to the actor's decision log with its reason.

function slowLayer(S){
  for(const n of sellers(S)){ setPrice(S,n); (n.ph||(n.ph=[])).push(n.price); if(n.ph.length>31) n.ph.shift(); }   // prices: one rule for everyone who sells (and 30 days of history)
  for(const f of firms(S)) firmDecisions(S,f);    // wages, hiring, layoffs, closing
  renovations(S);                                 // owners fix up homes when it pays
  for(const h of households(S)) householdDecisions(S,h);   // jobs, shops, homes, leaving
  arrivals(S);                                    // jobs pull people in
  newEntrants(S);                                 // full shops and missing qualities attract new businesses
}

// Wages in town today: the lowest any business pays (with staff), the typical (median) wage a worker earns, and the offer a
// new business starts at: startBelowLowest under the lowest wage in town. When people are out of work those jobs fill at
// that offer, so wages drift down; when nobody takes them, the offer rises in steps.
function lowestWage(S){ let m=Infinity; for(const f of firms(S)) if(isOpen(f) && staffOf(S,f).length) m=Math.min(m,f.wage); return isFinite(m)?m:null; }
function typicalWage(S){ const w=households(S).filter(h=>h.job&&S.byId[h.job]).map(h=>S.byId[h.job].wage).sort((a,b)=>a-b); return w.length?w[w.length>>1]:null; }
const startingOffer=S=>{ const m=lowestWage(S); return m==null?null:m*(1-P.wages.startBelowLowest); };
// what a new business expects to end up paying: the town's typical wage (its sector's base wage until anyone works here)
const expectedWage=(S,pf)=>typicalWage(S)??pf.baseWage;
// The most a business will pay each worker: (1 − keepShare) of what each brings in, so it keeps a margin for bad days.
// What they bring in = what it expects to sell a day × its margin before wages, shared over the staff it wants. An exporter can sell everything they make (at the export price); a business selling in
// town only what its customers want (served + sold out), and a new one goes by the demand it expected when it opened
// until it has a month of its own figures.
const n1c=x=>x>=10?Math.round(x).toString():(Math.round(x*10)/10).toString();
function maxWageOf(S,f,staffCount){
  const R=recipeOf(f), c=f.cost; if(!c || !(R.labour>0)) return Infinity;
  const nonLabour=c.total-(c.parts.labour||0), perWorker=(f.eff||f.speed||1)/R.labour, n=staffCount||Math.max(1,f.wanted,staffOf(S,f).length);
  const canMake=Math.min(f.profile.size||Infinity, n*perWorker);
  let sells, price=f.price;
  if(isExporter(f)){ sells=canMake; price=Math.min(f.price, worldBuyPrice(S,makesOf(f),f.quality)??f.price); }
  else { const wanted=(f.servedEMA||0)+(f.unmetEMA||0); sells=Math.min(canMake, (f.days||0)<P.pricing.averagingDays ? Math.max(wanted, f.expectUnits||0) : wanted); }
  return Math.max(0,(price-nonLabour)*sells/n*(1-P.wages.keepShare));
}
function firmDecisions(S,f){
  const T=SECTORS[f.sector], staff=staffOf(S,f), rng=S.rng, W=S.world;
  if(!f.open){
    f.closedDays=(f.closedDays||0)+1;
    // a closed sawmill can be reopened by outside money once timber prices recover; other closed firms disappear
    const L=P.world.loggingReopen;
    if(f.sector==='logging' && f.closedDays>L.afterClosedDays && W.idx.timber>L.timberIndexAbove && rng()<L.dailyChance){
      f.open=true; f.closedDays=0; f.age=0; f.lossDays=0; f.profitEMA=0; f.wanted=L.workers; f.owner='world'; pay(S,'world',f.id,L.investment,'investment');
      decide(S,f,'Reopened by an outside company: timber prices have recovered'); log(S,'Timber prices have recovered, and an outside company reopens the logging operation.','good');
    }
    if(f.sector!=='logging' && f.closedDays>P.closing.goneAfterDays) f.gone=true;
    return;
  }
  f.age++; f.lossDays=f.profitEMA<0?f.lossDays+1:0;

  // wages: the pricing rule from the buyer's side. A job left unfilled means labour is scarce, so the wage rises.
  const Wg=P.wages;
  if(f.wanted>staff.length){
    f.vacantDays++;
    // nobody has taken the job for raiseAfterVacantDays: raise the offer by raiseStep, but never above what it can afford
    if(f.vacantDays%Wg.raiseAfterVacantDays===0){
      const next=f.wage*(1+Wg.raiseStep), mw=maxWageOf(S,f);
      if(next<=mw){ f.wage=next; decide(S,f,`Raised its offer to $${f.wage.toFixed(0)} a day: nobody took the job in ${Wg.raiseAfterVacantDays} days`); }
    }
    // a business with no staff at all, when the only way to find someone is to tempt them from another job (nobody is out of
    // work and there's no free home for a newcomer), offers a premium over the town's median wage, if it can afford it
    if(staff.length===0 && !households(S).some(h=>!h.job) && !freeHomes(S).length){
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
    if(staff.length && f.age>P.pricing.averagingDays && (f.profitEMA<0 || f.wage>breakEven) && S.day-(f.lastCut??-1e9)>=Wg.cutEveryDays && f.wage*(1-Wg.cutShare)>=floor){
      const was=f.wage; f.wage*=1-Wg.cutShare; f.lastCut=S.day;
      decide(S,f,`Cut the wage ${pct(Wg.cutShare)}, $${was.toFixed(0)} → $${f.wage.toFixed(0)} a day: ${f.profitEMA<0?`losing $${Math.round(-f.profitEMA)} a day`:`each worker brings in only about $${Math.round(breakEven)} a day`}`);
      for(const h of staff){ decide(S,h,`Pay cut at ${f.name}: $${was.toFixed(0)} → $${f.wage.toFixed(0)} a day`); reconsiderJob(S,h,true); }
      staff.splice(0,staff.length,...staffOf(S,f));
    }
  }

  // hiring: when labour is what limits it, it isn't losing money, and the extra output would sell: a business selling in town
  // hires only while it keeps selling out; one that can export (the outside world takes any amount) while it makes good money
  const Hr=P.hiring;
  const laborBound=f.limitBy==='labour';
  const busy=f.unmetEMA>P.pricing.soldOutAbove*(f.capEMA||1);
  const earning=f.profitEMA>Hr.profitShareOfWage*f.wage && (f.util??1)>Hr.minUse;
  // a utility hires ahead of demand when nearly full, and quickly while the town is short of what it makes: a shortage of
  // power, water or transport holds back every business in town
  const nearFull=isService(f) && f.servedEMA>Hr.utilityFullAbove*(f.capEMA||Infinity);
  const short=isService(f) && (S.avail[f.sector]??1)<0.999;
  // ...and only if it could pay one more worker today's wage (so a business that pays over the odds doesn't grow on it)
  if(laborBound && (busy || nearFull || (isExporter(f) && earning)) && (f.profitEMA>=0 || (busy && f.cost && f.price>f.cost.total)) && f.wage<=maxWageOf(S,f,f.wanted+1) && f.cash>Hr.minCash && f.wanted<maxWorkersOf(f) && staff.length>=f.wanted && rng()<(short?Hr.shortageDailyChance:Hr.dailyChance)){
    f.wanted++; decide(S,f,`Decided to hire: ${busy?'it keeps selling out':nearFull?`it sells ${pct(f.servedEMA/f.capEMA)} of what it can make`:`making $${Math.round(f.profitEMA)} a day with its staff fully used`}`);
  }
  if(staff.length===0) f.wanted=1;      // with no staff at all, it starts again from one worker

  // making less: a business lets its last worker go when that worker's output isn't worth their wage. For a business that
  // sells only in town: one fewer worker could still make everything its customers buy (with spareShare to spare). For one
  // that also exports (utilities included): one fewer could still cover the town, so the last worker's output would only
  // be exported, and at the outside price less a unit's inputs it's worth less than the wage. One at a time, gently.
  { const R=recipeOf(f), perW=R.labour>0?(f.eff||f.speed||1)/R.labour:0;
    const town=Math.max(0,(f.servedEMA||0)-(f.exportEMA||0))+(f.unmetEMA||0), covers=(staff.length-1)*perW>=town*(1+P.layoffs.spareShare);
    let why=null;
    if(perW && staff.length>1 && f.wanted<=staff.length && covers){
      if(!isExporter(f)) why=`${staff.length-1} staff can make the ${Math.round(town)} a day customers buy`;
      else {
        const wp=worldBuyPrice(S,makesOf(f),f.quality)??0, inputs=f.exportInputs??0, worth=Math.max(0,wp-inputs)*perW;
        if(worth<f.wage) why=`the last worker's ${n1c(perW)} a day would only be exported, worth $${Math.round(worth)} after inputs, less than the $${Math.round(f.wage)} wage`;
      }
    }
    if(why && rng()<P.layoffs.dailyChance){
      const h=staff[staff.length-1]; h.job=null; h.unempDays=0; f.wanted=staff.length-1;
      decide(S,f,`Let ${h.name} go: ${why}`); decide(S,h,`Let go by ${f.name}: it is making less`);
      log(S,`${f.name} lets ${h.name} go to make less.`,'warn'); staff.pop();
    } }
  // layoffs: when losing money; but not a utility while the town is short of what it makes (that would only deepen the
  // shortage, which holds back every business; its price is rising instead)
  if(f.profitEMA<-P.layoffs.lossShareOfWage*f.wage && !short && staff.length>1 && rng()<P.layoffs.dailyChance){
    const h=staff[staff.length-1]; h.job=null; h.unempDays=0; f.wanted=staff.length-1;
    decide(S,f,`Laid off ${h.name}: losing $${Math.round(-f.profitEMA)} a day`); decide(S,h,`Laid off by ${f.name}, which was losing money`);
    log(S,`${f.name} lays off ${h.name}.`,'warn');
  }

  // bankruptcy: a month of losses and deep in debt. A closed utility's customers buy from outside instead.
  const Cl=P.closing;
  if(f.cash<Cl.cashBelow && f.lossDays>Cl.lossDays && f.age>Cl.minAgeDays){
    closeFirm(S,f,`a month of losses and over $${Math.round(-Cl.cashBelow)} in debt`);
  }
  f.status = !f.open ? 'Closed'
    : staff.length===0 ? 'No staff, so it can’t make anything'
    : f.wanted>staff.length ? (households(S).some(h=>!h.job)||freeHomes(S).length ? 'Hiring' : 'Wants to hire, but no one is free and there are no empty homes')
    : f.profitEMA<0 ? 'Losing money' : 'Making money';
}

// Any owner (landlord or owner-occupier) repairs a home back to 100% condition when the quality it regains pays back the cost in
// time. For a landlord the value is the extra rent the better quality commands; for an owner-occupier, what that much extra
// satisfaction would cost to rent. A repair never lifts a home above the quality it was built to. Outside owners only patch it up.
function renovations(S){
  const Rn=P.homes.repair, O=P.homes.outsideOwner, rented=rentals(S);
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
      if(r.condition<O.repairBelow){ decide(S,r,`The outside owner patched it up: condition ${pct(r.condition)} → ${pct(r.condition+O.repairGain)}`); r.condition+=O.repairGain; setHomeQuality(r); }
      else r.renoWhy=`The outside owner only patches it up below ${pct(O.repairBelow)} condition`;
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

// a household's daily cost of living: rent, one of each service and its cheapest diet cooked at home (as of yesterday)
const livingCost=h=>{ const b=h.needs.food&&h.needs.food.budget; return Math.max(1, b ? b.fixed+b.basic : 40); };
// the daily chance an unemployed household leaves town: dailyChance when broke, falling as savings cover more days of living
function leaveChance(h){
  const L=P.migration.leaving;
  const c=L.discontentBoost*Math.max(0,0.5-(h.contentment??1))/0.5;   // a discontented household (contentment under 50%) is up to discontentBoost more likely to go
  return Math.max(L.minDailyChance, L.dailyChance*(1-wealth(h)/(L.cushionDays*livingCost(h))))*(1+c);
}
function householdDecisions(S,h){
  const rng=S.rng, M=P.migration;
  // the unemployed take the best-paid open job
  if(!h.job){
    h.unempDays++;
    const v=vacancies(S).sort((a,b)=>b.wage-a.wage);
    if(v.length&&rng()<M.jobFindChance){ h.job=v[0].id; h.jobSince=S.day; h.unempDays=0; decide(S,h,`Started at ${v[0].name}: the best-paid open job, $${v[0].wage.toFixed(0)} a day`); log(S,`${h.name} starts work at ${v[0].name}.`,'good'); }
  }
  // a few households a day reconsider where they shop, eat, work and live
  if(rng()<P.choice.reconsiderShare){
    reconsiderShops(S,h);
    reconsiderJob(S,h);
    reconsiderHome(S,h);
  }
  // out of work for a while: each day a chance to leave town (taking any cash and leaving any debt), higher the less of a
  // cushion their savings give them. Owners (of an open business, or of homes they rent out) live off that and stay.
  const isOwner=S.nodes.some(m=>!m.gone && ((m.kind==='firm'&&m.open&&m.owner===h.id) || (m.kind==='residence'&&m.tenure==='rent'&&m.landlord===h.id)));
  if(!h.job && !isOwner && h.unempDays>M.leaving.graceDays && rng()<leaveChance(h)){
    h.gone=true;
    if(h.cash>0) pay(S,h.id,'world',h.cash,'leaves'); else pay(S,'world',h.id,-h.cash,'debt written off');
    decide(S,h,`Left town: out of work for ${h.unempDays} days, with ${Math.round(wealth(h)/livingCost(h))} days of savings`);
    log(S,`${h.name} leaves town to look for work elsewhere.`,'bad');
    for(const m of S.nodes){ if(m.owner===h.id) m.owner='world'; if(m.landlord===h.id) m.landlord='world'; }
  }
}

// switch usual place (per kind and quality of food) when another is more appealing by more than the switching cost
function reconsiderShops(S,h){
  for(const key in h.usual){
    const [sec,quality,spec]=key.split(':'), cur=S.byId[h.usual[key]]; if(!isOpen(cur)) continue;
    const nx=choose(S,h,sec,quality,cur,spec||null); if(!nx || nx===cur) continue;
    const why = (h.away[key]||0)>0.2 ? `${cur.name} was often too busy`
              : nx.price<cur.price*0.97 ? `cheaper (${$u(nx.price)} against ${$u(cur.price)})` : 'they like it better';
    decide(S,h,`Switched from ${cur.name} to ${nx.name} for ${qualityGood(quality,RECIPES[sec].makes)}: ${why}`);
    h.usual[key]=nx.id; h.away[key]=0;
  }
}

// take an open job that pays enough more
function reconsiderJob(S,h,justCut){
  if(!h.job) return;
  const cur=S.byId[h.job].wage;
  const better=vacancies(S).filter(f=>f.wage>=(1+P.migration.betterJobPremium)*cur).sort((a,b)=>b.wage-a.wage)[0];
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
function reconsiderHome(S,h){
  const home=S.byId[h.home]; if(home.tenure!=='rent') return;
  const val=r=>appeal(S,h,r,satisfaction(r.quality),0);
  const best=freeHomes(S).filter(r=>r!==home).sort((a,b)=>val(b)-val(a))[0];
  for(const r of rentals(S).filter(r=>r!==home&&occupants(S,r)>=r.cap)) if(val(r)>val(home)+P.choice.moveCost) r.unmetT=(r.unmetT||0)+1;
  if(best && val(best)>val(home)+P.choice.moveCost){
    decide(S,h,`Moved from ${home.name} to ${best.name}: ${qualityLabel(best.quality)} at ${$u(best.price)} a night, against ${qualityLabel(home.quality)} at ${$u(home.price)}`);
    decide(S,home,`${h.name} moved out to ${best.name}`); h.home=best.id;
  }
}

// jobs pull people in; if every home is full, landlords see that as unmet demand
function arrivals(S){
  const M=P.migration, v=vacancies(S), fh=freeHomes(S);
  if(v.length && !fh.length) for(const r of rentals(S)) r.unmetT=(r.unmetT||0)+M.fullHomesUnmet;
  // each open job has its own chance a day of drawing someone in (one newcomer a day at most)
  const jobs=v.reduce((a,f)=>a+f.wanted-staffOf(S,f).length,0);
  if(v.length&&fh.length&&S.rng()<1-Math.pow(1-M.arriveChance,jobs)){
    const r=fh.sort((a,b)=>satisfaction(b.quality)/b.price-satisfaction(a.quality)/a.price)[0], f=v[0];
    const h=newHousehold(S,r.id,f.id,0); pay(S,'world',h.id,M.arriveCash,'arrives'); h.jobSince=S.day;
    decide(S,h,`Moved to ${r.name} from outside for a job at ${f.name}`); log(S,`${h.name} moves into ${r.name} for a job at ${f.name}.`,'good');
  }
}

// New businesses. Shops and restaurants open when a kind has none, or when every one of a quality is full, fully staffed and
// still turning people away. Shops, restaurants and local material makers (farms) also open, occasionally, when a quality
// nobody in town makes looks profitable: judged by expectedProfit, i.e. by asking the buyers' own rules what they'd buy.
// sectors that open by themselves: food, utilities, and makers of a material that in-town sellers buy (farms)
const ENTRY_SECTORS=[...FOOD_SECTORS, ...Object.values(LOCAL_MATERIALS).filter(m=>m.boughtBy.some(b=>isLocalOnly(RECIPES[b].makes))).map(m=>m.madeBy), ...SERVICES];
function newEntrants(S){
  const E=P.entry;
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
        openFirm(S,sec,wantReason(S,best.spec)||`because no one in town makes ${kindLabel(best.quality,RECIPES[sec].makes,best.spec)}: about ${best.units.toFixed(1)} a day would sell at ${$u(best.price)}`,best.quality,pf,best.spec);
    }
  }
}

// a speciality opens to serve a want: "because 8 households want Asian food and nobody sells it"
function wantReason(S,spec){
  const k=spec&&SPECS[spec].fills; if(!k) return null;
  const n=households(S).filter(h=>(h.wantsToday||[]).some(x=>x.key===k&&x.amount>1e-6)).length;
  return n ? `because ${n} households want ${WANTS[k].fills==='cuisine'?WANTS[k].label:WANTS[k].label.toLowerCase()} and nobody sells it` : null;
}
// closing: staff lose their jobs, debts are written off (by the outside world), and the firm's remaining cash goes to its owner
function closeFirm(S,f,why){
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
function openFirm(S,sector,why,quality,profile,spec){
  const taken=firms(S).map(f=>f.x+','+f.y), sp=S.town.businessSpots.find(p=>!taken.includes(p[0]+','+p[1]));
  if(!sp){ log(S,'There’s no space left for another business.','warn'); return null; }
  const pf=profile||makeProfile(S,sector,false), est=quality!==undefined&&(quality||SECTORS[sector].service)?expectedProfit(S,sector,quality,pf,spec):bestQuality(S,sector,pf);
  const f=newFirm(S,sector,{x:sp[0],y:sp[1],cash:0,wanted:1,quality:est.quality,profile:pf,spec:est.spec||null}); f.price=f.priceLogged=openingPrice(S,f); f.expectUnits=est.units;
  const offer=startingOffer(S); if(offer!=null) f.wage=offer;   // it starts low: below the lowest wage in town
  const capital=pf.openingCost||0, what=`making ${kindLabel(f.quality,RECIPES[sector].makes,f.spec)}`;
  const plan=`Expected about ${est.units.toFixed(1)} a day at ${$u(est.price)}, $${Math.round(est.profit)} a day after costs`;
  const inv=localInvestor(S,capital*P.entry.localInvestorWealthMultiple);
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

// =====================================================================================================
// 9. PLAYER ACTIONS
// =====================================================================================================

const actions={
  crash(S){ S.world.mean.timber*=P.shocks.timberCrash; log(S,'World timber prices collapse. Logging Co.’s accountants reach for the antacids.','bad'); },
  energy(S){ S.world.mean.energy=Math.min(P.shocks.oilSpikeCap,S.world.mean.energy*P.shocks.oilSpike); log(S,'World oil prices spike. Power and Transport, which run on imported oil, see their costs jump.','bad'); },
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
    const A=P.housingAction, taken=residences(S).map(n=>n.x+','+n.y), sp=S.town.housingSpots.find(p=>!taken.includes(p[0]+','+p[1]));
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
    const h=newHousehold(S,home.id,f.id,0); pay(S,'world',h.id,P.migration.arriveCash,'arrives'); h.jobSince=S.day;
    f.wanted=Math.max(f.wanted,staffOf(S,f).length);
    decide(S,h,`Moved to ${home.name} to work at ${f.name} (added by the player)`); decide(S,f,`${h.name} joined (added by the player)`);
    log(S,`${h.name} moves into ${home.name} to work at ${f.name}.`,'good');
  },
};

// For the harness and the town panel: how well each want is met on average (points got ÷ points possible, over the households
// that have it), and the residents' mean attitudes (plus the outside culture's mean, which newcomers half draw from).
function needReport(S){
  const hh=households(S), acc={};
  const add=(k,v)=>{ (acc[k]=acc[k]||[0,0]); acc[k][0]+=v; acc[k][1]++; };
  for(const h of hh){ const f=h.needs.food; if(!f||!f.wants) continue;
    add('basic',h.basicToday??f.basic); add('contentment',f.contentment);
    for(const w of f.wants) if(w.on&&w.amount>1e-9) add(w.key,Math.min(1,w.n/w.amount));   // units had ÷ wanted
    for(const w of f.wants) if(WANTS[w.key].unlock) add('on:'+w.key, w.on?1:0);
  }
  const needs={}; for(const k in acc) needs[k]=acc[k][0]/acc[k][1];
  const res=residentMeans(Object.assign({},S,{day:1}))||{}, attitudes={};
  for(const k of ATT_KEYS) attitudes[k]=res[k]??NaN;
  attitudes.mealsOut=hh.reduce((a,h)=>a+h.mealsOut,0)/Math.max(1,hh.length);
  for(const k of ATT_KEYS) attitudes['outside_'+k]=logistic(S.culture.outside[k]);
  return {needs, attitudes};
}

if(typeof module!=='undefined') module.exports={CONFIG,P,TOWNS,QUALITIES,GOODS,WORLD,RECIPES,SECTORS,HOMES,SERVICES,LOCAL_MATERIALS,PAR_WELLBEING,
  foodBar,satisfaction,qualityLabel,qualityIndex,QUALITY_KEYS,EATEN_OUT,leaveChance,livingCost,qualityRecipe,recipeQualities,canExport,isExporter,isLocalOnly,inputYield,staffSpeed,maxWorkersOf,recipeOf,makesOf,unitCost,estimateCost,expectedProfit,
  maxWageOf,lowestWage,typicalWage,startingOffer,createSim,step,households,firms,sectorFirms,staffOf,isOpen,occupants,townMoney,sum,sumCat,actions,vacancies,freeHomes,
  worldSellPrice,worldBuyPrice,worldQualities,priceLadder,needReport,wantsLine,wantsOf,planFood,hadBefore,foodOptions,curveOf,WANTS,SPECS,specRecipe,secondaryOf,cuisineOf};
