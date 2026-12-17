'use strict';

// Keep this inspector beside the game's effects. Its overlay only previews
// selections and strokes. All texture writes go to the emulator via VRAM.
window.SurfaceTools = window.Surfaces = (() => {
  const panel = document.createElement('section');
  panel.className = 'card';
  panel.id = 'surfaceTools';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="pix p16" aria-hidden="true"></i> Surfaces</span>
      <div class="surface-row">
        <button data-surface-tool="pick" class="btn btn-sm" title="Find textures under the pointer">Pick</button>
        <button data-surface-tool="brush" class="btn btn-sm" title="Paint corruption onto a textured polygon">Brush</button>
        <button data-surface-tool="textures" class="btn btn-sm" title="Browse decoded PS1 texture pages and palettes">Textures</button>
      </div>
    </div>
    <div id="surfaceLive" class="surface-row" hidden>
      <span id="surfaceLiveLabel"></span>
      <button id="surfaceOff" class="btn btn-sm">Stop bend</button>
    </div>
    <div id="surfaceBody" hidden>
      <p id="surfaceGuide"></p>
      <div class="surface-row">
        <select id="surfaceMode" aria-label="Texture corruption">
          <option value="rot">Bit rotate</option>
          <option value="slip">Row slip</option>
          <option value="pixel">Mosaic</option>
          <option value="sort">Pixel Sort</option>
        </select>
        <label>Amount <input type="range" min="1" max="100" value="45" id="surfaceAmount"><output for="surfaceAmount">45</output></label>
      </div>
      <div id="surfaceSort" hidden>
        <div class="surface-row">
          <label>Bright end
            <select id="surfaceDirection">
              <option value="right">Right →</option>
              <option value="left">Left ←</option>
              <option value="down">Down ↓</option>
              <option value="up">Up ↑</option>
            </select>
          </label>
        </div>
        <p>Sort the texture in PS1 VRAM. Raise Amount to include darker pixels and make longer streaks.</p>
      </div>
      <label id="surfaceAutoRow"><input type="checkbox" id="surfaceAuto"> Corrupt immediately on pick</label>
      <div class="surface-row" id="surfaceBrushRow" hidden>
        <label>Radius <input type="range" min="1" max="32" value="8" id="surfaceRadius"><output for="surfaceRadius">8</output> px</label>
        <button id="surfaceUnlock" class="btn btn-sm">Unpin</button>
      </div>
      <div id="surfaceScanRow" class="surface-row" hidden>
        <button id="surfaceRescan" class="btn btn-sm">Scan again</button>
        <span id="surfaceCount"></span>
      </div>
      <div id="surfaceList" role="group" aria-label="Decoded texture candidates" hidden></div>
      <details id="surfaceManual" hidden>
        <summary>Decode a Video Memory selection</summary>
        <p>Drag over the source words in Video Memory. For indexed textures, enter the palette origin.</p>
        <div class="surface-row">
          <select id="surfaceDepth" aria-label="Texture depth">
            <option value="4">4 bpp</option>
            <option value="8">8 bpp</option>
            <option value="15">15 bpp</option>
          </select>
          <label>CLUT X <input id="surfacePX" type="number" min="0" max="1008" step="16" value="0"></label>
          <label>Y <input id="surfacePY" type="number" min="0" max="511" value="480"></label>
          <button id="surfaceDecode" class="btn btn-sm">Decode</button>
        </div>
      </details>
      <div id="surfaceDetail" hidden>
        <div id="surfacePreview">
          <canvas id="surfaceImage"></canvas>
          <div>
            <div id="surfaceMeta"></div>
            <div id="surfacePal" hidden>
              <canvas id="surfaceColors"></canvas>
              <button class="btn btn-sm" id="surfaceRotate">Cycle palette</button>
            </div>
          </div>
        </div>
        <div class="surface-row">
          <button class="btn btn-sm btn-teal" id="surfaceEdit">Corrupt</button>
          <button class="btn btn-sm" id="surfaceTarget">Target VRAM</button>
          <button class="btn btn-sm" id="surfaceSynth" title="Save this decoded texture to the Video Synth material bank">To synth</button>
        </div>
        <div class="surface-row">
          <select id="surfaceFx" aria-label="Live surface bend">
            <option value="spike_extrude">Spikes</option>
            <option value="gravity_melt">Gravity melt</option>
            <option value="liquid_uv">Liquid UV</option>
            <option value="cubist_snap">Cubist snap</option>
          </select>
          <button class="btn btn-sm" id="surfaceBend" title="Apply the selected amount to polygons using this texture area">Bend live</button>
        </div>
      </div>
      <p id="surfaceMessage" role="status"></p>
    </div>`;
  const workspace = $('studioWorkspace');
  workspace.prepend(panel);
  const stage = $('screenStage');
  const overlay = document.createElement('canvas');
  overlay.id = 'surfaceOverlay';
  overlay.hidden = true;
  stage.append(overlay);
  const ctx = overlay.getContext('2d');
  const buttons = panel.querySelectorAll('[data-surface-tool]');
  const message = $('surfaceMessage');
  const preview = $('surfaceImage');
  let session = null, activeBend = null, generation = 0, busy = false, lastUndo = 0;
  let tool = '', selected = null, drag = null, items = [];
  const size = () => ({width:screenCanvas.width, height:screenCanvas.height});
  const fields = ({page,clut,u,v,right,bottom}) => ({page,clut,u,v,right,bottom});
  const strength = () => Number($('surfaceAmount').value);
  const radius = () => Number($('surfaceRadius').value);

  function say(text, error = false) {
    message.textContent = text;
    message.classList.toggle('failed', error);
  }
  async function run(fn) {
    if (!session || busy) return;
    const id = generation;
    busy = true;
    panel.setAttribute('aria-busy','true');
    try { await fn(); }
    catch (e) {
      if (id === generation) {
        say(e.message, true);
        notify(e.message,'err');
      }
    } finally {
      if (id === generation) {
        busy = false;
        panel.removeAttribute('aria-busy');
        draw();
      }
    }
  }
  async function request(op, data, write = false) {
    const id = generation;
    const path = '/api/surfaces/' + op;
    const params = {...session,...data};
    const result = write ? await api(path,params) : await api(path + '?' + new URLSearchParams(params));
    if (!session || id !== generation) throw new Error('Session changed.');
    return result;
  }
  function drawWords(canvas, width, height, pixels) {
    const text = atob(pixels);
    const bytes = new Uint8Array(text.length);
    for (let i=0;i<text.length;i++) bytes[i] = text.charCodeAt(i);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    const image = context.createImageData(width,height);
    VramMap.unpack15(new Uint16Array(bytes.buffer),image.data);
    context.putImageData(image,0,0);
  }
  function setBend(bend) {
    activeBend = bend || null;
    $('surfaceLive').hidden = !bend;
    if (bend) {
      const label = [...$('surfaceFx').options].find(o => o.value === bend.fx)?.text || 'Bend';
      $('surfaceLiveLabel').textContent = label + ' ' + bend.strength + ' · ' + (bend.hits || 0) + ' polygons';
    }
  }
  function guide() {
    const text = {
      pick: 'Click a textured face on the PS1 screen. Pause for precision. Check the closest match below.',
      textures: 'Texture pages and palettes found in polygon lists. Shared textures change everywhere.',
      brush: selected ? 'Drag over the selected surface. Unpin to paint a different texture.' :
        'Drag on a textured face to paint. The first point pins a texture. Pause for precision.',
    };
    $('surfaceGuide').textContent = text[tool] || '';
    $('surfaceUnlock').disabled = !selected;
  }
  function showList() {
    const list = $('surfaceList');
    list.hidden = !items.length;
    list.replaceChildren();
    for (const m of items) {
      const button = document.createElement('button');
      button.className = 'btn btn-sm';
      const canvas = document.createElement('canvas');
      const {width,height,pixels} = m.thumb;
      drawWords(canvas,width,height,pixels);
      const label = m.depth + 'b';
      button.title = label + ' · VRAM ' + m.rect.x + ',' + m.rect.y + (m.palette ? ' · CLUT ' + m.palette.x + ',' + m.palette.y : '') +
        ' · ' + m.count + (m.count === 1 ? ' match' : ' matches');
      button.setAttribute('aria-label',button.title);
      button.setAttribute('aria-pressed',String(m===selected));
      button.append(canvas,label);
      button.onclick = () => run(() => choose(m));
      list.append(button);
    }
  }
  function clearChoice() {
    selected = null;
    items = [];
    $('surfaceDetail').hidden = true;
    $('surfaceCount').textContent = '';
    showList();
    guide();
    draw();
  }
  async function choose(m,raw) {
    raw ||= await request('preview', fields(m));
    selected = m;
    drawWords(preview,raw.width,raw.height,raw.pixels);
    const {rect:r,palette:p,hit:h} = m;
    $('surfaceMeta').textContent = m.depth + ' bpp · ' + m.width + ' × ' + m.height + '\nVRAM ' + r.x + ', ' + r.y +
      (h ? ' · UV ' + h.u + ', ' + h.v : '') + (p ? '\nCLUT ' + p.x + ', ' + p.y : '');
    $('surfacePal').hidden = !p;
    if (p) drawWords($('surfaceColors'),p.width===16?16:32,p.width===16?1:8,raw.colors);
    $('surfaceDetail').hidden = false;
    const list = $('surfaceList');
    items.forEach((item,i) => {
      list.children[i].setAttribute('aria-pressed', String(item===m));
      if (item === m) {
        const thumb = list.children[i].querySelector('canvas');
        thumb.getContext('2d').drawImage(preview,0,0,thumb.width,thumb.height);
      }
    });
    say('');
    guide();
    draw();
  }
  async function scan(point) {
    clearChoice();
    say('Reading polygon lists…');
    const result = await request('scan',{...size(),...point});
    items = result.items;
    showList();
    $('surfaceCount').textContent = items.length + ' materials · ' + result.polygons + ' polygons';
    if (!items.length) {
      say(point ? 'No textured polygon here. Try another face or open Textures.' :
        'No supported textured polygons in memory. Try another frame or select an area in Video Memory.');
      return;
    }
    await choose(items[0]);
    if (point && items.length > 1) say(items.length + ' possible matches. Select a thumbnail to switch.');
  }
  async function corrupt(mode, stroke) {
    const m = selected;
    const params = {...fields(m),mode,strength:strength()};
    if (mode === 'sort') params.direction = $('surfaceDirection').value;
    if (stroke) Object.assign(params,{...size(),stroke,radius:radius()});
    const result = await request('edit',params,true);
    await choose(m);
    say(result.changed + (mode==='palette' ? ' palette entries' : ' texels') + ' changed. Use Undo to restore.');
    pollStatus();
  }
  async function bend(fx) {
    const data = fx === 'off' ? {fx} : {...fields(selected),fx,strength:strength()};
    setBend((await request('bend',data,true)).surface);
    pollStatus();
  }
  function setTool(next) {
    if (busy) return;
    tool = next;
    drag = null;
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.surfaceTool===tool));
    $('surfaceBody').hidden = !tool;
    $('surfaceAutoRow').hidden = tool !== 'pick';
    $('surfaceBrushRow').hidden = tool !== 'brush';
    $('surfaceScanRow').hidden = tool !== 'textures';
    $('surfaceManual').hidden = tool !== 'textures';
    say('');
    guide();
    if (tool && tool !== 'textures') $('viewScreen').click();
    refreshOverlay();
    if (tool === 'textures') run(() => scan());
  }
  for (const button of buttons) button.onclick = () => setTool(tool===button.dataset.surfaceTool ? '' : button.dataset.surfaceTool);
  for (const slider of panel.querySelectorAll('input[type=range]')) {
    slider.oninput = () => { slider.nextElementSibling.value = slider.value; };
  }
  // A useful brightness cutoff on a dark texture needs a higher starting
  // amount than a bit rotation. Remember the two settings independently.
  let alternateAmount = 85;
  $('surfaceMode').onchange = () => {
    const sorting = $('surfaceMode').value === 'sort';
    if ($('surfaceSort').hidden === sorting) {
      const amount = $('surfaceAmount');
      [amount.value, alternateAmount] = [alternateAmount, amount.value];
      amount.oninput();
    }
    $('surfaceSort').hidden = !sorting;
    $('surfaceEdit').textContent = sorting ? 'Sort texture' : 'Corrupt';
    say('');
  };
  $('surfaceRescan').onclick = () => run(() => scan());
  $('surfaceManual').ontoggle = () => {
    if ($('surfaceManual').open && tool === 'textures') $('viewMemory').click();
  };
  $('surfaceDepth').onchange = () => {
    $('surfacePX').disabled = $('surfacePY').disabled = $('surfaceDepth').value === '15';
  };
  $('surfaceDecode').onclick = () => run(async () => {
    const raw = await request('preview',{...app.targetRect,depth:$('surfaceDepth').value,
      px:$('surfacePX').valueAsNumber,py:$('surfacePY').valueAsNumber});
    await choose(raw.material,raw);
  });
  $('surfaceUnlock').onclick = () => { if (!busy) { clearChoice(); say(''); } };
  $('surfaceEdit').onclick = () => run(() => corrupt($('surfaceMode').value));
  $('surfaceRotate').onclick = () => run(() => corrupt('palette'));
  $('surfaceBend').onclick = () => run(() => bend($('surfaceFx').value));
  $('surfaceOff').onclick = () => run(() => bend('off'));
  $('surfaceTarget').onclick = () => {
    if (busy) return;
    const {x,y,width,height} = selected.rect;
    setTargetRect(x,y,width,height,'custom',true);
    $('viewMemory').click();
    say('Selected physical texture words in Video Memory.');
  };
  $('surfaceSynth').onclick = () => run(async () => {
    const {x,y} = selected.rect;
    const name = 'VRAM ' + x + ',' + y + ' · ' + selected.depth + 'b';
    await window.SynthLab.saveMaterial(preview,name);
    say('Saved to Video Synth materials.');
  });

  // Map around the black bars introduced by object-fit:contain. Keep
  // pointer capture until release so a stroke always makes one undo entry.
  function point(e, clip) {
    const r = overlay.getBoundingClientRect();
    const {width,height} = overlay;
    const scale = Math.min(r.width / width,r.height / height);
    const x = Math.floor((e.clientX-r.left-(r.width-width*scale)/2)/scale);
    const y = Math.floor((e.clientY-r.top-(r.height-height*scale)/2)/scale);
    if (!clip && (x<0 || x>=width || y<0 || y>=height)) return null;
    return {x:Math.max(0,Math.min(width-1,x)),y:Math.max(0,Math.min(height-1,y))};
  }
  function draw(cursor) {
    if (overlay.hidden) return;
    ctx.clearRect(0,0,overlay.width,overlay.height);
    if (selected?.hit) {
      const [a,b,c,d] = selected.hit.vertices;
      ctx.beginPath();
      ctx.moveTo(a.x,a.y);
      ctx.lineTo(b.x,b.y);
      if (d) ctx.lineTo(d.x,d.y);
      ctx.lineTo(c.x,c.y);
      ctx.closePath();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#62f3dc';
      ctx.stroke();
    }
    if (tool !== 'brush') return;
    if (drag?.points.length) {
      const points = drag.points;
      ctx.beginPath();
      ctx.moveTo(points[0].x,points[0].y);
      for (const p of points) ctx.lineTo(p.x,p.y);
      ctx.strokeStyle = 'rgba(98,243,220,.48)';
      ctx.lineWidth = radius()*2;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.stroke();
    }
    if (cursor) {
      ctx.beginPath();
      ctx.arc(cursor.x,cursor.y,radius(),0,Math.PI*2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#ffe366';
      ctx.stroke();
    }
  }
  function refreshOverlay() {
    const hidden = panel.hidden || workspace.hidden || workspace.getClientRects().length===0 ||
      !screenCanvas.classList.contains('loaded') ||
      app.viewMode!=='screen' || !['brush','pick'].includes(tool);
    if (overlay.hidden !== hidden) overlay.hidden = hidden;
    if (hidden) { drag=null; return; }
    if (overlay.width !== screenCanvas.width || overlay.height !== screenCanvas.height) {
      drag=null;
      Object.assign(overlay,size());
    }
    draw();
  }
  const watch = new MutationObserver(refreshOverlay);
  for (const el of [workspace,stage,screenCanvas,document.querySelector('.studio')]) {
    watch.observe(el,{attributes:true,attributeFilter:['class','hidden','width','height']});
  }
  overlay.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
  overlay.onpointerdown = e => {
    if (e.button || !e.isPrimary || busy || drag) return;
    e.preventDefault();
    const p = point(e);
    if (!p) return;
    if (tool==='pick') {
      run(async () => {
        await scan(p);
        if (selected && $('surfaceAuto').checked) await corrupt($('surfaceMode').value);
      });
    } else {
      overlay.setPointerCapture(e.pointerId);
      drag = {id:e.pointerId,points:[p]};
      draw(p);
    }
  };
  function appendPoint(e) {
    const p = point(e,true);
    const points = drag.points;
    const prev = points[points.length-1];
    if (prev.x!==p.x || prev.y!==p.y) points.push(p);
    draw(p);
  }
  overlay.onpointermove = e => {
    if (drag?.id===e.pointerId) appendPoint(e);
    else if (!drag) draw(point(e));
  };
  overlay.onpointerup = e => {
    if (drag?.id!==e.pointerId) return;
    appendPoint(e);
    const {points} = drag;
    drag = null;
    run(async () => {
      if (!selected) await scan(points[0]);
      if (selected) await corrupt($('surfaceMode').value,points);
    });
  };
  overlay.onlostpointercapture = overlay.onpointercancel = () => { drag=null; draw(); };
  overlay.onpointerleave = () => { if (!drag) draw(); };
  document.addEventListener('keydown',e => {
    if (e.key==='Escape' && tool && !overlay.hidden) setTool('');
  });
  function onStatus(data) {
    const gameKey = app.currentGame?.gameKey;
    const available = data.connected && !data.recovering && gameKey && !VideoSynth.active() && app.profileId !== 'synth';
    if (session && (!available || session.gameKey!==gameKey || session.session!==data.sessionId)) {
      generation++;
      session=null;
      busy=false;
      panel.removeAttribute('aria-busy');
      panel.hidden=true;
      setBend(null);
      clearChoice();
      setTool('');
      $('surfaceManual').open=false;
      $('surfaceAuto').checked=false;
    }
    if (!available) return;
    session = {session:data.sessionId,gameKey};
    panel.hidden = false;
    if (!busy) setBend(data.lua?.surfaceFx);
    if (!busy && selected && data.undoDepth < lastUndo) run(() => choose(selected));
    lastUndo = data.undoDepth;
  }
  return {
    onStatus,
    capture:() => activeBend && {...activeBend},
    async restore(data) {
      if (!session || VideoSynth.active()) return;
      const result = await request('restore',data ? {...fields(data),fx:data.fx,strength:data.strength} : {fx:'off'},true);
      setBend(result.surface);
      clearChoice();
    },
  };
})();
