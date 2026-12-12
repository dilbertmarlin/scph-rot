'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSynthBridge } = require('../synth-bridge');
const { resolveProfile, buildDynamicVramTargets } = require('../profiles');

const legacy = { mode: 2, speed: 40, warp: 72, symmetry: 7, hue: 183, trails: 52, response: 90 };
const patch = {
  ...legacy, mode: 6, tear: 100, drop: 23, crush: 10, slip: 7, splice: 55, echo: 90,
  route1: 101000, route2: 202200, route3: 306100, route4: 408001,
  route5: 109052, route6: 210080, route7: 0, route8: 411200,
};
const message = controls => 'SYN ' + Object.values(controls).join(' ');

test('SYN4 sends the full layer and feedback patch in PS1 word order', async () => {
  const { controls, encode } = require('../public/synth-routing');
  const full = { ...patch, ...Object.fromEntries(controls.map(([key,,,def])=>[key,def])),
    mode:11, layer:7, blend:3, rotate:45, route8:encode(9,21,-62) };
  const lines = [];
  const bridge = createSynthBridge({isActive:()=>true, sendControlToLua:line=>lines.push(line),
    pcsxLua:async (name,synth)=>({status:200,ok:true,data:{synth}})});
  assert.equal(Object.keys(full).length,37);
  assert.deepEqual((await bridge.set(full)).data.synth,full);
  bridge.forwardControl(message(full));
  for(const bad of [{layer:12},{blend:4},{attack:0},{layerWarp:null},{rotate:101},{route8:922100}]) {
    assert.equal((await bridge.set({...full,...bad})).status,400);
    bridge.forwardControl(message({...full,...bad}));
  }
  assert.deepEqual(lines,[message(full)]);
});

test('texture uploads preserve all five bits per channel and mark opaque black', () => {
  const {packMaterial} = require('../public/synth-lab');
  assert.deepEqual([...packMaterial([255,0,0,255, 0,255,0,255, 0,0,255,255, 0,0,0,255])],
    [0x801f,0x83e0,0xfc00,0x8000]);
});

test('the synth profile has fixed feedback pages even after a previous program supplied a GPU atlas', () => {
  const scene = resolveProfile({ scene3dActive: true });
  const synth = resolveProfile({ synthActive: true, isoPath: 'Tomb Raider.cue' });
  assert.equal(synth.id, 'synth');
  assert.equal(synth.defaultTarget, 'bufferA');
  assert.deepEqual(synth.presets, []);
  assert.deepEqual(synth.ramTargets, []);
  const pages = buildDynamicVramTargets(synth, { dispW: 640, dispH: 480, textures: scene.vramTargets });
  assert.deepEqual(pages.map(p => [p.id, p.rect.x, p.rect.y, p.rect.width, p.rect.height]), [
    ['bufferA', 0, 0, 320, 240], ['bufferB', 0, 240, 320, 240], ['everything', 0, 0, 1024, 512],
  ]);
  assert.equal(scene.defaultTarget, 'house');
  assert.ok(scene.presets.length > 0);
});

test('Video Synth forwards named controls to Lua and returns the native acknowledgement', async () => {
  const calls = [];
  const bridge = createSynthBridge({
    async pcsxLua(name, params) {
      calls.push([name, params]);
      return { ok: true, status: 200, data: { ok: true, synth: params } };
    },
  });
  const result = await bridge.set(patch);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.synth, patch);
  assert.deepEqual(calls, [['synth_set', patch]]);
  assert.equal(bridge.supported(patch), true);
});

test('Seven original controls still work and clear previous effects and routes', async () => {
  const sent = [];
  const bridge = createSynthBridge({
    isActive: () => true,
    async pcsxLua(name, params) { return { ok: true, status: 200, data: { ok: true, synth: params } }; },
    sendControlToLua: line => sent.push(line),
  });
  const result = await bridge.set(legacy);
  const expected = {
    ...legacy, tear: 0, drop: 0, crush: 0, slip: 0, splice: 0, echo: 0,
    route1: 0, route2: 0, route3: 0, route4: 0, route5: 0, route6: 0, route7: 0, route8: 0,
  };
  assert.deepEqual(result.data.synth, expected);
  bridge.forwardControl(message(legacy));
  assert.deepEqual(sent, [message(expected)]);
});

