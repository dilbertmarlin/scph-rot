'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { PROFILES } = require('../profiles');
const { canonicalSerial } = require('../disc-identity');
const { readRect } = require('../surfaces');
const textureRoll = require('../texture-roll');

// Exercise the real request logic without starting the server or an emulator.
const server = readFileSync(require.resolve('../server'), 'utf8');
const handler = server.match(/^async function runMemoryPreset\b[\s\S]*?^}/m)[0];
const runPreset = new vm.Script('(' + handler + ')', { filename:'runMemoryPreset' });

test('switching from a memory edit to a slider preserves a memory-only or disk-only checkpoint', async () => {
  const source = server.match(/^async function ensureCheckpoint\b[\s\S]*?^}/m)[0];
  for (const [ok,diskSaved] of [[true,false],[false,true],[true,true],[false,false]]) {
    const engine = {};
    let saves = 0;
    const ensure = vm.runInNewContext('(' + source + ')', {
      engine, saveFullCheckpoint:async slot => {
        saves++;
        assert.equal(slot,0);
        Object.assign(engine, {hasCheckpoint:ok,hasDiskCheckpoint:diskSaved});
        return {ok,diskSaved};
      },
    });
    assert.equal(await ensure(),ok || diskSaved);
    assert.equal(await ensure(),false);
    assert.equal(saves,ok || diskSaved ? 1 : 2);
  }
});

// Fingerprint synthetic VRAM in a private copy of the module. This lets the
// actual atlas guards run without a game dump or changes to shared imports.
function syntheticApe(vram) {
  const file = require.resolve('../ape-escape');
  const context = { require:createRequire(file), module:{}, Buffer };
  const signatures = vm.runInNewContext(readFileSync(file, 'utf8') + '\nsignatures', context);
  for (const rect of signatures.keys()) {
    signatures.set(rect, createHash('sha256').update(readRect(vram, rect)).digest('hex').slice(0,16));
  }
  return context.module.exports;
}

function syntheticArena(vram) {
  const file = require.resolve('../doa-texture');
  const context = { require:createRequire(file), module:{}, Buffer };
  const { targets, markers, digest } = vm.runInNewContext(
    readFileSync(file,'utf8') + '\n({targets, markers, digest})',context);
  for (const target of targets.values()) target.signature = digest(readRect(vram,target.rect));
  for (const marker of markers) marker[1] = digest(readRect(vram,marker[0]));
  return context.module.exports;
}

function syntheticTrackOrTown(vram) {
  const file = require.resolve('../profile-textures');
  const context = { require:createRequire(file), module:{}, Buffer };
  const { targets, digest } = vm.runInNewContext(
    readFileSync(file,'utf8') + '\n({targets, digest})',context);
  for (const t of targets.values()) {
    t.signature = digest(readRect(vram,t.rect));
    t.scene.signature = digest(readRect(vram,t.scene.marker));
  }
  return context.module.exports;
}

