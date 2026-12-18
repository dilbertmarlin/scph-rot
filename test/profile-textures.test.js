'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkScene, checkTarget, distortAtlas, prepare } = require('../profile-textures');
const { overlaps } = require('../surfaces');

const targets = [
  ['livery','SCUS_944.55',512,256,192,224],
  ['asphalt','SCUS_944.88',768,0,64,224],
  ['facade','SLPS_021.07',512,0,192,224],
  ['paving','SLPS_021.07',448,256,64,224],
  ['phosphor','SLPS_021.07',0,486,48,3],
];
const frame = { width:320, height:240, bpp:0 };
function scene(discSerial) {
  return {
    discSerial, dispW:320, dispH:240,
    framebuffers:[0,240].map(y => ({x:0,y,width:320,height:240})),
    tpages:[[640,256],[768,0],[576,0],[448,256]].map(([x,y]) => ({x,y,bpp:0,count:8})),
  };
}

test('the Shelby replay and downtown texture edits require the right game, active pages and an unobstructed target', () => {
  const tiles = [];
  for (const [mode,disc,x,y,width,height] of targets) {
    const gpu = scene(disc);
    const {rect,scene:{marker}} = checkTarget(mode,gpu);
    assert.deepEqual(rect,{x,y,width,height});
    checkScene(frame,gpu,mode);
    for (const r of tiles) assert.ok(!overlaps(r,rect));
    tiles.push(rect);
    if (disc.startsWith('SCUS')) {
      for (const us of ['scus-94455','scus-94488']) checkScene(frame,scene(us),mode);
    }
    for (const other of [null, {...frame,bpp:1}, {...frame,width:640}]) {
      assert.throws(() => checkScene(other,gpu,mode),{status:409});
    }
    for (const patch of [{discSerial:'SCUS_944.56'}, {dispH:480}, {framebuffers:[]},
      {discSerial:disc.startsWith('SCUS')?'SLPS_021.07':'SCUS_944.55'},
      ...[rect,marker].map(r => ({framebuffers:[{x:r.x+r.width-1,y:r.y+r.height-1,width:1,height:1}]}))]) {
      for (const undo of [true,false]) assert.throws(() => checkTarget(mode,{...gpu,...patch},undo),{status:409});
    }
    for (const pages of [[],gpu.tpages.map(p => ({...p,bpp:1})),gpu.tpages.map(p => ({...p,count:1}))]) {
      assert.throws(() => checkTarget(mode,{...gpu,tpages:pages}),{status:409});
    }
    assert.deepEqual(checkTarget(mode,{...gpu,tpages:[]},true).rect,rect);
    assert.throws(() => prepare(mode,gpu,Buffer.alloc(1024*512*2),null,{seed:13,strength:85}),{status:409});
  }
  assert.throws(() => checkTarget('unknown',scene('SCUS_944.55')),{status:409});
});

test('texture rolls are repeatable, respect strength and keep the source intact', () => {
  for (const [mode,,x,y,width,height] of targets) {
    const sample = Buffer.alloc(width*height*2);
    for (let i=0; i<sample.length; i++) sample[i]=(i*81+(i>>3)+x+y)&255;
    const clean = Buffer.from(sample);
    const roll = (seed,strength) => distortAtlas(mode,sample,{seed,strength});
    const mild = roll(9817,1), strong = roll(9817,100);
    assert.deepEqual(strong,roll(9817,100));
    assert.notDeepEqual(strong,roll(8314,100));
    assert.deepEqual(sample,clean);
    let light = 0, heavy = 0;
    for (let i=0; i<sample.length; i++) {
      if (strong[i] !== sample[i]) heavy++;
      if (mild[i] !== sample[i]) {
        light++;
        assert.equal(mild[i],strong[i]);
      }
    }
    assert.ok(light>0 && heavy>2*light,mode);
    for (const args of [[0,85],[2**32,80],[3.2,10],[13,0],[13,101],[13,40.2]]) {
      assert.throws(() => roll(...args),{status:400});
    }
  }
});

test('Germs changes only the six observed street and building palettes and keeps transparency flags', () => {
  const source = Buffer.alloc(48*3*2);
  for (let i=0; i<144; i++) source.writeUInt16LE(i%16 ? (i*991)&65535 : 0,i*2);
  const out = distortAtlas('phosphor',source,{seed:13,strength:100});
  for (let i=0; i<144; i++) {
    const a=source.readUInt16LE(i*2), b=out.readUInt16LE(i*2);
    if (i>=112 || (i>=80 && i<96) || !a) assert.equal(b,a);
    assert.equal(a & 0x8000,b & 0x8000);
    assert.equal(a===0,b===0);
  }
});
