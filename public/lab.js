'use strict';

// Loaded as a classic script after app.js. Selection uses the studio's custom
// targets, so the analysis view has no separate RAM-writing or FX engine.
window.LabStudio = (() => {
  const RAM = 0x200000;
  const categories = { texture: 'Textures', geometry: 'Geometry', lighting: 'Lighting', activity: 'Activity' };
  const hex = (n, width = 6) => n.toString(16).toUpperCase().padStart(width, '0');
  const rangeText = r => r.kind === 'ram' ? hex(r.start) + ' – ' + hex(r.end) :
    r.x + ', ' + r.y + '  /  ' + r.width + ' × ' + r.height;
  const shown = () => !$('labWorkspace').hidden && !document.hidden && !document.querySelector('.studio.theater');
  const sub = (id, value) => {
    const el = $(id);
    if (el.textContent !== String(value)) el.textContent = value;
  };
  const on = (id, handler) => $(id).addEventListener('click', handler);
  const gameQuery = () => new URLSearchParams({ gameKey, session }).toString();
  const showVram = () => document.querySelector('#viewSwitch [data-view="vram"]').click();

  let gameKey, session, profile, lastStatus, lastRead, edit, undoEdit, draft, results;
  let panel = 'discover', currentCategory = 'texture';
  let scanning = false, reading = false, saving = false, writing = false, loading = false;
  let idleToken;
  let generation = 0, manualBounds = false, liveTimer, queuedRead = false, editingAddress = false;

  function message(text, issue = false) {
    sub('labMessage', text);
    $('labMessage').classList.toggle('lab-error', issue);
  }
  function report(err) { message(err.message || String(err), true); }

  function init() {
    const root = $('labWorkspace');
    if (!root || root.childElementCount) return;
    root.innerHTML = `
      <nav class="tool-switch" aria-label="Laboratory tools">
        <button data-lab="discover" aria-pressed="true">Discover</button>
        <button data-lab="ram" aria-pressed="false">RAM</button>
        <button data-lab="vram" aria-pressed="false">VRAM</button>
        <button data-lab="profile" aria-pressed="false">Profile <span id="labCount"></span></button>
        <button data-lab="research" aria-pressed="false">Research</button>
      </nav>
      <header>
        <div class="lab-line">
          <strong id="labIdentity">No game connected</strong>
          <span id="labBridge">Offline</span>
        </div>
        <details>
          <summary>Hardware <span id="labStats">—</span></summary>
          <dl id="labDiagnostic"></dl>
        </details>
      </header>
      <p id="labMessage" role="status">Start a game, the cabin or Video Synth to sample memory.</p>
      <div id="labScroll">
        <section data-page="discover">
          <div class="lab-line">
            <h3>Memory activity</h3>
            <button class="btn btn-teal" id="labScan" disabled>Scan game</button>
          </div>
          <p>Each block covers 4 KiB. Scan while the picture is moving, then select a block to inspect its bytes.</p>
          <canvas id="labMap" width="512" height="176" aria-label="2 MiB RAM heatmap. Select a block to inspect it or enter a hex address in RAM."></canvas>
          <div class="lab-line lab-scale"><span>000000</span><span>Still <i></i> Active</span><span>1FFFFF</span></div>
          <p id="labSummary"></p>
          <details class="lab-game-only" id="labMotion">
            <summary>Find RAM by movement</summary>
            <p>Leave the game running. Stand still for the idle sample. For the next pass, turn, walk or repeat one action. Repeat to narrow the matches.</p>
            <div class="lab-row">
              <button class="btn btn-sm" id="labIdle" disabled>1. Sample idle</button>
              <button class="btn btn-sm" id="labAction" disabled>2. Sample action</button>
            </div>
            <p id="labMotionStatus" role="status"></p>
          </details>
          <nav id="labFilters" aria-label="Scan results"></nav>
          <div id="labResults" class="lab-list"></div>
          <p class="lab-game-only">Inspect targets and save a checkpoint before applying RAM effects.</p>
        </section>
        <section data-page="ram" hidden>
          <div class="lab-line">
            <h3>RAM inspector</h3>
            <label class="lab-check"><input type="checkbox" id="labLive"> Live · 2 Hz</label>
          </div>
          <div class="lab-row">
            <button class="btn btn-sm" id="labPrev" aria-label="Previous 192 bytes">←</button>
            <input type="text" id="labAddr" aria-label="Read from hex address" maxlength="8" value="0A0000" spellcheck="false">
            <button class="btn btn-sm" id="labNext" aria-label="Next 192 bytes">→</button>
            <button class="btn btn-sm btn-teal" id="labRead">Read</button>
          </div>
          <div id="labHex" tabindex="0" role="region" aria-label="Hexadecimal RAM contents">Read an address from 000000 to 1FFFFF.</div>
          <p id="labDiff">Changed bytes appear in amber between reads.</p>
          <h3>Custom RAM range</h3>
          <div class="lab-row">
            <label>Start · hex<input type="text" id="labStart" value="0A0000" maxlength="8" spellcheck="false"></label>
            <label>End · inclusive<input type="text" id="labEnd" value="0A00BF" maxlength="8" spellcheck="false"></label>
            <button class="btn btn-sm" id="labHere">Use readout</button>
          </div>
          <div class="lab-row"><input type="text" id="labRamName" aria-label="RAM target name" placeholder="Target name" maxlength="64">
            <button class="btn btn-sm" id="labSaveRam">Save</button><button class="btn btn-sm btn-teal" id="labUseRam">Target RAM</button>
          </div>
          <p id="labRamHint"></p>
        </section>
        <section data-page="vram" hidden>
          <div class="lab-line"><h3>VRAM editor</h3><button class="btn btn-sm" id="labShow">Show VRAM</button></div>
          <p>Drag a rectangle in Video Memory and choose Read selection. Or enter coordinates below and click Read.</p>
          <div class="lab-row" id="labBounds">
            <label>X<input type="number" id="labX" min="0" max="1023" value="320"></label>
            <label>Y<input type="number" id="labY" min="0" max="511" value="0"></label>
            <label>Width<input type="number" id="labWidth" min="1" max="1024" value="128"></label>
            <label>Height<input type="number" id="labHeight" min="1" max="512" value="128"></label>
          </div>
          <div class="lab-row">
            <button class="btn btn-sm" id="labSelection">Read selection</button>
            <button class="btn btn-sm btn-teal" id="labReadVram">Read</button>
            <button class="btn btn-sm" id="labUseVram">Target VRAM</button>
          </div>
          <div class="lab-row">
            <input type="text" id="labVramName" aria-label="VRAM target name" placeholder="Target name" maxlength="64">
            <button class="btn btn-sm" id="labSaveVram">Save target</button>
          </div>
          <div id="labBoard">
            <canvas id="labPaint" hidden aria-label="Paint RGB555 words by dragging. Shift-click to pick a color."></canvas>
            <span id="labEmpty">Read a rectangle to start painting</span>
          </div>
          <div class="lab-row">
            <input type="color" id="labInk" aria-label="Brush color" value="#00e8c6">
            <select id="labSize" aria-label="Brush size">
              <option value="1">1 px</option><option value="3" selected>3 px</option><option value="9">9 px</option><option value="21">21 px</option>
            </select>
            <button class="btn btn-sm" id="labInvert">Invert</button>
            <button class="btn btn-sm" id="labDiscard">Discard</button>
          </div>
          <div class="lab-row">
            <button class="btn btn-sm btn-teal" id="labWrite" disabled>Write changes</button>
            <button class="btn btn-sm" id="labUndo" disabled>Undo write</button>
          </div>
          <p>Drag to paint. Shift-click picks a color. Raw RGB555 words preserve the mask bit. Indexed textures may show different colors in-game. Games can overwrite live edits.</p>
        </section>
        <section data-page="profile" hidden>
          <h3 id="labProfileTitle">Game profile</h3>
          <div class="lab-row"><input type="text" maxlength="64" id="labName" aria-label="Profile name" placeholder="Name this profile"><button class="btn btn-sm" id="labRename">Rename</button></div>
          <p id="labProfileHint"></p>
          <div id="labSaved" class="lab-list"></div>
          <form id="labEdit" hidden>
            <h3>Edit target</h3>
            <input type="hidden" id="labId">
            <input type="text" maxlength="64" id="labLabel" aria-label="Target name" required>
            <div class="lab-row" id="labFields"></div>
            <div class="lab-row">
              <button class="btn btn-sm btn-teal" type="submit">Save changes</button>
              <button class="btn btn-sm" type="button" id="labCancel">Cancel</button>
              <button class="btn btn-sm btn-danger-outline" type="button" id="labRemove">Remove</button>
            </div>
          </form>
        </section>
        <section data-page="research" hidden>
          <div class="lab-line">
            <h3>Research notes</h3>
            <strong id="labCoverage"></strong>
          </div>
          <p>Preview a snapshot for your coding assistant. Only the text below goes to your clipboard. No files, saved names or memory contents are included.</p>
          <div class="lab-line lab-research-fields">
            <label for="labResearchVram">Video memory</label>
            <select id="labResearchVram">
              <option value="studio">Studio selection</option>
              <option value="editor">VRAM editor</option>
              <option value="omit">Omit</option>
            </select>
          </div>
          <label class="lab-check"><input type="checkbox" id="labResearchRam">Include RAM range <span id="labResearchRange"></span></label>
          <textarea id="labPreview" aria-label="Research notes preview" readonly spellcheck="false" placeholder="Connect a game or built-in program to preview notes."></textarea>
          <div class="lab-line lab-research-fields">
            <button class="btn btn-sm" id="labRefreshNotes">Refresh</button>
            <button class="btn btn-sm btn-teal" id="labCopyNotes" disabled>Copy Research Notes</button>
          </div>
          <p id="labCopyStatus" role="status"></p>
          <p>After pasting, add the scene, the effect you want and what you observed in PCSX-Redux.</p>
        </section>
      </div>`;

    const picker = document.createElement('select');
    picker.id = 'labPicker';
    picker.hidden = true;
    picker.setAttribute('aria-label', 'Apply saved lab target');
    document.querySelector('.target-bar').append(picker);
    picker.addEventListener('change', () => {
      const region = profile?.regions.find(r => r.id === picker.value);
      picker.value = '';
      if (region) applyTarget(region);
    });
    root.querySelectorAll('[data-lab]').forEach(b => b.onclick = () => showPanel(b.dataset.lab));
    on('labScan', scan);
    on('labIdle',()=>motion('idle'));
    on('labAction',()=>motion('action'));
    on('labRefreshNotes', previewNotes);
    on('labCopyNotes', copyNotes);
    $('labResearchVram').onchange = $('labResearchRam').onchange = previewNotes;
    $('labDiagnostic').parentNode.ontoggle = () => { if (lastStatus && shown()) renderStatus(lastStatus); };
    document.addEventListener('visibilitychange', () => { if (document.hidden) close(); else if (shown()) open(); });
    on('btnToggleTheater', () => { if (shown()) open(); else close(); });
    bindRam();
    bindVram();
    bindProfile();
    drawMap();
    renderResults();
    if (lastStatus) onStatus(lastStatus);
  }

  function showPanel(name) {
    if (panel !== name && gameKey) message('');
    panel = name;
    document.querySelectorAll('#labWorkspace [data-page]').forEach(el => { el.hidden = el.dataset.page !== name; });
    document.querySelectorAll('#labWorkspace [data-lab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lab === name));
    $('labScroll').scrollTop = 0;
    if (name !== 'ram') $('labLive').checked = false;
    if (name === 'research') previewNotes();
    syncLive();
  }

  function close() {
    if (liveTimer) clearInterval(liveTimer);
    liveTimer = null;
    queuedRead = false;
  }
  function open() {
    if (lastStatus) renderStatus(lastStatus);
    if (panel === 'research') previewNotes();
    syncLive();
  }
  function syncLive() {
    if (panel !== 'ram' || !$('labLive').checked || !gameKey || !shown()) {
      if (liveTimer) close();
      return;
    }
    if (liveTimer) return;
    liveTimer = setInterval(() => {
      if (!shown()) return close();
      if (!reading && !editingAddress) readRam();
    }, 500);
    readRam();
  }

  function syncMode() {
    // An acknowledged switch can precede the next poll. Immediately retire
    // requests, targets and editor contents belonging to the previous mode.
    if (lastStatus) onStatus(lastStatus);
  }

  function onStatus(data) {
    lastStatus = data;
    if (!$('labIdentity')) return;
    const synth = VideoSynth.active();
    const key = data.connected && !data.recovering && (data.gameIdentity?.gameKey === 'synth') === synth
      ? data.gameIdentity?.gameKey : null;
    const changed = key !== gameKey || data.sessionId !== session;
    if (changed) {
      if (edit?.dirty) draft = { gameKey, session, edit };
      gameKey = key;
      session = data.sessionId;
      const token = ++generation;
      close();
      scanning = reading = loading = writing = saving = queuedRead = editingAddress = false;
      profile = results = lastRead = edit = undoEdit = null;
      currentCategory = 'texture';
      categories.texture = synth ? 'Buffers' : 'Textures';
      idleToken=null;
      $('labIdle').disabled=!key;
      $('labAction').disabled=true;
      sub('labMotionStatus','');
      manualBounds = false;
      $('labResearchRam').checked = false;
      $('labResearchVram').value = 'studio';
      $('labPreview').value = '';
      $('labCopyNotes').disabled = true;
      sub('labCopyStatus', '');
      syncVramBounds();
      $('labEdit').hidden = true;
      $('labLive').checked = false;
      $('labName').value = $('labRamName').value = $('labVramName').value = '';
      for (const id of ['labAddr', 'labStart', 'labEnd']) $(id).value = $(id).defaultValue;
      for (const id of ['labScan', 'labLive', 'labRead', 'labNext', 'labPrev', 'labSaveRam', 'labUseRam',
        'labUseVram', 'labSaveVram', 'labRename']) $(id).disabled = !key;
      $('labHere').disabled = true;
      $('labUseRam').hidden = synth;
      sub('labScan', synth ? 'Scan synth' : 'Scan game');
      sub('labUseVram', synth ? 'Show region' : 'Target VRAM');
      sub('labRamHint', synth ? 'Save a range to inspect it again from the synth profile.' :
        'Target RAM sets the range in Studio. Apply an effect there to change the selected bytes.');
      sub('labProfileTitle', synth ? 'Synth profile' : 'Game profile');
      sub('labProfileHint', synth ? 'Save ranges and buffers here to inspect them across synth patterns.' :
        'Recall a saved range or rectangle in Studio. Targets stay local to this game.');
      sub('labHex', 'Read an address from 000000 to 1FFFFF.');
      sub('labDiff', 'Changed bytes appear in amber between reads.');
      sub('labSummary', '');
      message(key ? '' : data.connected ? 'Waiting for the current session…' : 'Start a game, the cabin or Video Synth to sample memory.');
      // A missed poll is not a reason to discard unsaved brush strokes.
      if (key && draft) {
        if (draft.session === session && draft.gameKey === key) {
          edit = draft.edit;
          for (const field of ['X', 'Y', 'Width', 'Height']) $('lab' + field).value = edit.region[field.toLowerCase()];
          if (panel === 'vram') message('Local VRAM changes restored.');
        }
        draft = null;
      }
      drawMap();
      renderResults();
      renderSaved();
      paintView();
      if (key) api('/api/lab/profile?' + gameQuery()).then(r => {
        if (token !== generation || r.profile.gameKey !== gameKey || profile) return;
        profile = r.profile;
        renderSaved();
      }).catch(err => { if (token === generation) report(err); });
    }
    if (shown()) {
      renderStatus(data);
      if (panel === 'research' && changed) previewNotes();
      syncLive();
    }
  }

  function renderStatus(data) {
    const connected = data.connected;
    const gpu = data.gpuInfo;
    const state = !connected ? 'Offline' : data.streamConnected ? 'Streaming' : 'Connected';
    sub('labBridge', state);
    sub('labIdentity', !connected ? 'No game connected' : VideoSynth.active()
      ? 'Video Synth · ' + VideoSynth.name() : profile?.name || data.gameIdentity?.gameTitle || 'PS1');
    sub('labStats', connected ? [data.streamFps + ' fps', (gpu?.totalPolys ?? '—') + ' polygons', Number.isInteger(data.lua?.rawPC) ? 'PC ' + hex(data.lua.rawPC, 8) : 'No PC'].join(' · ') : 'Waiting for PCSX-Redux');
    if (!$('labDiagnostic').parentNode.open) return;
    const info = {
      Profile: gameKey ? data.profile?.name || 'GPU Auto-Detect' : '—',
      'Disc serial': gameKey ? data.profile?.research?.serial || (data.profile?.research?.coverage === 'builtin' ? 'N/A' : 'Unknown') : '—',
      Display: connected && gpu ? gpu.dispW + ' × ' + gpu.dispH : '—',
      'Texture pages': connected ? gpu?.tpages?.length ?? '—' : '—',
      'Lua frames': data.lua?.frameCount ?? '—',
      'Frozen bytes': data.lua?.frozenCount ?? '—',
      Checkpoint: !connected ? '—' : data.hasDiskCheckpoint ? 'On disk' : data.hasCheckpoint ? 'In memory' : 'None',
      'Undo / rewind': connected ? data.undoDepth + ' / ' + data.rewindDepth : '—',
      'Auto-rescue': data.autoRescue ? 'On · ' + data.rescueCount + ' rescues' : 'Off',
    };
    const list = $('labDiagnostic');
    for (const [i, [label, value]] of Object.entries(info).entries()) {
      if (!list.children[2 * i]) {
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = label;
        list.append(dt, dd);
      }
      list.children[2 * i + 1].textContent = value;
    }
  }

  // Freeze the preview between polls so a live display change cannot alter
  // what the user reviewed just before copying.
  function previewNotes() {
    const preview = $('labPreview');
    preview.value = '';
    sub('labCopyStatus', '');
    sub('labCoverage', '');
    sub('labResearchRange', gameKey ? $('labStart').value + ' – ' + $('labEnd').value : '');
    for (const id of ['labRefreshNotes', 'labResearchVram', 'labResearchRam']) $(id).disabled = !gameKey;
    $('labCopyNotes').disabled = true;
    if (!gameKey) return;
    try {
      const source = $('labResearchVram').value;
      const { profile, studioVersion, gpuInfo } = lastStatus;
      const notes = ResearchNotes.build({
        research: profile?.research, studioVersion, display: gpuInfo,
        ram: $('labResearchRam').checked ? {
          start: address($('labStart').value), end: address($('labEnd').value),
        } : null,
        vram: source === 'editor' ? vramTarget() : source === 'studio' ? app.targetRect : null,
      });
      sub('labCoverage', notes.label);
      preview.value = notes.text;
      preview.scrollTop = 0;
      $('labCopyNotes').disabled = false;
    } catch (err) {
      sub('labCopyStatus', err.message);
    }
  }

  async function copyNotes() {
    const preview = $('labPreview');
    const text = preview.value;
    if (!gameKey || !text) return;
    const token = generation;
    try {
      await navigator.clipboard.writeText(text);
      if (token === generation && text === preview.value) sub('labCopyStatus', 'Research notes copied.');
    } catch {
      if (token !== generation || text !== preview.value || panel !== 'research' || !shown()) return;
      preview.focus();
      preview.select();
      sub('labCopyStatus', 'Clipboard unavailable. Press Ctrl+C or Command+C to copy the selected text.');
    }
  }

  async function motion(pass) {
    if (scanning || !gameKey || VideoSynth.active()) return;
    const token=generation, idle=pass==='idle';
    scanning=$('labScan').disabled=$('labIdle').disabled=$('labAction').disabled=true;
    try {
      if(!idle) {
        sub('labMotionStatus','Get ready to move…');
        await new Promise(r=>setTimeout(r,1100));
        if (token!==generation) return;
      }
      sub('labMotionStatus',idle?'Sampling idle RAM…':'Move now. Sampling the action…');
      const data=await api('/api/lab/compare?'+gameQuery(),{pass,token:idleToken});
      if(token!==generation)return;
      idleToken=data.token;
      sub('labMotionStatus',idle?'Idle sample ready. Choose Sample action.':
        data.changed ? 'Pass '+data.round+' · '+data.changed.toLocaleString()+' matching bytes. Inspect before editing.' :
        'No repeatable changes. Start again with a fresh idle sample.');
      if(!idle) {
        results={texture:[],geometry:[],lighting:[],...data};
        currentCategory='activity';
        sub('labSummary','Only changes absent from the idle sample are shown.');
        drawMap();renderResults();
      }
      message('Read only · RAM comparison');
    } catch (e) {
      if(token===generation){idleToken=null;sub('labMotionStatus','');report(e);}
    } finally {
      if(token===generation) {
        scanning=$('labScan').disabled=$('labIdle').disabled=false;
        $('labAction').disabled=!idleToken;
      }
    }
  }

  async function scan() {
    if (scanning || !gameKey) return;
    const token = generation;
    scanning = $('labScan').disabled = true;
    sub('labScan', 'Scanning…');
    message('Sampling memory. Keep the scene moving.');
    try {
      const data = await api('/api/lab/scan?' + gameQuery());
      if (token !== generation) return;
      results = data;
      drawMap();
      currentCategory = Object.keys(categories).find(key => data[key].length) || 'texture';
      renderResults();
      const count = Object.keys(categories).reduce((n, key) => n + data[key].length, 0);
      sub('labSummary', data.changed.toLocaleString() + ' bytes changed across three samples. ' +
        (data.changed ? 'Select a block to open RAM.' : 'Resume gameplay or move, then rescan.'));
      if (panel === 'discover') message(count + ' candidate targets · ' + new Date().toLocaleTimeString() + ' · Read only');
    } catch (err) { if (token === generation) report(err); }
    finally {
      if (token === generation) {
        scanning = $('labScan').disabled = false;
        sub('labScan', VideoSynth.active() ? 'Scan synth' : 'Scan game');
      }
    }
  }

  function drawMap() {
    const ctx = $('labMap').getContext('2d');
    ctx.clearRect(0, 0, 512, 176);
    for (let i = 0; i < 512; i++) {
      const count = results?.heat[i] || 0;
      const level = Math.log2(count + 1) / 12;
      ctx.fillStyle = count ? 'hsl(170 95% ' + (18 + 42 * level) + '%)' : '#252c40';
      ctx.fillRect(i % 32 * 16, (i >> 5) * 11, 14, 9);
    }
  }

  function row(target, buttons) {
    const el = document.createElement('div');
    el.className = 'lab-target';
    const meta = document.createElement('div');
    const desc = document.createElement('small'), text = document.createElement('strong');
    text.textContent = target.name;
    desc.textContent = (target.kind === 'ram' ? 'RAM  ' : 'VRAM  ') + rangeText(target);
    meta.append(text, desc);
    if (target.evidence) {
      const evidence = document.createElement('span');
      evidence.textContent = target.evidence;
      meta.append(evidence);
    }
    el.append(meta);
    for (const [name, fn] of Object.entries(buttons)) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-sm';
      btn.textContent = name;
      btn.onclick = () => fn(target);
      el.append(btn);
    }
    return el;
  }

  function renderResults() {
    const filters = $('labFilters'), list = $('labResults');
    filters.replaceChildren();
    list.replaceChildren();
    filters.hidden = !results;
    if (!results) {
      list.textContent = VideoSynth.active() ? 'Scan for frame buffers, moving geometry, lighting and RAM activity.' :
        'Scan for textures, geometry, lighting and RAM activity.';
      return;
    }
    for (const [key, label] of Object.entries(categories)) {
      const btn = document.createElement('button');
      btn.textContent = label + ' ' + results[key].length;
      btn.setAttribute('aria-pressed', key === currentCategory);
      btn.onclick = () => { currentCategory = key; renderResults(); };
      filters.append(btn);
    }
    if (!results[currentCategory].length) {
      list.textContent = 'No matching candidates. Try a different scene and rescan.';
    } else {
      for (const item of results[currentCategory]) list.append(row(item, { Inspect: inspect, Save: saveRegion }));
    }
  }

  function inspect(r) {
    showPanel(r.kind);
    if (r.kind === 'ram') {
      $('labRamName').value = r.name;
      $('labStart').value = hex(r.start);
      $('labEnd').value = hex(r.end);
      $('labAddr').value = hex(r.start);
      readRam();
    } else {
      $('labVramName').value = r.name;
      loadRect(r);
    }
  }

  function applyTarget(r) {
    const stop = text => { message(text, true); notify(text, 'warn'); };
    if (!gameKey) return stop('Connect a game or synth first.');
    if (VideoSynth.active()) {
      if (r.kind === 'ram') return inspect(r);
      setTargetRect(r.x, r.y, r.width, r.height, 'custom', true);
      showVram();
      if (r.x + r.width > 320 || r.y + r.height > 480) $('vramFull').click();
      return message('Selected ' + rangeText(r) + ' in Video Memory.');
    }
    if (r.kind === 'ram') {
      if ($('chkShapeLoop').checked) return stop('Stop Auto-Loop before changing the RAM range.');
      $('advRamStart').value = '0x' + hex(r.start);
      $('advRamEnd').value = '0x' + hex(r.end);
      app.shapeTarget = 'custom';
      document.querySelectorAll('#shapeTargetPills .mini-pill').forEach(b => b.classList.remove('active'));
      sub('shapeSubText', r.name + ' · ' + rangeText(r));
    } else {
      if (['chkImageLive', 'chkVideoLive', 'chkRamStream'].some(id => $(id).checked)) return stop('Stop live VRAM effects before selecting a target.');
      setTargetRect(r.x, r.y, r.width, r.height, 'custom');
    }
    const text = r.name + ' selected · ' + r.kind.toUpperCase() + ' ' + rangeText(r);
    notify(text);
    message(text);
  }

  function address(value) {
    if (!/^(?:0x)?[0-9a-f]{1,6}$/i.test(value.trim()) || parseInt(value, 16) >= RAM) {
      throw new Error('Enter a RAM address from 000000 to 1FFFFF.');
    }
    return parseInt(value, 16);
  }

  function ramTarget() {
    const start = address($('labStart').value), end = address($('labEnd').value);
    if (start > RAM - 4 || end <= start) throw new Error('Select at least two bytes. Start at 1FFFFC or earlier.');
    return { kind: 'ram', start, end, name: $('labRamName').value.trim() || 'RAM ' + hex(start) };
  }

  async function readRam() {
    if (!gameKey) return message('Connect an emulator to read memory.', true);
    if (reading) { queuedRead = true; return; }
    reading = true;
    const token = generation;
    try {
      const typed = $('labAddr').value;
      const start = address(typed);
      $('labHere').disabled = lastRead?.start !== start;
      const r = await api('/api/lab/ram?' + gameQuery() + '&start=' + start);
      if (token !== generation || queuedRead || $('labAddr').value !== typed) return;
      if (panel === 'ram' && $('labMessage').classList.contains('lab-error')) message('');
      $('labHere').disabled = false;
      const previous = lastRead?.start === start ? lastRead.bytes : null;
      if (previous && r.bytes.every((byte, i) => previous[i] === byte)) {
        for (const el of $('labHex').querySelectorAll('.lab-change')) el.classList.remove('lab-change');
        sub('labDiff', r.bytes.length + ' bytes at ' + hex(start) + ' · 0 changed');
        return;
      }
      const fragment = document.createDocumentFragment();
      let diff = 0;
      for (let n = 0; n < r.bytes.length; n += 16) {
        const bytes = r.bytes.slice(n, n + 16);
        const label = document.createElement('em');
        label.textContent = hex(start + n) + ' ';
        fragment.append(label);
        bytes.forEach((value, j) => {
          const span = document.createElement('span');
          if (previous && previous[n + j] !== value) { span.className = 'lab-change'; diff++; }
          span.textContent = hex(value, 2) + (j === 7 ? '  ' : ' ');
          span.title = '0x' + hex(start + n + j) + ' · ' + value;
          fragment.append(span);
        });
        fragment.append(' '.repeat((16 - bytes.length) * 3) + ' ' +
          bytes.map(v => v >= 32 && v < 127 ? String.fromCharCode(v) : '.').join('') + '\n');
      }
      $('labHex').replaceChildren(fragment);
      sub('labDiff', r.bytes.length + ' bytes at ' + hex(start) + (previous ? ' · ' + diff + ' changed' : ' · First sample'));
      lastRead = r;
    } catch (err) {
      if (token === generation && !queuedRead) {
        $('labLive').checked = false;
        close();
        report(err);
      }
    } finally {
      if (token === generation) {
        reading = false;
        if (queuedRead) { queuedRead = false; readRam(); }
      }
    }
  }

  function bindRam() {
    const pageAt = e => {
      const bounds = $('labMap').getBoundingClientRect();
      return Math.max(0, Math.min(31, Math.floor((e.clientX - bounds.left) / bounds.width * 32))) +
        32 * Math.max(0, Math.min(15, Math.floor((e.clientY - bounds.top) / bounds.height * 16)));
    };
    $('labMap').onpointermove = e => {
      const page = pageAt(e);
      $('labMap').title = hex(page * 4096) + (results ? ' · ' + results.heat[page] + ' bytes changed' : '');
    };
    $('labMap').onclick = e => {
      const start = pageAt(e) * 4096;
      inspect({ kind: 'ram', start, end: start + 4095, name: 'Page ' + hex(start) });
    };
    on('labRead', readRam);
    $('labLive').onchange = syncLive;
    $('labAddr').oninput = () => { editingAddress = $('labHere').disabled = true; };
    $('labAddr').onblur = () => { editingAddress = false; };
    $('labAddr').onkeydown = e => {
      if (e.key === 'Enter') { editingAddress = false; readRam(); }
    };
    for (const [id, delta] of [['labPrev', -192], ['labNext', 192]]) {
      on(id, () => {
        try {
          $('labAddr').value = hex(Math.min(RAM - 1, Math.max(0, address($('labAddr').value) + delta)));
          readRam();
        } catch (err) { report(err); }
      });
    }
    on('labHere', () => {
      if (!lastRead) return message('Read an address first.', true);
      $('labStart').value = hex(lastRead.start);
      $('labEnd').value = hex(lastRead.start + lastRead.bytes.length - 1);
      $('labRamName').value = '';
    });
    on('labUseRam', () => { try { applyTarget(ramTarget()); } catch (err) { report(err); } });
    on('labSaveRam', () => { try { saveRegion(ramTarget()); } catch (err) { report(err); } });
  }

  // Suggest the selected frame on the synth. Don't overwrite a rectangle
  // the user typed, a pending read, or the bounds of a loaded edit.
  function syncVramBounds() {
    if (!$('labBounds') || manualBounds || loading || writing || edit) return;
    for (const field of ['X', 'Y', 'Width', 'Height']) {
      const input = $('lab' + field);
      input.value = VideoSynth.active() ? app.targetRect[field.toLowerCase()] : input.defaultValue;
    }
  }

  function vramTarget() {
    const [x, y, width, height] = ['X', 'Y', 'Width', 'Height'].map(key => $('lab' + key).valueAsNumber);
    if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 ||
        height < 1 || x + width > 1024 || y + height > 512) throw new Error('Choose a rectangle inside 1024 × 512 VRAM.');
    return { kind: 'vram', x, y, width, height, name: $('labVramName').value.trim() || 'VRAM ' + x + ', ' + y };
  }

  async function requestRect({ x, y, width, height }, editWords) {
    if (!gameKey) throw new Error('Connect an emulator to edit VRAM.');
    const qs = new URLSearchParams({ gameKey, session, x, y, width, height });
    const res = await fetch('/api/lab/vram?' + qs, editWords ? {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob(editWords),
    } : {});
    if (!res.ok) {
      const reply = await res.json().catch(() => null);
      throw new Error(reply?.error || 'Could not access VRAM.');
    }
    const words = new Uint16Array(await res.arrayBuffer());
    if (words.length !== width * height * (editWords ? 2 : 1)) throw new Error('Incomplete VRAM response.');
    return words;
  }

  async function loadRect(rect) {
    if (writing) return;
    if (edit?.dirty) return message('Write or discard this edit before reading another region.', true);
    const token = generation;
    // A newer selection supersedes a slow fetch. Do not let the first
    // response replace a later choice, even within a single session.
    const request = loading = {};
    edit = null;
    paintView();
    try {
      for (const key of ['X', 'Y', 'Width', 'Height']) $('lab' + key).value = rect[key.toLowerCase()];
      const region = vramTarget();
      const original = await requestRect(region);
      if (token !== generation || request !== loading) return;
      edit = { region, original, pixels: original.slice(), dirty: false };
      if (panel === 'vram') message('Editing ' + rangeText(region) + ' · Changes stay local until written.');
    } catch (err) { if (token === generation && loading === request) report(err); }
    finally { if (loading === request) { loading = false; paintView(); } }
  }

  function paintControls() {
    const busy = !!loading || writing;
    $('labWrite').disabled = !edit?.dirty || busy;
    $('labUndo').disabled = !undoEdit || busy || !!edit?.dirty;
    $('labDiscard').disabled = !edit?.dirty || busy;
    $('labInvert').disabled = !edit || busy;
    $('labReadVram').disabled = $('labSelection').disabled = !gameKey || writing;
    $('labBounds').inert = writing;
    sub('labEmpty', loading ? 'Reading VRAM…' : 'Read a rectangle to start painting');
  }

  function paintView(area) {
    const canvas = $('labPaint');
    canvas.hidden = !edit;
    $('labEmpty').hidden = !!edit;
    paintControls();
    if (!edit) return;
    const { width, height } = edit.region;
    if (!area) canvas.style.width = 'min(100%, ' + Math.max(12, 230 * width / height) + 'px)';
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    const image = edit.image ||= ctx.createImageData(width, height);
    const { left, top, right, bottom } = area || { left: 0, top: 0, right: width, bottom: height };
    for (let y = top; y < bottom; y++) {
      for (let i = y * width + left; i < y * width + right; i++) {
        const value = edit.pixels[i];
        image.data[i * 4] = (value & 31) << 3;
        image.data[i * 4 + 1] = (value >> 5 & 31) << 3;
        image.data[i * 4 + 2] = (value >> 10 & 31) << 3;
        image.data[i * 4 + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0, left, top, right - left, bottom - top);
  }

  async function commit(undo = false) {
    if (writing || loading || (undo ? !undoEdit || edit?.dirty : !edit?.dirty)) return;
    const token = generation;
    const target = undo ? undoEdit : edit;
    const { region, original, pixels } = target;
    writing = true;
    paintControls();
    try {
      if (!undo && rangeText(vramTarget()) !== rangeText(region)) {
        throw new Error('Restore the loaded bounds ' + rangeText(region) + ' to write this edit, or discard it and read the new region.');
      }
      const result = await requestRect(region, undo ? [pixels, original] : [original, pixels]);
      if (token !== generation) return;
      const before = result.subarray(0, original.length), merged = result.subarray(original.length);
      let count = 0;
      for (let i = 0; i < merged.length; i++) if (merged[i] !== before[i]) count++;
      if (!count) {
        if (undo) undoEdit = null;
        else edit.dirty = false;
        return message('No words changed.');
      }
      undoEdit = undo ? null : { region, original: before, pixels: merged };
      edit = { region, original: merged, pixels: merged.slice(), dirty: false };
      for (const key of ['X', 'Y', 'Width', 'Height']) $('lab' + key).value = region[key.toLowerCase()];
      const summary = (undo ? 'Restored ' : 'Wrote ') + count + ' VRAM words at ' + region.x + ', ' + region.y + '.';
      if (panel === 'vram') message(summary);
      else notify(summary);
      pullVram();
    } catch (err) { if (token === generation) report(err); }
    finally { if (token === generation) { writing = false; paintView(); } }
  }

  function bindVram() {
    $('labBounds').oninput = () => {
      manualBounds = true;
      if (loading) { loading = false; paintView(); }
    };
    on('labShow', showVram);
    on('labSelection', () => loadRect(app.targetRect));
    on('labReadVram', () => { try { loadRect(vramTarget()); } catch (err) { report(err); } });
    on('labUseVram', () => { try { applyTarget(vramTarget()); } catch (err) { report(err); } });
    on('labSaveVram', () => { try { saveRegion(vramTarget()); } catch (err) { report(err); } });
    on('labWrite', () => commit());
    on('labUndo', () => commit(true));
    on('labDiscard', () => {
      if (!edit || writing) return;
      edit.pixels.set(edit.original);
      edit.dirty = false;
      paintView();
      message('Local changes discarded.');
    });
    on('labInvert', () => {
      if (!edit || writing || loading) return;
      for (let i = 0; i < edit.pixels.length; i++) edit.pixels[i] ^= 0x7fff;
      edit.dirty = true;
      paintView();
    });

    const canvas = $('labPaint');
    let prev;
    function brush(e) {
      if (!edit || writing || loading) return;
      const { width, height } = edit.region;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(width - 1, Math.floor((e.clientX - rect.left) * width / rect.width)));
      const y = Math.max(0, Math.min(height - 1, Math.floor((e.clientY - rect.top) * height / rect.height)));
      if (e.shiftKey) {
        const p = edit.pixels[x + y * width];
        $('labInk').value = '#' + [p, p >> 5, p >> 10].map(c => hex((c & 31) << 3, 2)).join('');
        return;
      }
      const rgb = parseInt($('labInk').value.slice(1), 16);
      const color = (rgb >> 19 & 31) | ((rgb >> 11 & 31) << 5) | ((rgb >> 3 & 31) << 10);
      const size = Number($('labSize').value) >> 1;
      prev ||= { x, y };
      const steps = Math.max(1, Math.abs(x - prev.x), Math.abs(y - prev.y));
      for (let k = 1; k <= steps; k++) {
        const cx = Math.round(prev.x + (x - prev.x) * k / steps);
        const cy = Math.round(prev.y + (y - prev.y) * k / steps);
        for (let j = Math.max(0, cy - size); j <= Math.min(height - 1, cy + size); j++) {
          for (let i = Math.max(0, cx - size); i <= Math.min(width - 1, cx + size); i++) {
            const idx = j * width + i;
            edit.pixels[idx] = (edit.pixels[idx] & 0x8000) | color;
          }
        }
      }
      edit.dirty = true;
      paintView({
        left: Math.max(0, Math.min(prev.x, x) - size), top: Math.max(0, Math.min(prev.y, y) - size),
        right: Math.min(width, Math.max(prev.x, x) + size + 1), bottom: Math.min(height, Math.max(prev.y, y) + size + 1),
      });
      prev = { x, y };
    }
    canvas.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary) return;
      prev = null; canvas.setPointerCapture(e.pointerId); brush(e);
    };
    canvas.onpointermove = e => { if (canvas.hasPointerCapture(e.pointerId)) brush(e); };
  }

  function renderSaved() {
    const list = $('labSaved'), picker = $('labPicker');
    list.replaceChildren();
    picker.replaceChildren(new Option('Saved targets', ''));
    const regions = profile?.regions || [];
    picker.hidden = !regions.length || VideoSynth.active();
    sub('labCount', regions.length || '');
    if (!regions.length) list.textContent = 'No saved targets.';
    if (profile) $('labName').value = profile.name;
    for (const r of regions) {
      list.append(row(r, VideoSynth.active() ? { Inspect: inspect, Edit: editRegion } : { Use: applyTarget, Edit: editRegion }));
      picker.append(new Option(r.kind.toUpperCase() + ' · ' + r.name, r.id));
    }
  }

  async function saveProfile(update, success) {
    if (!gameKey || !app.connected) return message('Connect to the game before saving targets.', true);
    if (saving) return;
    saving = true;
    const token = generation;
    try {
      const result = await api('/api/lab/profile?' + gameQuery(), { gameKey, ...update });
      if (token !== generation) return;
      profile = result.profile;
      renderSaved();
      $('labEdit').hidden = true;
      if (shown()) renderStatus(lastStatus);
      message(success);
    } catch (err) { if (token === generation) report(err); }
    finally { if (token === generation) saving = false; }
  }
  function saveRegion(region) {
    return saveProfile({ region }, 'Saved ' + region.name + ' to this profile.');
  }

  const fields = kind => kind === 'ram' ? ['start', 'end'] : ['x', 'y', 'width', 'height'];
  function editRegion(region) {
    $('labId').value = region.id;
    $('labLabel').value = region.name;
    $('labFields').replaceChildren();
    for (const name of fields(region.kind)) {
      const input = document.createElement('input');
      input.type = region.kind === 'ram' ? 'text' : 'number';
      input.required = true;
      input.name = name;
      input.value = region.kind === 'ram' ? hex(region[name]) : region[name];
      const label = document.createElement('label');
      label.textContent = name + (region.kind === 'ram' ? ' · hex' : '');
      label.append(input);
      $('labFields').append(label);
    }
    $('labEdit').hidden = false;
    $('labLabel').focus();
    $('labEdit').scrollIntoView({ block: 'nearest' });
  }
  function bindProfile() {
    on('labRename', () => saveProfile({ name: $('labName').value }, 'Profile renamed.'));
    on('labCancel', () => { $('labEdit').hidden = true; });
    on('labRemove', () => {
      if (confirm('Remove this saved target from your game profile?')) saveProfile({ removeId: $('labId').value }, 'Removed saved target.');
    });
    $('labEdit').onsubmit = e => {
      e.preventDefault();
      const target = profile.regions.find(r => r.id === $('labId').value);
      if (!target) return;
      try {
        const region = { ...target, name: $('labLabel').value };
        for (const name of fields(region.kind)) {
          const value = $('labEdit').elements.namedItem(name).value;
          region[name] = region.kind === 'ram' ? address(value) : Number(value);
        }
        saveRegion(region);
      } catch (err) { report(err); }
    };
  }

  return { init, onStatus, syncVramBounds, syncMode, open, close };
})();
