'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const SynthSession = require('../public/synth-session');
const SynthRouting = require('../public/synth-routing');
const { createSynthBridge } = require('../synth-bridge');

const original = { mode: 4, speed: 55, warp: 65, symmetry: 5, hue: 180, trails: 74, response: 75 };
const extras = Object.fromEntries([...SynthRouting.effects.map(([k]) => k), ...SynthRouting.slots].map(k => [k, 0]));
const current = { ...original, ...extras, echo: 29, route1: 106140 };
function status(synth, synthSupported = 2) {
  const scene3d = { active: true, synth };
  return { ok: true, connected: true, streamConnected: true, synthSupported, scene3d, lua: { scene3d } };
}

test('old host, old Lua and old save states report the picture independently of controls', () => {
  const bridge = createSynthBridge({});
  assert.equal(bridge.legacy(original), true);
  for (const p of [current, { ...original, mode: 5 }, { ...original, speed: -1 }, { mode: 4 }]) {
    assert.equal(bridge.legacy(p), false);
  }
  const old = SynthSession.read(status(original, true));
  assert.equal(old.mode, 4);
  assert.equal(old.upgrade, 'host');
  assert.deepEqual([1, 2, 3, 4, 5, 6].filter(n => SynthSession.canChoose(old, n)), [1, 2, 4]);
  assert.equal(SynthSession.read(status({ ...original, mode: 3 }, true)).oldPattern, true);
  const restored = status(undefined);
  restored.scene3d.legacySynth = original;
  for (const snapshot of [restored, status(original), status(current, true)]) {
    const s = SynthSession.read(snapshot);
    assert.equal(s.mode, 4);
    assert.equal(s.full || s.basic, false);
    assert.equal(SynthSession.canChoose(s, 2), false);
  }
  assert.equal(SynthSession.read({ ...status(current), lua: null }).mode, 4);
  assert.equal(SynthSession.read({ ...status(current), scene3d: null }).mode, 4);
  assert.equal(SynthSession.read({ ...status(current), connected: false }).mode, 0);
});

// Exercise the real click handlers and workspace switch with a deferred PS1
// acknowledgement. No browser, running studio or user session is needed.
function panel() {
  const elements = new Map(), classes = new Set(), writes = [], errors = [];
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: id, value: 0, hidden: ['synthWorkspace', 'synthFxWorkspace'].includes(id),
      options: [], add(o) { this.options.push(o); }, click() { this.onclick?.(); },
      setAttribute(key, val) { this[key] = val; }, addEventListener() {}, append() {},
      closest() { return { querySelector: () => ({}) }; },
    });
    return elements.get(id);
  }
  const patterns = Array.from({ length: 6 }, (_, i) => $('pattern' + (i + 1)));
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
    app: { connected: true }, PerformanceDeck: { render() {} }, Studio: { snapshot() {} },
    performance, clearTimeout, innerWidth: 1200, cancelAnimationFrame() {}, pollStatus() {}, updateSceneLabel() {},
    syncVideoMemory() { classes.toggleMemory = window.VideoSynth.active(); },
    notify(message, type) { if (type === 'err') errors.push(message); },
    api(path, body) {
      assert.equal(path, '/api/scene3d/synth');
      return new Promise(resolve => writes.push({ body, confirm: (synth = body) => resolve({ synth }) }));
    },
  });
  window.VideoSynth.init(() => {});
  return { synth: window.VideoSynth, $, writes, classes, errors };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
test('reconnecting to a running legacy synth never opens cabin Effects or sends new controls', async () => {
  const { synth, $, writes, classes } = panel();
  synth.onStatus(status(original, true));
  assert.equal($('studioWorkspace').hidden, true);
  assert.equal($('synthFxWorkspace').hidden, false);
  assert.equal($('vsUpgrade').hidden, false);
  assert.equal(classes.toggleMemory, true);
  assert.equal($('pattern3').disabled, true);
  $('pattern2').click();
  assert.equal(writes[0].body.mode, 2);
  assert.equal(Object.keys(writes[0].body).length, 7);
  writes[0].confirm();
  await tick();
  assert.equal(synth.mode(), 2);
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
  synth.onStatus(status({ ...current, mode: 0 }), -1);
  assert.equal(synth.mode(), 6);
  assert.equal($('synthFxWorkspace').hidden, false);
  $('pattern2').click();
  writes[2].confirm(current);
  await tick();
  assert.equal(errors.length, 1);
  assert.equal(synth.mode(), 6);
  $('vsPlay').click();
  writes[3].confirm();
  await tick();
  assert.equal($('studioWorkspace').hidden, false);
  assert.equal(classes.toggleMemory, false);
  $('pattern5').click();
  writes[4].confirm();
  await tick();
  assert.equal(synth.mode(), 5);
  assert.equal(classes.toggleMemory, true);
});
