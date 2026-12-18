'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare } = require('../texture-roll');
const { readRect } = require('../surfaces');

const modes = ['splice','stride','planes'];
const opts = { seed:100, strength:100 };
const page = { x:512, y:256, bpp:0, count:3 };
const gpu = {
  framebuffers:[{ x:0, y:0, width:384, height:240 }, { x:0, y:256, width:384, height:240 }],
  tpages:[page],
};
const conflict = { status:409 };
function fixture() {
  const vram = Buffer.alloc(1024 * 512 * 2);
  // Distinct words within every page. No disc, ROM or emulator is involved.
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 1024; x++) {
      vram.writeUInt16LE(((y * 256 + x) * 1337) & 0xffff, 2 * (y * 1024 + x));
    }
  }
  return vram;
}
function write(vram, { rect, data }) {
  const { x,y,width,height } = rect;
  assert.equal(data.length, width * height * 2);
  for (let j = 0; j < height; j++) {
    data.copy(vram, ((y+j)*1024+x)*2, j*width*2, (j+1)*width*2);
  }
}
function differences(left, right) {
  let count = 0;
  for (let i = 0; i < left.length; i+=2) if (left.readUInt16LE(i) !== right.readUInt16LE(i)) count++;
  return count;
}

test('each mode varies on one live page, repeats by seed and increases coverage with strength', () => {
  const vram = fixture(), original = Buffer.from(vram);
  for (const mode of modes) {
    const roll = (seed,strength) => prepare(mode, gpu, vram, null, {seed,strength}).data;
    const a = roll(100,100), b = roll(101,100), low = roll(100,1), mid = roll(100,50);
    const clean = readRect(vram, { x:512,y:256,width:64,height:256 });
    assert.deepEqual(a, roll(100,100));
    assert.ok(differences(a,b) > 12000);
    assert.ok(differences(low,clean) > 0 && differences(low,clean) <= 512);
    assert.ok(differences(mid,clean) > 5000 && differences(mid,clean) <= 8192);
    for (let i=0; i<a.length; i++) {
      if (mid[i] !== clean[i]) assert.equal(a[i], mid[i]);
    }
  }
  assert.deepEqual(vram, original);
});

test('each 4/8/15-bit edit and undo uses the exact word rectangle of one active page', () => {
  const original = fixture(), vram = Buffer.from(original);
  for (const bpp of [0,1,2]) {
    const scan = { ...gpu, tpages:[{ ...page,bpp,w:64 << bpp,h:256 }] };
    for (const mode of modes) {
      const edit = prepare(mode, scan, vram, null, {seed:0xffffffff,strength:84});
      assert.deepEqual(edit.rect, { x:512, y:256, width:64 << bpp, height:256 });
      assert.deepEqual(edit.before, readRect(original, edit.rect));
      assert.ok(!edit.data.equals(edit.before));
      write(vram, edit);
      write(vram, prepare(mode, scan, vram, edit));
      assert.deepEqual(vram, original);
    }
  }
});

test('splice and stride relocate only source words, planes keeps each RGB555 high bit in place', () => {
  const vram = fixture();
  for (const mode of ['splice','stride']) {
    const { before,data } = prepare(mode, gpu, vram, undefined, opts);
    const words = new Set();
    for (let i=0; i<before.length; i+=2) words.add(before.readUInt16LE(i));
    for (let i=0; i<data.length; i+=2) assert.ok(words.has(data.readUInt16LE(i)));
  }
  const { before,data } = prepare('planes', { ...gpu, tpages:[{ ...page,bpp:2 }] }, vram, null, opts);
  for (let i=1; i<data.length; i+=2) assert.equal(data[i] & 128, before[i] & 128);
});

test('scan order is irrelevant and seeds can select different pages without touching either display', () => {
  const vram = fixture();
  const tpages = [page, { ...page,x:384,y:0 }, { ...page,x:320 }, { ...page,x:128,y:0 }];
  const roll = (list,seed) => prepare('splice', { ...gpu,tpages:list }, vram, null, {seed,strength:70});
  const targets = new Set();
  for (let seed=1; seed<=8; seed++) {
    const edit = roll(tpages,seed);
    targets.add(edit.rect.x);
    assert.deepEqual(roll([...tpages].reverse(),seed), edit);
  }
  assert.deepEqual([...targets].sort(), [384,512]);
});

test('missing scans, malformed pages, framebuffer overlap and unchanged data fail closed', () => {
  const vram = fixture();
  const run = (scan,bytes=vram) => prepare('stride', scan, bytes, null, opts);
  for (const bad of [null, {}, { ...gpu,ok:false }, { ...gpu,freshScan:false },
    { ...gpu,tpages:[] }, { ...gpu,framebuffers:[] }, { ...gpu,framebuffers:[{}] }]) {
    assert.throws(() => run(bad), conflict);
  }
  for (const change of [{x:513}, {x:-64}, {x:960,bpp:1}, {y:128}, {w:32}, {h:0},
    {bpp:3}, {bpp:'0'}, {count:2}, {count:NaN}, {count:'4'}]) {
    assert.throws(() => run({ ...gpu,tpages:[{ ...page,...change }] }), conflict);
  }
  const edge = { x:575, y:511, width:1, height:1 };
  assert.throws(() => run({ ...gpu,framebuffers:[...gpu.framebuffers,edge] }), conflict);
  assert.throws(() => run(gpu, vram.subarray(2)), conflict);
  for (const mode of modes) {
    assert.throws(() => prepare(mode, gpu, Buffer.alloc(vram.length,0xa5), null, opts), conflict);
  }
});

test('undo refuses stale bytes, changed page depth, missing target or a new display buffer', () => {
  const vram = fixture();
  const edit = prepare('splice', gpu, vram, null, opts);
  write(vram, edit);
  const undo = scan => prepare('splice', scan, vram, edit);
  assert.throws(() => undo({ ...gpu,tpages:[{...page,bpp:1}] }), conflict);
  assert.throws(() => undo({ ...gpu,tpages:[{...page,x:576}] }), conflict);
  assert.throws(() => undo({ ...gpu,framebuffers:[...gpu.framebuffers,edit.rect] }), conflict);
  assert.throws(() => prepare('splice', gpu, vram, { ...edit,before:Buffer.alloc(1) }), conflict);
  vram[2*(511*1024+575)] ^= 1;
  assert.throws(() => undo(gpu), conflict);
});

test('texture rolls require an explicit nonzero uint32 seed and 1–100 integer strength', () => {
  const vram = fixture();
  const run = (mode,options) => prepare(mode, gpu, vram, null, options);
  for (const seed of [undefined,0,-1,1.5,'7',NaN,Infinity,0x100000000]) {
    assert.throws(() => run('planes', { ...opts,seed }), { status:400 });
  }
  for (const strength of [null,0,101,1.2,'80',NaN,undefined]) {
    assert.throws(() => run('splice', { ...opts,strength }), { status:400 });
  }
  for (const mode of [undefined,'__proto__','unknown',['stride']]) {
    assert.throws(() => run(mode, opts), { status:400 });
  }
});
