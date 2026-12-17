'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const surfaces = require('../surfaces');
const { material, edit } = surfaces;

const words = buf => Array.from({length:buf.length / 2}, (_,i) => buf.readUInt16LE(i * 2));
function texture(rows, {page = 0x107, u = 5, right = u + rows[0].length - 1, clut = 470 * 64 + 2} = {}) {
  const vram = Buffer.alloc(1024 * 512 * 2);
  const m = material({page,clut,u,v:7,right,bottom:6 + rows.length});
  const put = (x,y,value) => vram.writeUInt16LE(value, (y * 1024 + x) * 2);
  rows.forEach((row,y) => row.forEach((word,x) => put(m.rect.x + x, m.rect.y + y, word)));
  const color = (i,value) => put(m.palette.x + i, m.palette.y, value);
  const sort = (strength,direction,mask) => edit(vram,m,'sort',strength,mask,direction);
  return {vram,m,color,sort};
}

test('right and left sort each RGB555 row independently and preserve ties in both directions', () => {
  // Blue 30, red 10 and green 5 all have weighted brightness 30.
  const a = [10 << 5,30 << 10,10,5 << 5,1];
  const b = [1,5 << 5,10,30 << 10,10 << 5];
  const {sort} = texture([a,b]);
  const out = sort(100);
  assert.deepEqual(words(out.data), [1,30 << 10,10,5 << 5,10 << 5,...b]);
  assert.deepEqual(out.data, sort(100,'right').data);
  assert.deepEqual(words(sort(100,'left').data), [...a,10 << 5,5 << 5,10,30 << 10,1]);
});

test('transparent texels and bit 15 transitions split runs, but 0x8000 is visible black', () => {
  const {sort} = texture([[9,7,0,6,3,0x8005,0x8000,0x8002,2,1]]);
  assert.deepEqual(words(sort(100).data), [7,9,0,3,6,0x8000,0x8002,0x8005,1,2]);
});

test('amount includes the exact brightness cutoff and leaves darker gaps untouched', () => {
  // At 90%, blue 31 meets the cutoff and red 10 falls just below it.
  const {sort} = texture([[15,0x7c00,10,14,11]]);
  assert.deepEqual(words(sort(90).data), [0x7c00,15,10,11,14]);
  assert.deepEqual(words(texture([[0x7fff,0x7ffe,0x7ffb]]).sort(1).data), [0x7ffe,0x7fff,0x7ffb]);
});

test('a gap in the projected brush mask prevents exchanges between painted runs', () => {
  const {m,sort} = texture([[9,7,3,6,1]]);
  const mask = new Set([0,1,3,4].map(x => (m.v << 8) | (m.u + x)));
  assert.deepEqual(words(sort(100,'right',mask).data), [7,9,3,1,6]);
});

test('4-bit sorting crosses packed words, respects CLUT transparency and keeps neighboring nibbles', () => {
  const original = [0x321a,0x7654,0xb098];
  const {vram,sort,color} = texture([original], {page:7,u:1,right:10});
  [2,10,9,8,7,0,0x8004,0x8001,5,3].forEach((word,i) => color(i,word));
  const snapshot = Buffer.from(vram);
  const result = sort(100);
  assert.deepEqual(result.rect, {x:448,y:7,width:3,height:1});
  assert.deepEqual(words(result.data), [0x234a,0x6751,0xb890]);
  assert.equal(result.changed, 8);
  assert.deepEqual(words(result.before), original);
  assert.deepEqual(vram, snapshot);
});

test('8-bit columns sort up and down by palette color, including indices zero and 255', () => {
  const {sort,color} = texture([[0xffed,0xf000],[0x01dc,0x0fff],[0x00b2,0x0a01]], {page:0x97,u:1,right:2});
  color(255,0x7c00);
  color(0,0x001f);
  color(1,0x03e0);
  assert.deepEqual(words(sort(100,'down').data), [0xffed,0xf0ff,0x00dc,0x0f00,0x01b2,0x0a01]);
  assert.deepEqual(words(sort(100,'up').data), [0x01ed,0xf001,0x00dc,0x0f00,0xffb2,0x0aff]);
});

