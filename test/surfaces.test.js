'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const surfaces = require('../surfaces');
const { material, preview, polygons, texel, catalog, projectStroke, edit } = surfaces;

const video = () => Buffer.alloc(1024 * 512 * 2);
const offset = (x,y) => (x+y*1024)*2;
const words = data => {
  const raw = Buffer.from(data,'base64');
  return Array.from({length:raw.length/2},(_,i) => raw.readUInt16LE(i*2));
};
const palette = 470 * 64 + 2;
const base = {page:5,clut:palette,u:0,v:0,right:15,bottom:15};
const corners = [[0,0],[15,0],[0,15],[15,15]];
function packet(ram, at, op, page=5, clut=palette) {
  const count = op & 8 ? 4 : 3;
  const stride = op & 16 ? 12 : 8;
  const length = count * stride / 4 + (stride===8 ? 1:0);
  ram.writeUInt32LE((length<<24)|0xffffff,at);
  ram[at+7]=op;
  for (let i=0;i<count;i++) {
    const [u,v] = corners[i];
    const start = at+8+i*stride;
    ram.writeInt16LE(10+u,start);
    ram.writeInt16LE(20+v,start+2);
    ram[start+4]=u;
    ram[start+5]=v;
    ram.writeUInt16LE(i===0?clut:i===1?page:0,start+6);
  }
}

test('4-bit indices are read low nibble first, trimmed at both edges and mapped through the packet CLUT', () => {
  const vram = video();
  const m = material({...base,u:1,right:4,bottom:0});
  vram.writeUInt16LE(0x4321,offset(320,0));
  vram.writeUInt16LE(0xab35,offset(321,0));
  for (let i=0;i<16;i++) vram.writeUInt16LE(i*100,offset(32+i,470));
  const result = preview(vram,m);
  assert.deepEqual(words(result.pixels),[200,300,400,500]);
  assert.equal(words(result.colors).length,16);
  assert.deepEqual(m.rect,{x:320,y:0,width:2,height:1});
  const out = edit(vram,m,'rot',1);
  assert.equal(out.changed,4);
  assert.equal(out.data.readUInt16LE(0),0x8641);
  assert.equal(out.data.readUInt16LE(2),0xab3a);
  assert.equal(out.before.readUInt16LE(0),0x4321);
  assert.equal(vram.readUInt16LE(offset(320,0)),0x4321);
});

test('8-bit pages use both halves of each word and support all 256 palette entries', () => {
  const vram = video();
  const m = material({...base,page:0x95,right:1,bottom:0});
  vram.writeUInt16LE(0xff01,offset(320,256));
  vram.writeUInt16LE(0x421f,offset(33,470));
  vram.writeUInt16LE(0xf800,offset(287,470));
  const result = preview(vram,m);
  assert.deepEqual(words(result.pixels),[0x421f,0xf800]);
  assert.equal(words(result.colors).length,256);
  const out = edit(vram,m,'palette',40);
  assert.equal(out.changed,2);
  assert.equal(out.data.readUInt16LE(0),0);
  assert.equal(out.data.readUInt16LE(2),0xf800);
  assert.equal(out.data.readUInt16LE(510),0x421f);
  assert.deepEqual(out.rect,{x:32,y:470,width:256,height:1});
});

test('a manual VRAM area decodes indexed sprites without needing DMA polygons', () => {
  const input = {x:322,y:266,width:10,height:22,depth:4,px:32,py:470};
  const m = surfaces.region(input);
  assert.deepEqual(m.rect,{x:322,y:266,width:10,height:22});
  assert.equal(m.width,40);
  assert.equal(m.clut,palette);
  assert.equal(m.page,21);
  assert.equal(m.u,8);
  assert.equal(m.v,10);
  assert.throws(()=>surfaces.region({...input,width:63}),/256/);
  assert.throws(()=>surfaces.region({...input,px:1}),/CLUT/);
  assert.throws(()=>surfaces.region({...input,depth:12}),/area/);
  assert.equal(surfaces.region({...input,depth:15,px:NaN}).width,10);
});

test('direct 15-bit colors retain the PS1 mask bit even when sampling other pixels', () => {
  const vram = video();
  const m = material({...base,page:261,right:2,bottom:0});
  vram.writeUInt16LE(1,offset(320,0));
  vram.writeUInt16LE(0x801f,offset(321,0));
  vram.writeUInt16LE(0x8000,offset(322,0));
  assert.equal(m.palette,null);
  assert.deepEqual(words(preview(vram,m).pixels),[1,0x801f,0x8000]);
  assert.equal(edit(vram,m,'pixel',100).data.readUInt16LE(2),0x8001);
  assert.equal(edit(vram,m,'rot',1).data.readUInt16LE(2),0x803e);
  assert.throws(() => edit(vram,m,'palette',1),/indexed/);
  assert.throws(() => material({...base,page:271,right:64}),/extends/);
  assert.throws(() => material({...base,page:128,clut:63}),/palette/);
  assert.throws(() => material({...base,page:32}),/Invalid/);
  assert.throws(() => material({...base,u:1.5}),/extends/);
});

