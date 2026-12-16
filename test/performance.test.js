'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const StudioCore = require('../public/studio-core');
const { PROFILES } = require('../profiles');

// Small event-driven stand-ins for the browser controls. No MIDI permission
// or physical device is needed to exercise the production event handlers.
class Control extends EventTarget {
  value = '';
  children = [];
  fields = new Map();
  classList = { add() {}, remove() {} };
  get options() { return this.children; }
  get selectedOptions() { return this.options.filter(o => o.value === this.value); }
  get childElementCount() { return this.children.length; }
  append(...items) { for (const item of items) { item.parentNode = this; this.children.push(item); } }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  add(option) { if (!this.children.length) this.value = option.value; this.append(option); }
  setAttribute(k, v) { this[k] = v; }
  animate() {}
  querySelector(name) {
    if (!this.fields.has(name)) this.fields.set(name, new Control());
    return this.fields.get(name);
  }
  fire(type, details) { this.dispatchEvent(Object.assign(new Event(type), details)); }
}

function setup(profileId = 'scene3d', assignments) {
  const window = {}, fields = new Map(), frames = new Map(), calls = [], storage = new Map();
  if (assignments) storage.set('scph-rot.performance.v1.' + profileId, JSON.stringify({ assignments }));
  const make = () => new Control();
  const $ = id => fields.get(id);
  const device = Object.assign(make(), { state: 'connected', id: '1', name: 'Controller' });
  const midi = Object.assign(make(), { inputs: new Map([[device.id, device]]) });
  const panel = make();
  fields.set('performanceWorkspace', panel);
  for (const id of ['vsStack', 'vsWarp', 'chkStackPresets']) fields.set(id, make());
  const buttons = [], pages = [];
  Object.defineProperty(panel, 'innerHTML', { set(html) {
    for (const [, id] of html.matchAll(/id="(\w+)"/g)) fields.set(id, make());
    for (const [, deck] of html.matchAll(/data-deck="(\w+)"/g)) buttons.push(Object.assign(make(), { dataset: { deck } }));
    for (const [, deckPage] of html.matchAll(/data-deck-page="(\w+)"/g)) pages.push({ dataset: { deckPage } });
  } });
  panel.querySelectorAll = selector => selector === '[data-deck]' ? buttons : pages;
  const app = { connected: true, profileId };
  const state = { rack: { modules: [] }, values: { s3dTint: 4, vsWarp: 31 }, synthMode: 0 };
  const pad = { id: 'tint', name: 'Tint' };
  const Studio = {
    pinList: () => [pad], snapshot: () => structuredClone(state),
    ranges: mode => mode ? { vsWarp: [0, 100, 'Warp'] } : { s3dTint: [0, 100, 'Tint'] },
    apply(s, opts) { calls.push({ s, opts }); }, show(...args) { calls.push(args); },
  };
  let index = 0;
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/performance.js'), 'utf8'), {
    window, app, StudioCore, Studio, performance, structuredClone, notify: () => {},
    document: { createElement: make, getElementById: $, querySelector: () => null },
    VideoSynth: { active: () => !!state.synthMode }, SynthRouting: { presets: [pad] },
    SynthEffects: { preview: make }, Previews: { preset: make }, runInstantPreset: id => calls.push(id),
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
    requestAnimationFrame(cb) { frames.set(++index, cb); return index; },
    cancelAnimationFrame(id) { frames.delete(id); },
    localStorage: { getItem: key => storage.get(key), setItem: (key, val) => storage.set(key, val) },
    navigator: { requestMIDIAccess: async () => midi },
  });
  const deck = window.PerformanceDeck;
  deck.init();
  deck.open();
  return { deck, $, state, pages, calls, storage, midi, device,
    async tick() { for (const [id, fn] of frames) { frames.delete(id); await fn(); } } };
}

