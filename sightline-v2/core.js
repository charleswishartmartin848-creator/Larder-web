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
/* how many column bands the codewords are kept within (newer format): a damaged area (rainbow moire, glare) then only spoils the codewords of its own band */
const BANDS=C=>1,bandsFor=C=>O().bands??BANDS(C);
function plan(C,K,ecc,B){B=B||1;
  const key=C+'|'+K+'|'+ecc+'|'+B;if(plans.has(key))return plans.get(key);
  const{R}=geom(C),dcols=[];for(let c=0;c<C;c++)if(!isTag(c,C))dcols.push(c);
  const nCells=(R-2)*dcols.length,nbits=nCells*BITS[K],NB=nbits>>3,L=Math.max(1,Math.ceil(NB/255)),base=Math.floor(NB/L),extra=NB%L;
  const nsym=Math.min(ECCS[ecc],Math.floor(base/2)),lens=[],kd=[];let dataBytes=0;
  for(let i=0;i<L;i++){const n=base+(i<extra?1:0);lens.push(n);kd.push(n-nsym);dataBytes+=n-nsym}
  const cellIdx=new Int32Array(nCells);let j=0;
  if(B<=1)for(let r=1;r<R-1;r++)for(const c of dcols)cellIdx[j++]=r*C+c;
  else for(let g=0;g<B;g++){const d0=Math.floor(g*dcols.length/B),d1=Math.floor((g+1)*dcols.length/B);for(let r=1;r<R-1;r++)for(let d=d0;d<d1;d++)cellIdx[j++]=r*C+dcols[d]}
  /* where byte j of codeword i sits in the frame's byte stream: interleaved across its group of codewords */
  const off=new Int32Array(L+1);for(let i=0;i<L;i++)off[i+1]=off[i]+lens[i];const bpos=new Int32Array(NB);
  const G=Math.max(1,Math.min(B,L));for(let g=0;g<G;g++){const i0=Math.floor(g*L/G),i1=Math.floor((g+1)*L/G),Lg=i1-i0,s0=off[i0];
    for(let i=i0;i<i1;i++)for(let jj=0;jj<lens[i];jj++)bpos[off[i]+jj]=s0+(i-i0)+Lg*jj}
  const p={C,K,ecc,R,nsym,L,lens,kd,NB,nbits,nCells,cellIdx,dataBytes,dcols,B,off,bpos};plans.set(key,p);return p;
}
function prng(seed){let x=(Math.imul(seed+1,2654435761)^0x9E3779B9)>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>=0)>>>24}}
/* expected frame content (test data + parity), cached */
const fcache=new Map();
/* file mode needs room for the manifest and at least one block */
const fileOk=(C,K,ecc)=>{const p=plan(C,K,ecc,bandsFor(C));return p.L>=2&&p.kd[0]>=80&&Math.min(...p.kd.slice(1))>=40};
function frameContent(frame,C,K,ecc,prov,B){B=B||1;
  const key=frame+'|'+C+'|'+K+'|'+ecc+'|'+B+'|'+(prov?prov.id:'t');let f=fcache.get(key);if(f)return f;
  const p=plan(C,K,ecc,B),rnd=prng(frame),bytes=new Uint8Array(p.NB),cws=[];
  let lay=null;if(prov){prov._lays=prov._lays||{};const lk=C+'|'+K+'|'+ecc;lay=prov._lays[lk]||(prov._lays[lk]=prov.layout(p))}
  for(let i=0;i<p.L;i++){const d=new Uint8Array(p.kd[i]);
    if(lay)d.set(i===0?lay.man:prov.symbol(lay,frame*(p.L-1)+i-1));else for(let j=0;j<d.length;j++)d[j]=rnd();const par=RS.encode(d,p.nsym);const cw=new Uint8Array(p.lens[i]);cw.set(d);cw.set(par,d.length);cws.push(cw);
    for(let j=0;j<cw.length;j++)bytes[p.bpos[p.off[i]+j]]=cw[j]}
  const sym=new Uint8Array(p.R*C),b=BITS[K];
  for(let c=0;c<C;c++){sym[c]=c%K;sym[(p.R-1)*C+c]=c%K}
  for(let r=1;r<p.R-1;r++){sym[r*C]=0;}
  for(let r=1;r<p.R-1;r++)for(let c=0;c<C;c++)if(isTag(c,C))sym[r*C+c]=(frame&1)?K-1:0;
  for(let i=0;i<p.nCells;i++){let v=0;for(let k=0;k<b;k++){const bit=i*b+k;v=(v<<1)|(bit<p.NB*8?(bytes[bit>>3]>>(7-(bit&7)))&1:0)}sym[p.cellIdx[i]]=v}
  f={sym,cws,plan:p};if(fcache.size>24)fcache.delete(fcache.keys().next().value);fcache.set(key,f);return f;
}
function crc16(bits){let c=0xFFFF;for(const b of bits){const t=((c>>15)&1)^b;c=(c<<1)&0xFFFF;if(t)c^=0x1021}return c}
function headerBits(frame,C,R,K,ecc,mode,B){
  const b=[];const put=(v,n)=>{for(let i=n-1;i>=0;i--)b.push((v>>>i)&1)};
  put(B>1?(mode?12:11):(mode?14:13),4);put(KC[K],2);put(ecc,2);put(C,10);put(R,10);put(frame&0xFFFFF,20);put(crc16(b),16);return b;
}
function parseHeader(b){
  let p=0;const get=n=>{let v=0;for(let i=0;i<n;i++)v=(v<<1)|b[p++];return v};
  const mg=get(4);if(mg<11||mg>14)return null;const kc=get(2);if(kc>2)return null;const ecc=get(2);
  const C=get(10),R=get(10),frame=get(20),crc=get(16);
  if(crc!==crc16(b.slice(0,48)))return null;
  if(C<8||geom(C).R!==R||R<3)return null;
  return{K:KF[kc],ecc,C,R,frame,mode:mg===14||mg===12?1:0,B:mg<=12?bandsFor(C):1};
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
  const B=bandsFor(C),hb=headerBits(frame,C,R,K,ecc,prov?1:0,B);
  off1.width=HN;off1.height=1;const hc=off1.getContext('2d'),hd=hc.createImageData(HN,1);
  for(let i=0;i<HN;i++){const v=hb[i]?255:0;hd.data.set([v,v,v,255],i*4)}
  hc.putImageData(hd,0,0);
  ctx.drawImage(off1,ox+IX*sc,oy+IY*sc,IW*sc,HS*sc);
  ctx.drawImage(off1,ox+IX*sc,oy+(IY+IH-HS)*sc,IW*sc,HS*sc);
  off2.width=C;off2.height=R;const dc=off2.getContext('2d'),dd=dc.createImageData(C,R),d=dd.data;
  const{sym}=frameContent(frame,C,K,ecc,prov,B);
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
function solveLin(A,b,m){A=Float64Array.from(A);b=Float64Array.from(b);for(let i=0;i<m;i++){let mx=i;for(let r=i+1;r<m;r++)if(Math.abs(A[r*m+i])>Math.abs(A[mx*m+i]))mx=r;if(Math.abs(A[mx*m+i])<1e-12)return null;
  if(mx!==i){for(let c=0;c<m;c++){const t=A[i*m+c];A[i*m+c]=A[mx*m+c];A[mx*m+c]=t}const t=b[i];b[i]=b[mx];b[mx]=t}
  for(let r=i+1;r<m;r++){const f=A[r*m+i]/A[i*m+i];if(!f)continue;for(let c=i;c<m;c++)A[r*m+c]-=f*A[i*m+c];b[r]-=f*b[i]}}
  const x=new Float64Array(m);for(let i=m-1;i>=0;i--){let v=b[i];for(let c=i+1;c<m;c++)v-=A[i*m+c]*x[c];x[i]=v/A[i*m+i]}return x}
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

function findRings(src,withQZ){
  const{V,sw,sh,fx,fy}=src.small,hist=new Uint32Array(256);for(const v of V)hist[v]++;
  let sum=0,tot=sw*sh;for(let i=0;i<256;i++)sum+=i*hist[i];
  let sB=0,wB=0,best=0,thr=128;for(let i=0;i<256;i++){wB+=hist[i];if(!wB)continue;const wF=tot-wB;if(!wF)break;sB+=i*hist[i];const mB=sB/wB,mF=(sum-sB)/wF,bt=wB*wF*(mB-mF)**2;if(bt>best){best=bt;thr=i}}
  src.small.thr=thr;
  const lab=new Int32Array(sw*sh),stack=new Int32Array(sw*sh);
  /* a corner sitting on the image edge was cut off: rebuild it from the other three */
  /* the corner lies outside the picture: extend the two sides that run into the image edge (through the points where they leave it) until they meet */
  const fixCut=(c,ex)=>{const bad=c.map(([x,y])=>x<=2||y<=2||x>=sw-3||y>=sh-3);if(O().noPara||bad.filter(Boolean).length!==1)return c;const k=bad.indexOf(true),a=c[(k+3)%4],b=c[(k+1)%4];
    const[x,y]=c[k],e=x<=2?ex[0]:y<=2?ex[1]:x>=sw-3?ex[2]:ex[3];if(!e||e[0]>e[1])return c;
    const P=t=>x<=2?[0,t]:y<=2?[t,0]:x>=sw-3?[sw-1,t]:[t,sh-1],p1=P(e[0]),p2=P(e[1]),d=(u,v)=>Math.hypot(u[0]-v[0],u[1]-v[1]);
    const[ea,eb]=d(a,p1)+d(b,p2)<=d(a,p2)+d(b,p1)?[p1,p2]:[p2,p1];
    const line=(p,q)=>[q[1]-p[1],p[0]-q[0],(q[1]-p[1])*p[0]+(p[0]-q[0])*p[1]],m=meet(line(a,ea),line(b,eb));
    if(!m||!isFinite(m[0])||d(m,c[k])>sw)return c;const nc=c.slice();nc[k]=m;return nc};
  /* label every connected region on one side of the threshold; keep the big, hollow ones (ring-shaped) */
  const M=new Uint8Array(sw*sh);for(let p=0;p<sw*sh;p++)M[p]=V[p]<=thr?1:0;
  const blobs=(dark,maxFill)=>{lab.fill(0);let nl=0;const out=[],want=dark?1:0,isIn=p=>M[p]===want;
    for(let s0=0;s0<sw*sh;s0++){
      if(lab[s0]||!isIn(s0))continue;nl++;let sp=0;stack[sp++]=s0;lab[s0]=nl;
      let cnt=0,x0=sw,x1=0,y0=sh,y1=0,ex=[[1e9,-1],[1e9,-1],[1e9,-1],[1e9,-1]],tl=[0,0,1e9],tr=[0,0,-1e9],br=[0,0,-1e9],bl=[0,0,1e9];
      while(sp){const p=stack[--sp],x=p%sw,y=(p/sw)|0;cnt++;
        if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
        if(x<=1){ex[0][0]=Math.min(ex[0][0],y);ex[0][1]=Math.max(ex[0][1],y)}if(y<=1){ex[1][0]=Math.min(ex[1][0],x);ex[1][1]=Math.max(ex[1][1],x)}
        if(x>=sw-2){ex[2][0]=Math.min(ex[2][0],y);ex[2][1]=Math.max(ex[2][1],y)}if(y>=sh-2){ex[3][0]=Math.min(ex[3][0],x);ex[3][1]=Math.max(ex[3][1],x)}
        const a=x+y,b=x-y;if(a<tl[2])tl=[x,y,a];if(a>br[2])br=[x,y,a];if(b>tr[2])tr=[x,y,b];if(b<bl[2])bl=[x,y,b];
        if(x>0&&!lab[p-1]&&isIn(p-1)){lab[p-1]=nl;stack[sp++]=p-1}
        if(x<sw-1&&!lab[p+1]&&isIn(p+1)){lab[p+1]=nl;stack[sp++]=p+1}
        if(y>0&&!lab[p-sw]&&isIn(p-sw)){lab[p-sw]=nl;stack[sp++]=p-sw}
        if(y<sh-1&&!lab[p+sw]&&isIn(p+sw)){lab[p+sw]=nl;stack[sp++]=p+sw}}
      const area=(x1-x0+1)*(y1-y0+1),sides=(x0===0)+(y0===0)+(x1===sw-1)+(y1===sh-1);
      /* a blob touching 3+ image sides is the room around the screen, not the code; one touching side is fine (part of the code out of view) */
      if(area>0.04*sw*sh&&cnt/area<maxFill&&sides<(O().edgeOld?1:3))out.push({area,sides,c:fixCut([tl,tr,br,bl],ex).map(([x,y])=>[(x+.5)*fx,(y+.5)*fy])})}
    return out};
  /* candidates: dark border rings, and white margins (mapped in to where the border must be); the code is the biggest such shape,
     smaller ones are clumps of dark squares inside the data */
  const all=blobs(true,0.45);
  if(withQZ&&!O().noQZ){const QU=[[-QZ,-QZ],[W0+QZ,-QZ],[W0+QZ,H0+QZ],[-QZ,H0+QZ]];
    for(const q of blobs(false,0.6)){const hq=solveH(QU,q.c);if(hq.some(v=>!isFinite(v)))continue;
      all.push({area:q.area,sides:q.sides,qz:1,c:UNIT.map(([u,v])=>{const w=hq[6]*u+hq[7]*v+1;return[(hq[0]*u+hq[1]*v+hq[2])/w,(hq[3]*u+hq[4]*v+hq[5])/w]})})}}
  /* best: a dark border fully in view that is about as big as the biggest shape (its corners are measured, not rebuilt) */
  const mx=Math.max(0,...all.map(d=>d.area)),good=d=>!d.qz&&!d.sides&&d.area>=0.5*mx;
  all.sort(O().oldOrder?((a,b)=>a.sides-b.sides||b.area-a.area):((a,b)=>good(b)-good(a)||b.area-a.area));
  const cands=all.map(d=>d.c);
  return cands.slice(0,O().maxCands??3);
}
function locate(src,cs0){
  const thr=src.small.thr,fx=src.small.fx;let cs=cs0;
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
    /* local threshold halfway between this profile's dark (ring) and bright (margin) levels, so vignetting and glare don't shift the edge */
    let lo=1e9,hi=-1e9;for(let i=0;i<steps.length;i++){const v=vv(i);if(v<lo)lo=v;if(v>hi)hi=v}const th=O().gthr?thr:(hi-lo>20?(lo+hi)/2:thr);
    for(let i=1;i<steps.length;i++){const a=vv(i-1),b=vv(i);if(a<=th&&b>th){const h=steps[i-1]+0.5*(th-a)/((b-a)||1);if(hit===null||Math.abs(h)<Math.abs(hit))hit=h}}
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
  let lap=now();const L=k=>{const t=now();const P=window.__prof;if(P)P['t_'+k]=(P['t_'+k]||0)+t-lap;lap=t};
  const tf=now(),up0=PROF.upload;L('grab');/* quick search first (dark border shapes only); the slower white-margin search only when that finds nothing readable */
  let loc=null,hd=null;
  /* the code rarely jumps between camera frames: start from where it was last time, and only search the whole picture if that fails */
  if(!O().noTrack&&self.__lastCs&&src.W===self.__lastWH){loc=locate(src,self.__lastCs);hd=readHeaders(src,loc);if(!hd)loc=null;L('track')}
  let rings=hd?[]:findRings(src,!O().qzLazy);L('rings');const tried=new Set(rings.map(c=>c.join()));
  for(let pass=0;pass<2&&!hd;pass++){if(pass){rings=findRings(src,true).filter(c=>!tried.has(c.join()));L('rings')}
  for(const rc of rings){loc=locate(src,rc);hd=readHeaders(src,loc);if(hd)break;
    /* rough start: refine again from the corners the first pass found */
    if(!O().noRe){loc=locate(src,loc.cs);hd=readHeaders(src,loc);if(hd)break}}}
  if(!loc){PROF.find+=now()-tf;return{ok:false,reason:'border'}}
  if(hd&&!O().noRefine2){const l2=locate(src,loc.cs),h2=readHeaders(src,l2);if(h2){loc=l2;hd=h2}}
  L('header');const cs=loc.seen;self.__lastCs=hd?loc.cs:null;self.__lastWH=src.W;PROF.find+=now()-tf-(PROF.upload-up0);if(!hd)return{ok:false,reason:'header',corners:cs};
  const tr0=now(),up1=PROF.upload;
  const{h,top,bot}=hd,hdr=top||bot;
  if(top&&bot&&(top.C!==bot.C||top.K!==bot.K||top.ecc!==bot.ecc||top.mode!==bot.mode||top.B!==bot.B))return{ok:false,reason:'header',corners:cs};
  const{K,C,R,ecc}=hdr,{s,y0}=geom(C),NB=Math.max(1,Math.min(8,Math.floor(C/(2*K))));
  const drift=O().noDrift?null:estimateDrift(src,h,C,R,s,y0);src.setDrift(drift);L('drift');
  const tg=performance.now();const n=R*C;let sym,conf,tg2=tg,lastRefs=null;
  const mkRefs=(topRow,botRow,stride)=>{const refs=[0,1].map(()=>Array.from({length:NB},()=>Array.from({length:K},()=>[0,0,0,0])));
    for(const[ri,arr]of[[0,topRow],[1,botRow]])for(let c=0;c<C;c++){const r=refs[ri][Math.floor(c*NB/C)][c%K];r[0]+=arr[stride*c];r[1]+=arr[stride*c+1];r[2]+=arr[stride*c+2];r[3]++}
    for(const side of refs)for(const band of side)for(const r of band){r[0]/=r[3]||1;r[1]/=r[3]||1;r[2]/=r[3]||1}lastRefs=refs;return refs};
  if(src.classify&&!O().cpuCls&&O().eq===0){({sym,conf}=src.classify(h,C,R,s,y0,s*(O().rad??0.22),K,NB,(a,b)=>mkRefs(a,b,4),O().betaK??O().beta??0.5,O().mix??0.5));tg2=performance.now()}
  else{
  const g=src.grid(h,C,R,s,y0,s*(O().rad??0.22));tg2=performance.now();L('grid');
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
    L('cls');if(O().eq!==0){
      /* equaliser: learn how much each neighbour's light leaks into a square (from this frame's own data), then subtract it */
      const E=O().eqR??1,taps=[];for(let dy=-E;dy<=E;dy++)for(let dx=-E;dx<=E;dx++)taps.push([dx,dy]);const T=taps.length,m=T+1,ci=taps.findIndex(([a,b])=>!a&&!b);
      const y=new Float32Array(n),X=new Float32Array(n);
      for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c;y[i]=(LV[i]-TH[i])/SP[i];X[i]=sym[i]?1:-1}
      for(let c=0;c<C;c++){X[c]=(c%2)?1:-1;X[(R-1)*C+c]=(c%2)?1:-1}
      let ok=true;
      /* one leak pattern per region of the code, because focus and alignment differ across the frame */
      const RX=Math.max(1,Math.min(O().eqRX??4,Math.floor(C/40))),RY=Math.max(1,Math.min(O().eqRY??3,Math.floor(R/30))),NRg=RX*RY;
      const RG=new Int32Array(n);for(let r=0;r<R;r++)for(let c=0;c<C;c++)RG[r*C+c]=Math.min(RY-1,Math.floor(r*RY/R))*RX+Math.min(RX-1,Math.floor(c*RX/C));
      /* decisions in a padded grid, so neighbour lookups need no edge checks */
      const Cp=C+2*E,Xp=new Float32Array((R+2*E)*Cp),OF=new Int32Array(T);for(let j=0;j<T;j++)OF[j]=taps[j][1]*Cp+taps[j][0];
      const P=(r,c)=>(r+E)*Cp+c+E;for(let r=0;r<R;r++)for(let c=0;c<C;c++)Xp[P(r,c)]=X[r*C+c];
      const sub=O().eqSub2??2,f=new Float64Array(m);
      for(let it=0;it<(O().eqIt??3)&&ok;it++){
        const As=new Float64Array(NRg*m*m),bs=new Float64Array(NRg*m);
        for(let r=1;r<R-1;r++)for(let c=(r%sub);c<C;c+=sub){const i=r*C+c,q=RG[i],ao=q*m*m,bo=q*m,pb=P(r,c),yi=y[i];for(let j=0;j<T;j++)f[j]=Xp[pb+OF[j]];f[T]=1;
          for(let a2=0;a2<m;a2++){const fa=f[a2];if(!fa)continue;bs[bo+a2]+=fa*yi;const row=ao+a2*m;for(let b2=a2;b2<m;b2++)As[row+b2]+=fa*f[b2]}}
        const ks=[];for(let q=0;q<NRg;q++){const A=As.subarray(q*m*m,(q+1)*m*m);for(let a2=0;a2<m;a2++)for(let b2=0;b2<a2;b2++)A[a2*m+b2]=A[b2*m+a2];for(let a2=0;a2<m;a2++)A[a2*m+a2]+=1e-3;ks.push(solveLin(A,bs.subarray(q*m,(q+1)*m),m))}
        if(ks.some(k=>!k||k[ci]<=0.05)){ok=it>0;break}
        const Z=new Float32Array(n);
        for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c,k=ks[RG[i]],pb=P(r,c);let z=y[i]-k[T];for(let j=0;j<T;j++)if(j!==ci)z-=k[j]*Xp[pb+OF[j]];z/=k[ci];Z[i]=z;conf[i]=z}
        for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c,v=Z[i]>0?1:-1;X[i]=v;Xp[P(r,c)]=v}}
      if(ok)for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c;sym[i]=X[i]>0?1:0}
    }
  }else{
    /* nearest calibrated colour, then repeat with each neighbour's blur bleed taken out */
    const beta=O().betaK??0.5,K3=K*3,RB=new Float32Array(R*NB*K3),MB=new Float32Array(R*NB*3),BD=new Int32Array(C);
    /* expected colours per row and column band (they only change slowly across the code), not per square */
    for(let c=0;c<C;c++)BD[c]=Math.floor(c*NB/C);
    for(let r=1;r<R-1;r++){const t=r/(R-1);for(let bd=0;bd<NB;bd++){const o=(r*NB+bd)*K3,om=(r*NB+bd)*3;
      for(let k=0;k<K;k++){const a=refs[0][bd][k],b=refs[1][bd][k];for(let ch=0;ch<3;ch++){const v=a[ch]+(b[ch]-a[ch])*t;RB[o+k*3+ch]=v;MB[om+ch]+=v/K}}}}
    const cls=(i,r,c,a0,a1,a2)=>{const o=(r*NB+BD[c])*K3,v0=g[3*i]-a0,v1=g[3*i+1]-a1,v2=g[3*i+2]-a2;let b1=1e12,b2=1e12,bk=0;
      for(let k=0;k<K;k++){const p=o+k*3,dr=v0-RB[p],dg=v1-RB[p+1],db=v2-RB[p+2],dd=dr*dr+dg*dg+db*db;if(dd<b1){b2=b1;b1=dd;bk=k}else if(dd<b2)b2=dd}
      sym[i]=bk;conf[i]=Math.sqrt(b2)-Math.sqrt(b1)};
    for(let r=1;r<R-1;r++)for(let c=0;c<C;c++)cls(r*C+c,r,c,0,0,0);
    /* how far neighbour j's colour pulls its neighbours away from neutral */
    const pull=(j,r,c,prev,out)=>{const o=(r*NB+BD[c])*K3+prev[j]*3,om=(r*NB+BD[c])*3;out[0]+=RB[o]-MB[om];out[1]+=RB[o+1]-MB[om+1];out[2]+=RB[o+2]-MB[om+2]};
    const ad=new Float32Array(3);
    for(let it=0;it<(beta?(O().bIt??1):0);it++){const prev=sym.slice();
      for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c;ad[0]=ad[1]=ad[2]=0;let nn=0;
        if(c>0){pull(i-1,r,c-1,prev,ad);nn++}if(c<C-1){pull(i+1,r,c+1,prev,ad);nn++}if(r>1){pull(i-C,r-1,c,prev,ad);nn++}if(r<R-2){pull(i+C,r+1,c,prev,ad);nn++}
        const f=nn?beta/nn:0;cls(i,r,c,ad[0]*f,ad[1]*f,ad[2]*f)}}
    L('cls');if(O().eq!==0){
      /* colour equaliser: per region, learn how each neighbour's colour (and the square's own) shows up in each camera channel */
      const pal=PAL[K],X=sym.slice(),taps=[[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]],T=taps.length,m=3*T+1;
      for(let c=0;c<C;c++){X[c]=c%K;X[(R-1)*C+c]=c%K}
      /* padded grid of decisions (-1 = outside the code), so neighbour lookups need no edge checks */
      const Cp=C+2,Xp=new Int8Array((R+2)*Cp).fill(-1),OF=new Int32Array(T),PC=new Float32Array(K*3);
      for(let j=0;j<T;j++)OF[j]=taps[j][1]*Cp+taps[j][0];for(let k=0;k<K;k++)for(let ch=0;ch<3;ch++)PC[k*3+ch]=pal[k][ch]-127.5;
      const P=(r,c)=>(r+1)*Cp+c+1;for(let r=0;r<R;r++)for(let c=0;c<C;c++)Xp[P(r,c)]=X[r*C+c];
      const RX=Math.max(1,Math.min(O().eqRX??4,Math.floor(C/40))),RY=Math.max(1,Math.min(O().eqRY??3,Math.floor(R/30))),NR=RX*RY,sub=O().eqSub??4;
      const RG=new Int32Array(n);for(let r=0;r<R;r++)for(let c=0;c<C;c++)RG[r*C+c]=Math.min(RY-1,Math.floor(r*RY/R))*RX+Math.min(RX-1,Math.floor(c*RX/C));
      for(let it=0;it<(O().eqIt8??1);it++){
        const As=new Float64Array(NR*m*m),bs=new Float64Array(NR*3*m),f=new Float64Array(m);
        for(let r=1;r<R-1;r++)for(let c=(r%sub);c<C;c+=sub){const i=r*C+c,q=RG[i],ao=q*m*m,bo=q*3*m,pb=P(r,c),g0=g[3*i],g1=g[3*i+1],g2=g[3*i+2];
          for(let j=0;j<T;j++){const x=Xp[pb+OF[j]];if(x<0){f[3*j]=f[3*j+1]=f[3*j+2]=0}else{f[3*j]=PC[x*3];f[3*j+1]=PC[x*3+1];f[3*j+2]=PC[x*3+2]}}f[m-1]=1;
          for(let a=0;a<m;a++){const fa=f[a];if(!fa)continue;bs[bo+a]+=fa*g0;bs[bo+m+a]+=fa*g1;bs[bo+2*m+a]+=fa*g2;const row=ao+a*m;for(let b=a;b<m;b++)As[row+b]+=fa*f[b]}}
        const ks=[];let bad=false;
        for(let q=0;q<NR;q++){const A=As.subarray(q*m*m,(q+1)*m*m);for(let a=0;a<m;a++)for(let b=0;b<a;b++)A[a*m+b]=A[b*m+a];for(let a=0;a<m;a++)A[a*m+a]+=1;
          const kq=[0,1,2].map(ch=>solveLin(A,bs.subarray((q*3+ch)*m,(q*3+ch+1)*m),m));if(kq.some(v=>!v)){bad=true;break}ks.push(kq)}
        if(bad)break;
        const X2=X.slice();
        /* per region: what each neighbour colour adds to each camera channel, and where each colour should land */
        const CT=ks.map(kq=>{const t=new Float32Array(T*K*3);for(let j=1;j<T;j++)for(let kk=0;kk<K;kk++)for(let ch=0;ch<3;ch++){let v=0;for(let c2=0;c2<3;c2++)v+=kq[ch][3*j+c2]*PC[kk*3+c2];t[(j*K+kk)*3+ch]=v}return t});
        const PR=ks.map(kq=>{const t=new Float32Array(K*3);for(let kk=0;kk<K;kk++)for(let ch=0;ch<3;ch++){let v=kq[ch][m-1];for(let c2=0;c2<3;c2++)v+=kq[ch][c2]*PC[kk*3+c2];t[kk*3+ch]=v}return t});
        for(let r=1;r<R-1;r++)for(let c=0;c<C;c++){const i=r*C+c,q=RG[i],ct=CT[q],pr=PR[q],pb=P(r,c);let v0=g[3*i],v1=g[3*i+1],v2=g[3*i+2];
          for(let j=1;j<T;j++){const x=Xp[pb+OF[j]];if(x<0)continue;const o=(j*K+x)*3;v0-=ct[o];v1-=ct[o+1];v2-=ct[o+2]}
          let b1=1e12,b2=1e12,bk=0;for(let kk=0;kk<K;kk++){const d0=v0-pr[3*kk],d1=v1-pr[3*kk+1],d2=v2-pr[3*kk+2],dd=d0*d0+d1*d1+d2*d2;if(dd<b1){b2=b1;b1=dd;bk=kk}else if(dd<b2)b2=dd}
          X2[i]=bk;conf[i]=Math.sqrt(b2)-Math.sqrt(b1)}
        X.set(X2);for(let r=1;r<R-1;r++)for(let c=0;c<C;c++)Xp[P(r,c)]=X[r*C+c]}
      for(let r=1;r<R-1;r++)for(let c=0;c<C;c++)sym[r*C+c]=X[r*C+c];
    }
  }
  }
  L('eq');
  /* which frame each segment belongs to, from the black/white tag columns on both sides of it */
  const cands=[top&&top.frame,bot&&bot.frame].filter(v=>v!=null);
  let ambCut=0.3;if(K>2){const all=[];for(let r=1;r<R-1;r+=3)for(let c=1;c<C;c+=3)all.push(conf[r*C+c]);all.sort((a,b)=>a-b);ambCut=0.25*(all[all.length>>1]||1)}
  const segs=[],qual=[];let segAll=0;
  for(let r=1;r<R-1;r++)for(let c0=0;c0<C-1;c0+=TAG){const c1=Math.min(c0+TAG,C-1),tl=sym[r*C+c0]===K-1?1:sym[r*C+c0]===0?0:-1,tr=sym[r*C+c1]===K-1?1:sym[r*C+c1]===0?0:-1;
    if(!O().noOut){const W=src.W,H=src.H,inside=c=>{const[x,y]=mapH(h,IX+(c+.5)*s,y0+(r+.5)*s);return x>=1&&y>=1&&x<=W-2&&y<=H-2};if(!inside(c0)||!inside(c1))continue}
    segAll++;if(tl<0||tl!==tr)continue;let fr=cands.find(v=>(v&1)===tl);
    if(fr==null)fr=top?top.frame+1:bot.frame-1;
    let q=0,amb=0;for(let c=c0+1;c<c1;c++){const a=Math.abs(conf[r*C+c]);q+=a;if(a<ambCut)amb++}q/=Math.max(1,c1-c0-1);
    /* a strip blended from two screen frames has many squares stuck halfway: drop it */
    if(!O().noGate&&amb>(O().ambMax??(K===2?0.22:0.35))*(c1-c0-1))continue;
    segs.push([fr,r,c0,c1]);qual.push(q)}
  /* drop strips that look blended (caught while the screen was changing): much weaker than this frame's typical strip */
  let floor=K===2?(O().floor??0.25):0;
  if(K>2&&lastRefs){let md=1e9;for(const band of lastRefs[0])for(let a=0;a<K;a++)for(let b=a+1;b<K;b++)md=Math.min(md,Math.hypot(band[a][0]-band[b][0],band[a][1]-band[b][1],band[a][2]-band[b][2]));floor=md*(O().floorK??0.12)}
  if(!O().noGate)for(let i=segs.length-1;i>=0;i--)if(qual[i]<floor){segs.splice(i,1);qual.splice(i,1)}
  if(qual.length>8&&!O().noGate){const srt=qual.slice().sort((a,b)=>a-b),med=srt[srt.length>>1],cut=med*(O().gate??0.4);
    for(let i=segs.length-1;i>=0;i--)if(qual[i]<cut)segs.splice(i,1)}
  /* a capture where many strips look blended is unreliable throughout (wrong frame tags too): keep none of it */
  if(!O().noGate&&segs.length<(O().capMin??0.8)*segAll)segs.length=0;
  L('seg');PROF.read+=now()-tr0-(PROF.upload-up1);
  const pxSq=Math.hypot(cs[1][0]-cs[0][0],cs[1][1]-cs[0][1])/W0*IW/C,lensK=loc.dist.k1;
  if(window.__prof){window.__prof.grid+=tg2-tg;window.__prof.cls+=performance.now()-tg2;window.__prof.n++}
  return{ok:true,mode:hdr.mode,B:hdr.B,pxSq,lensK,drift,K,C,R,ecc,sym,conf,segs,torn:!top||!bot||top.frame!==bot.frame,frames:cands,corners:cs};
}

