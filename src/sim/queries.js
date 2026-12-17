// queries.js: Queries over the town (households, firms, staff, vacancies, free homes), the event log, and input prices.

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
