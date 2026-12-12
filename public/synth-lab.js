'use strict';

// Host video is an input texture. Only the emulated GPU draws the output.
function packMaterial(rgba) {
  const out = new Uint16Array(rgba.length / 4);
  for (let i=0, p=0; p<out.length; i+=4,p++) {
    out[p] = 0x8000 | (rgba[i] >> 3) | ((rgba[i+1] & 248) << 2) | ((rgba[i+2] & 248) << 7);
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = {packMaterial};
else window.SynthLab = (() => {
  const {controls} = SynthRouting;
  const patterns = [...document.querySelectorAll('[data-pattern]')];
  const banks = [...$('patternBanks').children];
  const levels = [0,0,0,0,0];
  const fields = {};
  const modules = $('synthModules');
  let edit, send, selected, ready=false, session, generation=0, player=null, objectUrl, timer;
  let hasMaterial=false, loadedSession;
  const pane = (root, title, tip) => {
    const box = document.createElement('details');
    box.className='syn-module';
    box.innerHTML='<summary></summary><div class="syn-module-body"><p class="studio-note"></p></div>';
    box.firstElementChild.textContent=title;
    box.querySelector('p').textContent=tip;
    root.append(box);
    return box.lastElementChild;
  };
  const layers = pane(modules,'Layer B','Mix a second generator into the current pattern using PS1 blending.');
  const feedback = pane(modules,'Recursive feedback','Raise Trails to feed the last frame into the next one. Zoom and rotation are neutral at 50.');
  const input = pane(modules,'Texture & video','Choose Video Prism for a textured surface, or raise Texture mix to overlay a source on any pattern.');
  const lfo = pane($('vsModControls'),'Oscillators & envelope','LFO 1 drives sine and square. LFO 2 drives triangle and random. Each beat triggers the attack and release envelope.');
  const blendNames = ['Average','Add','Subtract','Glow'];
  function group(root, keys) {
    const grid = document.createElement('div');
    grid.className='synth-sliders';
    for (const key of keys) {
      const [,min,max,value,name] = controls.find(c => c[0]===key);
      const label = document.createElement('label');
      label.className='slider-group';
      const select=key==='layer' || key==='blend';
      label.innerHTML='<span class="slider-head"><span>'+name+'</span><output class="slider-val"></output></span>'+
        (select?'<select></select>':'<input type="range">');
      const el=label.lastElementChild;
      if(select) {
        const names=key==='layer'?['Off', ...patterns.map(b=>b.textContent.trim())]:blendNames;
        names.forEach((name,i)=>el.add(new Option(name,i)));
      } else { el.min=min; el.max=max; }
      el.setAttribute('aria-label',name);
      el.value=value;
      const out=label.querySelector('output');
      const paint=()=>{ if(!select) out.value=el.value; };
      paint();
      // Remember the pre-edit patch even for native popup selects.
      let before;
      el.onpointerdown=el.onkeydown=()=>{ if(ready && !before) before=Studio.snapshot(); };
      el.onblur=()=>{before=null;};
      el.onpointerup=()=>{if(!select) before=null;};
      el.oninput=()=>{
        if (before) { edit(before); before=null; }
        paint(); send();
      };
      fields[key]={el,paint};
      grid.append(label);
    }
    root.append(grid);
  }
  group(layers,['layer','blend','opacity','layerSpeed','layerHue','layerWarp']);
  group(feedback,['zoom','rotate','decay','shift','displace']);
  group(lfo,['lfo1','lfo2','attack','release']);
  group(input,['material']);
  input.insertAdjacentHTML('beforeend',
    '<div class="syn-source"><canvas width="256" height="192" id="sourcePage"></canvas>'+
    '<div><div class="syn-sources"><button class="btn" id="synFile">File…</button><button class="btn" id="synCamera">Camera</button>'+
    '<button class="btn" id="synScreen">Screen</button><button class="btn" id="synStop" disabled>Freeze</button></div>'+
    '<input hidden type="file" id="synPick" accept="video/*,image/*"><p id="synSourceStatus" role="status">No input</p></div></div>'+
    '<div class="row-gap"><button class="btn btn-sm" id="synKeep" disabled>Save frame</button>'+
    '<button class="btn btn-sm" id="synClear">Clear input</button></div>'+
    '<h3>Texture bank</h3><div id="synMaterials"></div>');
  const canvas=$('sourcePage'), ctx=canvas.getContext('2d',{willReadFrequently:true});
  const info=$('synSourceStatus');
  const fail=e=>notify(e.message || String(e),'err');
  function bank(index) {
    banks.forEach((b,i)=>b.setAttribute('aria-pressed',i===index));
    patterns.forEach((b,i)=>b.hidden=Number(i>=6)!==index);
  }
  banks.forEach((b,i)=>b.onclick=()=>bank(i));
  function capture() {
    return Object.fromEntries(controls.map(([k])=>[k,Number(fields[k].el.value)]));
  }
  function restore(patch={}) {
    for (const [k,min,max,def] of controls) {
      const n=patch?.[k];
      fields[k].el.value=Number.isInteger(n) && n>=min && n<=max ? n : def;
      fields[k].paint();
    }
  }
  function display(pattern,active,enabled) {
    ready=active && enabled;
    if (selected!==pattern) {
      bank(Number(pattern>6));
      if (pattern===11) input.parentElement.open=true;
    }
    selected=pattern;
    modules.inert=!ready;
    $('vsModControls').inert=!ready;
    modules.hidden=!ready;
  }
  function releaseStream(stream) {
    stream?.getTracks().forEach(t=>t.stop());
  }
  function stop() {
    generation++;
    clearTimeout(timer);
    if (player) {
      player.pause();
      releaseStream(player.srcObject);
      player.srcObject=null;
      player.removeAttribute('src');
      player.load();
      player=null;
    }
    if(objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl=null;
    $('synStop').disabled=true;
    if(hasMaterial) info.textContent='Frame held in VRAM';
  }
  function reset() {
    stop();
    ctx.clearRect(0,0,256,192);
    hasMaterial=false;
    $('synKeep').disabled=true;
    info.textContent='No input';
  }
  // The PS1 stores the input texture in save states. Recover that frame
  // without reopening a file or requesting screen or camera access.
  async function syncInput() {
    reset();
    const token=generation;
    const r=await fetch('/api/synth/material?session='+encodeURIComponent(session),{cache:'no-store'});
    if (!r.ok || token!==generation) return;
    const words=new Uint16Array(await r.arrayBuffer());
    if (token!==generation || words.length!==256*192 || !words.some(Boolean)) return;
    const frame=ctx.createImageData(256,192);
    VramMap.unpack15(words,frame.data);
    ctx.putImageData(frame,0,0);
    hasMaterial=true;
    $('synKeep').disabled=false;
    info.textContent='Frame held in VRAM';
  }
  function draw(context, source) {
    const w=source.videoWidth||source.width, h=source.videoHeight||source.height;
    const scale=Math.max(256/w,192/h);
    context.fillStyle='black';context.fillRect(0,0,256,192);
    context.drawImage(source,(256-w*scale)/2,(192-h*scale)/2,w*scale,h*scale);
  }
  async function upload(clear=false) {
    if (!ready || !session) throw Error('Start Video Synth to connect a source.');
    const body=clear?new Uint16Array(256*192):packMaterial(ctx.getImageData(0,0,256,192).data);
    const res=await fetch('/api/synth/material?session='+encodeURIComponent(session),{method:'POST',body});
    if (!res.ok) throw Error('Texture upload stopped. Check the current PS1 session.');
  }
  function expose() {
    if (+fields.material.el.value===0 && selected!==11 && +fields.layer.el.value!==11) {
      fields.material.el.value=72;
      fields.material.paint();
      send();
    }
    hasMaterial=true;
    $('synKeep').disabled=false;
  }
  async function still(source,name) {
    stop();
    const token=generation;
    draw(ctx,source);
    await upload();
    if(token!==generation)return;
    expose();info.textContent=name;
  }
  async function start(kind,file) {
    stop();
    const token=generation;
    if (!ready) return;
    if (file?.type.startsWith('image/')) {
      const bitmap=await createImageBitmap(file);
      try { if(token===generation)await still(bitmap,file.name); }
      finally { bitmap.close(); }
      return;
    }
    const video=document.createElement('video');
    video.muted=true;video.playsInline=true;video.loop=true;
    player=video;
    $('synStop').disabled=false;
    info.textContent='Connecting…';
    try {
      if (file) video.src=objectUrl=URL.createObjectURL(file);
      else {
        const stream=await (kind==='Camera'
          ?navigator.mediaDevices.getUserMedia({video:true,audio:false})
          :navigator.mediaDevices.getDisplayMedia({video:true,audio:false}));
        if(token!==generation) {releaseStream(stream);return;}
        video.srcObject=stream;
        stream.getVideoTracks()[0].onended=()=>{if(token===generation)stop();};
      }
      await video.play();
      if(token!==generation)return;
      let first=true;
      const step=async()=>{
        if (token!==generation)return;
        const now=performance.now();
        try {
          if(video.readyState>=2) {
            draw(ctx,video);
            await upload();
            if(token!==generation)return;
            if(first) {expose();first=false;info.textContent=kind+' · live';}
          }
          timer=setTimeout(step,Math.max(5,66-(performance.now()-now)));
        } catch(e) {if(token===generation){stop();fail(e);}}
      };
      step();
    } catch(e) {if(token===generation){stop(); info.textContent='Source unavailable';fail(e);}}
  }
  function onStatus(data) {
    if (session!==data.sessionId || !data.connected || data.recovering || data.gameIdentity?.gameKey!=='synth') {
      if (player || hasMaterial || session!==data.sessionId) reset();
      loadedSession=null;
    }
    session=data.sessionId;
    if (ready && session && data.connected && !data.recovering && loadedSession!==session) {
      loadedSession=session;
      syncInput().catch(fail);
    }
    if(data.lua?.modLevels) {
      levels.splice(0,5,...data.lua.modLevels);
      SynthEffects.meters();
    }
  }
  function regions() {
    const pages=[];
    if (hasMaterial || selected===11 || +fields.material.el.value || +fields.layer.el.value===11)
      pages.push({overlayLabel:'INPUT',rect:{x:320,y:0,width:256,height:192}});
    if (+fields.layer.el.value) pages.push({overlayLabel:'LAYER B',rect:{x:320,y:256,width:320,height:240}});
    return pages;
  }

  // The bank persists independently of emulator RAM. Video streams never
  // enter it until the user explicitly saves a single frame.
  function bankData(op) {
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('scph-rot-materials',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('textures',{keyPath:'id',autoIncrement:true});
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result;
        const tx=db.transaction('textures','readwrite');
        const request=op(tx.objectStore('textures'));
        tx.oncomplete=()=>{db.close();resolve(request.result);};
        tx.onabort=()=>{db.close();reject(tx.error);};
      };
    });
  }
  async function saveMaterial(source,name) {
    const tile=document.createElement('canvas');tile.width=256;tile.height=192;
    const context=tile.getContext('2d');
    context.imageSmoothingEnabled=false;
    context.drawImage(source,0,0,256,192);
    await bankData(store=>store.add({name:String(name).slice(0,72),url:tile.toDataURL()}));
    await drawBank();
  }
  async function drawBank() {
    const list=await bankData(store=>store.getAll());
    const root=$('synMaterials');
    root.textContent=list.length?'':'Save a decoded game texture or a video frame to use it here.';
    for(const item of list.reverse()) {
      const row=document.createElement('div'), use=document.createElement('button'),remove=document.createElement('button');
      const img=new Image(64,48);
      img.src=item.url; img.alt='';
      use.className='btn';use.append(img,document.createTextNode(item.name));
      use.onclick=async()=>{try {await img.decode();await still(img,item.name);}catch(e){fail(e);}};
      remove.className='window-key';remove.textContent='×';remove.title='Remove '+item.name;
      remove.onclick=async()=>{
        if(!confirm('Remove '+item.name+' from the texture bank?'))return;
        try {await bankData(s=>s.delete(item.id));await drawBank();} catch(e){fail(e);}
      };
      row.append(use,remove);root.append(row);
    }
  }
  function init(record,transmit) {
    edit=record;send=transmit;
    $('synFile').onclick=()=>$('synPick').click();
    $('synPick').onchange=e=>{
      const file=e.target.files[0];e.target.value='';
      if(file) start(file.name,file).catch(fail);
    };
    $('synCamera').onclick=()=>start('Camera').catch(fail);
    $('synScreen').onclick=()=>start('Screen').catch(fail);
    $('synStop').onclick=stop;
    $('synClear').onclick=()=>{reset();upload(true).catch(fail);};
    $('synKeep').onclick=()=>saveMaterial(canvas,'Frame '+new Date().toLocaleTimeString()).catch(fail);
    for (const id of ['btnStopAll','btnRestart','btnResetClean']) $(id).addEventListener('click',stop);
    window.addEventListener('pagehide',stop);
    drawBank().catch(()=>{$('synMaterials').textContent='Allow local storage to keep textures.';});
  }
  return {capture,restore,display,values:()=>Object.values(capture()),onStatus,saveMaterial,init,levels,regions,stop,syncInput};
})();
