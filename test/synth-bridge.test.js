'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSynthBridge } = require('../synth-bridge');

const patch = { mode: 2, speed: 40, warp: 72, symmetry: 7, hue: 183, trails: 52, response: 90 };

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
  assert.deepEqual(calls, [['scene3d_synth', patch]]);
});

test('HTTP and streaming controls reject invalid ranges and incomplete patches before forwarding', async () => {
  const bridge = createSynthBridge({ pcsxLua: assert.fail, sendControlToLua: assert.fail });
  const invalid = [
    { mode: -1 }, { mode: 5 }, { speed: 101 }, { warp: -1 }, { symmetry: 2 },
    { symmetry: 17 }, { hue: 256 }, { trails: 101 }, { response: -1 }, { speed: 2.5 },
  ];
  for (const change of invalid) {
    const body = { ...patch, ...change };
    assert.equal((await bridge.set(body)).status, 400);
    bridge.forwardControl('SYN ' + Object.values(body).join(' '));
  }
  for (const body of [null, {}, { ...patch, warp: '30' }, { ...patch, mode: true }, { ...patch, extra: 1 }]) {
    assert.equal((await bridge.set(body)).status, 400);
  }
});

test('Each control message sends at most one Lua command and preserves ordinary camera and audio input', () => {
  const sent = [];
  const bridge = createSynthBridge({ sendControlToLua: line => sent.push(line) });
  const valid = ['SYN 0 0 0 3 0 0 0', 'SYN 4 100 100 16 255 100 100', 'CAM 0 1 2 3 4 0 0 0 0 0', 'AUD 0.40 1 0 0'];
  for (const line of valid) assert.equal(bridge.forwardControl(line), line);
  for (const line of [
    'SYN 1 2 3 4 5 6', 'SYN 1 2 3 4 5 6 7 8', 'SYN 1 2 3 4 5 6 1e1',
    'SYN 1 2 3 4 5 6 7\nRESET_GEOM', 'PAD 0\r\nSYN 1 2 3 4 5 6 7',
  ]) assert.equal(bridge.forwardControl(line), undefined);
  assert.deepEqual(sent, valid);
});

test('Missing native support is reported even when an old bridge returns a generic success', async () => {
  for (const reply of [{ ok: false, status: 404 }, { ok: true, status: 200, data: { ok: true } }]) {
    const bridge = createSynthBridge({ pcsxLua: async () => reply });
    const result = await bridge.set(patch);
    assert.equal(result.status, 409);
    assert.equal(result.data.ok, false);
    assert.ok(result.data.error);
  }
});

test('Stop All and Reset to Clean exit synth mode after stopping effects or restoring a saved state', async () => {
  const calls = [];
  const bridge = createSynthBridge({
    async stopAllEffects() { calls.push('stop'); },
    async resetToClean(slot) { calls.push(['restore', slot]); return { ok: true, restoredDisk: true }; },
    async pcsxLua(name, params) { calls.push([name, params]); },
  });
  await bridge.stop();
  const result = await bridge.reset(2);
  const exit = ['scene3d_set', { stopSynth: 1 }];
  assert.deepEqual(calls, ['stop', exit, ['restore', 2], exit]);
  assert.deepEqual(result, { ok: true, restoredDisk: true });
});

test('A refused reset preserves the current picture and returns the original error', async () => {
  const failure = { ok: false, error: 'Recovery already in progress' };
  const bridge = createSynthBridge({ resetToClean: async () => failure, pcsxLua: assert.fail });
  assert.deepEqual(await bridge.reset(0), failure);
});
