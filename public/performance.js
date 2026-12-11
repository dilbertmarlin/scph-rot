'use strict';

window.PerformanceDeck = (() => {
  const $ = (id) => document.getElementById(id);
  const { controls, morph, clamp } = StudioCore;
  const macros = [];
  const endpoints = { A: null, B: null };
  const extraRanges = {
    shapeStrength: 'Shape strength', fxIntensity: 'Video intensity', fxColor: 'Color shift',
    ramNoise: 'RAM noise', ramScroll: 'RAM scroll', ramScrub: 'RAM offset', audioVol: 'Song volume',
    gpuStrength: 'GPU strength', gpuSpeed: 'GPU speed', gpuSpread: 'Poly reach',
    waveDepth: 'Wave depth', waveSpeed: 'Wave speed', waveSpread: 'Wave spread',
    patchGain: 'Patch gain', spuStrength: 'SPU depth', spuSpeed: 'SPU speed',
    vramSigStrength: 'VRAM depth', vramSigSpeed: 'VRAM speed',
  };
  let panel, profile = '', options = new Map(), optionKey = '', pads = [];
  let assignments = [], mappings = {}, midi = null, learning = null;
  const devices = new Set(), down = new Set();
  let pending = new Map(), history = false, busy = false, frame = 0, generation = 0;
  let lastGesture = 0;
  const gestures = new Set();
  const fail = (e) => notify(e.message || String(e), 'warn');
  const storageKey = () => 'scph-rot.performance.v1.' + profile;

  function save() {
    try { localStorage.setItem(storageKey(), JSON.stringify({ assignments, mappings })); }
    catch { notify('Mappings are available for this session only. Browser storage is unavailable.', 'warn'); }
  }

  function loadProfile() {
    const current = VideoSynth.active() ? 'synth' : app.profileId || 'generic';
    if (profile === current) return;
    profile = current;
    assignments = [];
    mappings = {};
    optionKey = '';
    learning = null;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()));
      if (Array.isArray(saved?.assignments)) assignments = saved.assignments.slice(0, 8);
      if (saved?.mappings && typeof saved.mappings === 'object') mappings = saved.mappings;
    } catch { /* An empty deck is usable without browser storage. */ }
  }

  // Module IDs change on recall. Route by effect identity and occurrence
  // so removing an unrelated module never redirects a physical controller.
  function destinations(s) {
    const list = controls(s, Studio.ranges(s.synthMode));
    const map = new Map();
    const counts = new Map();
    for (const item of list) {
      const [scope, group, i, field] = item.path;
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
      map.set('control/' + id, { label, input, bounds: [Number(input.min), Number(input.max)],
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

  function sync() {
    if (!panel || (panel.hidden && !midi)) return;
    loadProfile();
    options = destinations(Studio.snapshot());
    const keys = [...options.keys()];
    const sig = JSON.stringify([keys, assignments]);
    const rebuild = sig !== optionKey;
    optionKey = sig;
    macros.forEach(({ select, range, value }, i) => {
      const key = assignments[i]?.key || keys[i];
      const item = options.get(key);
      if (rebuild) {
        select.replaceChildren(new Option(autoName(options.get(keys[i])?.label), ''));
        for (const [id, control] of options) select.add(new Option(control.label, id));
        if (assignments[i] && !item) select.add(new Option('Offline · ' + assignments[i].label, key));
        select.value = assignments[i]?.key || '';
        select.title = item ? (assignments[i] ? '' : 'Auto · ') + item.label :
          'Add the assigned effect to the rack to activate this macro.';
      }
      range.disabled = !item;
      if (!item) { value.textContent = '—'; return; }
      if (gestures.has(i) || pending.has(key)) return;
      range.min = item.bounds[0];
      range.max = item.bounds[1];
      range.step = item.step;
      range.value = item.value;
      value.textContent = range.value;
      range.setAttribute('aria-label', 'Macro ' + (i + 1) + ' · ' + item.label);
    });
    if (rebuild) midiTargets();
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
    try {
      const blending = batch.has('morph');
      const s = blending ? morph(endpoints.A, endpoints.B, batch.get('morph') / 100) : structuredClone(Studio.snapshot());
      const controls = destinations(s);
      let changed = blending;
      for (const [key, val] of batch) {
        const path = controls.get(key)?.path;
        if (!path) continue;
        const target = path.slice(0, -1).reduce((obj, k) => obj[k], s);
        target[path.at(-1)] = val;
        changed = true;
      }
      if (changed) await Studio.apply(s, { history: undo });
    } catch (e) {
      if (gen === generation) {
        pending.clear();
        fail(e);
      }
    } finally {
      busy = false;
      if (pending.size) frame = requestAnimationFrame(flush);
      else sync();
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
      range.addEventListener(event, () => gestures.delete(id));
    }
    range.addEventListener('input', () => { slide(id, fresh); fresh = false; });
  }

  function capture(letter, snapshot) {
    if (!['A', 'B'].includes(letter) || !snapshot?.rack) return;
    endpoints[letter] = structuredClone(snapshot);
    $('deckSet' + letter).textContent = 'Replace ' + letter;
    $('deckSet' + letter).classList.add('deck-set');
    const both = !!(endpoints.A && endpoints.B);
    $('deckMorph').disabled = !both;
    $('deckHint').textContent = both ? 'Blend the two racks. Switches change at the midpoint.' :
      'Set ' + (letter === 'A' ? 'B' : 'A') + ' from the current controls or a saved scene.';
    $('deckMorph').value = letter === 'A' ? 0 : 100;
    $('deckMix').textContent = letter === 'A' ? '100 / 0' : '0 / 100';
    notify('Stored controls in ' + letter + '.');
  }

  function clear() {
    generation++;
    pending.clear();
    history = false;
    lastGesture = 0;
    gestures.clear();
    endpoints.A = endpoints.B = null;
    learning = null;
    optionKey = '';
    if (!panel) return;
    for (const letter of ['A', 'B']) {
      $('deckSet' + letter).textContent = 'Set ' + letter;
      $('deckSet' + letter).classList.remove('deck-set');
    }
    $('deckMorph').disabled = true;
    $('deckMorph').value = 0;
    $('deckMix').textContent = 'A / B';
    $('deckHint').textContent = 'Set A, change the look, then set B. Saved scenes can supply either endpoint.';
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
    pads = Studio.pinList();
    const synth = VideoSynth.active();
    const filtered = pads.length > 0 && pads.length < (synth ? SynthRouting.presets.length : app.profile?.presets?.length || 0);
    $('deckPadTitle').textContent = filtered ? 'Pinned effects' : 'Effect pads';
    $('deckPadTip').hidden = filtered;
    $('deckStack').checked = $(synth ? 'vsStack' : 'chkStackPresets').checked;
    const list = $('deckPads');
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
    sync();
    midiTargets();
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
    $('deckLearn').textContent = learning ? 'Cancel' : 'Learn';
    $('deckLearn').disabled = !devices.size;
    $('deckUnlink').disabled = !binding || !!learning;
    $('deckMidiInfo').textContent = learning ? 'Move a knob or strike a pad to assign it.' :
      !devices.size ? 'No controller detected. Connect a MIDI input to continue.' :
      binding ? binding.description : 'Choose a control, click Learn, then move a knob or hit a pad.';
  }

  function midiMessage({ data, currentTarget: device }) {
    const [status, number, value] = data;
    const type = status >> 4;
    if (data.length < 3 || (type !== 11 && type !== 9)) return;
    if (type === 9 && value === 0) return;
    const key = JSON.stringify([device.id, status, number]);
    const edge = type === 9 || (value >= 64 && !down.has(key));
    if (type === 11) {
      if (value >= 64) down.add(key);
      else down.delete(key);
    }
    if (learning) {
      for (const [target, entry] of Object.entries(mappings)) if (entry.key === key) delete mappings[target];
      mappings[learning] = { key, description: (device.name || 'MIDI') + ' · Ch ' + ((status & 15) + 1) +
        (type === 11 ? ' · CC ' : ' · Note ') + number };
      learning = null;
      save();
      showMidi();
      return;
    }
    if (document.querySelector('dialog[open]') || !app.connected) return;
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
    for (const device of devices) device.removeEventListener('midimessage', midiMessage);
    devices.clear();
    down.clear();
    if (!midi) return;
    for (const device of midi.inputs.values()) {
      if (device.state !== 'connected') continue;
      device.addEventListener('midimessage', midiMessage);
      devices.add(device);
    }
    $('deckMidi').textContent = 'Disconnect MIDI · ' + devices.size;
    showMidi();
  }

  async function toggleMidi() {
    const button = $('deckMidi');
    if (midi) {
      midi.removeEventListener('statechange', connectInputs);
      midi = learning = null;
      connectInputs();
      button.textContent = 'Connect MIDI';
      $('deckMidiBox').hidden = true;
      return;
    }
    if (!navigator.requestMIDIAccess) return notify('Web MIDI is unavailable. Try Chrome or Edge on localhost.', 'warn');
    button.disabled = true;
    try {
      midi = await navigator.requestMIDIAccess({ sysex: false });
      midi.addEventListener('statechange', connectInputs);
      $('deckMidiBox').hidden = false;
      connectInputs();
      sync();
    } catch (e) { fail(e); }
    finally { button.disabled = false; }
  }

  function init() {
    if (panel) return;
    panel = $('performanceWorkspace');
    panel.innerHTML = `
      <div class="deck-head"><h3>Live macros</h3><button id="deckMidi" class="btn btn-sm btn-outline-teal">Connect MIDI</button></div>
      <p>↻ follows the rack. Select a name to keep a fixed assignment.</p>
      <div id="deckMidiBox" hidden>
        <div class="deck-head">
          <select id="deckTarget" aria-label="MIDI destination"></select>
          <button id="deckLearn" class="btn btn-sm btn-teal">Learn</button>
          <button id="deckUnlink" class="btn btn-sm">Unlink</button>
        </div>
        <p id="deckMidiInfo" role="status"></p>
      </div>
      <div id="deckMacros"></div>
      <div class="deck-head"><h3>A/B morph</h3><span id="deckMix">A / B</span></div>
      <div class="deck-head">
        <button id="deckSetA" class="btn btn-sm" title="Store current controls as endpoint A">Set A</button>
        <input id="deckMorph" type="range" min="0" max="100" value="0" aria-label="Blend from A to B" disabled>
        <button id="deckSetB" class="btn btn-sm" title="Store current controls as endpoint B">Set B</button>
      </div>
      <p id="deckHint"></p>
      <div class="deck-head"><h3 id="deckPadTitle">Pinned effects</h3><label><input type="checkbox" id="deckStack"> Stack</label></div>
      <div id="deckPads"></div>
      <p id="deckPadTip">Pin a preset in Studio to choose which pads appear here.</p>`;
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
      $('deckSet' + letter).addEventListener('click', async () => {
        if (!app.connected) return notify('Launch a game or the test scene to set endpoints.', 'warn');
        const gen = generation;
        try {
          const snapshot = await Studio.snap();
          if (gen === generation) capture(letter, snapshot);
        } catch (e) { fail(e); }
      });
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

  return { init, render, sync, clear, capture };
})();