test('HTTP and streaming controls reject invalid ranges and incomplete patches before forwarding', async () => {
  const bridge = createSynthBridge({ isActive: () => true, pcsxLua: assert.fail, sendControlToLua: assert.fail });
  const invalid = [
    { mode: -1 }, { mode: 0 }, { mode: 12 }, { speed: 101 }, { warp: -1 }, { symmetry: 2 },
    { symmetry: 17 }, { hue: 256 }, { trails: 101 }, { response: -1 }, { speed: 2.5 },
    { tear: 101 }, { drop: -1 }, { crush: 1.5 }, { slip: 101 }, { splice: -1 }, { echo: 101 },
    { route1: 1000 }, { route2: 1001100 }, { route3: 100000 }, { route4: 122000 },
    { route5: 101201 }, { route6: 311999 }, { route7: -1 }, { route8: 411200.1 },
  ];
  for (const change of invalid) {
    const body = { ...patch, ...change };
    assert.equal(bridge.supported(body), false);
    assert.equal((await bridge.set(body)).status, 400);
    bridge.forwardControl(message(body));
  }
  const { route8, ...partial } = patch;
  for (const body of [null, {}, partial, { ...partial, route9: route8 }, { ...legacy, tear: 1 },
    { ...patch, warp: '30' }, { ...patch, mode: true }, { ...patch, extra: 1 }]) {
    assert.equal((await bridge.set(body)).status, 400);
  }
  bridge.forwardControl(message(partial));
  bridge.forwardControl(message(patch) + ' 0');
});

test('Each control message sends at most one Lua command and preserves ordinary camera and audio input', () => {
  const sent = [];
  const bridge = createSynthBridge({ isActive: () => true, sendControlToLua: line => sent.push(line) });
  const valid = [message(patch), message({ ...patch, mode: 5 }), 'SYN 1 0 0 3 0 0 0' + ' 0'.repeat(14),
    'SYN 6 100 100 16 255 100 100' + ' 100'.repeat(6) + ' 411200'.repeat(8),
    'CAM 0 1 2 3 4 0 0 0 0 0', 'AUD 0.40 1 0 0'];
  for (const line of valid) assert.equal(bridge.forwardControl(line), line);
  for (const line of [
    'SYN 1 2 3 4 5 6', 'SYN 1 2 3 4 5 6 7 8', 'SYN 1 2 3 4 5 6 1e1',
    'SYN 1 2 3 4 5 6 7\nRESET_GEOM', 'PAD 0\r\nSYN 1 2 3 4 5 6 7',
  ]) assert.equal(bridge.forwardControl(line), undefined);
  assert.deepEqual(sent, valid);
});

test('Missing native support is reported even when an old bridge returns a generic success', async () => {
  for (const reply of [
    { ok: false, status: 404 },
    { ok: true, status: 200, data: { ok: true } },
    { ok: true, status: 200, data: { ok: true, synth: legacy } },
    { ok: true, status: 200, data: { ok: true, synth: { ...patch, route1: 999999 } } },
  ]) {
    const bridge = createSynthBridge({ pcsxLua: async () => reply });
    assert.equal(bridge.supported(reply.data?.synth), false);
    const result = await bridge.set(patch);
    assert.equal(result.status, 409);
    assert.equal(result.data.ok, false);
    assert.ok(result.data.error);
  }
});

test('Stop All and Reset to Clean clear native corruption without changing the pattern', async () => {
  const calls = [];
  const bridge = createSynthBridge({
    isActive: () => true,
    async stopAllEffects() { calls.push('stop'); },
    async resetToClean(slot) { calls.push(['restore', slot]); return { ok: true, restoredDisk: true }; },
    async pcsxLua(name, params) { calls.push([name, params]); return { ok: true, data: { synth: patch } }; },
  });
  await bridge.stop();
  const result = await bridge.reset(2);
  const clear = ['synth_set', { stopSynth: 1 }];
  assert.deepEqual(calls, ['stop', clear, ['restore', 2], clear]);
  assert.deepEqual(result, { ok: true, restoredDisk: true });
});

test('only a standalone patch enables native controls, combined saves are read-only', async () => {
  const bridge = createSynthBridge({ isActive: () => false, sendControlToLua: assert.fail, pcsxLua: assert.fail,
    stopAllEffects: async () => {}, resetToClean: async () => ({ ok: true }) });
  assert.deepEqual(bridge.readStatus({ synth: patch, scene3d: { active: true } }),
    { synth: patch, scene3d: { active: false } });
  for (const old of [legacy, patch]) {
    assert.deepEqual(bridge.readStatus({ scene3d: { active: true, synth: old } }),
      { synth: null, scene3d: { active: true, legacySynth: old } });
  }
  assert.equal(bridge.readStatus({ synth: { ...patch, mode: 0 } }).synth, null);
  bridge.forwardControl(message(patch));
  await bridge.stop();
  await bridge.reset(0);
});

test('A refused reset preserves the current picture and returns the original error', async () => {
  const failure = { ok: false, error: 'Recovery already in progress' };
  const bridge = createSynthBridge({ isActive: () => true, resetToClean: async () => failure, pcsxLua: assert.fail });
  assert.deepEqual(await bridge.reset(0), failure);
});
