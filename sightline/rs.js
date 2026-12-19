/* Reed-Solomon over GF(256), errors + erasures. Codeword = data then parity, index 0 = highest-degree coefficient. */
const RS=(()=>{
  const EXP=new Uint8Array(512),LOG=new Uint8Array(256);
  {let x=1;for(let i=0;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11d}for(let i=255;i<512;i++)EXP[i]=EXP[i-255]}
  const mul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
  const div=(a,b)=>a?EXP[(LOG[a]+255-LOG[b])%255]:0;
  const pow=(x,p)=>EXP[((LOG[x]*p)%255+255)%255];
  const inv=x=>EXP[255-LOG[x]];
  const pScale=(p,x)=>p.map(c=>mul(c,x));
  const pAdd=(p,q)=>{const n=Math.max(p.length,q.length),r=new Array(n).fill(0);for(let i=0;i<p.length;i++)r[i+n-p.length]=p[i];for(let i=0;i<q.length;i++)r[i+n-q.length]^=q[i];return r};
  const pMul=(p,q)=>{const r=new Array(p.length+q.length-1).fill(0);for(let j=0;j<q.length;j++)if(q[j])for(let i=0;i<p.length;i++)r[i+j]^=mul(p[i],q[j]);return r};
  const pEval=(p,x)=>{let y=p[0];for(let i=1;i<p.length;i++)y=mul(y,x)^p[i];return y};
  const gens={};
  const gen=n=>gens[n]||(gens[n]=(()=>{let g=[1];for(let i=0;i<n;i++)g=pMul(g,[1,pow(2,i)]);return Uint8Array.from(g)})());
  function encode(data,nsym){ // returns parity bytes
    const g=gen(nsym),out=new Uint8Array(data.length+nsym);out.set(data);
    for(let i=0;i<data.length;i++){const c=out[i];if(c){const lc=LOG[c];for(let j=1;j<g.length;j++)if(g[j])out[i+j]^=EXP[lc+LOG[g[j]]]}}
    return out.subarray(data.length);
  }
  function syndromes(msg,nsym){const s=new Array(nsym+1).fill(0);let any=0;for(let i=0;i<nsym;i++){s[i+1]=pEval(msg,pow(2,i));any|=s[i+1]}return any?s:null}
  function errataLoc(cpos){let e=[1];for(const i of cpos)e=pMul(e,pAdd([1],[pow(2,i),0]));return e}
  function errEval(synd,loc,nsym){const r=pMul(synd,loc);return r.slice(r.length-(nsym+1))}
  function correctErrata(msg,synd,pos){
    const n=msg.length,cpos=pos.map(p=>n-1-p),loc=errataLoc(cpos);
    const ev=errEval(synd.slice().reverse(),loc,loc.length-1).reverse();
    const X=cpos.map(p=>pow(2,-(255-p)));
    for(let i=0;i<X.length;i++){const Xi=X[i],Xinv=inv(Xi);let lp=1;
      for(let j=0;j<X.length;j++)if(j!==i)lp=mul(lp,1^mul(Xinv,X[j]));
      if(!lp)return false;
      const y=mul(Xi,pEval(ev.slice().reverse(),Xinv));msg[pos[i]]^=div(y,lp)}
    return true;
  }
  function findLoc(synd,nsym,ec){
    let loc=[1],old=[1];const shift=synd.length>nsym?synd.length-nsym:0;
    for(let i=0;i<nsym-ec;i++){const K=i+shift;let d=synd[K];
      for(let j=1;j<loc.length;j++)d^=mul(loc[loc.length-1-j],synd[K-j]);
      old=old.concat([0]);
      if(d){if(old.length>loc.length){const nl=pScale(old,d);old=pScale(loc,inv(d));loc=nl}loc=pAdd(loc,pScale(old,d))}}
    while(loc.length&&!loc[0])loc.shift();
    const errs=loc.length-1;if((errs-ec)*2+ec>nsym)return null;return loc;
  }
  function findErrors(loc,n){const errs=loc.length-1,pos=[];for(let i=0;i<n;i++)if(pEval(loc,pow(2,i))===0)pos.push(n-1-i);return pos.length===errs?pos:null}
  function forney(synd,pos,n){const f=synd.slice(1);for(const p of pos){const x=pow(2,n-1-p);for(let j=0;j<f.length-1;j++)f[j]=mul(f[j],x)^f[j+1]}return f}
  /* decode in place; returns number of corrected bytes, or -1 if it failed */
  function decode(msg,nsym,erase=[]){
    if(erase.length>nsym)return -1;for(const e of erase)msg[e]=0;
    let s=syndromes(msg,nsym);if(!s)return 0;
    const f=forney(s,erase,msg.length),loc=findLoc(f,nsym,erase.length);if(!loc)return -1;
    const ep=findErrors(loc.slice().reverse(),msg.length);if(!ep)return -1;
    const all=erase.concat(ep);if(!correctErrata(msg,s,all))return -1;
    if(syndromes(msg,nsym))return -1;return all.length;
  }
  return{encode,decode};
})();
if(typeof module!=='undefined')module.exports=RS;
