'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const GpuEffects = require('./public/gpu-effects');

// File replacement always happens on the same filesystem. Never promote an
// unreadable primary over a working backup or turn an invalid catalog into [].
function atomicWrite(file, data) {
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.readFileSync(temp, 'utf8') !== data) throw new Error('Save verification failed');
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function readRevision(file, fallback) {
  let error;
  for (const source of [file, file + '.bak']) {
    try {
      const text = fs.readFileSync(source, 'utf8');
      const value = JSON.parse(text);
      if (!value || typeof value !== 'object' || (fallback != null && Array.isArray(value) !== Array.isArray(fallback))) {
        throw new Error('Unexpected JSON structure');
      }
      return { value, text, source };
    } catch (e) {
      if (e.code !== 'ENOENT') error ||= e;
    }
  }
  if (error) throw new Error('Cannot read ' + path.basename(file) + ' or its backup. ' + error.message);
  return { value: fallback };
}

function readJsonStore(file, fallback) {
  const revision = readRevision(file, fallback);
  if (revision.source && revision.source !== file) {
    console.warn('Recovering ' + path.basename(file) + ' from its backup');
    atomicWrite(file, revision.text);
  }
  return revision.value;
}

function writeJsonStore(file, value) {
  if (!value || typeof value !== 'object') throw new Error('Expected a JSON object or array');
  const text = JSON.stringify(value, null, 2);
  const revision = readRevision(file, value);
  if (revision.source === file && revision.text === text && fs.existsSync(file + '.bak')) return;
  if (revision.source === file) atomicWrite(file + '.bak', revision.text);
  atomicWrite(file, text);
  // Seed the backup on first use, then retain the prior known good revision.
  if (!revision.source) atomicWrite(file + '.bak', text);
}

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

function parseSeed(seed) {
  check(Number.isInteger(seed) && seed >= 0 && seed <= 0xFFFFFFFF, 'Seed must be a 32-bit unsigned integer');
  return seed;
}

// Match the Lua bridge's xorshift32 for deterministic effect choices. File
// names, timestamps and unrelated user actions never advance this generator.
function randomSource(initial = 0x1337BEEF) {
  let seed, state;
  function reset(value) {
    seed = parseSeed(value);
    state = seed || 0xCAFEBABE;
  }
  reset(initial);
  return {
    reset,
    get seed() { return seed; },
    next() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    },
  };
}

const limits = { gpu: 16, wave: 12, cable: 12, vram: 8, spu: 10 };
const profiles = { tr1Modes: 'tomb_raider_1', doaModes: 'dead_or_alive', germsModes: 'germs' };
const hardwareDefaults = { cdScratchRate: 0, ditherMode: 1, bnwMdec: false, spuInterp: 2, spuSpeed: 100, spuMono: false };
const options = {
  vram: 'rgb555_twist hsync_tear vram_ghost screen_bleed pixel_drip',
  spu: 'pitch_melt reverb_cavern fm_synth noise_crush adsr_drone loop_hijack vram_to_spu',
  zone: 'gte_matrices hot_motion vertex_clusters scratchpad wild_ram',
  waveform: 'sine saw pulse bitrot gravity mirror',
  source: 'spu_audio ext_bass ext_mid ext_high ext_beat joypad ram_motion cpu_pc dual_lfo',
  dest: 'gpu_tpage_hijack gpu_clut_rot gpu_uv_barcode gpu_poly_bitcrush gpu_subtractive gpu_shatter gpu_vortex gpu_wireframe gpu_hsync gpu_void_sky gpu_uv_tpage gpu_gouraud gpu_spikes vram_clut vram_tex_feed ram_crosswire spu_pitch spu_reverb spu_fm_noise',
  mode: 'mix xor add',
  target: 'auto palettes textures',
  tr1Modes: 'rooms_bitrot lara_fracture rooms_melt rooms_wave rooms_spike lara_warp lara_bighead objects_warp lighting_disco lighting_horror',
  doaModes: 'skeleton_snap fighters_bitrot skeleton_wave skeleton_melt p1_melt p1_wave p1_spike p2_melt p2_wave p2_spike giant_limbs fighters_wave fighters_melt fighters_spike',
  germsModes: 'arch_bitrot arch_melt arch_spike arch_wave props_fracture props_melt props_wave giant_props sky_melt sky_wave',
};
function choice(key, value) {
  check(options[key].split(' ').includes(value), 'Unsupported ' + key + ' setting: ' + value);
  return value;
}

