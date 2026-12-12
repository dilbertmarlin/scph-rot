'use strict';

// Only controls cross the bridge. The picture is the normal PSXF video feed.
window.VideoSynth = (() => {
  const picture = ['speed', 'warp', 'symmetry', 'hue', 'trails', 'response'];
  const fields = [...picture, ...SynthRouting.effects.map(([key]) => key), ...SynthRouting.slots];
  const knobs = picture.map(key => $('vs' + key[0].toUpperCase() + key.slice(1)));
  const inputs = [...knobs, ...SynthEffects.faders];
  const labels = inputs.map(n => n.closest('label').querySelector('.slider-val'));
  const patterns = [...document.querySelectorAll('[data-pattern]')];
  const defaults = [
    [50, 58, 10, 146, 65, 80],
    [36, 74, 7, 215, 42, 90],
    [36, 74, 7, 145, 55, 85],
    [55, 65, 5, 180, 74, 75],
    [41, 45, 5, 185, 72, 80],
    [32, 52, 8, 122, 66, 80],
  ];
  const audio = $('extAudioBox');
  const audioHome = audio.parentNode, audioNext = audio.nextSibling;
  const stage = $('screenStage');
  const cabinHint = $('camHint').textContent;
  let selected = 1, mode = 0, ready = false, streaming = false;
  let session = { upgrade: '' }, sessionId, queued = false;
  let bootTimer = 0, busy = false, pendingFrame = 0, revision = 0;
  let editedAt = -Infinity, dragStart = null;
  const active = () => mode !== 0;
  const limited = () => !!session.upgrade;
  const name = () => session.oldPattern && mode === 3 ? 'Legacy pattern' : patterns[(mode || selected) - 1].textContent.trim();

  function upgradeNotice() {
    const host = session.upgrade === 'host';
    $('vsUpgrade').hidden = !limited() || !!bootTimer || !(active() || !$('synthWorkspace').hidden);
    $('vsUpgradeText').textContent = host
      ? 'Older studio host. For all six patterns and effects, close PCSX-Redux, stop the old host with Ctrl+C and run launch.bat again.'
      : 'This PS1 session uses an older build. Restart Video Synth to load the current patterns and effects.';
    $('vsReload').hidden = host;
    $('vsReload').disabled = busy;
  }

  function show() {
    // Share the existing Patchbay analyser, source and transport between panels.
    const studio = !$('studioWorkspace').hidden || !$('synthFxWorkspace').hidden;
    const effects = studio && active();
    $('studioWorkspace').hidden = !studio || effects;
    $('synthFxWorkspace').hidden = !effects;
    SynthEffects.show(effects);
    if (effects) $('vsFxAudio').append(audio);
    else if (!$('synthWorkspace').hidden) $('vsAudio').append(audio);
    else if (audio.parentNode !== audioHome) audioHome.insertBefore(audio, audioNext);
    upgradeNotice();
    readouts();
  }

  function readouts() {
    inputs.forEach((n, i) => {
      if (labels[i].textContent !== n.value) labels[i].textContent = n.value;
    });
    PerformanceDeck.syncSynth?.();
  }

  function display() {
    updateSceneLabel();
    const changed = document.body.classList.contains('synth-running') !== active();
    const changedSupport = document.body.classList.contains('synth-limited') !== limited();
    document.body.classList.toggle('synth-running', active());
    document.body.classList.toggle('synth-limited', limited());
    if (changed) {
      syncVideoMemory();
      window.LabStudio?.syncMode?.();
    }
    if (changed || changedSupport) {
      show();
      PerformanceDeck.render();
    }
    upgradeNotice();
    $('vsPattern').value = session.oldPattern && selected === 3 ? '' : selected;
    $('vsPattern').disabled = active() && !ready;
    $('vsSliders').inert = active() && !ready;
    $('vsDefault').disabled = $('vsShuffle').disabled = !SynthSession.canChoose(session, selected);
    SynthEffects.lights();
    $('vsCorrupt').disabled = limited();
    $('camHint').textContent = active() ? (ready ? 'Drag to change hue and warp' : 'Older PS1 session') : cabinHint;
    $('vsPlay').textContent = bootTimer ? 'Starting…' : active() ? 'Back to Cabin' : 'Start Video Synth';
    $('vsPlay').disabled = busy || !!bootTimer || (limited() && !ready);
    $('startSynth').disabled = $('startDemo').disabled = busy || !!bootTimer;
    $('startLibrary').disabled = busy || !!bootTimer;
    const tip = bootTimer ? 'Waiting for the PS1 to boot. Stop All cancels the switch.'
      : limited() ? (ready ? 'Spiral Tunnel, Kaleidoscope and Ribbon Orbit are available.' : 'Restart to enable the synth controls.')
      : active() ? 'Drag for hue and warp. Open Effects to corrupt the picture or map audio.'
      : ready ? 'Click a pattern to play it on the PS1. Audio is optional.'
      : app.connected ? 'Starting the synth replaces the current game. Save your progress first.'
      : 'Choose a pattern and start the built-in PS1 scene. Audio is optional.';
    if ($('vsInfo').textContent !== tip) $('vsInfo').textContent = tip;
    patterns.forEach((b, i) => {
      const allowed = SynthSession.canChoose(session, i + 1);
      b.disabled = $('vsPattern').options[i].disabled = !allowed;
      b.setAttribute('aria-pressed', allowed && i + 1 === selected);
    });
    readouts();
  }

  function values() {
    return [...inputs.map(n => Number(n.value)), ...SynthEffects.routes()];
  }
  function patch(list) {
    list.forEach((v, i) => { inputs[i].value = v; });
  }
  function post(target) {
    const body = { mode: target };
    const list = values();
    (session.basic ? picture : fields).forEach((key, i) => { body[key] = list[i]; });
    return api('/api/scene3d/synth', body);
  }

  // Coalesce pointer events and MIDI input. No geometry is generated here.
  function transmit() {
    if (!ready || pendingFrame) return;
    if (busy) { queued = true; return; }
    editedAt = performance.now();
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (!ready) return;
      if (session.full && streaming && app.ws?.readyState === WebSocket.OPEN) {
        app.ws.send(['SYN', mode, ...values()].join(' '));
      } else {
        post(mode).catch(e => notify(e.message, 'err'));
      }
    });
  }
  function validMode(target) {
    return Number.isInteger(target) && target >= 1 && target <= patterns.length ? target : 0;
  }
  function restore(target) {
    if (!ready || (!active() && !target)) return readouts();
    if (!SynthSession.canChoose(session, target)) return;
    if (busy) cancel();
    mode = validMode(target);
    if (mode) selected = mode;
    display();
    transmit();
  }

  function cancel() {
    revision++;
    clearTimeout(bootTimer);
    cancelAnimationFrame(pendingFrame);
    pendingFrame = bootTimer = 0;
    dragStart = null;
    busy = false;
    queued = false;
    editedAt = -Infinity;
  }
  async function switchMode(target) {
    // Serialize discrete pattern changes. If clicks outrun the emulator,
    // commit the most recent selection as soon as the first write returns.
    cancel();
    const token = revision;
    const entering = !active();
    busy = true;
    display();
    try {
      const result = await post(target);
      if (token !== revision) return;
      if (result.synth?.mode !== target) throw Error('PS1 did not confirm the selected pattern.');
      mode = result.synth.mode;
      editedAt = performance.now();
      if (queued) return;
      if (mode) {
        selected = mode;
        if (entering) {
          $('viewScreen').click();
          if (innerWidth <= 900) stage.scrollIntoView({block: 'nearest'});
        }
        notify(app.paused ? name() + ' selected. Resume the PS1 to see it.' : name() + ' running on PS1.');
      } else {
        notify('Returned to the 3D cabin.');
      }
    } catch (e) {
      if (revision !== token || queued) return;
      if (mode) selected = mode;
      notify(e.message, 'err');
      pollStatus();
    }
    finally {
      if (revision === token) {
        busy = false;
        if (queued) switchMode(selected);
        else display();
      }
    }
  }

  async function start() {
    if (busy || bootTimer) return;
    if (ready) return switchMode(active() ? 0 : selected);
    const token = ++revision;
    busy = true;
    display();
    try {
      // A click can arrive before the first poll discovers an existing game.
      const status = await api('/api/status');
      if (token !== revision) return;
      if (status.synthSupported !== 2) throw Error('Restart the studio host with launch.bat to enable synth corruption.');
      session = SynthSession.read(status);
      if (session.full) {
        ready = true;
        return switchMode(selected);
      }
      if ((status.connected || status.streamConnected || app.connected) &&
          !confirm('Video Synth uses the built-in PS1 scene. Close the current emulator session and start it? Unsaved progress will be lost.')) {
        cancel();
        display();
        return;
      }
      bootTimer = setTimeout(() => {
        cancel();
        display();
        notify('Video Synth did not start. Check OpenBIOS and relaunch the updated studio.', 'warn');
      }, 30000);
      display();
      $('viewScreen').click();
      await api('/api/emulator/launch-3d', {});
      if (token === revision) notify('Starting Video Synth in PCSX-Redux…');
    } catch (e) {
      if (token !== revision) return;
      cancel();
      display();
      notify(e.message, 'err');
    }
  }

  function onStatus(data, requestedAt = performance.now()) {
    // A new emulator session invalidates pending pattern acknowledgements.
    // An explicit synth launch is waiting for that new session to arrive.
    const replaced = sessionId != null && data.sessionId != null && data.sessionId !== sessionId;
    if (data.sessionId != null) sessionId = data.sessionId;
    if (replaced && !bootTimer) cancel();
    // The video connection can survive a slow Lua status read. It is not
    // evidence that the user switched to the cabin.
    if (!replaced && active() && data.streamConnected && !data.lua && !data.scene3d?.active) return;
    if (!bootTimer && (busy || requestedAt < editedAt)) return;
    const next = data.ok || data.connected ? SynthSession.read(data) : { mode: 0, upgrade: '' };
    const changed = replaced || session.upgrade !== next.upgrade || session.basic !== next.basic || session.full !== next.full;
    session = next;
    const synth = next.patch;
    ready = !!(next.full || next.basic);
    streaming = !!data.streamConnected;
    if (bootTimer) {
      if (next.full) switchMode(selected);
      return;
    }
    if (!changed && ready && performance.now() - editedAt < 250) return;
    const current = values();
    if (next.mode !== mode || changed || (mode && fields.some((key, i) => (synth[key] ?? 0) !== current[i]))) {
      mode = next.mode;
      if (mode) {
        selected = mode;
        patch(fields.slice(0, inputs.length).map(key => synth[key] ?? 0));
        SynthEffects.setRoutes(SynthRouting.slots.map(key => synth[key] ?? 0));
      } else if (changed && !SynthSession.canChoose(session, selected)) {
        selected = 1;
        patch(defaults[0]);
      }
      display();
    }
  }

  function init(recordGesture) {
    SynthEffects.init(() => recordGesture(Studio.snapshot()), () => {
      readouts();
      SynthEffects.lights();
      if (active()) transmit();
    });
    $('startSynth').onclick = () => {
      Studio.show('studio', 'synth');
      start();
    };
    $('vsPlay').onclick = start;
    $('vsReload').onclick = start;
    function choose(target, list = defaults[target - 1], play = true) {
      if (!SynthSession.canChoose(session, target)) return;
      if (active() && !busy) recordGesture(Studio.snapshot());
      selected = target;
      patch(list);
      if (busy && ready && !bootTimer) { queued = true; display(); }
      else if (ready && !bootTimer && (active() || play)) switchMode(target);
      else display();
    }
    patterns.forEach((button, i) => {
      button.onclick = () => choose(i + 1);
      $('vsPattern').add(new Option(button.textContent.trim(), i + 1));
    });
    $('vsPattern').onchange = e => choose(+e.target.value);
    $('vsDefault').onclick = () => choose(selected, defaults[selected - 1], false);
    $('vsShuffle').onclick = () => choose(selected,
      knobs.map(n => +n.min + Math.floor(Math.random() * (n.max - n.min + 1))), false);
    $('vsSliders').oninput = () => {
      readouts();
      if (active()) transmit();
    };
    for (const id of ['btnStopAll', 'btnResetClean', 'btnLaunch3D', 'btnRestart']) {
      $(id).addEventListener('click', () => {
        cancel();
        mode = 0;
        SynthEffects.faders.forEach(n => { n.value = 0; });
        SynthEffects.setRoutes([]);
        display();
      });
    }

    function bend(e) {
      if (!active() || !stage.hasPointerCapture(e.pointerId)) return;
      const rect = stage.getBoundingClientRect();
      $('vsHue').value = Math.round((e.clientX - rect.left) * 255 / rect.width);
      $('vsWarp').value = Math.round((rect.bottom - e.clientY) * 100 / rect.height);
      readouts();
      transmit();
    }
    stage.addEventListener('pointerdown', e => {
      if (!active() || !ready || e.button !== 0 || !e.isPrimary) return;
      dragStart = Studio.snapshot();
      stage.setPointerCapture(e.pointerId);
      bend(e);
    });
    stage.addEventListener('pointermove', bend);
    stage.addEventListener('lostpointercapture', () => {
      if (active() && dragStart) recordGesture(dragStart);
      dragStart = null;
    });
    display();
  }
  return { init, show, active, name, limited, mode: () => mode, starting: () => busy || !!bootTimer, restore, onStatus };
})();