function studio({ atlas=false, profile=PROFILES.ape_escape } = {}) {
  const engine = {
    sessionId:7, activeProfile:profile, discSerial:profile.researchSerials[0], scene3d:{},
    latestFrame:{width:384, height:240, bpp:0},
  };
  const gpuInfo = {
    discSerial:engine.discSerial, dispW:384, dispH:240,
    framebuffers:[0,256].map(y => ({x:0,y,width:384,height:240})),
    tpages:[512,576].map(x => ({x,y:256,bpp:0,count:5})),
  };
  const events = [], calls = [], history = [];
  const before = { undoStamp:16 };
  const vram = Buffer.alloc(1024 * 512 * 2);
  for (let i=0; i<vram.length; i+=2) vram.writeUInt16LE((i/2 * 1337) & 0xffff, i);
  const state = { engine, gpuInfo, vram, history, events, calls, before };
  if (profile === PROFILES.gt2 || profile === PROFILES.germs) {
    engine.latestFrame = {width:320,height:240,bpp:0};
    Object.assign(gpuInfo, {
      dispW:320, dispH:240,
      framebuffers:[0,240].map(y => ({x:0,y,width:320,height:240})),
      tpages:[[512,256],[768,0],[512,0],[448,256]].map(([x,y]) => ({x,y,bpp:0,count:10})),
    });
  }
  if (profile === PROFILES.dead_or_alive) {
    engine.latestFrame = {width:512,height:480,bpp:0};
    Object.assign(gpuInfo, {
      dispW:512, dispH:480, framebuffers:[{x:0,y:0,width:512,height:480}],
      tpages:[[512,256,1],[640,256,1],[960,0,0]].map(([x,y,bpp]) => ({x,y,bpp,count:1})),
    });
  }
  let seed = 0;
  const run = runPreset.runInNewContext({
    engine, canonicalSerial, textureRoll, ape:atlas ? syntheticApe(vram) : require('../ape-escape'),
    doa:profile === PROFILES.dead_or_alive ? syntheticArena(vram) : null,
    profileTextures:['gt2','germs'].includes(profile.id) ? syntheticTrackOrTown(vram) : null,
    crypto:{ randomInt:(lo,hi) => {
      assert.deepEqual([lo,hi], [1,0x100000000]);
      return ++seed;
    }},
    refreshGameProfileAndVram:async force => {
      assert.equal(force, true);
      events.push('scan');
      state.onScan?.();
      return { freshScan:!state.stale, gpuInfo };
    },
    getScreenFbRects:() => state.extraFrames || [],
    getRawVram:async () => Buffer.from(vram),
    postVramRect:async (x,y,w,h,data) => {
      events.push('write');
      state.onWrite?.();
      for (let row=0; row<h; row++) data.copy(vram, ((y+row)*1024+x)*2, row*w*2, (row+1)*w*2);
    },
    pcsxLua:async (type,params) => {
      calls.push({type,...params});
      events.push(params.checkOnly ? 'check' : 'apply');
      return state.reply?.(params) || {ok:true,data:{ok:true,undoStamp:17}};
    },
    ensureCheckpoint:async () => { events.push('save'); engine.hasCheckpoint = !state.failSave; },
    stopAllEffects:async () => { events.push('clear'); state.onClear?.(); },
    rackController:{
      capture:async () => { events.push('capture'); return before; },
      recordMemory:(snapshot,stamp) => history.push({snapshot,stamp}),
      record:item => history.push(item),
    },
  });
  state.run = (id, body={}, stack=false) => run(profile.presets.find(p => p.id === id), stack, body);
  return state;
}

test('Germs rejects street edits in Chiropr. even when pavement and street data remain in VRAM', async () => {
  const s = studio({profile:PROFILES.germs});
  const clean = Buffer.from(s.vram);
  s.gpuInfo.tpages = [[448,256,369],[576,256,32],[960,0,153]].map(([x,y,count]) => ({x,y,bpp:0,count}));
  for (const p of PROFILES.germs.presets.filter(p => p.action.type === 'profile_texture')) {
    await assert.rejects(s.run(p.id),{status:409});
  }
  assert.ok(clean.equals(s.vram));
  assert.deepEqual(s.history,[]);
  assert.deepEqual(s.events,['scan','scan','scan']);
});

test('Germs refuses pavement Undo after the room changes without replacing the pavement', async () => {
  const s = studio({profile:PROFILES.germs});
  await s.run('germs_paving');
  s.vram[960*2] ^= 1;
  const indoor = Buffer.from(s.vram);
  await assert.rejects(s.history.at(-1).restorePixels(),{status:409});
  assert.ok(indoor.equals(s.vram));
});

for (const profile of [PROFILES.gt2, PROFILES.germs]) {
  test(profile.id+' routes all model and sample operations only on the intended discs', async () => {
    const pads = profile.presets.filter(p => p.game);
    assert.equal(pads.length,profile.id === 'gt2' ? 9 : 10);
    for (const serial of profile.researchSerials) {
      const s = studio({profile});
      s.engine.discSerial = serial;
      const params = {seed:9817,strength:65};
      for (const p of pads.filter(p => p.action.type !== 'profile_texture')) {
        await s.run(p.id,params);
        const type = p.action.type === 'spu_glitch' ? 'spu_glitch' : profile.id+'_roll';
        const mode = type === 'spu_glitch' ? p.id : p.id.slice(profile.id.length+1);
        assert.deepEqual(s.calls.slice(-2),[1,0].map(checkOnly => ({type,mode,...params,checkOnly})));
        assert.equal(s.history.at(-1).stamp,17);
      }
    }
    const stale = studio({profile});
    stale.engine.discSerial = 'SLUS_006.06';
    for (const p of pads) await assert.rejects(stale.run(p.id),{status:409});
    assert.deepEqual(stale.events,[]);
  });

  test(profile.id+' rolls independent textures, preserves clean sources and refuses stale Undo', async () => {
    const s = studio({profile});
    const clean = Buffer.from(s.vram);
    const pads = profile.presets.filter(p => p.action.type === 'profile_texture');
    const steps = [];
    for (const p of [...pads,pads[0]]) {
      steps.push(Buffer.from(s.vram));
      const {rect,variation} = await s.run(p.id,{},true);
      const expected = require('../profile-textures').distortAtlas(p.action.mode,readRect(clean,rect),variation);
      assert.ok(expected.equals(readRect(s.vram,rect)));
    }
    for (let i=steps.length-1; i>=0; i--) {
      await s.history[i].restorePixels();
      assert.ok(steps[i].equals(s.vram));
    }
    const {rect} = await s.run(pads[0].id);
    s.vram[(rect.y*1024+rect.x)*2] ^= 1;
    await assert.rejects(s.history.at(-1).restorePixels(),{status:409});
    await assert.rejects(s.run(pads[0].id),{status:409});
    s.engine.sessionId++;
    await assert.rejects(s.history.at(-1).restorePixels(),{status:409});
  });
}

