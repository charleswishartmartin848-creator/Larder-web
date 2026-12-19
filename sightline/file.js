/* Sightline file layer: manifest, fountain (LT) code over fixed-size blocks, CRC per block, gzip, SHA-256 check. */
const SLFile=(()=>{
  const crc16=b=>{let c=0xFFFF;for(let i=0;i<b.length;i++){c^=b[i]<<8;for(let k=0;k<8;k++)c=c&0x8000?((c<<1)^0x1021)&0xFFFF:(c<<1)&0xFFFF}return c};
  const rng=seed=>{let x=(Math.imul(seed^0x5bd1e995,2654435761)^0x27d4eb2f)>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>=0)/4294967296}};
  /* robust soliton degree table for K blocks */
  const cdfs=new Map();
  function cdf(K){if(cdfs.has(K))return cdfs.get(K);
    const c=globalThis.SL_C??0.05,delta=globalThis.SL_D??0.05,S=Math.max(1,c*Math.log(K/delta)*Math.sqrt(K)),p=new Float64Array(K+1),pivot=Math.max(1,Math.min(K,Math.floor(K/S)));
    p[1]=1/K;for(let d=2;d<=K;d++)p[d]=1/(d*(d-1));
    for(let d=1;d<pivot;d++)p[d]+=S/(K*d);if(pivot<=K)p[pivot]+=S*Math.log(S/delta)/K;
    let sum=0;for(let d=1;d<=K;d++)sum+=p[d];const out=new Float64Array(K+1);let acc=0;for(let d=1;d<=K;d++){acc+=p[d]/sum;out[d]=acc}
    cdfs.set(K,out);return out}
  /* which source blocks a symbol id mixes: half the stream is plain blocks in order, half is fountain mixes */
  function neighbours(id,K){
    if(K===1)return[0];const PL=globalThis.SL_PLAIN??0;const r=id%((1+PL)*K);if(PL&&r<K)return[r];
    const g=rng(id),t=cdf(K),u=g();let d=1;while(d<K&&t[d]<u)d++;
    const set=new Set();while(set.size<d)set.add(Math.floor(g()*K));return[...set];
  }
  const enc=new TextEncoder(),dec=new TextDecoder();
  async function sha256(b){if(globalThis.crypto&&crypto.subtle)return new Uint8Array(await crypto.subtle.digest('SHA-256',b));return new Uint8Array(32)}
  async function gzip(b){if(typeof CompressionStream==='undefined')return null;const s=new Blob([b]).stream().pipeThrough(new CompressionStream('gzip'));return new Uint8Array(await new Response(s).arrayBuffer())}
  async function gunzip(b){const s=new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));return new Uint8Array(await new Response(s).arrayBuffer())}

  /* manifest: SL1 | id u32 | origSize u32 | dataLen u32 | K u32 | P u16 | flags u8 | sha256[32] | nameLen u8 | name | crc16 */
  function packManifest(m,room){
    let nb=enc.encode(m.name);const fixed=55+2;if(fixed+nb.length>room)nb=nb.slice(0,Math.max(0,room-fixed));
    const b=new Uint8Array(fixed+nb.length),v=new DataView(b.buffer);b.set([83,76,1]);
    v.setUint32(3,m.id);v.setUint32(7,m.origSize);v.setUint32(11,m.dataLen);v.setUint32(15,m.K);v.setUint16(19,m.P);b[21]=m.flags;b.set(m.sha,22);b[54]=nb.length;b.set(nb,55);
    v.setUint16(55+nb.length,crc16(b.subarray(0,55+nb.length)));return b;
  }
  function parseManifest(b){
    if(b.length<57||b[0]!==83||b[1]!==76||b[2]!==1)return null;const n=b[54];if(57+n>b.length)return null;
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength);if(v.getUint16(55+n)!==crc16(b.subarray(0,55+n)))return null;
    return{id:v.getUint32(3),origSize:v.getUint32(7),dataLen:v.getUint32(11),K:v.getUint32(15),P:v.getUint16(19),flags:b[21],sha:b.slice(22,54),name:dec.decode(b.subarray(55,55+n))};
  }

  /* sender: prepares a file, then fills codeword data on request */
  async function makeSender(bytes,name){
    const sha=await sha256(bytes);let data=bytes,flags=0;
    const z=await gzip(bytes);if(z&&z.length<bytes.length*0.95){data=z;flags|=1}
    const id=(Math.random()*4294967296)>>>0;
    return{name,bytes,data,sha,flags,id,origSize:bytes.length,
      /* called per frame layout: P = block size, kd = data room of each codeword (codeword 0 = manifest) */
      layout(plan){const S=Math.min(...plan.kd.slice(1)),P=S-2,K=Math.max(1,Math.ceil(data.length/P));
        const blocks=[];for(let i=0;i<K;i++){const b=new Uint8Array(P);b.set(data.subarray(i*P,Math.min(data.length,(i+1)*P)));blocks.push(b)}
        const man=packManifest({id,origSize:bytes.length,dataLen:data.length,K,P,flags,sha,name},plan.kd[0]);return{P,K,blocks,man,per:plan.L-1}},
      symbol(lay,sid){const nb=neighbours(sid,lay.K),out=new Uint8Array(lay.P+2);for(const j of nb){const b=lay.blocks[j];for(let k=0;k<lay.P;k++)out[k]^=b[k]}
        const c=crc16(out.subarray(0,lay.P));out[lay.P]=c>>8;out[lay.P+1]=c&255;return out}};
  }

  /* receiver: peeling decoder */
  function makeReceiver(){
    let man=null,known=null,nKnown=0,waiting=null,done=null,syms=0,dup=new Set(),crcBad=0;
    function reset(m){man=m;known=new Array(m.K).fill(null);nKnown=0;waiting=Array.from({length:m.K},()=>[]);done=null;syms=0;dup=new Set();crcBad=0}
    function solveFrom(queue){
      while(queue.length){const[j,blk]=queue.pop();if(known[j])continue;known[j]=blk;nKnown++;
        const w=waiting[j];waiting[j]=[];
        for(const s of w){if(s.left.size===0)continue;if(!s.left.has(j))continue;for(let k=0;k<man.P;k++)s.p[k]^=blk[k];s.left.delete(j);
          if(s.left.size===1){const r=s.left.values().next().value;s.left.clear();if(!known[r])queue.push([r,s.p])}}}
    }
    return{
      get man(){return man},get progress(){return man?(nKnown===man.K?1:Math.min(0.99,Math.max(nKnown,syms)/(man.K*1.05))):0},get symbols(){return syms},get crcBad(){return crcBad},get complete(){return!!man&&nKnown===man.K},
      manifest(b){const m=parseManifest(b);if(!m)return false;if(!man||m.id!==man.id)reset(m);return true},
      symbol(sid,b){if(!man||nKnown===man.K)return;if(b.length<man.P+2)return;const p=b.slice(0,man.P);
        if(((b[man.P]<<8)|b[man.P+1])!==crc16(p)){crcBad++;return}
        if(dup.has(sid))return;dup.add(sid);syms++;
        const nb=neighbours(sid,man.K),left=new Set();for(const j of nb){if(known[j]){for(let k=0;k<man.P;k++)p[k]^=known[j][k]}else left.add(j)}
        if(left.size===0)return;if(left.size===1){solveFrom([[left.values().next().value,p]]);return}
        const s={p,left};for(const j of left)waiting[j].push(s)},
      async finish(){if(done)return done;if(!this.complete)return null;
        const all=new Uint8Array(man.K*man.P);for(let i=0;i<man.K;i++)all.set(known[i],i*man.P);let data=all.subarray(0,man.dataLen);
        if(man.flags&1)data=await gunzip(data);const sha=await sha256(data);const ok=data.length===man.origSize&&sha.every((v,i)=>v===man.sha[i]);
        done={ok,name:man.name,bytes:data};return done}};
  }
  return{makeSender,makeReceiver,neighbours,crc16};
})();
if(typeof module!=='undefined')module.exports=SLFile;
