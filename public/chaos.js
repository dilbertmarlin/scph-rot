'use strict';

// The host owns the rack. This panel owns only the next roll and its clock.
// Every roll carries a session identity, never a stale copy of the rack.
window.ChaosStudio = (() => {
  const panel = $('chaosWorkspace');
  const rate = $('chaosRate');
  const locks = new Set();
  let playing, recovering = false, running = false, busy = false, timer, generation = 0;
  let beats = 0, lastBeat = -Infinity, layerKey = '';
  const interval = () => rate.value.startsWith('b') ? 0 : Number(rate.value);
  const audioPlaying = () => app.extAudio.active && !app.extAudio.audioEl?.paused;
  const context = () => ({ sessionId: app.sessionId, gameKey: app.currentGame?.gameKey });
  const supported = () => app.connected && !recovering && app.profileId !== 'synth' &&
    !VideoSynth.active() && !VideoSynth.starting();
  const ready = () => supported() && !GlitchHistory.busy() && !playing();
  const layers = () => (app.circuitModules || []).filter(ChaosEffects.isChaos);

  function draw(list) {
    for (const fx of locks) if (!list.some(m => m.fx === fx)) locks.delete(fx);
    const key = JSON.stringify(list);
    if (layerKey === key) return;
    layerKey = key;
    const seen = new Set();
    $('chaosEmpty').hidden = !!list.length;
    $('chaosLayers').replaceChildren(...list.map(m => {
      const row = document.createElement('div');
      row.className = 'chaos-row';
      const name = m.label.slice('Chaos: '.length);
      const video = GpuEffects.lookup(m.fx).family === 'video';
      const label = document.createElement('span');
      const tag = document.createElement('small');
      tag.textContent = !m.enabled ? 'BYP' : video ? 'VID' : 'PS1';
      tag.className = video ? 'video' : 'gpu';
      label.append(tag, name);
      const power = document.createElement('span');
      power.textContent = m.strength + '%';
      power.style.setProperty('--power', power.textContent);
      const speed = document.createElement('span');
      speed.textContent = m.speed;
      const lock = document.createElement('button');
      lock.className = 'btn btn-sm';
      lock.dataset.fx = m.fx;
      lock.setAttribute('aria-label', 'Lock ' + name);
      lock.setAttribute('aria-pressed', String(locks.has(m.fx)));
      lock.textContent = locks.has(m.fx) ? 'Held' : 'Lock';
      lock.onclick = () => {
        if (!ready() || busy) return;
        if (locks.has(m.fx)) locks.delete(m.fx);
        else locks.add(m.fx);
        lock.setAttribute('aria-pressed', String(locks.has(m.fx)));
        lock.textContent = locks.has(m.fx) ? 'Held' : 'Lock';
      };
      // Stacking the same saved recipe twice can duplicate an effect.
      // Only its first instance participates in the next roll.
      if (seen.has(m.fx)) lock.hidden = true;
      seen.add(m.fx);
      row.append(label, power, speed, lock);
      return row;
    }));
  }

  function stopClock() {
    running = false;
    clearTimeout(timer);
    beats = 0;
    lastBeat = -Infinity;
  }
  function pause() {
    stopClock();
    sync();
  }
  function reset() {
    ++generation;
    busy = false;
    locks.clear();
    layerKey = '';
    stopClock();
  }
  function sync(rescuing = recovering) {
    recovering = !!rescuing;
    if (panel.hidden || !playing) { stopClock(); return; }
    const ok = ready(), audio = !interval(), list = layers();
    if (!ok || app.paused || (audio && !audioPlaying())) stopClock();
    draw(list);
    $('chaosAudio').hidden = !supported() || (!audio && !app.extAudio.active && !app.extAudio.starting);
    $('chaosRoll').disabled = !ok || busy;
    $('chaosClear').disabled = $('chaosSave').disabled = !ok || busy || !list.length;
    for (const b of $('chaosLayers').querySelectorAll('button')) b.disabled = !ok || busy;
    const run = $('chaosRun');
    run.disabled = !running && (!ok || busy || app.paused || (audio && !audioPlaying()));
    run.setAttribute('aria-pressed', String(running));
    run.textContent = running ? 'Pause auto' : 'Start auto';
    const state = !ok ? 'Standby' : running ? (audio ? 'On beat' : 'Running') : list.length ? 'Holding' : 'Ready';
    if ($('chaosState').textContent !== state) $('chaosState').textContent = state;
    $('chaosHint').textContent = !supported() ? 'Start a game or the 3D Test Scene to use Chaos.' :
      !ok ? 'Finish playback or the current render to use Chaos.' :
      app.paused ? 'Resume the PS1 to run automatic changes.' :
      audio && !audioPlaying() ? 'Choose a song, mic or Demo Beat below to start on the beat.' :
      $('chaosMode').value === 'video' && list.some(m => locks.has(m.fx) && GpuEffects.lookup(m.fx).family !== 'video')
        ? 'Locked PS1 layers stay in the mix. Unlock them for video only.' :
      'Lock layers to keep them on the next roll. Strong effects can flash. Reset to Clean returns to your checkpoint.';
  }

  // Schedule only after the previous request settles. Beat events that arrive
  // during a write are dropped rather than replayed later in a burst.
  function arm() {
    clearTimeout(timer);
    if (running && !busy && interval()) timer = setTimeout(() => {
      if (running) roll();
    }, interval());
  }
  function beat(now) {
    if (!running || interval() || busy || !audioPlaying() || now - lastBeat < 165) return;
    lastBeat = now;
    if (++beats >= Number(rate.value.slice(1))) {
      beats = 0;
      roll();
    }
  }

  async function edit(action) {
    if (busy || !ready() || panel.hidden) { stopClock(); return; }
    const token = generation;
    busy = true;
    sync();
    try {
      const save = action === 'save', clear = action === 'clear';
      const result = save
        ? await api('/api/circuit/recipes/save', { ...context(), name: $('chaosName').value.trim() || 'Chaos mix' })
        : await api('/api/rack/chaos', { ...context(), mode: clear ? 'clear' : $('chaosMode').value,
            intensity: Number($('chaosIntensity').value), locks: [...locks],
            seed: crypto.getRandomValues(new Uint32Array(1))[0] });
      if (token !== generation) return;
      if (save) {
        $('chaosName').value = '';
        app.circuitRecipes = result.recipes;
        renderCircuitRecipes();
        notify('Saved “' + result.entry.name + '” in Circuit Lab → Glitch Recipes.');
      } else {
        Studio.reflectRack(result.rack);
        PerformanceDeck.sync();
        if (clear) notify('Cleared the Chaos layers.');
        else if (!running) notify('Applied a new Chaos mix.');
        if (!running && !clear) GlitchHistory.schedule('Chaos mix');
      }
    } catch (error) {
      if (token !== generation) return;
      stopClock();
      notify(error.message, 'err');
      Studio.fetchRack().catch(() => {});
    } finally {
      if (token === generation) {
        busy = false;
        sync();
        arm();
      }
    }
  }
  const roll = () => edit('roll');

  function beforeWrite(url, body) {
    if (url === '/api/flow') pause();
    if (/^\/api\/(?:undo|stop-all|reset-clean|rewind|rebirth|warp\/jump|emulator\/launch.*|savestates\/load|circuit\/(?:clear|recipes\/apply))$/.test(url)
      || (url === '/api/history' && body?.op === 'restore')) {
      reset();
      sync();
    } else if (/^\/api\/(?:rack(?:\/controls|\/quick)?|preset\/run|circuit\/mod\/.+)$/.test(url)) {
      pause();
    }
  }
  function init(isPlaying) {
    playing = isPlaying;
    $('chaosRoll').onclick = () => { stopClock(); return roll(); };
    $('chaosRun').onclick = () => {
      if (running) { pause(); return; }
      running = true;
      sync();
      if (running) notify('Chaos is running. Pause auto to hold a mix.');
      if (running && interval()) return roll();
    };
    $('chaosSave').onclick = () => { stopClock(); return edit('save'); };
    $('chaosClear').onclick = () => { stopClock(); return edit('clear'); };
    $('chaosName').onkeydown = e => { if (e.key === 'Enter') $('chaosSave').click(); };
    $('chaosIntensity').oninput = () => { $('chaosValue').value = $('chaosIntensity').value + '%'; };
    $('chaosMode').onchange = () => sync();
    rate.onchange = () => { beats = 0; sync(); arm(); };
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  }
  return { init, sync, pause, reset, beforeWrite, beat };
})();
