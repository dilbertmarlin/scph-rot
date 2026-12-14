'use strict';

// Scans and profile operations are read-only for the emulator. Only the
// explicit VRAM editor commit writes, and it never targets RAM.
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { buffers } = require('./public/vram-map');

const RAM = 0x200000;
const PAGE = 4096;
const hex = n => n.toString(16).toUpperCase().padStart(6, '0');
const inRange = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width &&
  a.y < b.y + b.height && b.y < a.y + a.height;

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function validRect({ x, y, width, height }) {
  return inRange(x, 0, 1023) && inRange(y, 0, 511) &&
    inRange(width, 1, 1024 - x) && inRange(height, 1, 512 - y);
}

function ramCandidate(category, name, start, end, evidence, score) {
  return { kind: 'ram', category, name, start, end, evidence, score };
}

function best(items, limit = 8) {
  return items.sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ score, ...item }) => item);
}

// Count bytes changed at either sample interval. The heatmap covers all 2 MiB.
// For each hot page select its most active 256-byte window, excluding boot and stack.
function activityScan(a, b, c) {
  const heat = [], candidates = [];
  let changed = 0;
  for (let p = 0; p < RAM; p += PAGE) {
    let total = 0, count = 0, start = p;
    for (let q = p; q < p + PAGE; q += 256) {
      let n = 0;
      for (let i = q; i < q + 256; i++) {
        if (a[i] !== b[i] || b[i] !== c[i]) n++;
      }
      if (n > count) { count = n; start = q; }
      total += n;
    }
    heat.push(total);
    changed += total;
    if (count && p >= 0x10000 && p < 0x1f0000) {
      candidates.push(ramCandidate('activity', 'Motion ' + hex(start), start, start + 255,
        count + ' of 256 bytes changed', count * PAGE + total));
    }
  }
  return { heat, changed, activity: best(candidates) };
}

// A common SVECTOR layout has three signed 16-bit values and a padding word.
// Require a varied run across at least two axes, then prioritize moving points.
function geometryScan(a, b, c, scene, synth) {
  const candidates = [];
  if (scene?.active && !synth && inRange(scene.meshAddr, 0, RAM - 8) &&
      inRange(scene.meshBytes, 8, RAM - scene.meshAddr)) {
    candidates.push(ramCandidate('geometry', 'Live scene mesh', scene.meshAddr,
      scene.meshAddr + scene.meshBytes - 1, 'Address reported by the 3D test scene', Infinity));
  }
  const v = new DataView(c.buffer, c.byteOffset, RAM);
  for (const offset of [0, 4]) {
    let start, count = 0, moved = 0, varied = 0, firstX, firstY, firstZ;
    for (let i = 0x10000 + offset; i <= 0x1f0000 + offset; i += 8) {
      const x = v.getInt16(i, true), y = v.getInt16(i + 2, true), z = v.getInt16(i + 4, true);
      if (i + 8 <= 0x1f0000 && v.getInt16(i + 6, true) === 0 &&
          (x || y || z) && Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 8192) {
        if (!count) { start = i; firstX = x; firstY = y; firstZ = z; }
        varied |= (x !== firstX ? 1 : 0) | (y !== firstY ? 2 : 0) | (z !== firstZ ? 4 : 0);
        for (let j = i; j < i + 6; j++) {
          if (a[j] !== b[j] || b[j] !== c[j]) { moved++; break; }
        }
        count++;
      } else {
        if (count >= 8 && (!synth || moved) && (varied & (varied - 1))) {
          candidates.push(ramCandidate('geometry', 'XYZ ' + hex(start), start, i - 1,
            count + ' padded XYZ triples · ' + moved + ' moved', count + moved * 4 + (moved ? 512 : 0)));
        }
        count = 0; moved = 0; varied = 0;
      }
    }
  }
  return best(candidates);
}