test('Dead or Alive sends fighter and impact rolls to the right bridge handlers with the locked seed', async () => {
  const s = studio({profile:PROFILES.dead_or_alive});
  const fresh = await s.run('doa_p1_fan');
  assert.deepEqual(s.calls,[1,0].map(checkOnly => ({type:'doa_roll',mode:'p1_fan',seed:1,strength:85,checkOnly})));
  assert.equal((await s.run('doa_p1_fan',{},true)).variation.seed,2);
  await s.run('doa_crossover',fresh.variation,true);
  assert.deepEqual(s.calls.at(-1),{type:'doa_roll',mode:'crossover',seed:1,strength:85,checkOnly:0});
  await s.run('doa_ring',{seed:9817,strength:64},true);
  assert.deepEqual(s.calls.at(-1),{type:'spu_glitch',mode:'doa_ring',seed:9817,strength:64,checkOnly:0});
  assert.deepEqual(s.history,Array(4).fill({snapshot:s.before,stamp:17}));
});

test('independent arena pages reroll from their own originals and unwind in order', async () => {
  const s = studio({profile:PROFILES.dead_or_alive});
  const clean = Buffer.from(s.vram);
  const changes = [clean];
  for (const id of ['doa_crosswire','doa_rift','doa_crosswire','doa_rift']) {
    const { rect, variation, preset } = await s.run(id,{},true);
    const expected = require('../doa-texture').distortAtlas(preset.action.mode,readRect(clean,rect),variation);
    assert.ok(expected.equals(readRect(s.vram,rect)));
    changes.push(Buffer.from(s.vram));
  }
  for (let i=3;i>=0;i--) {
    await s.history[i].restorePixels();
    assert.ok(s.vram.equals(changes[i]));
  }
});

test('an arena roll restored beyond the recent cache still uses the original texture', async () => {
  const s = studio({profile:PROFILES.dead_or_alive});
  const clean = Buffer.from(s.vram);
  const {rect} = await s.run('doa_crosswire',{},true);
  const first = readRect(s.vram,rect);
  for (let i=0; i<10; i++) await s.run('doa_crosswire',{},true);
  for (let i=10; i>0; i--) await s.history[i].restorePixels();
  assert.ok(first.equals(readRect(s.vram,rect)));
  const {variation} = await s.run('doa_crosswire',{},true);
  const expected = require('../doa-texture').distortAtlas('crosswire',readRect(clean,rect),variation);
  assert.ok(expected.equals(readRect(s.vram,rect)));
  // A different stage palette invalidates even an exact cached texture.
  s.vram[(496*1024+256)*2] ^= 1;
  await assert.rejects(s.run('doa_crosswire',{},true),{status:409});
  await assert.rejects(s.history.at(-1).restorePixels(),{status:409});
});

test('a missing stage or mismatched disc leaves a Dead or Alive stack and history untouched', async () => {
  const s = studio({profile:PROFILES.dead_or_alive});
  s.gpuInfo.tpages = [];
  await assert.rejects(s.run('doa_rift'),{status:409});
  s.engine.discSerial = 'SLPS_012.89';
  for (const id of ['doa_p2_knot','doa_crosswire','doa_exchange']) {
    await assert.rejects(s.run(id),{status:409});
  }
  assert.deepEqual(s.events,['scan']);
  assert.deepEqual(s.history,[]);
});