test('Total Wreck fills Live and Evolution with the same eight geometry controls', () => {
  const { deck, $, state } = setup('gt2');
  const { presets } = PROFILES.gt2;
  const combo = presets.find(p => p.id === 'gt2_quake');
  state.rack.modules = combo.action.bends.map(b => ({
    kind: 'gpu', ...b, label: combo.name + ' · ' + presets.find(p => p.id === b.fx).name,
  }));
  deck.sync();
  const fields = ['strength', 'speed'];
  assert.deepEqual(StudioCore.controls(state, {}).map(c => c.path),
    state.rack.modules.flatMap((_, i) => fields.map(field => ['rack', 'modules', i, field])));
  const rows = $('deckMacros').children;
  assert.equal(rows.length, 8);
  rows.forEach((row, i) => {
    const layer = state.rack.modules[Math.floor(i / 2)];
    const field = fields[i % 2];
    assert.equal(row.querySelector('input').value, layer[field]);
    const label = row.querySelector('select').selectedOptions[0].text;
    const effect = presets.find(p => p.id === layer.fx);
    assert.ok(label.toLowerCase().startsWith('↻ ' + field + ' · ' + effect.name.toLowerCase()), label);
  });
});

test('saved native spread stays offline while duplicate speed assignments keep their identity', () => {
  const key = field => JSON.stringify(['modules', 'gpu', 'gt2_car', null, null, null, null, null, null, field]);
  const assignments = [
    { key: key('spread') + '#1', label: 'Body · spread' },
    { key: key('speed') + '#2', label: 'Body · speed (2)' },
  ];
  const { deck, $, state } = setup('gt2', assignments);
  state.rack.modules = [42, 63].map(speed => ({ kind: 'gpu', fx: 'gt2_car', strength: 70, speed, spread: 100 }));
  deck.sync();
  const [offline, active] = $('deckMacros').children;
  assert.equal(offline.querySelector('input').disabled, true);
  assert.equal(offline.querySelector('select').selectedOptions[0].text, 'Offline · Body · spread');
  assert.equal(active.querySelector('input').value, 63);
  assert.equal(active.querySelector('select').value, assignments[1].key);
});

test('bypassing a duplicate keeps named speeds stable while Auto and Evolution follow active layers', async () => {
  const key = JSON.stringify(['modules', 'gpu', 'gt2_car', null, null, null, null, null, null, 'speed']);
  const assignments = [null, null, { key: key + '#1', label: 'Body · speed' },
    { key: key + '#2', label: 'Body · speed (2)' }];
  const { deck, $, state, calls, tick } = setup('gt2', assignments);
  state.rack.modules = [42, 63].map((speed, i) => ({
    id: i + 1, kind: 'gpu', fx: 'gt2_car', label: 'Body', strength: 70 + i, speed,
  }));
  deck.sync();
  const rows = $('deckMacros').children;
  const [autoStrength, autoSpeed, first, second] = rows.map(row => row.querySelector('input'));
  const edit = (input, value) => { input.value = value; input.fire('input'); };
  assert.deepEqual([first.value, second.value], [42, 63]);
  edit(first, 90);
  state.rack.modules[0].enabled = false;
  deck.sync();
  await tick();
  assert.equal(calls.length, 0, 'discard the queued edit when its layer is bypassed');
  assert.equal(first.disabled, true);
  assert.equal(rows[2].querySelector('select').selectedOptions[0].text, 'Offline · Body · speed');
  assert.equal(second.disabled, false);
  assert.equal(second.value, 63);
  assert.deepEqual([autoStrength.value, autoSpeed.value], [71, 63]);
  assert.deepEqual(rows[0].querySelector('select').options.map(o => o.text),
    ['↻ Strength (2) · Body', 'Body · strength (2)', 'Body · speed (2)', 'Tint']);
  assert.deepEqual(StudioCore.controls(state, {}).map(c => c.path),
    [['rack', 'modules', 1, 'strength'], ['rack', 'modules', 1, 'speed']]);

  edit(second, 81);
  await tick();
  state.rack = calls.pop().s.rack;
  assert.deepEqual(state.rack.modules.map(m => m.speed), [42, 81]);
  state.rack.modules[0].enabled = true;
  state.rack.modules.forEach(m => { m.id += 10; });
  deck.sync();
  assert.equal(first.disabled, false);
  assert.deepEqual([first.value, second.value], [42, 81]);
  edit(first, 90);
  await tick();
  assert.deepEqual(calls.pop().s.rack.modules.map(m => m.speed), [90, 81]);
});

