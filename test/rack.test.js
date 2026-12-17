'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRackController, readJsonStore, writeJsonStore, normalizeRack, randomSource, countRack } = require('../rack');
const { PROFILES } = require('../profiles');
const { create: createSignal, effects } = require('../public/gt2-signal');

function fakeStudio(profile = 'generic') {
  const engine = { activeProfile: { id: profile }, circuitVram: {}, vramFxLoop: {}, ramFeedLoop: {} };
  const signal = createSignal();
  const calls = [];
  let live = { modules: [] };
  let id = 0;
  let fail;
  async function pcsxLua(name, p) {
    calls.push({ name, params: p });
    if (fail === name) {
      fail = null;
      return { ok: true, data: { ok: false, error: 'Radar target unavailable' } };
    }
    const data = { ok: true };
    if (name === 'circuit_status') Object.assign(data, structuredClone(live));
    if (name === 'circuit_clear') live = { modules: [] };
    if (name === 'circuit_mod_remove') live.modules = live.modules.filter(m => m.id !== p.id);
    if (name === 'circuit_mod_update') {
      const mod = live.modules.find(m => m.id === p.id);
      if (p.action === 'toggle') mod.enabled = !mod.enabled;
      if (p.action === 'set') {
        for (const key of ['strength', 'speed', 'spread']) if (p[key] != null) mod[key] = p[key];
      }
    }
    if (name === 'circuit_hw_set') {
      live.hwMods = { cdScratchRate: p.cd_scratch, ditherMode: p.dither, bnwMdec: !!p.bnw_mdec,
        spuInterp: p.spu_interp, spuSpeed: p.spu_speed, spuMono: !!p.spu_mono };
    }
    if (name.endsWith('_add')) {
      data.id = ++id;
      live.modules.push({ kind: name.split('_')[1], id, ...p, enabled: p.enabled !== 0, strength: p.strength ?? p.gain ?? p.depth });
    }
    if (name.endsWith('_loop')) {
      const key = name.split('_')[0] + 'Modes';
      live[key] = (live[key] || []).filter(m => m.mode !== p.mode);
      if (p.enabled) live[key].push({ mode: p.mode, speed: p.speed, strength: p.strength });
    }
    return { ok: true, data };
  }
  const controller = createRackController({
    engine, pcsxLua, ensureCheckpoint() {}, restoreCircuitVramBackups() {},
    syncCircuitVramMirror(data, ids) { if (data.modules) signal.sync(data.modules, ids); },
    getCurrentGameIdentity: () => ({ gameKey: profile }), prepareRam() {}, hasDump: () => false,
  });
  return { controller, engine, calls, signal, rejectOnce(name) { fail = name; } };
}

const gpu = fx => ({ kind: 'gpu', fx, strength: 42, speed: 0, spread: 70 });
const add = (controller, ...modules) => controller.apply({ rack: { modules }, replace: false });

function render(signal, frameNum) {
  const width = 96, height = 48;
  const pixels = Uint16Array.from({ length: width * height }, (_, i) => i * 3571 + frameNum * 7919);
  assert.ok(signal.process({ width, height, pixels, frameNum, bpp: 0 }));
  return pixels;
}

