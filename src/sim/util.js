// util.js: Small generic helpers: the random number generator, the JSONC parser, sums and number formatting.

export function makeRng(seed){let s=seed>>>0||1;return()=>{s^=s<<13;s>>>=0;s^=s>>17;s^=s<<5;s>>>=0;return s/4294967296;};}

// The config files are JSON with comments (// and /* */) and trailing commas. In the page, build.py has already parsed them.
export function parseJsonc(text){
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

export const sum=o=>{let t=0;for(const k in o)t+=o[k];return t;};
export const sumCategory=(o,c)=>{let t=0;for(const k in o)if(k.startsWith(c+'|'))t+=o[k];return t;};   // flows are keyed 'category|counterparty'
export const percent=x=>Math.round(x*100)+'%';
export const formatPrice=(x)=> x>=100?`$${Math.round(x)}`:`$${x.toFixed(2)}`;
