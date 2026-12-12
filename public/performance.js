'use strict';

window.PerformanceDeck = (() => {
  const $ = (id) => document.getElementById(id);
  const { controls, morph, clamp } = StudioCore;
  const macros = [];
  const endpoints = { A: null, B: null };
  const captures = { A: 0, B: 0 };
  const extraRanges = {
    shapeStrength: 'Shape strength', fxIntensity: 'Video intensity', fxColor: 'Color shift',
    ramNoise: 'RAM noise', ramScroll: 'RAM scroll', ramScrub: 'RAM offset', audioVol: 'Song volume',
    gpuStrength: 'GPU strength', gpuSpeed: 'GPU speed', gpuSpread: 'Poly reach',
    waveDepth: 'Wave depth', waveSpeed: 'Wave speed', waveSpread: 'Wave spread',
    patchGain: 'Patch gain', spuStrength: 'SPU depth', spuSpeed: 'SPU speed',
    vramSigStrength: 'VRAM depth', vramSigSpeed: 'VRAM speed',
  };
  let panel, page = 'live', profile = '', options = new Map(), optionKey = '', pads = [], padKey = '';
  let assignments = [], mappings = {}, midi = null, learning = null;
  const devices = new Set(), down = new Set();
  let pending = new Map(), history = false, busy = false, frame = 0, generation = 0;
  let lastGesture = 0;
  const gestures = new Set();
  const fail = (e) => notify(e.message || String(e), 'warn');
  const storageKey = () => 'scph-rot.performance.v1.' + profile;

  function open(next = page) {
    if (!panel) return;
    if (['live', 'mix', 'midi'].includes(next)) page = next;
    for (const b of panel.querySelectorAll('[data-deck]')) b.setAttribute('aria-pressed', b.dataset.deck === page);
    for (const section of panel.querySelectorAll('[data-deck-page]')) section.hidden = section.dataset.deckPage !== page;
    if (page !== 'midi') leave();
    render();
  }

  function leave() {
    // A controller should keep working offstage, but a hidden Learn button
    // must never capture the next note.
    if (learning) { learning = null; showMidi(); }
  }

  function save() {
    try { localStorage.setItem(storageKey(), JSON.stringify({ assignments, mappings })); }
    catch { notify('Mappings are available for this session only. Browser storage is unavailable.', 'warn'); }
  }

  function loadProfile() {
    const current = VideoSynth.active() ? 'synth' : app.profileId || 'generic';
    if (profile === current) return;
    // Only A/B blends can intentionally cross the cabin/synth boundary.
    const nextMix = pending.get('morph');
    cancelInput();
    if (nextMix !== undefined && endpoints.A && endpoints.B) queue('morph', nextMix);
    profile = current;
    assignments = [];
    mappings = {};
    optionKey = '';
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()));
      if (Array.isArray(saved?.assignments)) assignments = saved.assignments.slice(0, 8).map(a =>
        typeof a?.key === 'string' && typeof a.label === 'string' ? a : null);
      for (const [target, binding] of Object.entries(saved?.mappings || {})) {
        if (/^(m[0-7]|morph|pad\/.+)$/.test(target) && typeof binding?.key === 'string' &&
            typeof binding.description === 'string') mappings[target] = binding;
      }
    } catch { /* An empty deck is usable without browser storage. */ }
  }

  // Module IDs change on recall. Route by effect identity and occurrence
  // so removing an unrelated module never redirects a physical controller.
  function destinations(s) {
    const list = controls(s, Studio.ranges(s.synthMode));
    // Keep the eight default synth mappings stable even if a rack effect
    // was added before switching out of the cabin.
    if (s.synthMode) list.sort((a, b) => Number(a.path[0] === 'rack') - Number(b.path[0] === 'rack'));
    const map = new Map();
    const counts = new Map();
    for (const item of list) {
      const [scope, group, i, field] = item.path;
      if (s.synthMode && (group === 'vramFxLoop' || group === 'ramFeedLoop')) continue;
      const object = scope === 'rack' && field ? s.rack[group][i] : null;
      const name = object ? JSON.stringify([group, object.kind, object.fx, object.mode, object.zone,
        object.waveform, object.source, object.dest, object.target, field]) : item.path.join('/');
      const ordinal = 1 + (counts.get(name) || 0);
      counts.set(name, ordinal);
      const key = name + '#' + ordinal;
      const label = item.label + (ordinal > 1 ? ' (' + ordinal + ')' : '');
      map.set(key, { ...item, label, value: item.path.reduce((obj, k) => obj[k], s),
        step: field === 'speed' && group !== 'modules' ? 0.05 : 1 });
    }
    for (const [id, label] of Object.entries(extraRanges)) {
      if (s.synthMode && id !== 'audioVol') continue;
      const input = $(id);
      if (!input || map.has('values/' + id + '#1')) continue;
      const live = id === 'audioVol' || (id === 'shapeStrength' && $('chkShapeLoop').checked) ||
        (id.startsWith('fx') && s.rack.vramFxLoop?.enabled) || (id.startsWith('ram') && s.rack.ramFeedLoop?.enabled);
      map.set('control/' + id, { label: live ? label : 'Setup · ' + label, input, bounds: [Number(input.min), Number(input.max)],
        step: Number(input.step) || 1, value: Number(input.value) });
    }
    return map;
  }

  function autoName(label) {
    if (!label) return 'Auto';
    const [name, field] = label.replace(/^(GPU|SPU|Wave|VRAM):\s*/i, '').split(' · ');
    const short = field ? field.charAt(0).toUpperCase() + field.slice(1) + ' · ' + name : name;
    return '↻ ' + short;
  }

  function sync(refreshMidi = true) {
    if (!panel || (panel.hidden && !midi)) return;
    loadProfile();
    options = destinations(Studio.snapshot());
    const keys = [...options.keys()];
    const sig = JSON.stringify([keys.map(key => [key, options.get(key).label]), assignments, app.connected]);
    const rebuild = sig !== optionKey;
    optionKey = sig;
    macros.forEach(({ select, range, value }, i) => {
      const key = assignments[i]?.key || keys[i];
      const item = options.get(key);
      macros[i].liveInput = profile === 'synth' && item?.path?.[0] === 'values' ? $(item.path[1]) : null;
      if (rebuild) {
        select.replaceChildren(new Option(autoName(options.get(keys[i])?.label), ''));
        for (const [id, control] of options) select.add(new Option(control.label, id));
        if (assignments[i] && !item) select.add(new Option('Offline · ' + assignments[i].label, key));
        select.value = assignments[i]?.key || '';
        select.title = item ? (assignments[i] ? '' : 'Auto · ') + item.label :
          'Add the assigned effect to the rack to activate this macro.';
      }
      range.disabled = !item || !app.connected;
      if (!item) {
        value.textContent = '—';
        range.setAttribute('aria-label', 'Macro ' + (i + 1) + ' · Unavailable');
        return;
      }
      if (gestures.has(i) || pending.has(key)) return;
      range.min = item.bounds[0];
      range.max = item.bounds[1];
      range.step = item.step;
      range.value = item.value;
      value.textContent = range.value;
      range.setAttribute('aria-label', 'Macro ' + (i + 1) + ' · ' + item.label);
    });
    if (refreshMidi && rebuild && page === 'midi') midiTargets();
  }

  // Monitor gestures, synth pads and the quick pattern selector can all
  // change the underlying faders without going through a rack write.
  function syncSynth() {
    if (!panel || panel.hidden || page !== 'live' || busy || pending.size) return;
    macros.forEach(({ liveInput, range, value }, i) => {
      if (!liveInput || gestures.has(i) || range.value === liveInput.value) return;
      range.value = liveInput.value;
      value.textContent = range.value;
    });
  }

  // Coalesce input while a rack write is in flight, always applying the last
  // value of each fader. A continuous gesture creates one undo point.
  function queue(id, value, first) {
    if (!app.connected) return notify('Launch the test scene or a game to perform.', 'warn');
    const now = performance.now();
    history ||= first || !lastGesture || now - lastGesture > 500;
    lastGesture = now;
    pending.set(id, value);
    if (!busy && !frame) frame = requestAnimationFrame(flush);
  }

  async function flush() {
    frame = 0;
    if (busy || !pending.size) return;
    const batch = pending, undo = history, gen = generation;
    busy = true;
    history = false;
    pending = new Map();
    let applied = false;
    try {
      const blending = batch.has('morph');
      const s = blending ? morph(endpoints.A, endpoints.B, batch.get('morph') / 100) : Studio.snapshot();
      const controls = destinations(s);
      let changed = blending;
      for (const [key, val] of batch) {
        const path = controls.get(key)?.path;
        if (!path) continue;
        const target = path.slice(0, -1).reduce((obj, k) => obj[k], s);
        target[path.at(-1)] = val;
        changed = true;
      }
      if (changed) applied = await Studio.apply(s, { history: undo, valid: () => gen === generation });
    } catch (e) {
      if (gen === generation) {
        pending.clear();
        fail(e);
      }
    } finally {
      busy = false;
      if (pending.size && !frame) frame = requestAnimationFrame(flush);
      // Successful Studio.apply already synchronized the macro controls.
      else if (!applied) sync();
    }
  }

  function slide(id, first = false) {
    if (id === 'morph') {
      const n = Number($('deckMorph').value);
      $('deckMix').textContent = (100 - n) + ' / ' + n;
      if (endpoints.A && endpoints.B) queue(id, n, first);
      return;
    }
    const { select, range, value } = macros[id];
    const key = select.value || [...options.keys()][id];
    const item = options.get(key);
    if (!item) return;
    value.textContent = range.value;
    if (item.input) {
      item.input.value = range.value;
      item.input.dispatchEvent(new Event('input', { bubbles: true }));
    } else queue(key, Number(range.value), first);
  }

  function bind(range, id) {
    let fresh = false;
    range.addEventListener('pointerdown', () => { gestures.add(id); fresh = true; });
    for (const event of ['pointerup', 'pointercancel', 'blur', 'lostpointercapture']) {
      range.addEventListener(event, () => { gestures.delete(id); fresh = false; });
    }
    range.addEventListener('input', () => { slide(id, fresh); fresh = false; });
  }

  function positionFader() {
    const both = !!(endpoints.A && endpoints.B);
    const fader = $('deckFader');
    // One physical control and one MIDI assignment for both pages.
    const slot = $(page === 'live' ? 'deckLiveMix' : 'deckMixSlot');
    if (fader.parentNode !== slot) slot.append(fader);
    $('deckLiveMix').hidden = !both;
    $('deckMorph').disabled = !both || !app.connected;
    $('deckClearMix').disabled = !endpoints.A && !endpoints.B;
    for (const letter of ['A', 'B']) {
      $('deckPlay' + letter).disabled = !app.connected || !endpoints[letter];
      $('deckSet' + letter).disabled = !app.connected;
    }
  }

  async function capture(letter, readScene) {
    if (!['A', 'B'].includes(letter)) return;
    if (!app.connected) return notify('Launch a game or the test scene to set endpoints.', 'warn');
    // A scene load and a live snapshot can finish in either order. Only the
    // latest request for this slot can replace it, including after Clear A/B.
    const gen = generation, request = ++captures[letter];
    const current = () => gen === generation && request === captures[letter];
    let scene;
    try {
      scene = readScene ? await readScene() : { start: await Studio.snap() };
    } catch (e) {
      if (current()) fail(e);
      return;
    }
    if (!current() || !scene?.start?.rack) return;
    const { start: snapshot, name: sceneName, bookmark } = scene;
    endpoints[letter] = structuredClone(snapshot);
    const preview = $('deckPreview' + letter);
    const name = $('deckName' + letter);
    name.textContent = sceneName || (snapshot.synthMode ? VideoSynth.name() : app.currentGame?.gameTitle || 'Live controls');
    name.title = name.textContent;
    preview.replaceChildren();
    if (bookmark) {
      const img = new Image();
      img.alt = '';
      img.onerror = () => img.remove();
      img.src = '/api/savestates/thumb/' + encodeURIComponent(bookmark) + '.png';
      preview.append(img);
    } else if (!sceneName) {
      const source = $('screenCanvas');
      const frame = document.createElement('canvas');
      frame.width = 112;
      frame.height = 84;
      frame.getContext('2d').drawImage(source, 0, 0, frame.width, frame.height);
      preview.append(frame);
    }
    $('deckSet' + letter).textContent = 'Replace ' + letter;
    $('deckSet' + letter).classList.add('deck-set');
    const both = !!(endpoints.A && endpoints.B);
    positionFader();
    $('deckHint').textContent = both ? 'Drag to blend. Patterns and switches change halfway.' :
      'Change the look, then set ' + (letter === 'A' ? 'B' : 'A') + '.';
    $('deckMorph').value = letter === 'A' ? 0 : 100;
    $('deckMix').textContent = letter === 'A' ? '100 / 0' : '0 / 100';
    notify(sceneName ? sceneName + ' assigned to ' + letter + ' in Performance → A/B Mix.' : 'Stored controls in ' + letter + '.');
  }

  function cancelInput() {
    generation++;
    cancelAnimationFrame(frame);
    frame = 0;
    pending.clear();
    history = false;
    lastGesture = 0;
    gestures.clear();
    leave();
    down.clear();
  }

  function clearMix() {
    cancelInput();
    endpoints.A = endpoints.B = null;
    for (const letter of ['A', 'B']) {
      $('deckPreview' + letter).replaceChildren();
      $('deckName' + letter).textContent = 'Empty';
      $('deckName' + letter).title = '';
      $('deckSet' + letter).textContent = 'Set ' + letter;
      $('deckSet' + letter).classList.remove('deck-set');
    }
    $('deckMorph').value = 0;
    $('deckMix').textContent = 'A / B';
    $('deckHint').textContent = 'Set A, change the look, then set B.';
    positionFader();
  }

  function clear() {
    optionKey = '';
    if (!panel) return;
    clearMix();
    showMidi();
  }

  async function play(p) {
    if (!p || !app.connected) return notify('Start a game or the 3D test scene first.', 'warn');
    if (VideoSynth.active()) return SynthEffects.preset(p);
    // Studio.onAction refreshes the rack after a successful preset request.
    try { await runInstantPreset(p.id); } catch (e) { fail(e); }
  }

  function render() {
    if (!panel) return;
    loadProfile();
    if (panel.hidden && !midi) return;
    pads = Studio.pinList();
    const synth = VideoSynth.active();
    const filtered = pads.length > 0 && pads.length < (synth ? SynthRouting.presets.length : app.profile?.presets?.length || 0);
    $('deckPadTitle').textContent = filtered ? 'Pinned effects' : 'Effect pads';
    $('deckPadTip').textContent = !app.connected ? 'Start a session to play effects and macros.' :
      !pads.length ? 'No effects are available for this session.' :
      filtered ? 'Showing your pinned presets.' : 'Star presets in Studio to choose the pads shown here.';
    $('deckStack').checked = $(synth ? 'vsStack' : 'chkStackPresets').checked;
    const list = $('deckPads');
    const sig = JSON.stringify([profile, pads.map(p => [p.id, p.name, p.desc, p.image])]);
    if (padKey !== sig) {
      padKey = sig;
      list.replaceChildren();
      for (const p of pads) {
        const pad = document.createElement('button');
        pad.className = 'deck-pad';
        pad.title = p.desc || p.name;
        const name = document.createElement('span');
        name.textContent = p.name;
        pad.append(synth ? SynthEffects.preview(p) : Previews.preset(p), name);
        pad.addEventListener('click', () => play(p));
        list.append(pad);
      }
    }
    for (const pad of list.children) pad.disabled = !app.connected;
    positionFader();
    sync(false);
    if (page === 'midi') midiTargets();
  }

  // MIDI access is opt-in per browser session. No SysEx, output or clock
  // messages are used. A pad on a CC fires only on the rising edge.
  function midiTargets() {
    const list = $('deckTarget');
    const previous = list.value;
    list.replaceChildren();
    macros.forEach(({ select }, i) => list.add(new Option('M' + (i + 1) + ' · ' +
      (select.selectedOptions[0]?.text || 'Macro'), 'm' + i)));
    list.add(new Option('A/B morph', 'morph'));
    for (const p of pads) list.add(new Option('Pad · ' + p.name, 'pad/' + p.id));
    if ([...list.options].some(o => o.value === previous)) list.value = previous;
    else learning = null;
    showMidi();
  }

  function showMidi() {
    const binding = mappings[$('deckTarget').value];
    $('deckMidi').textContent = midi ? 'Disconnect MIDI' : 'Connect MIDI';
    $('deckConnection').textContent = !midi ?
      (navigator.requestMIDIAccess ? 'Connect a controller to assign knobs and pads.' : 'Web MIDI is unavailable. Try Chrome or Edge on localhost.') :
      !devices.size ? 'No MIDI input detected. Connect a controller.' :
      [...devices].map(d => d.name || 'MIDI input').join(' · ');
    $('deckLearn').textContent = learning ? 'Cancel' : 'Learn';
    $('deckLearn').disabled = !devices.size;
    $('deckUnlink').disabled = !binding || !!learning;
    $('deckMidiInfo').textContent = learning ? 'Move a knob or strike a pad to assign it.' :
      binding ? binding.description : 'Select a destination and click Learn.';
    const assignmentsList = $('deckBindings');
    assignmentsList.replaceChildren();
    for (const option of $('deckTarget').options) {
      const mapping = mappings[option.value];
      if (!mapping) continue;
      const row = document.createElement('button');
      row.className = 'deck-binding btn';
      const name = document.createElement('strong'), source = document.createElement('span');
      name.textContent = option.text;
      source.textContent = mapping.description;
      row.append(name, source);
      row.onclick = () => {
        learning = null;
        $('deckTarget').value = option.value;
        $('deckTarget').focus();
        showMidi();
      };
      assignmentsList.append(row);
    }
    $('deckNoBindings').hidden = !!assignmentsList.childElementCount;
    $('deckMidiBox').hidden = !midi && !assignmentsList.childElementCount;
  }

  function midiMessage({ data, currentTarget: device }) {
    const [status, number, value] = data;
    const type = status >> 4;
    if (data.length < 3 || (type !== 11 && type !== 9) || !devices.has(device)) return;
    if (type === 9 && value === 0) return;
    const key = JSON.stringify([device.id, status, number]);
    const edge = type === 9 || (value >= 64 && !down.has(key));
    if (type === 11) {
      if (value >= 64) down.add(key);
      else down.delete(key);
    }
    if (document.querySelector('dialog[open]')) return;
    if (learning && page === 'midi' && !panel.hidden) {
      for (const [target, entry] of Object.entries(mappings)) if (entry.key === key) delete mappings[target];
      mappings[learning] = { key, description: (device.name || 'MIDI') + ' · Ch ' + ((status & 15) + 1) +
        (type === 11 ? ' · CC ' : ' · Note ') + number };
      learning = null;
      save();
      showMidi();
      return;
    }
    if (!app.connected) return;
    const target = Object.keys(mappings).find(t => mappings[t]?.key === key);
    if (!target) return;
    if (target.startsWith('pad/')) {
      const i = pads.findIndex(p => p.id === target.slice(4));
      if (edge && i !== -1) {
        $('deckPads').children[i].animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180 });
        play(pads[i]);
      }
      return;
    }
    const id = target === 'morph' ? target : Number(target.slice(1));
    const range = id === 'morph' ? $('deckMorph') : macros[id]?.range;
    if (!range || range.disabled) return;
    range.value = Number(range.min) + clamp(value, 0, 127) / 127 * (range.max - range.min);
    slide(id);
  }

  function connectInputs() {
    const connected = midi ? [...midi.inputs.values()].filter(input => input.state === 'connected') : [];
    for (const device of devices) {
      if (connected.includes(device)) continue;
      device.removeEventListener('midimessage', midiMessage);
      devices.delete(device);
      for (const key of down) if (JSON.parse(key)[0] === device.id) down.delete(key);
    }
    for (const device of connected) {
      if (devices.has(device)) continue;
      device.addEventListener('midimessage', midiMessage);
      devices.add(device);
    }
    if (!devices.size) learning = null;
    showMidi();
  }

  async function toggleMidi() {
    const button = $('deckMidi');
    if (midi) {
      midi.removeEventListener('statechange', connectInputs);
      midi = learning = null;
      connectInputs();
      return;
    }
    if (!navigator.requestMIDIAccess) return notify('Web MIDI is unavailable. Try Chrome or Edge on localhost.', 'warn');
    button.disabled = true;
    try {
      midi = await navigator.requestMIDIAccess({ sysex: false });
      midi.addEventListener('statechange', connectInputs);
      connectInputs();
      sync();
    } catch (e) { fail(e); }
    finally { button.disabled = false; }
  }

  function init() {
    if (panel) return;
    panel = $('performanceWorkspace');
    panel.innerHTML = `
      <nav class="tool-switch" aria-label="Performance tools">
        <button data-deck="live" aria-pressed="true">Live</button>
        <button data-deck="mix" aria-pressed="false">A/B Mix</button>
        <button data-deck="midi" aria-pressed="false">MIDI</button>
      </nav>
      <div data-deck-page="live">
        <div class="deck-head">
          <h3 id="deckPadTitle">Effect pads</h3>
          <label><input type="checkbox" id="deckStack"> Stack</label>
        </div>
        <div id="deckPads"></div>
        <div class="deck-head">
          <p id="deckPadTip"></p>
          <button class="btn btn-sm" id="deckEditPads">Studio effects…</button>
        </div>
        <div id="deckLiveMix" hidden></div>
        <div class="deck-head"><h3>Live macros</h3></div>
        <div id="deckMacros"></div>
        <p>↻ follows the current controls. Choose a name to keep the assignment fixed.</p>
      </div>
      <div data-deck-page="mix" hidden>
        <div class="deck-head">
          <h3>Mix two looks</h3>
          <button id="deckClearMix" class="btn btn-sm" title="Remove both stored endpoints without changing the current picture">Clear A/B</button>
        </div>
        <p id="deckHint"></p>
        <div id="deckSlots">${['A','B'].map(letter => `
          <section class="deck-slot">
            <div id="deckPreview${letter}" class="deck-preview" data-letter="${letter}"></div>
            <strong id="deckName${letter}">Empty</strong>
            <button class="btn btn-sm" id="deckSet${letter}" title="Store current controls as ${letter}">Set ${letter}</button>
            <button class="btn btn-sm btn-outline-teal" id="deckPlay${letter}" title="Apply controls from ${letter}">Play ${letter}</button>
          </section>`).join('')}</div>
        <div id="deckMixSlot">
          <div class="deck-head" id="deckFader">
            <label for="deckMorph">A</label>
            <input id="deckMorph" type="range" min="0" max="100" value="0" aria-label="Blend from A to B" disabled>
            <label for="deckMorph">B</label>
            <output id="deckMix" for="deckMorph">A / B</output>
          </div>
        </div>
        <div class="deck-head">
          <p>Send a saved scene to A or B without reloading gameplay.</p>
          <button id="deckScenes" class="btn btn-sm">Scenes…</button>
        </div>
      </div>
      <div data-deck-page="midi" hidden>
        <div class="deck-head">
          <h3>MIDI input</h3>
          <button id="deckMidi" class="btn btn-sm btn-outline-teal">Connect MIDI</button>
        </div>
        <p id="deckConnection" role="status"></p>
        <div id="deckMidiBox" hidden>
          <label for="deckTarget">Destination</label>
          <select id="deckTarget" aria-label="MIDI destination"></select>
          <div class="deck-head">
            <button id="deckLearn" class="btn btn-sm btn-teal">Learn</button>
            <button id="deckUnlink" class="btn btn-sm">Unlink</button>
            <p id="deckMidiInfo" role="status"></p>
          </div>
        </div>
        <h3>Assignments</h3>
        <div id="deckBindings"></div>
        <p id="deckNoBindings">No assignments for this profile. Set up macros and effect pads in Live, then assign a knob or note here.</p>
      </div>
      `;
    for (const b of panel.querySelectorAll('[data-deck]')) b.onclick = () => open(b.dataset.deck);
    $('deckScenes').onclick = () => Studio.show('studio', 'scenes');
    $('deckEditPads').onclick = () => Studio.show('studio', 'main');
    $('deckClearMix').onclick = clearMix;
    for (let i = 0; i < 8; i++) {
      const row = document.createElement('div');
      row.className = 'deck-macro';
      row.innerHTML = '<span>0' + (i + 1) + '</span><select aria-label="Assign macro ' +
        (i + 1) + '"></select><output>—</output><input type="range" aria-label="Macro ' + (i + 1) + '">';
      const select = row.querySelector('select');
      const range = row.querySelector('input');
      const value = row.querySelector('output');
      macros.push({ select, range, value });
      select.addEventListener('change', () => {
        const item = options.get(select.value);
        assignments[i] = item ? { key: select.value, label: item.label } : null;
        save();
        sync();
      });
      bind(range, i);
      $('deckMacros').append(row);
    }
    for (const letter of ['A', 'B']) {
      $('deckPlay' + letter).onclick = () => {
        if (!app.connected || !endpoints[letter]) return;
        $('deckMorph').value = letter === 'A' ? 0 : 100;
        $('deckMix').textContent = letter === 'A' ? '100 / 0' : '0 / 100';
        queue('morph', Number($('deckMorph').value), true);
      };
      $('deckSet' + letter).addEventListener('click', () => capture(letter));
    }
    bind($('deckMorph'), 'morph');
    $('deckStack').addEventListener('change', () => { $(VideoSynth.active() ? 'vsStack' : 'chkStackPresets').checked = $('deckStack').checked; });
    $('deckMidi').addEventListener('click', toggleMidi);
    $('deckTarget').addEventListener('change', () => { learning = null; showMidi(); });
    $('deckLearn').addEventListener('click', () => {
      learning = learning ? null : $('deckTarget').value;
      showMidi();
    });
    $('deckUnlink').addEventListener('click', () => {
      delete mappings[$('deckTarget').value];
      save();
      showMidi();
    });
    clear();
    render();
  }

  return { init, open, leave, render, sync, syncSynth, clear, capture, cancelInput };
})();
