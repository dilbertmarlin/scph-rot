'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkScene, checkTarget, prepare, distortAtlas, restore } = require('../doa-texture');
const { overlaps } = require('../surfaces');

const frame = { width:512, height:480, bpp:0 };
const gpu = {
  discSerial:'SLUS_006.06', dispW:512, dispH:480,
  framebuffers:[{ x:0, y:0, width:512, height:480 }],
  tpages:[
    { x:512, y:256, count:5, bpp:1 },
    { x:640, y:256, count:4, bpp:1 },
    { x:960, y:0, count:127, bpp:0 },
  ],
};
const modes = ['crosswire', 'rift'];

test('Dead or Alive stage rolls require the US match display and active texture pages', () => {
  checkScene(frame, { ...gpu, discSerial:'slus-00606' });
  for (const patch of [{ width:320 }, { height:240 }, { bpp:1 }]) {
    assert.throws(() => checkScene({ ...frame, ...patch }, gpu), { status:409 });
  }
  for (const patch of [{ dispW:320 }, { dispH:240 }, { discSerial:'SLUS_001.52' }]) {
    const wrong = { ...gpu, ...patch };
    assert.throws(() => checkScene(frame, wrong), { status:409 });
    for (const mode of modes) assert.throws(() => checkTarget(mode, wrong, true), { status:409 });
  }
  for (const p of gpu.tpages) {
    const mode = p.x === 960 ? 'rift' : 'crosswire';
    const missing = { ...gpu, tpages:gpu.tpages.filter(page => page !== p) };
    assert.throws(() => checkTarget(mode, missing), { status:409 });
    checkTarget(mode, missing, true);
  }
  assert.throws(() => checkTarget('other', gpu), { status:409 });
  for (const mode of modes) {
    assert.throws(() => checkTarget(mode, { ...gpu, framebuffers:[] }), { status:409 });
    assert.throws(() => prepare(mode, gpu, Buffer.alloc(1024*512*2)), { status:409 });
    assert.throws(() => prepare(mode, gpu, Buffer.alloc(1)), { status:409 });
  }
});

test('stage writes exclude fighter textures, adjacent HUD and all display buffers', () => {
  const { rect:wall } = checkTarget('crosswire', gpu);
  const { rect:ring } = checkTarget('rift', gpu);
  assert.deepEqual(wall, { x:512, y:256, width:192, height:255 });
  assert.deepEqual(ring, { x:960, y:192, width:32, height:64 });
  assert.ok(!overlaps(wall, ring));
  for (const mode of modes) {
    const { rect } = checkTarget(mode, gpu);
    for (const forbidden of [
      { x:704, y:0, width:256, height:512 },
      { x:960, y:0, width:64, height:192 },
      { x:992, y:192, width:32, height:64 },
      { x:960, y:256, width:64, height:256 },
    ]) assert.ok(!overlaps(rect, forbidden));
    for (const [x,y] of [[rect.x+rect.width-1, rect.y+rect.height-1], [144,480], [511,496]]) {
      const framebuffers = [...gpu.framebuffers, { x, y, width:1, height:1 }];
      for (const restoring of [false,true]) {
        assert.throws(() => checkTarget(mode, { ...gpu, framebuffers }, restoring), { status:409 });
      }
    }
  }
});

function synthetic(rect) {
  const bytes = Buffer.alloc(rect.width*rect.height*2);
  for (let i=0; i<bytes.length; i++) bytes[i] = (i*83 + (i >> 4)) & 255;
  return bytes;
}

test('stage seeds repeat exactly and higher strength preserves existing cuts', () => {
  for (const mode of modes) {
    const { rect } = checkTarget(mode, gpu);
    const src = synthetic(rect);
    const low = distortAtlas(mode, src, { seed:9817, strength:1 });
    const high = distortAtlas(mode, src, { seed:9817, strength:100 });
    const other = distortAtlas(mode, src, { seed:49417, strength:100 });
    assert.deepEqual(high, distortAtlas(mode, src, { seed:9817, strength:100 }));
    assert.deepEqual(src, synthetic(rect));
    assert.equal(high.length, src.length);
    let light = 0, heavy = 0, changed = 0;
    const mask = mode === 'rift' ? 15 : 255;
    for (let i=0; i<src.length; i++) {
      for (let shift=0; shift<8; shift+=mask === 15 ? 4 : 8) {
        const bits = mask << shift;
        if ((src[i]^high[i]) & bits) heavy++;
        if ((other[i]^high[i]) & bits) changed++;
        if ((src[i]^low[i]) & bits) {
          light++;
          assert.equal(low[i]&bits, high[i]&bits);
        }
      }
    }
    assert.ok(light > 0 && heavy > 3*light);
    assert.ok(changed > src.length/2);
    for (const options of [{ seed:0 }, { seed:2**32 }, { seed:1.5 }, { strength:0 }, { strength:101 }]) {
      assert.throws(() => distortAtlas(mode, src, options), { status:400 });
    }
    assert.throws(() => distortAtlas(mode, src.subarray(1)), { status:409 });
  }
});

test('stage Undo accepts only the exact previous edit in the original rectangle', () => {
  for (const mode of modes) {
    const { rect } = checkTarget(mode, gpu);
    const before = synthetic(rect);
    const data = distortAtlas(mode, before, { seed:0xffffffff, strength:85 });
    const undo = { rect, before, data };
    assert.deepEqual(restore(rect, Buffer.from(data), undo), { rect, data:before });
    const stale = Buffer.from(data);
    stale[stale.length-1] ^= 1;
    assert.throws(() => restore(rect, stale, undo), { status:409 });
    assert.throws(() => restore(rect, data, { ...undo, before:before.subarray(1) }), { status:409 });
    assert.throws(() => restore({ ...rect, x:0 }, data, undo), { status:409 });
  }
});
