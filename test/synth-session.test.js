'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const SynthSession = require('../public/synth-session');
const SynthRouting = require('../public/synth-routing');
const { prepareTrack, diff, applyDelta } = require('../public/studio-core');

const original = { mode: 4, speed: 55, warp: 65, symmetry: 5, hue: 180, trails: 74, response: 75 };
const extras = Object.fromEntries([...SynthRouting.effects.map(([k]) => k), ...SynthRouting.slots].map(k => [k, 0]));
const current = { ...original, ...extras, echo: 29, route1: 106140 };
const spiral = { ...extras, mode: 1, speed: 50, warp: 58, symmetry: 10, hue: 146, trails: 65, response: 80 };
function status(synth = null) {
  const scene3d = { active: !synth };
  return { ok: true, connected: true, streamConnected: true, synthBuilt: true, synthSupported: 4,
    synth, scene3d, lua: { synth, scene3d } };
}
function legacy(patch, synthSupported = 4) {
  const scene3d = { active: true, [synthSupported === 4 ? 'legacySynth' : 'synth']: patch };
  return { ...status(), scene3d, lua: { scene3d }, synthSupported };
}

test('old synth-only timelines play in the new program but mixed takes fail before playback', () => {
  const start = { profile: 'scene3d', synthMode: 1, synthRoutes: [106140], rack: { modules: [] } };
  const end = { ...start, synthMode: 3 };
  const take = { gameKey: 'scene3d', start, events: [
    { type: 'state', data: diff(start, end) }, { type: 'state', data: [{ ...end, synthMode: 4 }] },
  ] };
  const prepared = prepareTrack(take);
  assert.equal(prepared.gameKey, 'synth');
  assert.equal(prepared.start.profile, 'synth');
  assert.equal(take.gameKey, 'scene3d');
  assert.equal(take.start.profile, 'scene3d');
  const replay = prepared.events.reduce((state, event) => applyDelta(state, event.data), prepared.start);
  assert.equal(replay.profile, 'synth');
  assert.equal(replay.synthMode, 4);
  assert.deepEqual(replay.synthRoutes, start.synthRoutes);
  assert.throws(() => prepareTrack({ ...take, start: { ...start, synthMode: 0 } }), /mixes/);
  assert.throws(() => prepareTrack({ ...take, start: { ...start, synthRoutes: undefined } }), /retired/);
  for (const event of [{ type: 'state', data: { synthMode: [0] } }, { type: 'blast' }]) {
    assert.throws(() => prepareTrack({ ...take, events: [...take.events, event] }), /mixes/);
  }
});

test('only the standalone program has writable synth controls', () => {
  assert.equal(SynthSession.read(legacy({ ...original, mode: 3 })).oldPattern, true);
  assert.equal(SynthSession.read(legacy({ ...current, mode: 3 })).oldPattern, false);
  for (const snapshot of [legacy(original), legacy(current), legacy(original, true), legacy(current, 2)]) {
    const s = SynthSession.read(snapshot);
    assert.equal(s.mode, 4);
    assert.equal(s.upgrade, snapshot.synthSupported === 4 ? 'legacy' : 'host');
    assert.equal(s.full, false);
    assert.equal(SynthSession.canChoose(s, 2), false);
  }
  const session = SynthSession.read(status(current));
  assert.equal(session.full, true);
  assert.equal(SynthSession.canChoose(session, 0), false);
  assert.equal(SynthSession.read(status()).full, false);
  assert.equal(SynthSession.read(status()).upgrade, '');
  assert.equal(SynthSession.read({ ...status(current), lua: null }).full, true);
  assert.equal(SynthSession.read({ ...status(current), synth: null }).full, true);
  assert.equal(SynthSession.read({ ...status(current), connected: false }).mode, 0);
});

