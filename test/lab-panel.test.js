'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

// Defer RAM and VRAM responses to exercise navigation and session changes.
function panel(writeText) {
  const calls = [], timers = new Set(), elements = new Map(), window = {};
  const tabs = ['discover', 'ram', 'vram', 'profile', 'research'].map(lab => ({ dataset: { lab }, setAttribute() {} }));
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
    ResearchNotes: require('../public/research-notes'), navigator: { clipboard: { writeText } },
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

test('Research copies only the reviewed snapshot, without private names or memory contents', async () => {
  const writes = [];
  const { $, lab, calls, show } = panel(text => writes.push(text));
  const game = {
    connected: true, sessionId: 2, studioVersion: '3.3.0',
    gameIdentity: { gameKey: 'private_disc', gameTitle: 'private.cue' },
    profile: { research: { serial: 'SLES_000.24', title: 'Tomb Raider (PS1)', coverage: 'recognized' } },
    gpuInfo: { dispW: 320, dispH: 240, bytes: 'private pixels' },
  };
  lab.onStatus(game);
  $('labStart').value = '0B0000';
  $('labEnd').value = '0B001F';
  $('labRamName').value = 'private target';
  $('labHex').textContent = 'private bytes';
  show('research');
  assert.equal($('labCoverage').textContent, 'Needs testing');
  assert.doesNotMatch($('labPreview').value, /0B0000/);
  $('labResearchRam').checked = true;
  $('labResearchRam').onchange();
  const preview = $('labPreview').value;
  assert.match(preview, /SLES_000\.24/);
  assert.match(preview, /0x0B0000.*0x0B001F/);
  assert.match(preview, /x=0, y=240, width=320, height=240/);
  assert.doesNotMatch(preview, /private/);
  assert.equal(calls.length, 0);
  assert.deepEqual(writes, []);
  lab.onStatus({ ...game, gpuInfo: { dispW: 512, dispH: 240 } });
  await $('labCopyNotes').onclick();
  assert.deepEqual(writes, [preview]);
  $('labRefreshNotes').onclick();
  assert.match($('labPreview').value, /512 × 240/);
  lab.onStatus({ ...game, sessionId: 3, profile: { research: { coverage: 'unknown' } } });
  assert.equal($('labResearchRam').checked, false);
  assert.doesNotMatch($('labPreview').value, /0B0000|SLES_000\.24|private/);
});

test('Research validates editor coordinates and optional RAM before enabling copy', () => {
  const { $, show } = panel();
  show('research');
  const source = $('labResearchVram');
  source.value = 'editor';
  $('labX').value = 1000;
  $('labY').value = 0;
  $('labWidth').value = 24;
  $('labHeight').value = 8;
  source.onchange();
  assert.match($('labPreview').value, /x=1000, y=0, width=24, height=8/);
  $('labWidth').value = 25;
  $('labRefreshNotes').onclick();
  assert.equal($('labPreview').value, '');
  assert.equal($('labCopyNotes').disabled, true);
  source.value = 'omit';
  source.onchange();
  assert.equal($('labCopyNotes').disabled, false);
  assert.doesNotMatch($('labPreview').value, /VRAM rectangle/);
  $('labEnd').value = '200000';
  $('labResearchRam').checked = true;
  $('labResearchRam').onchange();
  assert.equal($('labPreview').value, '');
  assert.equal($('labCopyNotes').disabled, true);
  $('labStart').value = $('labEnd').value = '1FFFFF';
  $('labRefreshNotes').onclick();
  assert.match($('labPreview').value, /0x1FFFFF to 0x1FFFFF/);
  assert.equal($('labCopyNotes').disabled, false);
});

test('Research offers manual copy on denial and ignores late responses across sessions', async () => {
  let deny;
  const { $, lab, show, status } = panel(() => new Promise((resolve, reject) => { deny = reject; }));
  let selected = 0;
  $('labPreview').focus = () => {};
  $('labPreview').select = () => selected++;
  show('research');
  const copy = $('labCopyNotes').onclick();
  deny();
  await copy;
  assert.equal(selected, 1);
  assert.match($('labCopyStatus').textContent, /Ctrl\+C/);
  const pending = $('labCopyNotes').onclick();
  lab.onStatus({ connected: false });
  assert.equal($('labPreview').value, '');
  assert.equal($('labCopyNotes').disabled, true);
  status(2);
  deny();
  await pending;
  assert.equal(selected, 1);
  assert.equal($('labCopyStatus').textContent, '');
  assert.equal($('labCopyNotes').disabled, false);
});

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