function numeric(value, min, max, fractional = false) {
  check(Number.isFinite(value), 'Invalid numeric rack setting');
  return Math.max(min, Math.min(max, fractional ? value : Math.round(value)));
}

function describeGpuEffectId(fx) {
  // A saved JSON object can shadow toString, even inside an array.
  try { return String(fx); }
  catch { return 'invalid effect ID'; }
}

function validateGpuEffect(fx, profileId) {
  const effect = GpuEffects.lookup(fx);
  check(effect, 'Unsupported gpu setting: ' + describeGpuEffectId(fx));
  check(!effect.profile || effect.profile === profileId, 'Load Gran Turismo 2 to use this effect.', 409);
  check(effect.family !== 'video' || profileId !== 'synth', 'Start a game or the 3D Test Scene to use Studio video effects.', 409);
  return fx;
}

function normalizeModule(m, profileId) {
  check(m && Object.hasOwn(limits, m.kind), 'Unsupported rack module');
  const out = { kind: m.kind, enabled: m.enabled !== false };
  if (Number.isInteger(m.id)) out.id = m.id;
  if (m.label) out.label = String(m.label).replace(/[\x00-\x1F]/g, ' ').slice(0, 120);
  const defaults = { gpu: 65, wave: 55, cable: 75, vram: 65, spu: 70 };
  out.strength = numeric(m.strength ?? defaults[m.kind], ['gpu', 'wave'].includes(m.kind) ? 1 : 5, 100);
  if (m.kind !== 'cable') out.speed = numeric(m.speed ?? (['spu', 'vram'].includes(m.kind) ? 40 : 35), m.kind === 'wave' ? 1 : 0, 100);
  if (m.kind === 'wave') {
    out.zone = choice('zone', m.zone);
    out.waveform = choice('waveform', m.waveform);
    out.spread = numeric(m.spread ?? m.count ?? 24, 1, 400);
    out.start = numeric(m.start ?? 0x80000, 0x10000, 0x1FFFF0);
    out.end = numeric(m.end ?? 0x1EFFFF, out.start + 8, 0x1FFFFC);
    if (m.count != null) out.count = numeric(m.count, 1, 400);
  } else if (m.kind === 'cable') {
    out.source = choice('source', m.source);
    out.dest = choice('dest', m.dest);
    out.mode = choice('mode', m.mode || 'mix');
  } else {
    out.fx = m.kind === 'gpu' ? validateGpuEffect(m.fx, profileId) : choice(m.kind, m.fx);
    if (m.kind === 'gpu') {
      out.spread = numeric(m.spread ?? 100, 5, 100);
      out.skipHud = Boolean(m.skipHud);
      out.skipLowTx = Boolean(m.skipLowTx);
    }
    if (m.kind === 'vram') out.target = choice('target', m.target || 'auto');
  }
  return out;
}