// GPU polygon commands store RGB in the three low bytes of their first word.
// Match packet length, aligned next link and command. Never suggest the opcode.
function lightingScan(a, b, c) {
  const v = new DataView(c.buffer, c.byteOffset, RAM);
  const colors = new Map();
  for (let i = 0x10000; i < 0x1f0000 - 52; i += 4) {
    const op = c[i + 7];
    if ((op & 0xe0) !== 0x20) continue;
    const vertices = (op & 8) ? 4 : 3;
    const words = vertices + ((op & 16) ? vertices : 1) + ((op & 4) ? vertices : 0);
    if (c[i + 3] !== words) continue;
    const next = v.getUint32(i, true) & 0xffffff;
    if (next !== 0xffffff && (next < 0x10000 || next >= RAM || next % 4)) continue;
    const start = i + 4;
    const [r, g, blue] = [c[start], c[start + 1], c[start + 2]];
    let moving = false;
    for (let j = start; j < start + 3; j++) moving ||= a[j] !== b[j] || b[j] !== c[j];
    const score = (moving ? 8 : 0) + (op & 16 ? 4 : 0) + (r || g || blue ? 1 : 0);
    const page = i >> 12;
    if (!colors.has(page) || score > colors.get(page).score) {
      const label = (op & 16) ? 'Gouraud' : 'Flat';
      colors.set(page, ramCandidate('lighting', label + ' tint ' + hex(start), start, start + 2,
        'GPU RGB ' + [r, g, blue].join(' / ') + (moving ? ' · changing' : ''), score));
    }
  }
  return best([...colors.values()]);
}

function textureScan(vram, gpu = {}, targets = []) {
  const screen = targets.find(t => t.id === 'screen');
  const frames = [...(gpu.framebuffers || []), screen?.rect, screen?.secondary].filter(Boolean);
  const candidates = [];
  function add(rect, name, evidence, score) {
    if (!validRect(rect) || frames.some(f => overlap(f, rect))) return;
    candidates.push({ kind: 'vram', category: 'texture', ...rect, name, evidence, score });
  }
  const pal = gpu.cluts;
  if (pal?.count) {
    add({ x: pal.x, y: pal.y, width: Math.min(pal.width, 1024 - pal.x), height: Math.min(pal.height, 512 - pal.y) },
      'Palette bank', pal.count + ' palette references', Infinity);
  }
  for (const page of gpu.tpages || []) {
    if (!inRange(page.bpp, 0, 2)) continue;
    const { x, y, w, h, count } = page;
    add({ x, y, width: Math.min(w, 1024 - x), height: Math.min(h, 512 - y) },
      [4, 8, 15][page.bpp] + '-bit page ' + x + ', ' + y, count + ' polygon references', 1024 + count);
  }
  // Fall back to diverse nonempty tiles for games without recognizable GPU packets.
  const view = new DataView(vram.buffer, vram.byteOffset, 1024 * 512 * 2);
  for (let y = 0; y < 512; y += 128) {
    for (let x = 0; x < 1024; x += 64) {
      const rect = { x, y, width: 64, height: 128 };
      if (candidates.some(page => overlap(page, rect))) continue;
      const unique = new Set();
      let filled = 0;
      for (let row = y; row < y + 128; row += 3) {
        for (let col = x; col < x + 64; col += 3) {
          const value = view.getUint16((row * 1024 + col) * 2, true);
          if (value) { filled++; unique.add(value); }
        }
      }
      if (filled > 64 && unique.size >= 12) {
        add(rect, 'Tile ' + x + ', ' + y, unique.size + ' distinct sampled words', unique.size);
      }
    }
  }
  return best(candidates, 12);
}

// Keep a byte only if it was quiet at rest and moved on every action pass.
// The worker returns a mask so repeated comparisons never retain RAM dumps.
function compareMotion(samples, previous) {
  if (samples.length < 2 || samples.some(s => s.length < RAM)) throw Error('Incomplete RAM sample');
  const mask = new Uint8Array(RAM), heat = Array(RAM / PAGE).fill(0), hits=[];
  let changed = 0;
  for (let start=0x10000; start<0x1f0000; start+=64) {
    let count=0, first, last;
    for(let i=start;i<start+64;i++) {
      if(previous && !previous[i]) continue;
      let moved=false;
      for(let t=1;t<samples.length;t++) if(samples[t][i]!==samples[t-1][i]) { moved=true;break; }
      if (!previous) { mask[i]=Number(!moved);continue; }
      if (!moved) continue;
      mask[i]=1; first??=i; last=i;
      count++;changed++;heat[i>>12]++;
    }
    if(count) {
      const lo=first & ~3, hi=last | 3;
      hits.push(ramCandidate('activity','Action '+hex(lo),lo,hi,
        count+' bytes moved only during the action',count + count/(hi-lo+1)));
    }
  }
  return { mask, heat, changed, activity: best(hits, 16) };
}

