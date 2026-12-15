'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PROFILES, resolveProfile, profileResearch, buildDynamicVramTargets } = require('../profiles');
const { create, effects, nativeEffects, pageAvailable, textureWord } = require('../public/gt2-signal');
const { validateGpuEffect, normalizeRack, createRackController } = require('../rack');

test('GT2 recognizes both North American research discs', () => {
  for (const discSerial of ['SCUS_944.55', 'SCUS_944.88']) {
    assert.equal(resolveProfile({ discSerial }), PROFILES.gt2);
    assert.deepEqual(profileResearch('gt2', discSerial), {
      serial: discSerial, title: 'Gran Turismo 2 (PS1)', coverage: 'mapped',
    });
  }
  for (const discSerial of ['', 'SCUS_944.56', 'SLUS_944.55']) {
    assert.equal(resolveProfile({ discSerial, isoPath: 'Gran Turismo 2.cue' }), PROFILES.generic);
  }
});

test('GT2 keeps live GPU regions alongside two independent manual inspection banks', () => {
  const gpu = {
    framebuffers: [{ x: 0, y: 0, width: 320, height: 224 }, { x: 0, y: 256, width: 320, height: 224 }],
    textures: { x: 448, y: 0, width: 256, height: 256 },
    cluts: { x: 320, y: 0, width: 128, height: 32 },
  };
  const targets = buildDynamicVramTargets(PROFILES.gt2, gpu);
  const banks = targets.filter(t => t.id.startsWith('gt2_'));
  assert.deepEqual(banks.map(t => t.rect), [
    { x: 512, y: 256, width: 64, height: 224 },
    { x: 576, y: 256, width: 64, height: 224 },
  ]);
  assert.deepEqual(targets.filter(t => !banks.includes(t)), buildDynamicVramTargets(PROFILES.generic, gpu));
  assert.deepEqual(PROFILES.gt2.ramTargets, PROFILES.generic.ramTargets);
  banks[0].rect.x = 0;
  assert.equal(buildDynamicVramTargets(PROFILES.gt2, null).find(t => t.id === 'gt2_bank_a').rect.x, 512);
});

test('GT2 native geometry leads the profile and all presets round-trip through the rack in order', () => {
  assert.deepEqual(nativeEffects, ['gt2_car', 'gt2_wheels', 'gt2_road', 'gt2_scenery', 'gt2_camera', 'gt2_lens']);
  const first = PROFILES.gt2.presets.slice(0, 7);
  assert.deepEqual(first.map(p => p.id), [...nativeEffects, 'gt2_quake']);
  assert.deepEqual(first.map(p => p.name), [
    'Accordion Body', 'Wheel Bloom', 'Fault Line', 'Skyline Melt', 'Crane Drop', 'Fisheye', 'Total Wreck',
  ]);
  const singles = PROFILES.gt2.presets.filter(p => p.action.type === 'circuit_gpu');
  assert.deepEqual(singles.map(p => p.id), [...nativeEffects, ...effects]);
  for (const { id, action } of singles) assert.equal(action.fx, id);
  const combos = PROFILES.gt2.presets.filter(p => p.action.type === 'circuit_gpu_combo');
  assert.deepEqual(combos.map(p => p.action.bends.map(b => b.fx)), [
    ['gt2_car', 'gt2_wheels', 'gt2_road', 'gt2_scenery'],
    ['gt2_fault', 'gt2_slip', 'gt2_chrome'],
    ['gt2_fold', 'gt2_mosh', 'gt2_slip'],
  ]);
  for (const { action } of [...singles, ...combos]) {
    const modules = (action.bends || [action]).map(({ fx, strength, speed, spread }) =>
      ({ kind: 'gpu', fx, strength, speed, spread, enabled: true, skipHud: false, skipLowTx: false }));
    assert.deepEqual(normalizeRack({ modules }, 'gt2').modules, modules);
  }
});

test('GT2 native and studio layers have matching Lua registrations', () => {
  const lua = fs.readFileSync(path.join(__dirname, '..', 'lua', 'glitch_bridge.lua'), 'utf8');
  for (const { id, name, action } of PROFILES.gt2.presets) {
    if (action.type === 'circuit_gpu') assert.ok(lua.includes(`${id} = 'GT2: ${name}'`), id);
  }
});