function normalizeHostLoop(input, isRam) {
  if (!input?.enabled) return { enabled: false };
  const result = { enabled: true };
  const bounds = {
    x: [0, 1023], y: [0, 511], width: [1, 1024], height: [1, 512], xorMask: [0, 65535],
    ...(isRam
      ? { offset: [0, 0x1FFFFF], stride: [1, 256], scrollSpeed: [-0x200000, 0x200000], bitShift: [0, 15], corruptPct: [0, 100] }
      : { srcX: [0, 1023], srcY: [0, 511], amount: [0, 100], shift: [0, 15], driftX: [-1024, 1024], driftY: [-512, 512], blockSize: [4, 128] }),
  };
  for (const [key, range] of Object.entries(bounds)) {
    if (input[key] != null) result[key] = numeric(input[key], ...range);
  }
  if (isRam) {
    check(typeof input.source === 'string' && /^[\w.-]+$/.test(input.source) && !/^\.+$/.test(input.source), 'Invalid RAM feed source');
    result.source = input.source;
  } else {
    check(typeof input.mode === 'string' && /^\w{1,40}$/.test(input.mode), 'Invalid video effect');
    result.mode = input.mode;
  }
  return result;
}

function normalizeRack(rack, profileId) {
  check(rack && Array.isArray(rack.modules), 'Rack must contain a modules array');
  const result = { modules: rack.modules.map(m => normalizeModule(m, profileId)) };
  for (const [key, profile] of Object.entries(profiles)) {
    const modes = rack[key] ?? [];
    check(Array.isArray(modes), 'Invalid game mode list');
    check(!modes.length || profile === profileId, 'Load the ' + profile + ' profile before applying these game-specific effects', 409);
    result[key] = modes.map(m => ({
      mode: choice(key, m.mode),
      strength: numeric(m.strength ?? (key === 'tr1Modes' ? 55 : 60), 1, 100),
      speed: numeric(m.speed ?? (key === 'doaModes' ? 1.3 : 1.2), 0.2, 5, true),
    }));
    check(new Set(result[key].map(m => m.mode)).size === modes.length, 'Repeated game mode');
    result[key].sort((a,b) => a.mode.localeCompare(b.mode));
  }
  const hw = { ...hardwareDefaults, ...rack.hwMods };
  result.hwMods = {
    cdScratchRate: numeric(hw.cdScratchRate, 0, 100), ditherMode: numeric(hw.ditherMode, 0, 2),
    bnwMdec: Boolean(hw.bnwMdec), spuInterp: numeric(hw.spuInterp, 0, 3),
    spuSpeed: numeric(hw.spuSpeed, 25, 250), spuMono: Boolean(hw.spuMono),
  };
  result.vramFxLoop = normalizeHostLoop(rack.vramFxLoop, false);
  result.ramFeedLoop = normalizeHostLoop(rack.ramFeedLoop, true);
  return result;
}

function countRack(rack) {
  const modes = Object.keys(profiles).reduce((count, key) => count + (rack[key]?.length || 0), 0);
  return rack.modules.length + modes + Number(Boolean(rack.vramFxLoop?.enabled)) + Number(Boolean(rack.ramFeedLoop?.enabled))
    + Number(Object.keys(hardwareDefaults).some(key => rack.hwMods?.[key] != null && rack.hwMods[key] !== hardwareDefaults[key]));
}

function hardwareParams(hw) {
  return {
    cd_scratch: hw.cdScratchRate, dither: hw.ditherMode, bnw_mdec: +hw.bnwMdec,
    spu_interp: hw.spuInterp, spu_speed: hw.spuSpeed, spu_mono: +hw.spuMono,
  };
}

function moduleParams(m) {
  switch (m.kind) {
    case 'gpu': return { fx: m.fx, strength: m.strength, speed: m.speed, spread: m.spread, skipLowTx: +m.skipLowTx, skipHud: +m.skipHud, label: m.label };
    case 'wave': return { zone: m.zone, waveform: m.waveform, depth: m.strength, speed: m.speed, spread: m.spread, start: m.start, end: m.end };
    case 'cable': return { source: m.source, dest: m.dest, gain: m.strength, mode: m.mode };
    case 'vram': return { fx: m.fx, strength: m.strength, speed: m.speed, target: m.target };
    case 'spu': return { fx: m.fx, strength: m.strength, speed: m.speed };
  }
}