// Exercise the real click handlers and workspace switch with a deferred PS1
// acknowledgement. No browser, running studio or user session is needed.
function panel(initial = status(), approve = false) {
  const elements = new Map(), classes = new Set(), writes = [], errors = [];
  const calls = [];
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: id, value: 0, hidden: ['synthWorkspace', 'synthFxWorkspace'].includes(id),
      options: [], add(o) { this.options.push(o); }, click() { if (!this.disabled) return this.onclick?.(); },
      setAttribute(key, val) { this[key] = val; }, addEventListener(key, fn) { this['on' + key] = fn; }, append() {},
      closest() { return { querySelector: () => ({}) }; },
    });
    return elements.get(id);
  }
  for (const key of ['speed','warp','symmetry','hue','trails','response']) {
    $('vs' + key[0].toUpperCase() + key.slice(1)).value = spiral[key];
  }
  const patterns = Array.from({ length: 11 }, (_, i) => $('pattern' + (i + 1)));
  const window = {};
  const document = {
    querySelectorAll: () => patterns,
    body: { classList: { contains: k => classes.has(k), toggle: (k, v) => v ? classes.add(k) : classes.delete(k) } },
  };
  let routes = SynthRouting.slots.map(() => 0);
  const SynthEffects = {
    faders: SynthRouting.effects.map(([k]) => $(k)), init() {}, show() {}, lights() {},
    setRoutes: list => { routes = list; }, routes: () => routes,
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/synth.js'), 'utf8'), {
    window, document, $, SynthSession, SynthRouting, SynthEffects, Option: class {},
    app: { connected: initial.connected }, PerformanceDeck: { render() {} },
    Studio: { snapshot() {}, show() {}, stopAutomation() { calls.push('stopAutomation'); } },
    confirm() { calls.push('confirm'); return approve; }, setTimeout: () => 1,
    performance, clearTimeout, innerWidth: 1200, cancelAnimationFrame() {}, pollStatus() {}, updateSceneLabel() {},
    syncVideoMemory() { classes.toggleMemory = window.VideoSynth.active(); },
    notify(message, type) { if (type === 'err') errors.push(message); },
    api(path, body) {
      calls.push(path);
      if (path === '/api/status') return Promise.resolve(initial);
      if (path === '/api/emulator/launch-synth') return Promise.resolve({ ok: true });
      assert.equal(path, '/api/synth');
      return new Promise(resolve => writes.push({ body, confirm: (synth = body) => resolve({ synth }) }));
    },
  });
  window.VideoSynth.init(() => {});
  return { synth: window.VideoSynth, $, writes, classes, errors, calls };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('the title screen boots Video Synth without a 3D executable or a mode switch', async () => {
  const { synth, $, writes, calls, classes } = panel({ ok: true, connected: false, scene3dBuilt: false,
    synthBuilt: true, synthSupported: 4 });
  $('startSynth').click();
  await tick();
  assert.deepEqual(calls, ['/api/status', 'stopAutomation', '/api/emulator/launch-synth']);
  assert.equal(synth.starting(), true);
  synth.onStatus(status(spiral));
  assert.equal(synth.mode(), 1);
  assert.equal(synth.starting(), false);
  assert.equal($('vsPlay').hidden, true);
  assert.equal(classes.toggleMemory, true);
  assert.equal(writes.length, 0);
});

test('replacing the cabin requires confirmation and queued edits wait for the new program', async () => {
  const declined = panel();
  await declined.$('vsPlay').click();
  assert.deepEqual(declined.calls, ['/api/status', 'confirm']);
  const { synth, $, writes, calls } = panel(status(), true);
  synth.onStatus({ ...status(), sessionId: 1 });
  $('pattern3').click();
  await $('vsPlay').click();
  assert.deepEqual(calls, ['/api/status', 'confirm', 'stopAutomation', '/api/emulator/launch-synth']);
  synth.onStatus({ ...status(), sessionId: 1 });
  $('pattern4').click();
  assert.equal(writes.length, 0);
  synth.onStatus({ ...status(spiral), sessionId: 2 });
  assert.equal(writes[0].body.mode, 4);
  writes[0].confirm();
  await tick();
  assert.equal(synth.mode(), 4);
});

test('an old synth acknowledgement cannot switch a restarted session away from the cabin', async () => {
  const { synth, $, writes } = panel();
  synth.onStatus({ ...status(current), sessionId: 1 });
  $('pattern3').click();
  $('pattern5').click();
  synth.onStatus({ ...status(), sessionId: 2 });
  writes[0].confirm();
  await tick();
  assert.equal(synth.mode(), 0);
  assert.equal(writes.length, 1);
  assert.equal($('studioWorkspace').hidden, false);
  assert.equal($('echo').value, 0);
});

test('Studio captures program-specific controls for scenes, macros and timelines', () => {
  const { synth, $ } = panel();
  const app = { profileId: 'synth', cam: { x: 123 }, extAudio: { bands: {} } };
  const range = (id, group) => Object.assign($(id), { id, closest: selector => selector.includes(group) });
  const ranges = [range('vsSpeed', '#vsSliders'), range('vsEcho', '#vsFxSliders'),
    range('audioVol', '#extAudioBox'), range('s3dTint', '#scene3dBar')];
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/studio.js'), 'utf8'), {
    window, document: { querySelectorAll: () => ranges }, $, app, structuredClone,
    Studio: { start() {} }, VideoSynth: synth, StudioCore: require('../public/studio-core'),
    SynthEffects: { routes: () => [current.route1] },
  });
  synth.onStatus(status(current));
  const standalone = window.Studio.snapshot();
  assert.deepEqual(Object.keys(standalone.values), ['vsSpeed', 'vsEcho', 'audioVol']);
  assert.equal(standalone.synthMode, current.mode);
  assert.equal(standalone.cam, undefined);
  assert.equal(standalone.synthRoutes[0], current.route1);
  app.profileId = 'scene3d';
  synth.onStatus(status());
  const cabin = window.Studio.snapshot();
  assert.deepEqual(Object.keys(cabin.values), ['audioVol', 's3dTint']);
  assert.equal(cabin.cam.x, 123);
  assert.equal(cabin.synthRoutes, undefined);
});