function analyze({ samples, vram, gpu, targets, scene, synth = false, compare, previous }) {
  if (compare) return compareMotion(samples, previous);
  if (samples.length !== 3 || samples.some(s => s.length < RAM) || (!synth && (!vram || vram.length < 1024 * 512 * 2))) {
    throw new Error('Incomplete emulator memory sample');
  }
  return {
    ...activityScan(...samples),
    geometry: geometryScan(...samples, scene, synth),
    lighting: lightingScan(...samples),
    // Synth feedback uses two known pages and has no texture atlas.
    texture: synth ? buffers.map(({ label, rect }) => ({
      kind: 'vram', category: 'texture', ...rect, name: label, evidence: 'Alternating display and drawing page',
    })) : textureScan(vram, gpu, targets),
  };
}

// Keep full-memory walks off the WebSocket video thread. Only one scan runs at a time.
if (!isMainThread && workerData?.type === 'scph-rot-lab') {
  parentPort.postMessage(analyze(workerData));
}

function scanWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { ...data, type: 'scph-rot-lab' } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => { if (code) reject(new Error('Memory analysis interrupted')); });
  });
}

function nameOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 64) fail('Use a name of 1–64 characters.');
  return value.trim();
}

function normalizeRegion(data, id) {
  if (!data || typeof data !== 'object') fail('Choose a region to save.');
  const { kind, start, end, x, y, width, height } = data;
  const name = nameOf(data.name);
  if (kind === 'ram' && inRange(start, 0, RAM - 4) && inRange(end, start + 1, RAM - 1)) {
    return { id, name, kind, start, end };
  }
  if (kind === 'vram' && validRect(data)) return { id, name, kind, x, y, width, height };
  fail('Check the target bounds.');
}

function editProfile(profile, body) {
  const next = { ...profile, regions: [...profile.regions] };
  if (body.removeId) {
    const index = next.regions.findIndex(r => r.id === body.removeId);
    if (index < 0) fail('Target no longer exists.', 404);
    next.regions.splice(index, 1);
  } else if (body.region) {
    const entry = normalizeRegion(body.region, body.region.id || randomUUID());
    if (body.region.id) {
      const index = next.regions.findIndex(r => r.id === entry.id);
      if (index < 0) fail('Target no longer exists.', 404);
      next.regions[index] = entry;
    } else {
      if (next.regions.length >= 128) fail('This profile already has 128 targets.');
      next.regions.push(entry);
    }
  } else {
    next.name = nameOf(body.name);
  }
  return next;
}