// Numeric faders and bypass are editable without rebuilding a module. In
// particular, keep a wave's actual RAM targets intact on slider undo.
function routingIdentity(m) {
  const params = moduleParams(m);
  for (const key of ['strength', 'depth', 'gain', 'speed']) delete params[key];
  if (m.kind === 'gpu') delete params.spread;
  return JSON.stringify(params);
}

// Compact, ordered payload for a single PCSX request per automation frame.
// Lua checks the identities before mutating anything. IDs can change on recall.
function controlParams(rack) {
  const rows = [];
  for (const kind of Object.keys(limits)) {
    for (const m of rack.modules.filter(mod => mod.kind === kind)) {
      const signature = kind === 'wave' ? m.zone + ':' + m.waveform
        : kind === 'cable' ? m.source + ':' + m.dest + ':' + m.mode
        : kind === 'vram' ? m.fx + ':' + m.target
        : kind === 'gpu' ? m.fx + ':' + (+m.skipHud) + ':' + (+m.skipLowTx)
        : m.fx;
      rows.push([kind + ':' + signature, m.strength, m.speed ?? 0, m.spread ?? 0, +m.enabled].join(','));
    }
  }
  const modes = [];
  for (const key of Object.keys(profiles)) {
    for (const m of rack[key]) modes.push([key, m.mode, m.strength, m.speed].join(','));
  }
  return { mods: rows.join(';'), modes: modes.join(';'), ...hardwareParams(rack.hwMods) };
}

