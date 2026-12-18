'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PROFILES } = require('../profiles');
const { validateGpuEffect, normalizeRack } = require('../rack');
const gpu = require('../public/gpu-effects');
const { controls } = require('../public/studio-core');
const { effects, nativeEffects } = require('../public/gt2-signal');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('public/index.html');
const labels = read('lua/glitch_bridge.lua').match(/local GPU_FX_LABELS = \{([^}]+)\}/)[1];
const ids = [...labels.matchAll(/(\w+)\s*=/g)].map(m => m[1]);
const ordinary = ids.filter(id => !id.startsWith('gt2_'));

test('bridge GPU IDs match pads, profile restrictions and ordered signal families', () => {
  const pads = [...html.matchAll(/data-fx="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ordinary.length, 26);
  assert.deepEqual([...pads, 'sky_void_drop'].sort(), ordinary.slice().sort());
  assert.deepEqual(gpu.all.map(e => e.id).sort(), ids.slice().sort());
  assert.deepEqual(effects, ['gt2_fault', 'gt2_fold', 'gt2_slip', 'gt2_mosh', 'gt2_chrome']);
  for (const fx of ids) {
    const effect = gpu.lookup(fx);
    assert.ok(Object.isFrozen(effect));
    assert.equal(effect.id, fx);
    assert.equal(effect.family, ordinary.includes(fx) ? 'ordinary' : nativeEffects.includes(fx) ? 'geometry' : 'video');
    assert.equal(effect.editableSpread, !nativeEffects.includes(fx));
    if (ordinary.includes(fx)) assert.ok(effect.description.trim(), fx);
    assert.equal(effect.profile, nativeEffects.includes(fx) ? 'gt2' : null);
    for (const profile of Object.keys(PROFILES)) {
      if (nativeEffects.includes(fx) && profile !== 'gt2') {
        assert.throws(() => validateGpuEffect(fx, profile),
          { status: 409, message: 'Load Gran Turismo 2 to use this effect.' });
      } else if (effects.includes(fx) && profile === 'synth') {
        assert.throws(() => validateGpuEffect(fx, profile), { status: 409, message: /3D Test Scene/ });
      } else {
        assert.equal(validateGpuEffect(fx, profile), fx);
      }
    }
  }
});

test('GPU presets reference bridge effects and only exact effect IDs are accepted', () => {
  const invalid = ['constructor', '__proto__', 'toString', 'Vortex', 'vortex ', ['vortex'], new String('vortex'), null, 0];
  for (const profile of Object.values(PROFILES)) {
    for (const { id, action } of profile.presets || []) {
      if (action.type !== 'circuit_gpu' || id !== action.fx) invalid.push(id);
      if (!['circuit_gpu', 'circuit_gpu_combo'].includes(action.type)) continue;
      for (const { fx } of action.bends || [action]) {
        assert.equal(gpu.lookup(fx)?.id, fx, id);
        assert.equal(validateGpuEffect(fx, profile.id), fx);
      }
    }
  }
  for (const fx of invalid) {
    assert.equal(gpu.lookup(fx), undefined);
    assert.throws(() => validateGpuEffect(fx, 'gt2'), { status: 400, message: 'Unsupported gpu setting: ' + fx });
  }
});

test('bypassed geometry retains spread and partial GPU layers still expose it', () => {
  const rack = normalizeRack({ modules: [{ kind: 'gpu', fx: 'gt2_car', enabled: false, spread: 37 }] }, 'gt2');
  assert.equal(rack.modules[0].spread, 37);
  rack.modules.push({ kind: 'gpu', spread: 51 });
  const params = controls({ rack, values: {} }, {}, { includeBypassed: true });
  assert.deepEqual(params.map(p => p.path.slice(2)), [[0, 'strength'], [0, 'speed'], [1, 'spread']]);
});

test('preset groups distinguish Studio video from ordinary presets, geometry and texture stamps', () => {
  assert.deepEqual(PROFILES.gt2.presets.map(p => gpu.presetGroup(p.action)), [
    ...Array(7).fill('geometry'), ...Array(7).fill('corrupt'), 'sound', 'sound',
    ...Array(7).fill('video'), 'vram', 'vram',
    ...Array(3).fill('corrupt'), ...Array(4).fill('sound'),
  ]);
  const bends = [{ fx: 'gt2_chrome' }, { fx: 'gt2_car' }];
  assert.equal(gpu.presetGroup({ type: 'circuit_gpu_combo', bends }), 'video');
  assert.equal(gpu.presetGroup({ type: 'circuit_gpu_combo', bends: bends.reverse() }), 'geometry');
  assert.equal(gpu.presetGroup({ type: 'circuit_gpu_combo', bends: [{ fx: 'vortex' }] }), 'ordinary');
  assert.equal(gpu.presetGroup({ type: 'ram_loop' }), 'ordinary');
});

test('the launcher fingerprints the registry and the browser loads it before consumers', () => {
  assert.ok(require('../studio-build').hostModules.includes('public/gpu-effects.js'));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  const index = scripts.indexOf('gpu-effects.js');
  assert.ok(index >= 0);
  for (const file of ['app.js', 'previews.js', 'gt2-signal.js', 'studio-core.js']) {
    assert.ok(scripts.indexOf(file) > index, file);
  }
});
