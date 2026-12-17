'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isChaos, change } = require('../public/chaos-effects');
const { games } = require('../public/quick-effects');
const { lookup } = require('../public/gpu-effects');
const { PROFILES } = require('../profiles');
const { normalizeRack } = require('../rack');

const roll = { mode: 'video', intensity: 100, seed: 42 };
const hybrid = { ...roll, mode: 'hybrid' };
const video = m => lookup(m.fx).family === 'video';
const ids = modules => modules.map(m => m.fx);

test('Chaos seeds reproduce an ordered mix and identical rolls do not spend Undo', () => {
  const options = { ...hybrid, intensity: 50 };
  const first = change([], options);
  assert.deepEqual(ids(first), ['gt2_fault', 'gt2_mosh', 'gt2_chrome', 'shatter']);
  assert.deepEqual(change([], options), first);
  assert.notDeepEqual(change([], { ...options, seed: 43 }), first);
  const { modules } = normalizeRack({ modules: first }, 'generic');
  assert.equal(change(modules, options), modules);
  assert.deepEqual(ids(change([], roll)), ['gt2_fault', 'gt2_fold', 'gt2_mosh', 'gt2_slip', 'gt2_chrome']);
  const low = change([], { ...roll, intensity: 1 });
  const high = change([], roll);
  for (const param of ['strength', 'speed', 'spread']) {
    assert.ok(Math.min(...high.map(m => m[param])) > Math.max(...low.map(m => m[param])));
  }
});

test('Chaos uses only studio video passes and the six Quick GPU pads, with rack-safe settings', () => {
  const seen = new Set();
  for (const mode of ['video', 'hybrid']) {
    for (let intensity = 1; intensity <= 100; intensity++) {
      const seed = intensity === 100 ? 0xffffffff : intensity - 1;
      const mix = change([], { mode, intensity, seed });
      assert.equal(new Set(ids(mix)).size, mix.length);
      const pictures = mix.filter(video);
      assert.equal(pictures.length, Math.ceil(intensity / 25) + 1);
      assert.equal(mix.length - pictures.length, mode === 'video' ? 0 : intensity <= 60 ? 1 : 2);
      for (const m of mix) {
        assert.ok(isChaos(m) && m.enabled && m.kind === 'gpu');
        const preset = video(m) ? PROFILES.generic.presets.find(p => p.id === m.fx) : games.find(e => e.fx === m.fx);
        assert.equal(m.label, 'Chaos: ' + preset.name);
        seen.add(m.fx);
      }
      for (const profile of ['generic', 'scene3d']) assert.deepEqual(normalizeRack({ modules: mix }, profile).modules, mix);
    }
  }
  assert.equal(seen.size, 11);
});

test('locks keep positions and edited settings across modes without touching unrelated slots', () => {
  const mix = change([], hybrid);
  const custom = { ...mix[1], id: 15, strength: 33, speed: 0, spread: 19, enabled: false };
  const ordinary = { ...mix[5], id: 17, skipHud: true };
  const rack = [mix[0], { kind: 'wave' }, custom, { kind: 'gpu', fx: 'gt2_car' }, ordinary, mix[4]];
  const snapshot = structuredClone(rack);
  const locks = Object.freeze([ordinary.fx, custom.fx]);
  const next = change(rack, { ...roll, locks });
  assert.deepEqual(rack, snapshot);
  for (const i of [1, 2, 3, 4]) assert.equal(next[i], rack[i]);
  assert.deepEqual(next.filter(isChaos).filter(m => !video(m)), [ordinary]);
  assert.equal(new Set(ids(next.filter(isChaos))).size, 6);
  const stacked = change([...next, { ...custom, id: 18 }], { ...roll, locks });
  assert.deepEqual(stacked, next);
  assert.equal(change(mix, { ...hybrid, seed: 0, locks: ids(mix) }), mix);
});

test('clear only removes exact Chaos slots, including locks and duplicates', () => {
  const mix = change([], roll);
  const manual = [
    { ...mix[0], label: 'Frame Rift' },
    { ...mix[0], label: mix[1].label },
    { ...mix[0], kind: 'vram' },
    { ...mix[0], fx: 'gt2_car' },
    { ...mix[0], fx: 'constructor', label: 'Chaos: undefined' },
    { kind: 'gpu', fx: 'vortex', label: 'Quick: Twist' },
  ];
  const clear = { mode: 'clear', locks: ids(mix) };
  assert.equal(change(manual, clear), manual);
  assert.deepEqual(change([...mix, ...manual, ...mix], clear), manual);
});

test('locked bypasses stay off without producing a silent video mix', () => {
  const off = change([], roll).map(m => ({ ...m, enabled: false }));
  const pair = off.slice(0, 2);
  const next = change(pair, { ...roll, intensity: 1, locks: ids(pair) });
  assert.deepEqual(next.slice(0, 2), pair);
  assert.equal(next.filter(m => m.enabled && video(m)).length, 1);
  assert.throws(() => change(off, { ...roll, locks: ids(off) }), { status: 409 });
});

test('Chaos respects the GPU budget, reserving a video pass before an optional GPU bend', () => {
  const full = Array.from({ length: 16 }, (_, id) => ({ kind: 'gpu', fx: 'vortex', id }));
  assert.throws(() => change(full, hybrid), { status: 409 });
  assert.equal(change(full, { mode: 'clear' }), full);
  const one = change([...full.slice(1), { kind: 'spu' }], hybrid).filter(isChaos);
  assert.equal(one.length, 1);
  assert.ok(video(one[0]));
  const two = change([...full.slice(2), ...one], hybrid).filter(isChaos);
  assert.equal(two.length, 2);
  assert.equal(two.filter(video).length, 1);
  const locked = two.find(m => !video(m));
  assert.throws(() => change([...full.slice(1), locked], { ...roll, locks: [locked.fx] }), { status: 409 });
});

test('reject bad modes, noninteger parameters, forged locks and stale rack state', () => {
  for (const invalid of [
    ...['', 'constructor', ['hybrid'], undefined].map(mode => ({ mode })),
    ...[null, '0', -1, 0x100000000, NaN, 0.5].map(seed => ({ seed })),
    ...[0, 101, 0.2, '70', Infinity, undefined].map(intensity => ({ intensity })),
    ...[null, 'vortex', ['gt2_car'], ['gt2_mosh', 'gt2_mosh'], [['vortex']], ['toString']].map(locks => ({ locks })),
  ]) assert.throws(() => change([], { ...roll, ...invalid }), { status: 400 });
  const quick = { kind: 'gpu', fx: 'vortex', label: 'Quick: Twist' };
  assert.throws(() => change([quick], { ...roll, locks: ['vortex'] }), { status: 409 });
});