test('the workspace switch hides Studio tools and restores the correct Effects panel', () => {
  const { synth, $ } = panel();
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const sections = [...html.matchAll(/<section [^>]*id="(\w+Workspace)"/g)].map(([, id]) => id);
  const buttons = key => [...html.matchAll(new RegExp('<button data-' + key + '="(\\w+)"', 'g'))]
    .map(([, name]) => Object.assign($(key + name), { dataset: { [key]: name } }));
  const work = buttons('workspace'), tools = buttons('tool');
  const events = [], window = {};
  const document = {
    body: { dataset: {} },
    querySelector: () => ({ classList: { contains: () => false } }),
    querySelectorAll: selector => ({
      '.side-workspace > section': sections.map($),
      'button[data-workspace]': work,
    }[selector] || []),
  };
  for (const id of sections) $(id).id = id;
  $('studioTools').querySelectorAll = () => tools;
  // Exercise the navigation and the real synth panel without starting the host.
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/studio.js'), 'utf8'), {
    window, document, $, structuredClone, innerWidth: 1280, app: { connected: false },
    Studio: { start() {} }, VideoSynth: synth, StudioCore: require('../public/studio-core'),
    PerformanceDeck: { open: () => events.push('open deck'), leave: () => events.push('leave deck') },
    LabStudio: { open: () => events.push('open lab'), close: () => events.push('close lab') },
  });
  function visit(workspace, tool, visible) {
    window.Studio.show(workspace, tool);
    assert.deepEqual(sections.filter(id => !$(id).hidden), [visible + 'Workspace']);
    assert.equal($('studioTools').hidden, workspace !== 'studio');
    assert.deepEqual(work.filter(b => b['aria-pressed']).map(b => b.dataset.workspace), [workspace]);
    if (tool) assert.equal(tools.find(b => b['aria-pressed']).dataset.tool, tool);
  }
  visit('studio', 'synth', 'synth');
  visit('performance', undefined, 'performance');
  synth.onStatus(status(current));
  assert.equal($('synthFxWorkspace').hidden, true);
  visit('lab', undefined, 'lab');
  visit('studio', undefined, 'synth');
  visit('studio', 'main', 'synthFx');
  synth.onStatus(status());
  assert.deepEqual(sections.filter(id => !$(id).hidden), ['studioWorkspace']);
  assert.deepEqual(events, ['open deck', 'leave deck', 'open lab', 'close lab']);
});

test('reconnecting to a running legacy synth never opens cabin Effects or sends new controls', () => {
  const { synth, $, writes, classes } = panel();
  synth.onStatus(legacy(current));
  assert.equal($('studioWorkspace').hidden, true);
  assert.equal($('synthFxWorkspace').hidden, false);
  assert.equal($('vsUpgrade').hidden, false);
  assert.equal(classes.toggleMemory, true);
  assert.equal($('pattern3').disabled, true);
  $('pattern2').click();
  assert.equal(writes.length, 0);
  assert.equal(synth.mode(), 4);
});

test('live pattern changes keep FX and routes, last click wins, stale polls and refused writes cannot change the mode', async () => {
  const { synth, $, writes, classes, errors } = panel();
  synth.onStatus(status(current));
  $('pattern1').click();
  $('pattern3').click();
  $('pattern6').click();
  assert.equal(writes.length, 1);
  writes[0].confirm();
  await tick();
  assert.equal(writes[1].body.mode, 6);
  assert.equal(writes[1].body.echo, current.echo);
  assert.equal(writes[1].body.route1, current.route1);
  writes[1].confirm();
  await tick();
  synth.onStatus(status(), -1);
  assert.equal(synth.mode(), 6);
  assert.equal($('synthFxWorkspace').hidden, false);
  $('pattern2').click();
  writes[2].confirm(current);
  await tick();
  assert.equal(errors.length, 1);
  assert.equal(synth.mode(), 6);
  assert.equal($('studioWorkspace').hidden, true);
  $('pattern5').click();
  writes[3].confirm();
  await tick();
  assert.equal(synth.mode(), 5);
  assert.equal(classes.toggleMemory, true);
});

test('Stop All and Reset to Clean keep the native pattern and cancel stale edits', async () => {
  for (const id of ['btnStopAll', 'btnResetClean']) {
    const { synth, $, writes, classes } = panel();
    synth.onStatus(status(current));
    $('pattern2').click();
    $(id).click();
    synth.restore(0);
    assert.equal(synth.mode(), 4);
    assert.equal($('studioWorkspace').hidden, true);
    synth.onStatus(status({ ...current, ...extras }));
    writes[0].confirm();
    await tick();
    assert.equal(synth.mode(), 4);
    assert.equal($('echo').value, 0);
    assert.equal(classes.toggleMemory, true);
    assert.equal(writes.length, 1);
  }
});
