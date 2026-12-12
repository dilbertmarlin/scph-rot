'use strict';

// Evolution borrows a separate in-memory PS1 save. Restore it before
// each audition and at the end, including on cancel or a failed render.
// A new game or an explicit recovery takes precedence over any late reply.
async function auditionFrames({ items, valid, cancelled, save, load, release, play, frame, finish }) {
  let count = 0;
  if (!valid() || cancelled()) return count;
  await save();
  try {
    for (const [i, item] of items.entries()) {
      if (!valid() || cancelled()) break;
      if (i) await load();
      if (!valid() || cancelled() || !await play(item)) break;
      if (!valid() || cancelled() || !await frame(i)) break;
      ++count;
    }
  } finally {
    try {
      if (valid()) {
        await load();
        if (valid()) await finish();
      }
    } finally {
      // The key is private to this render. An expired session rejects it.
      await release();
    }
  }
  return count;
}

function historyLabel(url, body, result, synthName) {
  if (url === '/api/synth') return synthName;
  if (url === '/api/rack/controls' && body?.gestureOnly && body.history) return synthName || 'Controls';
  if (url === '/api/preset/run') return result?.preset?.name || 'Preset';
  if (url === '/api/surfaces/bend') return 'Surface bend';
  if (url === '/api/surfaces/edit') return 'Surface edit';
  if (/^\/api\/ram\/(blast|live)$/.test(url)) return body?.enabled === false ? '' : 'RAM mutation';
  if (/^\/api\/vram\/(glitch|ram-feed)$/.test(url)) return 'Video memory';
  if (/^\/api\/(tr1|doa|germs)\/(glitch|loop)$/.test(url)) return 'Game effect';
  if (/^\/api\/circuit\/(gpu|wave|spu|cable|vram)\/add$/.test(url)) return body?.label || 'Circuit effect';
  if (/^\/api\/circuit\/(recipes\/apply|mod\/update|hw)$/.test(url)) return 'Circuit edit';
  return '';
}

// The second generator can completely cover the first. Include its picture
// controls whenever enabled and only vary feedback when trails are active.
function synthVariationControls(parent, schema) {
  const patch = parent.synthLab;
  if (!patch) return [];
  const keys = new Set();
  if (patch.layer) for (const k of ['opacity','layerSpeed','layerHue','layerWarp']) keys.add(k);
  if (parent.values.vsTrails > 0) for (const k of ['zoom','rotate','decay','shift','displace']) keys.add(k);
  return schema.filter(([key]) => keys.has(key) && Number.isFinite(patch[key]))
    .map(([key,lo,hi,,name]) => ({ path:['synthLab',key], bounds:[lo,hi], label:name }));
}