function createRackController({ engine, pcsxLua, ensureCheckpoint, syncCircuitVramMirror, getCurrentGameIdentity,
  restoreCircuitVramBackups, prepareRam, hasDump }) {
  const history = [];
  const memory = new Map();
  const random = randomSource();
  let feedOffset;
  let queue = Promise.resolve();

  function serial(fn) {
    const job = queue.then(fn);
    queue = job.catch(() => {});
    return job;
  }

  async function call(name, params, method, label = name) {
    const r = await pcsxLua(name, params, method);
    check(r.ok && r.data?.ok, label + ' — ' + (r.data?.error || 'PS1 bridge request failed'),
      r.status >= 400 && r.status <= 599 ? r.status : 502);
    return r.data;
  }

  async function capture({ previousVideoIds, sync = true } = {}) {
    const data = await call('circuit_status', {}, 'GET');
    const rack = normalizeRack({ ...data, vramFxLoop: engine.vramFxLoop, ramFeedLoop: engine.ramFeedLoop }, engine.activeProfile.id);
    if (sync) syncCircuitVramMirror(data, previousVideoIds);
    return { rack, seed: random.seed, gameKey: getCurrentGameIdentity().gameKey, undoStamp: data.undoStamp || 0 };
  }

  async function seed(value) {
    await call('glitch_seed', { seed: parseSeed(value) });
    random.reset(value);
    engine.vramFxLoop.tick = 0;
    return value;
  }

  function record(before) {
    history.push(before);
    if (history.length > 48) history.shift();
  }

  // The bridge owns six full memory snapshots. Keep only their corresponding
  // settings and the edits made between them. Never replay automatically on a
  // crash or restore settings against an unrelated rewind-ring fallback.
  function recordMemory(before, stamp) {
    if (!stamp || stamp <= before.undoStamp) return;
    memory.set(stamp, { before, edits: history.splice(0) });
    if (memory.size > 6) memory.delete(memory.keys().next().value);
  }

  async function resumeMemory(stamp) {
    const entry = memory.get(stamp);
    if (!entry || entry.before.gameKey !== getCurrentGameIdentity().gameKey) {
      clear();
      return null;
    }
    memory.delete(stamp);
    const { before, edits } = entry;
    const result = countRack(before.rack) ? await apply({ ...before, history: false }, undefined, true) : null;
    history.splice(0, history.length, ...edits);
    return result?.rack;
  }

  function clear() {
    memory.clear();
    history.length = 0;
    feedOffset = undefined;
  }

  function checkSource(rack) {
    const source = rack.ramFeedLoop.source;
    if (source && source !== 'live') check(hasDump(source), 'Missing RAM dump: ' + source, 409);
  }

  function setLoops(rack, replace, unchanged) {
    for (const key of ['vramFxLoop', 'ramFeedLoop']) {
      // The live RAM read head can advance during a series of bridge calls.
      if (unchanged && JSON.stringify(rack[key]) === JSON.stringify(unchanged[key])) continue;
      if (replace || rack[key].enabled) {
        Object.assign(engine[key], rack[key]);
        if (key === 'ramFeedLoop') feedOffset = rack[key].offset;
      }
    }
  }

  async function controls(input) {
    const rack = normalizeRack(input, engine.activeProfile.id);
    checkSource(rack);
    const data = await call('circuit_controls', controlParams(rack));
    syncCircuitVramMirror(data);
    for (const key of ['vramFxLoop', 'ramFeedLoop']) {
      if (!input[key]) continue;
      // Start at the saved offset or honor a scrub, but never reset a
      // moving read head on every frame of an unrelated fader gesture.
      const { offset, ...values } = rack[key];
      if (key === 'ramFeedLoop') {
        if (offset != null && (!engine[key].enabled || values.source !== engine[key].source || offset !== feedOffset)) {
          values.offset = offset;
        }
        feedOffset = offset;
      }
      Object.assign(engine[key], values);
    }
    return { ok: true };
  }

  async function install(rack, current, replace, newSeed, preserve = false, reroll = false) {
    // Only the server-built Chaos plan carries trusted IDs. Pair each retained
    // slot with its actual bridge ID, including when a prefix stays in place.
    const previousVideoIds = reroll ? new Map() : undefined;
    function remember(m, id) {
      if (previousVideoIds && m.kind === 'gpu' && m.enabled && m.id != null &&
          GpuEffects.lookup(m.fx)?.family === 'video') previousVideoIds.set(id, m.id);
    }
    const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
    if (replace && !preserve) {
      engine.vramFxLoop.enabled = false;
      engine.ramFeedLoop.enabled = false;
      engine.circuitVram.vramFx = [];
      engine.circuitVram.vramCables = [];
      await restoreCircuitVramBackups();
      await call('circuit_clear', { restore: 1 });
    }
    if (newSeed != null && (!preserve || newSeed !== random.seed)) await seed(newSeed);
    for (const kind of Object.keys(limits)) {
      const prev = current.modules.filter(m => m.kind === kind);
      const next = rack.modules.filter(m => m.kind === kind);
      let keep = 0;
      if (preserve) {
        // Undo a stacked bend by removing just that bend. Leave the phases,
        // active texture feedback and selected RAM targets of earlier FX intact.
        const removed = [];
        for (const from of prev) {
          const to = next[keep];
          if (!to || routingIdentity(from) !== routingIdentity(to)) {
            removed.push(from);
            // Clearing Chaos can leave manual feedback layers between its
            // slots. Keep their bridge IDs and accumulated frames in place.
            if (kind === 'gpu') continue;
            removed.push(...prev.slice(keep + 1));
            break;
          }
          if (from.enabled !== to.enabled) await call('circuit_mod_update', { id: from.id, action: 'toggle' });
          if (from.strength !== to.strength || from.speed !== to.speed || from.spread !== to.spread) {
            await call('circuit_mod_update', { id: from.id, action: 'set', strength: to.strength,
              speed: to.speed, spread: to.kind === 'gpu' ? to.spread : undefined });
          }
          remember(to, from.id);
          keep++;
        }
        for (const m of removed.reverse()) await call('circuit_mod_remove', { id: m.id });
      }
      for (const m of next.slice(keep)) {
        const params = moduleParams(m);
        // A rack edit has its own undo step. Never push a duplicate RAM step.
        if (kind === 'cable') params.rack_edit = 1;
        // Reinstall a bypassed model even if the replay has already ended.
        // It won't need valid geometry until the user re-enables it.
        if (!m.enabled && kind === 'gpu' && GpuEffects.lookup(m.fx)?.family === 'geometry') params.enabled = 0;
        const data = await call('circuit_' + m.kind + '_add', params, 'POST', m.label || m.fx || m.kind);
        remember(m, data.id);
        if (!m.enabled && params.enabled !== 0) await call('circuit_mod_update', { id: data.id, action: 'toggle' });
      }
    }
    for (const key of Object.keys(profiles)) {
      const handler = key.replace('Modes', '_loop');
      if (replace) {
        for (const m of current[key]) {
          if (!rack[key].some(n => n.mode === m.mode)) await call(handler, { enabled: 0, mode: m.mode });
        }
      }
      for (const m of rack[key]) {
        if (preserve && current[key].some(n => same(m, n))) continue;
        await call(handler, { enabled: 1, stack: 1, ...m }, 'POST', m.mode);
      }
    }
    const writeHardware = preserve ? !same(rack.hwMods, current.hwMods) : replace || !same(rack.hwMods, hardwareDefaults);
    if (writeHardware) {
      await call('circuit_hw_set', hardwareParams(rack.hwMods));
    }
    setLoops(rack, replace, preserve && current);
    return capture({ previousVideoIds });
  }

  async function apply({ rack: input, seed: newSeed, replace = true, history: saveHistory = true, gesture }, before, preserve = false, { reroll = false } = {}) {
    const rack = normalizeRack(input, engine.activeProfile.id);
    checkSource(rack);
    if (newSeed != null) parseSeed(newSeed);
    before ||= await capture();
    for (const [kind, max] of Object.entries(limits)) {
      const count = rack.modules.concat(replace ? [] : before.rack.modules).filter(m => m.kind === kind).length;
      check(count <= max, 'Rack limit is ' + max + ' ' + kind + ' modules. Remove some or use Replace.', 409);
    }
    if (!preserve) {
      await ensureCheckpoint();
      if (rack.modules.some(m => m.dest === 'ram_crosswire' || ['wild_ram', 'hot_motion'].includes(m.zone))) await prepareRam();
    }
    try {
      const after = await install(rack, before.rack, replace, newSeed, preserve, reroll);
      if (saveHistory) record({ ...before, gesture: typeof gesture === 'string' ? gesture.slice(0,64) : undefined });
      return { ok: true, appliedCount: countRack(rack), ...after };
    } catch (error) {
      // A failed bridge call may have changed part of a rack. Roll back to the
      // last confirmed configuration, and surface any failure to do so.
      try {
        // Keep rendering the original layers until recovery is complete.
        const partial = await capture({ sync: !reroll });
        await install(before.rack, partial.rack, true, before.seed, true, reroll);
      } catch (rollbackError) {
        error.message += ' • Rack recovery failed: ' + rollbackError.message;
      }
      throw error;
    }
  }

  async function undo() {
    const previous = history.at(-1);
    if (!previous) return null;
    check(previous.gameKey === getCurrentGameIdentity().gameKey, 'The previous edit belongs to a different game.', 409);
    const result = await apply({ ...previous, replace: true, history: false }, undefined, true);
    if (previous.restorePixels) await previous.restorePixels();
    history.pop();
    return { ...result, method: 'rack', pixelsRestored: !!previous.restorePixels, gesture: previous.gesture, undoDepth: history.length };
  }

  return { capture, apply, controls, undo, seed, random, record, serial, recordMemory, resumeMemory, clear,
    get depth() { return history.length; },
  };
}

module.exports = { readJsonStore, writeJsonStore, randomSource, countRack, validateGpuEffect, normalizeRack, createRackController };
