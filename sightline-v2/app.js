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
  /* phone as the sender: turn the code sideways so it fills the screen */
  try{if(innerHeight>innerWidth&&screen.orientation&&screen.orientation.lock)await screen.orientation.lock('landscape')}catch(e){}
  try{wakeLock=await navigator.wakeLock?.request('screen')}catch(e){}
  const C=+$('cols').value,hold=+$('hold').value,ecc=+$('ecc').value,ctx=c.getContext('2d');
  const useProv=sendMode==='file'?prov:null;if(sendMode==='file'&&(!prov||!fileOk(C,K,ecc))){st.hidden=true;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});$('fileInfo').textContent=prov?'Too few squares to carry a file. Use at least about 64 across.':'Pick a file first.';return}
  const fit=()=>{c.width=Math.round(innerWidth*devicePixelRatio);c.height=Math.round(innerHeight*devicePixelRatio)};fit();
  running=true;let tick=0,frame=0;$('stageNote').hidden=false;setTimeout(()=>{$('stageNote').hidden=true},2500);
  const loop=()=>{if(!running)return;if(c.width!==Math.round(innerWidth*devicePixelRatio))fit();if(tick++%hold===0)renderFrame(ctx,c.width,c.height,frame++,C,K,ecc,useProv);requestAnimationFrame(loop)};loop();
};
function stop(){if(!running)return;running=false;try{screen.orientation&&screen.orientation.unlock&&screen.orientation.unlock()}catch(e){}try{wakeLock&&wakeLock.release();wakeLock=null}catch(e){}$('stage').hidden=true;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})}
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
  const A=Assembler(24);lastA=A;camRun=true;$('camBtn').textContent='Stop';$('status').textContent=`Camera on: ${v.videoWidth} × ${v.videoHeight}${set.frameRate?' at '+Math.round(set.frameRate)+' fps':''}. Point it at the sender.`;
  let busy=false,n=0,ms=0,lastUi=0,errs=0;const t0=performance.now();
  /* decode on several processor cores at once: each spare core takes the next camera frame */
  let pool=null;try{pool=DecodePool(Math.max(1,Math.min(4,(navigator.hardwareConcurrency||4)-1)))}catch(e){pool=null}
  const after=(r,now)=>{showSeen(v,r);if(A.rx.complete)camRun=false;
    if(now-lastUi>500){lastUi=now;const s=A.summary();live(s);if(s.fileInfo&&s.fileInfo.name){$('status').textContent=`Receiving ${s.fileInfo.name} (${fmtSize(s.fileInfo.size)}): ${Math.round(100*s.fileInfo.progress)}% · border found in ${Math.round(100*s.found)}% of frames · reading ${(n/Math.max(.001,(performance.now()-t0)/1000)).toFixed(0)} frames a second`;$('prog').style.width=(100*s.fileInfo.progress).toFixed(1)+'%'}else $('status').textContent=`Live: border found in ${Math.round(100*s.found)}% of frames · reading ${(n/Math.max(.001,(performance.now()-t0)/1000)).toFixed(0)} frames a second`+(s.pxSq?` · squares ${s.pxSq.toFixed(1)} camera pixels wide`:'')+` · ${s.frames} frames rebuilt, ${s.framesOk} fully correct · ${(ms/n).toFixed(0)} ms per frame`}
  };
  const cb=(now,m)=>{if(!camRun){if(pool)pool.close();finishCam(A,v,{n,ms,set,expo,t0,workers:pool?pool.size:0});return}
    const t=(m&&m.mediaTime)||(now-t0)/1000;
    if(pool&&pool.free){const a=performance.now();
      pool.decode(createImageBitmap(v),v.videoWidth,v.videoHeight).then(d=>{
        if(d.r.reason==='error'&&++errs>3&&n===0){pool.close();pool=null}
        A.add(d.r,t);ms+=performance.now()-a;n++;after(d.r,performance.now())}).catch(e=>{console.warn('decode failed',e);if(++errs>3){pool&&pool.close();pool=null}})}
    else if(!pool&&!busy){busy=true;const a=performance.now();const r=decodeFrame(frameSource(v,v.videoWidth,v.videoHeight,cx,cv));A.add(r,t);ms+=performance.now()-a;n++;busy=false;after(r,now)}
    v.requestVideoFrameCallback?v.requestVideoFrameCallback(cb):requestAnimationFrame(t=>cb(t))};
  v.requestVideoFrameCallback?v.requestVideoFrameCallback(cb):requestAnimationFrame(t=>cb(t));
};
function finishCam(A,v,x){camStream.getTracks().forEach(t=>t.stop());v.hidden=true;$('camBtn').textContent='Use the camera (live)';
  const s=A.finish();s.meta={w:v.videoWidth,h:v.videoHeight,dur:s.dur,fps:x.set.frameRate||0,decoded:x.n,msPerFrame:x.ms/Math.max(1,x.n),gpu:!!GL,expo:x.expo,workers:x.workers,fpsDecoded:x.n/Math.max(.001,(performance.now()-x.t0)/1000)};window.__lastResult=s;show(s,'Camera');showFile(A)}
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
  add('Decode time',`${m.msPerFrame.toFixed(0)} ms per frame${m.gpu?' (graphics chip)':''}`+(m.workers?` · ${m.workers} ${m.workers>1?"cores":"core"} working at once, ${m.fpsDecoded.toFixed(1)} frames read a second`:''));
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