test('GP0 flat and Gouraud triangles/quads produce affine hits, ranked by visible texel', () => {
  const ram = Buffer.alloc(0x10400);
  const vram = video();
  packet(ram,0x10000,0x24,5|32);
  packet(ram,0x10080,0x2f,5|64);
  packet(ram,0x10100,0x34,262);
  packet(ram,0x10180,0x3c,262,0xffff);
  packet(ram,0x10200,0x3c,384);
  packet(ram,0x10280,0x2c);
  ram[0x10283] = 7;
  packet(ram,0x10300,0x24);
  ram.writeUInt32LE(0x07000001,0x10300);
  const packets = polygons(ram,320,240);
  assert.equal(packets.length,4);
  assert.equal(packets[0].page,5);
  assert.equal(packets[1].page,5);
  assert.equal(texel(packets[0],23,34),null);
  assert.deepEqual(texel(packets[1],23,34),{u:13,v:14});
  assert.deepEqual(texel(packets[2],12,23),{u:2,v:3});
  assert.deepEqual(texel(packets[3],24,32),{u:14,v:12});
  vram.writeUInt16LE(31,offset(384+13,14));
  vram.writeUInt16LE(0x400,offset(32,470));
  const hits = catalog(packets,vram,{x:23,y:34,color:31});
  assert.equal(hits[0].hit.addr,0x10180);
  assert.equal(hits[1].hit.addr,0x10080);
  assert.equal(hits[0].clut,0);
  assert.equal(hits[0].count,1);
  assert.deepEqual(catalog(packets,vram).map(m=>m.count),[2,2]);
  assert.deepEqual(catalog(packets,vram,{x:11,y:19}),[]);
});

test('painting projects a continuous stroke onto only the selected material and packed texels', () => {
  const ram = Buffer.alloc(0x10400);
  packet(ram,0x10000,0x2c);
  const packets = polygons(ram,320,240);
  const m = material(base);
  const stroke = [{x:12,y:22},{x:22,y:22}];
  const hit = projectStroke(packets,m,stroke,1,320,240);
  assert.equal(hit.size,35);
  assert.ok(hit.has((2<<8)|6));
  assert.ok(!hit.has(2<<8));
  const vram = video().fill(0x11);
  const {data,changed} = edit(vram,m,'rot',1,hit);
  assert.equal(changed,35);
  assert.equal(data.readUInt16LE(2*8),0x2221);
  assert.equal(data.readUInt16LE(0),0x1111);
  assert.throws(() => projectStroke(packets,material({...base,clut:0}),stroke,1,320,240),/No texels/);
  assert.throws(() => projectStroke(packets,m,[{x:-1,y:20}],1,320,240),/outside/);
  assert.throws(() => projectStroke(packets,m,stroke,33,320,240),/Invalid/);
});

test('surface requests verify session and resolution, checkpoint edits, and undo exactly one stroke', async () => {
  const ram = Buffer.alloc(0x10200);
  packet(ram,0x10000,0x2c);
  const vram = video().fill(0x11);
  const engine = {sessionId:42,activeProfile:{id:'scene3d'},latestFrame:{width:320,height:240,bpp:0,pixels:Buffer.alloc(320*240*2)}};
  const stack = [], writes = [];
  let bend=null;
  const route = surfaces({
    engine,getRawRam:async()=>ram,getRawVram:async()=>vram,
    postVramRect:async(...args)=>writes.push(args),
    getCurrentGameIdentity:()=>({gameKey:'scene3d'}),
    ensureCheckpoint:async()=>{ engine.hasCheckpoint=true; },
    pcsxLua:async(handler,params,method) => {
      assert.equal(handler,'surface_set');
      if (method!=='GET') bend=params.fx==='off' ? null : params;
      return {ok:true,data:{ok:true,surface:bend}};
    },
    rackController:{serial:fn=>fn(),capture:async()=>({}),record:op=>stack.push(op)},
    readJson:req=>req.body,sendJson:(_,data)=>data,
  });
  const identity = {session:42,gameKey:'scene3d',width:320,height:240};
  const get = (path,data) => route({method:'GET'},null,'/api/surfaces/'+path,new URLSearchParams({...identity,...data}));
  const post = (path,data) => route({method:'POST',body:{...identity,...data}},null,'/api/surfaces/'+path);
  const scan = await get('scan',{x:13,y:25});
  assert.equal(scan.items.length,1);
  assert.equal((await get('preview',base)).width,16);
  const body = {...base,mode:'rot',strength:1,radius:1,stroke:[{x:13,y:25}]};
  await assert.rejects(post('edit',{...body,width:321}),/Resolution/);
  await assert.rejects(post('edit',{...body,session:22}),/session/);
  assert.equal(writes.length,0);
  const result = await post('edit',body);
  assert.equal(result.changed,5);
  assert.equal(engine.hasCheckpoint,true);
  assert.deepEqual(writes[0].slice(0,4),[320,0,4,16]);
  assert.equal(stack.length,1);
  await stack.pop().restorePixels();
  assert.deepEqual(writes[1][4],Buffer.alloc(128,0x11));
  const params = {...base,fx:'liquid_uv',strength:10};
  await post('bend',params);
  assert.deepEqual(bend,params);
  await stack.pop().restorePixels();
  assert.equal(bend,null);
  await post('restore',params);
  assert.deepEqual(bend,params);
  assert.equal(stack.length,0);
  engine.activeProfile.id='synth';
  await assert.rejects(post('edit',body),/session/);
  assert.equal(writes.length,2);
});
