'use strict';

// Only controls cross the bridge. The picture is the normal PSXF video feed.
window.VideoSynth = (() => {
  const picture = ['speed', 'warp', 'symmetry', 'hue', 'trails', 'response'];
  const fields = [...picture, ...SynthRouting.effects.map(([key]) => key), ...SynthRouting.slots,
    ...(window.SynthLab ? SynthRouting.controls.map(c => c[0]) : [])];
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
    [39, 49, 8, 178, 57, 75],
    [48, 58, 5, 162, 62, 70],
    [59, 55, 7, 189, 78, 72],
    [35, 42, 4, 208, 35, 65],
    [33, 32, 6, 128, 18, 55],
  ];
  const audio = $('extAudioBox');
  const audioHome = audio.parentNode, audioNext = audio.nextSibling;
  const stage = $('screenStage');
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
      ? 'This host uses an older synth protocol. Close PCSX-Redux, stop the old host with Ctrl+C and run the studio launcher again.'
      : 'This older synth is read-only. Start standalone Video Synth to use its controls.';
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
    if (active() && document.body.dataset?.workspace==='quick') $('quickAudio').append(audio);
    else if (effects) $('vsFxAudio').append(audio);
    else if (!$('synthWorkspace').hidden) $('vsAudio').append(audio);
    else if ($('chaosWorkspace')?.hidden === false && !active()) $('chaosAudio').append(audio);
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
    window.SynthLab?.display(selected, active(), ready);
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
    $('vsPlay').hidden = active() && !bootTimer;
    $('vsPlay').textContent = bootTimer ? 'Starting…' : 'Start Video Synth';
    $('vsPlay').disabled = busy || !!bootTimer || limited();
    $('startSynth').disabled = $('startDemo').disabled = busy || !!bootTimer;
    $('startLibrary').disabled = busy || !!bootTimer;
    $('btnLaunchSynth').disabled = busy || !!bootTimer || ready;
    $('btnOpenLauncher').disabled = !!bootTimer;
    const tip = bootTimer ? 'Starting Video Synth on the PS1…'
      : limited() ? 'Restart to enable the synth controls.'
      : active() ? 'Drag for hue and warp. Open Effects to corrupt the picture or map audio.'
      : app.connected ? 'Starting Video Synth closes the current PS1 session. Save your progress first.'
      : 'Choose a pattern and start Video Synth. Audio is optional.';
    if ($('vsInfo').textContent !== tip) $('vsInfo').textContent = tip;
    patterns.forEach((b, i) => {
      const allowed = SynthSession.canChoose(session, i + 1);
      b.disabled = $('vsPattern').options[i].disabled = !allowed;
      b.setAttribute('aria-pressed', allowed && i + 1 === selected);
    });
    readouts();
    window.QuickStudio?.sync();
  }

  function values() {
    return [...inputs.map(n => Number(n.value)), ...SynthEffects.routes(), ...(window.SynthLab?.values() || [])];
  }
  function patch(list) {
    list.forEach((v, i) => { inputs[i].value = v; });
  }
  function post(target, confirm = false) {
    const body = { mode: target };
    const list = values();
    fields.forEach((key, i) => { body[key] = list[i]; });
    return api('/api/synth' + (confirm ? '?session=' + encodeURIComponent(app.sessionId) : ''), body);
  }

  // Coalesce pointer events and MIDI input. No geometry is generated here.
  function transmit() {
    if (!ready || pendingFrame) return;
    if (busy) { queued = true; return; }
    editedAt = performance.now();
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (!ready) return;
      if (streaming && app.ws?.readyState === WebSocket.OPEN) {
        app.ws.send(['SYN', mode, ...values()].join(' '));
      } else {
        post(mode).catch(e => notify(e.message, 'err'));
      }
    });
  }
  function restore(target, confirm = false) {
    if (!ready || !SynthSession.canChoose(session, target)) {
      if (confirm) throw Error('The synth patch is unavailable. Wait for the PS1 to finish loading.');
      return;
    }
    if (busy || confirm) cancel();
    selected = mode = target;
    display();
    if (!confirm) return transmit();
    // The next Evolution frame must come from this patch. Wait for the
    // native write instead of racing a queued animation-frame socket send.
    const token = revision;
    editedAt = Infinity;
    return post(target, true).then(result => {
      if (revision !== token || target !== mode) return false;
      if (result.synth?.mode !== target) throw Error('PS1 did not confirm the selected pattern.');
      return true;
    }).finally(() => {
      if (token === revision) editedAt = performance.now();
    });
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
    busy = true;
    display();
    try {
      const result = await post(target);
      if (token !== revision) return;
      if (result.synth?.mode !== target) throw Error('PS1 did not confirm the selected pattern.');
      mode = result.synth.mode;
      editedAt = performance.now();
      if (queued) return;
      selected = mode;
      notify(app.paused ? name() + ' selected. Resume the PS1 to see it.' : name() + ' running on PS1.');
    } catch (e) {
      if (revision !== token || queued) return;
      selected = mode;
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
    if (busy || bootTimer || ready) return;
    const token = ++revision;
    busy = true;
    display();
    try {
      // A click can arrive before the first poll discovers an existing game.
      const status = await api('/api/status');
      if (token !== revision) return;
      if (status.synthSupported !== 4) throw Error('Restart the studio launcher to enable standalone Video Synth.');
      if (SynthSession.read(status).full) {
        cancel();
        onStatus(status);
        $('viewScreen').click();
        return;
      }
      if (!status.synthBuilt) throw Error('Video Synth is missing. Restore homebrew/synth.exe and try again.');
      if ((status.connected || status.streamConnected || app.connected) &&
          !confirm('Close this PS1 session and launch Video Synth? Unsaved progress will be lost.')) {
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
      Studio.stopAutomation();
      await api('/api/emulator/launch-synth', {});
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
    // Keep the live controls through a slow Lua status read.
    if (!replaced && active() && data.streamConnected && !data.lua && !data.synth && !data.scene3d?.active) return;
    if (!bootTimer && (busy || requestedAt < editedAt)) return;
    const next = data.ok || data.connected ? SynthSession.read(data) : { mode: 0, upgrade: '' };
    if (bootTimer && !next.full) return;
    const changed = replaced || session.upgrade !== next.upgrade || session.full !== next.full;
    const oldPattern = session.oldPattern;
    session = next;
    const synth = next.patch;
    ready = !!next.full;
    streaming = !!data.streamConnected;
    if (bootTimer) {
      cancel();
      mode = next.mode;
      if (innerWidth <= 900) stage.scrollIntoView({block: 'nearest'});
      // A fresh PS1 starts on Spiral Tunnel. Apply only intentional changes,
      // including a pattern chosen while the emulator was still starting.
      if (oldPattern) { selected = 1; patch(defaults[0]); }
      const desired = values();
      if (mode !== selected || fields.some((key, i) => synth[key] !== desired[i])) return switchMode(selected);
      notify(name() + ' running on PS1.');
    }
    if (!changed && ready && performance.now() - editedAt < 250) return;
    const current = values();
    if (next.mode !== mode || changed || (mode && fields.some((key, i) => (synth[key] ?? 0) !== current[i]))) {
      const wasActive = active();
      mode = next.mode;
      if (mode) {
        selected = mode;
        window.SynthLab?.restore(synth);
        patch(fields.slice(0, inputs.length).map(key => synth[key] ?? 0));
        SynthEffects.setRoutes(SynthRouting.slots.map(key => synth[key] ?? 0));
      } else if (wasActive) {
        // A new launch should never silently reapply a previous session's
        // corruption or audio mappings from hidden controls.
        SynthEffects.faders.forEach(n => { n.value = 0; });
        SynthEffects.setRoutes([]);
        window.SynthLab?.restore();
        if (oldPattern) { selected = 1; patch(defaults[0]); }
      }
      display();
    }
  }

  function init(recordGesture) {
    window.SynthLab?.init(recordGesture, transmit);
    SynthEffects.init(() => recordGesture(Studio.snapshot()), () => {
      readouts();
      SynthEffects.lights();
      if (active()) transmit();
    });
    $('startSynth').onclick = () => {
      if(document.body.dataset?.workspace!=='quick') Studio.show('studio', 'synth');
      start();
    };
    $('btnLaunchSynth').onclick = () => {
      $('launcherDrawer').close();
      $('startSynth').click();
    };
    $('vsPlay').onclick = start;
    $('vsReload').onclick = start;
    function choose(target, list = defaults[target - 1]) {
      if (!SynthSession.canChoose(session, target)) return;
      if (active() && !busy) recordGesture(Studio.snapshot());
      selected = target;
      patch(list);
      if (busy && ready && !bootTimer) { queued = true; display(); }
      else if (ready && !bootTimer) switchMode(target);
      else display();
    }
    patterns.forEach((button, i) => {
      button.onclick = () => choose(i + 1);
      $('vsPattern').add(new Option(button.textContent.trim(), i + 1));
    });
    $('vsPattern').onchange = e => choose(+e.target.value);
    $('vsDefault').onclick = () => choose(selected);
    $('vsShuffle').onclick = () => choose(selected,
      knobs.map(n => +n.min + Math.floor(Math.random() * (n.max - n.min + 1))));
    $('vsSliders').oninput = () => {
      readouts();
      if (active()) transmit();
    };
    for (const id of ['btnStopAll', 'btnResetClean', 'btnRestart']) {
      $(id).addEventListener('click', () => {
        // Stop queued edits. The PS1 reports the restored pattern and effects.
        cancel();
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