for (const scenario of ['locked', 'manual', 'duplicates', 'fresh', 'rollback']) {
  test('Chaos reroll preserves only retained video history — ' + scenario, async () => {
    const { controller, signal, rejectOnce } = fakeStudio();
    const { change } = require('../public/chaos-effects');
    const options = { intensity: 15, mode: 'video' };
    const initial = change([], { ...options, seed: scenario === 'manual' ? 71 : 4 });
    if (scenario === 'manual') initial.push(gpu('gt2_slip'));
    if (scenario === 'duplicates') {
      initial.push(gpu('wireframe'), { ...gpu('gt2_slip'), enabled: false },
        gpu('gt2_slip'), gpu('gt2_slip'), initial[1]);
    }
    const before = await add(controller, ...initial);
    const control = createSignal();
    control.sync(before.rack.modules);
    function compare(n) {
      const expected = render(control, n);
      assert.ok(render(signal, n).every((v, i) => v === expected[i]), 'frame ' + n);
    }
    for (let n = 1; n <= 4; n++) compare(n);
    const locks = ['manual', 'fresh'].includes(scenario) ? [] : ['gt2_slip'];
    const modules = change(before.rack.modules, { ...options, locks, seed: scenario === 'fresh' ? 4 : 42,
      intensity: scenario === 'fresh' ? 20 : 15 });
    const roll = () => controller.apply({ rack: { ...before.rack, modules } }, before, true, { reroll: true });
    let after;
    if (scenario === 'rollback') {
      rejectOnce('circuit_gpu_add');
      await assert.rejects(roll(), /Radar target/);
    } else {
      after = await roll();
      // The reference keeps original IDs and assigns unused IDs to fresh passes.
      control.sync(modules.map((m, i) => ({ ...m, id: m.id ?? -1 - i })));
    }
    compare(5);
    await controller.capture();
    compare(6);
    if (after && scenario !== 'fresh') {
      const slot = modules.findIndex(m => m.fx === 'gt2_slip' && m.id != null);
      const id = after.rack.modules[slot].id;
      assert.notEqual(id, modules[slot].id);
      signal.mod(id, 95, 88, 100);
      control.mod(modules[slot].id, 95, 88, 100);
    }
    compare(7);
    compare(8);
  });
}

test('clearing interleaved Chaos layers preserves feedback IDs and the moving RAM read head', async () => {
  const { controller, engine, calls } = fakeStudio();
  const { change } = require('../public/chaos-effects');
  const mix = change([], { seed: 71, intensity: 15, mode: 'video' });
  const before = await controller.apply({ rack: {
    modules: [mix[0], gpu('gt2_slip'), mix[1], gpu('gt2_mosh')],
    ramFeedLoop: { enabled: true, source: 'live', offset: 60 },
  } });
  const modules = change(before.rack.modules, { mode: 'clear' });
  engine.ramFeedLoop.offset = 94;
  calls.length = 0;
  const result = await controller.apply({ rack: { ...before.rack, modules } }, before, true);
  assert.deepEqual(result.rack.modules, modules);
  assert.deepEqual(calls.map(c => c.name), ['circuit_mod_remove', 'circuit_mod_remove', 'circuit_status']);
  assert.equal(engine.ramFeedLoop.offset, 94);
});

test('Undo removes one whole combined preset without clearing earlier modules or rewinding gameplay', async () => {
  const { controller, calls } = fakeStudio();
  const first = await add(controller, gpu('clut_rot'));
  await add(controller, gpu('wireframe'), gpu('z_reverse'));
  calls.length = 0;
  const result = await controller.undo();
  assert.equal(result.method, 'rack');
  assert.deepEqual(result.rack, first.rack);
  assert.equal(result.undoDepth, 1);
  assert.deepEqual(calls.map(c => c.name), ['circuit_status', 'circuit_mod_remove', 'circuit_mod_remove', 'circuit_status']);
  assert.deepEqual((await controller.undo()).rack.modules, []);
  assert.equal(await controller.undo(), null);
});

test('one-shot pixel undo preserves the rack and can retry an interrupted write', async () => {
  const { controller } = fakeStudio();
  const first = await add(controller, gpu('wireframe'));
  let writes = 0;
  controller.record({ ...first, restorePixels: async () => {
    if (++writes === 1) throw Error('Write interrupted');
  } });
  await assert.rejects(controller.undo(), /Write interrupted/);
  assert.equal(controller.depth, 2);
  const undone = await controller.undo();
  assert.equal(undone.pixelsRestored, true);
  assert.deepEqual(undone.rack, first.rack);
  assert.equal(controller.depth, 1);
  assert.equal(writes, 2);
});