function createLab({ getRawRam, getRawVram, getCurrentGameIdentity, engine, readJsonStore, writeJsonStore, readJson, sendJson,
  postVramRect, extractVramRect, sendBin, readBody, ensureCheckpoint, dataRoot = __dirname }) {
  const PROFILE_FILE = path.join(dataRoot, 'user-profiles.json');
  let scanning = false;
  let quiet;
  return async function labRoute(req, res, pathname, query) {
    try {
      const { gameKey, gameTitle } = getCurrentGameIdentity();
      const synth = gameKey === 'synth';
      const session = engine?.sessionId;
      function verifyGame(key = gameKey) {
        if (!key || key !== gameKey || gameKey !== getCurrentGameIdentity().gameKey || session !== engine?.sessionId ||
            (query.has('session') && query.get('session') !== String(session))) {
          fail('The running session changed. Refresh the Laboratory.', 409);
        }
      }
      if (pathname === '/api/lab/profile' && ['GET', 'POST'].includes(req.method)) {
        const body = req.method === 'POST' ? await readJson(req) : null;
        verifyGame((body ? body.gameKey : query.get('gameKey')) || '');
        const list = readJsonStore(PROFILE_FILE, []);
        if (!Array.isArray(list)) throw new Error('Unrecognized user profile file');
        // Keep regions saved by the combined executable. Migrate on first edit.
        const previous = list.find(p => p.gameKey === gameKey) ||
          (synth && list.find(p => p.gameKey === 'scene3d:synth'));
        let profile = previous ? { ...previous, gameKey } : { gameKey, name: gameTitle.slice(0, 64), regions: [] };
        if (body) {
          profile = editProfile(profile, body);
          writeJsonStore(PROFILE_FILE, [profile, ...list.filter(p => p !== previous)]);
        }
        return sendJson(res, { ok: true, profile });
      }
      verifyGame(query.get('gameKey') || '');
      const coordinate = name => /^\d+$/.test(query.get(name)) ? Number(query.get(name)) : NaN;
      if (pathname === '/api/lab/ram' && req.method === 'GET') {
        const start = coordinate('start');
        if (!inRange(start, 0, RAM - 1)) fail('Invalid RAM address.');
        const ram = await getRawRam();
        verifyGame();
        if (ram.length < RAM) throw new Error('Incomplete RAM sample');
        return sendJson(res, { ok: true, gameKey, start, bytes: [...ram.subarray(start, Math.min(RAM, start + 192))] });
      }
      if (pathname === '/api/lab/vram' && ['GET', 'POST'].includes(req.method)) {
        const x = coordinate('x'), y = coordinate('y'), width = coordinate('width'), height = coordinate('height');
        if (!validRect({ x, y, width, height })) fail('Invalid VRAM rectangle.');
        const length = width * height * 2;
        let edit;
        if (req.method === 'POST') {
          if (!query.has('session')) fail('Read VRAM in the current session before writing.', 409);
          edit = await readBody(req, 2 * 1024 * 512 * 2);
          if (edit.length !== length * 2) fail('Incomplete VRAM edit.');
          verifyGame();
          await ensureCheckpoint();
          verifyGame();
        }
        const vram = await getRawVram();
        verifyGame();
        const before = extractVramRect(vram, x, y, width, height);
        if (!edit) return sendBin(res, before);

        // The request contains the original and painted word arrays. Merge
        // *after* the checkpoint to preserve unrelated changes and mask bits.
        const merged = Buffer.from(before);
        let changed = false;
        for (let i = 0; i < length; i += 2) {
          const value = edit.readUInt16LE(i + length) & 0x7fff;
          if (value === (edit.readUInt16LE(i) & 0x7fff)) continue;
          const live = before.readUInt16LE(i);
          if (value === (live & 0x7fff)) continue;
          merged.writeUInt16LE((live & 0x8000) | value, i);
          changed = true;
        }
        if (changed) await postVramRect(x, y, width, height, merged);
        verifyGame();
        return sendBin(res, Buffer.concat([before, merged]));
      }
      if (pathname === '/api/lab/compare' && req.method === 'POST') {
        if (scanning) fail('Another scan is running.',409);
        const { pass, token }=await readJson(req);
        verifyGame();
        if (!['idle','action'].includes(pass)) fail('Choose an idle or action pass.');
        if (pass==='action' && (!quiet || token!==quiet.token || quiet.gameKey!==gameKey || quiet.session!==session)) {
          fail('Take a new idle sample for this session.',409);
        }
        scanning=true;
        try {
          const samples=[];
          for(let i=0;i<6;i++) {
            if(i) await delay(170);
            verifyGame();
            samples.push(await getRawRam());
          }
          const previous=pass==='action'?quiet.mask:null;
          const {mask,...data}=await scanWorker({samples,previous,compare:true});
          verifyGame();
          quiet={gameKey,session,mask,token:randomUUID(),round:previous?quiet.round+1:0};
          return sendJson(res,{ok:true,...data,round:quiet.round,token:quiet.token});
        } finally {scanning=false;}
      }
      if (pathname === '/api/lab/scan' && req.method === 'GET') {
        if (scanning) fail('A scan is already in progress.', 409);
        scanning = true;
        try {
          const samples = [await getRawRam()];
          await delay(150);
          verifyGame();
          samples.push(await getRawRam());
          await delay(150);
          verifyGame();
          const [last, vram] = await Promise.all([getRawRam(), synth ? null : getRawVram()]);
          samples.push(last);
          verifyGame();
          const result = await scanWorker({ samples, vram, gpu: engine.gpuInfo || {},
            targets: engine.vramTargets || [], scene: engine.scene3d, synth });
          verifyGame();
          return sendJson(res, { ok: true, gameKey, ...result });
        } finally { scanning = false; }
      }
      return sendJson(res, { ok: false, error: 'Unknown lab action' }, 404);
    } catch (err) {
      return sendJson(res, { ok: false, error: err.message }, err.status || 500);
    }
  };
}

module.exports = Object.assign(createLab, { analyze, scanWorker, editProfile, normalizeRegion, compareMotion });