test('an indexed texture cannot overwrite its own palette', () => {
  const {sort} = texture([[0x3210]], {page:7,u:0,right:3,clut:7 * 64 + 28});
  assert.throws(() => sort(100), /palette|CLUT/i);
});

test('sort rejects invalid controls and reports a conflict for an unchanged texture', () => {
  const {sort} = texture([[2,1]]);
  for (const strength of [0,101,1.5,'50',NaN,undefined,null]) {
    assert.throws(() => sort(strength), {status:400});
  }
  for (const direction of [null,'','diagonal','RIGHT',0,['left']]) {
    assert.throws(() => sort(100,direction), {status:400});
  }
  assert.throws(() => sort(100,'left'), {status:409});
});

function studio() {
  const {vram,m} = texture([[2,7],[9,4]], {u:0});
  const engine = {
    sessionId: 7, activeProfile: {id:'generic'}, hasCheckpoint: false,
    // A processed monitor must never supply pixels for a texture write.
    latestFrame: {bpp:0, studioProcessed:true, pixels:Buffer.alloc(320*240*2,0xff)},
  };
  const frames = [{x:0,y:0,width:320,height:240}, {x:0,y:240,width:320,height:240}];
  const history = [], writes = [];
  const route = surfaces({
    engine, getCurrentGameIdentity: () => ({gameKey:'scene'}),
    getFramebuffers: async () => frames,
    ensureCheckpoint: async () => { engine.hasCheckpoint = !engine.failCheckpoint; },
    getRawVram: async () => Buffer.from(vram),
    postVramRect: async (x,y,w,h,data) => {
      writes.push({x,y,w,h});
      for (let row=0; row<h; row++) data.copy(vram, ((y+row)*1024+x)*2, row*w*2, (row+1)*w*2);
    },
    rackController: { serial:fn=>fn(), capture:async()=>({}), record:item=>history.push(item) },
    readJson:req=>req.body, sendJson:(_,result)=>result,
  });
  const sort = overrides => route({method:'POST',body:{
    ...m,session:7,gameKey:'scene',mode:'sort',direction:'down',strength:100,...overrides,
  }},null,'/api/surfaces/edit');
  return {engine,frames,history,writes,vram,m,sort};
}

test('a surface sort writes only the texture to VRAM and records one exact Undo', async () => {
  const {engine,history,writes,vram,m,sort} = studio();
  const original = Buffer.from(vram);
  assert.deepEqual(await sort(), {ok:true,changed:2});
  assert.equal(engine.hasCheckpoint,true);
  assert.deepEqual(writes,[{x:448,y:7,w:2,h:2}]);
  assert.deepEqual(words(Buffer.from(surfaces.decode(vram,m).pixels,'base64')), [2,4,9,7]);
  await assert.rejects(sort(), {status:409});
  assert.equal(writes.length,1);
  assert.equal(history.length,1);
  await history[0].restorePixels();
  assert.deepEqual(vram,original);
});

test('sorting refuses screen buffers, unavailable scans, movies, and missing recovery points', async () => {
  const {engine,frames,history,writes,sort} = studio();
  for (const page of [256,272]) await assert.rejects(sort({page}), /screen buffers/);
  frames.push({x:449,y:8,width:320,height:240});
  await assert.rejects(sort(), /screen buffers/);
  frames.pop();
  engine.latestFrame.bpp = 1;
  await assert.rejects(sort(), /GPU scan/);
  engine.latestFrame.bpp = 0;
  engine.failCheckpoint = true;
  await assert.rejects(sort(), /checkpoint/);
  frames.length = 0;
  await assert.rejects(sort(), /GPU scan/);
  assert.equal(writes.length,0);
  assert.equal(history.length,0);
});

test('a disk checkpoint suffices and Undo rechecks buffer placement and session', async () => {
  const {engine,frames,history,writes,sort} = studio();
  engine.hasDiskCheckpoint = true;
  await sort();
  assert.equal(engine.hasCheckpoint,false);
  frames.push({x:320,y:0,width:320,height:240});
  await assert.rejects(history[0].restorePixels(), /screen buffers/);
  frames.pop();
  engine.sessionId++;
  await assert.rejects(history[0].restorePixels(), /session/);
  assert.equal(writes.length,1);
});
