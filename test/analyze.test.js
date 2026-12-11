'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createLab = require('../analyze');
const { analyze, scanWorker, editProfile, normalizeRegion } = createLab;

function emptySamples() {
  return {
    samples: [0, 1, 2].map(() => Buffer.alloc(0x200000)),
    vram: Buffer.alloc(1024 * 512 * 2),
  };
}

test('lab scans count transient movement, even when RAM returns to its starting value', () => {
  const fixture = emptySamples();
  fixture.samples[1].fill(15, 0x130850, 0x130862);
  fixture.samples[2].fill(32, 0x001000, 0x002000);
  fixture.samples[2].fill(32, 0x1f0000, 0x1f1000);
  const r = analyze(fixture);
  assert.equal(r.heat.length, 512);
  assert.equal(r.heat[0x130], 18);
  assert.equal(r.changed, 18 + 2 * 4096);
  assert.equal(r.activity.length, 1);
  assert.deepEqual([r.activity[0].start, r.activity[0].end], [0x130800, 0x1308ff]);
  assert.equal(r.geometry.length + r.texture.length + r.lighting.length, 0);
});

test('scan worker recognizes XYZ runs and isolates pigment bytes from GPU packet headers', async () => {
  const fixture = emptySamples();
  const mesh = 0xf0204, polygon = 0x152010;
  fixture.samples.forEach((ram, frame) => {
    for (let i = 0; i < 20; i++) {
      ram.writeInt16LE(5 + i + frame, mesh + i * 8);
      ram.writeInt16LE(i - 4096, mesh + i * 8 + 2);
      ram.writeInt16LE(4096, mesh + i * 8 + 4);
    }
    ram.writeUInt32LE(0x0cffffff, polygon);
    ram.writeUInt32LE(0x3c112233 + frame, polygon + 4);
    // A lookalike with an impossible payload length must not match.
    ram.writeUInt32LE(0x06ffffff, polygon + 0x1000);
    ram.writeUInt32LE(0x3c313233, polygon + 0x1004);
  });
  const r = await scanWorker(fixture);
  assert.deepEqual([r.geometry[0].start, r.geometry[0].end], [mesh, mesh + 159]);
  assert.match(r.geometry[0].evidence, /20 moved/);
  assert.equal(r.lighting.length, 1);
  assert.deepEqual([r.lighting[0].start, r.lighting[0].end], [polygon + 4, polygon + 6]);
  assert.match(r.lighting[0].evidence, /changing/);
});

test('packet texture pages and sampled VRAM fallback avoid both framebuffers and respect edges', () => {
  const fixture = emptySamples();
  fixture.targets = [{
    id: 'screen', rect: { x: 0, y: 0, width: 320, height: 240 },
    secondary: { x: 0, y: 240, width: 320, height: 240 },
  }];
  fixture.gpu = {
    tpages: [
      { x: 128, y: 0, w: 64, h: 256, count: 82, bpp: 0 },
      { x: 128, y: 256, w: 64, h: 256, count: 32, bpp: 0 },
      { x: 960, y: 256, w: 128, h: 256, count: 15, bpp: 1 },
    ],
    cluts: { x: 512, y: 510, width: 16, height: 16, count: 5 },
  };
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 64; x++) {
      fixture.vram.writeUInt16LE(x + y, (1024 * y + x) * 2);
      fixture.vram.writeUInt16LE(x + y, (1024 * y + x + 640) * 2);
    }
  }
  const { texture } = analyze(fixture);
  assert.deepEqual(texture.map(t => [t.x, t.y, t.width, t.height]), [
    [512, 510, 16, 2], [960, 256, 64, 256], [640, 0, 64, 128],
  ]);
});

test('profile edits are scoped, immutable, named, and reject invalid target coordinates', () => {
  const base = { gameKey: 'homebrew', name: 'Demo', regions: [] };
  const region = { name: ' Cloud ', kind: 'vram', x: 1023, y: 511, width: 1, height: 1, extra: 45 };
  const added = editProfile(base, { region });
  const saved = added.regions[0];
  assert.equal(base.regions.length, 0);
  assert.equal(saved.name, 'Cloud');
  assert.ok(saved.id);
  assert.ok(!('extra' in saved));
  const renamed = editProfile(added, { region: { ...saved, x: 129, name: 'Sky' } });
  assert.equal(renamed.regions[0].x, 129);
  assert.equal(renamed.regions[0].id, saved.id);
  assert.equal(editProfile(renamed, { removeId: saved.id }).regions.length, 0);
  assert.throws(() => editProfile(base, { region: saved }), /no longer exists/);
  assert.throws(() => editProfile(base, { region: { ...region, width: 2 } }), /bounds/);
  assert.throws(() => editProfile(base, { name: ' ' }), /name/);
  assert.throws(() => normalizeRegion({ kind: 'ram', name: 'A', start: 0, end: 0x200000 }), /bounds/);
  assert.equal(normalizeRegion({ kind: 'ram', name: 'A', start: 0, end: 0x1fffff }).start, 0);
});

test('lab endpoints allow scoped profile recall and reject stale game reads and writes', async () => {
  let active = 'Demo';
  let store = [];
  const route = createLab({
    getRawRam: async () => Buffer.alloc(0x200000, 0x21),
    getCurrentGameIdentity: () => ({ gameKey: active, gameTitle: active }),
    readJsonStore: () => store,
    writeJsonStore: (_, list) => { store = list; },
    readJson: async req => req.body,
    sendJson: (_, data, code = 200) => ({ ...data, code }),
  });
  const call = (name, body, query) => route({ method: body ? 'POST' : 'GET', body }, null,
    '/api/lab/' + name, new URLSearchParams({ gameKey: active, ...query }));
  const region = { kind: 'ram', name: 'Spark', start: 0x10000, end: 0x10100 };
  assert.equal((await call('profile', { gameKey: 'Demo', region })).code, 200);
  assert.equal((await call('profile')).profile.regions[0].name, 'Spark');
  assert.deepEqual((await call('ram', null, { start: 0x1ffffe })).bytes, [0x21, 0x21]);
  assert.equal((await call('ram', null, { start: -1 })).code, 400);
  active = 'Second game';
  assert.equal((await call('profile')).profile.regions.length, 0);
  assert.equal((await call('profile', { gameKey: 'Demo', name: 'Old edit' })).code, 409);
  assert.equal((await call('ram', null, { gameKey: 'Demo' })).code, 409);
  assert.equal(store[0].name, 'Demo');
});
