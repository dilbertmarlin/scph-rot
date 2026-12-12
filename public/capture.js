'use strict';

// PSXF contains video only. Replay audio requires an explicit source.
// A song tap never follows a change to microphone or another device.
window.CaptureStudio = (() => {
  const byId = (id) => document.getElementById(id);
  const MAX_RECORD_BYTES = 256 * 1024 * 1024;
  const replayAvailable = !!(window.Worker && window.OffscreenCanvas && window.createImageBitmap);
  const audioAvailable = !!(window.AudioEncoder && window.AudioWorkletNode);
  const modules = new WeakMap();
  let input = null, fps = 15;
  let source, dialog, worker, recording = null, exporting = false;
  let busy = false, next = 0, previous = 0, elapsed = 0, lastGame = '';
  let buffered = 0, resolution = '', error = '', lastUrl = '';

  function report(message, level = 'ok') {
    const line = byId('capMessage');
    line.textContent = message;
    line.dataset.level = level;
    notify(message, level);
  }

  function download(blob, kind, extension, audio) {
    if (!blob?.size) return report('The browser returned an empty recording.', 'err');
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = URL.createObjectURL(blob);
    const link = byId('capDownload');
    link.download = 'scph-rot-' + kind + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + extension;
    link.href = lastUrl;
    link.hidden = false;
    link.textContent = 'Download again · ' + extension.toUpperCase();
    link.click();
    const suffix = kind === 'replay' && extension === 'webm' ? (audio ? ' · Opus audio' : ' · silent') : '';
    report(extension.toUpperCase() + ' ready · ' + (blob.size / 1048576).toFixed(2) + ' MB' + suffix);
  }

  function status() {
    return {
      recording: !!recording, recordingSeconds: recording ? (performance.now() - recording.start) / 1000 : 0,
      bufferedSeconds: Math.min(30, buffered / 1000), exporting, enabled: !!worker,
      replayAudio: input?.tap ? input.mode : '', fps,
    };
  }

  function hasFrame() {
    return source.classList.contains('loaded');
  }

  function song() {
    const audio = app.extAudio;
    return audio?.active && ['file', 'synth'].includes(audio.mode) && audio.ctx && audio.analyser ? audio : null;
  }

  function stopAudio(keep = false) {
    const old = input;
    input = null;
    if (old?.tap) {
      old.tap.port.close();
      try { old.node.disconnect(old.tap); } catch {}
      old.tap.disconnect();
    }
    for (const track of old?.stream?.getTracks() || []) track.stop();
    if (old?.mode === 'share') old.ctx?.close().catch(() => {});
    if (!keep) worker?.postMessage({ type: 'clearAudio' });
    byId('capReplayAudio').value = keep ? 'ended' : '';
  }

  async function armAudio(mode) {
    stopAudio();
    if (!mode || !audioAvailable || !worker) return;
    const owner = input = { mode };
    byId('capReplayAudio').value = mode;
    const ended = () => {
      if (owner !== input) return;
      stopAudio(true);
      report('Audio ended. Select Silent to clear buffered sound.');
    };
    try {
      if (mode === 'share') {
        // Browsers require a picture for display sharing. Discard the video
        // immediately. All recorded pixels still come from the PS1 canvas.
        const stream = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:true, systemAudio:'include' });
        if (owner !== input) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        owner.stream = stream;
        for (const track of stream.getVideoTracks()) track.stop();
        const track = stream.getAudioTracks().find(t => t.readyState === 'live');
        if (!track) throw Error('No audio shared. Choose a source that offers audio and enable sound in the picker.');
        track.addEventListener('ended', ended, { once:true });
        owner.ctx = new AudioContext({ sampleRate:48000 });
        owner.node = owner.ctx.createMediaStreamSource(stream);
      } else {
        const audio = song();
        if (!audio) throw Error('Start a song or demo beat in Synth or Patchbay first.');
        owner.ctx = audio.ctx;
        owner.node = audio.analyser;
      }
      const { ctx, node } = owner;
      await ctx.resume();
      if (owner !== input) return;
      if (!modules.has(ctx)) modules.set(ctx, ctx.audioWorklet.addModule('/capture-audio.js'));
      try { await modules.get(ctx); } catch (e) { modules.delete(ctx); throw e; }
      if (owner !== input) return;
      const tap = owner.tap = new AudioWorkletNode(ctx, 'scph-replay-input', { outputChannelCount:[1] });
      let origin = performance.now() - ctx.currentTime * 1000;
      tap.port.onmessage = ({ data }) => {
        const now = performance.now();
        if (input !== owner || !worker || !previous || now - previous > 250 || app.paused) return;
        // Convert AudioContext time to the compressed video clock. Offset
        // changes after sleep or suspension, never on an ordinary busy frame.
        const offset = now - ctx.currentTime * 1000;
        if (Math.abs(offset - origin) > 80) origin = offset;
        const at = elapsed + origin + data.time * 1000 - previous;
        worker.postMessage({ type:'audio', at, rate:data.rate, pcm:data.pcm }, [data.pcm.buffer]);
      };
      tap.onprocessorerror = ended;
      node.connect(tap);
      tap.connect(ctx.destination); // The processor produces silence.
      report('Replay audio enabled. Select Silent to stop and clear it.');
    } catch (e) {
      if (input !== owner) return;
      stopAudio();
      report('Could not start replay audio. ' + e.message, 'warn');
    }
  }

  const videoAvailable = () => !!(window.MediaRecorder && source.captureStream);
  function refresh() {
    const { recordingSeconds, bufferedSeconds } = status();
    const seconds = Number(byId('capSeconds').value);
    const available = Math.min(seconds, bufferedSeconds);
    const ready = available > 0 && !exporting;
    byId('capFill').value = available / seconds;
    byId('capTime').textContent = error || (!worker ? 'Replay off' : !available ? 'Waiting for frames'
      : available.toFixed(1) + ' / ' + seconds + ' s · ' + resolution);
    byId('capWebm').disabled = byId('capGif').disabled = byId('capQuickReplay').disabled = !ready;
    byId('capPng').disabled = byId('capQuickPng').disabled = !hasFrame();
    // Keep capture settings accessible on standby and beside the live shortcuts during play.
    const tools = byId('captureTools');
    const hideTools = !hasFrame() && !recording && !bufferedSeconds;
    if (tools.hidden !== hideTools) {
      tools.hidden = hideTools;
      (hideTools ? byId('sessionFiles') : tools).append(byId('capOpen'));
    }
    byId('capQuickReplay').textContent = 'Save last ' + seconds + 's';
    byId('capQuickReplay').title = 'Save the latest ' + seconds + ' seconds as WebM. ' +
      (error || available.toFixed(1) + ' seconds buffered.');
    byId('capCancel').hidden = !exporting;
    byId('capEnabled').disabled = !replayAvailable || exporting;
    byId('capFps').disabled = !replayAvailable || exporting;
    byId('capReplayAudio').disabled = !audioAvailable || !worker;
    byId('capSong').disabled = !!recording || !song();
    if (!recording && !song()) byId('capSong').checked = false;
    const clock = String(Math.floor(recordingSeconds / 60)).padStart(2, '0') + ':' +
      String(Math.floor(recordingSeconds % 60)).padStart(2, '0');
    const rec = byId('capRecord');
    rec.disabled = !videoAvailable() || (!recording && !hasFrame()) || !!recording?.stopping;
    rec.textContent = !videoAvailable() ? 'Video recording unavailable' : recording ? 'Stop & save · ' + clock : 'Start recording';
    rec.classList.toggle('btn-danger', !!recording);
    byId('capStop').hidden = !recording;
    byId('capStop').disabled = !!recording?.stopping;
    byId('capStopTime').textContent = clock;
    byId('capQuickPng').hidden = !!recording;
    byId('capRecordNote').textContent = recording ?
      (recording.audio ? 'Recording with Circuit Lab audio' : 'Recording silent video') +
      ' · ' + Math.round(recording.bytes / 1048576) + ' / 256 MB' :
      'Records the PS1 screen at up to 60 fps. Stops and downloads automatically at 256 MB.';
  }

  function disableReplay(reason = '') {
    stopAudio();
    worker?.terminate();
    worker = null;
    exporting = busy = false;
    previous = elapsed = buffered = next = 0;
    error = reason;
    byId('capEnabled').checked = false;
    if (reason) report(reason, 'warn');
    refresh();
  }

  function startReplay() {
    if (!replayAvailable) return disableReplay('This browser does not support replay encoding.');
    try {
      error = '';
      const active = new Worker('/capture-worker.js');
      worker = active;
      active.onerror = () => {
        if (worker === active) disableReplay('Replay worker stopped. Re-enable replay to retry.');
      };
      active.onmessage = ({ data }) => {
        if (active !== worker) return;
        if (data.type === 'sampled') {
          busy = false;
          buffered = data.duration;
          resolution = data.width + ' × ' + data.height;
          return;
        }
        if (data.type === 'progress') {
          byId('capMessage').textContent = 'Encoding GIF · ' + data.percent + '%';
          return;
        }
        exporting = false;
        if (data.type === 'error') {
          if (data.action === 'sample') return disableReplay(data.message);
          report(data.message, 'err');
        } else if (data.blob) download(data.blob, 'replay', data.format, data.audio);
        else report('Export canceled.');
        refresh();
      };
      active.postMessage({ type: 'reset', seconds: 30, fps });
      byId('capEnabled').checked = true;
      refresh();
    } catch (e) { disableReplay(e.message); }
  }

  // Called directly by renderRawPs1Frame. Don't let a slow encoder queue
  // frame copies, and don't fill a replay with long pauses from disconnects.
  function onFrame() {
    window.GlitchHistory?.frame();
    if (!source) return;
    if (byId('captureTools').hidden) refresh();
    if (recording && !recording.stopping) {
      const { context, canvas } = recording;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    if (!worker || busy) return;
    const now = performance.now();
    if (now < next) return;
    const game = app.currentGame?.gameKey && [app.sessionId, app.currentGame.gameKey].join('|');
    if (game && lastGame && game !== lastGame) {
      stopAudio();
      worker.postMessage({ type: 'reset', seconds: 30, fps });
      previous = elapsed = buffered = 0;
    }
    if (game) lastGame = game;
    if (previous) elapsed += Math.min(now - previous, 250);
    previous = now;
    next = Math.max(next + 1000 / fps, now + 500 / fps);
    busy = true;
    const active = worker;
    const at = elapsed;
    createImageBitmap(source).then((image) => {
      if (active !== worker) return image.close();
      active.postMessage({ type: 'sample', at, image }, [image]);
    }).catch((e) => {
      if (active === worker) disableReplay('Replay unavailable. ' + e.message);
    });
  }

  function savePng() {
    if (!hasFrame()) return report('Start a PS1 session first.', 'warn');
    source.toBlob((blob) => download(blob, 'screen', 'png'), 'image/png');
  }

  function exportReplay(format) {
    if (exporting) return report('Wait for this export to finish.', 'warn');
    if (!worker || !buffered) return report(error || 'Enable instant replay and wait for live frames.', 'warn');
    exporting = true;
    const seconds = Number(byId('capSeconds').value);
    const gifSeconds = Number(byId('capGifSeconds').value) || seconds;
    worker.postMessage({ type: 'export', format, seconds: format === 'gif' ? Math.min(seconds, gifSeconds) : seconds });
    report('Preparing ' + format.toUpperCase() + '…');
    refresh();
  }

  function release(rec) {
    if (rec.audio) {
      try { rec.audio.node.disconnect(rec.audio.target); } catch {}
    }
    for (const track of rec.stream?.getTracks() || []) track.stop();
    if (recording === rec) recording = null;
    refresh();
  }

  function stopRecording() {
    if (!recording || recording.stopping) return;
    recording.stopping = true;
    if (recording.recorder.state !== 'inactive') recording.recorder.stop();
    refresh();
  }

  function onAudioStop(analyser) {
    if (input?.node === analyser) stopAudio(true);
    // The recording is connected to this specific AudioContext. Finish the
    // file before its track ends and never switch to a new source implicitly.
    if (!recording || recording.stopping || recording.audio?.node !== analyser) return;
    stopRecording();
    report('Audio source stopped. Saving the recording with its original audio.');
  }

  function toggleRecording() {
    if (recording) return stopRecording();
    if (!hasFrame()) return report('Start a PS1 session first.', 'warn');
    if (!videoAvailable()) return report('This browser does not support canvas recording.', 'warn');
    const rec = { canvas: document.createElement('canvas'), bytes: 0, parts: [], start: performance.now() };
    try {
      // Keep the track dimensions fixed even when the PS1 switches video modes.
      rec.canvas.width = source.width;
      rec.canvas.height = source.height;
      rec.context = rec.canvas.getContext('2d', { alpha: false });
      rec.context.imageSmoothingEnabled = false;
      rec.stream = rec.canvas.captureStream(60);
      const input = byId('capSong').checked && song();
      if (input) {
        rec.audio = { node: input.analyser, target: input.ctx.createMediaStreamDestination() };
        rec.audio.node.connect(rec.audio.target);
        rec.stream.addTrack(rec.audio.target.stream.getAudioTracks()[0]);
      }
      const mimeType = [input ? 'video/webm;codecs=vp8,opus' : 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
        .find((type) => MediaRecorder.isTypeSupported(type));
      rec.recorder = new MediaRecorder(rec.stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 6000000 });
      rec.recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        rec.parts.push(data);
        rec.bytes += data.size;
        if (rec.bytes >= MAX_RECORD_BYTES && recording === rec) stopRecording();
      };
      rec.recorder.onerror = ({ error: cause }) => {
        rec.failed = true;
        report('Video recording interrupted. ' + (cause?.message || 'Check browser codec support.'), 'err');
        release(rec);
      };
      rec.recorder.onstop = () => {
        if (rec.failed) return;
        release(rec);
        const type = rec.recorder.mimeType || rec.parts[0]?.type || 'video/webm';
        download(new Blob(rec.parts, { type }), 'recording', type.includes('mp4') ? 'mp4' : 'webm');
      };
      rec.recorder.start(1000);
      recording = rec;
      rec.context.drawImage(source, 0, 0);
      report(input ? 'Recording with Circuit Lab audio.' : 'Recording silent video.');
      refresh();
      dialog.close();
    } catch (e) {
      release(rec);
      report('Could not record video. ' + e.message, 'err');
    }
  }

  function togglePanel() {
    if (dialog.open) return dialog.close();
    refresh();
    dialog.showModal();
  }

  function init() {
    if (dialog) return;
    source = byId('screenCanvas');
    byId('captureTools').innerHTML = `
      <button id="capQuickPng" title="Save the current PS1 frame as a PNG"><i class="pix p13" aria-hidden="true"></i>Screenshot</button>
      <button id="capStop" title="Stop recording and save video" hidden>
        <i class="pix p11" aria-hidden="true"></i>Stop <span id="capStopTime">00:00</span></button>
      <button id="capQuickReplay"></button>`;
    dialog = document.createElement('dialog');
    dialog.id = 'captureDialog';
    dialog.setAttribute('aria-labelledby', 'capTitle');
    dialog.innerHTML = `
      <header class="caption"><i class="pix p12" aria-hidden="true"></i><h2 id="capTitle">Capture</h2><button class="window-key" id="capClose" aria-label="Close capture">×</button></header>
      <section>
        <label class="capToggle"><input type="checkbox" id="capEnabled" checked> Instant replay</label>
        <p>Keep up to 30 seconds or 64 MB in memory. Turning replay off or changing the frame rate clears the buffer.</p>
        <div class="capGrid">
          <label>Replay length<select id="capSeconds">
            <option value="10">10 seconds</option><option value="15" selected>15 seconds</option>
            <option value="20">20 seconds</option><option value="30">30 seconds</option>
          </select></label>
          <label>GIF length<select id="capGifSeconds">
            <option value="3">Last 3 seconds</option><option value="5" selected>Last 5 seconds</option>
            <option value="10">Last 10 seconds</option><option value="0">Full replay</option>
          </select></label>
          <label>Replay rate<select id="capFps">
            <option value="15">Up to 15 fps</option><option value="30">Up to 30 fps</option>
            <option value="60">Up to 60 fps</option>
          </select></label>
          <label>WebM sound<select id="capReplayAudio">
            <option value="">Silent</option><option value="song">Song / demo beat</option>
            <option value="share" id="capShare">Share system audio…</option>
            <option value="ended" disabled hidden>Buffered audio only</option>
          </select></label>
        </div>
        <p id="capAudioNote">Enable sound before the moment. Sharing may include other apps. The shared picture is discarded. Silent clears buffered sound. GIFs have no audio.</p>
        <div class="capMeter"><progress id="capFill" value="0" max="1" aria-label="Replay buffer"></progress><span id="capTime"></span></div>
        <div class="capGrid">
          <button class="btn btn-outline-teal" id="capWebm">Save replay · WebM</button>
          <button class="btn" id="capGif">Save animated GIF</button>
        </div>
      </section>
      <section>
        <h3>Live capture</h3>
        <p id="capRecordNote"></p>
        <label class="capToggle capAudio"><input type="checkbox" id="capSong"> Include Circuit Lab song or demo beat</label>
        <p>Start a song or demo beat in Synth or Patchbay to add it to recordings. The PS1 video feed has no game audio.</p>
        <div class="capGrid">
          <button class="btn" id="capRecord">Start recording</button>
          <button class="btn" id="capPng">Save frame · PNG</button>
        </div>
      </section>
      <footer><span id="capMessage" role="status">Downloads stay on this device.</span>
        <button class="btn btn-sm" id="capCancel" hidden>Cancel export</button>
        <a id="capDownload" hidden></a></footer>`;
    document.body.appendChild(dialog);
    const bind = (id, fn) => byId(id).addEventListener('click', fn);
    bind('capOpen', togglePanel);
    bind('capClose', togglePanel);
    bind('capQuickReplay', () => exportReplay('webm'));
    bind('capWebm', () => exportReplay('webm'));
    bind('capGif', () => exportReplay('gif'));
    bind('capRecord', toggleRecording);
    bind('capStop', stopRecording);
    bind('capPng', savePng);
    bind('capQuickPng', savePng);
    bind('capCancel', () => worker?.postMessage({ type: 'cancel' }));
    byId('capEnabled').addEventListener('change', (e) => e.target.checked ? startReplay() : disableReplay());
    byId('capShare').disabled = !navigator.mediaDevices?.getDisplayMedia;
    if (!audioAvailable) byId('capAudioNote').textContent = 'Replay sound needs a browser with WebCodecs audio and AudioWorklet support.';
    byId('capReplayAudio').addEventListener('change', (e) => armAudio(e.target.value));
    byId('capFps').addEventListener('change', (e) => {
      fps = Number(e.target.value);
      if (!worker) return;
      worker.terminate();
      busy = false;
      previous = elapsed = buffered = next = 0;
      startReplay();
    });
    window.addEventListener('pagehide', () => stopAudio());
    byId('capSeconds').addEventListener('change', refresh);
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) {
        const box = dialog.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
      }
    });
    startReplay();
    setInterval(refresh, 500);
  }

  return { init, onFrame, onAudioStop, status, togglePanel, savePng, toggleRecording,
    saveReplay: () => exportReplay('webm'), saveGif: () => exportReplay('gif') };
})();
