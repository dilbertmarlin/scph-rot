'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkTarget, prepare, distortAtlas, restore } = require('../ape-escape');

const modes = ['interleave', 'dropout', 'smear'];
const atlas = { x:512, y:192, width:384, height:256 };
const gpu = {
  framebuffers:[{ x:0, y:0, width:384, height:240 }, { x:0, y:256, width:384, height:240 }],
  tpages:[512,576].map(x => ({ x, y:256, count:5, bpp:0 })),
};

test('Ape Escape terrain edits require both texture pages and a fully off-screen window', () => {
  for (const mode of modes) {
    assert.deepEqual(checkTarget(mode, gpu).rect, atlas);
    for (const page of gpu.tpages) {
      assert.throws(() => checkTarget(mode, { ...gpu, tpages:[page] }), { status:409 });
    }
    // A display buffer covering even an unchanged gap inside the write is unsafe.
    const framebuffers = [...gpu.framebuffers, { x:790, y:300, width:1, height:1 }];
    for (const undo of [false, true]) {
      assert.throws(() => checkTarget(mode, { ...gpu, framebuffers }, undo), { status:409 });
    }
    assert.throws(() => prepare(mode, gpu, Buffer.alloc(1024 * 512 * 2)), { status:409 });
  }
});

const at = (x,y) => ((y - atlas.y) * atlas.width + x - atlas.x) * 2;
function syntheticAtlas() {
  const bytes = Buffer.alloc(atlas.width * atlas.height * 2);
  for (let i = 0; i < bytes.length; i += 2) bytes.writeUInt16LE(((i >> 1) * 1337) & 0xffff, i);
  return bytes;
}

test('only mapped terrain texels and palette rows change in the single VRAM write', () => {
  const before = syntheticAtlas();
  // Keep gaps, the grass-to-dirt marker, and neighboring UI assets byte-exact.
  const allowed = Buffer.alloc(before.length);
  function allow(x,y,width,height) {
    for (let j = y; j < y+height; j++) allowed.fill(1, at(x,j), at(x+width,j));
  }
  allow(512,256,32,128);
  allow(560,256,16,64);
  allow(608,256,32,192);
  allow(608,249,256,2);
  for (const y of [193,194,198,200,206,207,211,212,215,240,241,243,244,245]) allow(880,y,16,1);
  for (const mode of modes) {
    const data = distortAtlas(mode, before);
    assert.equal(data.length, before.length);
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== before[i]) assert.equal(allowed[i], 1, mode + ' at byte ' + i);
    }
    assert.notDeepEqual(data, before);
  }
  assert.deepEqual(before, syntheticAtlas());
  assert.throws(() => distortAtlas('grass', before), { status:409 });
  assert.throws(() => distortAtlas('smear', before.subarray(2)), { status:409 });
});

test('interleave pulls water onto grass, dropout clears texels and smear repeats strips', () => {
  const before = syntheticAtlas();
  before.writeUInt16LE(0xffff, at(880,241));
  before.writeUInt16LE(0, at(882,241));
  const options = { seed:9817, strength:100 };
  const interleaved = distortAtlas('interleave', before, options);
  const dry = Buffer.from(before);
  for (let y = 256; y < 448; y++) dry.fill(0, at(608,y), at(640,y));
  const changed = distortAtlas('interleave', dry, options);
  const dropout = distortAtlas('dropout', before, options);
  const smear = distortAtlas('smear', before, options);
  let fromWater = 0, holes = 0, repeated = 0;
  for (let y = 256; y < 319; y++) {
    for (let x = 528; x < 544; x++) {
      const i = at(x,y);
      if (interleaved.readUInt16LE(i) !== changed.readUInt16LE(i)) fromWater++;
      if (dropout.readUInt16LE(i) === 0) holes++;
      if (smear.readUInt16LE(i) === smear.readUInt16LE(at(x,y+1))) repeated++;
    }
  }
  assert.ok(fromWater > 0);
  assert.ok(holes > 100);
  assert.ok(repeated > 500);
  assert.equal(dropout.readUInt16LE(at(880,241)), 0);
  for (const data of [interleaved, dropout, smear]) assert.equal(data.readUInt16LE(at(882,241)), 0);
});

test('a seed repeats the cut pattern, different seeds change thousands of texture bytes', () => {
  const before = syntheticAtlas();
  for (const mode of modes) {
    const options = { seed:9817, strength:85 };
    const a = distortAtlas(mode, before, options);
    assert.deepEqual(a, distortAtlas(mode, before, options));
    const b = distortAtlas(mode, before, { ...options, seed:49417 });
    // Count only texture changes, excluding every palette.
    let different = 0;
    for (let i = at(512,256); i < a.length; i++) if (a[i] !== b[i]) different++;
    assert.ok(different > 10000, mode + ' changed ' + different + ' texture bytes');
    assert.notDeepEqual(a.subarray(at(608,250), at(864,250)), b.subarray(at(608,250), at(864,250)));
  }
});

test('higher strength adds cuts without rerolling the existing damage', () => {
  const before = syntheticAtlas();
  for (const mode of modes) {
    const low = distortAtlas(mode, before, { seed:0xffffffff, strength:1 });
    const high = distortAtlas(mode, before, { seed:0xffffffff, strength:100 });
    let light = 0, heavy = 0;
    for (let i = 0; i < before.length; i++) {
      if (high[i] !== before[i]) heavy++;
      if (low[i] === before[i]) continue;
      light++;
      assert.equal(high[i], low[i]);
    }
    assert.ok(light > 0 && heavy > 3 * light, mode);
  }
  for (const seed of [0, -1, 1.1, 2 ** 32, '9817', null]) {
    assert.throws(() => distortAtlas('interleave', before, { seed }), { status:400 });
  }
  for (const strength of [0, 101, 42.5, '85', null]) {
    assert.throws(() => distortAtlas('smear', before, { strength }), { status:400 });
  }
});

test('Undo requires the exact seeded result, including untouched gaps in the uploaded window', () => {
  const before = syntheticAtlas();
  for (const mode of modes) {
    const { rect } = checkTarget(mode, gpu);
    const data = distortAtlas(mode, before, { seed:123, strength:62 });
    const undo = { rect, data, before };
    assert.deepEqual(restore(rect, Buffer.from(data), undo), { rect, data:before });
    const rerolled = distortAtlas(mode, before, { seed:124, strength:62 });
    assert.throws(() => restore(rect, rerolled, undo), { status:409 });
    const stale = Buffer.from(data);
    stale[at(790,300)] ^= 1;
    assert.throws(() => restore(rect, stale, undo), { status:409 });
  }
});