test('GT2 native geometry never runs on the host video copy, even in a mixed rack', () => {
  const native = nativeEffects.map(fx => ({ kind: 'gpu', fx }));
  const studio = { kind: 'gpu', fx: 'gt2_chrome' };
  const pixels = Buffer.from(Array.from({length: 32 * 24 * 2}, (_, i) => (i * 23) & 255));
  function render(modules) {
    const signal = create();
    signal.sync(normalizeRack({ modules }, 'gt2').modules);
    const frame = { width: 32, height: 24, bpp: 0, pixels: Buffer.from(pixels), frameNum: 1 };
    signal.process(frame);
    return frame.pixels;
  }
  assert.deepEqual(render(native), pixels);
  const expected = render([studio]);
  assert.notDeepEqual(expected, pixels);
  assert.deepEqual(render([native[0], studio, ...native.slice(1)]), expected);
});

test('non-GT2 sessions reject GT2 direct edits, recipes and automation before contacting the bridge', async () => {
  const studio = createRackController({ engine: { activeProfile: PROFILES.generic },
    pcsxLua() { assert.fail('A mismatched rack reached the bridge'); } });
  const ordinary = { kind: 'gpu', fx: 'vortex' };
  for (const fx of [...nativeEffects, ...effects]) {
    assert.equal(validateGpuEffect(fx, 'gt2'), fx);
    assert.throws(() => validateGpuEffect(fx, 'generic'), { status: 409 });
    const rack = { modules: [ordinary, { kind: 'gpu', fx, enabled: false }] };
    assert.throws(() => normalizeRack(rack, 'tomb_raider_1'), { status: 409 });
    await assert.rejects(studio.apply({ rack }), { status: 409 });
    await assert.rejects(studio.controls(rack), { status: 409 });
  }
  assert.throws(() => validateGpuEffect(['gt2_car'], 'generic'), { status: 400 });
  assert.throws(() => validateGpuEffect('gt2_quake', 'gt2'), { status: 400 });
  assert.equal(validateGpuEffect('vortex', 'generic'), 'vortex');
  assert.throws(() => normalizeRack({ modules: [{ kind: 'gpu', fx: 'gt2_unknown' }] }, 'gt2'), { status: 400 });
  assert.equal(normalizeRack({ modules: [ordinary] }, 'gt2').modules[0].fx, 'vortex');
});

test('native GT2 stamps require a 320 × 240 15-bit feed and a matching indexed texture page', () => {
  const stamps = PROFILES.gt2.presets.filter(p => p.action.type === 'gt2_texture');
  assert.deepEqual(stamps.map(p => [p.id, p.action.rect]), [
    ['gt2_paint', {x:640, y:256, width:64, height:224}],
    ['gt2_zebra', {x:768, y:0, width:64, height:224}],
  ]);
  const frame = {width:320, height:240, bpp:0};
  for (const {id, action:{rect}} of stamps) {
    const page = {x:rect.x, y:rect.y, bpp:0, count:8};
    const gpu = {dispW:320, dispH:240, tpages:[page]};
    assert.equal(pageAvailable(rect, frame, gpu), true);
    for (const f of [null, {...frame, bpp:1}, {...frame, width:352}, {...frame, height:480}]) {
      assert.ok(!pageAvailable(rect, f, gpu));
    }
    for (const g of [null, {}, {...gpu, dispW:640}, {...gpu, tpages:[]},
      ...[{bpp:1}, {count:2}, {x:320}, {y:128}].map(change => ({...gpu, tpages:[{...page, ...change}]}))]) {
      assert.ok(!pageAvailable(rect, frame, g));
    }
    const row = y => Array.from({length:rect.width}, (_,x) => textureWord(id, x, y));
    assert.deepEqual([...new Set(row(0))].sort(), [0x3333, 0xffff]);
    assert.notDeepEqual(row(0), row(20));
  }
  assert.throws(() => textureWord('unknown', 0, 0), /Unknown/);
});