test('Undoing a RAM edit resumes its exact rack. Unrelated or rescue snapshots remain clean.', async () => {
  const { controller } = fakeStudio();
  const first = await add(controller, gpu('clut_rot'));
  controller.recordMemory(first, 1);
  await add(controller, gpu('wireframe'));
  await controller.undo();
  assert.equal(controller.depth, 0);
  // A real undo_pop suspends all effects during memory recovery.
  await controller.apply({ rack: { modules: [] }, history: false });
  const restored = await controller.resumeMemory(1);
  assert.equal(restored.modules[0].fx, 'clut_rot');
  assert.equal(controller.depth, 1);
  assert.deepEqual((await controller.undo()).rack.modules, []);
  controller.recordMemory(first, 2);
  assert.equal(await controller.resumeMemory(999), null);
  assert.equal(await controller.resumeMemory(2), null);
  controller.recordMemory(first, 3);
  controller.clear();
  assert.equal(await controller.resumeMemory(3), null);
});

test('Parallel rack taps stay ordered and a rejected edit does not stall subsequent edits', async () => {
  const { controller } = fakeStudio();
  const results = await Promise.allSettled(['wireframe', 'unknown', 'clut_rot'].map(fx =>
    controller.serial(() => add(controller, gpu(fx)))));
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.deepEqual((await controller.capture()).rack.modules.map(m => m.fx), ['wireframe', 'clut_rot']);
  assert.deepEqual((await controller.undo()).rack.modules.map(m => m.fx), ['wireframe']);
});

test('All built-in protected GPU presets retain HUD and texture exclusions, including combinations', async () => {
  let protectedPresets = 0;
  for (const profile of Object.values(PROFILES)) {
    for (const { action } of profile.presets) {
      const bends = action.bends || [action];
      if (!bends.some(b => b.skipHud || b.skipLowTx)) continue;
      protectedPresets++;
      const { controller } = fakeStudio(profile.id);
      const original = await add(controller, ...bends.map(b => ({ kind: 'gpu', ...b })));
      const restored = await controller.apply({ rack: original.rack, seed: 42 });
      restored.rack.modules.forEach((m, i) => {
        assert.equal(m.skipHud, !!bends[i].skipHud);
        assert.equal(m.skipLowTx, !!bends[i].skipLowTx);
        assert.equal(m.speed, bends[i].speed);
      });
    }
  }
  assert.ok(protectedPresets >= 10);
});

test('Replace recalls game speed, bypassed modules, hardware and live host loops. Empty rack clears them.', async () => {
  const { controller } = fakeStudio('germs');
  const rack = {
    modules: [{ ...gpu('wireframe'), enabled: false },
      { kind: 'wave', zone: 'wild_ram', waveform: 'pulse', start: 70000, end: 80000, spread: 21 }],
    germsModes: [{ mode: 'sky_wave', speed: 2.75, strength: 38 }],
    hwMods: { spuSpeed: 123, spuMono: true, ditherMode: 2 },
    vramFxLoop: { enabled: true, mode: 'feedback', amount: 31 },
    ramFeedLoop: { enabled: true, source: 'live', offset: 123, corruptPct: 15 },
  };
  const result = await controller.apply({ rack, seed: 0 });
  assert.equal(result.seed, 0);
  assert.equal(result.rack.modules[0].enabled, false);
  assert.equal(result.rack.modules[1].start, 70000);
  assert.equal(result.rack.modules[1].spread, 21);
  assert.deepEqual(result.rack.germsModes, rack.germsModes);
  assert.deepEqual(result.rack.vramFxLoop, rack.vramFxLoop);
  assert.deepEqual(result.rack.ramFeedLoop, rack.ramFeedLoop);
  assert.equal(result.rack.hwMods.spuSpeed, 123);
  assert.equal(result.appliedCount, 6);
  const empty = await controller.apply({ rack: { modules: [] } });
  assert.equal(countRack(empty.rack), 0);
});

