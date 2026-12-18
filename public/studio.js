'use strict';
window.Studio = (() => {
  const {controls,topology,vary,clamp}=StudioCore;
  const clone=structuredClone;
  const game=()=>app.currentGame?.gameKey || 'ps1_bios';
  const gameInfo=()=>({gameKey:game(),gameTitle:VideoSynth.active() ? 'Video Synth · '+VideoSynth.name() : app.currentGame?.gameTitle || 'PS1'});
  const needConnection=()=>{
    if(!app.connected) throw Error('Start a PS1 session first.');
    if(app.profileId==='synth' && !VideoSynth.active()) throw Error('Wait for Video Synth to start.');
    if(VideoSynth.active() && VideoSynth.limited()) throw Error('Start standalone Video Synth to edit this pattern.');
  };
  const freshSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const store=(key,v)=>{
    try {localStorage.setItem('scph-rot.2.'+key,JSON.stringify(v));}
    catch {notify('Browser preferences could not be saved.','warn');}
  };
  const read=(key,fallback)=>{
    try {return JSON.parse(localStorage.getItem('scph-rot.2.'+key))??fallback;}
    catch {return fallback;}
  };
  function el(tag,cls,text) {
    const n=document.createElement(tag);
    if(cls) n.className=cls;
    if(text!=null) n.textContent=text;
    return n;
  }
  const report=e=>notify(e.message || String(e),'err');
  const run=f=>async e=>{
    const b=e?.currentTarget;
    if(b?.tagName==='BUTTON') b.disabled=true;
    try {await f(e);} catch(err){report(err);}
    finally {if(b?.tagName==='BUTTON') b.disabled=false;}
  };
  function button(text,fn,cls='') {
    const b=el('button','btn btn-sm '+cls,text);
    b.addEventListener('click',run(fn));
    return b;
  }
  const click=(id,fn)=>$(id).addEventListener('click',run(fn));
  const rangeIds=[...document.querySelectorAll('.studio input[type=range][id]')].map(n=>n.id)
    .filter(id=>!['chaosIntensity','quickStrength','audioSeek','bandWidth','bandThresh','bandFreq','hwSpuSpeed','hwCdScratch','rectX','rectY','rectW','rectH'].includes(id));
  const synthIds=rangeIds.filter(id=>$(id).closest('#vsSliders,#vsFxSliders,#tab-circuit,#extAudioBox'));
  const gameIds=rangeIds.filter(id=>!$(id).closest('#vsSliders,#vsFxSliders'));
  const flags=['chkAutoOrbit','chkTr1LightPulse','chkDoaNeonLights','chkDoaArenaWave','chkGermsAcidFog','chkGermsGiantProps'];
  const rackSettings=['waveZone','patchMode','patchSource','patchDest'];
  const settings=['advRamStart','advRamEnd',...rackSettings,'ramArtSource'];
  const profileBars={scene3d:'scene3dBar',tomb_raider_1:'tr1Bar',dead_or_alive:'doaBar',germs:'germsBar'};
  const favorites=new Set(read('favorites',[]));
  // A rack step can also move camera, geometry, FFT or other browser controls.
  // Keep those values local and associate them with the same host undo entry.
  const gestures=new Map();
  function remember(s) {
    const key=crypto.randomUUID();
    gestures.set(key,s);
    if(gestures.size>336) gestures.delete(gestures.keys().next().value);
    return key;
  }
  function restoreGesture(key) {
    if(!gestures.has(key)) return;
    const s=gestures.get(key);
    gestures.delete(key);
    if(s.profile===app.profileId && !!s.synthMode===VideoSynth.active()) setUI(s);
  }
  function recordGesture(before) {
    if(!app.connected || !before) return;
    api('/api/rack/controls',{history:true,gestureOnly:true,gesture:remember(before)}).catch(report);
  }
  const defaults={undo:'U',reset:'R',warp:'B',expand:'F',png:'P',replay:'L',video:'V',record:'T',play:'Y',stop:'K'};
  const names={undo:'Undo',reset:'Reset',warp:'Corrupt',expand:'Expand',png:'PNG',replay:'Replay clip',video:'Video',record:'Timeline rec',play:'Play timeline',stop:'Stop All'};
  let keys={...defaults,...read('keys',{})};
  let session='',workspace='studio',studioTab='main',lastRack=null,lastLive=null,seed=0x1337beef,epoch=0;
  let parent=null,children=[],chosen=-1,busy=false;
  let sessionGeneration=0;
  function ranges(synthMode) {
    const out={};
    const bars=synthMode?(VideoSynth.limited()?[]:['vsSliders','vsFxSliders']):[profileBars[app.profileId]];
    for(const bar of bars) if(bar) for(const n of $(bar).querySelectorAll('input[type=range]')) {
      out[n.id]=[+n.min,+n.max,n.getAttribute('aria-label') || n.closest('.slider-group').querySelector('span').textContent];
    }
    return out;
  }
  // The three workspaces own different tools. Visiting another workspace
  // preserves the current Studio page and the controls inside it.
  let lastAdvanced='studio';
  function show(work,tab,initial=false) {
    if(work !== 'studio' || (tab && tab !== 'evolve')) window.GlitchHistory?.cancel();
    if(workspace!==work) {
      if(workspace==='performance') PerformanceDeck.leave();
      if(workspace==='lab') LabStudio.close();
    }
    const simple=work==='quick';
    if(simple && app.viewMode==='vram') $('viewScreen').click();
    if(!simple) lastAdvanced=work;
    workspace=work;
    document.body.dataset.workspace=work;
    $('chooseSimple').setAttribute('aria-pressed',simple);
    $('chooseAdvanced').setAttribute('aria-pressed',!simple);
    const studio=work==='studio';
    if(studio && tab) studioTab=tab;
    $('studioTools').hidden=!studio;
    const name=studio && studioTab!=='main'?studioTab:work;
    for(const n of document.querySelectorAll('.side-workspace > section')) n.hidden=n.id!==name+'Workspace';
    VideoSynth.show();
    window.ChaosStudio?.sync();
    window.QuickStudio?.sync();
    for(const b of document.querySelectorAll('button[data-workspace]')) b.setAttribute('aria-pressed',b.dataset.workspace===work);
    for(const b of $('studioTools').querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed',b.dataset.tool===studioTab);
    if(document.querySelector('.studio').classList.contains('theater')) $('btnToggleTheater').click();
    if(name==='performance') {
      PerformanceDeck.open(tab);
      if(app.connected) fetchRack().then(()=>{ if(workspace==='performance') PerformanceDeck.render(); }).catch(report);
    }
    if(name==='lab') LabStudio.open();
    if(name==='scenes'||name==='timeline') loadList(name==='scenes'?'scenes':'tracks').catch(report);
    if(name==='timeline') Automation.draw();
    if(!initial && innerWidth<=900 && document.activeElement!==$('startSynth') &&
       (!simple || app.connected)) document.querySelector('.side-workspace').scrollIntoView({block:'nearest'});
  }
  function decoratePreset(btn,p) {
    const wrap=el('div','preset-tile');
    const star=button('☆',()=>{
      if(favorites.has(p.id)) favorites.delete(p.id); else favorites.add(p.id);
      store('favorites',[...favorites]);sync();
      PerformanceDeck.render();
      notify(favorites.has(p.id)?'Pinned to Performance.':'Removed from favorites.');
    },'pin-btn');
    function sync() {
      star.textContent=favorites.has(p.id)?'★':'☆';
      star.title=(favorites.has(p.id)?'Unpin ':'Pin ')+p.name;
      star.setAttribute('aria-label',star.title);
      star.setAttribute('aria-pressed',favorites.has(p.id));
    }
    sync();
    const hint=()=>{ $('presetHint').textContent=p.desc; };
    btn.addEventListener('focus',hint);btn.addEventListener('pointerenter',hint);
    wrap.append(btn,star);
    return wrap;
  }
  function pinList() {
    if(VideoSynth.active() && VideoSynth.limited()) return [];
    const source=VideoSynth.active()?SynthRouting.presets:app.profile?.presets || [];
    const pins=source.filter(p=>favorites.has(p.id));
    return pins.length?pins:source;
  }
  function renderKeys() {
    $('shortcutGrid').replaceChildren();
    for(const [action,label] of Object.entries(names)) {
      const row=el('label','shortcut-row',label);
      const entry=el('select');entry.setAttribute('aria-label',label+' shortcut');
      for(const c of 'BCFGHIJKLMNOPRTUVY0123456789') entry.add(new Option(c,c));
      entry.value=keys[action];
      entry.onchange=()=>{
        const other=Object.keys(keys).find(k=>keys[k]===entry.value);
        if(other) keys[other]=keys[action];
        keys[action]=entry.value;store('keys',keys);renderKeys();
      };
      row.append(entry);$('shortcutGrid').append(row);
    }
    for(const [action,id] of Object.entries({undo:'btnUndoGlitch',reset:'btnResetClean',stop:'btnStopAll',warp:'btnWarpShapes',expand:'btnToggleTheater'})) {
      const k=$(id).querySelector('.kbd');
      if(k) k.textContent=keys[action];
      $(id).title=names[action]+' ('+keys[action]+')';
    }
    $('vsCorrupt').querySelector('.kbd').textContent=keys.warp;
    $('quickRandom').querySelector('.kbd').textContent=keys.warp;
  }
  function shortcut(e) {
    if(e.shiftKey || e.isComposing || e.key.length!==1) return false;
    const action=Object.keys(keys).find(k=>keys[k]===e.key.toUpperCase());
    if(!action) return false;
    e.preventDefault();
    if(e.repeat) return true;
    const buttons={undo:'btnUndoGlitch',reset:'btnResetClean',warp:'btnWarpShapes',expand:'btnToggleTheater',record:'trackRecord',play:'trackPlay',stop:'btnStopAll'};
    if(workspace==='quick' && action==='warp') $('quickRandom').click();
    else if(workspace==='quick' && (action==='record'||action==='play')) {
      show('studio','timeline');
      notify('Use the Timeline controls to record or play a take.');
    }
    else if(action==='warp' && VideoSynth.active()) $('vsCorrupt').click();
    else if(buttons[action]) $(buttons[action]).click();
    else run(()=>CaptureStudio[{png:'savePng',replay:'saveReplay',video:'toggleRecording'}[action]]())();
    return true;
  }
  // Limit title navigation to the visible, idle monitor. An active session
  // keeps the arrow keys and Enter for camera and controller input.
  function titleKey(e) {
    if(app.connected || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
       !['ArrowDown','ArrowUp','Enter'].includes(e.key)) return;
    const choices=[...document.querySelectorAll('.start-choices button')];
    const index=choices.indexOf(e.target);
    if(e.target===document.body) {
      // Require a deliberate selection before launching anything. On a
      // scrolling page leave the arrows available for page navigation.
      if(e.key==='Enter' || document.documentElement.scrollHeight>innerHeight) return;
    } else if(index<0) return;
    if(!choices[0].getClientRects().length || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if(e.key==='Enter') {
      if(!e.repeat) e.target.click();
    } else {
      const direction=e.key==='ArrowDown'?1:-1;
      const next=index<0 ? (direction>0?1:choices.length-1) : index+direction;
      choices[(next+choices.length)%choices.length].focus();
    }
  }
  function onStatus(data) {
    if(parent && !!parent.synthMode!==VideoSynth.active()) clearEvolution();
    const next=data.connected?[game(),app.profileId,data.sessionId].join('|'):'offline';
    if(next!==session || data.recovering || data.rescueCount>app.lastRescueCount) {
      window.ChaosStudio?.reset();
      GlitchHistory.reset();
      session=next;gestures.clear();++epoch;++sessionGeneration;
      Automation.stop();PerformanceDeck.clear();clearEvolution();
      lastRack=null; lastLive=null;
      // Never let the previous session's module IDs reach the live sliders.
      app.circuitModules=[];
      if(data.connected && !data.recovering) fetchRack().then(()=>PerformanceDeck.render()).catch(report);
      else PerformanceDeck.render();
    }
    if(Number.isFinite(data.seed)) seed=data.seed;
    window.ChaosStudio?.sync(data.recovering);
    if(document.activeElement!==$('seedInput')) $('seedInput').value=seed;
    if(!Automation.playing()) lastLive=data.lua?.live || null;
    if(!$('chkAutoRescue').disabled) $('chkAutoRescue').checked=data.autoRescue;
  }
  function reflectRack(rack) {
    if (!rack) return;
    lastRack=clone(rack);
    app.circuitModules=rack.modules||[];
    window.ChaosStudio?.sync();
    window.QuickStudio?.sync();
    app.circuitTr1Modes=rack.tr1Modes||[];
    app.circuitDoaModes=rack.doaModes||[];
    app.circuitGermsModes=rack.germsModes||[];
    $('chkVideoLive').checked=!!rack.vramFxLoop?.enabled;
    $('chkRamStream').checked=!!rack.ramFeedLoop?.enabled;
    $('chkShapeLoop').checked=!!lastLive?.enabled || [rack.tr1Modes,rack.doaModes,rack.germsModes].some(l=>l?.length);
    for(const p of app.profile?.presets||[]) {
      const a=p.action;
      const b=document.querySelector('#instantPresets [data-preset="'+p.id+'"]');
      if(!b) continue;
      const list=a.bends || [a];
      b.classList.toggle('active', a.type.startsWith('circuit_gpu') ?
        list.every(v=>rack.modules.some(m=>m.enabled!==false && m.kind==='gpu' && m.fx===v.fx))
        : a.type==='ram_feed'? !!rack.ramFeedLoop?.enabled :
          a.type==='vram_fx'?rack.vramFxLoop?.enabled && rack.vramFxLoop.mode===a.mode :
          a.type==='ram_loop' && !!lastLive?.enabled);
    }
    renderCircuitRack();
  }
  async function fetchRack() {
    const token=++epoch;
    const data=await api('/api/rack');
    if(token===epoch) {
      seed=data.seed??seed;
      reflectRack(data.rack);
    }
    return data.rack;
  }


  function snapshot() {
    const collect=(ids,prop)=>Object.fromEntries(ids.map(id=>[id,$(id)[prop]]));
    const synthMode=VideoSynth.mode();
    return {
      rack:clone(lastRack || {modules:[]}),seed,profile:app.profileId,
      synthMode,
      values:Object.fromEntries((synthMode?synthIds:gameIds).map(id=>[id,+$(id).value])),
      settings:collect(synthMode?rackSettings:settings,'value'),
      bands:clone(app.extAudio.bands),band:app.extAudio.selectedBand,
      audio:app.extAudio.mode,trackName:app.extAudio.trackName,
      target:clone(app.targetRect),kind:app.targetKind,
      live:lastLive?.enabled?clone(lastLive):{enabled:false},
      ...(synthMode?{synthRoutes:SynthEffects.routes(),synthLab:window.SynthLab?.capture?.()}:{
        flags:collect(flags,'checked'),cam:clone(app.cam),
        shape:app.shapeMode,shapeTarget:app.shapeTarget,fx:app.fxMode,imageFit:app.imgFit,
      }),
    };
  }
  async function snap() {
    needConnection();
    const token=sessionGeneration;
    const [data]=await Promise.all([api('/api/status'),fetchRack()]);
    if(!data.connected || token!==sessionGeneration || data.sessionId!==app.sessionId ||
        (data.gameIdentity && data.gameIdentity.gameKey!==game())) {
      throw Error('The PS1 session changed. Try again in the current session.');
    }
    lastLive=data.lua?.live||null;
    return snapshot();
  }
  function setGameUI(s) {
    for(const id of flags) $(id).checked=!!s.flags[id];
    Object.assign(app.cam,s.cam);
    for(const group of ['tr1','doa','germs']) {
      for(const k of Object.keys(app[group])) {
        const id=group+k[0].toUpperCase()+k.slice(1);
        const check='chk'+id[0].toUpperCase()+id.slice(1);
        if(s.values[id]!=null) app[group][k]=s.values[id];
        if(s.flags[check]!=null) app[group][k]=+s.flags[check];
      }
    }
    app.cam.vertJitter=+s.values.s3dJitter;app.cam.uvWarp=+s.values.s3dUv;
    app.cam.colorTint=+s.values.s3dTint;app.cam.autoOrbit=+s.flags.chkAutoOrbit;
    app.shapeTarget=s.shapeTarget;setShapeChip(s.shape);setFxChip(s.fx);
    app.imgFit=s.imageFit;
    document.querySelectorAll('#imgFitPills .mini-pill').forEach(n=>n.classList.toggle('active',n.dataset.fit===s.imageFit));
    document.querySelectorAll('#shapeTargetPills button').forEach(n=>n.classList.toggle('active',n.dataset.ramtarget===s.shapeTarget));
    sendCamToPs1();sendTr1SlidersToPs1();sendDoaSlidersToPs1();sendGermsSlidersToPs1();
  }
  function setUI(s,confirm=false) {
    let confirmation;
    for(const id of (s.synthMode?synthIds:gameIds)) if(s.values[id]!=null) $(id).value=s.values[id];
    for(const id of (s.synthMode?rackSettings:settings)) if(s.settings[id]!=null) $(id).value=s.settings[id];
    app.extAudio.bands=clone(s.bands);app.extAudio.selectedBand=s.band;
    $('audioVol').dispatchEvent(new Event('input'));
    syncFftBandControls();
    if(s.synthMode) {
      SynthEffects.setRoutes(s.synthRoutes);
      window.SynthLab?.restore?.(s.synthLab);
      for(const n of SynthEffects.faders) if(s.values[n.id]==null) n.value=0;
      confirmation=VideoSynth.restore(s.synthMode,confirm);
    } else setGameUI(s);
    syncSliderLabels();
    if(!same(app.targetRect,s.target) || app.targetKind!==s.kind) {
      const r=s.target;
      setTargetRect(r.x,r.y,r.width,r.height,s.kind,true);
    }
    return confirmation;
  }
  async function apply(s,{history=true,force=false,reseed=false,historyRestore=false,preview=false,valid=()=>true}={}) {
    needConnection();
    if(s.profile!==app.profileId || !!s.synthMode!==VideoSynth.active()) throw Error('The PS1 program changed. Recall a matching scene first.');
    // A reply sent before Stop All, a pattern switch or an emulator restart
    // must not bring the previous picture or its live effects back.
    const generation=sessionGeneration, mode=VideoSynth.mode();
    const scope={sessionId:app.sessionId,gameKey:game()};
    const current=()=>generation===sessionGeneration && app.connected && mode===VideoSynth.mode() &&
      scope.sessionId===app.sessionId && scope.gameKey===game() && valid();
    if(!current()) return false;
    ++epoch;
    const rebuild=force || !lastRack || topology(lastRack)!==topology(s.rack);
    if(preview && rebuild) throw Error('The effect stack changed. Capture a new parent or restore the previous one.');
    // A cancelled preview can reach the emulator without updating lastRack.
    // Always send the original controls when returning from an audition.
    const gestureOnly=!preview && !rebuild && same(lastRack,s.rack);
    if(!gestureOnly || history) {
      const data=await api(rebuild?'/api/rack':'/api/rack/controls',{
        ...scope,rack:s.rack,replace:true,history,historyRestore,gestureOnly,gesture:history?remember(snapshot()):undefined,
        ...(rebuild && reseed?{seed:s.seed}:{})
      });
      if(!current()) return false;
      reflectRack(data.rack || StudioCore.liveIds(s.rack,lastRack));
    }
    if(reseed && !rebuild) await api('/api/seed',{...scope,seed:s.seed});
    if(!current()) return false;
    if(reseed) seed=s.seed;
    if(s.live?.enabled && (force || !same(lastLive,s.live))) {
      await api('/api/ram/live',{...scope,...s.live,target:'custom',start:s.live.startAddr,end:s.live.endAddr});
    } else if(lastLive?.enabled && !s.live?.enabled) await api('/api/ram/live',{...scope,enabled:false});
    if(!current()) return false;
    lastLive=clone(s.live);
    $('chkShapeLoop').checked=!!lastLive?.enabled || [s.rack.tr1Modes,s.rack.doaModes,s.rack.germsModes].some(l=>l?.length);
    const confirmation=setUI(s,preview||historyRestore);
    if(confirmation && !await confirmation) return false;
    if(!valid() || scope.sessionId!==app.sessionId || generation!==sessionGeneration) return false;
    PerformanceDeck.sync();
    return true;
  }
  function onAction(url,body,res) {
    if(!Automation.playing()) GlitchHistory.onAction(url,body,res);
    if(url==='/api/seed') seed=body.seed;
    if(res.live) lastLive=res.live;
    if(url==='/api/preset/run' && body.stack===false && !res.live) lastLive=null;
    if(['/api/stop-all','/api/reset-clean','/api/rewind','/api/savestates/load'].includes(url)) lastLive=null;
    // apply() reflects the rack only after validating the requesting gesture.
    if(url==='/api/rack' || url==='/api/rack/controls') return;
    if(Automation.playing()) return;
    Automation.action(url,body,res);
    if(/^\/api\/(circuit\/(.+\/add|mod\/(remove|update)|recipes\/apply|clear|hw)|preset\/run|stop-all|reset-clean|rewind|undo|ram\/live|vram\/(glitch|ram-feed)|savestates\/load)$/.test(url) && app.connected) {
      fetchRack().then(()=>{PerformanceDeck.sync();Automation.sample();}).catch(report);
    }
  }
  function trackInput(e) {
    if(lastRack && e.target.id==='quickStrength' && !VideoSynth.active()) {
      const m=QuickEffects.current(lastRack.modules);
      if(m) m.strength=+e.target.value;
      return;
    }
    if(!lastRack || !e.target.matches('#circuitRackList input[type=range]')) return;
    const d=e.target.dataset;
    const m=lastRack.modules.find(m=>m.id===Number(d.rackId)) ||
      lastRack.tr1Modes?.find(m=>m.mode===d.rackTr1) ||
      lastRack.doaModes?.find(m=>m.mode===d.rackDoa) ||
      lastRack.germsModes?.find(m=>m.mode===d.rackGerms);
    if(m) m[d.param||'strength']=+e.target.value;
  }
  function match(data) {
    needConnection();
    if(game()!==data.gameKey) throw Error('Load '+data.gameTitle+' first.');
  }
  async function saveScene() {
    if(Automation.playing()) throw Error('Stop timeline playback before saving a scene.');
    const start=await snap();
    const name=$('sceneName').value.trim() || 'Scene '+new Date().toLocaleTimeString();
    const data={name,start,...gameInfo()};
    if(!start.synthMode && $('chkImageLive').checked && app.pinnedImage) {
      const {pixels,name,...rect}=app.pinnedImage;
      const bytes=new Uint8Array(pixels.buffer);
      let raw='';
      for(let i=0;i<bytes.length;i+=16384) raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
      data.overlay=btoa(raw);data.imageName=name;data.overlayRect=rect;
    }
    const {entry}=await api('/api/savestates/save',{name});
    const result=await api('/api/studio/scenes',{...data,bookmark:entry.id});
    $('sceneName').value='';
    renderList('scenes',result.items);
    notify('Saved scene “'+name+'” and its bookmark.');
  }
  async function recall(data) {
    if(data.gameKey==='scene3d' && data.start.synthMode) {
      throw Error('This scene uses an older PS1 program. Open its bookmark in Save States to view it.');
    }
    Automation.stop();
    notify('Restoring '+data.name+'…','warn');
    await api('/api/savestates/load',{id:data.bookmark});
    $('chkImageLive').checked=false;
    await pollStatus();match(data);
    if(!await apply(data.start,{force:true,reseed:true,history:false})) return;
    if(!data.start.synthMode && data.overlay) {
      const bytes=Uint8Array.from(atob(data.overlay),c=>c.charCodeAt(0));
      const rect=data.overlayRect || data.start.target;
      if(bytes.length!==rect.width*rect.height*2) throw Error('The saved image has an invalid size.');
      app.imgBuffer=new Uint16Array(bytes.buffer);app.imgName=data.imageName;
      await pushImageToPs1(true,rect,true);
      // Rebuild the editor from the saved PS1 texture so future edits
      // cannot accidentally reapply the previous session's image.
      const canvas=$('imagePreview');
      canvas.width=rect.width;canvas.height=rect.height;
      const ctx=canvas.getContext('2d'), frame=ctx.createImageData(canvas.width,canvas.height);
      VramMap.unpack15(app.imgBuffer,frame.data);
      ctx.putImageData(frame,0,0);
      app.imgSource=canvas.cloneNode();
      app.imgSource.getContext('2d').drawImage(canvas,0,0);
      $('chkImageLive').checked=true;
    }
    const needAudio=data.start.audio!=='off' && (data.start.audio!==app.extAudio.mode || data.start.trackName!==app.extAudio.trackName);
    notify('Restored '+data.name+(needAudio?' · Reconnect the original audio source.':''),needAudio?'warn':'ok');
  }
  const listVersion={scenes:0,tracks:0};
  async function loadList(type) {
    const version=++listVersion[type];
    const {items}=await api('/api/studio/'+type);
    if(version===listVersion[type]) renderList(type,items);
  }
  function renderList(type,items) {
    ++listVersion[type];
    const scene=type==='scenes',target=$(type+'List');
    target.replaceChildren();
    if(!items.length) target.append(el('p','studio-note',scene?'Your saved scenes will appear here.':'Your saved timelines will appear here.'));
    for(const entry of items) {
      const row=el('div','library-line');
      if(scene) {
        const img=el('img','scene-thumb');
        img.loading='lazy';img.src='/api/savestates/thumb/'+entry.bookmark+'.png'; img.alt='';
        img.onerror=()=>img.replaceWith(Previews.preset({id:'fallback',name:'Preview'}));
        row.append(img);
      }
      const info=el('div','lib-text');
      info.append(el('strong',null,entry.name),el('small',null,entry.gameTitle));
      const actions=el('div','studio-row');
      const url='/api/studio/'+type+'/'+entry.id;
      const get=async()=>(await api(url)).data;
      if(scene) {
        actions.append(button('Recall',async()=>recall(await get()),'btn-outline-teal'));
        for(const letter of ['A','B']) {
          const b=button('→ '+letter,()=>PerformanceDeck.capture(letter,async()=>{
            const scene=await get();match(scene);return scene;
          }));
          b.title='Use the effects and sliders for morph '+letter+' without loading gameplay';
          actions.append(b);
        }
      } else {
        info.append(el('small',null,(entry.duration/1000).toFixed(1)+' s · '+eventCount(entry.count)));
        actions.append(button('Load',async()=>Automation.load(await get())));
      }
      const del=button('×',async()=>{
        if(!confirm('Remove “'+entry.name+'” from this library?'+(scene?' The original bookmark will remain.':''))) return;
        renderList(type,(await api(url,null,'DELETE')).items);
      },'btn-ghost');
      del.title='Remove '+entry.name;
      actions.append(del);info.append(actions);row.append(info);target.append(row);
    }
  }


  const eventCount=count=>count+(count===1?' event':' events');
  const Automation=(()=>{
    let recording=false,playing=false,take=null,startAt=0,timer,previous=null,position=0,generation=0;
    let plot=null, plottedTake=null, plottedDuration=-1, lastDraw=-Infinity;
    const elapsed=()=>clamp(Math.round(performance.now()-startAt),0,600000);
    const clock=ms=>(ms/1000).toFixed(2)+' s';
    function draw(force=true) {
      const status=$('timelineStatus');
      status.hidden=!recording && !playing;
      if(!status.hidden) {
        const text=(recording?'● REC ':'▶ PLAY ')+Math.floor(position/60000)+':'+String(Math.floor(position/1000)%60).padStart(2,'0');
        if(status.textContent!==text) status.textContent=text;
        status.classList.toggle('armed',recording);
      }
      // The transport remains available by keyboard from every workspace.
      // Only the visible graph needs a redraw, independent of sample rate.
      if(!force && ($('timelineWorkspace').hidden || performance.now()-lastDraw<80)) return;
      lastDraw=performance.now();
      $('trackRecord').textContent=recording?'■ Finish':'● Record';
      $('trackPlay').textContent=playing?'■ Stop':'▶ Play';
      $('trackStats').textContent=take
        ? (recording?'Recording · ':playing?'Playing · ':'')+clock(position)+(recording?'':' / '+clock(take.duration))+' · '+eventCount(take.events.length)
        : 'Ready to record';
      $('trackSave').disabled=recording||playing||!take;
      if($('timelineWorkspace').hidden) return;
      const canvas=$('trackView'),ctx=canvas.getContext('2d');
      const scale=638/Math.max(1,take?.duration||1);
      // Cache the event lanes so playback draws only a moving cursor.
      if(!plot || take!==plottedTake || take?.duration!==plottedDuration || recording) {
        plot ||= canvas.cloneNode();
        const lanes=plot.getContext('2d');
        lanes.clearRect(0,0,canvas.width,canvas.height);
        lanes.fillStyle='#242f49';
        for(let i=0;i<32;i++) lanes.fillRect(20*i,0,1,128);
        for(const ev of take?.events||[]) {
          const x=Math.floor(ev.t*scale);
          lanes.fillStyle=ev.type!=='state'?'#ffbe2e':ev.data.rack?'#c395ff':'#2ad6ca';
          lanes.fillRect(x,ev.type!=='state'?90:ev.data.rack?48:6,3,32);
        }
        plottedTake=take;plottedDuration=take?.duration;
      }
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(plot,0,0);
      if(take) {ctx.fillStyle='#fff';ctx.fillRect(position*scale,0,2,128);}
    }
    function push(type,data) {
      if(!recording) return;
      if(take.events.length>=17999) { stop();notify('Timeline reached its event limit. Save this take.','warn');return; }
      take.events.push({type,t:elapsed(),data:clone(data)});
    }
    function sample() {
      if(!recording) return;
      const now=snapshot(),delta=StudioCore.diff(previous,now);
      if(delta!==undefined) push('state',delta);
      previous=now;
    }
    function action(url,body,res) {
      if(!recording) return;
      if(url==='/api/ram/blast') push('blast',body);
      if(url==='/api/vram/glitch' && body.continuous===undefined) push('pulse',body);
      if(url==='/api/vram/ram-feed' && body.continuous===undefined) push('paint',body);
      if(url==='/api/preset/run' && !res.liveKind) push('preset',{presetId:body.presetId,stack:body.stack,...res.variation});
      if(url==='/api/seed') push('seed',{seed:body.seed});
    }
    function stop() {
      if(recording) {
        recording=false;
        take.duration=Math.max(elapsed(),1);
        position=take.duration;
      }
      generation++;playing=false;clearInterval(timer);draw();
    }
    async function record() {
      if(recording) {sample();stop();return;}
      if(playing) stop();
      const token=++generation;
      const start=await snap();
      if(token!==generation) return;
      take={...gameInfo(),start,duration:1,events:[]};
      previous=start;position=0;recording=true;startAt=performance.now();
      $('trackName').value='';
      timer=setInterval(()=>{
        sample();
        if(!recording) return;
        position=take.duration=Math.max(1,elapsed());
        if(position>=600000) stop();
        else draw(false);
      },40);
      draw();notify('Recording controls. Switch panels and perform, then press '+keys.record+' to finish.');
    }
    async function play() {
      if(playing) {stop();return;}
      if(recording) {sample();stop();}
      if(!take) throw Error('Record or load a timeline first.');
      match(take);
      window.ChaosStudio?.pause();
      const token=++generation;
      playing=true;position=0;draw();
      const valid=()=>token===generation && playing;
      const actions={blast:'/api/ram/blast',pulse:'/api/vram/glitch',paint:'/api/vram/ram-feed',preset:'/api/preset/run',seed:'/api/seed'};
      try {
        do {
          let state=clone(take.start);
          if(!await apply(state,{force:true,reseed:true,history:position===0,valid})) return;
          if(!valid()) return;
          let index=0;
          startAt=performance.now();
          while(valid()) {
            position=Math.min(elapsed(),take.duration);
            let changed=false,resetSeed=false;
            while(index<take.events.length && take.events[index].t<=position && valid()) {
              const e=take.events[index++];
              if(e.type==='state') {
                state=StudioCore.applyDelta(state,e.data);
                resetSeed ||= !!e.data.seed;
                changed=true;
              } else {
                if(changed && !await apply(state,{history:false,reseed:resetSeed,valid})) return;
                if(!valid()) return;
                changed=resetSeed=false;
                await api(actions[e.type],e.data);
              }
            }
            if(changed && valid() && !await apply(state,{history:false,reseed:resetSeed,valid})) return;
            draw(false);
            if(position>=take.duration) break;
            await new Promise(resolve=>requestAnimationFrame(resolve));
          }
        } while(valid() && $('loopTake').checked);
      } finally {
        if(valid()) {stop();if(app.connected) await fetchRack();}
      }
    }
    async function save() {
      if(!take || recording || playing) return;
      const r=await api('/api/studio/tracks',{...take,name:$('trackName').value});
      renderList('tracks',r.items);notify('Saved '+r.entry.name+'.');
    }
    function load(data) {
      const prepared=StudioCore.prepareTrack(data);
      stop();position=0;take=prepared;$('trackName').value=data.name;
      draw();notify('Loaded '+data.name+' · press Play to perform it.');
    }
    function init() {
      $('timelineWorkspace').innerHTML=`
        <div class="panel-heading"><h2>Glitch Timeline</h2><label class="rescue-pill"><input id="loopTake" type="checkbox"> Loop</label></div>
        <p class="studio-note">Record up to 10 minutes of moves, rack edits and effect triggers. Switch workspaces while recording. Playback starts from the current game position.</p>
        <div class="studio-row"><button class="btn btn-danger-outline" id="trackRecord">● Record</button><button class="btn btn-teal" id="trackPlay">▶ Play</button><output id="trackStats"></output></div>
        <canvas width="640" height="128" id="trackView" aria-label="Timeline events"></canvas>
        <div class="studio-row track-labels"><span>Controls</span><span>Rack</span><span>Triggers</span></div>
        <div class="studio-row"><input id="trackName" maxlength="64" type="text" placeholder="Name this take" aria-label="Take name"><button class="btn" id="trackSave">Save take</button></div>
        <h3>Saved timelines</h3><div id="tracksList"></div>`;
      click('trackRecord',record);
      // Playback is long-lived. Keep its transport available as a stop button.
      $('trackPlay').addEventListener('click',()=>play().catch(report));
      click('trackSave',save);draw();
      for(const id of ['btnStopAll','btnResetClean','btnUndoGlitch','btnRewind','btnRestart']) {
        $(id).addEventListener('click',stopAutomation,true);
      }
      for(const b of document.querySelectorAll('[data-pattern], #vsPattern')) {
        b.addEventListener(b.id==='vsPattern'?'change':'click',()=>{
          ++sessionGeneration;
          PerformanceDeck.cancelInput();
          if(playing) stop();
        },true);
      }
    }
    return {init,draw,stop,action,sample,load,playing:()=>playing,active:()=>playing||recording};
  })();

  function stopAutomation() {
    window.ChaosStudio?.pause();
    ++sessionGeneration;
    PerformanceDeck.cancelInput();
    Automation.stop();
  }


  const getSeed=id=>{
    const n=$(id).valueAsNumber;
    if(!Number.isInteger(n)||n<0||n>4294967295) throw Error('Enter a seed from 0 to 4294967295.');
    return n;
  };
  function clearEvolution() {
    parent=null;children=[];chosen=-1;
    $('offspring').replaceChildren();$('lockFields').replaceChildren();
    $('mutate').disabled=$('restoreParent').disabled=$('nextGen').disabled=true;
    $('parentInfo').textContent='Capture the current settings to begin.';
  }
  function evolutionControls(s) {
    const params=controls(s,ranges(s.synthMode));
    if(s.synthMode) params.push(...synthVariationControls(s,SynthRouting.controls));
    return params;
  }
  function setParent(s) {
    const params=evolutionControls(s);
    if(!params.length) throw Error('Stack an effect in Circuit Lab or enable a live texture effect first.');
    parent=s;
    const before=new Set([...$('lockFields').querySelectorAll('input:checked')].map(n=>n.value));
    $('lockFields').replaceChildren();
    for(const param of params) {
      const label=el('label','lock-field');
      const box=el('input');box.type='checkbox';box.value=param.path.join('.');
      box.checked=before.has(box.value);
      label.append(box,document.createTextNode(param.label));$('lockFields').append(label);
    }
    $('mutate').disabled=$('restoreParent').disabled=false;
    $('parentInfo').textContent=params.length+' parameters · ready to render.';
    return generate();
  }
  async function generate() {
    if(busy||GlitchHistory.busy()) return;
    if(Automation.active()) throw Error('Stop the timeline before rendering previews.');
    const original=await snap();
    if(!parent || GlitchHistory.busy() || $('evolveWorkspace').hidden) return;
    const opts=evolutionControls(parent).filter((p,i)=>!$('lockFields').children[i].firstChild.checked);
    if(!opts.length) throw Error('Unlock at least one control to generate variations.');
    children=vary(parent,opts,getSeed('variationSeed'),+$('variationAmount').value);
    chosen=-1;$('nextGen').disabled=true;
    const area=$('offspring');area.replaceChildren();
    children.forEach((s,i)=>{
      const b=button('',async()=>{
        if(busy || GlitchHistory.busy()) return;
        busy=true;
        try {
          if(!await apply(s,{reseed:true})) return;
          chosen=i;$('nextGen').disabled=false;
          for(const tile of area.children) tile.setAttribute('aria-pressed',tile===b);
          GlitchHistory.schedule('Variation '+(i+1));
          notify('Variation '+(i+1)+' active · seed '+s.seed+'.');
        } finally {busy=false;}
      },'variation');
      b.title=opts.map(p=>p.label+' '+p.path.reduce((o,k)=>o[k],s)).join('\n');
      const image=el('canvas');
      image.width=160;image.height=120;
      b.disabled=true;
      b.append(image,el('span',null,'— '+(i+1)+' —'));
      area.append(b);
    });
    try {await GlitchHistory.render(children,[...area.children],original);}
    catch(err) {
      if(parent) $('parentInfo').textContent=err.message;
      throw err;
    }
  }
  function initEvolution() {
    $('evolveWorkspace').innerHTML=`
      <div class="panel-heading"><h2>Glitch Evolution</h2><button id="freezeParent" class="btn btn-teal">Capture parent</button><button id="cancelEvolve" class="btn" hidden>Cancel render</button></div>
      <p class="studio-note">Capture parent renders nine variations on the live PS1, then returns to your starting point. Click any preview to apply its settings.</p>
      <div class="studio-row"><label for="variationAmount">Mutation</label><input id="variationAmount" type="range" min="1" max="100" value="32"><output id="amountLabel">32%</output></div>
      <div class="studio-row"><label for="variationSeed">Seed</label><input type="number" min="0" max="4294967295" id="variationSeed" value="1994"><button class="btn btn-sm" id="randomSeed">Shuffle</button><button class="btn btn-sm btn-outline-teal" id="mutate">Generate 9</button></div>
      <details><summary>Lock parameters</summary><div id="lockFields"></div></details>
      <p class="studio-note" id="parentInfo"></p>
      <div id="offspring"></div>
      <div class="studio-row"><button class="btn btn-sm" id="restoreParent">Restore parent</button><button class="btn btn-sm" id="nextGen">Evolve selected</button><button class="btn btn-sm" id="toScenes">Scenes →</button></div>
      <h3>Emulator randomness</h3>
      <div class="studio-row"><label for="seedInput">Effect seed</label><input id="seedInput" type="number" min="0" max="4294967295"><button class="btn btn-sm" id="setSeed">Set seed</button></div>
      <p class="studio-note">Reset the random sequence in the host and Lua. Gameplay and frame timing also affect the result.</p>`;
    clearEvolution();
    $('variationAmount').oninput=()=>{$('amountLabel').textContent=$('variationAmount').value+'%';};
    click('freezeParent',async()=>setParent(await snap()));
    click('restoreParent',async()=>{if(await apply(parent,{reseed:true})) GlitchHistory.schedule('Evolution parent');});
    click('mutate',generate);
    click('nextGen',()=>{
      if(chosen<0) throw Error('Try a variation first.');
      $('variationSeed').value=children[chosen].seed;
      return setParent(children[chosen]);
    });
    click('randomSeed',()=>{$('variationSeed').value=freshSeed();if(parent) return generate();});
    click('setSeed',async()=>{
      needConnection();await api('/api/seed',{seed:getSeed('seedInput')});notify('Effect seed set to '+seed+'.');
    });
    click('toScenes',()=>show('studio','scenes'));
  }


  function initSplitter() {
    const handle=$('dockSplitter'), studio=handle.parentElement;
    const dock=studio.querySelector('.side-workspace');
    const reset=()=>studio.style.removeProperty('--custom-dock');
    // CSS clamps the dock at both ends and hides the splitter in stacked mode.
    const resize=width=>studio.style.setProperty('--custom-dock',Math.round(width)+'px');
    let startX, startWidth;
    handle.onpointerdown=e=>{
      if(e.button!==0 || !e.isPrimary) return;
      startX=e.clientX;
      startWidth=dock.offsetWidth;
      handle.setPointerCapture(e.pointerId);
    };
    handle.onpointermove=e=>{
      if(handle.hasPointerCapture(e.pointerId)) resize(startWidth+startX-e.clientX);
    };
    handle.ondblclick=reset;
    handle.onkeydown=e=>{
      if(e.key==='Enter') reset();
      else if(e.key==='ArrowLeft') resize(dock.offsetWidth+12);
      else if(e.key==='ArrowRight') resize(dock.offsetWidth-12);
      else return;
      e.preventDefault();
    };
    const monitor=studio.querySelector('.monitor-col');
    new ResizeObserver(()=>{
      if(handle.offsetWidth) {
        handle.setAttribute('aria-valuenow',Math.round(100*monitor.offsetWidth/studio.clientWidth));
        handle.setAttribute('aria-valuetext',monitor.offsetWidth+' pixels');
      }
    }).observe(monitor);
  }

  function start() {
    initSplitter();
    VideoSynth.init(recordGesture);
    for(const b of document.querySelectorAll('button[data-workspace]')) b.onclick=()=>show(b.dataset.workspace);
    for(const b of $('studioTools').querySelectorAll('[data-tool]')) b.onclick=()=>show('studio',b.dataset.tool);
    $('timelineStatus').onclick=()=>show('studio','timeline');
    $('startDemo').onclick=()=>$('btnLaunch3D').click();
    $('startLibrary').onclick=()=>$('btnOpenLauncher').click();
    function showInfo(about) {
      $('infoTitle').textContent=about?'About SCPH-ROT':'Quick Reference';
      $('quickContent').hidden=about;
      $('aboutContent').hidden=!about;
      $('openAbout').textContent=about?'Quick Reference':'About SCPH-ROT...';
      $('keyReference').replaceChildren();
      for(const [action,label] of Object.entries(names)) {
        $('keyReference').append(el('kbd','',keys[action]),el('span','',label));
      }
      if(!$('programInfo').open) $('programInfo').showModal();
    }
    $('openHelp').onclick=()=>showInfo(false);
    $('openAbout').onclick=()=>showInfo($('aboutContent').hidden);
    document.addEventListener('keydown',titleKey);
    const hint=$('presetHint');
    const restoreHint=()=>{ hint.textContent=presetHint(); };
    $('instantPresets').addEventListener('pointerleave',restoreHint);
    $('instantPresets').addEventListener('focusout',restoreHint);
    $('togglePresets').onclick=()=>{
      const hidden=$('instantPresets').hidden=!$('instantPresets').hidden;
      $('presetHint').hidden=hidden;
      $('togglePresets').textContent=hidden?'+':'−';
      $('togglePresets').setAttribute('aria-expanded',!hidden);
      $('togglePresets').setAttribute('aria-label',(hidden?'Expand':'Collapse')+' instant effects');
    };
    document.querySelectorAll('.deck-card .tab').forEach(b=>b.addEventListener('click',()=>{
      if(b.dataset.tab==='circuit') {
        const dock=$('studioWorkspace');
        dock.scrollTop+=b.closest('.deck-card').getBoundingClientRect().top-dock.getBoundingClientRect().top-4;
      }
    }));
    $('scenesWorkspace').innerHTML=`
      <h2>Scenes</h2>
      <p class="studio-note">Save the current PS1 state with its controls, audio settings, rack and effect seed. Reconnect local songs and microphones after recall.</p>
      <div class="studio-row"><input type="text" id="sceneName" maxlength="64" placeholder="Name this scene" aria-label="Scene name"><button class="btn btn-teal" id="saveScene">Save scene</button></div>
      <h3>Scene library</h3>
      <p class="studio-note">Recall restores the saved PS1 state. Send settings to A or B to blend them in Performance → A/B Mix.</p>
      <div id="scenesList"></div>`;
    click('saveScene',saveScene);
    GlitchHistory.init();
    $('sceneName').onkeydown=e=>{if(e.key==='Enter') $('saveScene').click();};
    click('resetKeys',()=>{keys={...defaults};store('keys',keys);renderKeys();});
    renderKeys();initEvolution();Automation.init();
    document.addEventListener('input',trackInput);
    let beforeSlider;
    function rememberStart(e) {
      if (app.connected && !e.repeat && (e.target.matches('.scene3d-bar input') ||
          (VideoSynth.active() && e.target.matches('#vsSliders input, #vsFxSliders input, #vsRoutes input')))) beforeSlider=snapshot();
    }
    document.addEventListener('pointerdown',rememberStart,true);
    document.addEventListener('keydown',rememberStart,true);
    document.addEventListener('change',e=>{
      if (!beforeSlider || !app.connected || !e.target.matches('.scene3d-bar input, #vsSliders input, #vsFxSliders input, #vsRoutes input')) return;
      recordGesture(beforeSlider);
      beforeSlider=null;
    });
    window.CaptureStudio.init();window.LabStudio.init();window.PerformanceDeck.init();
    QuickStudio.init();
    ChaosStudio.init(Automation.playing);
    $('chooseSimple').onclick=()=>{
      if(workspace==='quick') return;
      show('quick');
      store('advanced',false);
    };
    $('chooseAdvanced').onclick=()=>{
      if(workspace==='quick') show(lastAdvanced);
      store('advanced',true);
    };
    show(read('advanced',false)?'studio':'quick',undefined,true);
    init();
  }
  return {start,decoratePreset,shortcut,shortcutKey:action=>keys[action],pinList,onStatus,onAction,reflectRack,fetchRack,snap,snapshot,ranges,apply,show,restoreGesture,stopAutomation};

})();
Studio.start();