test('Tomb Raider routes room, model and sound rolls through the bridge with one seed per press', async () => {
  const s = studio({profile:PROFILES.tomb_raider_1});
  const first = await s.run('tr1_fold');
  assert.deepEqual(s.events, ['check','save','capture','clear','apply']);
  assert.deepEqual(s.calls, [1,0].map(checkOnly => ({type:'tr1_roll',mode:'fold',seed:1,strength:85,checkOnly})));
  assert.equal((await s.run('tr1_fold',{},true)).variation.seed, 2);
  await s.run('tr1_lara_coil', {...first.variation,mode:'fold'}, true);
  assert.deepEqual(s.calls.at(-1), {type:'tr1_roll',mode:'lara_coil',seed:1,strength:85,checkOnly:0});
  await s.run('tr1_scratch', {seed:4294967295,strength:40}, true);
  assert.deepEqual(s.calls.at(-1), {type:'spu_glitch',mode:'tr1_scratch',seed:4294967295,strength:40,checkOnly:0});
  assert.deepEqual(s.history, Array(4).fill({snapshot:s.before,stamp:17}));
});

test('Tomb Raider rolls reject an unverified edition or failed layout before replacing a live layer', async () => {
  for (const id of ['tr1_shear','tr1_chime']) {
    const s = studio({profile:PROFILES.tomb_raider_1});
    s.engine.discSerial = 'SLES_000.24';
    await assert.rejects(s.run(id), {status:409});
    assert.deepEqual(s.events, []);
    s.engine.discSerial = 'SLUS_001.52';
    s.reply = () => ({ok:false,data:{error:'Level not ready'}});
    await assert.rejects(s.run(id), {status:409,message:'Level not ready'});
    assert.deepEqual(s.events, ['check']);
    assert.deepEqual(s.history, []);
  }
});

test('Ape rolls use one fresh seed per click, replay supplied options and register the Lua undo stamp', async () => {
  const s = studio();
  const a = await s.run('ape_burst');
  assert.deepEqual(s.events, ['scan','check','save','capture','clear','apply']);
  assert.deepEqual({...a.variation}, {seed:1,strength:85});
  assert.deepEqual(s.calls, [1,0].map(checkOnly => ({type:'ape_glitch', mode:'burst',seed:1,strength:85,checkOnly})));
  assert.deepEqual(s.history, [{snapshot:s.before, stamp:17}]);
  assert.equal((await s.run('ape_burst')).variation.seed, 2);
  const options = {seed:0xffffffff,strength:100};
  const replay = await s.run('ape_burst', {...options, mode:'unknown', checkOnly:1}, true);
  assert.deepEqual({...replay.variation}, options);
  assert.deepEqual(s.calls.at(-1), {type:'ape_glitch', mode:'burst', ...options, checkOnly:0});
  await s.run('ape_head', options);
  assert.deepEqual(s.calls.at(-1), {type:'ape_glitch', mode:'head', checkOnly:0});
});

test('invalid options fail before scanning, checkpointing, clearing or dispatching', async () => {
  const s = studio();
  for (const seed of [0,-1,2**32,1.5,'1',null]) await assert.rejects(s.run('ape_twist',{seed}), {status:400});
  for (const strength of [0,101,2.5,'50',null]) await assert.rejects(s.run('spu_glitch_reverse',{strength}), {status:400});
  assert.deepEqual(s.events, []);
});

test('a failed Lua preflight leaves the rack intact and a failed apply adds no undo', async () => {
  const s = studio();
  s.reply = () => ({ok:true,data:{ok:false,error:'No sample bank'}});
  await assert.rejects(s.run('spu_glitch_reverse'), {status:409,message:'No sample bank'});
  assert.deepEqual(s.events, ['check']);
  s.engine.hasDiskCheckpoint = true;
  s.reply = () => ({ok:false});
  await assert.rejects(s.run('spu_glitch_reverse',{},true), {status:409});
  assert.deepEqual(s.events, ['check','capture','apply']);
  assert.deepEqual(s.history, []);
});

test('a Lua response from the previous session cannot register an undo in the new one', async () => {
  const s = studio();
  s.reply = ({checkOnly}) => { if (!checkOnly) s.engine.sessionId++; };
  await assert.rejects(s.run('ape_burst'), {status:409});
  assert.ok(s.events.includes('apply'));
  assert.deepEqual(s.history, []);
});