test('Invalid or incompatible state fails before clearing the current rack', async () => {
  const { controller, calls } = fakeStudio();
  await add(controller, gpu('wireframe'));
  calls.length = 0;
  for (const rack of [
    { modules: [gpu('unknown')] },
    { modules: [], doaModes: [{ mode: 'fighters_wave' }] },
    { modules: [], ramFeedLoop: { enabled: true, source: 'missing.bin' } },
    { modules: Array(17).fill(gpu('wireframe')) },
  ]) await assert.rejects(controller.apply({ rack }));
  assert.ok(calls.every(c => c.name === 'circuit_status'));
  assert.equal(controller.depth, 1);
});

test('Stack and Replace reject malformed GPU effect IDs without changing the rack or undo history', async () => {
  const { controller, calls } = fakeStudio();
  const before = await add(controller, gpu('wireframe'));
  calls.length = 0;
  for (const fx of [{ toString: null }, [{ toString: null }]]) {
    const rack = { modules: [gpu('clut_rot'), gpu(fx)] };
    for (const replace of [false, true]) {
      await assert.rejects(controller.apply({ rack, replace }),
        { status: 400, message: 'Unsupported gpu setting: invalid effect ID' });
    }
  }
  assert.equal(calls.length, 0);
  assert.equal(controller.depth, 1);
  assert.deepEqual((await controller.capture()).rack, before.rack);
});

test('A rejected Lua result rolls back partially installed modules without adding an undo step', async () => {
  const { controller, rejectOnce } = fakeStudio();
  await add(controller, gpu('clut_rot'));
  rejectOnce('circuit_spu_add');
  await assert.rejects(controller.apply({ rack: { modules: [gpu('wireframe'), { kind: 'spu', fx: 'fm_synth' }] } }), /Radar target/);
  assert.equal(controller.depth, 1);
  assert.deepEqual((await controller.capture()).rack.modules.map(m => m.fx), ['clut_rot']);
});

test('saved GT2 video layers keep their settings, bypass and automation in other games and the test scene', async () => {
  const modules = effects.map((fx, i) => ({ ...gpu(fx), spread: 51 + i, enabled: i !== 2 }));
  const original = normalizeRack({ modules }, 'gt2');
  for (const { id } of Object.values(PROFILES)) {
    if (id === 'synth') continue;
    const { controller, calls } = fakeStudio(id);
    const result = await controller.apply({ rack: original });
    assert.deepEqual(result.rack.modules.map(({ id, ...settings }) => settings), original.modules);
    await controller.controls(result.rack);
    const automation = calls.find(c => c.name === 'circuit_controls').params.mods;
    for (const m of modules) assert.ok(automation.includes('gpu:' + m.fx + ':'), m.fx);
    assert.deepEqual((await controller.undo()).rack.modules, []);
  }
});

test('Video Synth rejects Studio video recipes and automation before calling the bridge', async () => {
  const { controller, calls } = fakeStudio('synth');
  for (const fx of effects) {
    const rack = { modules: [gpu('vortex'), { ...gpu(fx), enabled: false }] };
    await assert.rejects(controller.apply({ rack }), { status: 409 });
    await assert.rejects(controller.controls(rack), { status: 409 });
  }
  assert.deepEqual(calls, []);
});

test('GT2 recall and rollback install bypassed geometry without activating it on the title screen', async () => {
  const { controller, calls, rejectOnce } = fakeStudio('gt2');
  const modules = [{ ...gpu('gt2_car'), enabled: false }, gpu('gt2_chrome')];
  await controller.apply({ rack: { modules } });
  rejectOnce('circuit_gpu_add');
  await assert.rejects(controller.apply({ rack: { modules: [gpu('gt2_wheels')] } }), /Radar target/);
  const cars = calls.filter(c => c.name === 'circuit_gpu_add' && c.params.fx === 'gt2_car');
  assert.deepEqual(cars.map(c => c.params.enabled), [0, 0]);
  assert.ok(!calls.some(c => c.name === 'circuit_mod_update' && c.params.action === 'toggle'));
  assert.deepEqual((await controller.capture()).rack.modules.map(m => [m.fx, m.enabled]),
    [['gt2_car', false], ['gt2_chrome', true]]);
  assert.equal(controller.depth, 1);
});

