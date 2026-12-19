{
/* ================= layout ================= */
const W0=1600,H0=900,T=24,G=12,QZ=40;
const IX=T+G,IY=T+G,IW=W0-2*IX,IH=H0-2*IY;
const HN=64,HS=IW/HN;
const DY0=IY+HS+G,DY1=IY+IH-HS-G;
const PAL={2:[[0,0,0],[255,255,255]],4:[[0,0,0],[85,85,85],[170,170,170],[255,255,255]],8:[[0,0,0],[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255],[255,255,255]]};
const KF=[2,4,8],KC={2:0,4:1,8:2},BITS={2:1,4:2,8:3},ECCS=[16,32,48,64],TAG=32;
const geom=C=>{const s=IW/C,R=Math.floor((DY1-DY0)/s);return{C,R,s,y0:DY0+((DY1-DY0)-R*s)/2}};
const isTag=(c,C)=>c%TAG===0||c===C-1;

/* frame plan: which cells carry data, how bytes split into Reed-Solomon codewords */
const plans=new Map();
function plan(C,K,ecc){
  const key=C+'|'+K+'|'+ecc;if(plans.has(key))return plans.get(key);
  const{R}=geom(C),dcols=[];for(let c=0;c<C;c++)if(!isTag(c,C))dcols.push(c);
  const nCells=(R-2)*dcols.length,nbits=nCells*BITS[K],NB=nbits>>3,L=Math.max(1,Math.ceil(NB/255)),base=Math.floor(NB/L),extra=NB%L;
  const nsym=Math.min(ECCS[ecc],Math.floor(base/2)),lens=[],kd=[];let dataBytes=0;
  for(let i=0;i<L;i++){const n=base+(i<extra?1:0);lens.push(n);kd.push(n-nsym);dataBytes+=n-nsym}
  const cellIdx=new Int32Array(nCells);let j=0;for(let r=1;r<R-1;r++)for(const c of dcols)cellIdx[j++]=r*C+c;
  const p={C,K,ecc,R,nsym,L,lens,kd,NB,nbits,nCells,cellIdx,dataBytes,dcols};plans.set(key,p);return p;
}
function prng(seed){let x=(Math.imul(seed+1,2654435761)^0x9E3779B9)>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>=0)>>>24}}
/* expected frame content (test data + parity), cached */
const fcache=new Map();
/* file mode needs room for the manifest and at least one block */
const fileOk=(C,K,ecc)=>{const p=plan(C,K,ecc);return p.L>=2&&p.kd[0]>=80&&Math.min(...p.kd.slice(1))>=40};
function frameContent(frame,C,K,ecc,prov){
  const key=frame+'|'+C+'|'+K+'|'+ecc+'|'+(prov?prov.id:'t');let f=fcache.get(key);if(f)return f;
  const p=plan(C,K,ecc),rnd=prng(frame),bytes=new Uint8Array(p.NB),cws=[];
  let lay=null;if(prov){prov._lays=prov._lays||{};const lk=C+'|'+K+'|'+ecc;lay=prov._lays[lk]||(prov._lays[lk]=prov.layout(p))}
  for(let i=0;i<p.L;i++){const d=new Uint8Array(p.kd[i]);
    if(lay)d.set(i===0?lay.man:prov.symbol(lay,frame*(p.L-1)+i-1));else for(let j=0;j<d.length;j++)d[j]=rnd();const par=RS.encode(d,p.nsym);const cw=new Uint8Array(p.lens[i]);cw.set(d);cw.set(par,d.length);cws.push(cw);
    for(let j=0;j<cw.length;j++)bytes[i+p.L*j]=cw[j]}
  const sym=new Uint8Array(p.R*C),b=BITS[K];
  for(let c=0;c<C;c++){sym[c]=c%K;sym[(p.R-1)*C+c]=c%K}
  for(let r=1;r<p.R-1;r++){sym[r*C]=0;}
  for(let r=1;r<p.R-1;r++)for(let c=0;c<C;c++)if(isTag(c,C))sym[r*C+c]=(frame&1)?K-1:0;
  for(let i=0;i<p.nCells;i++){let v=0;for(let k=0;k<b;k++){const bit=i*b+k;v=(v<<1)|(bit<p.NB*8?(bytes[bit>>3]>>(7-(bit&7)))&1:0)}sym[p.cellIdx[i]]=v}
  f={sym,cws,plan:p};if(fcache.size>24)fcache.delete(fcache.keys().next().value);fcache.set(key,f);return f;
}
function crc16(bits){let c=0xFFFF;for(const b of bits){const t=((c>>15)&1)^b;c=(c<<1)&0xFFFF;if(t)c^=0x1021}return c}
function headerBits(frame,C,R,K,ecc,mode){
  const b=[];const put=(v,n)=>{for(let i=n-1;i>=0;i--)b.push((v>>>i)&1)};
  put(mode?14:13,4);put(KC[K],2);put(ecc,2);put(C,10);put(R,10);put(frame&0xFFFFF,20);put(crc16(b),16);return b;
}
function parseHeader(b){
  let p=0;const get=n=>{let v=0;for(let i=0;i<n;i++)v=(v<<1)|b[p++];return v};
  const mg=get(4);if(mg!==13&&mg!==14)return null;const kc=get(2);if(kc>2)return null;const ecc=get(2);
  const C=get(10),R=get(10),frame=get(20),crc=get(16);
  if(crc!==crc16(b.slice(0,48)))return null;
  if(C<8||geom(C).R!==R||R<3)return null;
  return{K:KF[kc],ecc,C,R,frame,mode:mg===14?1:0};
}

/* ================= sender drawing ================= */
const off1=document.createElement('canvas'),off2=document.createElement('canvas');
function renderFrame(ctx,cw,ch,frame,C,K,ecc,prov){
  const{R,s,y0}=geom(C),pal=PAL[K];
  const sc=Math.min(cw/(W0+2*QZ),ch/(H0+2*QZ)),ox=(cw-W0*sc)/2,oy=(ch-H0*sc)/2;
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle='#000';ctx.fillRect(0,0,cw,ch);
  ctx.fillStyle='#fff';ctx.fillRect(ox-QZ*sc,oy-QZ*sc,(W0+2*QZ)*sc,(H0+2*QZ)*sc);
  ctx.fillStyle='#000';ctx.fillRect(ox,oy,W0*sc,H0*sc);
  ctx.fillStyle='#fff';ctx.fillRect(ox+T*sc,oy+T*sc,(W0-2*T)*sc,(H0-2*T)*sc);
  const hb=headerBits(frame,C,R,K,ecc,prov?1:0);
  off1.width=HN;off1.height=1;const hc=off1.getContext('2d'),hd=hc.createImageData(HN,1);
  for(let i=0;i<HN;i++){const v=hb[i]?255:0;hd.data.set([v,v,v,255],i*4)}
  hc.putImageData(hd,0,0);
  ctx.drawImage(off1,ox+IX*sc,oy+IY*sc,IW*sc,HS*sc);
  ctx.drawImage(off1,ox+IX*sc,oy+(IY+IH-HS)*sc,IW*sc,HS*sc);
  off2.width=C;off2.height=R;const dc=off2.getContext('2d'),dd=dc.createImageData(C,R),d=dd.data;
  const{sym}=frameContent(frame,C,K,ecc,prov);
  for(let i=0;i<sym.length;i++){const q=pal[sym[i]],j=i*4;d[j]=q[0];d[j+1]=q[1];d[j+2]=q[2];d[j+3]=255}
  dc.putImageData(dd,0,0);
  ctx.drawImage(off2,ox+IX*sc,oy+y0*sc,IW*sc,R*s*sc);
}

