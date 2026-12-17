import {
  BUSINESS_TYPES, ECONOMY, ROLES, SHOP_GOODS, closingChance, educationLabel, lineAdds, propertiesLabel, GOODS, HOMES, LOCAL_MATERIALS, QUALITIES, QUALITY_KEYS, RECIPES, UTILITIES,
  SETTINGS, STARTING_TOWNS, NEEDS, NEED_BY_KEY, TRAITS, TRAIT_KEYS, ATTITUDES, CULTURE, UNLOCKING, EXPOSURE, amountInWords, countsInWords, traitInWords, basicLevel, needPhrase, goodsCountedBy, WORLD, actions, createTown, businesses, freeHomes, households, isExporter,
  isLocalOnly, isOpen, isUtility, isUtilityGood, leaveChance, linesMaking, livingCost, productOf, materialOf,
  affordableWage, maxWorkersOf, percent, qualityIndex, qualityLabel, qualityRecipe, recipeOf, recipeQualities,
  residences, selfOpeningQualities, spend, staffOf, staffSpeed, step, sum, townMoney, typeQualities,
  typicalWage, vacancies, wealth, exportPrice, worldQualities, importPrice
} from './sim/index.js';


(function(){
const $ = s => document.querySelector(s);
const canvas = $('#graph'), ctx = canvas.getContext('2d');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let S, selected = null, playing = true, speed = 1, acc = 0, last = performance.now();
let particles = [], W = 0, H = 0, dpr = 1, colors = {}, K = 1;

function readColors(){
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['paper','grid','ink','text','muted','panel','line','bad','good','warn','best',
                   'c-wages','c-spend','c-rent','c-fees','c-exports','c-leak','c-dividends','c-supplies','c-move'])
    colors[k] = cs.getPropertyValue('--'+k).trim();
}

function resize(){
  const r = canvas.parentElement.getBoundingClientRect();
  dpr = window.devicePixelRatio || 1; W = r.width; H = r.height;
  canvas.width = W*dpr; canvas.height = H*dpr; ctx.setTransform(dpr,0,0,dpr,0,0);
  K = Math.max(0.6, Math.min(1, W/820));
}
const pad = () => ({ x: Math.max(34, W*0.05), y: 36 });
function px(n){ const p = pad(); return { x: p.x + n.x*(W-2*p.x), y: p.y + n.y*(H-2*p.y) }; }

// household positions orbit their home
function householdPos(h){
  const home = S.byId[h.home], c = px(home);
  const mates = households(S).filter(o=>o.home===h.home);
  const i = mates.indexOf(h), n = Math.max(home.cap, mates.length);
  const rr = (home.cap>1 ? 30 : 24)*K, a = -Math.PI/2 + (i+0.5)*(2*Math.PI/n);
  return { x: c.x + rr*Math.cos(a), y: c.y + rr*Math.sin(a) };
}
function pos(n){ return n.kind==='household' ? householdPos(n) : px(n); }
function radius(n){ return K*baseRadius(n); }
function baseRadius(n){
  if(n.kind==='world') return 30; if(n.kind==='household') return 5 + Math.min(3, Math.max(0,n.cash)/900);
  if(n.kind==='residence') return 14; return 21;
}
const visible = n => !n.gone;
// Jobs, purchases, shipments and flows can name a business's production line ('n12:main'); the map and the inspector
// show the business. mapNode gives the node to draw or inspect for an id; isAt says whether an id is a node's own or one
// of its lines'.
function mapNode(id){ const n = S.byId[id]; return n && n.business ? n.business : n; }
function isAt(id, n){ const named = S.byId[id]; return id===n.id || Boolean(named && named.business===n); }

/**
 * Every edge on the map: households to their home, work and the places they shop and eat (each drawn to the business,
 * once, whichever of its lines they use), owners to what they own, and supply edges between businesses.
 *
 * @returns {Array<{a: object, b: object, t: string}>} the edges, each between two visible nodes, with its type
 */
function edges(){
  const E = [];
  for(const h of households(S)){
    E.push({a:h, b:S.byId[h.home], t:'home'});
    if(h.job) E.push({a:h, b:mapNode(h.job), t:'work'});
    const places = new Set(Object.values(h.usedMost || {}).filter(Boolean).map(mapNode));
    for (const place of places) E.push({a:h, b:place, t:'eat'});
  }
  for(const n of S.nodes){
    if(!visible(n)) continue;
    if(n.kind==='firm' && n.owner && isOpen(n)) E.push({a:n, b:S.byId[n.owner], t:'own'});
    if(n.kind==='residence' && n.landlord) E.push({a:n, b:S.byId[n.landlord], t:'own'});
  }
  // supply edges: whoever actually paid whom for supplies or exports in the last 30 days (one edge per pair of nodes)
  const supplied = new Set();
  /**
   * Adds a supply edge between two nodes, once.
   *
   * @param {object} from - the buyer
   * @param {object} to - the seller (or the outside world)
   * @returns {void}
   */
  function addSupply(from, to) {
    const key = from.id + '>' + to.id;
    if (supplied.has(key)) return;
    supplied.add(key);
    E.push({a:from, b:to, t:'supply'});
  }
  for(const n of S.nodes){
    if(n.kind!=='firm' || !isOpen(n)) continue;
    for(const k in n.outE){ const [cat,id]=k.split('|'); if(GOODS[cat] && !isUtilityGood(cat) && n.outE[k]>2 && S.byId[id]) addSupply(n, mapNode(id)); }
    for(const k in n.inE){ const [cat,id]=k.split('|'); if(id==='world' && GOODS[cat] && n.inE[k]>2) addSupply(n, S.byId.world); }
  }
  return E.filter(e=>e.a && e.b && visible(e.a) && visible(e.b));
}

function related(n){
  if(!n) return null;
  const set = new Set([n.id]);
  for(const e of edges()) if(e.a===n || e.b===n){ set.add(e.a.id); set.add(e.b.id); }
  return set;
}

// goods: each shipment may send an icon along the edge, marked with its quality (goods without a quality have no mark)
const GOOD_RATE = { shelter:0.03, power:0.05, water:0.05, transport:0.05, labour:0.06 };
function spawnGood(g){
  if(reduceMotion) return;
  const a = mapNode(g.from), b = mapNode(g.to); if(!a || !b || a.gone || b.gone) return;
  const p = (GOOD_RATE[g.good] ?? Math.min(1, 0.2+g.units/4)) * Math.min(1, 4/speed) * 1.2;
  if(Math.random() > p) return;
  particles.push({ a, b, t:0, life: 1.4 + Math.random()*0.4, good:g.good, quality:g.quality, bend:(Math.random()*0.4+0.1)*(Math.random()<0.5?-1:1) });
}
const priceStr = p => p>=100 ? '$'+Math.round(p) : '$'+(p||0).toFixed(2);
const qColor = q => q>=0.8 ? colors.good : q>=0.5 ? colors.warn : colors.bad;
function draw(){
  ctx.clearRect(0,0,W,H);
  const rel = related(selected);
  const dim = n => rel && !rel.has(n.id);
  // edges
  for(const e of edges()){
    const A = pos(e.a), B = pos(e.b);
    const focus = rel && rel.has(e.a.id) && rel.has(e.b.id) && (e.a===selected || e.b===selected);
    let alpha = {home:0.5, work:0.32, eat:0.16, own:0.3, supply:0.5}[e.t];
    if(rel) alpha = focus ? Math.min(1, alpha*2.4) : alpha*0.25;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = e.t==='work'?colors['c-wages']: e.t==='eat'?colors['c-spend']: e.t==='own'?colors['c-dividends']: e.t==='supply'?colors['c-supplies']: colors.ink;
    ctx.lineWidth = e.t==='supply'?2: e.t==='home'?1.2:1;
    ctx.setLineDash(e.t==='own'?[5,4]: e.t==='eat'?[2,4]:[]);
    ctx.beginPath(); ctx.moveTo(A.x,A.y); ctx.lineTo(B.x,B.y); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  // particles
  for(const p of particles){
    const A = pos(p.a), B = pos(p.b);
    const mx = (A.x+B.x)/2 - (B.y-A.y)*p.bend*0.25, my = (A.y+B.y)/2 + (B.x-A.x)*p.bend*0.25;
    const u = p.t/p.life, x = (1-u)*(1-u)*A.x + 2*(1-u)*u*mx + u*u*B.x, y = (1-u)*(1-u)*A.y + 2*(1-u)*u*my + u*u*B.y;
    ctx.globalAlpha = dim(p.a)&&dim(p.b) ? 0.12 : Math.min(1, 4*u*(1-u)+0.25);
    goodBadge(x, y, 8*K, GOODS[p.good].icon, p.quality, 10*K);
  }
  ctx.globalAlpha = 1;
  // nodes
  const small = W < 600;
  for(const n of S.nodes){
    if(!visible(n) || n.kind==='household') continue;
    drawNode(n, dim(n), small);
  }
  for(const h of households(S)) drawHousehold(h, dim(h));
}

function label(text, x, y, size, col, weight){
  ctx.font = `${weight||400} ${size}px "Patrick Hand", "Comic Sans MS", cursive`;
  ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(text, x, y);
}
// A good's icon in a round badge, drawn by quality: Poor is faded with a dashed red rim and a "−"; Standard is plain;
// Good has a green rim and a "+"; Enhanced a double purple rim and "++". Goods without a quality are drawn plain.
const QUALITY_STYLE = { poor:{c:'bad', w:1.8, dash:[2.5,2], fade:0.55}, standard:{c:'line', w:1.8}, good:{c:'good', w:2.4}, enhanced:{c:'best', w:2.4, double:true} };
const qualityMark = t => (t && QUALITIES.find(x=>x.key===t)?.mark) || '';
function goodBadge(x, y, r, icon, quality, size){
  const st = QUALITY_STYLE[quality] || QUALITY_STYLE.standard, a = ctx.globalAlpha;
  ctx.fillStyle = colors.panel; ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill();
  ctx.strokeStyle = colors[st.c]; ctx.lineWidth = st.w; ctx.setLineDash(st.dash||[]);
  ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.stroke(); ctx.setLineDash([]);
  if(st.double){ ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(x,y,r+3,0,7); ctx.stroke(); }
  ctx.globalAlpha = a*(st.fade||1); emoji(icon, x, y, size); ctx.globalAlpha = a;
  const m = qualityMark(quality);
  if(m){
    const fs = Math.round(size*0.95), my = y - r - (st.double?3:0) - fs*0.15;
    ctx.font = `700 ${fs}px "Atkinson Hyperlegible", system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const w = ctx.measureText(m).width + 4;
    ctx.fillStyle = colors.panel; ctx.beginPath(); ctx.roundRect(x-w/2, my-fs*0.78, w, fs*0.9, 3); ctx.fill();
    ctx.fillStyle = colors[st.c]; ctx.fillText(m, x, my);
  }
}
function emoji(e, x, y, size){ ctx.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(e, x, y+1); }

function drawNode(n, dimmed, small){
  const {x,y} = pos(n), r = radius(n);
  ctx.globalAlpha = dimmed ? 0.3 : 1;
  const closed = n.kind==='firm' && !n.open;
  ctx.fillStyle = colors.panel; ctx.strokeStyle = closed ? colors.muted : colors.ink; ctx.lineWidth = n===selected ? 3 : 1.6;
  ctx.setLineDash(closed?[4,3]:[]);
  ctx.beginPath();
  if(n.kind==='residence'){ ctx.roundRect(x-r, y-r, 2*r, 2*r, 5); }
  else ctx.arc(x,y,r,0,7);
  ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
  if(n.kind==='residence'){ ctx.strokeStyle = qColor(n.condition); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x-r, y+r+3); ctx.lineTo(x-r+2*r*n.condition, y+r+3); ctx.stroke(); }
  // health ring for businesses: green earning, red losing
  if(n.kind==='firm' && n.open){
    ctx.strokeStyle = n.profitEMA>=0 ? colors.good : colors.bad; ctx.lineWidth = 2.5;
    const frac = Math.min(1, Math.abs(n.profitEMA)/150);
    ctx.beginPath(); ctx.arc(x,y,r+4,-Math.PI/2,-Math.PI/2+frac*2*Math.PI); ctx.stroke();
  }
  ctx.globalAlpha = (dimmed?0.3:1) * (closed?0.45:1);
  if(n.kind==='residence' && n.quality==='poor') ctx.globalAlpha *= 0.6;
  emoji(n.emoji, x, y, K*(n.kind==='world'?30: n.kind==='residence'?15:19));
  ctx.globalAlpha = (dimmed?0.3:1) * (closed?0.45:1);
  if(n.kind==='residence' && qualityMark(n.quality)){
    const st=QUALITY_STYLE[n.quality], fs=12*K; ctx.font=`700 ${fs}px "Atkinson Hyperlegible", system-ui, sans-serif`; ctx.textAlign='center'; ctx.textBaseline='middle';
    const m=qualityMark(n.quality), w=ctx.measureText(m).width+4, mx=x+r, my=y-r;
    ctx.fillStyle=colors.panel; ctx.beginPath(); ctx.roundRect(mx-w/2, my-fs*0.5, w, fs, 3); ctx.fill();
    ctx.fillStyle=colors[st.c]; ctx.fillText(m, mx, my+1);
  }
  if(n.kind==='firm'){
    // a badge for each line's product (the business's own icon aside), around the top right
    const products = n.lines.map(line => GOODS[productOf(line)]).filter(good => good.icon !== n.emoji);
    products.forEach(function (good, i) {
      const angle = -Math.PI / 4 + i * 0.9;
      const bx = x + r * 1.1 * Math.cos(angle), by = y + r * 1.1 * Math.sin(angle) - r * 0.2, br = 9*K;
      goodBadge(bx, by, br, good.icon, n.quality, 11*K);
    });
  }
  ctx.globalAlpha = dimmed ? 0.3 : 1;
  const fs = small ? 11 : 14;
  let sub = '', warn = '';
  if(n.kind==='firm'){
    if(closed) sub='closed';
    else {
      const prices = n.lines.map(line => `${priceStr(line.price)} a ${GOODS[productOf(line)].unit}`).join(', ');
      sub = `${staffOf(S,n).length} staff, ${n.quality?qualityLabel(n.quality)+' ':''}${prices}`;
      const idle = n.lines.filter(line => !staffOf(S,line).length);
      const short = n.lines.find(line => line.limitBy && !['labour','outputCap'].includes(line.limitBy));
      if(idle.length===n.lines.length) warn='no staff: can’t make anything';
      else if(idle.length) warn = idle.map(line => `no ${plural(roleName(line))}`).join(', ');
      else if(short) warn = `short of ${short.limitBy}`; }
  }
  if(n.kind==='residence'){ sub = `${qualityLabel(n.quality)}, ${Math.round(n.condition*100)}%` + (n.tenure==='own'?'':`, ${priceStr(n.price)} a night`); if(n.quality==='poor') warn='run down'; }
  const ly = y + (n.kind==='residence' && n.cap>1 ? 30*K + 7 : r + (n.kind==='firm' ? 7 : 4));
  if(!(n.kind==='residence' && n.tenure==='own')) label(n.name, x, ly, fs, colors.text); else { label(sub, x, ly, fs-2, n.quality==='poor'?colors.bad:colors.muted); sub=''; warn=''; }
  let l2 = ly + fs;
  if(sub){ label(sub, x, l2, fs-2, closed?colors.bad:colors.muted); l2 += fs-2; }
  if(warn) label(warn, x, l2, fs-2, colors.bad);
  ctx.globalAlpha = 1;
}
function drawHousehold(h, dimmed){
  const {x,y} = pos(h), r = radius(h);
  ctx.globalAlpha = dimmed ? 0.3 : 1;
  const t = h.wb ?? 1, ring = t>=0.8 ? colors.good : t>=0.6 ? colors.warn : colors.bad;
  ctx.strokeStyle = ring; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.arc(x,y,r+2.6,0,7); ctx.stroke();
  ctx.fillStyle = h.job ? colors.ink : colors.panel;
  ctx.strokeStyle = h.job ? colors.ink : colors.bad; ctx.lineWidth = h===selected ? 3 : 1.6;
  ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill(); ctx.stroke();
  ctx.globalAlpha = 1;
}

// ---------- interaction ----------
function nodeAt(mx,my){
  let best=null, bd=1e9;
  for(const n of S.nodes){ if(!visible(n)) continue; const p=pos(n), r=radius(n)+(n.kind==='household'?6:8), d=Math.hypot(p.x-mx,p.y-my); if(d<r && d<bd){ bd=d; best=n; } }
  return best;
}
canvas.addEventListener('click', ev=>{ const r=canvas.getBoundingClientRect(); select(nodeAt(ev.clientX-r.left, ev.clientY-r.top)); });
canvas.addEventListener('mousemove', ev=>{ const r=canvas.getBoundingClientRect(); canvas.style.cursor = nodeAt(ev.clientX-r.left, ev.clientY-r.top)?'pointer':'default'; });
function select(n){ selected = n && n.business ? n.business : n; renderInspector(); syncPicker(); }

// ---------- inspector ----------
// Every view has the same shape: name → one subtitle line → key numbers → one status sentence → details → recent decisions.
// A business adds its money, then a block per production line: the recipe drawn, with today's output and what limits it.
const money = v => (v<0?'−$':'$') + Math.abs(v).toLocaleString('en-US',{maximumFractionDigits:0});
const smoney = v => `<span style="color:var(--${v<0?'bad':'good'})">${v<0?'−':'+'}$${Math.abs(v).toLocaleString('en-US',{maximumFractionDigits:0})}</span>`;
const nameOf = id => { const n=S.byId[id]; return n ? n.name : id; };
const link = id => id==='world' ? '🌍 outside' : `<button class="lnk" data-id="${id}">${nameOf(id)}</button>`;
const pc = x => Math.round(x*100)+'%';
const n1 = x => x>=10 ? Math.round(x).toString() : x>=1 ? (Math.round(x*10)/10).toString() : x>=0.1 ? (Math.round(x*100)/100).toString() : (+x.toPrecision(2)).toString();
// a recipe quantity, with the fractions recipes use written as fractions: 1½, ¾
const FRAC={0.25:'¼',0.5:'½',0.75:'¾'};
const qty = x => { const w=Math.floor(x+1e-9), f=Math.round((x-w)*100)/100; return FRAC[f] ? (w?w:'')+FRAC[f] : n1(x); };
const plural = w => /(x|s|ch|sh)$/.test(w) ? w+'es' : w+'s';
const unitsOf = (x,g) => `${n1(x)} ${n1(x)==='1' ? GOODS[g].unit : plural(GOODS[g].unit)}`;
const per = g => `a ${GOODS[g].unit}`;
const gi = k => GOODS[k].icon;
const off100 = x => Math.round((x??1)*100)!==100;
// qualities: a chip with the quality's mark (Good+), and an icon with the mark as a superscript, matching the map
const qualityMarkOf = t => (t && QUALITIES.find(x=>x.key===t)?.mark) || '';
const qualityName = t => t ? qualityLabel(t)+qualityMarkOf(t) : '';
const QUALITY_TOKEN = { poor:'bad', standard:'line', good:'good', enhanced:'best' };
const tchip = t => t ? `<span class="q" style="--qc:var(--${QUALITY_TOKEN[t]||'line'})">${qualityName(t)}</span>` : '';
const gicon = (g,t) => `<span class="gi">${gi(g)}${qualityMarkOf(t)?`<sup>${qualityMarkOf(t)}</sup>`:''}</span>`;
const goodName = (g,t) => (t?qualityName(t)+' ':'')+GOODS[g].label.toLowerCase();
// one unit, said naturally: "1 Good+ meal", "1 crate of Standard produce", "1 unit of power"
const oneUnit = (g,t) => ['unit','piece','crate','box','sack','barrel'].includes(GOODS[g].unit) ? `1 ${GOODS[g].unit} of ${goodName(g,t)}` : `1 ${t?qualityName(t)+' ':''}${GOODS[g].unit}`;

const flowSum = (E, test) => { let t=0; for(const k in E){ const [c,id]=k.split('|'); if(test(c,id)) t+=E[k]; } return t; };
const payees = (E, cat) => Object.entries(E).filter(([k,v])=>k.startsWith(cat+'|') && v>0.02).sort((a,b)=>b[1]-a[1]).map(([k])=>k.split('|')[1]);

function tiles(list){ return `<div class="tiles">${list.filter(Boolean).map(([big,small,tone])=>`<div class="tile${tone?' '+tone:''}"><b>${big}</b><span>${small}</span></div>`).join('')}</div>`; }
const statusLine = (tone, text) => text ? `<p class="status" style="--tone:var(--${tone||'line'})">${text}</p>` : '';
const facts = lines => lines.filter(Boolean).map(l=>`<p class="facts">${l}</p>`).join('');
function bar(icon, label, v, note){
  if(v==null) return '';
  const c = v>=0.8?'var(--good)':v>=0.5?'var(--warn)':'var(--bad)';
  return `<div class="need"><span class="ni" aria-hidden="true">${icon}</span><span>${label}</span><span class="track"><span style="width:${Math.max(3,Math.min(1,v)*100)}%;background:${c}"></span></span><span class="v">${pc(v)}</span>${note?`<small>${note}</small>`:''}</div>`;
}

// recent decisions; runs of price changes fold into one line; older ones sit behind "Earlier" (kept open across redraws)
let openDec = false;
/**
 * A node's recent decisions as a list. A run of price changes for the same unit (a business with several lines logs
 * each line's prices) folds into one line; older decisions sit behind "Earlier" (kept open across redraws).
 *
 * @param {object} node - any node with a decision log
 * @param {number} [show=3] - how many rows to show before "Earlier"
 * @returns {string} the HTML, or '' with no decisions
 */
function decisionList(node, show = 3){
  const decisions = node.decisions || [];
  if (!decisions.length) return '';
  const rows = [];
  for (const decision of decisions) {
    const priceChange = decision.text.match(/price to \$([\d.]+) a (\w+)/);
    const previous = rows[rows.length - 1];
    if (priceChange && previous && previous.price && previous.unit === priceChange[2]) {
      previous.from = priceChange[1];
      previous.first = decision.day;
      previous.count++;
      continue;
    }
    if (priceChange) rows.push({ day: decision.day, first: decision.day, price: priceChange[1], unit: priceChange[2], from: null, count: 1, text: decision.text });
    else rows.push({ day: decision.day, first: decision.day, text: decision.text });
  }
  /**
   * One row of the list.
   *
   * @param {object} row - a decision, or a folded run of price changes
   * @returns {string} the HTML
   */
  function item(row) {
    const days = row.first === row.day ? row.day : `${row.first}–${row.day}`;
    let text = row.text.replace(/: (charging|raising|lowering)[^:]*cost plus (its )?markup$/i, '');
    if (row.price && row.count > 1) text = `Price $${row.from} → $${row.price} a ${row.unit} (${row.count} changes)`;
    return `<li><span class="d">Day ${days}</span> ${text}</li>`;
  }
  const top = rows.slice(0, show);
  const rest = rows.slice(show);
  const earlier = rest.length ? `<details class="earlier"${openDec ? ' open' : ''}><summary>Earlier</summary><ul class="dec">${rest.map(item).join('')}</ul></details>` : '';
  return `<ul class="dec">${top.map(item).join('')}</ul>` + earlier;
}

// ---- businesses ----
// A business view: a header (name, kind, quality, owner, age, status), its money (cash, yesterday's ledger by line for the whole
// business, dividends), one block per production line (its recipe drawn, capacity, supply and demand, workers, price and
// ledger), then the decision log.
const isSoldOut = n => n.unmetEMA > SETTINGS.pricing.soldOutAbove*Math.max(1,n.capEMA||0);

/**
 * The name of the role a production line hires, in lower case for a sentence: 'barista', 'shop assistant'.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the role's name
 */
function roleName(line) {
  return ROLES[line.profile.role].label.toLowerCase();
}

/**
 * The role a production line hires, as a heading: plural, with its field of work and the education it needs, e.g.
 * 'Chefs · culinary · no qualifications'.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the heading, as HTML
 */
function roleTitle(line) {
  const role = ROLES[line.profile.role];
  return `${plural(role.label)} <small class="muted">· ${role.type} · ${educationLabel(role.education)}</small>`;
}

/**
 * The one thing that held a production line's output back today, in a few words.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} e.g. 'limit: customers', or '' if nothing did
 */
function limitPhrase(line){
  const staffCount = staffOf(S, line).length;
  if (line.kind === 'firm' && !staffCount) return 'limit: no staff';
  if (line.kind === 'firm' && !isExporter(line) && isFinite(line.capT) && (line.made || 0) < 0.97 * line.capT) return 'limit: customers';
  const limit = line.limitBy;
  if (limit === 'outputCap') return `limit: output cap (${n1(line.profile.maxOutput)} a day)`;
  if (limit === 'labour') return `limit: staff (${staffCount})`;
  if (limit && LOCAL_MATERIALS[limit]) return `limit: ${GOODS[limit].label.toLowerCase()} supply`;
  if (limit && GOODS[limit]) return `limit: ${GOODS[limit].label.toLowerCase()} (${pc(isUtilityGood(limit) ? S.avail[limit] : 1)} arrives)`;
  return '';
}

/**
 * The business's status sentence: closed and why, or what it makes or loses a day, and, in debt, its chance of closing.
 *
 * @param {Business} business - the business
 * @returns {Array<string>} [tone, text]: tone is 'good' or 'bad'
 */
function businessStatus(business) {
  if (!business.open) {
    const closed = business.decisions.find(decision => /^Closed/.test(decision.text)) || {};
    const when = closed.day ? `Day ${closed.day}: ` : '';
    return ['bad', `${when}${closed.text || 'Closed'}.`];
  }
  let tone = 'good';
  let text = `Making ${money(business.profitEMA)} a day`;
  if (business.profitEMA < 0) {
    tone = 'bad';
    text = `Losing ${money(-business.profitEMA)} a day`;
  }
  if (business.cash < 0) {
    tone = 'bad';
    text += `; ${money(-business.cash)} in debt, so a ${pcs(closingChance(business))} chance a day of closing`;
  }
  const idle = business.lines.filter(line => !staffOf(S, line).length);
  if (idle.length === business.lines.length) {
    tone = 'bad';
    text += '. No staff, so it makes nothing';
  }
  return [tone, text + '.'];
}

/**
 * A production line's status sentence: idle, hiring, not exporting, not hiring and why, or what its price is doing. For a
 * business with several lines it starts with what the line makes or loses a day.
 *
 * @param {ProductionLine} line - the production line
 * @returns {Array<string>} [tone, text]: tone is 'good' or 'bad'
 */
function lineStatus(line) {
  const staffCount = staffOf(S, line).length;
  const roles = plural(roleName(line));
  if (line.paused) {
    return ['bad', `Paused: it let its last ${roleName(line)} go while losing money. It reopens when one would pay for themselves.`];
  }
  if (!staffCount) {
    const most = affordableWage(S, line);
    const affordText = isFinite(most) ? `, and can afford up to ${money(most)}` : '';
    return ['bad', `Idle: no ${roles}. Offers ${money(line.wage)} a day${affordText}; it keeps the job open.`];
  }
  let tone = line.profitEMA < 0 ? 'bad' : 'good';
  let profitText = '';
  if (line.business.lines.length > 1) {
    profitText = line.profitEMA < 0 ? `Losing ${money(-line.profitEMA)} a day.` : `Making ${money(line.profitEMA)} a day.`;
  }
  let action = '';
  const someoneFree = households(S).some(household => !household.job) || freeHomes(S).length;
  const wages = SETTINGS.wages;
  if (line.wanted > staffCount) {
    const open = line.wanted - staffCount;
    if (someoneFree) {
      const unfilled = line.vacantDays >= wages.raiseAfterVacantDays ? ` (unfilled ${line.vacantDays} days; the offer rises ${pcs(wages.raiseStep)} every ${wages.raiseAfterVacantDays} days nobody takes it)` : '';
      action = `Hiring ${open} at ${money(line.wage)} a day${unfilled}.`;
    } else {
      action = `Wants ${open} more ${open > 1 ? roles : roleName(line)}, but no one is free.`;
    }
  } else if (isExporter(line) && line.exportPays === false) {
    action = `Not exporting: the outside pays ${priceStr(exportPrice(S, productOf(line), line.quality))}, less than a unit's inputs (${priceStr(line.exportInputs || 0)}), so it makes only what the town buys.`;
  } else if (staffCount < maxWorkersOf(line) && isFinite(line.capT) && (line.made || 0) < 0.97 * line.capT && !isExporter(line)) {
    action = `Not hiring: customers buy ${n1(line.made || 0)} of the ${n1(line.capT)} it can make.`;
  } else if (staffCount < maxWorkersOf(line) && line.limitBy === 'labour' && !isSoldOut(line) && line.profitEMA < SETTINGS.hiring.profitShareOfWage * line.wage) {
    action = 'Not hiring yet: it would need to sell out or earn more.';
  } else if (!isExporter(line)) {
    const rivals = linesMaking(S, productOf(line)).filter(other => other.business !== line.business && other.quality === line.quality).length;
    if (isSoldOut(line)) action = `Sold out by about ${n1(line.unmetEMA)} a day, so raising its price.`;
    else if (line.util != null && line.util < SETTINGS.pricing.underUsedBelow && rivals) action = `Only ${pc(line.util)} busy, so cutting its price.`;
    else if (line.target && Math.abs(line.price / line.target - 1) > 0.01) action = 'Moving its price towards cost + markup.';
  }
  return [tone, `${profitText} ${action}`.trim()];
}

const inputPriceUI = g => isUtilityGood(g) ? S.svcPrice[g] : importPrice(S,g);
const face = wb => wb>=0.85?'😀':wb>=0.75?'🙂':wb>=0.6?'😐':'🙁';
const NEW_DAYS = 30;

/**
 * Arrows from each input box to the efficiency gauge, as an SVG.
 *
 * @param {number} inputCount - how many input boxes there are
 * @returns {string} the SVG
 */
function flowArrows(inputCount){
  const height = inputCount * 34;
  const width = 30;
  const middle = height / 2;
  const curves = [...Array(inputCount)].map(function (unused, i) {
    const y = 17 + i * 34;
    return `<path d="M2 ${y} C ${width * 0.6} ${y}, ${width * 0.4} ${middle}, ${width - 4} ${middle}" />`;
  }).join('');
  return `<svg class="fa" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4">${curves}</g><path d="M${width - 7} ${middle - 4} L${width - 1} ${middle} L${width - 7} ${middle + 4}" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}

/**
 * A ring gauge: a full ring is 100%.
 *
 * @param {number} value - the share shown, 1 = 100%
 * @param {string} label - the word under the number
 * @param {string} title - the tooltip
 * @param {function(number): string} toneOf - the ring's colour for a value
 * @returns {string} the HTML
 */
function ringGauge(value, label, title, toneOf){
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, value));
  return `<div class="gauge" title="${title}"><svg viewBox="0 0 54 54" aria-hidden="true"><circle cx="27" cy="27" r="${radius}" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="27" cy="27" r="${radius}" fill="none" stroke="${toneOf(value)}" stroke-width="5" stroke-dasharray="${filled * circumference} ${circumference}" transform="rotate(-90 27 27)" stroke-linecap="round"/></svg><b>${pc(value)}</b><small>${label}</small></div>`;
}

/**
 * The efficiency gauge: green from 80%, amber from 60%, red below.
 *
 * @param {number} efficiency - staff wellbeing × input quality factor
 * @returns {string} the HTML
 */
function effGauge(efficiency) {
  const title = 'Efficiency: every input and worker-day a unit takes is divided by this. It is staff wellbeing × the input quality factor.';
  return ringGauge(efficiency, 'efficiency', title, value => value >= 0.8 ? 'var(--good)' : value >= 0.6 ? 'var(--warn)' : 'var(--bad)');
}

/**
 * What makes up a line's efficiency, drawn: its staff's wellbeing (their faces) × the quality of the material it uses
 * against the quality its recipe expects (the worst ingredient counts).
 *
 * @param {ProductionLine} line - the production line
 * @param {object} recipe - its per-unit recipe
 * @returns {string} the HTML
 */
function effBreakdown(line, recipe){
  const staff = staffOf(S, line);
  const speed = line.speed ?? 1;
  const material = materialOf(recipe);
  const parts = [];
  const faces = staff.length ? staff.map(worker => face(worker.wb)).join('') : '👷';
  parts.push(`<span class="ef" title="Staff wellbeing: each worker gets that share of a worker-day done">${faces} <b>${pc(speed)}</b></span>`);
  if (material) {
    // each ingredient: the quality it mostly got → the quality it expects, and its factor; with several, the worst counts
    const factors = line.ingredientFactors || [];
    const items = recipe.ingredients.filter(ingredient => ingredient.good === material).map(function (ingredient) {
      const reservations = (line.from || []).filter(reservation => reservation.ingredient === ingredient.quality);
      const mostlyFrom = reservations.sort((a, b) => b.amount - a.amount)[0];
      const factor = (factors.find(entry => entry.quality === ingredient.quality) || {}).y;
      return { ingredient, got: mostlyFrom ? mostlyFrom.quality : null, factor };
    }).filter(item => item.got);
    let worst = null;
    if (items.length > 1) worst = items.reduce((lowest, item) => item.factor < lowest.factor ? item : lowest);
    const materialName = GOODS[material].label.toLowerCase();
    /**
     * One ingredient's chip: what it got → what it expects, and its factor.
     *
     * @param {object} item - the ingredient, the quality it got and its factor
     * @returns {string} the HTML
     */
    function chip(item) {
      const expected = item.ingredient.quality;
      const differs = item.got !== expected;
      const title = `${qualityName(expected)} ${materialName}: uses ${qualityName(item.got)}${differs ? `, the recipe expects ${qualityName(expected)}` : ''}${worst === item ? ' · the worst ingredient, so it sets the factor' : ''}`;
      return `<span class="ef${worst === item ? ' worst' : ''}" title="${title}">${gi(material)} ${tchip(item.got)}${differs ? `<span class="muted">→</span>${tchip(expected)}` : ''} <b>${pc(item.factor)}</b></span>`;
    }
    if (items.length === 1) parts.push(chip(items[0]));
    else if (items.length > 1) parts.push(`<span class="efl">worst of ${items.map(chip).join(' ')}</span>`);
  }
  return `<div class="effk">${parts.join('<span class="x">×</span>')}<span class="x">=</span><b class="eftot">${pc(line.eff ?? speed)}</b></div>`;
}

/**
 * A line's recipe, drawn: a box for each input (the total used today, filled to the share of what it needed that
 * arrived; a material gets one box per ingredient) → the efficiency gauge → the output box (made today); then what makes
 * up efficiency, any shortage, and the capacity bar.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function recipeFlow(line){
  const recipe = recipeOf(line);
  const product = productOf(line);
  const made = line.made || 0;
  const shortages = [];
  const inputs = Object.keys(recipe.inputs).flatMap(function (good) {
    if (LOCAL_MATERIALS[good]) return recipe.ingredients.filter(ingredient => ingredient.good === good).map(ingredient => ({ good, ingredient }));
    return [{ good, ingredient: null }];
  });
  const boxes = inputs.map(function ({ good, ingredient }) {
    const perUnit = (ingredient ? ingredient.amount : recipe.inputs[good]) * (line.inputScale ?? 1);
    const quality = ingredient ? ingredient.quality : null;
    const { share } = inputSupply(line, recipe, good, ingredient);
    const short = share < 0.995;
    const label = ingredient ? `${qualityName(quality)} ${GOODS[good].label.toLowerCase()}` : GOODS[good].label.toLowerCase();
    if (short) shortages.push(`${gicon(good, quality)} ${pc(share)}`);
    const unitWord = GOODS[good].unit === 'unit' ? '' : plural(GOODS[good].unit);
    return `<div class="ib${short ? ' short' : ''}" title="${unitsOf(perUnit, good)} of ${label} per ${GOODS[product].unit} × ${n1(made)} made · ${pc(share)} of what it needs arrives"><span class="ibf" style="width:${share * 100}%"></span>${gicon(good, quality)}<b>${n1(perUnit * made)}</b><small>${unitWord}</small></div>`;
  }).join('');
  const qualityChip = line.quality ? `<span class="otc">${tchip(line.quality)}</span>` : '';
  const shortText = shortages.length ? `<p class="shortwhy">⚠️ Not enough supply: ${shortages.join(' · ')} of what it needs arrived</p>` : '';
  return `<div class="flow"><div class="ins">${boxes}</div>${flowArrows(inputs.length)}${effGauge(line.eff ?? 1)}<span class="fa1">→</span>
    <div class="ob" title="Made today"><span class="ot">×${n1(made)} ${gi(product)}</span>${qualityChip}<small>made today</small></div></div>
    ${effBreakdown(line, recipe)}
    ${shortText}
    ${capacityBar(line)}`;
}

/**
 * How much of an input's demand is met today (for a material, one ingredient of it), and why not.
 *
 * @param {ProductionLine} line - the production line
 * @param {object} recipe - its per-unit recipe
 * @param {string} good - the input
 * @param {object|null} [ingredient] - for a material, the ingredient (its quality and amount)
 * @returns {{share: number, why: string}} the share that arrived (1 = all), and why it fell short
 */
function inputSupply(line, recipe, good, ingredient){
  if (LOCAL_MATERIALS[good]) {
    const record = (line.inputs || {})[good];
    let ingredientRecord = null;
    if (record && record.ingredients && ingredient) ingredientRecord = record.ingredients.find(entry => entry.quality === ingredient.quality);
    const wanted = ingredientRecord ? ingredientRecord.wanted : (line.capPlan || 0) * recipe.inputs[good] / (line.eff || 1);
    const got = ingredientRecord ? ingredientRecord.got : (record ? record.got : 0);
    const share = wanted > 1e-9 && record ? Math.min(1, got / wanted) : 1;
    const why = linesMaking(S, good).length ? 'Its local suppliers are sold out.' : 'No one in town makes it.';
    return { share, why };
  }
  if (isUtilityGood(good)) {
    const share = isUtility(line) ? (S.availU[good] ?? 1) : S.avail[good];
    const suppliers = linesMaking(S, good);
    const canMake = suppliers.reduce((total, supplier) => total + (isFinite(supplier.capT) ? supplier.capT : 0), 0);
    const limit = suppliers.map(supplier => supplier.limitBy).filter(Boolean)[0];
    let limitText = '';
    if (limit) {
      let limitName = limit;
      if (limit === 'labour') limitName = 'staff';
      else if (limit === 'outputCap') limitName = 'output cap';
      else if (GOODS[limit]) limitName = GOODS[limit].label.toLowerCase();
      limitText = ` (limit: ${limitName})`;
    }
    let why;
    if (!suppliers.length) why = `No one in town supplies ${GOODS[good].label.toLowerCase()}${isLocalOnly(good) ? ', and it can’t be imported' : ''}.`;
    else why = `The town wants ${n1(S.svcDemand[good] || 0)} a day; ${suppliers.map(supplier => link(supplier.id)).join(' and ')} can make ${n1(canMake)}${limitText}${isLocalOnly(good) ? '' : ', and imports fill the rest'}.`;
    return { share, why };
  }
  return { share: 1, why: '' };
}

/**
 * The capacity bar: what the line made today, what it could make today (its staff × efficiency, as far as its inputs
 * arrived, up to its output cap) and its output cap. Underneath, the chain from staff to what it made.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function capacityBar(line){
  const recipe = recipeOf(line);
  const staffCount = staffOf(S, line).length;
  const outputCap = line.profile.maxOutput;
  const made = line.made || 0;
  const canMakeToday = Math.min(outputCap, isFinite(line.capT) ? line.capT || 0 : made);
  const atFullEfficiency = recipe.labour > 0 ? Math.min(outputCap, staffCount / recipe.labour) : outputCap;
  const widthOf = units => Math.max(0, Math.min(100, units / outputCap * 100));
  // the chain from capacity to what it made: staff at 100% × efficiency × supply (the scarcest input) → could make;
  // customers may take less
  const efficiency = line.eff ?? 1;
  const scarcest = Object.keys(recipe.inputs).map(good => ({ good, ...inputSupply(line, recipe, good) })).sort((a, b) => a.share - b.share)[0];
  const supplyShare = scarcest ? Math.min(1, scarcest.share) : 1;
  const couldMake = Math.min(outputCap, atFullEfficiency * efficiency * supplyShare);
  const chips = [`<span class="ef" title="Its staff at 100% efficiency">👷 <b>${n1(atFullEfficiency)}</b></span>`];
  if (off100(efficiency)) chips.push(`<span class="ef" title="Efficiency: each unit takes 1/${pc(efficiency)} of its inputs and staff time">⚙️ <b>${pc(efficiency)}</b></span>`);
  if (supplyShare < 0.995) chips.push(`<span class="ef short" title="Only ${pc(supplyShare)} of the ${GOODS[scarcest.good].label.toLowerCase()} it needs arrives">${gi(scarcest.good)} <b>${pc(supplyShare)}</b></span>`);
  const customersCut = made < couldMake - 0.05;
  const result = customersCut
    ? `<span class="ef" title="What it could make today">${n1(couldMake)}</span><span class="x">→</span><span class="ef" title="Customers took only this much">🧍 <b>${n1(made)}</b></span>`
    : `<b class="eftot">${n1(made)}</b>`;
  const chain = `<div class="effk chain">${chips.join('<span class="x">×</span>')}<span class="x">=</span>${result}<span class="muted">made</span></div>`;
  return `<div class="cap"><div class="capbar" aria-hidden="true"><span class="now" style="width:${widthOf(canMakeToday)}%"></span><span class="made" style="width:${widthOf(made)}%"></span></div>
    <div class="capkey"><span><i class="sw made"></i><b>${n1(made)}</b> made</span><span><i class="sw now"></i><b>${n1(canMakeToday)}</b> can make today <small>(${staffCount} ${staffCount === 1 ? roleName(line) : plural(roleName(line))})</small></span><span><i class="sw max"></i><b>${n1(outputCap)}</b> output cap</span></div>
    ${staffCount ? chain : ''}</div>`;
}

// supply and demand today, drawn: units made (crossed out if wasted) against customers (filled if served, hollow if turned away)
const PERSON = on => `<svg class="pp${on?'':' away'}" viewBox="0 0 12 18" aria-hidden="true"><circle cx="6" cy="4" r="3"/><path d="M6 7 L6 12 M2 9.5 L10 9.5 M6 12 L2.5 17 M6 12 L9.5 17"/></svg>`;

/**
 * Supply and demand today, drawn: units made (crossed out if wasted) against customers (filled if served, hollow if
 * turned away); for a line that plans each morning, its plan and forecast.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function supplyDemand(line){
  const product = productOf(line);
  const made = line.made || 0;
  const sold = line.servedT || 0;
  const away = line.unmetT || 0;
  const waste = line.wasteT || 0;
  const biggest = Math.max(made, sold + away);
  const perIcon = [1, 2, 5, 10, 20, 50, 100].find(size => biggest / size <= 12) || 200;
  const icons = units => Math.round(units / perIcon);
  const unitIcons = [...Array(icons(made))].map((unused, i) => `<span class="ui${i >= icons(made) - icons(waste) ? ' waste' : ''}">${gi(product)}</span>`).join('') || '<span class="muted">—</span>';
  const people = [...Array(icons(sold))].map(() => PERSON(true)).join('') + [...Array(icons(away))].map(() => PERSON(false)).join('') || '<span class="muted">—</span>';
  let plan = '';
  if (line.plan != null && SHOP_GOODS.includes(product)) plan = `<p class="facts">Planned ${n1(line.plan)} this morning from a forecast of ${n1(line.demEMA)} customers · aims to cover demand on ${pc(line.cr)} of days (its margin)</p>`;
  const wasteText = waste > 0.05 ? ` · <span class="bad">${n1(waste)} wasted</span>` : '';
  const awayText = away > 0.05 ? ` · <span class="bad">${n1(away)} turned away</span>` : '';
  return `<h4 class="lh">Supply and demand <small class="muted">today${perIcon > 1 ? ` · each icon = ${perIcon}` : ''}</small></h4>
    <div class="sd"><div><div class="sdh">Supply</div><div class="icons">${unitIcons}</div><div class="sdb"><b>${n1(made)}</b> made${wasteText}</div></div>
    <div><div class="sdh">Demand</div><div class="icons">${people}</div><div class="sdb"><b>${n1(sold)}</b> served${awayText}</div></div></div>${plan}`;
}

/**
 * A line's workers: a slot for each job up to its crew cap (filled = staff, outline = an open job, red = a job it isn't
 * hiring for), named by the role ("Baristas"); a face per worker; and what each makes a day.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function staffBlock(line){
  const staff = staffOf(S, line);
  const crewCap = maxWorkersOf(line);
  const wanted = Math.max(line.wanted, staff.length);
  const slots = [...Array(crewCap)].map(function (unused, i) {
    let kind = 'closed';
    let title = 'not hiring for this job';
    if (i < staff.length) { kind = 'on'; title = 'filled'; }
    else if (i < wanted) { kind = 'open'; title = 'open: hiring'; }
    return `<span class="slot ${kind}" title="${title}"></span>`;
  }).join('');
  const rows = staff.map(function (worker) {
    const isNew = worker.jobSince != null && S.day - worker.jobSince <= NEW_DAYS;
    return `<li><span class="face" title="wellbeing ${pc(worker.wb)}">${face(worker.wb)}</span><span class="nm">${link(worker.id)}${isNew ? ' <span class="new">new</span>' : ''}</span><span class="muted">${money(line.wage)}/day · ${pc(worker.wb)} wellbeing</span></li>`;
  }).join('');
  const hiringRows = [...Array(Math.max(0, wanted - staff.length))].map(() => `<li class="hiring"><span class="face">🪧</span><span class="nm">Now hiring</span><span class="muted">${money(line.wage)}/day</span></li>`).join('');
  const recipe = recipeOf(line);
  const efficiency = line.eff ?? (staff.length ? staff.reduce((total, worker) => total + staffSpeed(worker.wb), 0) / staff.length : 1);
  const perWorker = recipe.labour > 0 ? efficiency / recipe.labour : 0;
  const product = productOf(line);
  let perWorkerText = '';
  if (staff.length && perWorker) perWorkerText = `<p class="facts">Each makes <b>${n1(perWorker)}</b> ${plural(GOODS[product].unit)} a day at ${pc(efficiency)} efficiency (${n1(1 / recipe.labour)} at 100%) · ${staff.length} × ${n1(perWorker)} = <b>${n1(Math.min(staff.length * perWorker, line.profile.maxOutput))}</b> a day</p>`;
  const list = (rows || hiringRows) ? `<ul class="wk">${rows}${hiringRows}</ul>` : '';
  const slotsTitle = `${staff.length} of ${crewCap} possible${wanted > staff.length ? `; hiring ${wanted - staff.length}` : ''}`;
  return `<div class="staff"><span class="lab">👷 ${roleTitle(line)}</span><span class="slots" title="${slotsTitle}">${slots}</span><b>${staff.length}/${crewCap}</b></div>${list}${perWorkerText}`;
}

/**
 * A line's price, with its trend over 30 days (and what exporting would bring, for an exporter).
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function priceLine(line){
  const product = productOf(line);
  const history = line.ph || [];
  const monthAgo = history.length > 1 ? history[0] : line.price;
  const change = line.price / monthAgo - 1;
  let arrow = '<span class="muted" title="steady over 30 days">→</span>';
  if (change >= 0.01) arrow = `<span class="up" title="+${pc(change)} over 30 days">⇧</span>`;
  else if (change <= -0.01) arrow = `<span class="dn" title="−${pc(-change)} over 30 days">⇩</span>`;
  const exportText = isExporter(line) ? ` <span class="muted">· exports at ${priceStr(exportPrice(S, product, line.quality))}</span>` : '';
  return `<div class="pline"><span class="lab">Price</span><b>${priceStr(line.price)}</b><span>/ ${gicon(product, line.quality)}</span>${arrow}${exportText}</div>`;
}

// the ledgers can show each row split into in-town and outside trade, with units @ the average price
let splitLedger=false;

/**
 * A line's ledger for yesterday, from the day's payments and shipments that name it: what it bought (units and $),
 * wages, what it sold (in town or exported), and net. With the split on, each row is split into in-town and outside
 * trade.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineLedger(line){
  const product = productOf(line);
  const moneyIn = {};
  const moneyOut = {};
  /**
   * Adds a payment to a side of the ledger, by category and by whether the other party is the outside world.
   *
   * @param {object} side - moneyIn or moneyOut
   * @param {string} category - what the money was for
   * @param {string} otherId - the other party's id
   * @param {number} amount - in $
   * @returns {void}
   */
  function addMoney(side, category, otherId, amount) {
    if (!side[category]) side[category] = { town: 0, world: 0 };
    side[category][otherId === 'world' ? 'world' : 'town'] += amount;
  }
  for (const transfer of S.transfers) {
    if (transfer.from === line.id) addMoney(moneyOut, transfer.cat, transfer.to, transfer.amt);
    if (transfer.to === line.id) addMoney(moneyIn, transfer.cat, transfer.from, transfer.amt);
  }
  const unitsIn = {};
  const unitsOut = { town: 0, world: 0 };
  for (const shipment of S.goods) {
    if (shipment.good === 'labour') continue;
    if (shipment.to === line.id) {
      if (!unitsIn[shipment.good]) unitsIn[shipment.good] = { town: 0, world: 0 };
      unitsIn[shipment.good][shipment.from === 'world' ? 'world' : 'town'] += shipment.units;
    }
    if (shipment.from === line.id && shipment.good === product) unitsOut[shipment.to === 'world' ? 'world' : 'town'] += shipment.units;
  }
  const total = entry => entry ? entry.town + entry.world : 0;
  /**
   * A split row: units @ the average price, and the money, for one side of trade.
   *
   * @param {number} units - units traded on this side
   * @param {number} amount - money, in $
   * @param {string} label - 'in town', 'from outside' or 'exported'
   * @returns {string} the row, or '' if there was nothing
   */
  function splitRow(units, amount, label) {
    if (!(units > 0.005 || amount > 0.005)) return '';
    return `<tr class="sub"><td></td><td>${n1(units)} @ ${priceStr(units > 0 ? amount / units : 0)} <span class="muted">${label}</span></td><td class="num">${money(amount)}</td></tr>`;
  }
  const rows = [];
  let spent = 0;
  for (const good of Object.keys(recipeOf(line).inputs)) {
    const units = unitsIn[good] || { town: 0, world: 0 };
    const paid = moneyOut[good] || { town: 0, world: 0 };
    if (total(paid) < 0.005 && !(total(units) > 0)) continue;
    spent += total(paid);
    rows.push(`<tr><td>${rows.length ? '' : 'bought'}</td><td>${gicon(good, null)} ${unitsOf(total(units), good)}</td><td class="num">−${money(total(paid))}</td></tr>`);
    if (splitLedger) {
      rows.push(splitRow(units.town, paid.town, 'in town'));
      rows.push(splitRow(units.world, paid.world, 'from outside'));
    }
  }
  const wages = total(moneyOut.wages);
  if (wages > 0) rows.push(`<tr><td>wages</td><td>👷 ${staffOf(S, line).length}</td><td class="num">−${money(wages)}</td></tr>`);
  const sales = moneyIn[product] || { town: 0, world: 0 };
  const wasteText = (line.wasteT || 0) > 0.05 ? ` <span class="bad">· ${n1(line.wasteT)} wasted</span>` : '';
  let splitText = '';
  if (!splitLedger && unitsOut.world > 0.05) splitText = ` <span class="muted">(${n1(unitsOut.town)} in town, ${n1(unitsOut.world)} exported)</span>`;
  rows.push(`<tr><td>sold</td><td>${gicon(product, line.quality)} ${unitsOf(total(unitsOut), product)}${wasteText}${splitText}</td><td class="num">+${money(total(sales))}</td></tr>`);
  if (splitLedger) {
    rows.push(splitRow(unitsOut.town, sales.town, 'in town'));
    rows.push(splitRow(unitsOut.world, sales.world, 'exported'));
  }
  const net = total(sales) - wages - spent;
  rows.push(`<tr class="net"><td>net</td><td></td><td class="num">${smoney(net)}</td></tr>`);
  // a one-line business has no separate business ledger: its owner's side goes here
  if (line.business.lines.length === 1) rows.push(...ownerRows(line.business, net));
  return `<h4 class="lh">Yesterday <button class="tgl" data-split aria-pressed="${splitLedger}">${splitLedger ? '▾' : '▸'} in town / outside</button></h4><table class="ledger">${rows.filter(Boolean).join('')}</table>`;
}

/**
 * What a business's owner took out and anyone paid in yesterday (dividends; investment or debts paid), from the
 * business's own flows. Production lines never pay or receive these, so they're not in any line's ledger.
 *
 * @param {Business} business - the business
 * @returns {{dividends: number, paidIn: number}} yesterday's amounts, in $
 */
function ownerMoneyYesterday(business) {
  const moneyIn = business.yIn || {};
  const moneyOut = business.yOut || {};
  return {
    dividends: flowSum(moneyOut, category => category === 'dividends'),
    paidIn: flowSum(moneyIn, category => !GOODS[category]),
  };
}

/**
 * Ledger rows for the owner's side of yesterday: dividends out, investment or debts paid in, and what was kept.
 *
 * @param {Business} business - the business
 * @param {number} beforeOwner - the business's net from its lines yesterday, in $
 * @returns {Array<string>} table rows
 */
function ownerRows(business, beforeOwner) {
  const { dividends, paidIn } = ownerMoneyYesterday(business);
  const rows = [];
  if (dividends < 0.005 && paidIn < 0.005) return rows;
  const owner = business.owner === 'world' ? '🌍 outside' : link(business.owner);
  if (dividends > 0.005) rows.push(`<tr><td>to the owner</td><td>${owner}</td><td class="num">−${money(dividends)}</td></tr>`);
  if (paidIn > 0.005) rows.push(`<tr><td>paid in</td><td class="muted">investment, debts</td><td class="num">+${money(paidIn)}</td></tr>`);
  rows.push(`<tr class="net"><td>kept</td><td></td><td class="num">${smoney(beforeOwner - dividends + paidIn)}</td></tr>`);
  return rows;
}

/**
 * A production line's net for yesterday: everything paid to it minus everything it paid.
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} in $
 */
function lineNetYesterday(line) {
  let net = 0;
  for (const transfer of S.transfers) {
    if (transfer.to === line.id) net += transfer.amt;
    if (transfer.from === line.id) net -= transfer.amt;
  }
  return net;
}

/**
 * The business's money: cash, profit and what goes to the owner (30-day averages). A business with several lines
 * also gets yesterday in one row per line plus the owner's side; the goods, wages and inputs are in each line's own
 * ledger. A one-line business shows just that line's ledger (with the owner's side added), so nothing is shown twice.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function moneyBlock(business) {
  const dividendsAverage = flowSum(business.outE, category => category === 'dividends');
  const cashTone = business.cash < 0 ? 'bad' : '';
  let html = `<h3>Money</h3>` + tiles([
    [money(business.cash), 'cash on hand', cashTone],
    [smoney(business.profitEMA), 'profit a day (30 days)'],
    [money(dividendsAverage), 'a day to the owner'],
  ]);
  if (business.lines.length === 1) return html;
  const rows = [];
  let fromLines = 0;
  for (const line of business.lines) {
    const net = lineNetYesterday(line);
    fromLines += net;
    rows.push(`<tr><td>${rows.length ? '' : 'lines'}</td><td>${gi(productOf(line))} ${line.profile.label}</td><td class="num">${smoney(net)}</td></tr>`);
  }
  rows.push(`<tr class="net"><td>net</td><td></td><td class="num">${smoney(fromLines)}</td></tr>`);
  rows.push(...ownerRows(business, fromLines));
  html += `<h4 class="lh">Yesterday</h4><table class="ledger">${rows.join('')}</table>`;
  return html;
}

/**
 * One production line's block: its name, role and product; its status; its recipe drawn (with capacity); supply and
 * demand; workers; price; and its ledger.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineBlock(line) {
  const product = productOf(line);
  const added = propertiesLabel(line.adds);
  const makes = `${added ? added + ' ' : ''}${GOODS[product].label.toLowerCase()}`;
  const [tone, text] = lineStatus(line);
  return `<section class="lineblock"><h3>${gi(product)} ${line.profile.label} <small class="muted">${makes} · crew cap ${maxWorkersOf(line)} · output cap ${n1(line.profile.maxOutput)} a day</small></h3>`
    + statusLine(tone, text) + recipeFlow(line) + supplyDemand(line) + staffBlock(line) + priceLine(line) + lineLedger(line)
    + `<p class="debug"><button data-dbg="addWorker" data-id="${line.id}">Debug: spawn a ${roleName(line)}</button></p></section>`;
}

/**
 * A business's view: header (name, kind, quality, owner, opened or age, status), its money, one block per production
 * line, and the decision log.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function renderBusiness(business){
  const entry = BUSINESS_TYPES[business.type];
  const owner = business.owner === 'world' ? '🌍 an outside company' : business.owner ? link(business.owner) : 'nobody';
  const openedDay = S.day - (business.age || 0);
  const opened = openedDay > 0 ? `opened on day ${openedDay}` : `open ${business.age || 0} days`;
  let html = `<h2><span class="em">${business.emoji}</span>${business.name} ${tchip(business.quality)}</h2>`;
  html += `<p class="sub">${entry.label} · owned by ${owner} · ${business.open ? opened : 'closed'} · opened with ${money(business.openingCost)}</p>`;
  const [tone, text] = businessStatus(business);
  html += statusLine(tone, text);
  if (!business.open) return html + `<h3>Log</h3>` + decisionList(business);
  html += moneyBlock(business);
  for (const line of business.lines) html += lineBlock(line);
  html += `<h3>Log</h3>` + decisionList(business);
  return html + `<p class="debug"><button data-dbg="close" data-id="${business.id}">Debug: force close</button></p>`;
}

// the recipe for one batch (as written in the config: usually a worker's day), as actually made: quantity × price = cost on
// every row, so the card adds up; the footer gives the cost of one unit
function recipeCard(n){
  const R=recipeOf(n), out=productOf(n), c=n.cost||{parts:{},total:0}, rows=[], home=n.kind==='residence', exporter=n.kind==='firm'&&isExporter(n);
  const k=home?1:(R.batch?R.batch.output:1);
  const row=(icon,q,src,cost)=>rows.push(`<tr><td>${icon} ${q}</td><td>${src}</td><td class="num">${priceStr((cost||0)*k)}</td></tr>`);
  if(home){
    row(gi('parts'), unitsOf(R.inputs.parts,'parts'), `upkeep for a ${qualityName(n.built)} home · ${priceStr(importPrice(S,'parts'))}`, c.parts.parts);
  } else {
    const st=staffOf(S,n).length;
    row(gi('labour'), unitsOf((n.wdpu??R.labour/(n.eff||1))*k,'labour'), `staff · ${priceStr(n.wage)}${(n.wdpu??0)>R.labour/(n.eff||1)*1.02?' · part idle':''}`, c.parts.labour);
    for(const g in R.inputs){
      const q=R.inputs[g]*(n.inputScale??1), cost=c.parts[g]||0;
      let src;
      if(LOCAL_MATERIALS[g]){ const fr=n.from||[]; src = fr.length ? fr.map(s=>`${s.id==='world'?'🌍 outside':link(s.id)}`).join(' + ')+` · ${priceStr(q>0?cost/q:0)}` : `<span style="color:var(--bad)">none today</span>`; }
      else { const ids=payees(n.outE,g); src=(ids.length?ids.slice(0,2).map(link).join(' + '):(isUtilityGood(g)?'town':'🌍 outside'))+` · ${priceStr(q>0?cost/q:inputPriceUI(g))}`; }
      const quality = LOCAL_MATERIALS[g] && (n.from||[])[0] ? n.from[0].quality : null;
      row(gicon(g,quality), unitsOf(q*k,g), src, cost);
    }
  }
  let foot;
  if(exporter){ const wp=exportPrice(S,out,n.quality); foot=`Cost ${priceStr(c.total)} · price in town ${priceStr(n.price)} · exports the rest at ${priceStr(wp)} (${wp>=c.total?'':'−'}${priceStr(Math.abs(wp-c.total))} ${per(out)} ${wp>=c.total?'margin':'loss'})`; }
  else foot=`Cost ${priceStr(c.total)} · price ${priceStr(n.price)} (${pc(n.price/c.total-1)} over cost)`+(n.target&&Math.abs(n.price/n.target-1)>0.01?` · target ${priceStr(n.target)}`:'');
  const notes=[];
  if(!home && off100(n.eff)) notes.push(`Efficiency ${pc(n.eff)}: every input and worker-day ÷ ${pc(n.eff)}.`);
  const today = home ? `Today: ${n1(n.servedT||0)} of ${n.cap} nights sold`
    : `Today: made ${n1(n.made||0)}${isFinite(n.capT)?` of ${n1(n.capT||0)}`:''}${limitPhrase(n)?` · ${limitPhrase(n)}`:''}`;
  const head = k===1 ? oneUnit(out,n.quality) : `${unitsOf(k,out)} of ${goodName(out,n.quality)}`;
  if(k>1) foot=`${priceStr(c.total*k)} for ${k} · `+foot.replace(/^Cost /,'cost ').replace(/^cost (\S+)/,`cost $1 ${per(out)}`);
  return `<table class="card"><tr><td colspan="3" class="ct">${head} ${gicon(out,n.quality)}</td></tr>${rows.join('')}
    <tr class="ft"><td colspan="3">${foot}</td></tr>${notes.map(t=>`<tr class="ft note"><td colspan="3">${t}</td></tr>`).join('')}<tr class="ft"><td colspan="3">${today}</td></tr></table>`;
}
// ---- households ----
// where a household's money goes, over 30 days: one bar, a segment per kind of spending (and what's left over, saved)
const SPEND_KINDS=[['rent','🏠','var(--c-rent)',c=>c==='shelter'],['shopping','🍲','var(--c-spend)',c=>SHOP_GOODS.includes(c)],['bills','⚡','var(--c-fees)',c=>isUtilityGood(c)],
  ['upkeep','🔧','var(--c-supplies)',c=>c==='parts'||c==='repairs'||c==='construction'],['invested','🏗️','var(--c-dividends)',c=>c==='investment'||c==='debts paid']];
function moneyBar(n){
  const earn=flowSum(n.inE,c=>['wages','dividends','shelter'].includes(c)), parts=SPEND_KINDS.map(([k,ic,col,t])=>({k,ic,col,v:flowSum(n.outE,t)})), spent=parts.reduce((a,p)=>a+p.v,0);
  const saved=Math.max(0,earn-spent), total=Math.max(earn,spent,1e-9), segs=[...parts.filter(p=>p.v>0.05),...(saved>0.05?[{k:'saved',ic:'🏦',col:'var(--good)',v:saved}]:[])];
  return `<h3>Where the money goes <small class="muted">30-day average, a day</small></h3>
    <div class="mbar">${segs.map(p=>`<span style="width:${p.v/total*100}%;background:${p.col}" title="${p.k}: ${money(p.v)} a day"></span>`).join('')}</div>
    <div class="capkey">${segs.map(p=>`<span>${p.ic} <b>${money(p.v)}</b> ${p.k}</span>`).join('')}</div>
    <p class="facts">Earns ${money(earn)} a day${flowSum(n.inE,c=>c==='dividends'||c==='shelter')>=0.5?` (wage ${money(flowSum(n.inE,c=>c==='wages'))}, profits and rent ${money(flowSum(n.inE,c=>c==='dividends'||c==='shelter'))})`:''}${spent>earn+0.5?` · spending ${money(spent-earn)} a day more than it earns`:''}</p>`;
}
// today, line by line: money in and out with who and how many units
function householdLedger(n){
  const yi=n.yIn||{}, yo=n.yOut||{}, units={}, src={};
  for(const x of S.goods){ if(x.to===n.id && x.good!=='labour'){ const k=x.good+'|'+x.from; units[k]=(units[k]||0)+x.units; } }
  const by=(E,cat)=>Object.entries(E).filter(([k,v])=>k.startsWith(cat+'|')&&v>0.005).map(([k,v])=>[k.split('|')[1],v]);
  const who=id=>id==='world'?'🌍 outside':link(id), rows=[];
  const inRow=(label,cat,icon)=>{ for(const [id,v] of by(yi,cat)) rows.push(`<tr><td>${label}</td><td>${icon} ${who(id)}</td><td class="num" style="color:var(--good)">+${money(v)}</td></tr>`); };
  inRow('wage','wages','👷'); inRow('profits','dividends','💼');
  { const t=by(yi,'shelter'); if(t.length) rows.push(`<tr><td>rent in</td><td>🏠 ${t.length} tenant${t.length>1?'s':''}</td><td class="num" style="color:var(--good)">+${money(t.reduce((a,[,v])=>a+v,0))}</td></tr>`); }
  const outRow=(label,cat,icon)=>{ for(const [id,v] of by(yo,cat)){ const u=units[cat+'|'+id]??(cat==='shelter'?units[cat+'|'+S.byId[n.home]?.id]:null); rows.push(`<tr><td>${label}</td><td>${icon}${u!=null&&GOODS[cat]?` ${unitsOf(u,cat)}`:''} ${who(id)}</td><td class="num">−${money(v)}</td></tr>`); } };
  outRow('rent','shelter',gi('shelter')); for(const g of SHOP_GOODS) outRow('shopping',g,gi(g));
  for(const s of UTILITIES) outRow('bills',s,gi(s));
  outRow('upkeep','parts',gi('parts')); outRow('repairs','repairs','🛠️'); outRow('built','construction','🏗️'); outRow('invested','investment','💼'); outRow('debts','debts paid','🧾');
  const toBank=flowSum(yo,c=>c==='savings'), fromBank=flowSum(yi,c=>c==='savings withdrawn');
  if(toBank>0.005) rows.push(`<tr><td>saved</td><td>🏦 to the bank</td><td class="num">−${money(toBank)}</td></tr>`);
  if(fromBank>0.005) rows.push(`<tr><td>savings</td><td>🏦 from the bank</td><td class="num" style="color:var(--good)">+${money(fromBank)}</td></tr>`);
  const net=sum(yi)-sum(yo);
  // collapse repeated labels
  let last=''; const out=rows.map(r=>{ const m=r.match(/^<tr><td>([^<]*)<\/td>/); const l=m?m[1]:''; const rr=l===last?r.replace(`<td>${l}</td>`,'<td></td>'):r; last=l; return rr; });
  return `<h3>Today</h3><table class="ledger">${out.join('')}<tr class="net"><td>net</td><td></td><td class="num">${smoney(net)}</td></tr></table>`;
}
// what the household shops for, need by need (needs.jsonc): amount, ✓/✗ and why not; then the wants not yet
// possible, and what they wait for. Hovering a need's name says how its amount is worked out.
function wantsBlock(n){
  const fd=n.shopping; if(!fd||!fd.wants) return '';
  const fmt=(w,v)=>w.per==='week'||v<1?`${n1(w.per==='week'?v:v*7)} a week`:`${n1(v)} a day`;   // under one a day reads better per week
  const rows=fd.wants.filter(w=>w.on&&w.amount>1e-6).map(w=>{
    const ok=w.n>=w.amount*0.95, part=!ok&&w.n>1e-3, W=NEED_BY_KEY[w.key];
    const qual = w.n>1e-3 && w.quality<0.995 ? ` · ${pc(w.quality)} quality` : '';
    const since = W.unlock && w.unlocked!=null && w.unlocked>0 ? ` · since day ${w.unlocked}` : '';
    const grow = W.unlock && w.strength<0.999 ? ` · ${pc(w.strength)} strength (grows as they try it)` : '';
    return `<tr><td title="${countsInWords(W)} · ${amountInWords(W)}">${W.icon||''} ${w.label}</td><td>${fmt(w,w.amount)}</td><td class="${ok?'ok':part?'':'no'}">${ok?'✓':part?`½ ${fmt(w,w.n)}`:'✗'}</td><td class="muted">${w.why||''}${qual}${since}${grow}</td></tr>`; }).join('');
  const later=fd.wants.filter(w=>!w.on && NEED_BY_KEY[w.key].unlock).map(w=>{ const u=NEED_BY_KEY[w.key].unlock, days=u.afterDays-(S.day-n.since);
    return `${w.label} (${[days>0?`after ${days} more days here`:'',(n.incomeEMA||0)<u.minIncome?`once earning ${money(u.minIncome)} a day`:''].filter(Boolean).join(', ')||'once the needs below are reliably met'})`; });
  return `<h3>Wants <small class="muted">contentment ${pc(n.contentmentToday??1)}</small></h3><table class="ledger wants">${rows}</table>${later.length?`<p class="facts">Not yet: ${later.join(' · ')}</p>`:''}`;
}
// why a basic need is short today, in a few words
function shortWhy(n, entry){
  const need=NEED_BY_KEY[entry.key], home=S.byId[n.home], fd=n.shopping||{};
  if(need.buying==='home') return `a ${qualityName(home.quality)} home`;
  if(need.buying==='utility') return S.avail[need.goods[0]]<0.999 ? `only ${pc(S.avail[need.goods[0]])} supplied today` : `can't afford it`;
  const got=(fd.mustMeetGot||{})[entry.key];
  if(got!=null && got<entry.amount-0.05) return `can only afford ${n1(got)} of ${n1(entry.amount)}`;
  return `mostly ${qualityName((fd.bought||[]).filter(b=>need.goods.includes(b.good)).sort((a,b)=>b.units-a.units)[0]?.quality)||'cheap'} ${need.goods.map(g=>GOODS[g].label.toLowerCase()).join(' and ')}`;
}
function renderHousehold(n){
  const home=S.byId[n.home], nd=n.needs||{}, fd=n.shopping||{}, job=n.job&&S.byId[n.job], sp=staffSpeed(n.wb);
  const scored=n.needsToday||[], basics=scored.filter(e=>e.feeds==='basic');
  const owns=S.nodes.filter(m=>visible(m) && m!==home && (m.owner===n.id||m.landlord===n.id));
  const where = home.tenure==='own' ? `owns ${link(home.id)}` : `rents in ${link(home.id)}`;
  let h=`<h2>${n.name}</h2><p class="sub">${job?`Works as a ${roleName(job)} at ${link(job.business.id)}`:`Out of work for ${n.unempDays} days`} · ${home.tenure==='own'?`owns ${[home,...owns].map(m=>link(m.id)).join(', ')}`:`${where}${owns.length?` · owns ${owns.map(m=>link(m.id)).join(', ')}`:''}`}</p>`;
  const earn=flowSum(n.inE,c=>['wages','dividends','shelter'].includes(c)), wage=flowSum(n.inE,c=>c==='wages'), prof=flowSum(n.inE,c=>c==='dividends'||c==='shelter');
  const rent=flowSum(n.outE,c=>c==='shelter'), food=flowSum(n.outE,c=>SHOP_GOODS.includes(c)), bills=flowSum(n.outE,c=>isUtilityGood(c)), upkeep=flowSum(n.outE,c=>c==='parts'||c==='repairs');
  const spend=rent+food+bills+upkeep, net=earn-spend;
  const wbTone=n.wb>=0.8?'good':n.wb>=0.6?'':'bad';
  const cs=SETTINGS.wellbeing.contentmentShare;
  h+=tiles([[pc(n.wb),`wellbeing <small title="${pc(1-cs)} basic needs + ${pc(cs)} contentment">(${pc(1-cs)} basics + ${pc(cs)} contentment)</small>`,wbTone], [pc(n.contentment??1),'contentment',(n.contentment??1)>=0.7?'good':(n.contentment??1)>=0.4?'':'bad'],
            [job?money(job.wage):'—', job?'wage a day':'out of work'], [money(n.cash+(n.bank||0)), n.bank>1?`${money(n.bank)} in bank`:'savings']]);
  // status
  const M=SETTINGS.migration; let tone='good', s='';
  const ownsBiz=S.nodes.some(m=>!m.gone&&((m.kind==='firm'&&m.open&&m.owner===n.id)||(m.kind==='residence'&&m.tenure==='rent'&&m.landlord===n.id)));
  if(!job && ownsBiz){ tone='good'; s='An owner: lives off profits and rent, and won’t leave town for want of a job.'; }
  else if(!job){ tone='bad'; const v=vacancies(S); const look = v.length ? `Looking for work: ${link(v[0].id)} is hiring at ${priceStr(v[0].wage)}.` : 'Looking for work: no open jobs.';
    const grace=M.leaving.graceDays-n.unempDays, days=Math.round(wealth(n)/livingCost(n));
    s = `${look} ${grace>0 ? `Starts thinking of leaving town in ${grace} days` : `A ${pcs(leaveChance(n))} chance a day of leaving town`} (savings cover ${days} days).`; }
  else if(n.wb>=0.8) s='Doing well.';
  else if(basics.length){
    tone=n.wb>=0.6?'warn':'bad';
    const lowest=basics.slice().sort((a,b)=>basicLevel(a)-basicLevel(b))[0];
    s=`Short on ${NEED_BY_KEY[lowest.key].label.toLowerCase()}: ${shortWhy(n,lowest)}.`;
  }
  h+=statusLine(tone,s);
  for(const entry of basics){
    const need=NEED_BY_KEY[entry.key];
    if(need.buying==='home') h+=bar(gicon(need.goods[0]||'shelter',home.quality),need.label,basicLevel(entry), home.tenure==='own'?`own house, ${qualityName(home.quality)}`:`${link(home.id)}, ${qualityName(home.quality)}, ${priceStr(home.price)}`);
    else if(need.buying==='shop'){
      const merged={}; for(const b of fd.bought||[]){ if(!need.goods.includes(b.good)) continue; const k=b.id+'|'+b.good+'|'+b.quality; merged[k]=merged[k]?{...merged[k],units:merged[k].units+b.units}:{...b}; }
      const parts=Object.values(merged).filter(b=>b.units>0.05).map(b=>`${n1(b.units)} ${gicon(b.good,b.quality)} ${b.id==='world'?'🌍 outside':link(b.id)}`);
      const got=(fd.mustMeetGot||{})[entry.key];
      const short=got!=null && got<entry.amount-0.05;
      h+=bar(need.icon||'',need.label,basicLevel(entry), `${parts.join(' + ')||'nothing'} · ${priceStr((fd.budget||{}).total||0)} budget · ${short?`had ${n1(got)} of ${n1(entry.amount)}`:`${n1(entry.amount)} a day`}`);
    }
  }
  const svc=basics.filter(e=>NEED_BY_KEY[e.key].buying==='utility').map(e=>e.key);
  if(svc.length && svc.every(x=>nd[x].level>0.999)) h+=bar(`<span style="font-size:.62em;letter-spacing:-1px">${svc.map(x=>NEED_BY_KEY[x].icon||'').join('')}</span>`,'Bills',1, `${priceStr(svc.reduce((a,x)=>a+nd[x].units*nd[x].price,0))} a day`);
  else for(const x of svc){ const good=NEED_BY_KEY[x].goods[0]; h+=bar(NEED_BY_KEY[x].icon||gi(good),NEED_BY_KEY[x].label,nd[x].level, nd[x].level>0.999?`${priceStr(nd[x].price)}`:S.avail[good]<0.999?`only ${pc(S.avail[good])} supplied today`:`can't afford it`); }
  h+=wantsBlock(n);
  h+=moneyBar(n)+householdLedger(n);
  h+=`<h3>Recent decisions</h3>`;
  return h+(decisionList(n,6)||'<p class="facts">None yet.</p>');
}

// ---- homes ----
// a home is built to a quality (its cap); paid upkeep keeps it there, unpaid upkeep lets it slip below
const nextDropAt = r => HOMES.qualityDrops.filter(c=>r.condition>=c-1e-12).sort((a,b)=>b-a)[0];
function daysToDrop(r){
  const c=nextDropAt(r), rate=SETTINGS.homes.decayPerDay*(1-(r.upkeepShare??1));
  return c==null||rate<=0 || r.quality==='poor' ? null : Math.max(0,Math.round((r.condition-c)/rate));
}
const homeUpkeep = r => r.cap*recipeOf(r).inputs.parts*importPrice(S,'parts');
function homeStatus(r){
  const share=r.upkeepShare??1, d=daysToDrop(r), below=r.quality!==r.built;
  let t = share>=0.999 ? (below?`Kept up, but still ${qualityName(r.quality)} until it’s repaired.`:`Kept up: stays ${qualityName(r.quality)}.`)
        : `${share>0?`Only ${pc(share)} of upkeep paid`:'Upkeep not paid'}: condition falling${d!=null?`, drops to ${qualityName(QUALITY_KEYS[qualityIndex(r.quality)-1])} in ~${d} days`:''}.`;
  if(below && r.renoWhy) t+=` ${r.renoWhy}.`;
  return [share>=0.999?(below?'warn':'good'):'bad', t];
}
function renderHome(n){
  const occ=households(S).filter(x=>x.home===n.id), up=homeUpkeep(n);
  let h=`<h2><span class="em">${n.emoji}</span>${n.name} ${tchip(n.quality)}</h2>`;
  const condTile=[pc(n.condition), `condition · built ${qualityName(n.built)}`, n.quality!==n.built?'bad':''];
  if(n.tenure==='own'){
    const lives=occ[0];
    h+=`<p class="sub">${lives?`${link(lives.id)} lives here and owns it`:'Empty'}</p>`;
    h+=tiles([condTile, [priceStr(up),'upkeep a day']]);
    const [tone,text]=homeStatus(n);
    return h+statusLine(tone,text)+decisionList(n);
  }
  const ll = n.landlord==='world' ? '🌍 an outside investor' : n.landlord ? link(n.landlord) : 'nobody';
  h+=`<p class="sub">${n.cap} flats · landlord ${ll}</p>`;
  h+=tiles([[priceStr(n.price),'rent a night'], [`${occ.length}/${n.cap}`,'occupied'], condTile, [smoney(n.profitEMA||0),'a day to landlord']]);
  const full=occ.length>=n.cap;
  const occTxt = full ? (isSoldOut(n)?'Full, with people wanting in, so raising rent.':'Full.') : occ.length ? `${n.cap-occ.length} flat${n.cap-occ.length>1?'s':''} empty.` : 'Empty.';
  const [tone,text]=homeStatus(n);
  h+=statusLine(tone, `${occTxt} ${text}`);
  h+=recipeCard(n);
  h+=`<p class="money">Per day: rent ${money(n.revEMA||0)} − upkeep ${money(n.upkeepT||0)} = ${smoney(n.profitEMA||0)} to ${n.landlord==='world'?'🌍 outside':nameOf(n.landlord)}</p>`;
  h+=facts([occ.length?`Tenants: ${occ.map(x=>link(x.id)).join(', ')}`:'']);
  return h+decisionList(n);
}

// ---- the outside world ----
function renderWorldNode(n){
  const sells=flowSum(n.outE,c=>!!WORLD.buys[c]), buys=flowSum(n.inE,c=>GOODS[c]&&c!=='shelter'&&c!=='labour');
  const leaks=flowSum(n.inE,c=>['dividends','shelter','savings'].includes(c)), net=sum(n.outE)-sum(n.inE);
  let h=`<h2><span class="em">🌍</span>Outside world</h2><p class="sub">Sells and buys any amount at world prices</p>`;
  h+=tiles([[money(sells),'town sells a day'], [money(buys),'town buys a day'], [money(leaks),'profits, rent & savings out'], [smoney(net),'net into town']]);
  const table=(side,E)=>`<table class="card">${Object.keys(WORLD[side]).map(g=>{ const v=flowSum(E,c=>c===g);
    return `<tr><td>${gi(g)} ${GOODS[g].label.toLowerCase()}</td><td>${worldQualities(side,g).map(t=>`${t?tchip(t)+' ':''}${priceStr(side==='sells'?importPrice(S,g,t):exportPrice(S,g,t))}`).join(' · ')} ${per(g)}</td><td class="num">${v>=0.5?money(v):'—'}</td></tr>`; }).join('')}</table>`;
  h+=facts(['Prices and net trade for every good are on the price board below the map.']);
  const out=k=>flowSum(n.inE,c=>c===k), inn=k=>flowSum(n.outE,c=>c===k);
  h+=facts([`Out of town: profits ${money(out('dividends'))} · rent ${money(out('shelter'))} · savings ${money(out('savings'))} a day`, `Into town: savings withdrawn ${money(inn('savings withdrawn'))} · investment ${money(inn('investment'))} a day`]);
  return h;
}

// ---- nothing selected: what the qualities mean
function renderOverview(){
  return `<p>Tap a business, home or household to see its numbers.</p>
    <h3>Qualities</h3><p>${QUALITIES.map(t=>`${tchip(t.key)} ${pc(t.satisfaction)}`).join(' &nbsp;')}</p><p class="facts">of a need met per unit; the marks match the map’s icons</p>
    <p class="facts">Prices and net trade for every good are on the price board below the map.</p>`;
}

function renderInspector(){
  const n=selected;
  const h = !n ? renderOverview() : n.kind==='household' ? renderHousehold(n) : n.kind==='firm' ? renderBusiness(n) : n.kind==='residence' ? renderHome(n) : renderWorldNode(n);
  setInspector(h);
}
function setInspector(h){ const el=$('#inspector-body'); if(el._last===h) return; el._last=h; el.innerHTML=h; bindLinks(); }
function bindLinks(){
  for(const b of document.querySelectorAll('#inspector-body .lnk')) b.onclick = ()=>select(S.byId[b.dataset.id]);
  const d=document.querySelector('#inspector-body details.earlier'); if(d) d.addEventListener('toggle', ()=>{ openDec=d.open; });
  for(const t of document.querySelectorAll('#inspector-body [data-split]')) t.onclick=()=>{ splitLedger=!splitLedger; renderInspector(); };
  for(const b of document.querySelectorAll('#inspector-body [data-dbg]')) b.onclick = ()=>{ actions[b.dataset.dbg](S,b.dataset.id); syncPicker(); renderLog(); renderInspector(); };
}

// ---------- the recipe book: a searchable directory of every recipe ----------
// One card per recipe and quality, named by its product: what a batch takes at 100% efficiency → the product; which
// lines of the business catalogue use it; who in town uses it now; today's cost per unit.
const RB = { q:'', kind:'', quality:'', inUse:false };

/**
 * The catalogue lines that work to a recipe, e.g. the café's and the diner's kitchens for 'meal'.
 *
 * @param {string} recipeKey - the recipe's name, e.g. 'meal'
 * @returns {Array<{type: string, lineKey: string, setup: object, label: string}>} each line, with "Café kitchen" as its
 *   label
 */
function catalogueLinesUsing(recipeKey) {
  const users = [];
  for (const type in BUSINESS_TYPES) {
    const entry = BUSINESS_TYPES[type];
    for (const setup of entry.lines) {
      if (setup.recipe === recipeKey) {
        users.push({ type, lineKey: setup.key, setup, label: `${entry.label} ${setup.label.toLowerCase()}` });
      }
    }
  }
  return users;
}

/**
 * Which section of the recipe book a recipe goes in.
 *
 * @param {string} recipeKey - the recipe's name
 * @returns {string} 'homes', 'utilities', 'food' (what households buy from shops) or 'production'
 */
function recipeKind(recipeKey) {
  const product = RECIPES[recipeKey].makes;
  if (recipeKey === 'residence') return 'homes';
  if (isUtilityGood(product)) return 'utilities';
  if (SHOP_GOODS.includes(product)) return 'food';
  return 'production';
}

/**
 * Every card of the recipe book: one per recipe and quality.
 *
 * @returns {Array<object>} each card's recipe key, quality, per-unit recipe (R), product, label, icon, the catalogue
 *   lines using it, whether a business opens with it by itself, and its section
 */
function recipeList(){
  const cards = [];
  for (const recipeKey of Object.keys(RECIPES)) {
    const product = RECIPES[recipeKey].makes;
    const usedBy = catalogueLinesUsing(recipeKey);
    for (const quality of recipeQualities(recipeKey)) {
      const autoOpens = usedBy.some(function (user) {
        return BUSINESS_TYPES[user.type].opensBySelf && selfOpeningQualities(user.type).includes(quality);
      });
      cards.push({
        recipeKey, quality, R: qualityRecipe(recipeKey, quality), makes: product,
        label: recipeKey === 'residence' ? 'Home upkeep' : GOODS[product].label,
        emoji: recipeKey === 'residence' ? '🏠' : GOODS[product].icon,
        usedBy, autoOpens, kind: recipeKind(recipeKey),
      });
    }
  }
  return cards;
}
const RLIST = recipeList();

/**
 * What a unit of an input costs today: the cheapest seller in town at the expected quality, else the outside price.
 *
 * @param {string} good - the input, e.g. 'produce'
 * @param {string|null} quality - the quality the recipe expects
 * @returns {number|null} the price, or null if nobody sells it at that quality
 */
function inputPriceToday(good, quality){
  if (isUtilityGood(good)) return S.svcPrice[good];
  const localPrices = linesMaking(S, good).filter(line => line.quality === quality).map(line => line.price);
  const outside = importPrice(S, good, quality);
  if (localPrices.length) return Math.min(...localPrices, outside ?? Infinity);
  return outside ?? null;
}

/**
 * The production lines (or homes) in town working to a card's recipe at its quality.
 *
 * @param {object} card - a recipe book card
 * @returns {Array<ProductionLine|Home>} the users
 */
function cardUsers(card) {
  if (card.recipeKey === 'residence') return residences(S).filter(home => home.built === card.quality);
  return linesMaking(S, card.makes).filter(function (line) {
    return line.recipeKey === card.recipeKey && (line.quality || null) === (card.quality || null);
  });
}

/**
 * One user's chain from ideal cost to price, for a card: ideal cost ÷ efficiency (+ idle staff time) = cost ×
 * (1 + markup) = target · price.
 *
 * @param {object} card - the recipe book card
 * @param {ProductionLine} line - a production line using the recipe
 * @returns {string} the HTML
 */
function userCostChain(card, line) {
  const efficiency = line.eff ?? 1;
  const cost = line.cost ? line.cost.total : 0;
  const labourCost = line.cost ? line.cost.parts.labour || 0 : 0;
  const idle = isUtility(line) ? Math.max(0, labourCost - line.wage * card.R.labour / efficiency) : 0;
  const ideal = (cost - idle) * efficiency;
  const target = line.target ?? cost * (1 + line.profile.markup);
  const idleText = idle > 0.005 ? ` + ${priceStr(idle)} idle` : '';
  const title = `Ideal cost at its own wage and today's prices ÷ its efficiency = its cost${idle > 0.005 ? ' (plus idle staff time: a utility pays a whole worker however little it sells)' : ''}; × (1 + markup) = its target price. The price moves towards the target a little each day.`;
  return `<span title="${title}">${link(line.id)}: ${priceStr(ideal)} ÷ ${pc(efficiency)}${idleText} = <b>${priceStr(cost)}</b> × ${(1 + line.profile.markup).toFixed(2)} = ${priceStr(target)} · price <b>${priceStr(line.price)}</b></span>`;
}

/**
 * One card of the recipe book, as HTML: the batch (inputs → product), the lines that use it, its ideal cost today, its
 * outside market, and who in town uses it now.
 *
 * @param {object} card - from recipeList()
 * @returns {string} the HTML
 */
function bookCard(card){
  const users = cardUsers(card);
  const isHome = card.recipeKey === 'residence';
  const firstUser = card.usedBy[0];
  const wage = isHome ? 0 : (typicalWage(S) ?? (firstUser ? firstUser.setup.baseWage : 0));
  // shown as the batch written in the config (e.g. one worker's day → 30 bags); the cost is per unit
  const batch = card.R.batch || { output: 1, labour: card.R.labour, inputs: card.R.inputs };
  const unitsPerBatch = batch.output;
  let cost = card.R.labour * wage;
  let missing = false;
  const entries = [];
  for (const [good, amount] of Object.entries(batch.inputs)) {
    if (typeof amount === 'object') {
      for (const [quality, qualityAmount] of Object.entries(amount)) entries.push([good, qualityAmount, quality]);
    } else {
      entries.push([good, amount, GOODS[good].hasQuality ? card.quality : null]);
    }
  }
  const boxes = entries.map(function ([good, amount, quality]) {
    const price = inputPriceToday(good, quality);
    if (price == null) missing = true;
    else cost += amount / unitsPerBatch * price;
    const priceText = price != null ? ` · ${priceStr(price)} each today` : ' · nobody sells it at this quality today';
    return `<span class="rbox" data-q="${GOODS[good].label}" title="${unitsOf(amount, good)} of ${quality ? qualityName(quality) + ' ' : ''}${GOODS[good].label.toLowerCase()}${priceText}">${gicon(good, quality)}<b>${qty(amount)}</b></span>`;
  }).join('');
  const labourBox = batch.labour > 0 ? `<span class="rbox lab" title="${unitsOf(batch.labour, 'labour')} at 100% efficiency">👷<b>${qty(batch.labour)}</b></span>` : '';
  const product = card.makes;
  let outside = 'no outside market at this quality';
  if (isLocalOnly(product)) outside = 'local only';
  else if (importPrice(S, product, card.quality) != null) outside = `imports at ${priceStr(importPrice(S, product, card.quality))} · exports at ${priceStr(exportPrice(S, product, card.quality))}`;
  const unit = isHome ? 'home, per day' : GOODS[product].unit;
  let opens = 'only if you open it';
  if (isHome) opens = 'you build these';
  else if (card.autoOpens) opens = 'opens by itself';
  const usedByText = card.usedBy.length ? `<div class="rmeta"><span>used by ${card.usedBy.map(function (user) {
    const added = propertiesLabel(lineAdds(user.setup));
    return user.label + (added ? ` (${added})` : '');
  }).join(', ')}</span></div>` : '';
  const idealCost = missing ? 'ideal cost: <b>an input isn’t on sale at this quality</b>' : `ideal cost <b>${priceStr(cost)}</b> a ${unit}`;
  let usersText = '<div class="rmeta"><span>none in town</span></div>';
  if (users.length) {
    const shown = users.slice(0, 3).map(user => isHome ? `<span>${link(user.id)}: rent ${priceStr(user.price || 0)}</span>` : userCostChain(card, user));
    usersText = `<div class="rmeta">${shown.join('')}${users.length > 3 ? '<span>…</span>' : ''}</div>`;
  }
  return `<div class="rc${users.length ? '' : ' unused'}"><h5>${card.emoji} ${card.label} ${tchip(card.quality)}<span class="k">${opens}</span></h5>
    <div class="rflow"><div class="rin">${labourBox}${boxes}</div><span class="rarr">→</span><span class="rout" data-q="${GOODS[product].label}" title="${unitsPerBatch} ${unitsPerBatch === 1 ? unit : plural(GOODS[product].unit)}">${gicon(product, card.quality)}<b>${qty(unitsPerBatch)}</b></span></div>
    ${usedByText}
    <div class="rmeta"><span title="What a unit would cost at 100% efficiency, paying the base wage, at today's input prices">${idealCost}</span><span>${outside}</span></div>
    ${usersText}</div>`;
}

/**
 * Draws the recipe book: the cards matching the search box and the chips.
 *
 * @returns {void}
 */
function renderRecipes(){
  const el = $('#recipes'); if (!el) return;
  const query = RB.q.trim().toLowerCase();
  /**
   * Whether a card matches the chips and every word of the search.
   *
   * @param {object} card - a recipe book card
   * @returns {boolean} true to show it
   */
  function matches(card) {
    if (RB.kind && card.kind !== RB.kind) return false;
    if (RB.quality && card.quality !== RB.quality) return false;
    if (RB.inUse && !cardUsers(card).length) return false;
    if (!query) return true;
    const words = [card.label, card.recipeKey, card.makes, GOODS[card.makes].label, card.quality ? qualityLabel(card.quality) : '', card.kind,
      ...card.usedBy.map(user => user.label + ' ' + Object.values(lineAdds(user.setup)).join(' ')), ...Object.keys(card.R.inputs).map(good => GOODS[good].label)].join(' ').toLowerCase();
    return query.split(/\s+/).every(word => words.includes(word));
  }
  const list = RLIST.filter(matches);
  const html = list.length ? list.map(bookCard).join('') : '<p class="rempty">No recipe matches.</p>';
  if (el._last !== html) { el._last = html; el.innerHTML = html;
    for (const button of el.querySelectorAll('[data-q]')) button.onclick = () => { RB.q = button.dataset.q; $('#rsearch').value = RB.q; renderRecipes(); };
    for (const button of el.querySelectorAll('.lnk')) button.onclick = () => select(S.byId[button.dataset.id]); }
}
(function initRecipeBook(){
  const chips=[['','All'],['food','Food'],['production','Production'],['utilities','Utilities'],['homes','Homes']];
  const qualities=[['','Any quality'],...QUALITY_KEYS.map(t=>[t,qualityName(t)])];
  $('#rchips').innerHTML = chips.map(([k,l])=>`<button data-kind="${k}" aria-pressed="${k===''}">${l}</button>`).join('')+
    qualities.map(([k,l])=>`<button data-quality="${k}" aria-pressed="${k===''}">${l}</button>`).join('')+`<button data-use aria-pressed="false">In use now</button>`;
  for(const b of document.querySelectorAll('#rchips [data-kind]')) b.onclick=()=>{ RB.kind=b.dataset.kind; for(const o of document.querySelectorAll('#rchips [data-kind]')) o.setAttribute('aria-pressed',String(o===b)); renderRecipes(); };
  for(const b of document.querySelectorAll('#rchips [data-quality]')) b.onclick=()=>{ RB.quality=b.dataset.quality; for(const o of document.querySelectorAll('#rchips [data-quality]')) o.setAttribute('aria-pressed',String(o===b)); renderRecipes(); };
  const u=document.querySelector('#rchips [data-use]'); u.onclick=()=>{ RB.inUse=!RB.inUse; u.setAttribute('aria-pressed',String(RB.inUse)); renderRecipes(); };
  $('#rsearch').addEventListener('input', e=>{ RB.q=e.target.value; renderRecipes(); });
})();

// ---------- debug: the outside market's inertia and the town's pull on it ----------
function renderDebug(){
  const el=$('#debug-body'); if(!el || !el.closest('details').open) return;
  const rows=Object.keys(S.world.depth).map(g=>{ const d=S.world.depth[g], ni=S.world.netImports[g]||0, pull=Math.exp(ni/d)-1;
    return `<tr><td>${gi(g)} ${GOODS[g].label}</td><td class="num">${n1(d)}</td><td class="num">${ni>=0?'← ':''}${n1(Math.abs(ni))}${ni<0?' →':''}</td><td class="num">${pc(Math.abs(ni)/d)}</td><td class="num">${pull>=0?'+':'−'}${pc(Math.abs(pull))}</td></tr>`; }).join('');
  const html=`<p class="muted">Inertia is how deep each outside market is this run (drawn from a range in config): the town's net trade, as a share of it, moves the outside price by e^(net imports ÷ depth). ← imports, → exports, a 30-day average in units a day.</p>
    <div class="wide"><table class="grid"><tr><th>Good</th><th>Inertia (depth)</th><th>Town’s net trade</th><th>Share of depth</th><th>Price moved by</th></tr>${rows}</table></div>`;
  if(el._last!==html){ el._last=html; el.innerHTML=html; }
}

// ---------- all the numbers (read from config/*.jsonc) ----------
const pcs = x => { const v=x*100; return (Math.abs(v)>=10||Number.isInteger(Math.round(v*10)/10)&&Math.abs(v)>=1 ? Math.round(v) : Math.abs(v)>=1 ? (Math.round(v*10)/10) : Math.round(v*100)/100)+'%'; };
function renderSettings(){
  const el=$('#settings-body'); if(!el || el._done) return; el._done=true;
  const sec=(title,rows)=>`<h4>${title}</h4><table class="setup">${rows.map(([a,b,c])=>`<tr><td>${a}</td><td>${b}<small>${c}</small></td></tr>`).join('')}</table>`;
  const wl=w=>w==null?'':w;
  const qualitiesT=`<table class="grid"><tr><th>Quality</th><th>Satisfaction per unit</th></tr>${QUALITIES.map(t=>`<tr><td>${t.label}</td><td>${pcs(t.satisfaction)}</td></tr>`).join('')}</table>`;
  const yieldT=`<table class="grid"><tr><th>Input quality vs. expected</th>${Object.keys(ECONOMY.inputQualityYield).sort((a,b)=>a-b).map(k=>`<th>${+k>0?'+'+k:k}</th>`).join('')}</tr><tr><td>Quality factor</td>${Object.keys(ECONOMY.inputQualityYield).sort((a,b)=>a-b).map(k=>`<td>${pcs(ECONOMY.inputQualityYield[k])}</td>`).join('')}</tr></table>`;
  const prof=Object.entries(BUSINESS_TYPES).flatMap(([type,entry])=>entry.lines.map((line,i)=>{ const g=RECIPES[line.recipe].makes;
    const opens=entry.opensBySelf?selfOpeningQualities(type).map(t=>t?qualityLabel(t):'yes').join(', '):'only if you open it';
    return `<tr><td>${i?'':`${entry.icons[0]} ${entry.label}`}</td><td>${line.label} (${plural(ROLES[line.role].label.toLowerCase())})</td><td>${i?'':opens}</td><td>${line.maxCrew}</td><td>${unitsOf(line.maxOutput,g)}</td><td>${priceStr(line.baseWage)}</td><td>${WORLD.buys[g]?'world price':pcs(line.markup)}</td><td>${i?'':money(entry.openingCost)}</td></tr>`; })).join('');
  const rec=Object.keys(RECIPES).flatMap(k=>{ const R0=RECIPES[k], name=k==='residence'?'🏠 A home':GOODS[R0.makes].icon+' '+GOODS[R0.makes].label;
    const allowed=k==='residence'?null:Object.keys(BUSINESS_TYPES).filter(type=>BUSINESS_TYPES[type].lines.some(line=>line.recipe===k)).flatMap(type=>selfOpeningQualities(type));
    return (R0.qualities?Object.keys(R0.qualities):[null]).map(t=>{ const R=R0.qualities?R0.qualities[t]:R0, unused=allowed&&t&&!allowed.includes(t);
      const B=R.batch;
      const ins=Object.entries(B.inputs).flatMap(([g,x])=> typeof x==='object' ? Object.entries(x).map(([q,a])=>`${gicon(g,q)} ${qty(a)}`) : [`${gi(g)} ${qty(x)}`]);
      return `<tr${unused?' class="muted"':''}><td>${name}</td><td>${t?qualityLabel(t):'—'}${unused?' (not used)':''}</td><td>${B.labour>0?qty(B.labour):'—'}</td><td>${ins.join(' ')} → ${gi(R0.makes)} ${qty(B.output)}</td></tr>`; }); }).join('');
  const ladder=side=>Object.keys(WORLD[side]).map(g=>`${gi(g)} ${worldQualities(side,g).map(t=>`${t?qualityLabel(t)+' ':''}${priceStr(typeof WORLD[side][g]==='number'?WORLD[side][g]:WORLD[side][g][t])}`).join(' / ')} ${per(g)}`).join(', ');
  const F=SETTINGS.shopping, Ch=SETTINGS.choice, Pr=SETTINGS.pricing, M=SETTINGS.migration, Hm=SETTINGS.homes, Rn=Hm.repair, E=SETTINGS.entry;
  el.innerHTML =
    `<p class="muted">Every number here is read from <code>config/economy.jsonc</code>, <code>config/settings.jsonc</code>, <code>config/needs.jsonc</code> and <code>config/town.jsonc</code>.</p>`+
    `<h4>Quality levels</h4><div class="wide">${qualitiesT}</div><p class="muted">Input quality factor in efficiency, by how far an input's quality is from the one the recipe expects:</p><div class="wide">${yieldT}</div>`+
    `<h4>The business catalogue</h4><p class="muted">Each kind of business runs one or more production lines. A line hires up to its crew cap and makes the smaller of its output cap and what its staff can make. Every business of a kind is set up the same.</p><div class="wide"><table class="grid"><tr><th>Kind</th><th>Line (who it hires)</th><th>Opens by itself at</th><th>Crew cap</th><th>Output cap</th><th>Base wage</th><th>Markup</th><th>Cost to open</th></tr>${prof}</table></div>`+
    `<h4>Recipes</h4><p class="muted">Every recipe is in the <b>Recipe book</b> below the price board, searchable. Each line, labour included, is divided by efficiency.</p>`+
    sec('Businesses: caps and efficiency',[
      ['Caps', 'each line hires up to its crew cap and makes up to its output cap a day', 'both set in the business catalogue; a line makes the smaller of its output cap and what its staff can make'],
      ['Efficiency', 'staff wellbeing × input quality factor', 'every line of the recipe, labour included, is divided by it; no economies of scale for now']]) +
    sec('Households',[
      ...TRAIT_KEYS.map(k=>[TRAITS[k].label, traitInWords(k), k==='moneyValue' ? 'a trait, drawn once; an upgrade must buy at least this many points per extra dollar × $100 ÷ its income (never under '+money(F.incomeFloor)+'), so richer households upgrade more readily' : 'a trait, drawn once when it arrives']),
      ['Shopping budget', `the must-meet needs met the cheapest way + ${pcs(F.budgetShareOfSpare)} of spare income + ${pcs(F.budgetShareOfSavings)} of savings above ${money(F.savingsReserve)}`, `${NEEDS.filter(x=>x.budgetFloor).map(x=>`${x.label.toLowerCase()} in full from the cheapest ${goodsCountedBy(x.budgetFloor).map(g=>GOODS[g].label.toLowerCase()).join(' or ')}`).join(', ')}; spare income is what is left after rent, utilities and that; out of town costs a ${GOODS[F.tripOutOfTown].unit} of ${GOODS[F.tripOutOfTown].label.toLowerCase()}`],
      ['Cash in hand', `topped up to ${money(SETTINGS.savings.cashInHand)} from bank savings`, ''],
      ['Savings moved to a bank out of town', `${pcs(SETTINGS.savings.bankShare)} a day of anything above ${money(SETTINGS.savings.bankAbove)}`, 'can be drawn on to invest'],
      ['Wellbeing', `${pcs(1-SETTINGS.wellbeing.contentmentShare)} basic wellbeing (the average of ${NEEDS.filter(x=>x.feeds==='basic').map(x=>x.label.toLowerCase()).join(', ')}) + ${pcs(SETTINGS.wellbeing.contentmentShare)} contentment, smoothed over about ${SETTINGS.wellbeing.smoothingDays} days`, 'each basic need by units × quality ÷ amount, at most 1'],
      ['Leaves town', `after ${M.leaving.graceDays} days out of work: a ${pcs(M.leaving.dailyChance)} chance a day when broke, falling as savings cover more days of living costs, to ${pcs(M.leaving.minDailyChance)} once they cover ${M.leaving.cushionDays}`, 'owners never leave for want of a job'],
      ['Moves in', `when a job and a home are both free (${pcs(M.arriveChance)} chance a day for each open job)`, `arrives with ${money(M.arriveCash)}`],
      ['Reconsiders', `${pcs(Ch.reconsiderShare)} of households a day`, 'where to shop, eat and live, and whether a better-paid job is open'],
      ['Choosing a place', `appeal = −${Ch.priceWeight}·log(price) + ${Ch.satisfactionWeight}·satisfaction + tastes − ${Ch.busyWeight}·(how often too busy)`, `switching costs: shop or restaurant ${Ch.switchCost}, home ${Ch.moveCost}`]]) +
    sec('Needs and wants (config/needs.jsonc), in order',[
      ...NEEDS.map(x=>[`${x.icon||''} ${x.label}`, `${amountInWords(x)} · ${countsInWords(x)} · level ${x.level} · feeds ${x.feeds}${x.weight!=null?` · weight ${x.weight}, curve ${x.curve}`:''}`,
        [x.buying==='home'?'met by the home they live in':x.buying==='utility'?'must-meet: bought each day from local utilities, then outside':x.mustMeet?'must-meet: bought in full first, as cheaply as possible':'', x.unlock?`unlocks after ${x.unlock.afterDays} days in town, at ${money(x.unlock.minIncome)}+ a day, with the levels below met`:x.buying==='shop'&&!x.mustMeet?'always on':''].filter(Boolean).join('; ')]),
      ['Value', 'weight × amount × curve(fill), fill = units × quality ÷ amount (at most 1)', 'the curve flattens as a need fills, so the first units count most'],
      ['Trying it', `a new want starts at ${pcs(EXPOSURE.start)} of its amount and grows ${pcs(EXPOSURE.perUnit)} per Standard unit tried, up to full`, `starting households are settled: full strength, and count as ${UNLOCKING.startingDaysInTown} days in town`],
      ['Levels below met', `the always-on needs on each level below are had at least ${pcs(UNLOCKING.levelsMetAt)} (smoothed)`, 'level 0 counts as met by basic wellbeing as a whole'],
      ['Contentment', `points from ${NEEDS.filter(x=>x.feeds==='contentment').map(x=>x.label.toLowerCase()).join(', ')} ÷ the most they could be`, `a discontented household is up to ${pcs(SETTINGS.migration.leaving.discontentBoost)} more likely to leave when out of work`],
      ...Object.keys(ATTITUDES).map(k=>[`Liking for ${ATTITUDES[k].label}`, `town median ${pcs(ATTITUDES[k].mean)}, spread ${ATTITUDES[k].spread}`, 'an attitude, drawn once']),
      ['Attitudes drift', `newcomers draw from ${pcs(1-CULTURE.residentsPull)} outside culture + ${pcs(CULTURE.residentsPull)} the town's residents`, `the outside culture drifts ${CULTURE.drift} a day (in log-odds) and is pulled back ${CULTURE.revert} of the gap; residents never change`],
      ['Kinds of eatery', Object.values(BUSINESS_TYPES).filter(entry=>entry.lines.some(line=>Object.keys(lineAdds(line)).length)).map(entry=>`${entry.label}: ${entry.lines.map(line=>{ const added=propertiesLabel(lineAdds(line)); return `${added?added+' ':''}${GOODS[RECIPES[line.recipe].makes].label.toLowerCase()}`; }).join(' + ')}`).join(' · '), `what a line adds to what it makes (its cuisine) is a property needs can count; one that fills a need (${Object.values(BUSINESS_TYPES).filter(entry=>entry.fills).map(entry=>`${entry.label}: ${needPhrase(NEED_BY_KEY[entry.fills])}`).join(', ')}) opens when households want it and nobody sells it`]]) +
    sec('Prices and wages',[
      ['Target price', 'unit cost × (1 + markup)', 'unit cost = (labour + inputs) ÷ efficiency (homes: daily upkeep)'],
      ['Above target', `only while sold out: customers want more than ${pcs(Pr.soldOutAbove)} of capacity beyond what it can supply`, ''],
      ['Below target', `when under ${pcs(Pr.underUsedBelow)} of capacity is used and there's someone to lose customers to (a same-quality rival; for food, any other food), down to cost`, ''],
      ['Floor', 'never below unit cost', ''],
      ['Speed of change', `${pcs(Pr.step)} a day`, 'for every price'],
      ['Starting offer', `${pcs(SETTINGS.wages.startBelowLowest)} under the lowest wage paid in town to workers with the same education (everyone needs none for now)`, 'its base wage if nobody at that level works in town; when people are out of work jobs fill at that, so wages drift down'],
      ['Raises', `${pcs(SETTINGS.wages.raiseStep)} every ${SETTINGS.wages.raiseAfterVacantDays} days nobody takes a job`, 'up to what the business can afford'],
      ['Most a business pays', `${pcs(1-SETTINGS.wages.keepShare)} of what each worker brings in`, 'what it expects to sell × its margin before wages, shared over its staff; it also hires only if one more worker would pay for themselves'],
      ['Tempting a worker over', `the median wage + ${pcs(SETTINGS.wages.poachPremium)}`, 'only by a business with no staff, when nobody is out of work and no home is free for a newcomer']]) +
    sec('Business decisions',[
      ['Hire', `when workers are what limits output and it keeps selling out, or making over ${pcs(SETTINGS.hiring.profitShareOfWage)} of a wage a day at ${pcs(SETTINGS.hiring.minUse)} of capacity`, 'up to its crew cap'],
      ['Lay off', `when losing more than ${pcs(SETTINGS.layoffs.lossShareOfWage)} of a wage a day, or to make less: when the last worker's output isn't worth their wage`, 'one fewer could still make everything the town buys, and anything extra would only be exported at a price that, less inputs, doesn\'t cover the wage'],
      ['Pay cuts', `${pcs(SETTINGS.wages.cutShare)} at a time, at most once every ${SETTINGS.wages.cutEveryDays} days, while losing money or paying more than each worker brings in`, 'never below the starting offer; every worker then checks the open jobs and leaves for one that pays more'],
      ['Close', `once in debt: a chance a day of ${pcs(SETTINGS.closing.perCapital)} for each opening capital's worth of debt, at most ${pcs(SETTINGS.closing.maxDaily)}`, 'a business runs on the capital it opened with; a line nobody will work at keeps its job open and never closes the business'],
      ['Profits paid out', `${pcs(SETTINGS.dividends.share)} a day of cash above ${money(SETTINGS.dividends.buffer)}`, 'to the owner, in town or outside'],
      ['New shops and restaurants', `when a kind has none, or every one of a quality keeps selling out (${pcs(E.dailyChance)} chance a day)`, ''],
      ['New qualities', `when a quality no one in town makes looks profitable by more than ${pcs(E.newQualityMinProfitShareOfWage)} of a wage a day (${pcs(E.newQualityDailyChance)} chance a day)`, 'shops, restaurants, farms and utilities; a new business picks the quality with the best expected profit']]) +
    sec('Homes',[
      ['Built quality', 'the most a home can be', `build cost a home: ${QUALITY_KEYS.map(t=>`${qualityLabel(t)} ${money(HOMES.buildCostPerHome[t])}`).join(', ')}`],
      ['Upkeep', QUALITY_KEYS.map(t=>`${qualityLabel(t)} ${n1(qualityRecipe('residence',t).inputs.parts)}`).join(', ')+' boxes of parts a home a day', 'paid by the owner, occupied or not; rent = upkeep × (1 + markup)'],
      ['Unpaid upkeep', `condition falls ${pcs(Hm.decayPerDay)} a day (times the unpaid share); one quality down below ${HOMES.qualityDrops.map(pcs).join(' and again below ')}`, `outside owners pay ${pcs(Hm.outsideOwner.upkeepShare)} of upkeep`],
      ['Repair', `back to 100% for ${money(Rn.costPerHome)} a home from 0%, pro rata`, `considered below ${pcs(Rn.considerBelow)}; done when the regained quality pays it back within ${Rn.paybackDays} days; outside owners only patch up below ${pcs(Hm.outsideOwner.repairBelow)}`]]) +
    sec('The outside world',[
      ['Outside prices', ladder('sells'), `the town imports at these + ${pcs(WORLD.haulage)} haulage and exports at these − ${pcs(WORLD.haulage)}; trade inside town has no haulage`],
      ['Town’s pull', 'price × e^(net imports a day ÷ depth)', `depth drawn per run: ${Object.entries(WORLD.depth).map(([g,[lo,hi]])=>`${GOODS[g].label.toLowerCase()} ${lo}–${hi}`).join(', ')}; net imports averaged over ${SETTINGS.world.tradeDays} days`],
      ['Local only', WORLD.localOnly.map(g=>GOODS[g].label.toLowerCase()).join(', '), 'never traded with the outside world'],
      ['Imports only', (WORLD.importOnly||[]).map(g=>GOODS[g].label.toLowerCase()).join(', ')||'none', 'sold to the town, never bought from it'],
      ['Follows oil', Object.entries(WORLD.index).filter(([g,x])=>Array.isArray(x)).map(([g,x])=>`${GOODS[g].label.toLowerCase()} ${pcs(x[1])}`).join(', ')||'—', 'that share of its outside price moves with the energy index; the rest stays put'],
      ['Exporting', 'only while the outside price covers a unit’s inputs', 'otherwise a business makes only what the town buys (its staff are paid anyway), loses money, and in time lays people off'],
      ['World prices', `drift about ${pcs(SETTINGS.world.dailyNoise)} a day; a shock moves where they drift to, which recovers over about ${SETTINGS.world.recoverDays} days`, ''],]);
}

// ---------- world prices ----------
// ---- the price board: every good, quality by quality — cheapest in town, the outside world's price, net trade, and a sparkline
const BOARD_GOODS=['meals','groceries','shelter','produce','timber','furniture','power','water','transport','oil','parts'];
function renderWorld(){
  // one outside price per good and quality, for imports and exports alike
  // trade arrow: ← net imports, → net exports, in units a day (30-day average)
  const H=S.priceHist, last=H[H.length-1]||{}, recent=H.slice(-30);
  const netOf=k=>recent.reduce((a,r)=>a+((r[k]||{}).net||0),0)/Math.max(1,recent.length);
  const dash='<span class="muted">—</span>';
  const arrow=v=>Math.abs(v)<0.05?dash:v>0?`<span title="imports ${n1(v)} a day">← ${n1(v)}</span>`:`<span title="exports ${n1(-v)} a day">${n1(-v)} →</span>`;
  let html='';
  for(const g of BOARD_GOODS){ if(!GOODS[g]) continue;
    const ts=(GOODS[g].hasQuality?QUALITY_KEYS:[null]).filter(t=>last[g+'|'+(t||'')]); if(!ts.length) continue;
    html+=`<div class="pg"><h5><span>${gi(g)} ${GOODS[g].label} <small>${per(g)}</small></span>${isLocalOnly(g)?'<small>local only: no outside trade</small>':''}</h5><div class="pr ph"><span></span><span>in town</span><span title="What the town pays to import a unit: the outside price + haulage">outside sells</span><span title="What the town gets for exporting a unit: the outside price − haulage">outside pays</span><span>trade</span><span>18 months</span></div>`;
    for(const t of ts){ const k=g+'|'+(t||''), r=last[k];
      html+=`<div class="pr"><span>${t?tchip(t):''}</span><b>${r.local!=null?priceStr(r.local):dash}</b>${isLocalOnly(g)?'<span class="w lo">local only</span>':`<span class="w">${r.sell!=null?priceStr(r.sell):dash}</span><span class="w">${r.buy!=null?priceStr(r.buy):dash}</span>`}<span class="t">${isLocalOnly(g)?'':arrow(netOf(k))}</span><canvas class="spark" data-k="${k}" width="70" height="20" aria-hidden="true"></canvas></div>`;
    }
    html+='</div>';
  }
  const el=$('#world');
  if(el._last!==html){ el._last=html; el.innerHTML=html; }
  for(const c of el.querySelectorAll('canvas.spark')){
    const g=c.getContext('2d'), k=c.dataset.k, Wd=70, Ht=20; g.clearRect(0,0,Wd,Ht);
    const loc=H.map(r=>(r[k]||{}).local??null), wor=H.map(r=>{ const x=r[k]||{}; return x.sell??x.buy??null; });
    const all=[...loc,...wor].filter(v=>v!=null); if(all.length<2) continue;
    let lo=Math.min(...all), hi=Math.max(...all); if(hi-lo<1e-9){ hi+=1; lo-=1; } const pad=(hi-lo)*0.1; lo-=pad; hi+=pad;
    const line=(vals,col,dash)=>{ g.strokeStyle=col; g.lineWidth=1.4; g.setLineDash(dash); g.beginPath(); let on=false;
      vals.forEach((v,j)=>{ if(v==null){ on=false; return; } const x=j/Math.max(1,vals.length-1)*Wd, y=Ht-(v-lo)/(hi-lo)*Ht; on?g.lineTo(x,y):g.moveTo(x,y); on=true; }); g.stroke(); g.setLineDash([]); };
    line(wor,colors.muted,[3,2]); line(loc,colors.ink,[]);
  }
}

function syncPicker(){
  const sel=$('#picker'); const opts=S.nodes.filter(visible);
  sel.innerHTML = `<option value="">Inspect…</option>` + opts.map(n=>`<option value="${n.id}" ${n===selected?'selected':''}>${n.emoji?n.emoji+' ':''}${n.name}</option>`).join('');
}
$('#picker').addEventListener('change', e=>select(S.byId[e.target.value]||null));

// ---------- stats, chart, log ----------
function renderStats(){
  const hh=households(S), H30=S.history.slice(-30);
  const avg=k=>H30.reduce((a,x)=>a+x[k],0)/Math.max(1,H30.length);
  $('#s-day').textContent = S.day;
  $('#s-pop').textContent = hh.length;
  $('#s-unemp').textContent = hh.filter(h=>!h.job).length;
  $('#s-money').textContent = money(townMoney(S));
  const net=avg('wIn')-avg('wOut'); $('#s-net').textContent = (net<0?'−':'+')+money(Math.abs(net));
  $('#s-wb').textContent = pc(avg('wb'));
  $('#s-check-box').hidden = Math.abs(S.conservationError||0)<1e-6;
}
function renderChart(){
  const c=$('#chart'), r=c.getBoundingClientRect(), k=window.devicePixelRatio||1;
  if(c.width!==Math.round(r.width*k)){ c.width=Math.round(r.width*k); c.height=Math.round(r.height*k); }
  const g=c.getContext('2d'); g.setTransform(k,0,0,k,0,0); const w=r.width, h=r.height; g.clearRect(0,0,w,h);
  const data=S.history.slice(-540); if(data.length<2) return;
  const series=[['money',colors['c-exports'],'Money in town'],['pop',colors.ink,'Households']];
  series.forEach(([key,col],i)=>{
    const vals=data.map(d=>d[key]); let lo=Math.min(...vals), hi=Math.max(...vals); if(hi-lo<1){hi+=1;lo-=1;}
    const top=8+i*(h/2), bh=h/2-22;
    g.strokeStyle=col; g.lineWidth=1.8; g.beginPath();
    vals.forEach((v,j)=>{ const x=j/(vals.length-1)*w, y=top+bh-(v-lo)/(hi-lo)*bh; j?g.lineTo(x,y):g.moveTo(x,y); }); g.stroke();
    g.fillStyle=colors.muted; g.font='12px "Atkinson Hyperlegible", sans-serif'; g.textAlign='left'; g.textBaseline='top';
    g.fillText(`${series[i][2]}: ${key==='money'?money(vals.at(-1)):vals.at(-1)}`, 4, top+bh+3);
  });
}
let lastLogLen=-1, lastLogDay=-1;
function renderLog(){
  if(S.log.length===lastLogLen && (S.log[0]||{}).day===lastLogDay) return;
  lastLogLen=S.log.length; lastLogDay=(S.log[0]||{}).day;
  $('#log').innerHTML = S.log.slice(0,14).map(l=>`<li class="t-${l.tone}"><span class="d">Day ${l.day}</span> ${l.msg}</li>`).join('');
}

// ---------- controls ----------
function reset(){ S = createTown(Math.floor(Math.random()*1e6), $('#town').value||undefined); selected=null; particles=[]; syncPicker(); renderInspector(); updateButtons(); }
function updateButtons(){
  const full = businesses(S).length >= 3 + 12;
  $('#a-open').disabled = full;
}
$('#play').addEventListener('click', ()=>{ playing=!playing; $('#play').textContent = playing?'Pause':'Play'; $('#play').setAttribute('aria-pressed', String(!playing)); });
$('#speed').addEventListener('input', e=>{ speed=+e.target.value; $('#speed-out').textContent = `${speed} day${speed===1?'':'s'} per second`; });
for(const [id,fn] of [['a-crash','crash'],['a-energy','energy']])
  $('#'+id).addEventListener('click', ()=>{ actions[fn](S); renderLog(); updateButtons(); });
// open any kind of business at any quality with a recipe; build flats at any quality
// every kind of business in the catalogue
$('#open-kind').innerHTML=Object.entries(BUSINESS_TYPES).map(([type,entry])=>`<option value="${type}">${entry.icons[0]} ${entry.label}</option>`).join('');
/**
 * Fills the quality menu with the qualities every line of the chosen kind of business has a recipe for.
 *
 * @returns {void}
 */
function fillQualities(){
  const type=$('#open-kind').value, ts=typeQualities(type).filter(Boolean);
  $('#open-quality').innerHTML = ts.length ? `<option value="">best quality</option>`+ts.map(t=>`<option value="${t}">${qualityName(t)}</option>`).join('') : `<option value="">no qualities</option>`;
  $('#open-quality').disabled=!ts.length;
}
$('#open-kind').addEventListener('change', fillQualities); fillQualities();
$('#a-open').addEventListener('click', ()=>{ const type=$('#open-kind').value, quality=$('#open-quality').value||undefined; actions.open(S,type,quality); syncPicker(); renderLog(); updateButtons(); });
$('#build-quality').innerHTML=QUALITY_KEYS.map(t=>`<option value="${t}"${t==='standard'?' selected':''}>${qualityName(t)} flats ($${HOMES.buildCostPerHome[t]*SETTINGS.housingAction.homes})</option>`).join('');
$('#a-housing').addEventListener('click', ()=>{ actions.housing(S,$('#build-quality').value); syncPicker(); renderLog(); updateButtons(); });
$('#town').innerHTML=Object.entries(STARTING_TOWNS.towns).map(([k,t])=>`<option value="${k}"${k===STARTING_TOWNS.default?' selected':''}>${t.label||k}</option>`).join('');
$('#town').addEventListener('change', reset);
$('#a-reset').addEventListener('click', reset);

// ---------- loop ----------
let uiTimer=0, lastVisible=0;
function frame(now){
  const dt=Math.min(0.1,(now-last)/1000); last=now;
  if(playing){
    acc += dt*speed;
    let steps=0;
    while(acc>=1 && steps<40){ step(S); for(const g of S.goods) spawnGood(g); acc-=1; steps++; }
  }
  for(const p of particles) p.t+=dt; particles = particles.filter(p=>p.t<p.life);
  if(particles.length>900) particles.splice(0, particles.length-900);
  draw();
  uiTimer+=dt; if(uiTimer>0.25){ uiTimer=0; const vc=S.nodes.filter(visible).length; if(vc!==lastVisible){ lastVisible=vc; syncPicker(); } if(selected && !visible(selected)) select(null); renderStats(); renderChart(); renderLog(); renderWorld(); renderRecipes(); renderSettings(); renderDebug(); if(selected) renderInspector(); updateButtons(); }
  requestAnimationFrame(frame);
}

function init(){
  readColors(); resize(); reset();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ()=>{ readColors(); });
  new ResizeObserver(()=>{ resize(); }).observe(canvas.parentElement);
  requestAnimationFrame(t=>{ last=t; frame(t); });
}
(document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(init);
})();