test('Fast controls use one bridge request with stable identities, not transient IDs', async () => {
  const { controller, calls } = fakeStudio('dead_or_alive');
  await controller.controls({
    modules: [{ ...gpu('clut_rot'), id: 87, skipHud: true }],
    doaModes: [{ mode: 'p1_wave', strength: 33, speed: 1.25 }],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'circuit_controls');
  assert.equal(calls[0].params.mods, 'gpu:clut_rot:1:0,42,0,70,1');
  assert.equal(calls[0].params.modes, 'doaModes,p1_wave,33,1.25');
  assert.equal(controller.depth, 0);
});

test('A slider undo preserves module IDs. Repeated automation frames do not freeze RAM scrolling.', async () => {
  const { controller, engine, calls } = fakeStudio();
  const result = await add(controller, gpu('wireframe'));
  const before = await controller.capture();
  before.rack.modules[0].strength = 28;
  before.rack.modules[0].spread = 55;
  controller.record(before);
  calls.length = 0;
  const restored = await controller.undo();
  assert.equal(restored.rack.modules[0].strength, 28);
  assert.equal(restored.rack.modules[0].spread, 55);
  assert.equal(restored.rack.modules[0].id, result.rack.modules[0].id);
  assert.ok(!calls.some(c => c.name === 'circuit_mod_remove'));
  const rack = { ...restored.rack, ramFeedLoop: { enabled: true, source: 'live', offset: 45 } };
  await controller.controls(rack);
  assert.equal(engine.ramFeedLoop.offset, 45);
  engine.ramFeedLoop.offset = 100;
  await controller.controls(rack);
  assert.equal(engine.ramFeedLoop.offset, 100);
  rack.ramFeedLoop.offset = 60;
  await controller.controls(rack);
  assert.equal(engine.ramFeedLoop.offset, 60);
});

test('Equal host seeds produce equal effect choices and failed bridge calls leave the prior seed intact', async () => {
  const { controller, rejectOnce } = fakeStudio();
  const rng = randomSource(1);
  assert.equal(rng.next() * 4294967296, 270369);
  for (const seed of [0, 92, 4294967295]) {
    await controller.seed(seed);
    const first = Array.from({length: 8}, controller.random.next);
    await controller.seed(seed);
    assert.deepEqual(first, Array.from({length: 8}, controller.random.next));
  }
  rejectOnce('glitch_seed');
  await assert.rejects(controller.seed(8));
  assert.equal(controller.random.seed, 4294967295);
  await assert.rejects(controller.seed(-1));
  assert.equal(normalizeRack({ modules: [] }).modules.length, 0);
});

test('Catalog replacement verifies writes, recovers the previous revision and refuses two corrupt files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scph-rack-'));
  const file = path.join(dir, 'catalog.json');
  t.after(() => {
    for (const f of [file, file + '.bak']) if (fs.existsSync(f)) fs.unlinkSync(f);
    fs.rmdirSync(dir);
  });
  assert.deepEqual(readJsonStore(file, []), []);
  writeJsonStore(file, [{ name: 'First' }]);
  writeJsonStore(file, [{ name: 'Second' }]);
  assert.deepEqual(readJsonStore(file, []), [{ name: 'Second' }]);
  fs.writeFileSync(file, '{');
  assert.deepEqual(readJsonStore(file, []), [{ name: 'First' }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), [{ name: 'First' }]);
  fs.writeFileSync(file, '{}');
  fs.writeFileSync(file + '.bak', 'bad json');
  assert.throws(() => readJsonStore(file, []), /Cannot read/);
  assert.throws(() => writeJsonStore(file, []), /Cannot read/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
  assert.equal(fs.readdirSync(dir).length, 2);
});
