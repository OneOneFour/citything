// world.js: The outside world: outside prices (drifting indices, haulage, the town's own pull on them) and their daily drift.

import { SETTINGS, WORLD } from './config.js';

// --- the outside world
// the drifting index a good's outside price follows; [index, share] follows it for only that share of the price
export const worldIdx=(S,g)=>{ const x=WORLD.index[g]; if(Array.isArray(x)) return 1-x[1]+x[1]*(S.world.idx[x[0]]??1); return S.world.idx[x] ?? 1; };
export const INDEX_KEYS=[...new Set(Object.values(WORLD.index).map(x=>Array.isArray(x)?x[0]:x))];
export const worldQualities=(side,g)=>{ const p=WORLD[side][g]; return p==null ? [] : typeof p==='number' ? [null] : Object.keys(p); };
export function worldPrice(S,side,g,quality){
  const p=WORLD[side][g]; if(p==null) return null;
  const base=typeof p==='number' ? p : p[quality];
  return base==null ? null : base*worldIdx(S,g)*tradePull(S,g);
}
// the town's own pull on the outside price: net imports push it up, net exports push it down, by how deep that market is
export function tradePull(S,g){
  const d=S.world.depth&&S.world.depth[g]; if(!d) return 1;
  const [lo,hi]=SETTINGS.world.tradePullLimits;
  return Math.min(hi,Math.max(lo,Math.exp((S.world.netImports[g]||0)/d)));
}
// haulage on outside trade only, both ways: the town imports at the price + haulage and exports at the price − haulage
export const worldSellPrice=(S,g,quality=null)=>{ const p=worldPrice(S,'sells',g,quality); return p==null?null:p*(1+WORLD.haulage); };
export const worldBuyPrice=(S,g,quality=null)=>{ const p=worldPrice(S,'buys',g,quality); return p==null?null:p*(1-WORLD.haulage); };

// --- world prices drift around a level; shocks move the level, which recovers slowly.
export function updateWorld(S){
  const W=S.world, C=SETTINGS.world;
  for(const k in W.idx){ W.mean[k]+=(1-W.mean[k])/C.recoverDays; W.idx[k]+=C.revert*(W.mean[k]-W.idx[k])+(S.rng()*2-1)*C.dailyNoise; }
}