test('Performance remembers its own page and lets one scene play before the second is captured', async () => {
  const { deck, $, pages, state, calls, tick } = setup();
  const visible = () => pages.filter(page => !page.hidden).map(page => page.dataset.deckPage);
  assert.deepEqual(visible(), ['live']);
  deck.open('mix');
  $('deckScenes').onclick();
  assert.deepEqual(calls.pop(), ['studio', 'scenes']);
  deck.leave();
  deck.open();
  assert.deepEqual(visible(), ['mix']);
  await deck.capture('B', () => ({ start: state, name: 'Saved B' }));
  assert.equal($('deckMorph').disabled, true);
  $('deckPlayB').onclick();
  await tick();
  assert.equal(calls.pop().s.values.s3dTint, 4);
  state.values.s3dTint = 80;
  await deck.capture('A', () => ({ start: state, name: 'Saved A' }));
  deck.open('live');
  assert.equal($('deckFader').parentNode, $('deckLiveMix'));
  $('deckMorph').value = 50;
  $('deckMorph').fire('input');
  await tick();
  assert.equal(calls.pop().s.values.s3dTint, 42);
  deck.clear();
  assert.equal($('deckLiveMix').hidden, true);
});

test('clearing or replacing a mix invalidates earlier captures and pending blends', async () => {
  const { deck, $, state, calls, tick } = setup();
  deck.open('mix');
  let finish;
  const delayed = () => new Promise(resolve => { finish = resolve; });
  const first = deck.capture('A', delayed);
  await deck.capture('A', () => ({ start: state, name: 'New A' }));
  finish({ start: state, name: 'Old A' });
  await first;
  assert.equal($('deckNameA').textContent, 'New A');
  const second = deck.capture('B', delayed);
  $('deckPlayA').onclick();
  $('deckClearMix').onclick();
  finish({ start: state, name: 'Late B' });
  await second;
  await tick();
  assert.equal(calls.length, 0);
  assert.equal($('deckNameA').textContent, 'Empty');
  assert.equal($('deckNameB').textContent, 'Empty');
  assert.equal($('deckClearMix').disabled, true);
});

test('coalesced macros do not leak into synth mode, whose picture controls precede rack effects', async () => {
  const { deck, $, state, calls, tick } = setup();
  const first = $('deckMacros').children[0].querySelector('input');
  first.value = 77;
  first.fire('input');
  state.synthMode = 4;
  state.rack.modules.push({ kind: 'gpu', fx: 'spike', strength: 70 });
  deck.render();
  await tick();
  assert.equal(calls.length, 0);
  assert.equal(first['aria-label'], 'Macro 1 · Warp');
  $('vsWarp').value = 69;
  deck.syncSynth();
  assert.equal(first.value, 69);
  assert.equal(calls.length, 0);
  for (const n of [41, 56, 90]) { first.value = n; first.fire('input'); }
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].s.values.vsWarp, 90);
  assert.equal(calls[0].opts.history, true);
  first.value = 37;
  first.fire('input');
  deck.cancelInput();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.valid(), false);
});

test('MIDI Learn cancels on exit and unplug, CC pads only fire once per rising edge', async () => {
  const { deck, $, calls, storage, midi, device } = setup();
  const play = value => device.fire('midimessage', { data: [176, 17, value] });
  deck.open('midi');
  $('deckMidi').fire('click');
  await new Promise(resolve => setImmediate(resolve));
  $('deckTarget').value = 'pad/tint';
  $('deckLearn').fire('click');
  deck.leave();
  play(100);
  assert.equal(storage.size, 0);
  deck.open('midi');
  $('deckLearn').fire('click');
  device.state = 'disconnected';
  midi.fire('statechange');
  assert.equal($('deckLearn').textContent, 'Learn');
  assert.equal($('deckLearn').disabled, true);
  device.state = 'connected';
  midi.fire('statechange');
  $('deckLearn').fire('click');
  play(0);
  assert.equal($('deckBindings').childElementCount, 1);
  deck.open('live');
  play(80);
  midi.fire('statechange');
  play(127);
  play(1);
  play(64);
  assert.deepEqual(calls, ['tint', 'tint']);
});
