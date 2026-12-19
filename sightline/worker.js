/* Sightline decoder running on a spare processor core. Gets camera frames, sends back what it read. */
self.window=self;
self.document={createElement:()=>new OffscreenCanvas(1,1)};
importScripts('rs.js','file.js','core.js');
let cv=null,cx=null;
onmessage=e=>{
  const{id,bmp,W,H,opt}=e.data;self.__opt=opt||{};
  for(const k in PROF)PROF[k]=0;
  let r;
  try{
    if(!cv){cv=new OffscreenCanvas(W,H);cx=cv.getContext('2d',{willReadFrequently:true})}
    if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H}
    r=decodeFrame(frameSource(bmp,W,H,cx,cv));
  }catch(err){r={ok:false,reason:'error',msg:String(err&&err.message||err)}}
  try{bmp.close()}catch(_){}
  const tr=[];if(r.sym)tr.push(r.sym.buffer);if(r.conf)tr.push(r.conf.buffer);
  postMessage({id,r,prof:{...PROF}},tr);
};
