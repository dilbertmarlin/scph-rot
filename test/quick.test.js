'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const QuickEffects = require('../public/quick-effects');
const SynthRouting = require('../public/synth-routing');
const { quickMix, matchMix } = SynthRouting;

test('each synth tile stays recognizable at every strength, including after recall', () => {
  const { presets } = SynthRouting;
  for (const [index, preset] of presets.entries()) {
    assert.equal(matchMix(preset.values), index);
    for (let strength = 1; strength <= 100; strength++) {
      const values = quickMix(preset, strength);
      assert.equal(Math.max(...values), strength);
      assert.equal(matchMix(values), index);
    }
  }
  assert.equal(matchMix([0, 0, 0, 0, 0, 0]), -1);
  assert.equal(matchMix([22, 13, 7, 9, 12, 14]), -1);
});

// Exercise the actual Simple handlers and shared synth faders. The test
// controls when the game host acknowledges each rack edit.
function panel() {
  const nodes = new Map(), requests = [], undo = [], stream = [];
  function element() {
    return {
      dataset: {}, value: 0, matches: () => false, querySelector: element,
      setAttribute(key, value) { this[key] = String(value); },
      append(node) { node.parentNode = this; }, prepend(node) { node.parentNode = this; },
      replaceChildren(...children) { this.children = children; },
    };
  }
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const body = { dataset: { workspace: 'quick' }, toggleAttribute() {} };
  const window = {}, app = { circuitModules: [], ws: {readyState:1, send: cmd => stream.push(cmd)} };
  const context = vm.createContext({
    $, window, app, QuickEffects, SynthRouting, Image: class {}, WebSocket: {OPEN:1},
    document: { body, createElement: element, createTextNode: text => text },
    VideoSynth: { active: () => app.profileId === 'synth', mode: () => 4, limited: () => false, starting: () => false },
    Studio: { decoratePreset: b => b, reflectRack: rack => { app.circuitModules = rack.modules; } },
    GlitchHistory: { schedule() {} }, notify() {}, syncCircuitVisibility() {},
    api: (path, body) => new Promise(resolve => requests.push({path, body, reply(data) {
      resolve(data);
      return new Promise(done => setImmediate(done));
    }})),
  });
  for (const script of ['synth-effects', 'quick']) {
    vm.runInContext(fs.readFileSync(require.resolve('../public/' + script), 'utf8'), context);
  }
  const effects = vm.runInContext('SynthEffects', context);
  const values = () => Array.from(effects.faders, f => +f.value);
  const simple = window.QuickStudio;
  effects.init(() => undo.push(values()), simple.sync);
  simple.init();
  function connect(profileId) {
    app.profileId = profileId;
    app.currentGame = {gameKey: profileId};
    app.sessionId = (app.sessionId || 0) + 1;
    simple.onStatus({connected: true, sessionId: app.sessionId});
  }
  return { $, app, body, simple, connect, requests, stream, undo, values, grid: $('quickGrid'), level: $('quickStrength') };
}

test('game strength commits once per drag with the original value for Undo', async () => {
  const { connect, grid, level, requests, stream, $ } = panel();
  connect('scene3d');
  assert.equal(level.disabled, true);
  assert.equal($('quickAudio').hidden, true);
  grid.children[0].onclick();
  assert.equal(requests[0].path, '/api/rack/quick');
  assert.deepEqual({...requests[0].body}, {sessionId:1, gameKey:'scene3d', fx:'hsync_poly', strength:55});
  const modules = QuickEffects.change([], 'hsync_poly', 55);
  modules[0].id = 7;
  grid.children[1].matches = () => true;
  await requests[0].reply({rack:{modules}});
  assert.equal($('quickHint').textContent, QuickEffects.games[1].desc);
  grid.children[1].matches = () => false;
  grid.children[1].onpointerleave();
  assert.equal($('quickHint').textContent, QuickEffects.games[0].desc);
  assert.equal(level.disabled, false);
  assert.equal(grid.children[0]['aria-pressed'], 'true');
  for (const amount of [60, 75]) { level.value = amount; level.oninput(); }
  assert.deepEqual(stream, ['MOD 7 60 -1', 'MOD 7 75 -1']);
  level.onchange();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].path, '/api/circuit/mod/update');
  assert.deepEqual({...requests[1].body}, {sessionId:1, gameKey:'scene3d', id:7, previousValue:55, action:'set', strength:75});
  await requests[1].reply({});
  assert.equal($('quickValue').value, '75%');
});

test('switching to synth ignores a late game reply and shares the pattern selector with Advanced', async () => {
  const { $, app, body, connect, simple, grid, requests, undo, values, level } = panel();
  connect('generic');
  grid.children[0].onclick();
  connect('synth');
  await requests[0].reply({rack:{modules:QuickEffects.change([], 'hsync_poly', 55)}});
  assert.deepEqual(app.circuitModules, []);
  assert.equal($('quickAudio').hidden, false);
  assert.equal($('vsPattern').parentNode, $('quickPatternSlot'));
  grid.children[1].onclick();
  const initial = quickMix(SynthRouting.presets[1], 55);
  assert.deepEqual(values(), initial);
  for (const amount of [60, 90]) { level.value = amount; level.oninput(); }
  level.onchange();
  assert.deepEqual(undo, [[0, 0, 0, 0, 0, 0], initial]);
  body.dataset.workspace = 'studio';
  simple.sync();
  assert.equal($('vsPattern').parentNode, $('vsQuick'));
  body.dataset.workspace = 'quick';
  simple.sync();
  assert.deepEqual(values(), quickMix(SynthRouting.presets[1], 90));
  assert.equal(grid.children[1]['aria-pressed'], 'true');
  $('quickClear').onclick();
  assert.equal(level.disabled, true);
  assert.deepEqual(values(), [0, 0, 0, 0, 0, 0]);
  assert.equal(requests.length, 1);
});
