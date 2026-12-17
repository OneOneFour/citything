// config.js: Configuration: reads TOWN_CONFIG (the three config/*.jsonc files), normalises recipes to per-unit amounts and builds the derived tables (qualities, services, local materials, specialities).

const CONFIG = TOWN_CONFIG;   // set by build.py in the page, and by src/core.js in Node
const ECONOMY=CONFIG.economy, SETTINGS=CONFIG.settings, STARTING_TOWNS=CONFIG.town;
const GOODS=ECONOMY.goods, RECIPES=ECONOMY.recipes, SECTORS=ECONOMY.sectors, WORLD=ECONOMY.world, HOMES=ECONOMY.homes, QUALITIES=ECONOMY.qualities;
// A recipe in the config is a batch: 'labour' worker-days and 'inputs' make 'output' units (1 if not given), e.g. one worker's
// day. The simulation works per unit, so each batch is divided through; the batch itself is kept (R.batch) for display.
// An input with a quality lists an amount per quality, e.g. "produce": {"standard": 6, "good": 4}; each is a LINE, sourced on
// its own. A plain number means the recipe's own quality. R.inputs[g] holds the total; R.lines the lines.
const QUALITY_KEYS0=ECONOMY.qualities.map(q=>q.key);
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
const INPUT_QUALITY_GAPS=Object.keys(ECONOMY.inputQualityYield).map(Number);
const inputYield=gap=>ECONOMY.inputQualityYield[String(Math.max(Math.min(...INPUT_QUALITY_GAPS),Math.min(Math.max(...INPUT_QUALITY_GAPS),gap)))];

// --- derived tables
const SERVICES=Object.keys(SECTORS).filter(s=>SECTORS[s].service);
const FOOD_SECTORS=Object.keys(SECTORS).filter(s=>GOODS[RECIPES[s].makes].meets==='food');
const qualityRecipe=(sec,quality)=>{ const R=RECIPES[sec]; return R.qualities ? R.qualities[quality] : R; };
// --- restaurant specialities (economy.jsonc specs): the quality's recipe with each batch making outputFactor as many meals,
// plus extraInputs a batch. Built once per (quality, speciality) and cached.
const SPECS=ECONOMY.specs||{};
const specialityRecipeCache={};
function specRecipe(sec,quality,spec){
  const base=qualityRecipe(sec,quality); if(!spec || !base) return base;
  const key=sec+'|'+quality+'|'+spec; if(specialityRecipeCache[key]) return specialityRecipeCache[key];
  const M=SPECS[spec]; if(!M) throw new Error(`"${spec}" isn't a speciality in economy.jsonc`);
  const k=1/(M.outputFactor||1), perBatch=1/(base.batch.output*(M.outputFactor||1)), inputs={};
  for(const g in base.inputs) inputs[g]=base.inputs[g]*k;
  for(const g in M.extraInputs||{}) inputs[g]=(inputs[g]||0)+M.extraInputs[g]*perBatch;
  const batchIn={...base.batch.inputs}; for(const g in M.extraInputs||{}) batchIn[g]=(batchIn[g]||0)+M.extraInputs[g];
  return specialityRecipeCache[key]={labour:base.labour*k, inputs, lines:base.lines.map(l=>({...l, amount:l.amount*k})),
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
const STARTING_WELLBEING=0.85;                   // a starting household's wellbeing
const staffSpeed=wb=>wb;
// --- EFFICIENCY = staff wellbeing (their speed) × the input quality factor (inputYield). Every line of the recipe, labour
// included, is divided by it. There are no economies of scale for now.
// --- SIZE caps output: the most units a day; with the recipe's labour line it sets how many workers a business can use
const maxWorkersOf=f=>{ const R=recipeOf(f); return f.profile.size && R.labour>0 ? Math.max(1,Math.ceil(f.profile.size*R.labour-1e-9)) : (f.profile.maxWorkers||1); };

const qualityGood=(quality,g)=>quality?`${qualityLabel(quality)} ${GOODS[g].label.toLowerCase()}`:GOODS[g].label.toLowerCase();
const kindLabel=(quality,g,spec)=>qualityGood(quality,g)+(spec?` (${SPECS[spec].label.toLowerCase()})`:'');
