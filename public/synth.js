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
  let bootTimer = 0, busy = false, pendingFrame = 0, revision = 0;
  let editedAt = -Infinity, dragStart = null;
  const active = () => mode !== 0;
  const name = () => patterns[(mode || selected) - 1].textContent.trim();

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
    readouts();
  }

  function readouts() {
    inputs.forEach((n, i) => {
      if (labels[i].textContent !== n.value) labels[i].textContent = n.value;
    });
  }

  function display() {
    const changed = document.body.classList.contains('synth-running') !== active();
    document.body.classList.toggle('synth-running', active());
    if (changed) {
      show();
      PerformanceDeck.render();
    }
    $('vsPattern').value = selected;
    SynthEffects.lights();
    $('camHint').textContent = active() ? 'Drag to change hue and warp' : cabinHint;
    $('vsPlay').textContent = bootTimer ? 'Starting…' : active() ? 'Back to Cabin' : 'Start Video Synth';
    $('vsPlay').disabled = busy || !!bootTimer;
    $('startSynth').disabled = $('startDemo').disabled = busy || !!bootTimer;
    $('startLibrary').disabled = busy || !!bootTimer;
    const tip = bootTimer ? 'Waiting for the PS1 to boot. Stop All cancels the switch.'
      : active() ? 'Drag for hue and warp. Open Effects to corrupt the picture or map audio.'
      : ready ? 'Switch from the cabin without restarting. Audio is optional.'
      : app.connected ? 'Starting the synth replaces the current game. Save your progress first.'
      : 'Choose a pattern and start the built-in PS1 scene. Audio is optional.';
    if ($('vsInfo').textContent !== tip) $('vsInfo').textContent = tip;
    patterns.forEach((b, i) => b.setAttribute('aria-pressed', i + 1 === selected));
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
    fields.forEach((key, i) => { body[key] = list[i]; });
    return api('/api/scene3d/synth', body);
  }

  // Coalesce pointer events and MIDI input. No geometry is generated here.
  function transmit() {
    if (!ready || pendingFrame) return;
    editedAt = performance.now();
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (streaming && app.ws?.readyState === WebSocket.OPEN) {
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
    editedAt = -Infinity;
  }
  async function switchMode(target) {
    cancel();
    const token = revision;
    busy = true;
    display();
    try {
      const result = await post(target);
      if (token !== revision) return;
      mode = result.synth.mode;
      editedAt = performance.now();
      if (mode) {
        selected = mode;
        $('viewScreen').click();
        if (innerWidth <= 900) stage.scrollIntoView({block: 'nearest'});
        notify(name() + ' running on PS1. Choose Demo Beat or load a song for audio response.');
      } else {
        notify('Returned to the 3D cabin.');
      }
    } catch (e) { notify(e.message, 'err'); }
    finally {
      if (revision === token) {
        busy = false;
        display();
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
      if (status.connected && status.lua?.scene3d?.synth) {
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

  function onStatus(data) {
    const synth = data.connected && data.synthSupported === 2 && data.lua?.scene3d?.synth;
    const changed = ready !== !!synth;
    ready = !!synth;
    streaming = !!data.streamConnected;
    if (ready && bootTimer) {
      switchMode(selected);
      return;
    }
    if (!ready) {
      if (mode || changed) {
        mode = 0;
        editedAt = -Infinity;
        display();
      }
      return;
    }
    // Ignore a poll that began before a local edit. Later polls also pick up
    // restored save states, or a switch made in another studio window.
    if (busy || performance.now() - editedAt < 1000) return;
    const current = values();
    if (synth.mode !== mode || changed || (mode && fields.some((key, i) => synth[key] !== current[i]))) {
      mode = validMode(synth.mode);
      if (mode) {
        selected = mode;
        patch(fields.slice(0, inputs.length).map(key => synth[key]));
        SynthEffects.setRoutes(SynthRouting.slots.map(key => synth[key]));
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
    function choose(target, list = defaults[target - 1]) {
      if (busy && !bootTimer) return;
      if (active()) recordGesture(Studio.snapshot());
      selected = target;
      patch(list);
      if (active()) restore(target);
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
    for (const id of ['btnStopAll', 'btnResetClean', 'btnLaunch3D', 'btnRestart']) {
      $(id).addEventListener('click', () => {
        if (id === 'btnStopAll' && app.extAudio.active && (active() || bootTimer || !$('synthWorkspace').hidden)) {
          stopExtAudio(true);
        }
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
      if (!active() || e.button !== 0 || !e.isPrimary) return;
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
  return { init, show, active, name, mode: () => mode, starting: () => busy || !!bootTimer, restore, onStatus };
})();