if (typeof module !== 'undefined') module.exports = { auditionFrames, historyLabel, synthVariationControls };
else window.GlitchHistory = (() => {
  const entries = [];
  let currentKey = '', queued = 0, pending = false, restoring = false, run = null;
  let frameSerial = 0, scheduled = 0, requestSerial = 0;
  const identity = () => app.connected && [app.sessionId, app.currentGame?.gameKey, app.profileId].join('|');
  const live = () => app.connected && screenCanvas.classList.contains('loaded');
  // The successful API notification arrives before switchMode() commits the
  // new selection. Resolve the title against the same setup as the thumbnail.
  const patternTitle = s => document.querySelector('[data-pattern="' + s.synthMode + '"]')?.textContent.trim() || 'Video Synth';
  const scope = () => ({ sessionId: app.sessionId, gameKey: app.currentGame?.gameKey, id: crypto.randomUUID() });
  const command = (token, op) => api('/api/history', { ...token, op });
  const draw = (dest) => {
    const c = dest.getContext('2d', { alpha: false });
    c.imageSmoothingEnabled = false;
    c.drawImage(screenCanvas, 0, 0, dest.width, dest.height);
  };
  function reflectBusy() {
    const busy = pending || restoring || !!run;
    $('historyTake').disabled = busy;
    $('recentHistory').setAttribute('aria-busy', busy);
    for (const entry of entries) entry.tile.disabled = busy;
  }
  function list() {
    $('recentHistory').replaceChildren(...entries.map(entry => entry.tile));
    $('historyCount').textContent = entries.length + ' / 12';
    $('historyHint').hidden = !!entries.length;
  }
  function cancelQueued() {
    ++requestSerial;
    clearTimeout(queued);
    scheduled = queued = 0;
  }
  function reset() {
    if (run) run.stale = true;
    cancelQueued();
    if (currentKey !== identity()) {
      entries.length = 0;
      currentKey = identity();
      list();
    }
  }
  async function restore(entry) {
    if (pending || restoring || run || !live() || entry.key !== identity()) return;
    cancelQueued();
    Studio.stopAutomation();
    restoring = true;
    reflectBusy();
    const valid = () => entry.key === identity() && currentKey === entry.key;
    try {
      await command(entry.token, 'restore');
      if (!valid()) return;
      if (entry.controls.synthMode) await window.SynthLab?.syncInput?.();
      if (!valid()) return;
      if (!await Studio.apply(entry.controls, { history:false, historyRestore:true, force:true, reseed:true, valid })) return;
      if (!valid()) return;
      if (!entry.controls.synthMode) await window.Surfaces?.restore?.(entry.surface);
      if (!valid()) return;
      for (const e of entries) e.tile.setAttribute('aria-pressed', e === entry);
      await pollStatus();
      notify('Restored ' + entry.title + '. Use Save scene to keep it.');
    } finally {
      restoring = false;
      reflectBusy();
    }
  }
  async function capture(label, auto = false) {
    const key = identity();
    if (!live() || !key || key !== currentKey) {
      if (!auto) notify('Wait for a live PS1 frame.', 'warn');
      return;
    }
    if (pending || restoring || run) return;
    if (VideoSynth.starting()) return notify('Wait for Video Synth to finish switching patterns.', 'warn');
    cancelQueued();
    const serial = requestSerial, token = scope();
    pending = true;
    reflectBusy();
    try {
      const controls = await Studio.snap();
      if (serial !== requestSerial || key !== identity() || !live()) return;
      const surface = window.Surfaces?.capture?.();
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 120;
      const saved = command(token, 'snapshot');
      draw(canvas);
      const { frame } = await saved;
      if (serial !== requestSerial || key !== identity()) return;
      const tile = document.createElement('button');
      tile.className = 'btn history-tile';
      const title = String(typeof label === 'function' ? label(controls) : label).slice(0, 60);
      const name = document.createElement('strong');
      name.textContent = title;
      const when = document.createElement('small');
      when.textContent = new Date().toLocaleTimeString();
      tile.title = 'Restore ' + title + ' · PS1 frame ' + frame;
      tile.append(canvas, name, when);
      const entry = { key, token, controls, surface, tile, title };
      tile.onclick = () => restore(entry).catch(err => notify(err.message,'err'));
      entries.unshift(entry);
      if (entries.length > 12) entries.pop();
      list();
      if (!auto) notify('Captured a history frame.');
    } catch (err) {
      if (auto) {
        $('historyAuto').checked = false;
        notify('History paused. ' + err.message, 'warn');
      } else notify(err.message, 'err');
    } finally {
      pending = false;
      reflectBusy();
    }
  }
  function schedule(label) {
    if (!label || run || restoring || !live() || !$('historyAuto').checked) return;
    // Group rapid controls and allow the native GPU time to draw the change.
    const now = performance.now();
    scheduled ||= now;
    clearTimeout(queued);
    queued = setTimeout(() => {
      scheduled = 0;
      if (pending || VideoSynth.starting()) schedule(label);
      else capture(label, true);
    }, Math.min(260, Math.max(40, 1150 - (now - scheduled))));
  }
  function onAction(url, body, result) {
    if (url.startsWith('/api/history')) return;
    if (url === '/api/flow' && body?.function !== 'reset') {
      if (run) run.cancelled = true;
      return;
    }
    if (/^\/api\/(stop-all|reset-clean|undo|rewind|rebirth|flow|warp\/jump|savestates\/load|emulator\/launch)/.test(url)) {
      cancelQueued();
      if (run) run.stale = true;
    } else if (!run && !restoring) {
      schedule(historyLabel(url, body, result, VideoSynth.active() ? patternTitle : ''));
    }
  }

  // Wait for actual decoded frames, including on slow machines. A broken
  // stream must leave the tile empty rather than reusing the previous image.
  async function settle(valid, synth) {
    const first = frameSerial, start = performance.now();
    while (valid()) {
      const age = performance.now() - start;
      // A dual-generator synth may need several video fields per draw. Give
      // it enough time to replace the old feedback still in both buffers.
      if (frameSerial - first >= (synth ? 9 : 4) && age >= (synth ? 340 : 160)) return true;
      if (age > 3500) throw Error('The live PS1 stream stalled. Resume it and generate again.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return false;
  }
  async function render(items, tiles, original) {
    if (run || restoring) throw Error('Finish the current render first.');
    if (!live() || app.paused) throw Error('Resume the PS1 to render variations.');
    if (original.live?.enabled || items[0]?.live?.enabled || $('chkImageLive').checked) {
      throw Error('Stop the RAM loop or live image pin before rendering variations.');
    }
    cancelQueued();
    const key = identity(), token = scope();
    const job = run = { cancelled: false, stale: false };
    reflectBusy();
    const valid = () => !job.stale && key === identity() && currentKey === key;
    const current = () => valid() && !job.cancelled;
    const message = $('parentInfo');
    const group = $('evolveWorkspace');
    group.setAttribute('aria-busy','true');
    const controls = group.querySelectorAll('.studio-row, details');
    for (const row of controls) row.inert = true;
    $('cancelEvolve').hidden = false;
    $('cancelEvolve').onclick = () => { job.cancelled = true; };
    const escape = event => { if (event.key === 'Escape') job.cancelled = true; };
    document.addEventListener('keydown',escape,true);
    try {
      const count = await auditionFrames({
        items, valid, cancelled: () => job.cancelled,
        save: () => command(token, 'preview'),
        load: () => command(token, 'return'),
        release: () => command(token, 'release').catch(() => {}),
        play: item => Studio.apply(item, { history:false, preview:true, reseed:true, valid:current }),
        async frame(i) {
          message.textContent = 'Drawing variation ' + (i+1) + ' of ' + items.length + ' on the PS1…';
          if (!await settle(current, original.synthMode) || !current()) return false;
          draw(tiles[i].querySelector('canvas'));
          tiles[i].querySelector('span').textContent = 'Try ' + (i+1);
          tiles[i].dataset.ready = '1';
          return true;
        },
        finish: () => Studio.apply(original, { history:false, preview:true, reseed:true, valid }),
      });
      if (valid()) message.textContent = count + ' live previews · previous PS1 state restored.';
    } finally {
      document.removeEventListener('keydown',escape,true);
      group.removeAttribute('aria-busy');
      for (const row of controls) row.inert = false;
      $('cancelEvolve').hidden = true;
      for (const b of tiles) b.disabled = !b.dataset.ready;
      run = null;
      reflectBusy();
    }
  }

  function init() {
    $('scenesWorkspace').insertAdjacentHTML('afterbegin',
      '<div class="panel-heading"><h2>Corruption history <span id="historyCount"></span></h2>' +
      '<button id="historyTake" class="btn btn-outline-teal">Keep frame</button></div>' +
      '<label class="studio-note history-auto"><input id="historyAuto" type="checkbox" checked> Auto-capture after edits</label>' +
      '<p id="historyHint" class="studio-note">Capture a glitch or try an effect. Your latest 12 moments stay in this session.</p>' +
      '<div id="recentHistory"></div>' +
      '<p class="studio-note">Click a frame to restore the PS1 and its controls. This replaces the current undo stack. Save a scene to keep it permanently.</p>');
    $('historyAuto').onchange = () => { if (!$('historyAuto').checked) cancelQueued(); };
    $('historyTake').onclick = () => capture(VideoSynth.active() ? patternTitle : 'Live frame');
    list();
  }
  return { init, reset, schedule, onAction, render, frame: () => { ++frameSerial; },
    cancel: () => { if (run) run.cancelled = true; }, busy: () => !!run || restoring };
})();
