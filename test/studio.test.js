'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const {controls, vary, morph, diff, applyDelta, topology, liveIds} = require('../public/studio-core');
const {handle, validate} = require('../studio-store');
const {nativeEffects, effects} = require('../public/gt2-signal');

function setup() {
  return {values:{amount:70,angle:-35},rack:{
    modules:[{kind:'gpu',fx:'clut_rot',strength:86,speed:32,spread:90,skipHud:true}],
    germsModes:[{mode:'sky_wave',strength:60,speed:1.25}]
  },bands:{bass:{freq:40,thresh:0.25}},seed:42};
}

test('mixed racks keep video and ordinary GPU spread while preserving native spread data',()=>{
  const modules = [...nativeEffects, ...effects, 'clut_rot'].map(fx =>
    ({kind:'gpu', fx, strength:70, speed:40, spread:85}));
  const scene = {rack:{modules}, values:{}};
  const params = controls(scene,{});
  for (const [i, layer] of modules.entries()) {
    const fields = params.filter(p => p.path[2] === i).map(p => p.path[3]);
    assert.deepEqual(fields, nativeEffects.includes(layer.fx)
      ? ['strength','speed'] : ['strength','speed','spread'], layer.fx);
  }
  for (const child of vary(scene,params,42,50)) {
    for (const layer of child.rack.modules.slice(0,nativeEffects.length)) assert.equal(layer.spread,85);
  }
});

test('nine variations repeat from the same seed, honor locks and stay in range',()=>{
  const parent=setup();
  const params=controls(parent,{angle:[-80,80,'angle']}).filter(p=>p.label.includes('speed') || p.label==='angle');
  const children=vary(parent,params,123456,100);
  assert.equal(children.length,9);
  assert.deepEqual(children,vary(parent,params,123456,100));
  assert.notDeepEqual(children,vary(parent,params,123455,100));
  for(const c of children) {
    assert.equal(c.rack.modules[0].strength,86);
    assert.equal(c.rack.modules[0].skipHud,true);
    assert.ok(c.values.angle>=-80 && c.values.angle<=80);
    assert.ok(c.rack.germsModes[0].speed>=0.2 && c.rack.germsModes[0].speed<=5);
  }
  assert.deepEqual(parent,setup());
});

test('A/B matches repeated effects by occurrence and fades additional effects',()=>{
  const a=setup(),b=setup();
  b.rack.modules[0].strength=14;
  b.rack.modules.push({...b.rack.modules[0],strength:80});
  b.values.amount=40;
  b.bands.bass.thresh=0.75;
  assert.deepEqual(morph(a,b,0),a);
  assert.deepEqual(morph(a,b,1),b);
  const mid=morph(a,b,0.5);
  assert.equal(mid.values.amount,55);
  assert.equal(mid.bands.bass.thresh,.5);
  assert.deepEqual(mid.rack.modules.map(m=>m.strength),[50,40]);
  assert.equal(topology(mid.rack),topology(b.rack));
  assert.notEqual(topology(mid.rack),topology(a.rack));
});

test('synth faders blend continuously and pattern switches survive timeline playback',()=>{
  const a=setup(), b=setup();
  a.synthMode=1;
  b.synthMode=4;
  a.values={vsSpeed:50,vsWarp:58,vsSymmetry:10,vsHue:146,vsTrails:65,vsResponse:80};
  b.values={vsSpeed:0,vsWarp:0,vsSymmetry:4,vsHue:100,vsTrails:55,vsResponse:100};
  assert.equal(morph(a,b,0.49).synthMode,1);
  const mid=morph(a,b,0.5);
  assert.equal(mid.synthMode,4);
  assert.deepEqual(mid.values,{vsSpeed:25,vsWarp:29,vsSymmetry:7,vsHue:123,vsTrails:60,vsResponse:90});
  const cabin={...b,synthMode:0};
  const events=JSON.parse(JSON.stringify([diff(a,mid),diff(mid,b),diff(b,cabin)]));
  const replay=structuredClone(a);
  for(const [i,expected] of [mid,b,cabin].entries()) assert.deepEqual(applyDelta(replay,events[i]),expected);
});

test('mixed A/B racks preserve the current emulator IDs in per-kind order',()=>{
  const gpu=setup().rack.modules[0],spu={kind:'spu',fx:'pitch'};
  const saved={modules:[{...spu,id:1},{...gpu,id:2},{...gpu,id:3}]};
  const live={modules:[{...gpu,id:9},{...gpu,id:11},{...spu,id:15}]};
  assert.equal(topology(live),topology(saved));
  assert.deepEqual(liveIds(saved,live).modules.map(m=>m.id),[15,9,11]);
  assert.equal(saved.modules[0].id,1);
});

test('automation survives JSON round trips and shrinking then rebuilding a rack',()=>{
  const start=setup(),changed=setup(),end=setup();
  changed.rack.modules=[];
  changed.values.amount=2;
  delete changed.bands;
  end.rack.modules[0].strength=12;
  const events=JSON.parse(JSON.stringify([diff(start,changed),diff(changed,end)]));
  let result=structuredClone(start);
  for(let i=0;i<2;i++) {
    for(const e of events) result=applyDelta(result,e);
    assert.deepEqual(result,end);
  }
  assert.equal(diff(result,end),undefined);
});

test('scene and take catalogs survive reopen and reject malformed or unordered events',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'scph-rot-store-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const req=(method,type,body)=>handle({root,req:{method},pathname:'/api/studio/'+type,readJson:async()=>body,sendJson:(_,r)=>r});
  const scene={gameKey:'demo',bookmark:'ss_example',start:setup(),name:'Layer 1'};
  const r=await req('POST','scenes',scene);
  assert.deepEqual((await req('GET','scenes')).items[0],r.entry);
  assert.deepEqual((await req('GET','scenes/'+r.entry.id)).data.start,scene.start);
  const events=[{t:20,type:'seed',data:{seed:80}},{t:25,type:'state',data:{seed:[80]}}];
  const take={start:setup(),gameKey:'demo',duration:100,events};
  const saved=await req('POST','tracks',take);
  assert.deepEqual((await req('GET','tracks/'+saved.entry.id)).data.events,events);
  assert.throws(()=>validate('tracks',{...take,events:[...events].reverse()}));
  assert.throws(()=>validate('tracks',{...take,duration:2}));
  assert.throws(()=>validate('scenes',{...scene,bookmark:'../filename'}));
  assert.equal((await req('DELETE','scenes/'+r.entry.id)).items.length,0);
});