/* ================= pixel sources ================= */
const SMALL=480;
function cpuSource(img){
  const{data,width:W,height:H}=img,f=Math.max(1,Math.round(W/SMALL)),sw=Math.floor(W/f),sh=Math.floor(H/f),o=f>>1;
  const V=new Uint8Array(sw*sh);
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){const i=((y*f+o)*W+x*f+o)*4;V[y*sw+x]=Math.max(data[i],data[i+1],data[i+2])}
  const bil=(x,y,out,k)=>{x=Math.max(0,Math.min(W-1.001,x));y=Math.max(0,Math.min(H-1.001,y));const xi=x|0,yi=y|0,fx=x-xi,fy=y-yi,i=(yi*W+xi)*4,j=i+W*4;
    for(let c=0;c<3;c++)out[k+c]=(data[i+c]*(1-fx)+data[i+4+c]*fx)*(1-fy)+(data[j+c]*(1-fx)+data[j+4+c]*fx)*fy};
  return{W,H,small:{V,sw,sh,fx:f,fy:f},
    pts(p){const n=p.length/2,out=new Float32Array(n*3);for(let i=0;i<n;i++)bil(p[2*i],p[2*i+1],out,3*i);return out},
    setDrift(d){this.drift=d},
    grid(h,C,R,s,y0,rS){const out=new Float32Array(C*R*3),offs=[[0,0],[rS,0],[-rS,0],[0,rS],[0,-rS]],t=new Float32Array(3),dr=this.drift;
      for(let r=0;r<R;r++)for(let c=0;c<C;c++){let a=0,b=0,d=0;let u0=IX+(c+.5)*s,v0=y0+(r+.5)*s;if(dr){const[x,y]=driftAt(dr,c,r);u0+=x*s;v0+=y*s}
        for(const[du,dv]of offs){const[x,y]=mapH(h,u0+du,v0+dv);bil(x,y,t,0);a+=t[0];b+=t[1];d+=t[2]}
        const k=(r*C+c)*3;out[k]=a/5;out[k+1]=b/5;out[k+2]=d/5}
      return out}};
}
let GL=null;
function gpuInit(){
  if(GL!==null)return GL;
  try{
    const cv=document.createElement('canvas'),gl=cv.getContext('webgl2',{antialias:false,preserveDrawingBuffer:false});
    if(!gl)return GL=false;
    const vs=`#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
    const head=`#version 300 es
precision highp float;uniform sampler2D img;uniform vec2 sz;uniform vec3 hx,hy,hw;out vec4 o;
vec3 at(vec2 q){return texture(img,(q+.5)/sz).rgb;}
uniform vec4 ds;
vec2 mp(vec2 uv){vec3 a=vec3(uv,1.);vec2 p=vec2(dot(hx,a),dot(hy,a))/dot(hw,a);if(ds.w!=0.){vec2 d=(p-ds.xy)/ds.z,o=d;for(int i=0;i<5;i++)o=d/(1.+ds.w*dot(o,o));p=ds.xy+o*ds.z;}return p;}
`;
    const fsGrid=head+`uniform float s,y0,ix,rS,useDr;uniform vec2 cr;uniform sampler2D dr;void main(){vec2 c=floor(gl_FragCoord.xy);vec2 uv=vec2(ix+(c.x+.5)*s,y0+(c.y+.5)*s);
if(useDr>0.)uv+=texture(dr,(c+.5)/cr).xy*s;
vec3 v=at(mp(uv))+at(mp(uv+vec2(rS,0.)))+at(mp(uv-vec2(rS,0.)))+at(mp(uv+vec2(0.,rS)))+at(mp(uv-vec2(0.,rS)));o=vec4(v/5.,1.);}`;
    const fsPts=head+`uniform highp sampler2D pts;uniform int pw;void main(){ivec2 c=ivec2(gl_FragCoord.xy);vec2 q=texelFetch(pts,c,0).xy;o=vec4(at(q),1.);}`;
    const fsCls=`#version 300 es
precision highp float;precision highp int;uniform sampler2D meas,refT,prev;uniform int K,NB,C,R,iter;uniform float beta,mixv;out vec4 o;
vec3 M(ivec2 p){return texelFetch(meas,p,0).rgb*255.;}
vec3 REF(int k,int b,float t){return mix(texelFetch(refT,ivec2(k+b*K,0),0).rgb,texelFetch(refT,ivec2(k+b*K,1),0).rgb,t);}
int PS(ivec2 p){return int(texelFetch(prev,p,0).r*255.+.5);}
bool ok(ivec2 q){return q.x>=0&&q.x<C&&q.y>=1&&q.y<=R-2;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int c=p.x,r=p.y;if(r<1||r>R-2){o=vec4(0.,.5,0.,1.);return;}
float t=float(r)/float(R-1);int bd=c*NB/C;vec3 m=M(p);ivec2 nbs[4]=ivec2[4](ivec2(-1,0),ivec2(1,0),ivec2(0,-1),ivec2(0,1));
if(K==2){float lo=dot(REF(0,bd,t),vec3(1./3.)),hi=dot(REF(1,bd,t),vec3(1./3.)),sp=max(8.,hi-lo),sm=0.,n=0.;
 for(int dy=-2;dy<=2;dy++)for(int dx=-2;dx<=2;dx++){ivec2 q=p+ivec2(dx,dy);if(ok(q)){sm+=dot(M(q),vec3(1./3.));n+=1.;}}
 float th=mixv*sm/n+(1.-mixv)*(lo+hi)*.5,nb=0.,nn=0.;
 if(iter>0)for(int j=0;j<4;j++){ivec2 q=p+nbs[j];if(ok(q)){nb+=float(PS(q));nn+=1.;}}
 nb=nn>0.?nb/nn-.5:0.;float x=(dot(m,vec3(1./3.))-th-beta*nb*sp)/sp;
 o=vec4(x>0.?1./255.:0.,clamp(x*40.+128.,0.,255.)/255.,0.,1.);return;}
vec3 adj=vec3(0.);float nn=0.;
if(iter>0)for(int j=0;j<4;j++){ivec2 q=p+nbs[j];if(!ok(q))continue;int qb=q.x*NB/C;float qt=float(q.y)/float(R-1);vec3 mn=vec3(0.);
 for(int k=0;k<8;k++){if(k>=K)break;mn+=REF(k,qb,qt);}adj+=REF(PS(q),qb,qt)-mn/float(K);nn+=1.;}
if(nn>0.)adj*=beta/nn;vec3 mm=m-adj;float b1=1e12,b2=1e12;int bk=0;
for(int k=0;k<8;k++){if(k>=K)break;vec3 d=mm-REF(k,bd,t);float dd=dot(d,d);if(dd<b1){b2=b1;b1=dd;bk=k;}else if(dd<b2)b2=dd;}
o=vec4(float(bk)/255.,clamp((sqrt(b2)-sqrt(b1))*.5,0.,255.)/255.,0.,1.);}`;
    const mk=(t,src)=>{const sh=gl.createShader(t);gl.shaderSource(sh,src);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh));return sh};
    const prog=fs=>{const pr=gl.createProgram();gl.attachShader(pr,mk(gl.VERTEX_SHADER,vs));gl.attachShader(pr,mk(gl.FRAGMENT_SHADER,fs));gl.bindAttribLocation(pr,0,'p');gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw new Error('link');return pr};
    const pg=prog(fsGrid),pp=prog(fsPts),pc=prog(fsCls);
    const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
    const ptex=gl.createTexture(),otex=gl.createTexture(),fb=gl.createFramebuffer();
    const sc=document.createElement('canvas'),sx=sc.getContext('2d',{willReadFrequently:true});
    const mt=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);for(const k of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);return t};
    const dtex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,dtex);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
    GL={gl,pg,pp,pc,tex,ptex,otex,fb,sc,sx,W:0,H:0,meas:mt(),decA:mt(),decB:mt(),refT:mt(),dtex,cr:''};return GL;
  }catch(e){console.warn('WebGL off',e);return GL=false}
}
function gpuSource(el,W,H){
  const g=gpuInit();if(!g)return null;const{gl}=g;
  let up=false;const upload=()=>{if(up)return;up=true;const t=now();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.tex);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,el);g.W=W;g.H=H;PROF.upload+=now()-t};
  if(O().eager)upload();
  const sw=SMALL,sh=Math.max(1,Math.round(SMALL*H/W));g.sc.width=sw;g.sc.height=sh;g.sx.drawImage(el,0,0,sw,sh);
  const sd=g.sx.getImageData(0,0,sw,sh).data,V=new Uint8Array(sw*sh);for(let i=0;i<sw*sh;i++)V[i]=Math.max(sd[4*i],sd[4*i+1],sd[4*i+2]);
  const target=(w,h)=>{gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,g.otex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,g.fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,g.otex,0);gl.viewport(0,0,w,h)};
  const read=(w,h,n)=>{const px=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);const out=new Float32Array(n*3);for(let i=0;i<n;i++){out[3*i]=px[4*i];out[3*i+1]=px[4*i+1];out[3*i+2]=px[4*i+2]}gl.bindFramebuffer(gl.FRAMEBUFFER,null);return out};
  let drift=null;
  const setDr=pr=>{const U=k=>gl.getUniformLocation(pr,k);if(!drift){gl.uniform1f(U('useDr'),0);return}
    const{PX,PY,du,dv}=drift,buf=new Float32Array(PX*PY*4);for(let i=0;i<PX*PY;i++){buf[4*i]=du[i];buf[4*i+1]=dv[i]}
    gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,g.dtex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,PX,PY,0,gl.RGBA,gl.FLOAT,buf);
    gl.uniform1i(U('dr'),7);gl.uniform1f(U('useDr'),1);gl.uniform2f(U('cr'),drift.C,drift.R);gl.activeTexture(gl.TEXTURE0)};
  const common=(pr,h)=>{gl.useProgram(pr);gl.uniform1i(gl.getUniformLocation(pr,'img'),0);gl.uniform2f(gl.getUniformLocation(pr,'sz'),W,H);
    {const d=h&&h.dist;const L=gl.getUniformLocation(pr,'ds');if(L)gl.uniform4f(L,d?d.cx:0,d?d.cy:0,d?d.rn:1,d&&d.k1?d.k1:0)}
    if(h){gl.uniform3f(gl.getUniformLocation(pr,'hx'),h[0],h[1],h[2]);gl.uniform3f(gl.getUniformLocation(pr,'hy'),h[3],h[4],h[5]);gl.uniform3f(gl.getUniformLocation(pr,'hw'),h[6],h[7],1)}};
  return{W,H,small:{V,sw,sh,fx:W/sw,fy:H/sh},
    pts(p){upload();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.tex);const n=p.length/2,pw=Math.min(1024,n),ph=Math.ceil(n/pw),buf=new Float32Array(pw*ph*2);buf.set(p);
      gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,g.ptex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,pw,ph,0,gl.RG,gl.FLOAT,buf);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      target(pw,ph);common(g.pp,null);gl.uniform1i(gl.getUniformLocation(g.pp,'pts'),2);gl.drawArrays(gl.TRIANGLES,0,3);return read(pw,ph,n)},
    classify(h,C,R,s,y0,rS,K,NB,calib,beta,mixv){upload();gl.activeTexture(gl.TEXTURE6);
      /* 1: sample every cell into a texture that stays on the graphics chip */
      const alloc=(t)=>{gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,C,R,0,gl.RGBA,gl.UNSIGNED_BYTE,null)};
      if(g.cr!==C+'x'+R){for(const t of[g.meas,g.decA,g.decB])alloc(t);g.cr=C+'x'+R}
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.tex);
      const into=t=>{gl.bindFramebuffer(gl.FRAMEBUFFER,g.fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);gl.viewport(0,0,C,R)};
      into(g.meas);common(g.pg,h);for(const[k,v]of[['s',s],['y0',y0],['ix',IX],['rS',rS]])gl.uniform1f(gl.getUniformLocation(g.pg,k),v);setDr(g.pg);gl.drawArrays(gl.TRIANGLES,0,3);
      /* 2: read only the two calibration rows back, work out the colour references */
      const row=y=>{const px=new Uint8Array(C*4);gl.readPixels(0,y,C,1,gl.RGBA,gl.UNSIGNED_BYTE,px);return px};
      const refs=calib(row(0),row(R-1));const rt=new Float32Array(K*NB*2*4);
      for(let side=0;side<2;side++)for(let b=0;b<NB;b++)for(let k=0;k<K;k++){const o=((side*K*NB)+b*K+k)*4,r=refs[side][b][k];rt[o]=r[0];rt[o+1]=r[1];rt[o+2]=r[2];rt[o+3]=1}
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,g.refT);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,K*NB,2,0,gl.RGBA,gl.FLOAT,rt);
      /* 3: classify every cell, then twice more with neighbour blur taken out */
      gl.useProgram(g.pc);const U=(k)=>gl.getUniformLocation(g.pc,k);
      gl.uniform1i(U('meas'),3);gl.uniform1i(U('refT'),4);gl.uniform1i(U('prev'),5);for(const[k,v]of[['K',K],['NB',NB],['C',C],['R',R]])gl.uniform1i(U(k),v);gl.uniform1f(U('beta'),beta);gl.uniform1f(U('mixv'),mixv);
      gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,g.meas);
      let src0=g.decB,dst=g.decA;
      for(let it=0;it<3;it++){gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,it?src0:g.decB);into(dst);gl.uniform1i(U('iter'),it);gl.drawArrays(gl.TRIANGLES,0,3);
        gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,null);[src0,dst]=[dst,src0]}
      into(src0);const px=new Uint8Array(C*R*4);gl.readPixels(0,0,C,R,gl.RGBA,gl.UNSIGNED_BYTE,px);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      const n=C*R,sym=new Uint8Array(n),conf=new Float32Array(n);
      for(let i=0;i<n;i++){sym[i]=px[4*i];conf[i]=K===2?(px[4*i+1]-128)/40:px[4*i+1]*2}
      return{sym,conf}},
    setDrift(d){drift=d},
    grid(h,C,R,s,y0,rS){upload();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.tex);target(C,R);common(g.pg,h);for(const[k,v]of[['s',s],['y0',y0],['ix',IX],['rS',rS]])gl.uniform1f(gl.getUniformLocation(g.pg,k),v);setDr(g.pg);
      gl.drawArrays(gl.TRIANGLES,0,3);return read(C,R,C*R)}};
}

/* ================= decoder ================= */
function solveH(src,dst){
  const A=[],B=[];
  for(let i=0;i<4;i++){const[u,v]=src[i],[x,y]=dst[i];A.push([u,v,1,0,0,0,-u*x,-v*x]);B.push(x);A.push([0,0,0,u,v,1,-u*y,-v*y]);B.push(y)}
  for(let i=0;i<8;i++){let mx=i;for(let r=i+1;r<8;r++)if(Math.abs(A[r][i])>Math.abs(A[mx][i]))mx=r;
    [A[i],A[mx]]=[A[mx],A[i]];[B[i],B[mx]]=[B[mx],B[i]];
    for(let r=0;r<8;r++)if(r!==i){const f=A[r][i]/A[i][i];for(let c=i;c<8;c++)A[r][c]-=f*A[i][c];B[r]-=f*B[i]}}
  const h=B.map((b,i)=>b/A[i][i]);h.push(1);return h;
}
function fitLine(p){
  if(p.length<6)return null;
  for(let pass=0;pass<2;pass++){let mx=0,my=0;for(const[x,y]of p){mx+=x;my+=y}mx/=p.length;my/=p.length;
    let sxx=0,sxy=0,syy=0;for(const[x,y]of p){sxx+=(x-mx)**2;sxy+=(x-mx)*(y-my);syy+=(y-my)**2}
    const th=0.5*Math.atan2(2*sxy,sxx-syy),nx=-Math.sin(th),ny=Math.cos(th),c=nx*mx+ny*my;
    if(pass===1)return[nx,ny,c];const q=p.filter(([x,y])=>Math.abs(nx*x+ny*y-c)<1.5);if(q.length>=6)p=q}
}
function meet(a,b){const d=a[0]*b[1]-a[1]*b[0];if(Math.abs(d)<1e-9)return null;return[(a[2]*b[1]-a[1]*b[2])/d,(a[0]*b[2]-a[2]*b[0])/d]}
/* lens bend model: ideal = c + (seen - c)(1 + k1 r^2); mapping goes ideal -> seen */
const toSeen=(d,x,y)=>{if(!d||!d.k1)return[x,y];const ix=(x-d.cx)/d.rn,iy=(y-d.cy)/d.rn;let ox=ix,oy=iy;for(let i=0;i<5;i++){const f=1+d.k1*(ox*ox+oy*oy);ox=ix/f;oy=iy/f}return[d.cx+ox*d.rn,d.cy+oy*d.rn]};
const toIdeal=(d,x,y)=>{if(!d||!d.k1)return[x,y];const ox=(x-d.cx)/d.rn,oy=(y-d.cy)/d.rn,f=1+d.k1*(ox*ox+oy*oy);return[d.cx+ox*f*d.rn,d.cy+oy*f*d.rn]};
const mapH=(h,u,v)=>{const w=h[6]*u+h[7]*v+1;return toSeen(h.dist,(h[0]*u+h[1]*v+h[2])/w,(h[3]*u+h[4]*v+h[5])/w)};

function locate(src){
  const{V,sw,sh,fx,fy}=src.small,hist=new Uint32Array(256);for(const v of V)hist[v]++;
  let sum=0,tot=sw*sh;for(let i=0;i<256;i++)sum+=i*hist[i];
  let sB=0,wB=0,best=0,thr=128;for(let i=0;i<256;i++){wB+=hist[i];if(!wB)continue;const wF=tot-wB;if(!wF)break;sB+=i*hist[i];const mB=sB/wB,mF=(sum-sB)/wF,bt=wB*wF*(mB-mF)**2;if(bt>best){best=bt;thr=i}}
  const lab=new Int32Array(sw*sh),stack=new Int32Array(sw*sh);let nl=0,pick=null;
  for(let s0=0;s0<sw*sh;s0++){
    if(lab[s0]||V[s0]>thr)continue;nl++;let sp=0;stack[sp++]=s0;lab[s0]=nl;
    let cnt=0,x0=sw,x1=0,y0=sh,y1=0,edge=false,tl=[0,0,1e9],tr=[0,0,-1e9],br=[0,0,-1e9],bl=[0,0,1e9];
    while(sp){const p=stack[--sp],x=p%sw,y=(p/sw)|0;cnt++;
      if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;if(!x||!y||x===sw-1||y===sh-1)edge=true;
      const a=x+y,b=x-y;if(a<tl[2])tl=[x,y,a];if(a>br[2])br=[x,y,a];if(b>tr[2])tr=[x,y,b];if(b<bl[2])bl=[x,y,b];
      if(x>0&&!lab[p-1]&&V[p-1]<=thr){lab[p-1]=nl;stack[sp++]=p-1}
      if(x<sw-1&&!lab[p+1]&&V[p+1]<=thr){lab[p+1]=nl;stack[sp++]=p+1}
      if(y>0&&!lab[p-sw]&&V[p-sw]<=thr){lab[p-sw]=nl;stack[sp++]=p-sw}
      if(y<sh-1&&!lab[p+sw]&&V[p+sw]<=thr){lab[p+sw]=nl;stack[sp++]=p+sw}}
    const area=(x1-x0+1)*(y1-y0+1);
    if(!edge&&area>0.04*sw*sh&&cnt/area<0.45&&(!pick||area>pick.area))pick={area,c:[tl,tr,br,bl]};
  }
  if(!pick)return null;
  let cs=pick.c.map(([x,y])=>[(x+.5)*fx,(y+.5)*fy]);
  /* refine each border edge at full resolution */
  const codeW=Math.hypot(cs[1][0]-cs[0][0],cs[1][1]-cs[0][1]),ringPx=codeW*T/W0;
  const D=Math.min(Math.max(4,3*fx+4),ringPx*0.8),NP=28,steps=[];for(let s=-D;s<=D+1e-6;s+=0.5)steps.push(s);
  const pts=new Float32Array(4*NP*steps.length*2),meta=[];let q=0;
  for(let k=0;k<4;k++){const a=cs[k],b=cs[(k+1)%4],len=Math.hypot(b[0]-a[0],b[1]-a[1]),dx=(b[0]-a[0])/len,dy=(b[1]-a[1])/len,nx=dy,ny=-dx;
    for(let j=0;j<NP;j++){const t=0.1+0.8*j/(NP-1),px=a[0]+t*(b[0]-a[0]),py=a[1]+t*(b[1]-a[1]);meta.push([k,px,py,nx,ny]);
      for(const s of steps){pts[q++]=px+s*nx;pts[q++]=py+s*ny}}}
  const rgb=src.pts(pts),side=[[],[],[],[]];
  for(let m=0;m<meta.length;m++){const[k,px,py,nx,ny]=meta[m],o=m*steps.length;let hit=null;
    const vv=i=>{const z=3*(o+i);return Math.max(rgb[z],rgb[z+1],rgb[z+2])};
    for(let i=1;i<steps.length;i++){const a=vv(i-1),b=vv(i);if(a<=thr&&b>thr){const h=steps[i-1]+0.5*(thr-a)/((b-a)||1);if(hit===null||Math.abs(h)<Math.abs(hit))hit=h}}
    if(hit!==null)side[k].push([px+hit*nx,py+hit*ny])}
  /* plumb-line lens fix: the border is straight in reality, so find the lens bend that makes its edges straight again */
  const W=src.W,H=src.H,dist={cx:W/2,cy:H/2,rn:Math.hypot(W/2,H/2),k1:0};
  const cost=k=>{const d={...dist,k1:k};let e=0;for(const pts of side){if(pts.length<6)return 1e18;const q=pts.map(([x,y])=>toIdeal(d,x,y));let mx=0,my=0;for(const[x,y]of q){mx+=x;my+=y}mx/=q.length;my/=q.length;
    let sxx=0,sxy=0,syy=0;for(const[x,y]of q){sxx+=(x-mx)**2;sxy+=(x-mx)*(y-my);syy+=(y-my)**2}const tr=sxx+syy,det=sxx*syy-sxy*sxy;e+=(tr/2-Math.sqrt(Math.max(0,tr*tr/4-det)))/q.length}return e};
  if(!O().noLens&&side.every(p=>p.length>=10)){let bk=0,bc=cost(0);const c0=bc;for(let k=-0.1;k<=0.1001;k+=0.0025){const c=cost(k);if(c<bc){bc=c;bk=k}}
    for(let k=bk-0.0025;k<=bk+0.0025;k+=0.0002){const c=cost(k);if(c<bc){bc=c;bk=k}}if(bc<c0*0.7&&Math.abs(bk)>0.0005)dist.k1=bk}
  const lines=side.map(pts=>fitLine(pts.map(([x,y])=>toIdeal(dist,x,y))));let seen=cs;
  if(lines.every(Boolean)){const nc=[];for(let k=0;k<4;k++){const p=meet(lines[(k+3)%4],lines[k]);if(!p)break;nc.push(p)}if(nc.length===4){cs=nc;seen=nc.map(([x,y])=>toSeen(dist,x,y))}}
  return{cs,seen,dist};
}
const UNIT=[[0,0],[W0,0],[W0,H0],[0,H0]];
/* local alignment: in a grid of patches, find the small shift that makes the squares sharpest (lens bend, bumps) */
function estimateDrift(src,h,C,R,s,y0){
  const PX=Math.max(2,Math.min(12,Math.round(C/50))),PY=Math.max(2,Math.min(8,Math.round(R/50))),B=6,ST=O().dstep??0.2,NS=O().dn??3,offs=[];
  for(let b=-NS;b<=NS;b++)for(let a=-NS;a<=NS;a++)offs.push([a*ST,b*ST]);
  const cells=[];for(let py=0;py<PY;py++)for(let px=0;px<PX;px++){const cx=Math.round((px+.5)/PX*C-B/2),cy=Math.round((py+.5)/PY*R-B/2),L=[];
    for(let r=Math.max(1,cy);r<Math.min(R-1,cy+B);r++)for(let c=Math.max(0,cx);c<Math.min(C,cx+B);c++)L.push([c,r]);cells.push(L)}
  let np=0;for(const L of cells)np+=L.length*offs.length;const p=new Float32Array(np*2);let q=0;
  for(const L of cells)for(const[du,dv]of offs)for(const[c,r]of L){const[x,y]=mapH(h,IX+(c+.5+du)*s,y0+(r+.5+dv)*s);p[q++]=x;p[q++]=y}
  const rgb=src.pts(p),du=new Float32Array(PX*PY),dv=new Float32Array(PX*PY);let k=0;
  for(let pi=0;pi<cells.length;pi++){const n=cells[pi].length,sc=new Float32Array(offs.length);
    for(let oi=0;oi<offs.length;oi++){let m=[0,0,0],v=0;const o=k;for(let j=0;j<n;j++)for(let ch=0;ch<3;ch++)m[ch]+=rgb[3*(o+j)+ch];for(let ch=0;ch<3;ch++)m[ch]/=n;
      for(let j=0;j<n;j++)for(let ch=0;ch<3;ch++){const d=rgb[3*(o+j)+ch]-m[ch];v+=d*d}sc[oi]=v;k+=n}
    let bi=0;for(let i=1;i<sc.length;i++)if(sc[i]>sc[bi])bi=i;const W=2*NS+1,mid=NS*W+NS;if(sc[bi]<sc[mid]*(O().dgain??1.08))bi=mid;const ax=bi%W,by=(bi/W)|0;
    const par=(l,c0,r)=>{const den=l-2*c0+r;return den<0?Math.max(-.5,Math.min(.5,0.5*(l-r)/den)):0};
    du[pi]=(ax-NS+(ax>0&&ax<W-1?par(sc[bi-1],sc[bi],sc[bi+1]):0))*ST;dv[pi]=(by-NS+(by>0&&by<W-1?par(sc[bi-W],sc[bi],sc[bi+W]):0))*ST}
  const med=a=>{const o=new Float32Array(a.length);for(let y=0;y<PY;y++)for(let x=0;x<PX;x++){const v=[];for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const xx=x+i,yy=y+j;if(xx>=0&&yy>=0&&xx<PX&&yy<PY)v.push(a[yy*PX+xx])}v.sort((a,b)=>a-b);o[y*PX+x]=v[v.length>>1]}return o};
  return{PX,PY,C,R,du:med(du),dv:med(dv)};
}
function driftAt(d,c,r){const fx=Math.max(0,Math.min(d.PX-1,(c+.5)/d.C*d.PX-.5)),fy=Math.max(0,Math.min(d.PY-1,(r+.5)/d.R*d.PY-.5)),x0=Math.floor(fx),y0=Math.floor(fy),x1=Math.min(d.PX-1,x0+1),y1=Math.min(d.PY-1,y0+1),ax=fx-x0,ay=fy-y0;
  const L=a=>(a[y0*d.PX+x0]*(1-ax)+a[y0*d.PX+x1]*ax)*(1-ay)+(a[y1*d.PX+x0]*(1-ax)+a[y1*d.PX+x1]*ax)*ay;return[L(d.du),L(d.dv)]}
function readHeaders(src,loc){const cs=loc.cs;
  for(let rot=0;rot<4;rot++){
    const h=solveH(UNIT,[0,1,2,3].map(i=>cs[(i+rot)%4]));h.dist=loc.dist;
    const uv=[[12,450],[W0-12,450],[800,12],[800,H0-12],[30,450],[W0-30,450],[400,30],[1200,H0-30]];
    for(let i=0;i<HN;i++)uv.push([IX+(i+.5)*HS,IY+HS/2]);for(let i=0;i<HN;i++)uv.push([IX+(i+.5)*HS,IY+IH-HS/2]);
    const p=new Float32Array(uv.length*2);uv.forEach(([u,v],i)=>{const[x,y]=mapH(h,u,v);p[2*i]=x;p[2*i+1]=y});
    const rgb=src.pts(p),L=i=>(rgb[3*i]+rgb[3*i+1]+rgb[3*i+2])/3;
    const dark=(L(0)+L(1)+L(2)+L(3))/4,lite=(L(4)+L(5)+L(6)+L(7))/4;if(lite-dark<25)continue;
    const th=(dark+lite)/2,bits=o=>{const b=[];for(let i=0;i<HN;i++)b.push(L(o+i)>th?1:0);return parseHeader(b)};
    const top=bits(8),bot=bits(8+HN);if(top||bot)return{h,top,bot};
  }
  return null;
}
const O=()=>window.__opt||{};
const PROF={grab:0,upload:0,find:0,read:0,repair:0,n:0};const now=()=>performance.now();
function decodeFrame(src){
  const tf=now(),up0=PROF.upload;const loc=locate(src);if(!loc){PROF.find+=now()-tf;return{ok:false,reason:'border'}}
  const cs=loc.seen;const hd=readHeaders(src,loc);PROF.find+=now()-tf-(PROF.upload-up0);if(!hd)return{ok:false,reason:'header',corners:cs};
  const tr0=now(),up1=PROF.upload;
  const{h,top,bot}=hd,hdr=top||bot;
  if(top&&bot&&(top.C!==bot.C||top.K!==bot.K||top.ecc!==bot.ecc||top.mode!==bot.mode))return{ok:false,reason:'header',corners:cs};
  const{K,C,R,ecc}=hdr,{s,y0}=geom(C),NB=Math.max(1,Math.min(8,Math.floor(C/(2*K))));
  const drift=O().noDrift?null:estimateDrift(src,h,C,R,s,y0);src.setDrift(drift);
  const tg=performance.now();const n=R*C;let sym,conf,tg2=tg,lastRefs=null;
  const mkRefs=(topRow,botRow,stride)=>{const refs=[0,1].map(()=>Array.from({length:NB},()=>Array.from({length:K},()=>[0,0,0,0])));
    for(const[ri,arr]of[[0,topRow],[1,botRow]])for(let c=0;c<C;c++){const r=refs[ri][Math.floor(c*NB/C)][c%K];r[0]+=arr[stride*c];r[1]+=arr[stride*c+1];r[2]+=arr[stride*c+2];r[3]++}
    for(const side of refs)for(const band of side)for(const r of band){r[0]/=r[3]||1;r[1]/=r[3]||1;r[2]/=r[3]||1}lastRefs=refs;return refs};
  if(src.classify&&!O().cpuCls){({sym,conf}=src.classify(h,C,R,s,y0,s*(O().rad??0.22),K,NB,(a,b)=>mkRefs(a,b,4),O().betaK??O().beta??0.5,O().mix??0.5));tg2=performance.now()}
  else{
  const g=src.grid(h,C,R,s,y0,s*(O().rad??0.22));tg2=performance.now();
  /* colour references from the two calibration rows, per column band */
  const refs=[0,1].map(()=>Array.from({length:NB},()=>Array.from({length:K},()=>[0,0,0,0])));
  for(const[ri,row]of[[0,0],[1,R-1]])for(let c=0;c<C;c++){const k=3*(row*C+c),r=refs[ri][Math.floor(c*NB/C)][c%K];r[0]+=g[k];r[1]+=g[k+1];r[2]+=g[k+2];r[3]++}
  for(const side of refs)for(const band of side)for(const r of band){r[0]/=r[3]||1;r[1]/=r[3]||1;r[2]/=r[3]||1}lastRefs=refs;
  sym=new Uint8Array(n);conf=new Float32Array(n);
  if(K===2){
    const LV=new Float32Array(n),TH=new Float32Array(n),SP=new Float32Array(n),w=O().w??2,mix=O().mix??0.5,beta=O().beta??0.5;
    for(let i=0;i<n;i++)LV[i]=(g[3*i]+g[3*i+1]+g[3*i+2])/3;
    const I=new Float64Array((R+1)*(C+1));for(let r=1;r<R-1;r++)for(let c=0;c<C;c++)I[(r+1)*(C+1)+c+1]=LV[r*C+c]+I[r*(C+1)+c+1]+I[(r+1)*(C+1)+c]-I[r*(C+1)+c];
    for(let r=1;r<R-1;r++){const t=r/(R-1),r0=Math.max(1,r-w),r1=Math.min(R-2,r+w);
      for(let c=0;c<C;c++){const c0=Math.max(0,c-w),c1=Math.min(C-1,c+w),lm=(I[(r1+1)*(C+1)+c1+1]-I[r0*(C+1)+c1+1]-I[(r1+1)*(C+1)+c0]+I[r0*(C+1)+c0])/((r1-r0+1)*(c1-c0+1));
        const bd=Math.floor(c*NB/C),a=refs[0][bd],b=refs[1][bd],L3=q=>(q[0]+q[1]+q[2])/3,lo=L3(a[0])*(1-t)+L3(b[0])*t,hi=L3(a[1])*(1-t)+L3(b[1])*t,i=r*C+c;
        TH[i]=mix*lm+(1-mix)*(lo+hi)/2;SP[i]=Math.max(8,hi-lo);sym[i]=LV[i]>TH[i]?1:0}}
    const nbr=(i,c,D)=>{let nb=0,nn=0;if(c>0){nb+=D[i-1];nn++}if(c<C-1){nb+=D[i+1];nn++}if(i>=2*C){nb+=D[i-C];nn++}if(i<(R-2)*C){nb+=D[i+C];nn++}return nn?nb/nn-0.5:0};
    let D=sym;for(let it=0;it<2;it++){const D2=new Uint8Array(n);for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c,x=(LV[i]-TH[i]-beta*nbr(i,c,D)*SP[i])/SP[i];conf[i]=x;D2[i]=x>0?1:0}D=D2}
    sym.set(D);
  }else{
    /* nearest calibrated colour, then repeat with each neighbour's blur bleed taken out */
    const beta=O().betaK??0.5,ref=new Float32Array(n*K*3),mean=new Float32Array(n*3);
    for(let r=1;r<R-1;r++){const t=r/(R-1);for(let c=0;c<C;c++){const i=r*C+c,bd=Math.floor(c*NB/C);
      for(let k=0;k<K;k++){const a=refs[0][bd][k],b=refs[1][bd][k];for(let ch=0;ch<3;ch++){const v=a[ch]+(b[ch]-a[ch])*t;ref[(i*K+k)*3+ch]=v;mean[i*3+ch]+=v/K}}}}
    const cls=(i,adj)=>{let b1=1e12,b2=1e12,bk=0;for(let k=0;k<K;k++){const o=(i*K+k)*3;const dr=g[3*i]-adj[0]-ref[o],dg=g[3*i+1]-adj[1]-ref[o+1],db=g[3*i+2]-adj[2]-ref[o+2],dd=dr*dr+dg*dg+db*db;if(dd<b1){b2=b1;b1=dd;bk=k}else if(dd<b2)b2=dd}sym[i]=bk;conf[i]=Math.sqrt(b2)-Math.sqrt(b1)};
    const z=[0,0,0];for(let r=1;r<R-1;r++)for(let c=0;c<C;c++)cls(r*C+c,z);
    for(let it=0;it<(beta?2:0);it++){const prev=sym.slice(),adj=[0,0,0];
      for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c;adj[0]=adj[1]=adj[2]=0;let nn=0;
        for(const j of[c>0?i-1:-1,c<C-1?i+1:-1,r>1?i-C:-1,r<R-2?i+C:-1]){if(j<0)continue;const o=(j*K+prev[j])*3;for(let ch=0;ch<3;ch++)adj[ch]+=ref[o+ch]-mean[j*3+ch];nn++}
        if(nn)for(let ch=0;ch<3;ch++)adj[ch]*=beta/nn;cls(i,adj)}}
  }
  }
  /* which frame each segment belongs to, from the black/white tag columns on both sides of it */
  const cands=[top&&top.frame,bot&&bot.frame].filter(v=>v!=null);
  const segs=[],qual=[];
  for(let r=1;r<R-1;r++)for(let c0=0;c0<C-1;c0+=TAG){const c1=Math.min(c0+TAG,C-1),tl=sym[r*C+c0]===K-1?1:sym[r*C+c0]===0?0:-1,tr=sym[r*C+c1]===K-1?1:sym[r*C+c1]===0?0:-1;
    if(tl<0||tl!==tr)continue;let fr=cands.find(v=>(v&1)===tl);
    if(fr==null)fr=top?top.frame+1:bot.frame-1;
    let q=0;for(let c=c0+1;c<c1;c++)q+=Math.abs(conf[r*C+c]);q/=Math.max(1,c1-c0-1);
    segs.push([fr,r,c0,c1]);qual.push(q)}
  /* drop strips that look blended (caught while the screen was changing): much weaker than this frame's typical strip */
  let floor=K===2?(O().floor??0.25):0;
  if(K>2&&lastRefs){let md=1e9;for(const band of lastRefs[0])for(let a=0;a<K;a++)for(let b=a+1;b<K;b++)md=Math.min(md,Math.hypot(band[a][0]-band[b][0],band[a][1]-band[b][1],band[a][2]-band[b][2]));floor=md*(O().floorK??0.12)}
  if(!O().noGate)for(let i=segs.length-1;i>=0;i--)if(qual[i]<floor){segs.splice(i,1);qual.splice(i,1)}
  if(qual.length>8&&!O().noGate){const srt=qual.slice().sort((a,b)=>a-b),med=srt[srt.length>>1],cut=med*(O().gate??0.4);
    for(let i=segs.length-1;i>=0;i--)if(qual[i]<cut)segs.splice(i,1)}
  PROF.read+=now()-tr0-(PROF.upload-up1);
  const pxSq=Math.hypot(cs[1][0]-cs[0][0],cs[1][1]-cs[0][1])/W0*IW/C,lensK=loc.dist.k1;
  if(window.__prof){window.__prof.grid+=tg2-tg;window.__prof.cls+=performance.now()-tg2;window.__prof.n++}
  return{ok:true,mode:hdr.mode,pxSq,lensK,drift,K,C,R,ecc,sym,conf,segs,torn:!top||!bot||top.frame!==bot.frame,frames:cands,corners:cs};
}

/* ================= assembler: combine captures, then real Reed-Solomon ================= */
function Assembler(){
  const rx=SLFile.makeReceiver();
  for(const k in PROF)PROF[k]=0;
  const open=new Map(),done=new Set(),st={bytesRx:0,mode:0,tDone:null,tOk0:null,tOk1:null,captures:0,noBorder:0,noHeader:0,torn:0,frames:0,framesOk:0,cwTotal:0,cwOk:0,cwBad:0,dataOk:0,dataSent:0,bitErr:0,bitTot:0,corrected:0,t0:null,t1:null,K:0,C:0,R:0,ecc:0,maxFrame:-1,minFrame:Infinity};
  function finalize(f,m){const t0r=now();
    const p=plan(m.C,m.K,m.ecc),exp=m.mode?null:frameContent(f,m.C,m.K,m.ecc),b=BITS[m.K],bytes=new Uint8Array(p.NB),bconf=new Float32Array(p.NB).fill(1e9);
    for(let i=0;i<p.nCells;i++){const ci=p.cellIdx[i],seen=m.seen[ci];let v,cf;
      if(m.K===2){v=m.soft[ci]>0?1:0;cf=seen?Math.abs(m.soft[ci]):-1}else{v=m.sym[ci];cf=seen?m.soft[ci]:-1}
      if(seen&&exp){st.bitTot+=b;let x=v^exp.sym[ci];while(x){st.bitErr+=x&1;x>>=1}}
      for(let k=0;k<b;k++){const bit=i*b+k;if(bit>=p.NB*8)break;const by=bit>>3;if((v>>(b-1-k))&1)bytes[by]|=1<<(7-(bit&7));if(cf<bconf[by])bconf[by]=cf}}
    let allOk=true;
    for(let i=0;i<p.L;i++){const n=p.lens[i],cw=new Uint8Array(n),cfs=new Float32Array(n);for(let j=0;j<n;j++){cw[j]=bytes[i+p.L*j];cfs[j]=bconf[i+p.L*j]}
      st.cwTotal++;st.dataSent+=p.kd[i];
      const order=[...Array(n).keys()].sort((a,b)=>cfs[a]-cfs[b]),unseen=order.filter(j=>cfs[j]<0);
      let res=-1,best=null;
      const maxE=p.nsym>>1;  /* keep half the repair bytes as a check, so a failed repair is caught instead of returning wrong data */
      for(const ne of[unseen.length,Math.max(unseen.length,p.nsym>>2),Math.max(unseen.length,p.nsym>>1)]){if(ne>maxE)continue;
        const t=cw.slice();res=RS.decode(t,p.nsym,order.slice(0,ne));if(res>=0){best=t;break}}
      if(res>=0&&m.mode){st.cwOk++;st.corrected+=res;st.bytesRx+=n;const d=best.subarray(0,p.kd[i]);
        if(i===0)rx.manifest(d);else{const P=rx.man?rx.man.P:0;if(P){rx.symbol(f*(p.L-1)+i-1,d.subarray(0,P+2));st.dataOk+=P}}}
      else if(res>=0){const good=best.subarray(0,p.kd[i]).every((v,j)=>v===exp.cws[i][j]);if(good){st.cwOk++;st.dataOk+=p.kd[i];st.corrected+=res}else{st.cwBad++;allOk=false}}else allOk=false}
    st.frames++;if(allOk)st.framesOk++;PROF.repair+=now()-t0r;
  }
  return{st,rx,
    add(r,t){st.captures++;if(st.t0===null)st.t0=t;st.t1=t;
      if(!r.ok){if(r.reason==='border')st.noBorder++;else st.noHeader++;return}
      if(r.torn)st.torn++;st.pxSum=(st.pxSum||0)+r.pxSq;st.pxN=(st.pxN||0)+1;st.lensSum=(st.lensSum||0)+r.lensK;if(st.tOk0===null)st.tOk0=t;st.tOk1=t;st.K=r.K;st.C=r.C;st.R=r.R;st.ecc=r.ecc;st.mode=r.mode;
      for(const[f,row,c0,c1]of r.segs){let m=open.get(f);
        if(!m){if(done.has(f)||f<0)continue;m={mode:r.mode,K:r.K,C:r.C,R:r.R,ecc:r.ecc,t,soft:new Float32Array(r.R*r.C),sym:new Uint8Array(r.R*r.C),seen:new Uint8Array(r.R*r.C)};open.set(f,m)}
        if(m.C!==r.C||m.K!==r.K||m.ecc!==r.ecc)continue;
        for(let c=c0+1;c<c1;c++){const i=row*r.C+c;if(r.K===2)m.soft[i]+=r.conf[i];else if(!m.seen[i]||r.conf[i]>m.soft[i]){m.soft[i]=r.conf[i];m.sym[i]=r.sym[i]}m.seen[i]=Math.min(255,m.seen[i]+1)}
        if(f>st.maxFrame)st.maxFrame=f;if(f<st.minFrame)st.minFrame=f}
      for(const[f,m]of open)if(f<st.maxFrame-6){finalize(f,m);open.delete(f);done.add(f)}
      if(st.mode&&rx.complete&&st.tDone===null)st.tDone=t;
    },
    finish(){for(const[f,m]of[...open].sort((a,b)=>a[0]-b[0]))finalize(f,m);open.clear();if(st.mode&&rx.complete&&st.tDone===null)st.tDone=st.tOk1;return this.summary()},
    summary(){const pf=PROF.n||1,timing={grab:PROF.grab/pf,upload:PROF.upload/pf,find:PROF.find/pf,read:PROF.read/pf,repair:PROF.repair/pf};const span=st.maxFrame>=st.minFrame?st.maxFrame-st.minFrame+1:0,dt=Math.max(1e-3,(st.tOk1??0)-(st.tOk0??0)),fps=span>1?(span-1)/dt:0,dur=dt+(fps?1/fps:1/30);
      const p=st.C?plan(st.C,st.K,st.ecc):null;
      const man=rx.man,tFile=st.tDone!=null&&st.tOk0!=null?Math.max(1e-3,st.tDone-st.tOk0+(fps?1/fps:1/30)):null;
      const fileInfo=st.mode?{name:man?man.name:'',size:man?man.origSize:0,progress:rx.progress,complete:rx.complete,tFile,blocks:man?man.K:0,got:rx.symbols}:null;
      const useB=st.mode?(tFile&&man?man.origSize/tFile:st.dataOk/dur):st.dataOk/dur;
      return{...st,fileInfo,timing,pxSq:st.pxN?st.pxSum/st.pxN:0,lensK:st.pxN?st.lensSum/st.pxN:null,found:st.captures?(st.captures-st.noBorder)/st.captures:0,span,senderFps:fps,dur,useBps:useB,rawBps:p?span*p.nbits/8/dur:0,ber:st.bitTot?st.bitErr/st.bitTot:0,nsym:p?p.nsym:0,ok:st.cwOk>0}}};
}

/* ================= drivers ================= */
function frameSource(el,W,H,cx,cv,forceCpu){
  const t=now();PROF.n++;
  if(!forceCpu&&!O().cpu){const g=gpuSource(el,W,H);if(g){PROF.grab+=now()-t;return g}}
  cx.drawImage(el,0,0,cv.width,cv.height);const c=cpuSource(cx.getImageData(0,0,cv.width,cv.height));PROF.grab+=now()-t;return c;
}
async function decodeVideo(file,onProg,onFrame){
  const v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';v.style.cssText='position:absolute;width:2px;height:2px;opacity:0;pointer-events:none';document.body.append(v);
  const url=URL.createObjectURL(file);v.src=url;
  await new Promise((res,rej)=>{v.onloadeddata=res;v.onerror=()=>rej(new Error('This browser could not open that video.'))});
  const sc=Math.min(1,3840/Math.max(v.videoWidth,v.videoHeight)),cv=document.createElement('canvas');cv.width=Math.round(v.videoWidth*sc);cv.height=Math.round(v.videoHeight*sc);
  const cx=cv.getContext('2d',{willReadFrequently:true}),A=Assembler();lastA=A;let ms=0,nf=0,fpsEst=30,lastMT=null;
  const step=t=>{const t0=performance.now();const src=frameSource(v,v.videoWidth,v.videoHeight,cx,cv);const r=decodeFrame(src);A.add(r,t);ms+=performance.now()-t0;nf++;onFrame&&onFrame(v,r)};
  if('requestVideoFrameCallback' in v){
    v.playbackRate=1;
    await new Promise(res=>{
      const cb=(now,m)=>{v.pause();if(lastMT!==null&&m.mediaTime>lastMT)fpsEst=fpsEst*0.8+0.2/Math.max(1/240,m.mediaTime-lastMT);lastMT=m.mediaTime;
        step(m.mediaTime);onProg(m.mediaTime/v.duration,A.summary());
        if(v.ended||v.currentTime>=v.duration-1e-3){res();return}
        v.requestVideoFrameCallback(cb);v.play().catch(()=>res())};
      v.requestVideoFrameCallback(cb);v.onended=()=>setTimeout(res,300);v.play().catch(()=>res());
    });
  }else{for(let t=0;t<v.duration;t+=1/30){v.currentTime=t;await new Promise(r=>v.onseeked=r);step(t);onProg(t/v.duration,A.summary())}}
  URL.revokeObjectURL(url);v.remove();
  const s=A.finish();s.meta={w:v.videoWidth,h:v.videoHeight,dur:v.duration,fps:fpsEst,decoded:nf,msPerFrame:ms/Math.max(1,nf),gpu:!!GL};return s;
}
/* test hook: feed still frames as if they came from a live camera */
async function feedFrames(urls,fps){
  const A=Assembler(),cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true});let ms=0;
  for(let i=0;i<urls.length;i++){const im=new Image();im.src=urls[i];await im.decode();cv.width=im.naturalWidth;cv.height=im.naturalHeight;
    const t0=performance.now();const src=frameSource(im,im.naturalWidth,im.naturalHeight,cx,cv);A.add(decodeFrame(src),i/fps);ms+=performance.now()-t0}
  const s=A.finish();s.meta={msPerFrame:ms/urls.length,gpu:!!GL&&!O().cpu};if(A.rx.complete){const f=await A.rx.finish();s.fileOk=f.ok;s.fileLen=f.bytes.length}return s;
}
window.__core={PAL,renderFrame,decodeFrame,decodeVideo,feedFrames,geom,plan,frameContent,Assembler};

/* ================= UI ================= */
const $=id=>document.getElementById(id);
const views=['home','send','receive'];
function route(){const hh=location.hash.slice(1);const v=views.includes(hh)?hh:'home';for(const x of views)$('v-'+x).hidden=x!==v;window.scrollTo(0,0)}
addEventListener('hashchange',route);route();
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{location.hash=b.dataset.go});
$('homeLink').onclick=e=>{e.preventDefault();location.hash=''};
const fmtSize=n=>n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+' MB':n>=1e3?(n/1e3).toFixed(n>=1e4?0:1)+' KB':n+' bytes';
const fmt=Bps=>Bps>=1e6?(Bps/1e6).toFixed(2)+' MB/s':(Bps/1e3).toFixed(Bps<1e4?1:0)+' KB/s';

const pv=$('preview');let pvF=0;
function drawPv(){const w=pv.clientWidth*devicePixelRatio,hh=pv.clientHeight*devicePixelRatio;if(!w)return;if(pv.width!==w){pv.width=w;pv.height=hh}renderFrame(pv.getContext('2d'),pv.width,pv.height,pvF++,64,2,1)}
drawPv();if(!matchMedia('(prefers-reduced-motion: reduce)').matches)setInterval(()=>{if(!$('v-home').hidden)drawPv()},450);

let K=2,hz=60,sendMode='file',prov=null,provName='';
$('modeSeg').onclick=e=>{const b=e.target.closest('button');if(!b)return;sendMode=b.dataset.m;press($('modeSeg'),b);$('fileRow').hidden=sendMode!=='file';upd()};
$('sendFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;$('fileInfo').textContent='Preparing…';
  const bytes=new Uint8Array(await f.arrayBuffer());prov=await SLFile.makeSender(bytes,f.name);provName=f.name;upd()};
const press=(g,b)=>{for(const x of g.children)x.setAttribute('aria-pressed',x===b)};
$('kSeg').onclick=e=>{const b=e.target.closest('button');if(!b)return;K=+b.dataset.k;press($('kSeg'),b);upd()};
$('preset').onclick=e=>{const b=e.target.closest('button');if(!b)return;const[k,c,hd,ec]=b.dataset.p.split(',').map(Number);K=k;press($('kSeg'),$('kSeg').querySelector(`[data-k="${k}"]`));$('cols').value=c;$('hold').value=hd;$('ecc').value=ec;press($('preset'),b);upd()};
function upd(){const C=+$('cols').value,ecc=+$('ecc').value,p=plan(C,K,ecc),fps=hz/+$('hold').value;
  if(sendMode==='file'){if(!prov)$('fileInfo').textContent='Pick any file: photo, document, video.';else if(!fileOk(C,K,ecc))$('fileInfo').textContent='Too few squares to carry a file. Use at least about 64 across.';
    else{const lay=prov.layout(p),fr=Math.ceil(lay.K*1.06/(p.L-1)),sec=fr/fps;$('fileInfo').textContent=`${provName} · ${fmtSize(prov.origSize)}${prov.flags&1?` (squeezed to ${fmtSize(prov.data.length)})`:''} · about ${sec<1?sec.toFixed(1):Math.round(sec)} s if every frame is caught`}}
  const pxSq=Math.min(screen.width/(W0+2*QZ),screen.height/(H0+2*QZ))*IW/C*devicePixelRatio;
  $('colsOut').textContent=C;$('cellsOut').textContent=`${C} × ${p.R} squares · ${(p.dataBytes/1000).toFixed(1)} KB of data per frame · each square is about ${pxSq.toFixed(1)} screen pixels`+(pxSq<3?' (too small for this screen)':'');
  $('rateOut').textContent=`Your screen refreshes about ${Math.round(hz)} times a second, so this flashes ${fps.toFixed(fps<10?1:0)} frames a second.`;
  $('maxOut').innerHTML=fmt(p.dataBytes*fps).replace(/ (\S+)$/,' <small>$1 of data</small>')}
$('cols').oninput=upd;$('hold').onchange=upd;$('ecc').onchange=upd;upd();
{let n=0,t0=0;const m=t=>{if(!n)t0=t;if(++n<61)requestAnimationFrame(m);else{hz=60000/(t-t0);upd()}};requestAnimationFrame(m)}

let running=false,wakeLock=null;
$('startBtn').onclick=async()=>{
  const st=$('stage'),c=$('sendCanvas');st.hidden=false;
  try{await st.requestFullscreen()}catch(e){}
  try{wakeLock=await navigator.wakeLock?.request('screen')}catch(e){}
  const C=+$('cols').value,hold=+$('hold').value,ecc=+$('ecc').value,ctx=c.getContext('2d');
  const useProv=sendMode==='file'?prov:null;if(sendMode==='file'&&(!prov||!fileOk(C,K,ecc))){st.hidden=true;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});$('fileInfo').textContent=prov?'Too few squares to carry a file. Use at least about 64 across.':'Pick a file first.';return}
  const fit=()=>{c.width=Math.round(innerWidth*devicePixelRatio);c.height=Math.round(innerHeight*devicePixelRatio)};fit();
  running=true;let tick=0,frame=0;$('stageNote').hidden=false;setTimeout(()=>{$('stageNote').hidden=true},2500);
  const loop=()=>{if(!running)return;if(c.width!==Math.round(innerWidth*devicePixelRatio))fit();if(tick++%hold===0)renderFrame(ctx,c.width,c.height,frame++,C,K,ecc,useProv);requestAnimationFrame(loop)};loop();
};
function stop(){if(!running)return;running=false;try{wakeLock&&wakeLock.release();wakeLock=null}catch(e){}$('stage').hidden=true;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})}
$('stage').onclick=stop;addEventListener('keydown',e=>{if(e.key==='Escape')stop()});
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&running)stop()});

/* receiver */
let lastText='';
const seen=$('seen'),sx=seen.getContext('2d');let lastDraw=0;
function showSeen(el,r){const now=performance.now();if(now-lastDraw<250)return;lastDraw=now;
  const w=el.videoWidth||el.naturalWidth||el.width,hh=el.videoHeight||el.naturalHeight||el.height;if(!w)return;
  seen.height=Math.round(seen.width*hh/w);sx.drawImage(el,0,0,seen.width,seen.height);
  if(r.corners){const k=seen.width/w;sx.strokeStyle='#ff4f00';sx.lineWidth=3;sx.beginPath();r.corners.forEach(([x,y],i)=>i?sx.lineTo(x*k,y*k):sx.moveTo(x*k,y*k));sx.closePath();sx.stroke()}}
function resetOut(msg){$('status').textContent=msg;$('prog').style.width='0';$('useOut').textContent='–';$('resBody').innerHTML='';$('copyBtn').disabled=true;$('verdict').textContent='Results appear here.'}
$('vid').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;resetOut('Decoding… keep this page open.');
  let res;try{res=await decodeVideo(file,(p,s)=>{$('prog').style.width=Math.min(100,p*100).toFixed(1)+'%';live(s)},showSeen)}catch(err){$('status').textContent=err.message;return}
  $('prog').style.width='100%';window.__lastResult=res;show(res,'Video');showFile(lastA);
};
function live(s){if(s.ok)$('useOut').innerHTML=fmt(s.useBps).replace(/ (\S+)$/,' <small>$1</small>')}
/* live camera */
let camStream=null,camRun=false;
$('camBtn').onclick=async()=>{
  if(camRun){camRun=false;return}
  resetOut('Asking for the camera…');
  const hiRes=$('camRes').value==='4k',[cw,ch]=hiRes?[3840,2160]:[1920,1080];
  const dev=$('camDev').value,base={width:{ideal:cw},height:{ideal:ch},...(dev?{deviceId:{exact:dev}}:{facingMode:{ideal:'environment'}})};
  /* iPhones only give 60 fps when it is demanded exactly, so ask for that first */
  try{camStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{...base,frameRate:{exact:60}}})}catch(e){camStream=null}
  if(!camStream)try{camStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{...base,frameRate:{ideal:60}}})}
  catch(err){$('status').innerHTML='The camera is blocked here. Open <a href="https://charleswishartmartin848-creator.github.io/Larder-web/sightline/#receive" target="_blank" rel="noopener">the Sightline website</a> in your phone\'s browser or use the Android app, or film a video and load it below.';return}
  const v=$('camVid');v.srcObject=camStream;v.hidden=false;await v.play();
  try{const devs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'),sel=$('camDev'),cur=sel.value;
    sel.innerHTML='<option value="">Automatic</option>'+devs.map((d,i)=>`<option value="${d.deviceId.replace(/"/g,'')}">${(d.label||'Camera '+(i+1)).replace(/[<>&"]/g,'')}</option>`).join('');sel.value=cur;$('camDevRow').hidden=devs.length<2}catch(e){}
  const tr=camStream.getVideoTracks()[0];try{await tr.applyConstraints({advanced:[{focusMode:'continuous'}]})}catch(e){}
  /* short exposure so each camera frame catches one screen frame, not a blur of two */
  let expo='auto';if($('camExp').checked){try{const cap=tr.getCapabilities?tr.getCapabilities():{};if(cap.exposureTime&&cap.exposureMode&&cap.exposureMode.includes('manual')){const want=Math.max(cap.exposureTime.min,Math.min(cap.exposureTime.max,40));await tr.applyConstraints({advanced:[{exposureMode:'manual',exposureTime:want}]});expo=`short (${(want/10).toFixed(1)} ms)`}else expo='auto (this phone does not allow changing it)'}catch(e){expo='auto (change refused)'}}
  const set=tr.getSettings?tr.getSettings():{};
  const cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true});cv.width=v.videoWidth;cv.height=v.videoHeight;
  const A=Assembler();lastA=A;camRun=true;$('camBtn').textContent='Stop';$('status').textContent=`Camera on: ${v.videoWidth} × ${v.videoHeight}${set.frameRate?' at '+Math.round(set.frameRate)+' fps':''}. Point it at the sender.`;
  let busy=false,n=0,ms=0,lastUi=0;const t0=performance.now();
  const cb=(now,m)=>{if(!camRun){finishCam(A,v,{n,ms,set,expo});return}
    if(!busy){busy=true;const a=performance.now();const r=decodeFrame(frameSource(v,v.videoWidth,v.videoHeight,cx,cv));A.add(r,(m&&m.mediaTime)||(now-t0)/1000);ms+=performance.now()-a;n++;showSeen(v,r);busy=false;
      if(A.rx.complete)camRun=false;
      if(now-lastUi>500){lastUi=now;const s=A.summary();live(s);if(s.fileInfo&&s.fileInfo.name){$('status').textContent=`Receiving ${s.fileInfo.name} (${fmtSize(s.fileInfo.size)}): ${Math.round(100*s.fileInfo.progress)}% · border found in ${Math.round(100*s.found)}% of frames`;$('prog').style.width=(100*s.fileInfo.progress).toFixed(1)+'%'}else $('status').textContent=`Live: border found in ${Math.round(100*s.found)}% of frames`+(s.pxSq?` · squares ${s.pxSq.toFixed(1)} camera pixels wide`:'')+` · ${s.frames} frames rebuilt, ${s.framesOk} fully correct · ${(ms/n).toFixed(0)} ms per frame`}}
    v.requestVideoFrameCallback?v.requestVideoFrameCallback(cb):requestAnimationFrame(t=>cb(t))};
  v.requestVideoFrameCallback?v.requestVideoFrameCallback(cb):requestAnimationFrame(t=>cb(t));
};
function finishCam(A,v,x){camStream.getTracks().forEach(t=>t.stop());v.hidden=true;$('camBtn').textContent='Use the camera (live)';
  const s=A.finish();s.meta={w:v.videoWidth,h:v.videoHeight,dur:s.dur,fps:x.set.frameRate||0,decoded:x.n,msPerFrame:x.ms/Math.max(1,x.n),gpu:!!GL,expo:x.expo};window.__lastResult=s;show(s,'Camera');showFile(A)}
let lastA=null,lastFile=null;
async function showFile(A){$('fileOut').hidden=true;if(!A||!A.st.mode)return;const fi=A.summary().fileInfo;
  if(!A.rx.complete){$('verdict').textContent=fi&&fi.name?`Got ${Math.round(100*fi.progress)}% of ${fi.name}. Keep the camera on the sender a little longer to finish it.`:'A file is being sent, but its details were not read yet. Hold the camera steady on the sender.';return}
  const r=await A.rx.finish();lastFile=r;$('fileOut').hidden=false;$('fileName').textContent=r.name;
  $('fileMeta').textContent=`${fmtSize(r.bytes.length)} · ${r.ok?'checked: perfect copy':'check FAILED: the file is damaged'}`+(fi.tFile?` · received in ${fi.tFile.toFixed(1)} s (${fmt(fi.size/fi.tFile)})`:'');
  const ext=(r.name.split('.').pop()||'').toLowerCase(),img=['jpg','jpeg','png','gif','webp','bmp'].includes(ext);
  if(img&&r.ok){$('filePrev').src=URL.createObjectURL(new Blob([r.bytes]));$('filePrev').hidden=false}else $('filePrev').hidden=true;
  $('saveBtn').disabled=!r.ok}
$('saveBtn').onclick=async()=>{if(!lastFile)return;const{name,bytes}=lastFile;
  const cap=window.Capacitor;
  if(cap&&cap.isNativePlatform&&cap.isNativePlatform()&&cap.Plugins&&cap.Plugins.Filesystem){
    let bin='';for(let i=0;i<bytes.length;i+=32768)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));
    try{const w=await cap.Plugins.Filesystem.writeFile({path:name,data:btoa(bin),directory:'CACHE'});await cap.Plugins.Share.share({title:name,files:[w.uri]})}catch(e){$('verdict').textContent='Could not save: '+e.message}
    return}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes]));a.download=name;document.body.append(a);a.click();a.remove()};
function show(r,kind){
  const m=r.meta,rows=[],add=(a,b)=>rows.push([a,b]);
  if(r.fileInfo){const fi=r.fileInfo;add('File',fi.name?`${fi.name} · ${fmtSize(fi.size)}`:'details not read yet');add('Received',fi.complete?`all of it in ${fi.tFile.toFixed(1)} s`:`${Math.round(100*fi.progress)}%`);add('Blocks caught',`${fi.got} for ${fi.blocks} needed`)}
  if(r.ok&&!r.fileInfo){
    add('Codewords fixed and verified',`${r.cwOk} of ${r.cwTotal}`);
    add('Wrong bits before correction',`${(100*r.ber).toFixed(3)}%`);
    add('Bytes repaired by error correction',r.corrected.toLocaleString());
    add('Frames fully correct',`${r.framesOk} of ${r.span}`);
    add('Raw speed on screen',fmt(r.rawBps));
    add('Settings found',`${r.K} colors · ${r.C} × ${r.R} squares · ${r.nsym} repair bytes per 255`);
    add('Sender speed',`${r.senderFps.toFixed(1)} frames a second`);
  }
  add(kind,`${m.w} × ${m.h} · about ${Math.round(m.fps)} fps`+(m.expo?` · exposure ${m.expo}`:''));
  add('Camera frames checked',`${r.captures} (${r.torn} caught mid-change)`);
  add('Border found in',`${Math.round(100*r.found)}% of frames`);
  if(r.pxSq)add('Each square on camera',`${r.pxSq.toFixed(1)} camera pixels wide`);
  if(r.lensK!=null)add('Lens bend corrected',Math.abs(r.lensK)<0.0005?'none needed':`${(r.lensK*100).toFixed(1)}% at the corners`);
  add('Decode time',`${m.msPerFrame.toFixed(0)} ms per frame${m.gpu?' (graphics chip)':''}`);
  const tm=r.timing;add('Time split (ms)',`grab ${tm.grab.toFixed(0)} · upload ${tm.upload.toFixed(0)} · find ${tm.find.toFixed(0)} · read ${tm.read.toFixed(0)} · repair ${tm.repair.toFixed(0)}`);
  $('resBody').innerHTML=rows.map(([a,b])=>`<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  let v;
  if(!r.ok){$('useOut').textContent='No data';
    v=r.noBorder>r.captures*0.5?'The decoder could not find the black border. Fit the whole code, including its white edge, in the frame and hold steady.':'The border was found, but no data could be repaired. Move closer, steady the phone, use fewer squares, or more error correction.';}
  else{$('useOut').innerHTML=fmt(r.useBps).replace(/ (\S+)$/,' <small>$1</small>');
    if(r.fileInfo)add('Codewords repaired',`${r.cwOk} of ${r.cwTotal}`);
    const okFrac=r.cwOk/r.cwTotal;
    if(okFrac>0.995&&r.ber<0.002)v='Clean link with room to spare. Push harder: more squares, a faster flash speed, or less error correction.';
    else if(okFrac>0.98)v='Working well. Error correction is fixing almost everything.';
    else if(r.ber>0.03)v='Too many wrong bits for the error correction. Use fewer squares, move closer, or turn up the error correction.';
    else v='Some data was lost. A fountain code would resend it automatically; to lose less, slow the flash speed or add error correction.';}
  $('verdict').textContent=v;$('status').textContent='Done.';
  $('resBody').innerHTML=rows.map(([a,b])=>`<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  lastText=['Sightline speed test',`Usable speed (verified): ${r.ok?fmt(r.useBps):'none'}`,...rows.map(([a,b])=>`${a}: ${b}`),v].join('\n');
  $('copyBtn').disabled=false;
}
$('copyBtn').onclick=async()=>{try{await navigator.clipboard.writeText(lastText);$('copyBtn').textContent='Copied'}catch(e){$('copyBtn').textContent='Copy failed: select the table instead'}};
}
