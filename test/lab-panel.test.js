'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

// Defer RAM and VRAM responses to exercise navigation and session changes.
function panel() {
  const calls = [], timers = new Set(), elements = new Map(), window = {};
  const tabs = ['discover', 'ram', 'vram', 'profile'].map(lab => ({ dataset: { lab }, setAttribute() {} }));
  const make = () => ({
    style: {}, parentNode: {}, classList: { toggle() {}, contains() { return false; } }, defaultValue: '0A0000',
    get valueAsNumber() { return +this.value; },
    getContext: () => ({ clearRect() {}, fillRect() {}, putImageData() {},
      createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }) }),
    addEventListener(key, fn) { this['on' + key] = fn; },
    querySelectorAll: key => key.endsWith('[data-lab]') ? tabs : [],
    replaceChildren() {}, append() {}, setAttribute() {},
  });
  const $ = id => {
    if (!elements.has(id)) elements.set(id, make());
    return elements.get(id);
  };
  const document = { ...make(), createDocumentFragment: make, createElement: make,
    querySelector: key => key === '.target-bar' ? make() : null };
  let mode = 0;
  const request = url => new Promise(resolve => calls.push({ url, resolve }));
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/lab.js'), 'utf8'), {
    window, document, $, Option: class {}, URLSearchParams, fetch: request,
    api: url => url.includes('profile') ? Promise.resolve({ profile: { gameKey: '', regions: [] } }) : request(url),
    VideoSynth: { active: () => !!mode, name: () => 'Ribbon Orbit' },
    app: { connected: true, targetRect: { x: 0, y: 240, width: 320, height: 240 } },
    setInterval(fn) { timers.add(fn); return fn; }, clearInterval(fn) { timers.delete(fn); },
  });
  const lab = window.LabStudio;
  const status = (sessionId, pattern = 0) => {
    mode = pattern;
    lab.onStatus({ connected: true, sessionId, gameIdentity: { gameKey: mode ? 'synth' : 'scene3d' },
      scene3d: { active: !mode }, synth: mode ? { mode } : null });
  };
  lab.init();
  status(1);
  return { $, lab, calls, timers, status, show: page => tabs.find(t => t.dataset.lab === page).onclick() };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('Laboratory coalesces rapid RAM paging, pauses live reads offscreen and ignores stale replies', async () => {
  const { $, lab, calls, timers, status, show } = panel();
  show('ram');
  $('labLive').checked = true;
  $('labLive').onchange();
  assert.equal(timers.size, 1);
  $('labNext').onclick();
  $('labNext').onclick();
  assert.equal(calls.length, 1);
  calls.shift().resolve({ start: 0xa0000, bytes: [0] });
  await tick();
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, new RegExp('start=' + (0xa0000 + 384) + '$'));
  lab.close();
  assert.equal(timers.size, 0);
  status(2, 4);
  calls[0].resolve({ start: 0xa0180, bytes: [1] });
  await tick();
  assert.equal($('labHere').disabled, true);
  assert.equal($('labUseRam').hidden, true);
  assert.equal($('labScan').textContent, 'Scan synth');
  assert.equal($('labY').value, 240);
});

test('VRAM editor keeps a dirty draft across a brief disconnection but never reuses it in a new session', async () => {
  const { $, lab, calls, status, show } = panel();
  status(1, 4);
  show('vram');
  $('labSelection').onclick();
  assert.match(calls[0].url, /gameKey=synth&session=1&x=0&y=240&width=320&height=240/);
  calls[0].resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(320 * 240 * 2) });
  await tick();
  $('labInvert').onclick();
  assert.equal($('labWrite').disabled, false);
  lab.onStatus({ connected: false });
  assert.equal($('labWrite').disabled, true);
  status(1, 4);
  assert.equal($('labWrite').disabled, false);
  status(2, 4);
  assert.equal($('labWrite').disabled, true);
  assert.equal($('labPaint').hidden, true);
});
