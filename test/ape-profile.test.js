'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PROFILES, resolveProfile, profileResearch, buildDynamicVramTargets } = require('../profiles');
const { presetGroup } = require('../public/gpu-effects');
const { checkScene, checkTarget, prepare, tile } = require('../ape-escape');

const profile = PROFILES.ape_escape;
const frame = { width:384, height:240, bpp:0 };
const rect = (x, y, width, height) => ({ x, y, width, height });
const gpu = {
  discSerial:'SCUS_944.23', dispW:384, dispH:240,
  framebuffers:[rect(0, 0, 384, 240), rect(0, 256, 384, 240)],
  textures:rect(512, 0, 512, 448), cluts:rect(880, 208, 144, 32),
  tpages:[[512,256], [576,256], [896,256], [960,0]].map(([x,y]) => ({ x, y, bpp:0, count:1 })),
};

test('only the US Ape Escape serial selects the profile and built-in sessions take precedence', () => {
  for (const discSerial of ['SCUS_944.23', ' scus-94423 ', 'SCUS94423']) {
    assert.equal(resolveProfile({ discSerial }), profile);
    assert.deepEqual(profileResearch(profile.id, discSerial),
      { serial:'SCUS_944.23', title:'Ape Escape (PS1)', coverage:'mapped' });
    assert.equal(resolveProfile({ discSerial, scene3dActive:true }), PROFILES.scene3d);
    assert.equal(resolveProfile({ discSerial, synthActive:true }), PROFILES.synth);
  }
  for (const discSerial of [undefined, 'folder/SCUS_944.23', 'SCUS_944.24', 'SCES_015.64']) {
    assert.equal(resolveProfile({ discSerial, isoPath:'Ape Escape (USA).cue' }), PROFILES.generic);
  }
});

test('Ape Escape separates variable mesh and terrain methods from fixed research targets', () => {
  const methods = profile.presets.slice(0,7);
  assert.deepEqual(methods.map(p => p.action.mode), ['burst','ribbons','scatter','twist','interleave','dropout','smear']);
  assert.ok(methods.every(p => p.action.variable && presetGroup(p.action) === 'corrupt'));
  const geometry = ['head', 'arms', 'boots'];
  const vram = ['grass', 'falls', 'red', 'jacket', 'sort'];
  const native = profile.presets.slice(7, 7 + geometry.length + vram.length);
  assert.deepEqual(native.map(p => [p.id, p.action.type, p.action.mode, presetGroup(p.action)]), [
    ...geometry.map(mode => ['ape_' + mode, 'ape_glitch', mode, 'targets']),
    ...vram.map(mode => ['ape_' + mode, 'ape_texture', mode, 'targets']),
  ]);
  const shared = PROFILES.generic.presets.filter(p => p.action.variable || presetGroup(p.action) === 'video');
  assert.deepEqual(profile.presets.slice(7 + native.length), shared);
});

test('Ape Escape adds four word-based inspection targets without replacing live GPU regions', () => {
  const targets = buildDynamicVramTargets(profile, gpu);
  const manual = targets.filter(t => t.id.startsWith('ape_'));
  assert.deepEqual(targets.filter(t => !manual.includes(t)), buildDynamicVramTargets(PROFILES.generic, gpu));
  assert.deepEqual(manual.map(t => [t.id, t.rect]), [
    ['ape_grass_tile', rect(528, 256, 16, 64)],
    ['ape_waterfall', rect(608, 256, 32, 192)],
    ['ape_time_net', rect(928, 256, 16, 64)],
    ['ape_coat', rect(984, 64, 8, 32)],
  ]);
  manual[0].rect.x = 0;
  assert.equal(checkTarget('grass', gpu).rect.x, 528);
});

test('Ape Escape rejects a mismatched disc, display or non-gameplay frame', () => {
  checkScene(frame, { ...gpu, discSerial:'scus-94423' });
  for (const bad of [null, { ...frame, width:320 }, { ...frame, height:480 }, { ...frame, bpp:1 }]) {
    assert.throws(() => checkScene(bad, gpu), { status:409 });
  }
  for (const bad of [null, { ...gpu, dispW:640 }, { ...gpu, dispH:480 },
    { ...gpu, discSerial:'' }, { ...gpu, discSerial:'SCUS_944.55' }]) {
    assert.throws(() => checkScene(frame, bad), { status:409 });
  }
});

test('new writes need the exact active 4-bit page, but Undo can follow a gadget change', () => {
  assert.throws(() => checkTarget('unknown', gpu), { status:409 });
  const page = gpu.tpages[2];
  for (const tpages of [undefined, [], [{ ...page, x:960 }], [{ ...page, y:0 }],
    [{ ...page, bpp:1 }], [{ ...page, count:0 }]]) {
    const scan = { ...gpu, tpages };
    assert.throws(() => checkTarget('sort', scan), { status:409, message:/Time Net/ });
    assert.deepEqual(checkTarget('sort', scan, true).rect, rect(928, 256, 16, 64));
  }
});

test('Ape Escape checks both framebuffer pages, copy sources and the scene marker before edits and Undo', () => {
  for (const restoring of [false, true]) {
    const check = framebuffers => checkTarget('red', { ...gpu, framebuffers }, restoring);
    for (const framebuffers of [undefined, [], ...[
      rect(895, 212, 1, 1),   // Last color in the waterfall palette.
      rect(1008, 219, 1, 1),  // First color in the jacket palette.
      rect(544, 256, 1, 1),   // Adjacent grass-to-dirt tile.
    ].map(fb => [gpu.framebuffers[0], fb])]) {
      assert.throws(() => check(framebuffers), { status:409 });
    }
    const red = check([gpu.framebuffers[0], rect(896, 212, 1, 1)]);
    assert.deepEqual(red.rect, rect(880, 212, 16, 1));
    assert.deepEqual(red.source, rect(1008, 219, 16, 1));
    assert.deepEqual(checkTarget('jacket', gpu, restoring).source, rect(944, 508, 16, 1));
  }
});

test('active pages alone cannot authorize writes or Undo on truncated or unrecognized VRAM', () => {
  const vram = Buffer.alloc(1024 * 512 * 2, 0xa5);
  for (const mode of ['grass', 'falls', 'red', 'jacket', 'sort']) {
    const { rect } = checkTarget(mode, gpu);
    const data = Buffer.alloc(rect.width * rect.height * 2, 0xa5);
    for (const undo of [undefined, { rect, data, before:Buffer.alloc(data.length) }]) {
      assert.throws(() => prepare(mode, gpu, vram.subarray(2), undo), { status:409 });
      assert.throws(() => prepare(mode, gpu, vram, undo), { status:409, message:/original texture or palette/ });
    }
  }
  assert.ok(vram.equals(Buffer.alloc(vram.length, 0xa5)));
});

test('Net on Waterfall tiles packed indices twice across and three times down without spilling rows', () => {
  const { rect, source } = checkTarget('falls', gpu);
  assert.deepEqual(source, checkTarget('sort', gpu).rect);
  assert.deepEqual(rect, { x:608, y:256, width:32, height:192 });
  const mesh = Buffer.alloc(source.width * source.height * 2);
  for (let i = 0; i < mesh.length / 2; i++) mesh.writeUInt16LE(i, i * 2);
  const data = tile(source, mesh, rect);
  assert.equal(data.length, rect.width * rect.height * 2);
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      assert.equal(data.readUInt16LE((y * rect.width + x) * 2), (y % 64) * 16 + x % 16);
    }
  }
  data.fill(0xff);
  assert.equal(mesh.readUInt16LE(0), 0);
});