/* ================= assembler: combine captures, then real Reed-Solomon ================= */
function Assembler(lag){lag=lag||6;
  const rx=SLFile.makeReceiver();
  for(const k in PROF)PROF[k]=0;
  const open=new Map(),done=new Set(),st={bytesRx:0,mode:0,tDone:null,tOk0:null,tOk1:null,captures:0,noBorder:0,noHeader:0,torn:0,frames:0,framesOk:0,cwTotal:0,cwOk:0,cwBad:0,dataOk:0,dataSent:0,bitErr:0,bitTot:0,corrected:0,t0:null,t1:null,K:0,C:0,R:0,ecc:0,maxFrame:-1,minFrame:Infinity};
  function finalize(f,m){const t0r=now();
    const p=plan(m.C,m.K,m.ecc,m.B),exp=m.mode?null:frameContent(f,m.C,m.K,m.ecc,null,m.B),b=BITS[m.K],bytes=new Uint8Array(p.NB),bconf=new Float32Array(p.NB).fill(1e9);
    for(let i=0;i<p.nCells;i++){const ci=p.cellIdx[i],seen=m.seen[ci];let v,cf;
      if(m.K===2){v=m.soft[ci]>0?1:0;cf=seen?Math.abs(m.soft[ci]):-1}else{v=m.sym[ci];cf=seen?m.soft[ci]:-1}
      if(seen&&exp){st.bitTot+=b;let x=v^exp.sym[ci];while(x){st.bitErr+=x&1;x>>=1}}
      for(let k=0;k<b;k++){const bit=i*b+k;if(bit>=p.NB*8)break;const by=bit>>3;if((v>>(b-1-k))&1)bytes[by]|=1<<(7-(bit&7));if(cf<bconf[by])bconf[by]=cf}}
    let allOk=true;
    for(let i=0;i<p.L;i++){const n=p.lens[i],cw=new Uint8Array(n),cfs=new Float32Array(n);for(let j=0;j<n;j++){const q=p.bpos[p.off[i]+j];cw[j]=bytes[q];cfs[j]=bconf[q]}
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
    add(r,t){st.captures++;if(st.t0===null||t<st.t0)st.t0=t;if(st.t1===null||t>st.t1)st.t1=t;
      if(!r.ok){if(r.reason==='border')st.noBorder++;else st.noHeader++;return}
      if(r.torn)st.torn++;st.pxSum=(st.pxSum||0)+r.pxSq;st.pxN=(st.pxN||0)+1;st.lensSum=(st.lensSum||0)+r.lensK;if(st.tOk0===null||t<st.tOk0)st.tOk0=t;if(st.tOk1===null||t>st.tOk1)st.tOk1=t;st.K=r.K;st.C=r.C;st.R=r.R;st.ecc=r.ecc;st.mode=r.mode;
      for(const[f,row,c0,c1]of r.segs){let m=open.get(f);
        if(!m){if(done.has(f)||f<0)continue;m={mode:r.mode,K:r.K,C:r.C,R:r.R,ecc:r.ecc,B:r.B||1,t,soft:new Float32Array(r.R*r.C),sym:new Uint8Array(r.R*r.C),seen:new Uint8Array(r.R*r.C)};open.set(f,m)}
        if(m.C!==r.C||m.K!==r.K||m.ecc!==r.ecc||m.B!==(r.B||1))continue;
        for(let c=c0+1;c<c1;c++){const i=row*r.C+c;if(r.K===2)m.soft[i]+=r.conf[i];else if(!m.seen[i]||r.conf[i]>m.soft[i]){m.soft[i]=r.conf[i];m.sym[i]=r.sym[i]}m.seen[i]=Math.min(255,m.seen[i]+1)}
        if(f>st.maxFrame)st.maxFrame=f;if(f<st.minFrame)st.minFrame=f}
      for(const[f,m]of open)if(f<st.maxFrame-lag){finalize(f,m);open.delete(f);done.add(f)}
      if(st.mode&&rx.complete&&st.tDone===null)st.tDone=Math.max(t,st.tOk1);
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
  const A=Assembler(),cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true});let ms=0;window.__A=A;
  for(let i=0;i<urls.length;i++){const im=new Image();im.src=urls[i];await im.decode();cv.width=im.naturalWidth;cv.height=im.naturalHeight;
    const t0=performance.now();const src=frameSource(im,im.naturalWidth,im.naturalHeight,cx,cv);A.add(decodeFrame(src),i/fps);ms+=performance.now()-t0}
  const s=A.finish();s.meta={msPerFrame:ms/urls.length,gpu:!!GL&&!O().cpu};if(A.rx.complete){const f=await A.rx.finish();s.fileOk=f.ok;s.fileLen=f.bytes.length}return s;
}

/* ================= parallel decoding: one decoder per spare processor core ================= */
function DecodePool(n){
  if(typeof Worker==='undefined'||typeof createImageBitmap==='undefined'||typeof OffscreenCanvas==='undefined')return null;
  const ws=[],idle=[];let seq=0;const wait=new Map();
  for(let i=0;i<n;i++){let w;try{w=new Worker('worker.js')}catch(e){break}
    w.onmessage=e=>{const d=e.data,cb=wait.get(d.id);wait.delete(d.id);idle.push(w);for(const k in d.prof)PROF[k]+=d.prof[k];cb&&cb(d)};
    w.onerror=e=>{console.warn('decoder worker failed',e)};ws.push(w);idle.push(w)}
  if(!ws.length)return null;
  return{size:ws.length,get free(){return idle.length},
    decode(src,W,H){const w=idle.pop(),id=++seq;if(!w)return Promise.reject(new Error('busy'));
      return Promise.resolve(src).then(bmp=>new Promise(res=>{wait.set(id,res);w.postMessage({id,bmp,W,H,opt:O()},[bmp])}),e=>{idle.push(w);throw e})},
    close(){ws.forEach(w=>w.terminate())}};
}
/* test hook: same as feedFrames, but through the parallel decoders, timed by the wall clock */
async function feedFramesPool(urls,fps,n){
  const P=DecodePool(n);if(!P)return{error:'no pool'};const A=Assembler(6+4*P.size);window.__A=A;const t0=performance.now();let pend=[];
  for(let i=0;i<urls.length;i++){const im=new Image();im.src=urls[i];await im.decode();const bmp=await createImageBitmap(im);
    while(!P.free)await Promise.race(pend);
    const p=P.decode(bmp,im.naturalWidth,im.naturalHeight).then(d=>{A.add(d.r,i/fps);pend=pend.filter(x=>x!==p)});pend.push(p)}
  await Promise.all(pend);const wall=performance.now()-t0;P.close();
  const s=A.finish();s.meta={wallMsPerFrame:wall/urls.length,workers:P.size};if(A.rx.complete){const f=await A.rx.finish();s.fileOk=f.ok;s.fileLen=f.bytes.length}return s;
}

window.__core={findRings,locate,readHeaders,DecodePool,feedFramesPool,PAL,renderFrame,decodeFrame,decodeVideo,feedFrames,geom,plan,frameContent,Assembler,frameSource,isTag};

