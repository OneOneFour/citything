// ledger.js: Money and goods: pay() is the only place money moves, so it is conserved. Also each node's 30-day averages of its flows.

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