test('missing checkpoint blocks writes, and a disk checkpoint allows a stacked edit', async () => {
  const s = studio();
  s.failSave = true;
  await assert.rejects(s.run('spu_glitch_splice',{},true), {status:409});
  assert.deepEqual(s.events, ['check','save']);
  s.engine.hasDiskCheckpoint = true;
  await s.run('spu_glitch_splice',{seed:1,strength:1},true);
  assert.deepEqual(s.events, ['check','save','capture','apply']);
  assert.deepEqual(s.calls.at(-1), {type:'spu_glitch',mode:'splice',seed:1,strength:1,checkOnly:0});
  assert.deepEqual(s.history, [{snapshot:s.before, stamp:17}]);
});

test('wrong sessions, discs, profiles and stale scans cannot touch the rack', async () => {
  for (const alter of [
    s => { s.engine.recovering = true; },
    s => { s.engine.activeProfile = {id:'generic'}; },
    s => { s.engine.discSerial = null; },
    s => { s.gpuInfo.discSerial = 'SCUS_000.01'; },
    s => { s.stale = true; },
    s => { s.onScan = () => s.engine.sessionId++; },
  ]) {
    const s = studio();
    alter(s);
    await assert.rejects(s.run('ape_burst'), {status:409});
    assert.ok(s.events.every(e => e === 'scan'));
  }
});

test('the second GPU scan must still be fresh, and screen buffers protect active pages', async () => {
  for (const onClear of [
    s => { s.stale = true; },
    s => { s.engine.sessionId++; },
    s => { s.extraFrames = [{x:512,y:256,width:128,height:256}]; },
  ]) {
    const s = studio();
    s.onClear = () => onClear(s);
    await assert.rejects(s.run('texture_roll_planes'), {status:409});
    assert.ok(s.events.includes('clear'));
    assert.ok(!s.events.includes('write'));
    assert.deepEqual(s.history, []);
  }
});

test('texture undo restores exact VRAM and refuses data replaced by the game', async () => {
  const s = studio();
  const clean = Buffer.from(s.vram);
  const {rect,variation} = await s.run('texture_roll_stride');
  assert.ok(!clean.equals(s.vram));
  const edited = Buffer.from(s.vram);
  await s.history[0].restorePixels();
  assert.ok(clean.equals(s.vram));
  await s.run('texture_roll_stride', variation);
  assert.ok(edited.equals(s.vram));
  s.vram[(rect.y*1024+rect.x)*2] ^= 1;
  await assert.rejects(s.history[1].restorePixels(), {status:409});
  assert.equal(s.events.filter(e => e === 'write').length, 3);
});

test('terrain rerolls use clean bytes, undo to the prior roll and reject stale or cross-session matches', async () => {
  const s = studio({atlas:true});
  const clean = Buffer.from(s.vram);
  const {rect,variation} = await s.run('ape_interleave');
  const first = Buffer.from(s.vram);
  await assert.rejects(s.run('ape_interleave', variation), {status:409});
  const second = await s.run('ape_dropout');
  const expected = require('../ape-escape').distortAtlas('dropout',readRect(clean,rect),second.variation);
  assert.ok(expected.equals(readRect(s.vram,rect)));
  await s.history[1].restorePixels();
  assert.ok(first.equals(s.vram));
  const gap = (rect.y*1024+rect.x)*2;
  s.vram[gap] ^= 1;
  await assert.rejects(s.run('ape_smear'), {status:409});
  await assert.rejects(s.history[0].restorePixels(), {status:409});
  s.vram[gap] ^= 1;
  s.engine.sessionId++;
  await assert.rejects(s.run('ape_smear'), {status:409});
  await assert.rejects(s.history[0].restorePixels(), {status:409});
  assert.equal(s.events.filter(e => e === 'write').length, 3);
  assert.equal(s.history.length, 2);
});

test('failed terrain uploads cannot seed the reroll cache or add an undo', async () => {
  const s = studio({atlas:true});
  s.onWrite = () => { throw new Error('Upload failed'); };
  await assert.rejects(s.run('ape_interleave'), /Upload failed/);
  assert.equal(s.engine.atlases, undefined);
  assert.deepEqual(s.history, []);
});

test('a session change during a terrain upload discards both the cache entry and undo', async () => {
  const s = studio({atlas:true});
  s.onWrite = () => { s.engine.sessionId++; };
  await assert.rejects(s.run('ape_interleave'), {status:409});
  assert.ok(s.events.includes('write'));
  assert.equal(s.engine.atlases, undefined);
  assert.deepEqual(s.history, []);
});
