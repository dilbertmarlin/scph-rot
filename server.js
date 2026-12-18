/**
 * SCPH-ROT - 60 FPS PlayStation 1 Glitch Studio Host Server, WebSocket Streamer & 3D Bridge
 * - TCP :3334  <-> PCSX-Redux Lua (60 FPS raw GPU frames + 0.1ms full-duplex 3D camera/control)
 * - HTTP/WS :3333 <-> Browser Studio UI (60 FPS WebSocket video canvas + REST API)
 * - HTTP :8080 <-> PCSX-Redux WebServer (double-buffered ~60 FPS VRAM updates)
 * Zero external npm dependencies.
 */

const http = require('http');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { spawn, execFileSync } = require('child_process');
const { once } = require('node:events');
const { releaseEmulatorPort, findStudioPair, focusLinuxWindow } = require('./emulator-process');
const { findEmulator, pcsxStatesRoot: getPcsxReduxStatesRoot, emulatorLocation, studioDataRoot, linuxPicker, macPicker } = require('./platform');
const { allocateFrame, createVideoDecoder } = require('./video-stream');
const { canonicalSerial, readBootSerial, discHash, compatibleDisc } = require('./disc-identity');
const { PROFILES, resolveProfile, profileResearch, buildDynamicVramTargets } = require('./profiles');
const { readJsonStore, writeJsonStore, createRackController, countRack, validateGpuEffect } = require('./rack');
const { createSynthBridge } = require('./synth-bridge');
const QuickEffects = require('./public/quick-effects');
const ChaosEffects = require('./public/chaos-effects');
const GT2Signal = require('./public/gt2-signal');
const ape = require('./ape-escape');
const doa = require('./doa-texture');
const profileTextures = require('./profile-textures');
const textureRoll = require('./texture-roll');
const studioSignal = GT2Signal.create();
const buildAtStartup = require('./studio-build').studioBuild();

const PORT = Number(process.env.PORT || 3333);
const STREAM_PORT = Number(process.env.STREAM_PORT || 3334);
const PCSX_HOST = process.env.PCSX_HOST || '127.0.0.1';
const PCSX_PORT = Number(process.env.PCSX_PORT || 8080);
const PCSX_BASE = `http://${PCSX_HOST}:${PCSX_PORT}`;

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const LUA_SCRIPT = path.join(ROOT_DIR, 'lua', 'glitch_bridge.lua');
const EMULATOR_DIR = path.join(ROOT_DIR, 'emulator');
const emulatorConfig = exe => ({ exe, lua: LUA_SCRIPT, port: PCSX_PORT });
const SCENE3D_EXE = path.join(ROOT_DIR, 'homebrew', 'scene3d.exe');
const SYNTH_EXE = path.join(ROOT_DIR, 'homebrew', 'synth.exe');
function builtinExe(id) {
  if (id === 'synth') return SYNTH_EXE;
  if (id === 'scene3d') return SCENE3D_EXE;
  return '';
}
const DATA_DIR = studioDataRoot(ROOT_DIR);
const { exportBackup, restoreBackup, MAX_BACKUP_BYTES } = require('./backup');
const DUMPS_DIR = path.join(DATA_DIR, 'dumps');
const SAVESTATES_DIR = path.join(DATA_DIR, 'savestates');
const SAVESTATES_CATALOG = path.join(SAVESTATES_DIR, 'catalog.json');
const ORGANS_DIR = path.join(DATA_DIR, 'organs');
const ORGANS_CATALOG = path.join(ORGANS_DIR, 'catalog.json');
const RECIPES_FILE = path.join(DATA_DIR, 'recipes.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const DEFAULT_BIOS = process.env.PSX_BIOS || '';

fs.mkdirSync(DUMPS_DIR, { recursive: true });
fs.mkdirSync(SAVESTATES_DIR, { recursive: true });
fs.mkdirSync(ORGANS_DIR, { recursive: true });

function loadConfig() {
  const defaults = {
    gamesDir: '',
    bios: fs.existsSync(DEFAULT_BIOS) ? DEFAULT_BIOS : '',
  };
  return { ...defaults, ...readJsonStore(CONFIG_FILE, {}) };
}

function saveConfig(patch) {
  const current = loadConfig();
  const next = { ...current, ...patch };
  if (Object.keys(patch).some(key => next[key] !== current[key])) writeJsonStore(CONFIG_FILE, next);
  return next;
}

const savedConfig = loadConfig();

const PSX_EXTS = new Set(['.cue', '.chd', '.pbp', '.iso', '.img', '.mdf', '.bin']);

function scanGamesFolder(rootDir, maxDepth = 4) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const games = [];

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }

    const files = entries.filter((e) => e.isFile());
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));

    // Find .cue files in this folder and record any .bin/.img files they reference
    const cueFiles = files.filter((f) => path.extname(f.name).toLowerCase() === '.cue');
    const referencedBins = new Set();
    for (const cf of cueFiles) {
      try {
        const text = fs.readFileSync(path.join(dir, cf.name), 'utf8');
        const re = /FILE\s+(?:"([^"]+)"|(\S+))/gi;
        let m;
        while ((m = re.exec(text)) !== null) {
          referencedBins.add(path.basename(m[1] || m[2]).toLowerCase());
        }
      } catch {}
    }
    const hasCueInDir = cueFiles.length > 0;

    for (const f of files) {
      const ext = path.extname(f.name).toLowerCase();
      if (!PSX_EXTS.has(ext)) continue;

      // Skip raw track .bin/.img files when a .cue in the same folder owns them (avoids Track 1/2/3 clutter!)
      if ((ext === '.bin' || ext === '.img') && (referencedBins.has(f.name.toLowerCase()) || (hasCueInDir && /\(track\s*\d+\)/i.test(f.name)))) {
        continue;
      }

      const fullPath = path.join(dir, f.name);
      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
        // For tiny .cue files, sum referenced .bin sizes if possible for accurate size display
        if (ext === '.cue' && size < 16384) {
          const text = fs.readFileSync(fullPath, 'utf8');
          const re = /FILE\s+(?:"([^"]+)"|(\S+))/gi;
          let m, totalBin = 0;
          while ((m = re.exec(text)) !== null) {
            const binPath = path.join(dir, path.basename(m[1] || m[2]));
            if (fs.existsSync(binPath)) totalBin += fs.statSync(binPath).size;
          }
          if (totalBin > 0) size = totalBin;
        }
      } catch {}

      // Skip 512KB BIOS binaries if accidentally placed in the same directory
      if (ext === '.bin' && size === 524288) continue;

      const relDir = path.relative(rootDir, dir);
      const title = f.name.replace(/\.[^.]+$/, '');
      games.push({
        title,
        filename: f.name,
        ext: ext.slice(1).toUpperCase(),
        path: fullPath,
        folder: relDir || '',
        size,
      });
    }

    for (const d of dirs) walk(path.join(dir, d.name), depth + 1);
  }

  walk(rootDir, 0);
  games.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
  return games;
}

const PICKER_EXE = path.join(ROOT_DIR, 'scripts', 'Picker.exe');
const PICKER_CS = path.join(ROOT_DIR, 'scripts', 'Picker.cs');
let activeDialogProc = null;

function ensurePickerExe() {
  if (fs.existsSync(PICKER_EXE)) return true;
  if (process.platform !== 'win32' || !fs.existsSync(PICKER_CS)) return false;
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const cscCandidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  const csc = cscCandidates.find((p) => fs.existsSync(p));
  if (!csc) return false;
  try {
    execFileSync(
      csc,
      ['/nologo', '/target:winexe', `/out:${PICKER_EXE}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', PICKER_CS],
      { stdio: 'ignore', windowsHide: true }
    );
    return fs.existsSync(PICKER_EXE);
  } catch {
    return false;
  }
}

function openNativeDialog(mode, initialDir = '') {
  if (process.platform === 'darwin') return macPicker(mode,initialDir);
  if (process.platform === 'linux') return linuxPicker(mode,initialDir);
  return new Promise((resolve, reject) => {
    if (!ensurePickerExe()) {
      return reject(new Error('Native Picker.exe not found (and could not auto-compile scripts/Picker.cs)'));
    }
    if (activeDialogProc && !activeDialogProc.killed) {
      activeDialogProc.kill();
      activeDialogProc = null;
    }

    const outFile = path.join(os.tmpdir(), `psx_pick_${Date.now()}_${Math.random().toString(36).slice(2)}.txt`);
    const child = spawn(
      PICKER_EXE,
      [mode, String(initialDir || ''), outFile],
      { detached: true, stdio: 'ignore', windowsHide: false }
    );
    activeDialogProc = child;

    child.on('error', (err) => {
      if (activeDialogProc === child) activeDialogProc = null;
      reject(err);
    });

    child.on('exit', () => {
      if (activeDialogProc === child) activeDialogProc = null;
      let chosen = '';
      try {
        if (fs.existsSync(outFile)) {
          chosen = fs.readFileSync(outFile, 'utf8').trim();
          fs.unlinkSync(outFile);
        }
      } catch {}
      resolve(chosen);
    });
  });
}

const VRAM_W = 1024;
const VRAM_H = 512;
const VRAM_BYTES = VRAM_W * VRAM_H * 2;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml',
};

const engine = {
  sessionId: Date.now(),
  emulatorProc: null,
  lastLaunchConfig: {
    bios: savedConfig.bios || (fs.existsSync(DEFAULT_BIOS) ? DEFAULT_BIOS : ''),
    iso: '',
    exe: '',
  },
  gamesDir: savedConfig.gamesDir || '',
  autoRescue: true,
  hasCheckpoint: false,
  hasDiskCheckpoint: false,
  hasDiskUndo: false,
  lastDiskUndoAt: 0,
  userPaused: false,
  recovering: false,
  launchedSession: false,
  lastVramSnapshot: null,
  pinnedLayers: [],
  nextLayerId: 1,
  vramFxLoop: {
    enabled: false,
    mode: 'feedback',
    x: 0, y: 0, width: 320, height: 240,
    srcX: 0, srcY: 0,
    amount: 65, shift: 1, driftX: 6, driftY: 3, xorMask: 0, blockSize: 16, tick: 0,
  },
  ramFeedLoop: {
    enabled: false,
    source: 'live',
    offset: 0x040000, stride: 1, scrollSpeed: 2048,
    xorMask: 0, bitShift: 0, corruptPct: 10,
    x: 0, y: 0, width: 320, height: 240,
  },
  circuitVram: {
    vramFx: [],        // Active real-PS1 VRAM Signal FX ({ id, fx, target, enabled, strength, speed, phase })
    vramCables: [],    // Active real-PS1 VRAM Patchbay cables ({ id, source, dest, enabled, strength })
    origBackups: new Map(), // rectKey -> { rect, buf } so unplugging restores real PS1 VRAM cleanly!
    telemetry: { spuEnergy: 0, padEnergy: 0, motionEnergy: 0 },
    tick: 0,
  },
  // Live 60 FPS video stream state
  luaSocket: null,
  latestFrame: null, // Immutable frame shared between browser tabs and the VRAM effects.
  streamFps: 0,
  _fpsCounter: 0,
  wsClients: new Set(),
  scene3d: { active: false },
  synth: null,
  discSerial: '',
  gpuInfo: null,
  lastGpuAnalyzeAt: 0,
  activeProfile: PROFILES.generic,
  vramTargets: buildDynamicVramTargets(PROFILES.generic, null),
  watchdog: {
    lastFrame: -1,
    stalledTicks: 0,
    unreachableTicks: 0,
    ramTouched: false,
    lastBlastAt: 0,
    lastRescueAt: 0,
    consecutiveRescues: 0,
    rescueCount: 0,
    lastRescueReason: '',
    lastVideoHash: 0,
    staticVideoFrames: 0,
    solidScreenFrames: 0,
    wasSolidBeforeBlast: false,
    wasStaticBeforeBlast: false,
    wasRamStaticBeforeBlast: false,
    lastLuaStaticRam: 0,
    lastRawPC: 0,
    isCurrentlySolid: false,
  },
  inFlightUploads: 0,
  lastTickError: null,
};

// Track real measured 60 FPS video stream rate
setInterval(() => {
  engine.streamFps = engine._fpsCounter;
  engine._fpsCounter = 0;
}, 1000);

const dumpCache = new Map();

function loadDumpBuffer(filename) {
  const safe = path.basename(filename);
  const fullPath = path.join(DUMPS_DIR, safe);
  if (!fs.existsSync(fullPath)) return null;
  const stat = fs.statSync(fullPath);
  const cached = dumpCache.get(safe);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.buf;
  const buf = fs.readFileSync(fullPath);
  dumpCache.set(safe, { mtimeMs: stat.mtimeMs, buf });
  return buf;
}

function listDumps() {
  if (!fs.existsSync(DUMPS_DIR)) return [];
  return fs.readdirSync(DUMPS_DIR)
    .filter((f) => !f.startsWith('.'))
    .map((name) => {
      const st = fs.statSync(path.join(DUMPS_DIR, name));
      return { name, size: st.size, modified: st.mtime.toISOString() };
    })
    .sort((a, b) => b.modified.localeCompare(a.modified));
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function clampRect(x, y, width, height) {
  const cx = clamp(Math.floor(Number(x) || 0), 0, VRAM_W - 1);
  const cy = clamp(Math.floor(Number(y) || 0), 0, VRAM_H - 1);
  const cw = clamp(Math.floor(Number(width) || 64), 1, VRAM_W - cx);
  const ch = clamp(Math.floor(Number(height) || 64), 1, VRAM_H - cy);
  return { x: cx, y: cy, width: cw, height: ch };
}

// =========================================================================
// PURE-NODE NATIVE WEBSOCKET FRAMING (ZERO DEPENDENCIES, 60 FPS BINARY PUSH)
// =========================================================================
function broadcastVideoPacket(frame) {
  if (engine.wsClients.size === 0) return;
  for (const sock of engine.wsClients) {
    if (sock.destroyed || !sock.writable) {
      engine.wsClients.delete(sock);
      continue;
    }
    // Drop frame for slow browser tab instead of accumulating lag!
    if (sock.writableLength > 512 * 1024) continue;
    sock.write(frame);
  }
}

function sendControlToLua(line) {
  if (engine.luaSocket && !engine.luaSocket.destroyed && engine.luaSocket.writable) {
    engine.luaSocket.write(line + '\n');
    return true;
  }
  return false;
}

const synthBridge = createSynthBridge({
  sendControlToLua, pcsxLua, stopAllEffects, resetToClean, isActive: () => !!engine.synth,
});

function attachWsClient(socket) {
  socket.setNoDelay(true);
  engine.wsClients.add(socket);

  // Immediately push latest frame if available so tab shows video in < 5ms
  if (engine.latestFrame) {
    socket.write(engine.latestFrame.frame);
  }

  let rx = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    rx = Buffer.concat([rx, chunk]);
    while (rx.length >= 2) {
      const b0 = rx[0];
      const b1 = rx[1];
      const opcode = b0 & 0x0F;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7F;
      let off = 2;
      if (len === 126) {
        if (rx.length < 4) return;
        len = rx.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (rx.length < 10) return;
        len = rx.readUInt32BE(6);
        off = 10;
      }
      const need = off + (masked ? 4 : 0) + len;
      if (rx.length < need) return;

      let payload;
      if (masked) {
        const mask = rx.subarray(off, off + 4);
        payload = Buffer.allocUnsafe(len);
        const raw = rx.subarray(off + 4, need);
        for (let i = 0; i < len; i++) payload[i] = raw[i] ^ mask[i & 3];
      } else {
        payload = rx.subarray(off, need);
      }
      rx = rx.subarray(need);

      if (opcode === 0x08) {
        socket.end();
        engine.wsClients.delete(socket);
        return;
      } else if (opcode === 0x09) {
        const pong = allocateFrame(payload.length, 0x0A);
        payload.copy(pong.payload);
        socket.write(pong.frame);
      } else if (opcode === 0x01) {
        const msg = synthBridge.forwardControl(payload.toString('utf8'));
        if (msg) {
          if (msg.startsWith('AUD ')) {
            const p = msg.split(/\s+/);
            if (p.length >= 5) {
              const t = engine.circuitVram.telemetry || (engine.circuitVram.telemetry = {});
              t.extBass = clamp(Number(p[1]) || 0, 0, 1);
              t.extMid  = clamp(Number(p[2]) || 0, 0, 1);
              t.extHigh = clamp(Number(p[3]) || 0, 0, 1);
              t.extBeat = clamp(Number(p[4]) || 0, 0, 1);
            }
          } else if (msg.startsWith('MOD ')) {
            const p = msg.split(/\s+/);
            if (p.length >= 4) {
              const id = Number(p[1]);
              const strV = Number(p[2]);
              const spdV = Number(p[3]);
              studioSignal.mod(id, strV, spdV, Number(p[4]));
              for (const vf of engine.circuitVram.vramFx) {
                if (vf.id === id) {
                  if (strV >= 0) vf.strength = clamp(Math.floor(strV), 5, 100);
                  if (spdV >= 0) vf.speed = clamp(Math.floor(spdV), 0, 100);
                }
              }
              for (const cab of engine.circuitVram.vramCables) {
                if (cab.id === id && strV >= 0) {
                  cab.strength = clamp(Math.floor(strV), 5, 100);
                }
              }
            }
          }
        }
      }
    }
  });

  socket.on('close', () => engine.wsClients.delete(socket));
  socket.on('error', () => engine.wsClients.delete(socket));
}

// =========================================================================
// 60 FPS TCP RECEIVER SERVER (:3334) FROM PCSX-REDUX LUA
// =========================================================================
const tcpServer = net.createServer((sock) => {
  studioSignal.sync([]);
  sock.setNoDelay(true);
  if (engine.luaSocket && !engine.luaSocket.destroyed) {
    engine.luaSocket.destroy();
  }
  engine.luaSocket = sock;

  engine.latestFrame = null;
  // A stream reconnect drops the feedback buffers, but the Lua rack can
  // still hold the user's layers. Read it in order with edits and resets.
  const session = engine.sessionId;
  const current = () => engine.luaSocket === sock && !sock.destroyed &&
    engine.sessionId === session && engine.activeProfile.id !== 'synth';
  rackController.serial(async () => {
    if (!current()) return;
    const r = await pcsxLua('circuit_status', {}, 'GET');
    if (current() && r.ok && r.data?.ok && Array.isArray(r.data.modules)) studioSignal.sync(r.data.modules);
  }).catch(() => {}); // The bridge may still be starting. A normal rack read also resyncs it.
  sock.on('data', createVideoDecoder(frame => {
    if (engine.luaSocket !== sock) return;
    engine.latestFrame = frame;
    engine._fpsCounter++;
    updateVideoFreezeMetrics(frame.pixels, frame.bpp);
    // Keep the watchdog on the original GPU feed. The studio and recording
    // both receive the same processed frame, including skipped-frame timing.
    frame.studioProcessed = studioSignal.process(frame);
    broadcastVideoPacket(frame.frame);
  }));
  function disconnect() {
    if (engine.luaSocket !== sock) return;
    engine.luaSocket = null;
    studioSignal.sync([]);
    engine.latestFrame = null;
  }
  sock.on('close', disconnect);
  sock.on('error', disconnect);
});

tcpServer.listen(STREAM_PORT, '127.0.0.1');

// =========================================================================
// REAL-TIME VIDEO FREEZE & BLACK-SCREEN DETECTOR (RUNS ON 60 FPS STREAM)
// =========================================================================
function updateVideoFreezeMetrics(pixels, bpp) {
  const len = pixels.length;
  if (len < 32) return;
  let h = 2166136261 >>> 0;
  const step = Math.max(4, Math.floor(len / 64));
  const f0 = pixels[0];
  const f1 = pixels[1];
  const f2 = bpp === 1 ? pixels[2] : 0;
  let solid = true;
  for (let i = 0; i < len - 3; i += step) {
    const b0 = pixels[i];
    const b1 = pixels[i + 1];
    h = Math.imul(h ^ b0, 16777619) >>> 0;
    h = Math.imul(h ^ b1, 16777619) >>> 0;
    if (bpp === 1) {
      const b2 = pixels[i + 2];
      h = Math.imul(h ^ b2, 16777619) >>> 0;
      if (b0 !== f0 || b1 !== f1 || b2 !== f2) solid = false;
    } else {
      if (b0 !== f0 || b1 !== f1) solid = false;
    }
  }
  const wd = engine.watchdog;
  wd.isCurrentlySolid = solid;
  if (solid) wd.solidScreenFrames++;
  else wd.solidScreenFrames = 0;

  if (h === wd.lastVideoHash) {
    wd.staticVideoFrames++;
  } else {
    wd.lastVideoHash = h;
    wd.staticVideoFrames = 0;
  }
}

function markPreBlastState() {
  const wd = engine.watchdog;
  wd.wasSolidBeforeBlast = wd.isCurrentlySolid;
  wd.wasStaticBeforeBlast = wd.staticVideoFrames >= 45;
  wd.wasRamStaticBeforeBlast = wd.lastLuaStaticRam >= 30;
  wd.staticVideoFrames = 0;
  wd.solidScreenFrames = 0;
  wd.stalledTicks = 0;
  wd.lastBlastAt = Date.now();
  wd.ramTouched = true;
}

// =========================================================================
// FAST LOW-OVERHEAD PCSX-REDUX HTTP HELPERS
// =========================================================================
function pcsxHttp(urlPath, method = 'GET', body = null, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (body) {
      headers['Content-Type'] = 'application/octet-stream';
      headers['Content-Length'] = body.length;
    }
    const req = http.request({
      host: PCSX_HOST,
      port: PCSX_PORT,
      path: urlPath,
      method,
      agent: false,
      headers,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('error', reject);
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        buffer: Buffer.concat(chunks),
      }));
    });
    req.on('timeout', () => { req.destroy(new Error('PCSX request timeout')); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function pcsxLua(handler, params = {}, method = 'POST') {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) qs.set(k, String(v));
  }
  const query = qs.toString();
  const res = await pcsxHttp(`/api/v1/lua/${handler}${query ? '?' + query : ''}`, method);
  const text = res.buffer.toString('utf8');
  try {
    return { ok: res.ok, status: res.status, data: JSON.parse(text) };
  } catch {
    return { ok: res.ok, status: res.status, data: { ok: false, raw: text } };
  }
}

async function getRawVram() {
  const res = await pcsxHttp('/api/v1/gpu/vram/raw', 'GET', null, 3000);
  if (!res.ok || res.buffer.length < VRAM_BYTES) {
    throw new Error(`VRAM read failed: HTTP ${res.status}`);
  }
  return res.buffer.length === VRAM_BYTES ? res.buffer : Buffer.from(res.buffer.subarray(0, VRAM_BYTES));
}

async function postVramRect(x, y, width, height, buf) {
  const expected = width * height * 2;
  if (buf.length !== expected) throw new Error(`VRAM rect size mismatch`);
  const res = await pcsxHttp(`/api/v1/gpu/vram/raw?x=${x}&y=${y}&width=${width}&height=${height}`, 'POST', buf, 2500);
  if (!res.ok) throw new Error(`partialUpdateVRAM failed: HTTP ${res.status}`);
}

async function getRawRam() {
  const res = await pcsxHttp('/api/v1/cpu/ram/raw', 'GET', null, 3000);
  if (!res.ok) throw new Error(`RAM read failed: HTTP ${res.status}`);
  return res.buffer;
}

async function postRamSlice(offset, buf) {
  const res = await pcsxHttp(`/api/v1/cpu/ram/raw?offset=${offset}&size=${buf.length}`, 'POST', buf, 3000);
  if (!res.ok) throw new Error(`RAM write failed: HTTP ${res.status}`);
  await pcsxHttp('/api/v1/cpu/cache?function=flush', 'POST').catch(() => {});
}

// =========================================================================
// 4-LAYER CRASH PROTECTION: DISK SAVESTATES, UNDO, REWIND & AUTO-REBIRTH
// =========================================================================
// Programs without a disc serial share Redux's numbered slots. Loading a
// cabin checkpoint would replace the synth program itself, including RAM.
function diskSlot(slot) {
  return engine.activeProfile.id === 'synth' ? 'name=scphrot_synth_' + encodeURIComponent(slot) : 'slot=' + slot;
}

async function saveDiskState(slot = 0) {
  try {
    // PCSX-Redux WebServer /api/v1/state/save uses HTTP GET
    const r = await pcsxHttp(`/api/v1/state/save?${diskSlot(slot)}`, 'GET', null, 3000);
    if (r.ok) {
      if (slot === 0) engine.hasDiskCheckpoint = true;
      if (slot === 1) {
        engine.hasDiskUndo = true;
        engine.lastDiskUndoAt = Date.now();
      }
      return true;
    }
  } catch {}
  return false;
}

async function loadDiskState(slot = 0) {
  try {
    if (engine.activeProfile.id === 'synth' && !(slot === 1 ? engine.hasDiskUndo : engine.hasDiskCheckpoint)) return false;
    const r = await pcsxHttp(`/api/v1/state/load?${diskSlot(slot)}`, 'GET', null, 3500);
    if (r.ok) {
      await pcsxHttp('/api/v1/execution-flow?function=resume', 'POST', null, 1500).catch(() => {});
      return true;
    }
  } catch {}
  return false;
}

async function withCleanGt2Geometry(save) {
  if (engine.activeProfile.id !== 'gt2') return save();
  try {
    const hold = await pcsxLua('gt2_hold', { enabled: 1 });
    if (!hold.ok || !hold.data.ok) throw Error('Could not pause GT2 geometry for the save.');
    return await save();
  } finally {
    const resume = await pcsxLua('gt2_hold', { enabled: 0 });
    if (!resume.ok || !resume.data.ok) throw Error('Could not resume GT2 geometry after the save.');
  }
}

async function saveMemoryAnchor(slot) {
  const result = await pcsxLua('anchor_save', { slot }).catch(() => null);
  if (!result?.ok || !result.data?.ok) {
    return { ok: false, error: result?.data?.error || 'Could not save the in-memory checkpoint.' };
  }
  if (slot === 0) engine.hasCheckpoint = true;
  return result.data;
}

async function saveFullCheckpoint(slot = 0) {
  const { anchor, diskSaved } = await withCleanGt2Geometry(async () => {
    const anchor = await saveMemoryAnchor(slot);
    const diskSaved = await saveDiskState(slot);
    return { anchor, diskSaved };
  });
  // A failed attempt must not replace a previously usable recovery point.
  if (!anchor.ok && !diskSaved) return { ...anchor, diskSaved };
  try { engine.lastVramSnapshot = await getRawVram(); } catch {}
  return { ...anchor, diskSaved };
}

async function ensureCheckpoint() {
  // Either copy can restore the starting scene. Retrying a partial save on
  // a later slider change would replace the good copy with corrupted RAM.
  if (engine.hasCheckpoint || engine.hasDiskCheckpoint) return false;
  try {
    const result = await saveFullCheckpoint(0);
    return result.ok || result.diskSaved;
  } catch { return false; }
}

async function maybeSaveDiskUndo() {
  if (engine.scene3d && engine.scene3d.active) return false;
  const now = Date.now();
  if (engine.hasDiskUndo && (now - engine.lastDiskUndoAt) < 5500) return false;
  return withCleanGt2Geometry(() => saveDiskState(1));
}

async function stopAllEffects() {
  studioSignal.sync([]);
  engine.vramFxLoop.enabled = false;
  engine.ramFeedLoop.enabled = false;
  engine.pinnedLayers = [];
  engine.circuitVram.vramFx = [];
  engine.circuitVram.vramCables = [];
  await restoreCircuitVramBackups().catch(() => {});
  await pcsxLua('ram_live', { enabled: 0 }).catch(() => {});
  await pcsxLua('ram_freeze_clear', { restore: 0 }).catch(() => {});
  await pcsxLua('tr1_loop', { enabled: 0 }).catch(() => {});
  await pcsxLua('tr1_sliders', { reset: 1 }).catch(() => {});
  await pcsxLua('doa_loop', { enabled: 0 }).catch(() => {});
  await pcsxLua('doa_sliders', { reset: 1 }).catch(() => {});
  await pcsxLua('germs_loop', { enabled: 0 }).catch(() => {});
  await pcsxLua('germs_sliders', { reset: 1 }).catch(() => {});
  await pcsxLua('circuit_clear', { restore: 1 }).catch(() => {});
}

async function readExecutionFlow(timeoutMs) {
  const stream = engine.luaSocket;
  try {
    return await pcsxHttp('/api/v1/execution-flow', 'GET', null, timeoutMs);
  } catch (err) {
    // During a normal shutdown Redux closes HTTP first and can wait for
    // its Lua video socket to disconnect before exiting. Leave slow reads
    // and any newer emulator connection alone.
    if (err.code === 'ECONNREFUSED' && stream && stream === engine.luaSocket) stream.destroy();
    throw err;
  }
}

async function isPcsxResponsive(timeoutMs = 700) {
  try {
    const r = await readExecutionFlow(timeoutMs);
    return r.ok;
  } catch {
    return false;
  }
}

async function waitForPcsxOnline(maxMs = 10000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    try {
      const r = await readExecutionFlow(500);
      if (r.ok) {
        const lua = await pcsxLua('glitch_status', {}, 'GET');
        if (lua.ok && lua.data && lua.data.ok) return true;
      }
    } catch {}
    await new Promise((res) => setTimeout(res, 250));
  }
  return false;
}

async function rebirthEmulator(preferredSlot = 1, reason = 'PCSX-Redux crashed') {
  if (engine.recovering) return { ok: false, error: 'Recovery already in progress' };
  const cfg = engine.lastLaunchConfig;
  if (!cfg || (!cfg.iso && !cfg.exe && !cfg.bios)) {
    return { ok: false, error: 'No launched game or BIOS to restore' };
  }

  engine.recovering = true;
  const hadDisk0 = engine.hasDiskCheckpoint;
  const hadDisk1 = engine.hasDiskUndo;
  const savedVram = engine.lastVramSnapshot;
  try {
    engine.vramFxLoop.enabled = false;
    engine.ramFeedLoop.enabled = false;
    engine.pinnedLayers = [];
    engine.userPaused = false;

    await launchPCSX(cfg, { preserveDiskState: true });
    const online = await waitForPcsxOnline(10000);
    if (!online) {
      return { ok: false, error: 'PCSX-Redux did not come back online in time' };
    }
    // Give PCSX-Redux a brief moment to settle ISO & savestate mounts
    await new Promise((res) => setTimeout(res, 400));

    let restoredDiskSlot = -1;
    const tryOrder = preferredSlot === 1
      ? [hadDisk1 ? 1 : -1, hadDisk0 ? 0 : -1, 1, 0]
      : [hadDisk0 ? 0 : -1, hadDisk1 ? 1 : -1, 0, 1];
    const seen = new Set();
    for (const s of tryOrder) {
      if (s < 0 || seen.has(s)) continue;
      seen.add(s);
      if (await loadDiskState(s)) {
        restoredDiskSlot = s;
        break;
      }
    }

    await pcsxHttp('/api/v1/execution-flow?function=resume', 'POST', null, 1500).catch(() => {});
    // Re-seed in-memory Lua anchor 0 immediately so instant in-memory undo/reset work again!
    await new Promise((res) => setTimeout(res, 150));
    await saveMemoryAnchor(0);
    engine.hasDiskCheckpoint = hadDisk0 || restoredDiskSlot === 0;
    engine.hasDiskUndo = hadDisk1 || restoredDiskSlot === 1;
    engine.lastVramSnapshot = savedVram;

    const wd = engine.watchdog;
    wd.stalledTicks = 0;
    wd.unreachableTicks = 0;
    wd.staticVideoFrames = 0;
    wd.solidScreenFrames = 0;
    wd.ramTouched = false;
    wd.consecutiveRescues = 0;
    wd.lastRescueAt = Date.now();
    wd.rescueCount++;
    wd.lastRescueReason = restoredDiskSlot >= 0
      ? `${reason} — automatically relaunched & restored your saved game!`
      : `${reason} — automatically relaunched your game!`;

    return { ok: true, rebirthed: true, restoredDiskSlot, reason: wd.lastRescueReason };
  } finally {
    engine.recovering = false;
  }
}

async function undoLastGlitch({ isAutoRescue = false, reason = '' } = {}) {
  if (engine.recovering) return { ok: false, error: 'Recovery already in progress' };
  const responsive = await isPcsxResponsive(800);
  if (!responsive) {
    return await rebirthEmulator(1, reason || 'PCSX-Redux stopped responding');
  }

  if (isAutoRescue) rackController.clear();
  await stopAllEffects();
  engine.userPaused = false;
  const wd = engine.watchdog;
  wd.stalledTicks = 0;
  wd.staticVideoFrames = 0;
  wd.solidScreenFrames = 0;

  let restored = false;
  let method = 'none';
  let undoDepth = 0;
  let restoredFrame = 0;
  let undoStamp = 0;

  try {
    const r = await pcsxLua('undo_pop', {});
    if (r.ok && r.data && r.data.ok) {
      restored = true;
      method = 'undo_memory';
      undoDepth = r.data.undoDepth || 0;
      restoredFrame = r.data.restoredFrame || 0;
      undoStamp = r.data.undoStamp || 0;
    }
  } catch {}

  if (!restored && engine.hasDiskUndo) {
    if (await loadDiskState(1)) {
      restored = true;
      method = 'disk_slot1';
    }
  }
  if (!restored && engine.hasDiskCheckpoint) {
    if (await loadDiskState(0)) {
      restored = true;
      method = 'disk_slot0';
    }
  }
  if (!restored) {
    const clean = await resetToClean(0);
    return { ...clean, method: 'clean_fallback' };
  }

  await pcsxHttp('/api/v1/execution-flow?function=resume', 'POST', null, 1200).catch(() => {});
  if (isAutoRescue) {
    wd.rescueCount++;
    wd.lastRescueAt = Date.now();
    wd.lastRescueReason = reason || 'Auto-Rescue undid a crashing glitch!';
    // Keep watching if undoDepth > 0 in case an earlier glitch was a delayed time-bomb
    wd.ramTouched = undoDepth > 0;
    wd.lastBlastAt = Date.now();
  } else {
    wd.ramTouched = undoDepth > 0;
    wd.consecutiveRescues = 0;
  }
  let rack;
  if (!isAutoRescue && method === 'undo_memory' && undoStamp) {
    try {
      rack = await rackController.resumeMemory(undoStamp);
    } catch (error) {
      rackController.clear();
      throw new Error('Restored memory. Could not resume the previous rack. ' + error.message);
    }
  } else rackController.clear();
  return { ok: true, method, undoDepth: undoDepth + rackController.depth, restoredFrame, rack };
}

async function rewindGameplay({ isAutoRescue = false, reason = '' } = {}) {
  if (engine.recovering) return { ok: false, error: 'Recovery already in progress' };
  const responsive = await isPcsxResponsive(800);
  if (!responsive) {
    return await rebirthEmulator(1, reason || 'PCSX-Redux stopped responding');
  }

  rackController.clear();
  await stopAllEffects();
  engine.userPaused = false;
  const wd = engine.watchdog;
  wd.stalledTicks = 0;
  wd.staticVideoFrames = 0;
  wd.solidScreenFrames = 0;

  try {
    const r = await pcsxLua('rewind_back', {});
    if (r.ok && r.data && r.data.ok) {
      await pcsxHttp('/api/v1/execution-flow?function=resume', 'POST', null, 1200).catch(() => {});
      if (isAutoRescue) {
        wd.rescueCount++;
        wd.lastRescueAt = Date.now();
        wd.lastRescueReason = reason || 'Auto-Rescue rewound to a healthy moment!';
      }
      wd.ramTouched = false;
      return { ok: true, method: 'rewind_ring', rewindDepth: r.data.rewindDepth || 0, restoredFrame: r.data.restoredFrame || 0 };
    }
  } catch {}

  if (engine.hasDiskUndo && await loadDiskState(1)) {
    return { ok: true, method: 'disk_slot1' };
  }
  return await resetToClean(0);
}

async function resetToClean(slot = 0) {
  if (engine.recovering) return { ok: false, error: 'Recovery already in progress' };
  const responsive = await isPcsxResponsive(800);
  if (!responsive) {
    return await rebirthEmulator(slot, 'PCSX-Redux stopped responding');
  }

  rackController.clear();
  await stopAllEffects();
  engine.userPaused = false;
  engine.watchdog.stalledTicks = 0;
  engine.watchdog.staticVideoFrames = 0;
  engine.watchdog.solidScreenFrames = 0;
  engine.watchdog.ramTouched = false;
  engine.watchdog.consecutiveRescues = 0;

  if (engine.scene3d && engine.scene3d.active) {
    // Instant clean 3D geometry + camera glitch reset!
    sendControlToLua('RESET_GEOM');
    await pcsxLua('scene3d_set', { resetGeom: 1, vertJitter: 0, uvWarp: 0, colorTint: 0 }).catch(() => {});
    if (engine.lastVramSnapshot) {
      await postVramRect(320, 0, 640, 128, extractVramRect(engine.lastVramSnapshot, 320, 0, 640, 128)).catch(() => {});
    }
    return { ok: true, restored3D: true };
  }
  if (engine.activeProfile && engine.activeProfile.id === 'tomb_raider_1') {
    await pcsxLua('tr1_restore', {}).catch(() => {});
  } else if (engine.activeProfile && engine.activeProfile.id === 'dead_or_alive') {
    await pcsxLua('doa_restore', {}).catch(() => {});
  } else if (engine.activeProfile && engine.activeProfile.id === 'germs') {
    await pcsxLua('germs_restore', {}).catch(() => {});
  }
  await pcsxLua('circuit_clear', { restore: 0 }).catch(() => {});
  engine.circuitVram.vramFx = [];
  engine.circuitVram.vramCables = [];
  engine.circuitVram.origBackups.clear();
  let restoredAnchor = false;
  let restoredDisk = false;
  try {
    const r = await pcsxLua('anchor_load', { slot, keep_freeze: 0 });
    restoredAnchor = Boolean(r.ok && r.data && r.data.ok);
  } catch {}
  if (!restoredAnchor) {
    restoredDisk = await loadDiskState(slot);
  }
  if (!restoredAnchor && !restoredDisk && engine.lastVramSnapshot) {
    await postVramRect(0, 0, VRAM_W, VRAM_H, engine.lastVramSnapshot).catch(() => {});
  }
  await pcsxHttp('/api/v1/execution-flow?function=resume', 'POST', null, 1200).catch(() => {});
  return { ok: true, restoredAnchor, restoredDisk };
}

async function detectSmartRamRanges() {
  // If our native 3D scene is running, target its EXACT live 3D vertex/mesh buffer (100% crash-proof!)
  if (engine.scene3d && engine.scene3d.active && engine.scene3d.meshAddr > 0 && engine.scene3d.meshBytes > 0) {
    const base = engine.scene3d.meshAddr;
    const end = base + engine.scene3d.meshBytes - 1;
    return {
      scene3d: true,
      safe: { start: base, end },
      models: { start: base, end },
      chaos: { start: base, end },
    };
  }
  const scanRes = await pcsxLua('ram_scan', {}, 'GET');
  const blocks = (scanRes.ok && Array.isArray(scanRes.data.blocks)) ? scanRes.data.blocks : [];
  // Retail PS1 games load MIPS executable code in lower RAM (often up to 0x0A0000..0x0C0000) and keep CPU stack at 0x1F0000..0x1FFFFF!
  // Also stay above the live CPU PC block whenever upper data blocks exist!
  const pcOffset = (engine.watchdog.lastRawPC || 0) & 0x1FFFFF;
  const pcMinBlock = (pcOffset >= 0x010000 && pcOffset < 0x140000) ? Math.min(20, (pcOffset >> 16) + 2) : 8;
  const safeMinBlock = Math.max(8, pcMinBlock);

  const abovePcBlocks = [];
  const highBlocks = []; // >= 0x080000 and < 0x1F0000 (blocks 8..30)
  const midBlocks = [];  // >= 0x040000 and < 0x1F0000 (blocks 4..30)
  for (let i = 4; i <= 30; i++) {
    if ((blocks[i] || 0) >= 5) {
      midBlocks.push(i);
      if (i >= 8) highBlocks.push(i);
      if (i >= safeMinBlock) abovePcBlocks.push(i);
    }
  }
  if (highBlocks.length === 0 && midBlocks.length === 0) {
    return {
      blocks,
      safe: { start: 0x0C0000, end: 0x1EFFFF },
      models: { start: 0x0E0000, end: 0x1EFFFF },
      chaos: { start: 0x040000, end: 0x1F7FFF },
    };
  }
  const pool = abovePcBlocks.length >= 2 ? abovePcBlocks : (highBlocks.length >= 2 ? highBlocks : midBlocks);
  const firstPool = pool[0];
  const lastPool = pool[pool.length - 1];
  const safeStartBlk = pool.length >= 4 ? pool[1] : firstPool;
  const modelStartBlk = pool.length >= 5 ? pool[Math.floor(pool.length / 3)] : safeStartBlk;
  const chaosStartBlk = midBlocks.length > 0 ? midBlocks[0] : firstPool;
  const endSafe = Math.min(0x1EFFFF, (lastPool + 1) * 0x10000 - 1);
  return {
    blocks,
    activeCount: pool.length,
    safe: { start: safeStartBlk * 0x10000, end: Math.max(safeStartBlk * 0x10000 + 0xFFFF, endSafe) },
    models: { start: modelStartBlk * 0x10000, end: Math.max(modelStartBlk * 0x10000 + 0xFFFF, endSafe) },
    chaos: { start: chaosStartBlk * 0x10000, end: Math.min(0x1F7FFF, (lastPool + 1) * 0x10000 - 1) },
  };
}

// =========================================================================
// PER-GAME NAMED SAVE STATES / SCENE BOOKMARKS (PERSISTED TO DISK + THUMBS)
// =========================================================================
function loadSavestateCatalog() {
  return readJsonStore(SAVESTATES_CATALOG, []);
}

function saveSavestateCatalog(list) {
  writeJsonStore(SAVESTATES_CATALOG, list);
}

function getCurrentGameIdentity() {
  const profile = engine.activeProfile;
  if (builtinExe(profile.id)) {
    return { gameKey: profile.id, gameTitle: profile.name };
  }
  const isoPath = engine.lastLaunchConfig.iso || '';
  const isoTitle = isoPath ? path.basename(isoPath).replace(/\.[^.]+$/, '') : '';
  const serial = (engine.discSerial || '').trim().toUpperCase();
  const gameKey = serial || (isoTitle ? isoTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48) : 'ps1_bios');
  const gameTitle = isoTitle || (engine.activeProfile && engine.activeProfile.id !== 'generic' ? engine.activeProfile.name : (serial || 'PS1 Session'));
  return { gameKey, gameTitle, discHash: isoPath ? engine.launchHash || '' : '' };
}

async function createNamedSavestate(name) {
  const cleanName = String(name || '').trim().slice(0, 64) || `Bookmark ${new Date().toLocaleTimeString()}`;
  const id = `ss_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const stateName = `psxgs_${id}`;
  const session = engine.sessionId;
  const { gameKey, gameTitle } = getCurrentGameIdentity();
  const iso = engine.lastLaunchConfig.iso;

  const saveRes = await withCleanGt2Geometry(() =>
    pcsxHttp(`/api/v1/state/save?name=${encodeURIComponent(stateName)}`, 'GET', null, 4000));
  if (!saveRes.ok) throw new Error(`PCSX-Redux could not save state (HTTP ${saveRes.status})`);

  // Capture crisp live thumbnail PNG!
  let hasThumb = false;
  try {
    const scr = await pcsxHttp('/api/v1/screen/still', 'GET', null, 2500);
    if (scr.ok && scr.buffer.length > 100) {
      fs.writeFileSync(path.join(SAVESTATES_DIR, `${id}.png`), scr.buffer);
      hasThumb = true;
    }
  } catch {}

  const fingerprint = iso ? (await identifyImage(iso, true)).hash : '';
  if (session !== engine.sessionId) throw Error('Session changed while creating bookmark.');
  const entry = {
    id,
    name: cleanName,
    stateName,
    discHash: fingerprint,
    gameKey,
    gameTitle,
    profileId: engine.activeProfile ? engine.activeProfile.id : 'generic',
    iso: engine.lastLaunchConfig.iso || '',
    exe: engine.lastLaunchConfig.exe || '',
    bios: engine.lastLaunchConfig.bios || '',
    hasThumb,
    createdAt: new Date().toISOString(),
  };

  const catalog = loadSavestateCatalog();
  catalog.unshift(entry);
  saveSavestateCatalog(catalog);
  return { entry, savestates: catalog };
}

function normalizeSerialDir(gameKey) {
  return String(gameKey || '').replace(/[^a-zA-Z0-9]/g, '');
}

function findSstateFile(stateName, gameKey) {
  const root = getPcsxReduxStatesRoot();
  if (!fs.existsSync(root)) return null;
  const filename = `${path.basename(String(stateName || ''))}.sstate`;
  const targetDir = normalizeSerialDir(gameKey).toLowerCase();

  // Check matching serial subdirectory first (case-insensitive)
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    for (const d of entries) {
      if (d.isDirectory() && targetDir && d.name.toLowerCase() === targetDir) {
        const p = path.join(root, d.name, filename);
        if (fs.existsSync(p)) return { filePath: p, serialDir: d.name };
      }
    }
    // Fallback: search every subdirectory + root
    const direct = path.join(root, filename);
    if (fs.existsSync(direct)) return { filePath: direct, serialDir: '' };
    for (const d of entries) {
      if (d.isDirectory()) {
        const p = path.join(root, d.name, filename);
        if (fs.existsSync(p)) return { filePath: p, serialDir: d.name };
      }
    }
  } catch {}
  return null;
}

function getTargetSstatePath(stateName, gameKey, preferredSerialDir) {
  const root = getPcsxReduxStatesRoot();
  fs.mkdirSync(root, { recursive: true });
  const filename = `${path.basename(String(stateName || ''))}.sstate`;
  const rawDir = normalizeSerialDir(preferredSerialDir || gameKey).slice(0, 64);
  if (!rawDir || builtinExe(rawDir.toLowerCase()) || rawDir.toLowerCase() === 'ps1bios') {
    return path.join(root, filename);
  }
  // Reuse existing directory casing on disk if present (e.g., slus00152 vs SLUS00152)
  let dirName = rawDir;
  try {
    const existing = fs.readdirSync(root, { withFileTypes: true }).find(
      (d) => d.isDirectory() && d.name.toLowerCase() === rawDir.toLowerCase()
    );
    if (existing) dirName = existing.name;
  } catch {}
  const sub = path.join(root, dirName);
  fs.mkdirSync(sub, { recursive: true });
  return path.join(sub, filename);
}

async function identifyImage(iso, current = false) {
  const serial = current && engine.discSerial || await readBootSerial(iso).catch(() => '');
  const hash = await discHash(iso);
  if (current && engine.launchHash && hash !== engine.launchHash) {
    throw Error('Disc image changed since launch. Reopen the disc before using a bookmark.');
  }
  return { iso, serial, hash };
}

async function matchLocalIsoForEntry(entry) {
  if (builtinExe(entry.profileId)) return '';
  const active = engine.lastLaunchConfig.iso;
  const candidates = new Set([active, entry.iso]);
  for (const iso of candidates) {
    if (!iso || !fs.existsSync(iso)) continue;
    const candidate = await identifyImage(iso, iso === active);
    if (compatibleDisc(entry, candidate)) return iso;
  }
  return '';
}

async function loadNamedSavestate(id) {
  const session = engine.sessionId;
  const catalog = loadSavestateCatalog();
  const entry = catalog.find((s) => s.id === id);
  if (!entry) throw new Error('Save state bookmark not found');

  const program = builtinExe(entry.profileId);
  if (program && entry.gameKey !== entry.profileId) throw Error('Inconsistent built-in program bookmark.');
  const targetExe = program || entry.exe || '';
  const targetIso = targetExe ? '' : await matchLocalIsoForEntry(entry);
  const biosOnly = !targetExe && !targetIso && !entry.iso && !entry.discHash && entry.gameKey === 'ps1_bios';
  if (!targetExe && !targetIso && !biosOnly) {
    throw new Error('Disc mismatch. Load the same disc and revision used to save "' + entry.gameTitle + '" and retry. New saves require identical image data.');
  }
  const responsive = await isPcsxResponsive(700);
  if (session !== engine.sessionId) throw Error('Session changed while checking the disc. Retry loading the bookmark.');
  const current = engine.lastLaunchConfig;
  const sameGame = responsive && (program ? entry.profileId === engine.activeProfile.id :
    targetExe ? targetExe === current.exe : biosOnly ? !current.iso && !current.exe && !engine.discSerial :
    current.iso === targetIso);

  let relaunched = false;
  if (!sameGame) {
    const bios = entry.bios && fs.existsSync(entry.bios) ? entry.bios :
      program ? 'OPENBIOS' : loadConfig().bios || engine.lastLaunchConfig.bios;
    await launchPCSX({ bios, iso: targetIso, exe: targetExe });
    const online = await waitForPcsxOnline(10000);
    if (!online) throw new Error('PCSX-Redux did not boot in time to load this save state');
    await new Promise((r) => setTimeout(r, 450));
    relaunched = true;
  } else {
    await stopAllEffects();
  }

  const loadRes = await pcsxHttp(`/api/v1/state/load?name=${encodeURIComponent(entry.stateName)}`, 'GET', null, 4000);
  if (!loadRes.ok) throw new Error(`Could not load state "${entry.name}" (HTTP ${loadRes.status})`);
  rackController.clear();
  if (!relaunched) engine.sessionId++;

  await pcsxHttp('/api/v1/execution-flow?function=resume', 'POST', null, 1500).catch(() => {});
  engine.userPaused = false;
  engine.watchdog.ramTouched = false;
  engine.watchdog.stalledTicks = 0;

  // Refresh Clean Checkpoint Slot 0 + GPU/Profile detection for this exact spot!
  await new Promise((r) => setTimeout(r, 150));
  const status = await pcsxLua('glitch_status', {}, 'GET');
  if (status.ok && status.data.ok) updateNativeStatus(status.data);
  await refreshGameProfileAndVram(true).catch(() => {});
  await saveFullCheckpoint(0).catch(() => {});
  return { ok: true, entry, relaunched };
}

async function exportSavestatePack({ scope = 'current', profileId = '', gameKey = '' } = {}) {
  const catalog = loadSavestateCatalog();
  const curId = getCurrentGameIdentity();
  const activeProfId = profileId || (engine.activeProfile ? engine.activeProfile.id : '');
  const activeGameKey = gameKey || curId.gameKey || '';

  let selected = catalog;
  if (scope === 'current') {
    if (activeGameKey !== curId.gameKey) throw Error('Session changed. Reopen the bookmark browser.');
    const iso = engine.lastLaunchConfig.iso;
    const disc = iso ? await identifyImage(iso, true) : null;
    selected = catalog.filter(s => disc ? compatibleDisc(s, disc) :
      !s.discHash && s.gameKey === activeGameKey);
  }
  if (selected.length === 0) {
    throw new Error('No save states found to export for this selection.');
  }

  const packedEntries = [];
  for (const s of selected) {
    const found = findSstateFile(s.stateName, s.gameKey);
    if (!found) continue;
    const stateBuf = fs.readFileSync(found.filePath);
    const thumbPath = path.join(SAVESTATES_DIR, `${path.basename(s.id)}.png`);
    const thumbBuf = (s.hasThumb && fs.existsSync(thumbPath)) ? fs.readFileSync(thumbPath) : null;
    // Portable entry: ZERO local machine paths (iso/exe/bios completely scrubbed!)
    packedEntries.push({
      name: s.name,
      description: s.description || '',
      gameKey: s.gameKey || '',
      discHash: s.discHash || '',
      gameTitle: s.gameTitle || '',
      profileId: s.profileId || 'generic',
      serialDir: found.serialDir || normalizeSerialDir(s.gameKey),
      createdAt: s.createdAt || new Date().toISOString(),
      stateB64: stateBuf.toString('base64'),
      thumbB64: thumbBuf ? thumbBuf.toString('base64') : null,
    });
  }
  if (packedEntries.length === 0) {
    throw new Error('Could not locate any PCSX-Redux .sstate files on disk for the selected bookmarks.');
  }

  const packObj = {
    format: 'scph-rot-savestate-pack',
    version: 1,
    exportedAt: new Date().toISOString(),
    count: packedEntries.length,
    entries: packedEntries,
  };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(packObj), 'utf8'), { level: 6 });
  const slug = (scope === 'all' ? 'all-games' : (activeProfId && activeProfId !== 'generic' ? activeProfId : normalizeSerialDir(activeGameKey) || 'pack'))
    .toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  const filename = `scph-rot-${slug}-${packedEntries.length}states.scphrot-pack`;
  return { buffer: gz, filename, count: packedEntries.length };
}

async function importSavestatePack(rawBuf) {
  if (!rawBuf || rawBuf.length < 16) throw new Error('Empty or invalid save-state pack file');
  let jsonText;
  if (rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) {
    jsonText = zlib.gunzipSync(rawBuf).toString('utf8');
  } else {
    jsonText = rawBuf.toString('utf8');
  }
  let pack;
  try { pack = JSON.parse(jsonText); } catch { throw new Error('Pack file is not valid JSON or gzipped .scphrot-pack'); }
  if (!pack || pack.format !== 'scph-rot-savestate-pack' || !Array.isArray(pack.entries)) {
    throw new Error('Unrecognized file format (expected SCPH-ROT .scphrot-pack)');
  }

  const catalog = loadSavestateCatalog();
  let imported = 0;
  let skipped = 0;
  let autoLinked = 0;

  const currentIso = engine.lastLaunchConfig.iso;
  const disc = currentIso ? await identifyImage(currentIso, true).catch(() => null) : null;
  // Iterate in reverse so catalog.unshift preserves pack order!
  for (let i = pack.entries.length - 1; i >= 0; i--) {
    const item = pack.entries[i];
    if (!item || !item.name || typeof item.stateB64 !== 'string' || typeof item.gameKey !== 'string'
      || (item.discHash && (typeof item.discHash !== 'string' || !/^[a-f0-9]{64}$/.test(item.discHash)))
      || (builtinExe(item.profileId) && (item.profileId !== item.gameKey || item.discHash))) { skipped++; continue; }

    // Keep same-named saves for different disc revisions separate.
    const dup = catalog.find(
      (c) => c.name === item.name && (c.discHash || '') === (item.discHash || '') && (c.gameKey || '').toUpperCase() === (item.gameKey || '').toUpperCase()
    );
    if (dup) { skipped++; continue; }

    const id = `ss_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const stateName = `psxgs_${id}`;
    const stateBuf = Buffer.from(item.stateB64, 'base64');
    if (stateBuf.length < 1024) { skipped++; continue; }

    const targetSstate = getTargetSstatePath(stateName, item.gameKey, item.serialDir);
    fs.writeFileSync(targetSstate, stateBuf);

    let hasThumb = false;
    if (item.thumbB64) {
      try {
        const thumbBuf = Buffer.from(item.thumbB64, 'base64');
        if (thumbBuf.length > 64) {
          fs.writeFileSync(path.join(SAVESTATES_DIR, `${id}.png`), thumbBuf);
          hasThumb = true;
        }
      } catch {}
    }

    const matchedIso = disc && !builtinExe(item.profileId) && compatibleDisc({ ...item, imported:true }, disc) ? currentIso : '';
    if (matchedIso) autoLinked++;

    catalog.unshift({
      id,
      name: String(item.name).slice(0, 80),
      description: String(item.description || '').slice(0, 180),
      stateName,
      gameKey: String(item.gameKey || ''),
      discHash: item.discHash || '',
      gameTitle: String(item.gameTitle || item.gameKey || 'Imported PS1 Game'),
      profileId: String(item.profileId || 'generic'),
      iso: matchedIso,
      exe: builtinExe(item.profileId),
      bios: '',
      hasThumb,
      imported: true,
      createdAt: item.createdAt || new Date().toISOString(),
    });
    imported++;
  }

  saveSavestateCatalog(catalog);
  return { ok: true, imported, skipped, autoLinked, total: catalog.length, savestates: catalog };
}

// =========================================================================
// BUILT-IN OPEN-SOURCE CHAPTER / LEVEL WARPER (GERMS & TOMB RAIDER 1)
// Zero copyrighted assets — drives each game's own native scene/level loader!
// =========================================================================
const warpState = {
  active: false,
  warpId: '',
  label: '',
  detail: '',
  error: '',
};

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

async function tapPsxPad(bit, holdMs = 140, gapMs = 260) {
  await pcsxLua('pad_set', { mask: (1 << bit) }, 'GET').catch(() => {});
  await waitMs(holdMs);
  await pcsxLua('pad_set', { mask: 0 }, 'GET').catch(() => {});
  if (gapMs > 0) await waitMs(gapMs);
}

function findAsciiPtrInRam(ram, startOff, endOff, asciiStr) {
  const needle = Buffer.from(asciiStr + '\0', 'ascii');
  const idx = ram.indexOf(needle, startOff);
  if (idx >= startOff && idx < endOff) return (0x80000000 | idx) >>> 0;
  return 0;
}

function evalGermsScreenOuterLum(vram) {
  if (!vram || vram.length < VRAM_BYTES) return { outerLum: 0, edges: 0 };
  function evalBuf(yOff) {
    let outerLum = 0, outerN = 0, edges = 0;
    for (let y = 16; y < 224; y += 6) {
      let prev = -1;
      for (let x = 16; x < 304; x += 6) {
        const p = vram.readUInt16LE(((yOff + y) * 1024 + x) * 2);
        const lum = ((p & 31) * 24 + ((p >> 5) & 31) * 48 + ((p >> 10) & 31) * 8) / 10;
        if (x < 115 || x > 205 || y < 80 || y > 160) { outerLum += lum; outerN++; }
        if (prev >= 0 && Math.abs(lum - prev) > 14) edges++;
        prev = lum;
      }
    }
    return { outerLum: Math.round(outerLum / Math.max(1, outerN)), edges };
  }
  const a = evalBuf(0), b = evalBuf(240);
  return a.outerLum >= b.outerLum ? a : b;
}

async function warpToGermsChapter(warp) {
  warpState.detail = `Preparing Germs state for ${warp.name}...`;
  await stopAllEffects();
  await pcsxLua('germs_sliders', { reset: 1 }).catch(() => {});
  await waitMs(220);

  const ram = await getRawRam();
  if (!ram || ram.length < 0x1F0000) throw new Error('Could not read PS1 RAM from PCSX-Redux');

  // 1. Write authentic GameVars (0x1E0368: Day/Hour/Min + Building invasion states 9..27)
  const gv = Buffer.from(ram.subarray(0x1E0368, 0x1E0368 + 0xB4));
  const setVar = (idx, val) => gv.writeUInt16LE(val & 0xFFFF, idx * 2);
  setVar(61, Math.max(0, (warp.day || 1) - 1));
  setVar(62, warp.hour ?? 12);
  setVar(63, warp.min ?? 15);
  if (warp.mutant) {
    for (let v = 9; v <= 27; v++) setVar(v, 2000);
    setVar(6, 1);
  } else {
    setVar(6, 0);
    setVar(10, 100);
    if (warp.vars) {
      for (const [k, v] of Object.entries(warp.vars)) setVar(Number(k), v);
    }
  }
  await postRamSlice(0x1E0368, gv);

  // 2. Write authentic PlayerStatus (0x1E0710: energy, level, stats, weapons, mutant HUD)
  const ps = Buffer.from(ram.subarray(0x1E0710, 0x1E0710 + 0x58));
  const lv = warp.mutant ? 100 : (warp.level || 10);
  const stat = warp.mutant ? 100 : Math.min(99, Math.max(1, Math.round(lv * 1.4)));
  ps.writeInt16LE(warp.mutant ? 255 : 201, 0x00);
  ps.writeInt16LE(lv, 0x02);
  ps.writeUInt16LE(stat, 0x0C);
  ps.writeUInt16LE(stat, 0x0E);
  ps.writeUInt16LE(stat, 0x10);
  ps.writeUInt16LE(stat, 0x12);
  for (let w = 0; w < 5; w++) ps.writeUInt16LE(stat, 0x14 + w * 4);
  ps.writeUInt16LE(stat, 0x28);
  ps.writeInt16LE(warp.mutant ? 1 : 0, 0x2C);
  ps.writeInt16LE(2, 0x36);
  ps.writeInt16LE(0, 0x38);
  for (let l = 0; l < 5; l++) ps.writeInt16LE(0, 0x3A + l * 2);
  ps.writeInt16LE(1, 0x46); // limb_redraw
  ps.writeInt16LE(1, 0x48); // weapon_redraw
  await postRamSlice(0x1E0710, ps);

  // 3. Write authentic chapter weapons into Inventory (0x1E0770)
  if (Array.isArray(warp.weapons) && warp.weapons.length > 0) {
    const inv = Buffer.from(ram.subarray(0x1E0770, 0x1E0770 + 0x10));
    inv.writeInt16LE(warp.weapons.length, 0x00);
    inv.writeInt16LE(0, 0x02);
    inv.writeInt16LE(warp.weapons[0] ?? 0, 0x04);
    inv.writeInt16LE(warp.weapons[1] ?? -1, 0x06);
    await postRamSlice(0x1E0770, inv);
  }

  // 4. Trigger native SceneRequest / BuildingRequest at 0x1E0340!
  const curLoop = ram.readInt16LE(0x1E0340);
  const reqBuf = Buffer.alloc(0x24, 0);
  reqBuf.writeInt16LE(curLoop, 0x00);

  if (warp.type === 'office') {
    const ofcPtr = findAsciiPtrInRam(ram, 0x170000, 0x174000, '\\S\\OFC.S;1');
    if (!ofcPtr) throw new Error('Could not locate \\S\\OFC.S;1 string in Germs RAM (make sure you are past the title screen!)');
    reqBuf.writeInt16LE(0, 0x02);       // next_loop = 0 (office)
    reqBuf.writeInt16LE(0, 0x04);       // scene_index = 0
    reqBuf.writeInt16LE(0, 0x06);       // variant = 0
    reqBuf.writeInt16LE(0, 0x08);       // quit = 0
    reqBuf.writeInt16LE(1, 0x0A);       // change = 1
    reqBuf.writeUInt32LE(ofcPtr, 0x0C); // path
    reqBuf.writeInt16LE(1, 0x10);       // loop_param = 1
    reqBuf.writeInt16LE(0, 0x12);       // yaw = 0
    reqBuf.writeInt16LE(1, 0x14);       // c = 1
    reqBuf.writeInt16LE(0, 0x16);       // d = 0 (playable office!)
  } else if (warp.type === 'town') {
    const twnPtr = findAsciiPtrInRam(ram, 0x170000, 0x174000, '\\S\\TWN.S;1');
    if (!twnPtr) throw new Error('Could not locate \\S\\TWN.S;1 string in Germs RAM (make sure you are past the title screen!)');
    reqBuf.writeInt16LE(2, 0x02);                     // next_loop = 2 (town)
    reqBuf.writeInt16LE(1, 0x04);                     // scene_index = 1
    reqBuf.writeInt16LE(0, 0x06);                     // variant = 0
    reqBuf.writeInt16LE(0, 0x08);                     // quit = 0
    reqBuf.writeInt16LE(1, 0x0A);                     // change = 1
    reqBuf.writeUInt32LE(twnPtr, 0x0C);               // path
    reqBuf.writeInt16LE(1, 0x10);                     // loop_param = 1
    reqBuf.writeInt16LE(warp.yaw ?? 180, 0x12);       // yaw
    reqBuf.writeInt32LE(warp.tx ?? 23300, 0x14);      // pos_x (233m Downtown Indenco)
    reqBuf.writeInt32LE(-170, 0x18);                  // pos_y
    reqBuf.writeInt32LE(warp.tz ?? -5000, 0x1C);      // pos_z (-50m)
  } else {
    reqBuf.writeInt16LE(1, 0x02);                     // next_loop = 1 (building)
    reqBuf.writeInt16LE(warp.sceneIndex, 0x04);
    reqBuf.writeInt16LE(warp.variant ?? 1, 0x06);
    reqBuf.writeInt16LE(0, 0x08);
    reqBuf.writeInt16LE(1, 0x0A);                     // change = 1
    reqBuf.writeUInt32LE(0, 0x0C);
    reqBuf.writeInt16LE(warp.buildingKind || 0, 0x10);
    reqBuf.writeInt16LE(warp.buildingRoom || 0, 0x12);
    reqBuf.writeInt16LE((warp.variant ?? 1) === 1 ? 1 : 0, 0x14);
    reqBuf.writeInt16LE(0x41, 0x16);                  // 'A'
    reqBuf.writeInt16LE(warp.mapEntry || 0, 0x18);
    reqBuf.writeInt16LE(warp.yaw || 0, 0x1A);
    reqBuf.writeInt16LE(1, 0x1C);
    reqBuf.write(String(warp.code || 'PSN'), 0x20, 3, 'ascii');
  }

  warpState.detail = `Streaming ${warp.name} from disc...`;
  await postRamSlice(0x1E0340, reqBuf);

  // 5. Wait for Germs CD streaming + fade-in to finish cleanly (up to 24s)
  let visibleStreak = 0;
  for (let i = 0; i < 60; i++) {
    await waitMs(400);
    const vram = await getRawVram().catch(() => null);
    const st = evalGermsScreenOuterLum(vram);
    if (i >= 5 && st.outerLum >= 7 && st.edges >= 95) {
      visibleStreak++;
      if (visibleStreak >= 3) break;
    } else {
      visibleStreak = 0;
    }
  }
  await waitMs(250);
  await saveFullCheckpoint(0).catch(() => {});
  await refreshGameProfileAndVram(true).catch(() => {});
  return { ok: true, warp };
}

async function warpToTr1Level(warp) {
  warpState.detail = `Preparing Tomb Raider warp to ${warp.name}...`;
  await stopAllEffects();
  await pcsxLua('tr1_sliders', { reset: 1 }).catch(() => {});
  await waitMs(220);

  // Special case: Level 0 (Lara's Home) — soft-reset to Title Ring & pick Polaroid
  if (warp.num === 0) {
    warpState.detail = "Booting to Title Ring for Lara's Home (Croft Manor)...";
    await pcsxHttp('/api/v1/execution-flow?function=reset&type=soft', 'POST', null, 3000).catch(() => {});
    await waitMs(5200);
    for (let i = 0; i < 5; i++) {
      await tapPsxPad(3, 140, 650);  // Start
      await tapPsxPad(14, 140, 650); // Cross
    }
    await tapPsxPad(7, 160, 950);  // Left to Polaroid
    await tapPsxPad(14, 160, 1200); // Cross to load Lara's Home
    const start = Date.now();
    while (Date.now() - start < 20000) {
      await waitMs(550);
      const ram = await getRawRam().catch(() => null);
      const cur = (ram && ram.length > 0x87670) ? ram.readInt32LE(0x87668) : -1;
      const tr = await pcsxLua('tr1_status', {}, 'GET').catch(() => ({ data: {} }));
      if (cur === 0 && tr.data && tr.data.loaded && tr.data.roomCount >= 4) {
        await waitMs(900);
        await saveFullCheckpoint(0).catch(() => {});
        await refreshGameProfileAndVram(true).catch(() => {});
        return { ok: true, warp };
      }
    }
    throw new Error("Could not auto-enter Lara's Home from Title Ring — try entering a level first.");
  }

  // Ensure Tomb Raider is in a live level first (if on Title Ring, press Cross -> Cross to enter Caves briefly)
  const trCheck = await pcsxLua('tr1_status', {}, 'GET').catch(() => ({ data: {} }));
  if (!trCheck.data || !trCheck.data.loaded) {
    warpState.detail = 'Entering gameplay from Title Ring first...';
    await tapPsxPad(14, 150, 800);
    await tapPsxPad(14, 150, 900);
    for (let i = 0; i < 20; i++) {
      await waitMs(500);
      const chk = await pcsxLua('tr1_status', {}, 'GET').catch(() => ({ data: {} }));
      if (chk.data && chk.data.loaded && chk.data.roomCount >= 4) break;
    }
  }

  // Trigger Tomb Raider 1's native level_complete loader: CurrentLevel = target - 1, level_complete = 1!
  warpState.detail = `Triggering Tomb Raider level loader for ${warp.name}...`;
  const buf = Buffer.alloc(12);
  buf.writeInt32LE(warp.num - 1, 0);
  buf.writeInt32LE(warp.num - 1, 4);
  buf.writeInt32LE(1, 8);
  await postRamSlice(0x87668, buf);

  // Skip Stats screen -> Memory Card prompt ("Exit without saving") -> load target level!
  await waitMs(1550);
  await tapPsxPad(14, 150, 850); // Cross past Stats
  await tapPsxPad(6, 150, 350);  // Down to "Exit without saving"
  await tapPsxPad(14, 150, 650); // Cross to start CD load!

  warpState.detail = `Streaming ${warp.name} from disc...`;
  const start = Date.now();
  let lastSkipAt = Date.now();
  while (Date.now() - start < 26000) {
    await waitMs(550);
    const ram = await getRawRam().catch(() => null);
    const cur = (ram && ram.length > 0x87670) ? ram.readInt32LE(0x87668) : -1;
    const tr = await pcsxLua('tr1_status', {}, 'GET').catch(() => ({ data: {} }));
    const gpu = await detectSmartVramRegions().catch(() => null);
    const polys = (gpu && gpu.gpuInfo && gpu.gpuInfo.totalPolys) || 0;
    if (cur === warp.num && tr.data && tr.data.loaded && tr.data.roomCount >= 4 && polys >= 120) {
      await waitMs(1100);
      await saveFullCheckpoint(0).catch(() => {});
      await refreshGameProfileAndVram(true).catch(() => {});
      return { ok: true, warp, rooms: tr.data.roomCount, meshes: tr.data.meshCount, polys };
    }
    if (cur !== warp.num && (Date.now() - lastSkipAt) > 2600) {
      lastSkipAt = Date.now();
      await tapPsxPad(3, 120, 240);  // Start (skip FMV/cutscene)
      await tapPsxPad(14, 120, 240); // Cross
    }
  }
  throw new Error(`Timed out waiting for ${warp.name} to finish loading — make sure Tomb Raider 1 is in gameplay (not paused).`);
}

async function executeChapterWarp(warpId) {
  rackController.clear();
  if (warpState.active) throw new Error(`Already warping to ${warpState.label}...`);
  await refreshGameProfileAndVram(false);
  const profile = engine.activeProfile || PROFILES.generic;
  const warp = (profile.warps || []).find((w) => w.id === warpId);
  if (!warp) throw new Error(`Warp "${warpId}" is not available for the active game (${profile.name}).`);

  warpState.active = true;
  warpState.warpId = warp.id;
  warpState.label = warp.name;
  warpState.detail = `Warping to ${warp.name}...`;
  warpState.error = '';

  try {
    if (profile.id === 'germs') {
      return await warpToGermsChapter(warp);
    }
    if (profile.id === 'tomb_raider_1') {
      return await warpToTr1Level(warp);
    }
    throw new Error(`Built-in chapter warper is not configured for ${profile.name} yet.`);
  } catch (e) {
    warpState.error = e.message;
    throw e;
  } finally {
    warpState.active = false;
  }
}

function deleteNamedSavestate(id) {
  const catalog = loadSavestateCatalog();
  const next = catalog.filter((s) => s.id !== id);
  saveSavestateCatalog(next);
  const thumbPath = path.join(SAVESTATES_DIR, `${path.basename(id)}.png`);
  try { if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath); } catch {}
  return next;
}

// =========================================================================
// PSX CIRCUIT LAB: CUSTOM GLITCH RECIPES STORAGE (recipes.json)
// =========================================================================
function loadRecipes() {
  return readJsonStore(RECIPES_FILE, []);
}

function saveRecipes(list) {
  writeJsonStore(RECIPES_FILE, list);
}

// =========================================================================
// CROSS-GAME ORGAN SAMPLER (HARVEST & GRAFT REAL PS1 TEXTURES & PALETTES!)
// =========================================================================
function loadOrganCatalog() {
  return readJsonStore(ORGANS_CATALOG, []);
}

function saveOrganCatalog(list) {
  writeJsonStore(ORGANS_CATALOG, list);
}

function resampleVram16(srcBuf, sw, sh, dstW, dstH, mode, existingDst) {
  const out = Buffer.allocUnsafe(dstW * dstH * 2);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.floor((y * sh) / dstH) % sh;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.floor((x * sw) / dstW) % sw;
      const sp = srcBuf.readUInt16LE((sy * sw + sx) * 2);
      const dOff = (y * dstW + x) * 2;
      if (mode === 'blend' && existingDst) {
        const dp = existingDst.readUInt16LE(dOff);
        out.writeUInt16LE((((sp & 0x7BDE) + (dp & 0x7BDE)) >> 1) | (dp & 0x8000), dOff);
      } else if (mode === 'xor' && existingDst) {
        const dp = existingDst.readUInt16LE(dOff);
        out.writeUInt16LE(((sp ^ dp) & 0x7FFF) | (dp & 0x8000), dOff);
      } else {
        out.writeUInt16LE(sp, dOff);
      }
    }
  }
  return out;
}

async function harvestGameOrgan(name) {
  await refreshGameProfileAndVram(true).catch(() => {});
  const fullVram = await getRawVram();
  const { gameKey, gameTitle } = getCurrentGameIdentity();

  let texRects = getNamedTargetRects('textures');
  if (texRects.length === 0) texRects = getNamedTargetRects('world_tex');
  const texRect = texRects[0] || { x: 448, y: 0, width: 576, height: 256 };

  let palRects = getNamedTargetRects('palettes');
  const palRect = palRects[0] || { x: 384, y: 0, width: 64, height: 128 };

  const texBuf = extractVramRect(fullVram, texRect.x, texRect.y, texRect.width, texRect.height);
  const palBuf = extractVramRect(fullVram, palRect.x, palRect.y, palRect.width, palRect.height);

  const id = `org_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  fs.writeFileSync(path.join(ORGANS_DIR, `${id}_tex.bin`), texBuf);
  fs.writeFileSync(path.join(ORGANS_DIR, `${id}_clut.bin`), palBuf);

  let hasThumb = false;
  try {
    const scr = await pcsxHttp('/api/v1/screen/still', 'GET', null, 2500);
    if (scr.ok && scr.buffer.length > 100) {
      fs.writeFileSync(path.join(ORGANS_DIR, `${id}.png`), scr.buffer);
      hasThumb = true;
    }
  } catch {}

  const entry = {
    id,
    name: String(name || '').trim().slice(0, 60) || `${gameTitle} Organ`,
    gameKey,
    gameTitle,
    texW: texRect.width,
    texH: texRect.height,
    palW: palRect.width,
    palH: palRect.height,
    hasThumb,
    createdAt: new Date().toISOString(),
  };
  const catalog = loadOrganCatalog();
  catalog.unshift(entry);
  saveOrganCatalog(catalog);
  return { entry, organs: catalog };
}

async function graftGameOrgan({ id, part = 'both', mode = 'replace' }) {
  const catalog = loadOrganCatalog();
  const entry = catalog.find((o) => o.id === id);
  if (!entry) throw new Error('Harvested game organ not found');
  await ensureCheckpoint();
  await refreshGameProfileAndVram(false).catch(() => {});
  const fullVram = await getRawVram();
  let graftedParts = [];

  if (part === 'both' || part === 'textures') {
    const texPath = path.join(ORGANS_DIR, `${entry.id}_tex.bin`);
    if (fs.existsSync(texPath)) {
      const srcTex = fs.readFileSync(texPath);
      let dstRects = getNamedTargetRects('textures');
      if (dstRects.length === 0) dstRects = getNamedTargetRects('world_tex');
      if (dstRects.length === 0) dstRects = [{ x: 448, y: 0, width: 576, height: 256 }];
      for (const r of dstRects) {
        const orig = getOrCaptureVramBackup(fullVram, r);
        const out = resampleVram16(srcTex, entry.texW, entry.texH, r.width, r.height, mode, orig);
        await postVramRect(r.x, r.y, r.width, r.height, out);
      }
      graftedParts.push('textures');
    }
  }

  if (part === 'both' || part === 'palettes') {
    const palPath = path.join(ORGANS_DIR, `${entry.id}_clut.bin`);
    if (fs.existsSync(palPath)) {
      const srcPal = fs.readFileSync(palPath);
      let dstRects = getNamedTargetRects('palettes');
      if (dstRects.length === 0) dstRects = [{ x: 384, y: 0, width: 64, height: 128 }];
      for (const r of dstRects) {
        const orig = getOrCaptureVramBackup(fullVram, r);
        const out = resampleVram16(srcPal, entry.palW, entry.palH, r.width, r.height, mode, orig);
        await postVramRect(r.x, r.y, r.width, r.height, out);
      }
      graftedParts.push('palettes');
    }
  }

  return { ok: true, entry, part, mode, graftedParts };
}

function deleteGameOrgan(id) {
  const next = loadOrganCatalog().filter((o) => o.id !== id);
  saveOrganCatalog(next);
  for (const suffix of ['_tex.bin', '_clut.bin', '.png']) {
    try { fs.unlinkSync(path.join(ORGANS_DIR, `${path.basename(id)}${suffix}`)); } catch {}
  }
  return next;
}

// =========================================================================
// HARDWARE-ACCURATE GPU PACKET AUTO-DETECTION & GAME PROFILE SYNC
// =========================================================================
let pendingAnalysis = null;
function updateNativeStatus(lua) {
  const native = synthBridge.readStatus(lua);
  Object.assign(lua, native);
  Object.assign(engine, native);
  engine.legacySynth = lua.legacySynth || null;
}

async function refreshGameProfileAndVram(force = false) {
  const session = engine.sessionId;
  const now = Date.now();
  const current = () => ({ profile: engine.activeProfile, vramTargets: engine.vramTargets, gpuInfo: engine.gpuInfo });
  // The synth owns fixed pages. Avoid a texture scan while OpenBIOS boots.
  if (engine.synth || engine.scene3d.legacySynth || engine.legacySynth ||
      (!engine.scene3d.active && engine.lastLaunchConfig.exe === SYNTH_EXE)) {
    if (engine.activeProfile.id !== 'synth') {
      studioSignal.sync([]);
      engine.activeProfile = PROFILES.synth;
      engine.vramTargets = buildDynamicVramTargets(PROFILES.synth, null);
    }
    engine.gpuInfo = null;
    engine.discSerial = '';
    return current();
  }
  const sameScene = Boolean(engine.scene3d?.active) === (engine.activeProfile.id === 'scene3d');
  if (!force && sameScene && engine.gpuInfo && (now - engine.lastGpuAnalyzeAt) < 4000) {
    return current();
  }
  let gpuInfo = engine.gpuInfo;
  let freshScan = false;
  try {
    // Auto-detect and status often arrive together at launch. Share the
    // expensive GPU scan, but never reuse an old session's response.
    if (pendingAnalysis?.session !== session) {
      const request = pcsxLua('gpu_analyze', {}, 'GET').finally(() => {
        if (pendingAnalysis?.request === request) pendingAnalysis = null;
      });
      pendingAnalysis = { session, request };
    }
    const r = await pendingAnalysis.request;
    if (engine.sessionId !== session) return current();
    if (r.ok && r.data && r.data.ok) {
      gpuInfo = r.data;
      freshScan = true;
      engine.gpuInfo = gpuInfo;
      engine.lastGpuAnalyzeAt = now;
      if (!engine.discSerial) engine.discSerial = canonicalSerial(gpuInfo.discSerial);
    }
  } catch {
    if (engine.sessionId !== session) return current();
  }

  const profile = resolveProfile({
    scene3dActive: Boolean(engine.scene3d && engine.scene3d.active),
    discSerial: engine.discSerial,
    isoPath: engine.lastLaunchConfig.iso,
  });
  const vramTargets = buildDynamicVramTargets(profile, gpuInfo);
  engine.activeProfile = profile;
  engine.vramTargets = vramTargets;
  return { profile, vramTargets, gpuInfo, freshScan };
}

function getProfilePayload() {
  const p = engine.activeProfile || PROFILES.generic;
  return {
    id: p.id,
    name: p.name,
    research: profileResearch(p.id, engine.discSerial),
    badge: p.badge,
    defaultTarget: p.defaultTarget,
    defaultRamTarget: p.defaultRamTarget,
    vramTargets: engine.vramTargets || [],
    ramTargets: p.ramTargets || [],
    presets: p.presets || [],
    warps: (p.warps || []).map(({ id, num, area, name, desc }) => ({ id, num, area, name, desc })),
  };
}

async function detectSmartVramRegions() {
  const { profile, vramTargets, gpuInfo } = await refreshGameProfileAndVram(true);
  const map = {};
  for (const t of vramTargets) {
    map[t.id] = { ...t.rect, secondary: t.secondary };
  }
  return {
    ...map,
    profile: getProfilePayload(),
    vramTargets,
    gpuInfo,
    hasActiveTextures: profile.id !== 'synth' && (Boolean(gpuInfo && gpuInfo.textures) || profile.id !== 'generic'),
    scene3d: profile.id === 'scene3d',
  };
}

function findMatchingSecondaryRect(x, y, width, height) {
  for (const t of (engine.vramTargets || [])) {
    if (t.secondary && t.rect.x === x && t.rect.y === y && t.rect.width === width && t.rect.height === height) {
      return { targetId: t.id, secondary: t.secondary };
    }
  }
  if (engine.scene3d && engine.scene3d.active && x === 0 && y === 0 && width <= 320 && height <= 240) {
    return { targetId: 'screen', secondary: { x: 0, y: 240, width, height } };
  }
  return null;
}

function extractVramRect(fullVram, x, y, width, height) {
  const out = Buffer.allocUnsafe(width * height * 2);
  const rowBytes = width * 2;
  for (let row = 0; row < height; row++) {
    const srcOff = ((y + row) * VRAM_W + x) * 2;
    fullVram.copy(out, row * rowBytes, srcOff, srcOff + rowBytes);
  }
  return out;
}

// Save only the targeted rectangle(s) for a one-shot write. Streaming
// effects take a rack step when toggled and never allocate per-frame undo.
async function singleVramEdit(body, ramFeed = false, before = null) {
  const {x,y,width,height} = clampRect(body.x,body.y,body.width,body.height);
  const secondary = !ramFeed && findMatchingSecondaryRect(x,y,width,height)?.secondary;
  const edit = before || await rackController.capture();
  const vram = await getRawVram();
  const saved = [{x,y,width,height},secondary].filter(Boolean).map(r => ({
    ...r, data:extractVramRect(vram,r.x,r.y,r.width,r.height)
  }));
  const result = await (ramFeed ? runRamToVramOnce(body) : runVramGlitchOnce(body));
  rackController.record({...edit, restorePixels: async () => {
    for (const r of saved) await postVramRect(r.x,r.y,r.width,r.height,r.data);
  }});
  return result;
}

// Fast in-memory pixel FX (uses live 60 FPS screen buffer directly when targeting screen — ZERO HTTP GET delay!)
async function runVramGlitchOnce(opts) {
  const rect = clampRect(opts.x, opts.y, opts.width, opts.height);
  const { x, y, width, height } = rect;
  const mode = opts.mode || 'feedback';
  const amount = clamp(Number(opts.amount ?? 50), 1, 100);
  const shift = Math.floor(Number(opts.shift ?? 1)) & 15;
  const xorMask = Math.floor(Number(opts.xorMask ?? 0)) & 0xFFFF;
  const driftX = Math.floor(Number(opts.driftX ?? 4));
  const driftY = Math.floor(Number(opts.driftY ?? 2));
  const blockSize = clamp(Math.floor(Number(opts.blockSize ?? 16)), 4, 128);
  const tick = Number(opts.tick || 0);

  let dst;
  let fullVram = null;
  // A paused feed may still hold a processed frame after bypass or Stop All.
  const canUseLiveFrame =
    engine.latestFrame && !engine.latestFrame.studioProcessed &&
    engine.latestFrame.bpp === 0 &&
    engine.latestFrame.pixels.length === width * height * 2 &&
    x === 0 && y === 0 &&
    width === engine.latestFrame.width &&
    height === engine.latestFrame.height;

  if (canUseLiveFrame) {
    dst = Buffer.from(engine.latestFrame.pixels);
  } else {
    fullVram = await getRawVram();
    dst = extractVramRect(fullVram, x, y, width, height);
  }

  const pxCount = width * height;

  if (mode === 'feedback') {
    const srcBuf = canUseLiveFrame ? engine.latestFrame.pixels : null;
    const mixRatio = amount / 100;
    const srcX = clamp(Math.floor(Number(opts.srcX ?? 0)), 0, VRAM_W - 1);
    const srcY = clamp(Math.floor(Number(opts.srcY ?? 0)), 0, VRAM_H - 1);
    for (let row = 0; row < height; row++) {
      const syLocal = ((row + driftY) % height + height) % height;
      const syFull = (srcY + syLocal) % VRAM_H;
      for (let col = 0; col < width; col++) {
        const sxLocal = ((col + driftX) % width + width) % width;
        let sp = srcBuf
          ? srcBuf.readUInt16LE((syLocal * width + sxLocal) * 2)
          : fullVram.readUInt16LE((syFull * VRAM_W + ((srcX + sxLocal) % VRAM_W)) * 2);
        if (shift !== 0) sp = ((sp << shift) | (sp >>> (16 - shift))) & 0xFFFF;
        if (xorMask !== 0) sp ^= xorMask;
        const di = (row * width + col) * 2;
        if (mixRatio < 0.99) {
          const dp = dst.readUInt16LE(di);
          const r = Math.round((dp & 31) * (1 - mixRatio) + (sp & 31) * mixRatio) & 31;
          const g = Math.round(((dp >> 5) & 31) * (1 - mixRatio) + ((sp >> 5) & 31) * mixRatio) & 31;
          const b = Math.round(((dp >> 10) & 31) * (1 - mixRatio) + ((sp >> 10) & 31) * mixRatio) & 31;
          dst.writeUInt16LE((sp & 0x8000) | (b << 10) | (g << 5) | r, di);
        } else {
          dst.writeUInt16LE(sp, di);
        }
      }
    }
  } else if (mode === 'bitshift') {
    const s = shift === 0 ? 1 : shift;
    const prob = amount / 100;
    for (let i = 0; i < pxCount; i++) {
      if (prob < 1 && rackController.random.next() > prob) continue;
      const off = i * 2;
      let p = dst.readUInt16LE(off);
      if (p === 0) continue; // preserve transparent keying on trees!
      p = (((p << s) | (p >>> (16 - s))) ^ xorMask) & 0xFFFF;
      dst.writeUInt16LE(p || 0x0421, off);
    }
  } else if (mode === 'scanline_shear') {
    const rowBuf = Buffer.allocUnsafe(width * 2);
    const maxShift = Math.max(1, Math.round((amount / 100) * (width * 0.32)));
    for (let row = 0; row < height; row++) {
      const wave = Math.round(Math.sin((row + tick * 4) * 0.16) * maxShift * 0.6);
      const jitter = rackController.random.next() < (amount / 140) ? Math.round((rackController.random.next() * 2 - 1) * maxShift) : 0;
      const dx = ((wave + jitter) % width + width) % width;
      const rowOff = row * width * 2;
      for (let col = 0; col < width; col++) {
        const sc = (col + dx) % width;
        let p = dst.readUInt16LE(rowOff + sc * 2);
        if (xorMask && p !== 0) p ^= xorMask;
        rowBuf.writeUInt16LE(p, col * 2);
      }
      rowBuf.copy(dst, rowOff);
    }
  } else if (mode === 'clut_scramble') {
    const swaps = Math.max(16, Math.round((pxCount * amount) / 300));
    for (let i = 0; i < swaps; i++) {
      const a = Math.floor(rackController.random.next() * pxCount) * 2;
      const b = Math.floor(rackController.random.next() * pxCount) * 2;
      const pa = dst.readUInt16LE(a);
      const pb = dst.readUInt16LE(b);
      dst.writeUInt16LE((pb ^ xorMask) & 0xFFFF, a);
      dst.writeUInt16LE((pa ^ xorMask) & 0xFFFF, b);
    }
  } else if (mode === 'pixel_sort') {
    const threshold = Math.round((100 - amount) * 0.31);
    const rowArr = new Uint16Array(width);
    const luma = (p) => ((p & 31) * 3 + ((p >> 5) & 31) * 6 + ((p >> 10) & 31)) / 10;
    for (let row = 0; row < height; row++) {
      const rowOff = row * width * 2;
      for (let col = 0; col < width; col++) rowArr[col] = dst.readUInt16LE(rowOff + col * 2);
      let start = -1;
      for (let col = 0; col <= width; col++) {
        const active = col < width && luma(rowArr[col]) >= threshold;
        if (active && start === -1) start = col;
        else if (!active && start !== -1) {
          if (col - start > 2) {
            const slice = Array.from(rowArr.subarray(start, col));
            slice.sort((a, b) => luma(a) - luma(b));
            for (let k = 0; k < slice.length; k++) rowArr[start + k] = slice[k];
          }
          start = -1;
        }
      }
      for (let col = 0; col < width; col++) dst.writeUInt16LE(rowArr[col], rowOff + col * 2);
    }
  } else {
    const hits = Math.max(32, Math.round((pxCount * amount) / 100));
    const mask = xorMask || 0x5A5A;
    for (let i = 0; i < hits; i++) {
      const off = Math.floor(rackController.random.next() * pxCount) * 2;
      const p = dst.readUInt16LE(off);
      dst.writeUInt16LE((p ^ mask ^ Math.floor(rackController.random.next() * 0xFFFF)) & 0xFFFF, off);
    }
  }

  await postVramRect(x, y, width, height, dst);
  // Automatically mirror onto secondary double-buffered framebuffer OR secondary CLUT palette bank (e.g. TR1 dry+underwater CLUTs / double-buffered 384x240)!
  const secMatch = opts._skipSecondary ? null : findMatchingSecondaryRect(x, y, width, height);
  if (secMatch && secMatch.secondary) {
    const s = secMatch.secondary;
    if (secMatch.targetId === 'screen' && s.width === width && s.height === height) {
      await postVramRect(s.x, s.y, s.width, s.height, dst).catch(() => {});
    } else {
      await runVramGlitchOnce({ ...opts, x: s.x, y: s.y, width: s.width, height: s.height, _skipSecondary: true }).catch(() => {});
    }
  }
  return { x, y, width, height, mode };
}

let cachedLiveRam = null;
let cachedLiveRamAt = 0;

async function runRamToVramOnce(opts) {
  const rect = clampRect(opts.x, opts.y, opts.width, opts.height);
  const { x, y, width, height } = rect;
  const source = opts.source || 'live';
  let ramBuf;
  if (source === 'live') {
    const now = Date.now();
    // Refresh live RAM buffer every ~120ms while streaming VRAM at 60 FPS!
    if (!cachedLiveRam || now - cachedLiveRamAt > 120) {
      cachedLiveRam = await getRawRam();
      cachedLiveRamAt = now;
    }
    ramBuf = cachedLiveRam;
  } else {
    ramBuf = loadDumpBuffer(source);
    if (!ramBuf || ramBuf.length < 4) throw new Error(`RAM dump "${source}" not found`);
  }

  const ramLen = ramBuf.length;
  const baseOffset = ((Math.floor(Number(opts.offset) || 0) % ramLen) + ramLen) % ramLen;
  const stride = clamp(Math.floor(Number(opts.stride) || 1), 1, 64);
  const xorMask = Math.floor(Number(opts.xorMask) || 0) & 0xFFFF;
  const bitShift = Math.floor(Number(opts.bitShift) || 0) & 15;
  const corruptPct = clamp(Number(opts.corruptPct) || 0, 0, 100);

  const pxCount = width * height;
  const out = Buffer.allocUnsafe(pxCount * 2);
  for (let i = 0; i < pxCount; i++) {
    const byteIdx = (baseOffset + i * 2 * stride) % (ramLen - 1);
    let p = ramBuf.readUInt16LE(byteIdx);
    if (bitShift !== 0) p = ((p << bitShift) | (p >>> (16 - bitShift))) & 0xFFFF;
    if (xorMask !== 0) p ^= xorMask;
    if (corruptPct > 0 && rackController.random.next() * 100 < corruptPct) p ^= Math.floor(rackController.random.next() * 0xFFFF);
    out.writeUInt16LE(p & 0xFFFF, i * 2);
  }
  await postVramRect(x, y, width, height, out);
  return { x, y, width, height, source, offset: baseOffset };
}

async function restoreCircuitVramBackups() {
  const backups = engine.circuitVram.origBackups;
  if (!backups || backups.size === 0) return;
  const entries = [...backups.values()];
  backups.clear();
  for (const { rect, buf } of entries) {
    await postVramRect(rect.x, rect.y, rect.width, rect.height, buf).catch(() => {});
  }
}

function syncCircuitVramMirror(luaCircuit, previousVideoIds) {
  if (!luaCircuit || !Array.isArray(luaCircuit.modules)) return;
  studioSignal.sync(engine.activeProfile.id === 'synth' ? [] : luaCircuit.modules, previousVideoIds);
  const cv = engine.circuitVram;
  const hadAny = cv.vramFx.length > 0 || cv.vramCables.length > 0;
  const oldPhases = new Map(cv.vramFx.map((x) => [x.id, x.phase || 0]));
  cv.vramFx = luaCircuit.modules
    .filter((m) => m.kind === 'vram' && m.enabled)
    .map((m) => ({ ...m, phase: oldPhases.get(m.id) || 0 }));
  cv.vramCables = luaCircuit.modules
    .filter((m) => m.kind === 'cable' && m.enabled && (m.dest === 'vram_clut' || m.dest === 'vram_tex_feed'));
  if (luaCircuit.telemetry) cv.telemetry = luaCircuit.telemetry;
  if (hadAny && cv.vramFx.length === 0 && cv.vramCables.length === 0) {
    restoreCircuitVramBackups().catch(() => {});
  }
}

async function refreshCircuitVramMirrorFromLua() {
  try {
    const r = await pcsxLua('circuit_status', {}, 'GET');
    if (r.ok && r.data && r.data.ok) syncCircuitVramMirror(r.data);
  } catch {}
}

function getScreenFbRects() {
  const targets = engine.vramTargets || [];
  if (engine.activeProfile.id === 'synth') return targets.filter(t => t.id.startsWith('buffer')).map(t => t.rect);
  const screen = targets.find((t) => t.id === 'screen');
  if (screen) {
    const r = screen.rect || screen;
    const list = [clampRect(r.x, r.y, r.width, r.height)];
    if (screen.secondary) list.push(clampRect(screen.secondary.x, screen.secondary.y, screen.secondary.width, screen.secondary.height));
    return list;
  }
  return [{ x: 0, y: 0, width: 320, height: 240 }];
}

function getNamedTargetRects(id) {
  const targets = engine.vramTargets || [];
  const t = targets.find((x) => x.id === id) || targets.find((x) => x.id.includes(id));
  if (!t) return [];
  const r = t.rect || t;
  const list = [clampRect(r.x, r.y, r.width, r.height)];
  if (t.secondary) list.push(clampRect(t.secondary.x, t.secondary.y, t.secondary.width, t.secondary.height));
  return list;
}

function getOrCaptureVramBackup(fullVram, r) {
  const key = `${r.x},${r.y},${r.width},${r.height}`;
  const map = engine.circuitVram.origBackups;
  if (!map.has(key)) {
    map.set(key, { rect: r, buf: extractVramRect(fullVram, r.x, r.y, r.width, r.height) });
  }
  return map.get(key).buf;
}

async function runCircuitVramTick() {
  const cv = engine.circuitVram;
  const hasVramFx = cv.vramFx.length > 0;
  const hasCables = cv.vramCables.length > 0;
  if (!hasVramFx && !hasCables) return;

  cv.tick++;
  const fullVram = await getRawVram();
  const fbRects = getScreenFbRects();

  // 1. REAL PS1 VRAM Patchbay Cables (Live Hardware Signals -> Real Color Palettes & 3D Textures!)
  if (hasCables) {
    const tel = cv.telemetry || {};
    const evalSig = (src) => {
      if (src === 'spu_audio') return tel.spuEnergy || 0;
      if (src === 'ext_bass') return tel.extBass || 0;
      if (src === 'ext_mid') return tel.extMid || 0;
      if (src === 'ext_high') return tel.extHigh || 0;
      if (src === 'ext_beat') return tel.extBeat || 0;
      if (src === 'joypad') return tel.padEnergy || 0;
      if (src === 'ram_motion') return tel.motionEnergy || 0.3;
      if (src === 'cpu_pc') return ((cv.tick * 37) % 100) / 100;
      return 0.5 + 0.35 * Math.sin(cv.tick * 0.14) + 0.15 * Math.cos(cv.tick * 0.31);
    };
    let clutGain = 0;
    let texGain = 0;
    for (const cab of cv.vramCables) {
      const g = evalSig(cab.source) * (cab.strength || 75);
      if (cab.dest === 'vram_clut') clutGain = Math.max(clutGain, g);
      if (cab.dest === 'vram_tex_feed') texGain = Math.max(texGain, g);
    }
    if (clutGain >= 4) {
      const shift = clamp(Math.floor((clutGain / 100) * 13) + 1, 1, 14);
      const clutRects = getNamedTargetRects('palettes');
      for (const r of clutRects) {
        const orig = getOrCaptureVramBackup(fullVram, r);
        const buf = Buffer.from(orig);
        for (let i = 0; i < buf.length; i += 2) {
          const p = buf.readUInt16LE(i);
          if (p !== 0) {
            const rgb = p & 0x7FFF;
            const rot = ((rgb << shift) | (rgb >>> (15 - shift))) & 0x7FFF;
            buf.writeUInt16LE((p & 0x8000) | rot, i);
          }
        }
        await postVramRect(r.x, r.y, r.width, r.height, buf);
      }
    }
    if (texGain >= 4) {
      const texRects = getNamedTargetRects('textures');
      if (texRects.length > 0) {
        const r = texRects[0];
        getOrCaptureVramBackup(fullVram, r);
        const ram = await getRawRam();
        const rows = clamp(Math.floor((texGain / 100) * 64), 8, Math.min(96, r.height));
        const yOff = (cv.tick * 7) % Math.max(1, r.height - rows);
        const out = Buffer.allocUnsafe(r.width * rows * 2);
        const ramStart = (0x080000 + cv.tick * 2048) % Math.max(1, ram.length - out.length);
        ram.copy(out, 0, ramStart, ramStart + out.length);
        await postVramRect(r.x, r.y + yOff, r.width, rows, out);
      }
    }
  }

  // 2. 100% REAL IN-EMULATOR PS1 VRAM SIGNAL FX (writes straight to real PS1 Textures & Color Palettes!)
  if (!hasVramFx) return;
  for (const vf of cv.vramFx) {
    vf.phase = (vf.phase || 0) + (vf.speed ?? 40) * 0.014;
  }

  // Group VRAM FX by target region ('palettes' vs 'textures') so stacked VRAM bends compose cleanly in ONE write!
  const palEffects = cv.vramFx.filter((f) => f.target === 'palettes' || (f.target !== 'textures' && f.fx === 'rgb555_twist'));
  const texEffects = cv.vramFx.filter((f) => !palEffects.includes(f));

  // A. Real PS1 Color Palette (CLUT) VRAM Bends (visible across the entire 3D game inside PCSX-Redux!)
  if (palEffects.length > 0) {
    let palRects = getNamedTargetRects('palettes');
    if (palRects.length === 0) palRects = getNamedTargetRects('textures');
    for (const r of palRects) {
      const orig = getOrCaptureVramBackup(fullVram, r);
      const buf = Buffer.from(orig);
      for (const vf of palEffects) {
        const amp = (vf.strength || 65) / 100;
        const ph = vf.phase || 0;
        const rotShift = clamp(Math.floor(((Math.sin(ph) * 0.5 + 0.5) * 13 + 1) * amp), 1, 14);
        const xorM = Math.floor((Math.cos(ph * 0.7) * 0.5 + 0.5) * 0x7FFF * amp) & 0x7FFF;
        for (let i = 0; i < buf.length; i += 2) {
          const p = buf.readUInt16LE(i);
          if (p === 0) continue;
          const rgb = p & 0x7FFF;
          const cr = rgb & 31;
          const cg = (rgb >> 5) & 31;
          const cb = (rgb >> 10) & 31;
          let swapped = cg | (cb << 5) | (cr << 10);
          swapped = ((swapped << rotShift) | (swapped >>> (15 - rotShift))) & 0x7FFF;
          if (amp > 0.55) swapped ^= (xorM & 0x4210);
          buf.writeUInt16LE((p & 0x8000) | (swapped & 0x7FFF), i);
        }
      }
      await postVramRect(r.x, r.y, r.width, r.height, buf);
    }
  }

  // B. Real PS1 Active 3D Texture Page VRAM Bends (visible on every 3D wall, floor, & character inside PCSX-Redux!)
  if (texEffects.length > 0) {
    let texRects = getNamedTargetRects('textures');
    if (texRects.length === 0) texRects = getNamedTargetRects('world_tex');
    if (texRects.length === 0) texRects = [{ x: 448, y: 0, width: 576, height: 256 }];

    for (const r of texRects) {
      const orig = getOrCaptureVramBackup(fullVram, r);
      const isIterative = texEffects.some((f) => f.fx === 'vram_ghost' || f.fx === 'screen_bleed');
      const buf = isIterative ? extractVramRect(fullVram, r.x, r.y, r.width, r.height) : Buffer.from(orig);
      const w = r.width;
      const h = r.height;

      for (const vf of texEffects) {
        const amp = (vf.strength || 65) / 100;
        const ph = vf.phase || 0;

        if (vf.fx === 'screen_bleed' && fbRects.length > 0) {
          const src = fbRects[0];
          const cw = Math.min(src.width, w);
          const ch = Math.min(src.height, h);
          const slice = extractVramRect(fullVram, src.x, src.y, cw, ch);
          const ox = Math.floor((Math.sin(ph) * 0.5 + 0.5) * Math.max(0, w - cw));
          for (let y = 0; y < ch; y++) {
            slice.copy(buf, (y * w + ox) * 2, y * cw * 2, (y + 1) * cw * 2);
          }
        } else if (vf.fx === 'hsync_tear') {
          const maxShift = Math.max(3, Math.floor(amp * 44));
          const copy = Buffer.from(buf);
          const rowBytes = w * 2;
          for (let y = 0; y < h; y++) {
            const shift = Math.floor(Math.sin(y * 0.14 + ph * 2.2) * maxShift + Math.cos(y * 0.05 - ph * 1.4) * (maxShift * 0.5));
            if (!shift) continue;
            let s = shift % w;
            if (s < 0) s += w;
            const row = y * rowBytes;
            const split = s * 2;
            const tail = rowBytes - split;
            copy.copy(buf, row, row + split, row + rowBytes);
            copy.copy(buf, row + tail, row, row + split);
          }
        } else if (vf.fx === 'vram_ghost') {
          // Iterative feedback smear right across the PS1's live 3D textures!
          const ox = Math.floor(Math.sin(ph) * Math.max(2, amp * 10));
          const oy = Math.floor(Math.cos(ph * 0.7) * Math.max(1, amp * 6));
          const copy = Buffer.from(buf);
          for (let y = 0; y < h; y++) {
            const sy = (y + oy + h) % h;
            const dRow = y * w * 2;
            const sRow = sy * w * 2;
            for (let x = 0; x < w; x++) {
              const sx = (x + ox + w) % w;
              const p1 = copy.readUInt16LE(dRow + x * 2);
              const p2 = orig.readUInt16LE(sRow + sx * 2);
              buf.writeUInt16LE((p1 ^ (p2 & 0x1CE7)) & 0x7FFF, dRow + x * 2);
            }
          }
        } else if (vf.fx === 'pixel_drip') {
          const dripLen = Math.max(4, Math.floor(amp * 36));
          const strideX = Math.max(1, Math.floor(4 - amp * 3));
          for (let x = 0; x < w; x += strideX) {
            let carry = 0, rem = 0;
            for (let y = 0; y < h; y++) {
              const off = (y * w + x) * 2;
              const p = buf.readUInt16LE(off);
              const lum = (p & 31) + ((p >> 5) & 31) + ((p >> 10) & 31);
              if (lum > 34) { carry = p; rem = dripLen; }
              else if (rem > 0) { buf.writeUInt16LE(carry, off); rem--; }
            }
          }
        } else if (vf.fx === 'rgb555_twist') {
          const rot = clamp(Math.floor(((Math.sin(ph) * 0.5 + 0.5) * 12 + 1) * amp), 1, 14);
          for (let i = 0; i < buf.length; i += 2) {
            const p = buf.readUInt16LE(i);
            const rgb = p & 0x7FFF;
            buf.writeUInt16LE((p & 0x8000) | (((rgb << rot) | (rgb >>> (15 - rot))) & 0x7FFF), i);
          }
        }
      }

      await postVramRect(r.x, r.y, w, h, buf);
    }
  }
}

// =========================================================================
// DOUBLE-BUFFERED 60 FPS VRAM EFFECT & LIVE LAYER PUMP (16ms TICK!)
// =========================================================================
setInterval(async () => {
  const hasPins = engine.pinnedLayers.some((l) => l.enabled);
  const hasFx = engine.vramFxLoop.enabled;
  const hasRamFeed = engine.ramFeedLoop.enabled;
  const hasCircuitVram = engine.circuitVram.vramFx.length > 0 || engine.circuitVram.vramCables.length > 0;
  if (!hasPins && !hasFx && !hasRamFeed && !hasCircuitVram) return;
  // Allow 2 overlapped HTTP uploads (double-buffered = ~57-60 FPS!)
  if (engine.inFlightUploads >= 2) return;

  engine.inFlightUploads++;
  try {
    if (hasCircuitVram) {
      await runCircuitVramTick();
    }
    if (hasRamFeed) {
      await runRamToVramOnce(engine.ramFeedLoop);
      if (engine.ramFeedLoop.scrollSpeed !== 0) {
        engine.ramFeedLoop.offset = (engine.ramFeedLoop.offset + engine.ramFeedLoop.scrollSpeed) & 0x1FFFFF;
      }
    }
    if (hasFx) {
      engine.vramFxLoop.tick++;
      await runVramGlitchOnce(engine.vramFxLoop);
    }
    if (hasPins) {
      for (const layer of engine.pinnedLayers) {
        if (!layer.enabled) continue;
        await postVramRect(layer.x, layer.y, layer.width, layer.height, layer.data);
        const sec = findMatchingSecondaryRect(layer.x, layer.y, layer.width, layer.height);
        if (sec && sec.secondary && sec.secondary.width === layer.width && sec.secondary.height === layer.height) {
          await postVramRect(sec.secondary.x, sec.secondary.y, sec.secondary.width, sec.secondary.height, layer.data).catch(() => {});
        }
      }
    }
    engine.lastTickError = null;
  } catch (err) {
    engine.lastTickError = err.message;
  } finally {
    engine.inFlightUploads--;
  }
}, 16);

// =========================================================================
// MULTI-SIGNAL AUTO-RESCUE & AUTO-REBIRTH WATCHDOG (500ms)
// Detects: Hard PCSX crash/hang, Unexpected Pause, VSync Halt, MIPS CPU
// Exception Trap, Soft Game Freeze (RAM+Video stuck), and Black-Screen Crash!
// =========================================================================
async function executeAutoRescue(reason) {
  const wd = engine.watchdog;
  const now = Date.now();
  // Reset consecutive counter if it has been healthy for > 10s
  if (now - wd.lastRescueAt > 10000) wd.consecutiveRescues = 0;
  wd.consecutiveRescues++;

  if (wd.consecutiveRescues === 1) {
    // First try: step back 1 glitch (preserves earlier cool glitches!)
    await undoLastGlitch({ isAutoRescue: true, reason });
  } else if (wd.consecutiveRescues === 2) {
    // Second rapid crash: rewind ~3-6s to a proven healthy state
    await rewindGameplay({ isAutoRescue: true, reason: `${reason} — rewound to a healthy moment!` });
  } else {
    // Third rapid crash: full restore to clean Checkpoint 0
    await resetToClean(0);
    wd.rescueCount++;
    wd.lastRescueAt = Date.now();
    wd.lastRescueReason = `${reason} — restored clean checkpoint!`;
  }
}

// A delayed health probe must not launch two recoveries or undo a newer
// edit. Serialize recovery with rack mutations, leaving ordinary probes free.
let probing = false;
setInterval(async () => {
  if (probing) return;
  probing = true;
  try { await probeEmulator(); }
  catch (err) { console.warn('Emulator recovery failed:', err.message); }
  finally { probing = false; }
}, 500);

async function probeEmulator() {
  if (!engine.autoRescue || engine.recovering) return;
  if (engine.scene3d && engine.scene3d.active) return; // 3D scene mesh corruption is already crash-proof!

  const wd = engine.watchdog;
  const now = Date.now();
  // Cooldown 1.6s right after a rescue so restored state can start rendering frames
  if (now - wd.lastRescueAt < 1600) return;

  // Watch hard crashes whenever a game session is active AND either RAM was touched or we have a disk checkpoint
  const canWatchHardCrash = engine.launchedSession && (wd.ramTouched || engine.hasDiskCheckpoint || engine.hasDiskUndo);
  if (!canWatchHardCrash && !wd.ramTouched) return;
  const session = engine.sessionId, blast = wd.lastBlastAt;
  const stale = () => session !== engine.sessionId || blast !== wd.lastBlastAt || !engine.autoRescue || engine.recovering;
  const rescue = reason => rackController.serial(() => {
    if (stale()) return;
    if (!reason) return engine.launchedSession && rebirthEmulator(1, 'PCSX-Redux crashed or hung');
    if (wd.ramTouched && !engine.userPaused) return executeAutoRescue(reason);
  });

  let flow = null;
  try {
    const flowRes = await readExecutionFlow(600);
    if (stale()) return;
    if (!flowRes.ok) throw new Error('HTTP ' + flowRes.status);
    flow = JSON.parse(flowRes.buffer.toString('utf8'));
    wd.unreachableTicks = 0;
  } catch {
    if (canWatchHardCrash && !stale()) {
      wd.unreachableTicks++;
      // ~1.8s-2.4s unreachable -> PCSX-Redux crashed to desktop or hung! Auto-Rebirth!
      if (wd.unreachableTicks >= 3) {
        wd.unreachableTicks = 0;
        await rescue();
      }
    }
    return;
  }

  // Only inspect soft-freezes / CPU traps / unexpected pauses when RAM was glitched (and not manually paused)
  if (!wd.ramTouched || engine.userPaused) {
    wd.stalledTicks = 0;
    return;
  }

  // Signal 1: Unexpected pause (PCSX-Redux auto-paused on an unhandled CPU exception / illegal op)
  if (!flow.running) {
    await rescue('Auto-Rescue caught an unexpected PS1 crash/pause');
    return;
  }

  let lua = null;
  try {
    const luaRes = await pcsxLua('glitch_status', {}, 'GET');
    if (luaRes.ok && luaRes.data && luaRes.data.ok) lua = luaRes.data;
  } catch {
    return;
  }
  if (!lua || stale()) return;
  wd.lastLuaStaticRam = lua.staticRamFrames || 0;
  if (lua.rawPC) wd.lastRawPC = lua.rawPC;

  // Signal 2: MIPS CPU Exception Trap (PC stuck in BIOS exception handler or wild address)
  if ((lua.badPcFrames || 0) >= 12) {
    await rescue('Auto-Rescue caught a PS1 CPU exception crash');
    return;
  }

  // Signal 3: Hard VSync Halt (hardware frameCount stopped advancing)
  const f = lua.frameCount;
  if (f === wd.lastFrame) {
    wd.stalledTicks++;
    if (wd.stalledTicks >= 3) {
      wd.stalledTicks = 0;
      await rescue('Auto-Rescue caught a complete PS1 freeze');
      return;
    }
  } else {
    wd.stalledTicks = 0;
    wd.lastFrame = f;
  }

  // Signals 4 & 5: Soft Game Freeze & Sudden Black-Screen Crash (within 15s after a RAM blast)
  const sinceBlast = now - wd.lastBlastAt;
  if (sinceBlast >= 900 && sinceBlast <= 15000) {
    const ramFrozen = (lua.staticRamFrames || 0) >= 60;      // ~1.0s of zero RAM writes across ALL 2MB
    const videoFrozen = wd.staticVideoFrames >= 60;           // ~1.0s identical pixels
    const longVideoFrozen = wd.staticVideoFrames >= 240;      // ~4.0s completely stone-still screen (catches ISR-alive freezes)
    const fastBlackCrash = !wd.wasSolidBeforeBlast && wd.solidScreenFrames >= 90 && ramFrozen; // ~1.5s black + dead RAM
    const longBlackCrash = !wd.wasSolidBeforeBlast && wd.solidScreenFrames >= 270;             // ~4.5s stuck black (ignores normal 1-2s loading fades!)

    if (ramFrozen && videoFrozen && (!wd.wasRamStaticBeforeBlast || !wd.wasStaticBeforeBlast)) {
      await rescue('Auto-Rescue caught a soft game freeze');
      return;
    }
    if (fastBlackCrash || longBlackCrash) {
      await rescue('Auto-Rescue caught a black-screen crash');
      return;
    }
    if (!wd.wasStaticBeforeBlast && longVideoFrozen) {
      await rescue('Auto-Rescue caught a frozen game screen');
      return;
    }
  }
}

// =========================================================================
// HTTP ROUTER + WEBSOCKET UPGRADE
// =========================================================================
function readBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.destroyed) return reject(new Error('Request closed'));
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) { reject(new Error('Request body too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('aborted', () => reject(new Error('Request aborted')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  if (!req.jsonData) {
    const buf = await readBody(req, req.url.startsWith('/api/studio/') ? 64 * 1024 * 1024 : 2 * 1024 * 1024);
    req.jsonData = buf.length ? JSON.parse(buf.toString('utf8')) : {};
    if (!req.jsonData || typeof req.jsonData !== 'object') throw new Error('Expected a JSON object');
  }
  return req.jsonData;
}

function sendJson(res, obj, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function sendBin(res, buf, contentType = 'application/octet-stream', status = 200) {
  res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
}

async function focusPCSXWindow() {
  if (process.platform === 'linux') return focusLinuxWindow(engine.emulatorProc);
  if (process.platform !== 'win32') return false;
  const pair = await findStudioPair(emulatorConfig(findEmulator(ROOT_DIR)));
  if (!pair) return false;
  try {
    const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinBring {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$p = Get-Process -Id ${pair.window} -ErrorAction SilentlyContinue
if ($p -and $p.ProcessName -eq 'pcsx-redux.main' -and $p.MainWindowHandle -ne 0) {
  [void][WinBring]::ShowWindow($p.MainWindowHandle, 9)
  [void][WinBring]::SetForegroundWindow($p.MainWindowHandle)
  Write-Output "OK"
}
`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true });
    return out.trim() === 'OK';
  } catch {
    return false;
  }
}

async function launchPCSX({ bios, iso, exe } = {}, opts = {}) {
  const location = emulatorLocation(ROOT_DIR);
  const args = ['-webserver', '-webserver-port', String(PCSX_PORT), '-dofile', LUA_SCRIPT, '-run'];
  args.push(...location.args);
  const chosenBios = bios !== undefined ? String(bios).trim() : engine.lastLaunchConfig.bios;
  if (chosenBios === 'OPENBIOS') {
    // PCSX can keep its own BIOS path outside the emulator folder.
    const base = getPcsxReduxStatesRoot();
    let configured = '';
    try { configured = JSON.parse(fs.readFileSync(path.join(base,'pcsx.json'),'utf8')).emulator?.Bios || ''; } catch {}
    const found = [path.join(EMULATOR_DIR,'openbios.bin'), path.join(base,'openbios.bin'),
      path.join(path.dirname(location.exe),'openbios.bin'), configured]
      .find(p => typeof p === 'string' && path.basename(p).toLowerCase() === 'openbios.bin' && fs.existsSync(p));
    if (found) args.push('-bios',found);
  } else if (chosenBios) {
    if (!fs.existsSync(chosenBios)) throw new Error(`BIOS not found: ${chosenBios}`);
    args.push('-bios', path.resolve(chosenBios));
  }
  const chosenIso = iso ? String(iso).trim() : '';
  if (chosenIso) {
    if (!fs.existsSync(chosenIso)) throw new Error(`Game image not found: ${chosenIso}`);
    args.push('-iso', path.resolve(chosenIso));
  }
  const chosenExe = exe ? String(exe).trim() : '';
  if (chosenExe) {
    if (!fs.existsSync(chosenExe)) throw new Error(`PS-EXE not found: ${chosenExe}`);
    args.push('-loadexe', path.resolve(chosenExe));
  }

  const serial = await readBootSerial(chosenIso).catch(() => '');
  // Check the replacement files before interrupting the current session.
  await releaseEmulatorPort(emulatorConfig(location.exe), engine.emulatorProc);
  engine.emulatorProc = null;
  engine.luaSocket?.destroy();
  engine.luaSocket = null;
  engine.latestFrame = null;
  engine._fpsCounter = engine.streamFps = 0;
  engine.sessionId++;
  studioSignal.sync([]);
  cachedLiveRam = null;
  engine.circuitVram.telemetry = { spuEnergy: 0, padEnergy: 0, motionEnergy: 0 };
  engine.circuitVram.tick = 0;
  engine.lastLaunchConfig = { bios: chosenBios, iso: chosenIso, exe: chosenExe };
  engine.launchedSession = false;
  rackController.clear();
  rackController.random.reset(0x1337BEEF);
  engine.userPaused = false;
  engine.vramFxLoop.enabled = false;
  engine.ramFeedLoop.enabled = false;
  engine.pinnedLayers = [];
  engine.circuitVram.vramFx = [];
  engine.circuitVram.vramCables = [];
  engine.circuitVram.origBackups.clear();
  // In-memory anchors always belong to the previous emulator process.
  engine.hasCheckpoint = false;
  if (!opts.preserveDiskState) {
    engine.lastVramSnapshot = null;
    engine.hasDiskCheckpoint = false;
    engine.hasDiskUndo = false;
    engine.lastDiskUndoAt = 0;
    engine.watchdog.consecutiveRescues = 0;
  }
  engine.watchdog.ramTouched = false;
  engine.watchdog.stalledTicks = 0;
  engine.watchdog.unreachableTicks = 0;
  engine.watchdog.staticVideoFrames = 0;
  engine.watchdog.solidScreenFrames = 0;
  engine.scene3d = { active: false };
  engine.synth = null;
  engine.legacySynth = null;
  engine.discSerial = serial;
  engine.launchHash = '';
  const config = engine.lastLaunchConfig;
  if (chosenIso) discHash(chosenIso).then(hash => {
    if (config === engine.lastLaunchConfig) engine.launchHash = hash;
  }).catch(() => {}); // Hash errors surface when creating or opening a bookmark.
  engine.gpuInfo = null;
  engine.lastGpuAnalyzeAt = 0;
  engine.activeProfile = resolveProfile({
    scene3dActive: chosenExe === SCENE3D_EXE,
    synthActive: chosenExe === SYNTH_EXE,
    discSerial: serial,
  });
  engine.vramTargets = buildDynamicVramTargets(engine.activeProfile, null);

  const child = spawn(location.exe, args, { cwd: location.cwd, detached: true, stdio: 'ignore', windowsHide: false });
  await once(child, 'spawn');
  child.unref();
  engine.emulatorProc = child;
  engine.launchedSession = true;
  // Redux exits successfully when its window is closed. A saved checkpoint
  // must not cause Auto-Rescue to reopen a program the user just closed.
  child.once('exit', code => {
    if (code === 0 && engine.emulatorProc === child) {
      engine.launchedSession = false;
      engine.watchdog.ramTouched = false;
    }
  });
  if (chosenBios && !builtinExe(engine.activeProfile.id)) saveConfig({ bios: chosenBios });
  return { pid: child.pid, args };
}

const rackController = createRackController({
  engine, pcsxLua, ensureCheckpoint, syncCircuitVramMirror, getCurrentGameIdentity,
  restoreCircuitVramBackups,
  prepareRam: async () => { await maybeSaveDiskUndo(); markPreBlastState(); },
  hasDump: source => fs.existsSync(path.join(DUMPS_DIR, path.basename(source))),
});
const surfaceRoute = require('./surfaces')({
  engine, getRawRam, getRawVram, postVramRect, getCurrentGameIdentity,
  async getFramebuffers() {
    const { freshScan, gpuInfo } = await refreshGameProfileAndVram(true);
    if (!freshScan || !gpuInfo?.framebuffers?.length) return null;
    return [...getScreenFbRects(), ...gpuInfo.framebuffers];
  },
  ensureCheckpoint, pcsxLua, rackController, readJson, sendJson,
});
const analyze = require('./analyze')({
  dataRoot: DATA_DIR,
  getRawRam, getRawVram, getCurrentGameIdentity, engine, readJsonStore, writeJsonStore, readJson, sendJson,
  postVramRect, extractVramRect, sendBin, readBody, ensureCheckpoint,
});

// Serialize rack operations so quick taps and automation cannot interleave a
// capture, replacement and undo. Keep status, video and unrelated reads live.
const rackRoutes = /^\/api\/(?:history|rack(?:\/(?:controls|quick|chaos))?|seed|circuit\/.+|preset\/run|(?:tr1|doa|germs)\/(?:glitch|loop|restore)|ram\/(?:blast|live)|vram\/(?:glitch|ram-feed)|lab\/vram|dumps\/graft-ram|undo|rewind|stop-all|reset-clean|rebirth|warp\/jump|checkpoint\/save|savestates\/(?:load|save)|emulator\/launch(?:-3d|-synth)?)$/;
const trackEdits = /^\/api\/(?:circuit\/(?:(?:gpu|wave|spu|vram|cable)\/add|hw|mod\/(?:update|remove)|clear)|(?:tr1|doa|germs)\/loop|vram\/(?:glitch|ram-feed))$/;

function beforeFaderGesture(before, body) {
  // Direct WebSocket edits precede the final HTTP request, so the current
  // snapshot can already contain the slider's final value.
  let target = before.rack.modules.find(m => m.id === body.id);
  for (const field of ['tr1Mode', 'doaMode', 'germsMode']) {
    if (body[field]) target = before.rack[field + 's'].find(m => m.mode === body[field]);
  }
  if (!target || !(body.action === 'set' || target.mode && !target.kind)) return true;
  const key = body.strength != null ? 'strength' : body.spread != null ? 'spread' : 'speed';
  if (Number.isFinite(body.previousValue)) target[key] = body.previousValue;
  return target[key] !== body[key];
}

async function handleRackRequest(req, res, pathname, query) {
  // Binary VRAM edits must not interleave with a launch or state restore.
  if (pathname === '/api/lab/vram') return analyze(req, res, pathname, query);
  const body = req.method === 'POST' ? await readJson(req) : {};
  if (pathname === '/api/history') {
    if (body.sessionId !== engine.sessionId || body.gameKey !== getCurrentGameIdentity().gameKey || engine.recovering) {
      return sendJson(res, { ok: false, error: 'The PS1 session changed.' }, 409);
    }
    const r = await pcsxLua('history_state', {op:body.op, id:body.id});
    if (r.ok && r.data.ok && body.op === 'restore') rackController.clear();
    return sendJson(res, r.data, r.ok ? 200 : r.status);
  }
  if (req.method === 'POST' && ((body.sessionId !== undefined && body.sessionId !== engine.sessionId)
      || (body.gameKey !== undefined && body.gameKey !== getCurrentGameIdentity().gameKey))) {
    return sendJson(res, { ok:false, error:'The PS1 session changed.' }, 409);
  }
  if (pathname === '/api/rack/quick' || pathname === '/api/rack/chaos') {
    const chaos = pathname === '/api/rack/chaos';
    const { sessionId, gameKey, fx, strength } = body;
    const valid = () => sessionId === engine.sessionId && gameKey === getCurrentGameIdentity().gameKey &&
      !engine.recovering && engine.activeProfile.id !== 'synth' &&
      !engine.synth && !engine.legacySynth && !engine.scene3d.legacySynth;
    if (!valid()) return sendJson(res, {ok:false, error:'Start a game or the 3D Test Scene to use these effects.'}, 409);
    if (!chaos && fx !== '' && !QuickEffects.games.some(effect => effect.fx === fx)) {
      return sendJson(res, {ok:false, error:'Choose a quick effect.'}, 400);
    }
    if (!chaos && (fx || strength !== undefined) && (!Number.isInteger(strength) || strength < 1 || strength > 100)) {
      return sendJson(res, {ok:false, error:'Choose a strength from 1 to 100.'}, 400);
    }
    const before = await rackController.capture();
    const modules = chaos ? ChaosEffects.change(before.rack.modules, body) : QuickEffects.change(before.rack.modules, fx, strength);
    if (modules === before.rack.modules) return sendJson(res, {ok:true, ...before});
    const reroll = chaos && body.mode !== 'clear';
    if (reroll) {
      // Do not keep replacing a user's clean anchor during an automatic run.
      if (!engine.hasCheckpoint && !engine.hasDiskCheckpoint) await ensureCheckpoint();
      if (!engine.hasCheckpoint && !engine.hasDiskCheckpoint) {
        return sendJson(res, {ok:false, error:'Save a clean checkpoint before running Chaos.'}, 409);
      }
    } else if (!chaos && fx) await ensureCheckpoint();
    if (!valid()) return sendJson(res, {ok:false, error:'The PS1 session changed.'}, 409);
    const rack = { ...before.rack, modules };
    return sendJson(res, await rackController.apply({rack}, before, true, { reroll }));
  }
  if (pathname === '/api/rack') {
    if (req.method === 'GET') return sendJson(res, { ok: true, ...await rackController.capture() });
    if (req.method === 'POST') {
      const preserve = body.historyRestore === true && body.history === false;
      return sendJson(res, await rackController.apply(body, undefined, preserve));
    }
  }
  if (pathname === '/api/seed') return sendJson(res, { ok: true, seed: await rackController.seed(body.seed) });
  if (pathname === '/api/circuit/gpu/add') {
    // Reject incompatible effects before even capturing the current rack.
    validateGpuEffect(body.fx || 'vortex', engine.activeProfile.id);
  }
  if (pathname === '/api/rack/controls') {
    const before = body.history ? await rackController.capture() : null;
    const result = body.gestureOnly && before ? { ok: true } : await rackController.controls(body.rack);
    if (before) rackController.record({ ...before, gesture: typeof body.gesture === 'string' ? body.gesture.slice(0,64) : undefined });
    return sendJson(res, result);
  }
  const surgicalLoop = pathname === '/api/ram/live' && /^(tr1|doa|germs)_/.test(body.target);
  const memoryEdit = body.bake || body.dest === 'ram_crosswire' ||
    (/\/(?:blast|glitch|graft-ram)$/.test(pathname) && !pathname.startsWith('/api/vram/')) ||
    (pathname === '/api/ram/live' && body.enabled && !surgicalLoop);
  const track = body.history !== false && (surgicalLoop || (trackEdits.test(pathname) &&
    (!pathname.startsWith('/api/vram/') || body.continuous !== undefined)));
  const before = track || memoryEdit ? await rackController.capture() : null;
  const changed = before && (pathname !== '/api/circuit/mod/update' || beforeFaderGesture(before, body));
  return handleRequest(req, res, pathname, query, (response, data, status = 200) => {
    if (data?.ok && status < 400) {
      if (memoryEdit) rackController.recordMemory(before, data.undoStamp);
      else if (changed) rackController.record(before);
    }
    sendJson(response, data, status);
  });
}

let activeWrites = 0;
let backingUp = false;
async function handleBackup(req, res, restore) {
  const port = req.socket.localPort === 80 ? '' : ':' + req.socket.localPort;
  const host = req.headers.host;
  if (req.method !== 'POST' || !['127.0.0.1' + port, 'localhost' + port].includes(host) ||
      req.headers.origin !== 'http://' + host || req.headers['x-scph-rot'] !== 'backup') {
    return sendJson(res, { ok: false, error: 'Use Settings in the local studio.' }, 403);
  }
  const limit = restore ? MAX_BACKUP_BYTES : 1024 * 1024;
  const length = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(length) || length > limit) {
    return sendJson(res, { ok: false, error: restore ? 'Choose a backup up to 256 MiB.' : 'Browser settings exceed 1 MiB.' }, 413);
  }
  if (backingUp) return sendJson(res, { ok: false, error: 'Another backup or restore is in progress.' }, 409);
  backingUp = true;
  try {
    const body = await readBody(req, limit);
    const paths = { root: DATA_DIR, statesRoot: getPcsxReduxStatesRoot() };
    if (restore) {
      const online = await isPcsxResponsive();
      const proc = engine.emulatorProc;
      if (online || engine.recovering || engine.launchedSession || (engine.luaSocket && !engine.luaSocket.destroyed) ||
          (proc && proc.exitCode === null && proc.signalCode === null)) {
        return sendJson(res, { ok: false, error: 'Close PCSX-Redux before restoring. If already closed, restart the studio.' }, 409);
      }
    }
    // No awaits between checking pending writes and replacing the catalogs.
    if (activeWrites) return sendJson(res, { ok: false, error: 'Wait for studio changes to finish, then try again.' }, 409);
    if (!restore) {
      const preferences = body.length ? JSON.parse(body.toString('utf8')) : {};
      const archive = exportBackup({ ...paths, preferences });
      res.setHeader('Content-Disposition', 'attachment; filename="' + archive.filename + '"');
      res.setHeader('X-Backup-Files', archive.files);
      res.setHeader('X-Missing-States', archive.missingStates);
      res.setHeader('X-Missing-Thumbnails', archive.missingThumbnails);
      return sendBin(res, archive.buffer);
    }
    const result = restoreBackup(paths, body);
    const config = loadConfig();
    engine.gamesDir = config.gamesDir;
    engine.lastLaunchConfig.bios = config.bios;
    return sendJson(res, { ok: true, ...result });
  } finally {
    backingUp = false;
  }
}

const server = http.createServer(async (req, res) => {
  let writing = false;
  try {
    const { pathname, searchParams: query } = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (pathname === '/api/backup/export' || pathname === '/api/backup/restore') {
      return await handleBackup(req, res, pathname.endsWith('/restore'));
    }
    writing = req.method === 'POST';
    if (writing) activeWrites++;
    if ((req.method === 'POST' && rackRoutes.test(pathname)) ||
        (req.method === 'GET' && (pathname === '/api/rack' || pathname === '/api/circuit/status'))) {
      return await rackController.serial(() => handleRackRequest(req, res, pathname, query));
    }
    await handleRequest(req, res, pathname, query, sendJson);
  } catch (err) {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    if (!res.headersSent) sendJson(res, { ok: false, error: err.message || String(err) }, status);
  } finally {
    if (writing) activeWrites--;
  }
});

// Runs inside the same serial queue as disc launches, checkpoints and Undo.
async function runMemoryPreset(preset, stack, body) {
  const session = engine.sessionId, profile = engine.activeProfile.id, serial = engine.discSerial;
  const { type, mode, variable } = preset.action;
  const atlas = type === 'profile_texture' ? profileTextures :
    type === 'doa_texture' ? doa : type.startsWith('ape_') ? ape : null;
  // Ape Escape shares one terrain sheet. Other targets reroll independently.
  const atlasKey = type.startsWith('ape_') ? 'terrain' : mode;
  const variation = variable ? {
    seed: body.seed === undefined ? crypto.randomInt(1, 0x100000000) : body.seed,
    strength: body.strength === undefined ? 85 : body.strength,
  } : undefined;
  if (variable && (!Number.isInteger(variation.seed) || variation.seed < 1 || variation.seed > 0xffffffff ||
      !Number.isInteger(variation.strength) || variation.strength < 1 || variation.strength > 100)) {
    throw Object.assign(new Error('Use a seed from 1 to 4294967295 and strength from 1 to 100.'), { status:400 });
  }
  const verify = () => {
    if (engine.sessionId !== session || engine.activeProfile.id !== profile || engine.discSerial !== serial ||
        engine.recovering || engine.synth || engine.legacySynth || engine.scene3d.legacySynth ||
        (preset.discSerial && serial !== preset.discSerial) ||
        (preset.game && (profile !== preset.game || !engine.activeProfile.researchSerials.includes(serial))) ||
        (type.startsWith('ape_') && (profile !== 'ape_escape' || serial !== 'SCUS_944.23'))) {
      throw Object.assign(new Error('The PS1 session changed.'), { status:409 });
    }
  };
  async function scan() {
    verify();
    const { freshScan, gpuInfo } = await refreshGameProfileAndVram(true);
    verify();
    const frame = engine.latestFrame;
    if (atlas) {
      atlas.checkScene(frame, freshScan && gpuInfo, mode);
      return gpuInfo;
    }
    if (!freshScan || frame?.bpp !== 0 || frame.width !== gpuInfo.dispW || frame.height !== gpuInfo.dispH ||
        !gpuInfo.framebuffers?.length || (serial && gpuInfo.discSerial && canonicalSerial(gpuInfo.discSerial) !== serial)) {
      throw Object.assign(new Error('Wait for a live game scene with visible textures.'), { status:409 });
    }
    return { ...gpuInfo, framebuffers:[...gpuInfo.framebuffers, ...getScreenFbRects()] };
  }
  const native = ['ape_glitch', 'tr1_roll', 'doa_roll', 'gt2_roll', 'germs_roll', 'spu_glitch'].includes(type);
  async function bridge(checkOnly) {
    verify();
    const result = await pcsxLua(type, { mode, ...variation, checkOnly:checkOnly ? 1 : 0 });
    verify();
    if (!result.ok || !result.data?.ok) {
      throw Object.assign(new Error(result.data?.error || 'Restart the studio and emulator to update the Lua bridge.'), { status:409 });
    }
    return result.data;
  }
  async function prepare(undo) {
    const gpu = await scan();
    const vram = await getRawVram();
    verify();
    if (type === 'texture_roll') return textureRoll.prepare(mode, gpu, vram, undo, variation);
    const cache = engine.atlases?.session === session ? engine.atlases.targets.get(atlasKey) : null;
    return atlas.prepare(mode, gpu, vram, undo, variation, cache);
  }
  // A failed preflight must not clear live layers or save a new checkpoint.
  if (type === 'ape_glitch') await scan();
  const hasAnchor = () => engine.hasCheckpoint || engine.hasDiskCheckpoint;
  if (!native) await prepare();
  else if (!stack || !hasAnchor() || type === 'ape_glitch') await bridge(true);
  verify();
  if (!hasAnchor()) await ensureCheckpoint();
  if (!hasAnchor()) throw Object.assign(new Error('Save a checkpoint before editing game memory.'), { status:409 });
  const before = await rackController.capture();
  verify();
  if (!stack) await stopAllEffects();
  if (native) {
    const result = await bridge(false);
    rackController.recordMemory(before, result.undoStamp);
    return { ok:true, preset, stacked:stack, variation, result };
  }
  async function write(undo) {
    const change = await prepare(undo);
    const { x, y, width, height } = change.rect;
    await postVramRect(x, y, width, height, change.data);
    verify();
    if (atlas && variable) {
      if (engine.atlases?.session !== session) engine.atlases = { session, targets:new Map() };
      const targets = engine.atlases.targets;
      const cache = targets.get(atlasKey) || { recent:[] };
      // Undo can bring back a roll older than the eight recent uploads.
      // Restore its source too, once the emulator accepts the exact bytes.
      cache.clean = undo ? undo.clean : change.clean;
      cache.recent.unshift(change.data);
      cache.recent.length = Math.min(cache.recent.length, 8);
      targets.set(atlasKey, cache);
    }
    return change;
  }
  const change = await write();
  rackController.record({ ...before, restorePixels: () => write(change) });
  return { ok:true, preset, stacked:stack, variation, rect:change.rect };
}

async function handleRequest(req, res, pathname, query, sendJson) {
    if (pathname.startsWith('/api/surfaces/')) return surfaceRoute(req, res, pathname, query);
    if (pathname === '/api/synth/material' && req.method === 'GET') {
      if (!Number.isInteger(engine.synth?.layerSpeed) || engine.recovering ||
          String(engine.sessionId) !== query.get('session')) {
        return sendJson(res, {ok:false,error:'Video Synth is unavailable.'}, 409);
      }
      return sendBin(res, extractVramRect(await getRawVram(),320,0,256,192));
    }
    if (pathname === '/api/synth/material' && req.method === 'POST') {
      const pixels = await readBody(req, 256 * 192 * 2);
      if (pixels.length !== 256 * 192 * 2) return sendJson(res, {ok:false, error:'Expected a 256 × 192 PS1 texture.'}, 400);
      return rackController.serial(async () => {
        if (!Number.isInteger(engine.synth?.layerSpeed) || engine.recovering ||
            String(engine.sessionId) !== query.get('session')) {
          return sendJson(res, {ok:false,error:'Start the current Video Synth before sending video.'}, 409);
        }
        await postVramRect(320, 0, 256, 192, pixels);
        return sendJson(res, {ok:true});
      });
    }
    if (pathname.startsWith('/api/lab/')) return await analyze(req, res, pathname, query);
    if (pathname.startsWith('/api/studio/')) return await require('./studio-store').handle({ req, res, pathname, query, readJson, sendJson, root: DATA_DIR });

    if (pathname === '/api/status' && req.method === 'GET') {
      const session = engine.sessionId;
      let connected = false;
      let flow = null;
      let lua = null;
      try {
        const flowRes = await readExecutionFlow(700);
        if (flowRes.ok) {
          connected = true;
          flow = JSON.parse(flowRes.buffer.toString('utf8'));
          const luaRes = await pcsxLua('glitch_status', {}, 'GET');
          if (engine.sessionId === session && luaRes.ok && luaRes.data && luaRes.data.ok) {
            lua = luaRes.data;
            updateNativeStatus(lua);
            if (lua.anchors && lua.anchors[0]) engine.hasCheckpoint = true;
            engine.watchdog.lastLuaStaticRam = lua.staticRamFrames || 0;
            if (lua.rawPC) engine.watchdog.lastRawPC = lua.rawPC;
            await refreshGameProfileAndVram(false);
          }
        }
      } catch {
        connected = false;
      }
      if (engine.sessionId !== session) {
        connected = false;
        flow = lua = null;
      }

      return sendJson(res, {
        ok: true,
        connected,
        streamFps: engine.streamFps,
        streamConnected: Boolean(engine.luaSocket && !engine.luaSocket.destroyed),
        scene3dBuilt: fs.existsSync(SCENE3D_EXE),
        synthBuilt: fs.existsSync(SYNTH_EXE),
        synthSupported: 4,
        synth: connected && lua ? engine.synth : null,
        sessionId: engine.sessionId,
        studioBuild: buildAtStartup,
        studioVersion: require('./package.json').version,
        scene3d: connected && lua ? engine.scene3d : { active: false },
        discSerial: engine.discSerial,
        gameIdentity: getCurrentGameIdentity(),
        profile: getProfilePayload(),
        gpuInfo: engine.gpuInfo,
        savestateCount: loadSavestateCatalog().length,
        defaultBios: fs.existsSync(DEFAULT_BIOS) ? DEFAULT_BIOS : '',
        gamesDir: engine.gamesDir,
        launchConfig: engine.lastLaunchConfig,
        autoRescue: engine.autoRescue,
        hasCheckpoint: engine.hasCheckpoint,
        hasDiskCheckpoint: engine.hasDiskCheckpoint,
        hasDiskUndo: engine.hasDiskUndo,
        recovering: engine.recovering,
        undoDepth: lua ? (lua.undoDepth || 0) + rackController.depth : 0,
        rackUndoDepth: lua ? rackController.depth : 0,
        seed: rackController.random.seed,
        rewindDepth: lua ? (lua.rewindDepth || 0) : 0,
        rescueCount: engine.watchdog.rescueCount,
        lastRescueReason: engine.watchdog.lastRescueReason,
        canRebirth: Boolean(engine.launchedSession && (engine.lastLaunchConfig.iso || engine.lastLaunchConfig.exe || engine.lastLaunchConfig.bios)),
        flow,
        lua,
        pinnedLayers: engine.pinnedLayers.map(({ id, name, x, y, width, height, enabled }) => ({
          id, name, x, y, width, height, enabled,
        })),
        dumps: listDumps(),
      });
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
      const body = await readJson(req);
      if (body.autoRescue !== undefined) engine.autoRescue = Boolean(body.autoRescue);
      if (body.gamesDir !== undefined) {
        engine.gamesDir = String(body.gamesDir).trim();
        saveConfig({ gamesDir: engine.gamesDir });
      }
      if (body.bios !== undefined) {
        engine.lastLaunchConfig.bios = String(body.bios).trim();
        saveConfig({ bios: engine.lastLaunchConfig.bios });
      }
      return sendJson(res, { ok: true, autoRescue: engine.autoRescue, gamesDir: engine.gamesDir, bios: engine.lastLaunchConfig.bios });
    }

    if (pathname === '/api/games/scan' && req.method === 'GET') {
      const dir = (query.get('dir') || engine.gamesDir || '').trim();
      if (query.get('dir') !== null && dir) {
        engine.gamesDir = dir;
        saveConfig({ gamesDir: dir });
      }
      if (!dir) return sendJson(res, { ok: true, dir: '', games: [] });
      if (!fs.existsSync(dir)) return sendJson(res, { ok: false, error: `Folder not found: ${dir}` }, 404);
      const games = scanGamesFolder(dir);
      return sendJson(res, { ok: true, dir, games });
    }

    if (pathname === '/api/dialog/folder' && req.method === 'POST') {
      const body = await readJson(req);
      const picked = await openNativeDialog('folder', body.initialDir || engine.gamesDir);
      if (!picked) return sendJson(res, { ok: true, cancelled: true, dir: engine.gamesDir });
      engine.gamesDir = picked;
      saveConfig({ gamesDir: picked });
      const games = scanGamesFolder(picked);
      return sendJson(res, { ok: true, cancelled: false, dir: picked, games });
    }

    if (pathname === '/api/dialog/bios' && req.method === 'POST') {
      const body = await readJson(req);
      const startDir = body.initialDir || (engine.lastLaunchConfig.bios && fs.existsSync(engine.lastLaunchConfig.bios) ? path.dirname(engine.lastLaunchConfig.bios) : '');
      const picked = await openNativeDialog('bios', startDir);
      if (!picked) return sendJson(res, { ok: true, cancelled: true });
      engine.lastLaunchConfig.bios = picked;
      saveConfig({ bios: picked });
      return sendJson(res, { ok: true, cancelled: false, bios: picked });
    }

    if (pathname === '/api/emulator/focus' && req.method === 'POST') {
      const focused = await focusPCSXWindow();
      const error = process.platform === 'linux' && engine.launchedSession
        ? 'Switch to PCSX-Redux using your desktop. Window focus requires wmctrl on X11.'
        : 'Start a PS1 session first.';
      return sendJson(res, { ok: focused, error: focused ? undefined : error }, focused ? 200 : 404);
    }

    if (pathname === '/api/emulator/launch' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, { ok: true, ...await launchPCSX(body) });
    }

    if (['/api/emulator/launch-3d', '/api/emulator/launch-synth'].includes(pathname) && req.method === 'POST') {
      const exe = pathname.endsWith('-synth') ? SYNTH_EXE : SCENE3D_EXE;
      if (!fs.existsSync(exe)) {
        return sendJson(res, { ok: false, error: 'Missing PS1 program homebrew/' + path.basename(exe) }, 404);
      }
      const body = await readJson(req);
      return sendJson(res, {
        ok: true,
        ...await launchPCSX({
          bios: body.bios !== undefined ? body.bios : (fs.existsSync(DEFAULT_BIOS) ? DEFAULT_BIOS : 'OPENBIOS'),
          exe,
        }),
      });
    }

    if (pathname === '/api/scene3d/set' && req.method === 'POST') {
      const body = await readJson(req);
      const r = await pcsxLua('scene3d_set', body);
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/synth' && req.method === 'POST') {
      const patch = await readJson(req);
      if (query.has('session') && String(engine.sessionId) !== query.get('session')) {
        return sendJson(res, {ok:false,error:'The PS1 session changed.'}, 409);
      }
      const r = await synthBridge.set(patch);
      return sendJson(res, r.data, r.status);
    }

    if (pathname === '/api/flow' && req.method === 'POST') {
      const body = await readJson(req);
      const fn = body.function || 'resume';
      if (fn === 'pause') engine.userPaused = true;
      else if (fn === 'resume' || fn === 'reset') {
        engine.userPaused = false;
        if (fn === 'reset') {
          rackController.clear();
          engine.watchdog.ramTouched = false;
          engine.watchdog.stalledTicks = 0;
        }
      }
      let url = `/api/v1/execution-flow?function=${encodeURIComponent(fn)}`;
      if (body.type) url += `&type=${encodeURIComponent(body.type)}`;
      const r = await pcsxHttp(url, 'POST');
      return sendJson(res, { ok: r.ok });
    }

    if (pathname === '/api/screen' && req.method === 'GET') {
      const r = await pcsxHttp('/api/v1/screen/still', 'GET', null, 2500);
      if (!r.ok) return sendJson(res, { ok: false, error: 'Screen unavailable' }, 502);
      return sendBin(res, r.buffer, 'image/png');
    }

    if (pathname === '/api/checkpoint/save' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, { ok: true, ...(await saveFullCheckpoint(body.slot ?? 0)) });
    }

    if (pathname === '/api/undo' && req.method === 'POST') {
      if (rackController.depth && !engine.recovering && await isPcsxResponsive(800)) {
        return sendJson(res, await rackController.undo());
      }
      return sendJson(res, await undoLastGlitch({ isAutoRescue: false }));
    }

    if (pathname === '/api/rewind' && req.method === 'POST') {
      return sendJson(res, await rewindGameplay({ isAutoRescue: false }));
    }

    if (pathname === '/api/rebirth' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await rebirthEmulator(body.slot ?? 1, 'Manual emergency recovery'));
    }

    if (pathname === '/api/reset-clean' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await synthBridge.reset(body.slot ?? 0));
    }

    if (pathname === '/api/stop-all' && req.method === 'POST') {
      rackController.clear();
      await synthBridge.stop();
      return sendJson(res, { ok: true });
    }

    if (pathname === '/api/auto/ram' && req.method === 'GET') {
      return sendJson(res, { ok: true, ...(await detectSmartRamRanges()) });
    }

    if (pathname === '/api/auto/vram' && req.method === 'GET') {
      return sendJson(res, { ok: true, ...(await detectSmartVramRegions()) });
    }

    // ---- PER-GAME NAMED SAVE STATES / SCENE BOOKMARKS ----
    if (pathname === '/api/savestates' && req.method === 'GET') {
      const catalog = loadSavestateCatalog();
      const prof = engine.activeProfile || PROFILES.generic;
      return sendJson(res, {
        ok: true,
        currentGame: getCurrentGameIdentity(),
        profileId: prof.id,
        profileName: prof.name,
        warps: (prof.warps || []).map(({ id, num, area, name, desc }) => ({ id, num, area, name, desc })),
        warpState,
        savestates: catalog,
      });
    }

    if (pathname === '/api/savestates/save' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, { ok: true, ...(await createNamedSavestate(body.name)) });
    }

    if (pathname === '/api/savestates/load' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await loadNamedSavestate(body.id));
    }

    if (pathname === '/api/savestates/export' && req.method === 'GET') {
      const scope = query.get('scope') || 'current';
      const profileId = query.get('profileId') || '';
      const gameKey = query.get('gameKey') || '';
      const pack = await exportSavestatePack({ scope, profileId, gameKey });
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${pack.filename}"`,
        'Content-Length': pack.buffer.length,
        'Cache-Control': 'no-store',
        'X-Pack-Count': String(pack.count),
      });
      return res.end(pack.buffer);
    }

    if (pathname === '/api/savestates/import' && req.method === 'POST') {
      const rawBuf = await readBody(req, 64 * 1024 * 1024);
      return sendJson(res, await importSavestatePack(rawBuf));
    }

    // ---- BUILT-IN OPEN-SOURCE CHAPTER / LEVEL WARPER ----
    if (pathname === '/api/warp/status' && req.method === 'GET') {
      return sendJson(res, { ok: true, ...warpState });
    }

    if (pathname === '/api/warp/jump' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await executeChapterWarp(body.warpId));
    }

    const ssThumbMatch = pathname.match(/^\/api\/savestates\/thumb\/([a-zA-Z0-9_-]+)\.png$/);
    if (ssThumbMatch && req.method === 'GET') {
      const thumbPath = path.join(SAVESTATES_DIR, `${ssThumbMatch[1]}.png`);
      if (!fs.existsSync(thumbPath)) return sendJson(res, { ok: false, error: 'Thumbnail not found' }, 404);
      return sendBin(res, fs.readFileSync(thumbPath), 'image/png');
    }

    const ssDelMatch = pathname.match(/^\/api\/savestates\/([a-zA-Z0-9_-]+)$/);
    if (ssDelMatch && req.method === 'DELETE') {
      const savestates = deleteNamedSavestate(ssDelMatch[1]);
      return sendJson(res, { ok: true, savestates });
    }

    // ---- TOMB RAIDER 1 SURGICAL 3D ENGINE & PROFILE PRESET RUNNER ----
    if (pathname === '/api/tr1/status' && req.method === 'GET') {
      const r = await pcsxLua('tr1_status', {}, 'GET');
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/tr1/glitch' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      const r = await pcsxLua('tr1_glitch', {
        mode: body.mode || 'rooms_melt',
        strength: body.strength ?? 55,
        stack: body.stack !== false ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/tr1/loop' && req.method === 'POST') {
      const body = await readJson(req);
      if (body.enabled) await ensureCheckpoint();
      const r = await pcsxLua('tr1_loop', {
        enabled: body.enabled !== undefined ? (body.enabled ? 1 : 0) : 1,
        mode: body.mode || 'rooms_wave',
        strength: body.strength ?? 55,
        speed: body.speed ?? 1.2,
        stack: body.stack !== false ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/tr1/restore' && req.method === 'POST') {
      const r = await pcsxLua('tr1_restore', {});
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/tr1/sliders' && req.method === 'POST') {
      const body = await readJson(req);
      if (!body.reset) await ensureCheckpoint();
      const r = await pcsxLua('tr1_sliders', body);
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    // ---- DEAD OR ALIVE SURGICAL 3D FIGHTER, SKELETON & ARENA ENGINE ----
    if (pathname === '/api/doa/status' && req.method === 'GET') {
      const r = await pcsxLua('doa_status', {}, 'GET');
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/doa/glitch' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      const r = await pcsxLua('doa_glitch', {
        mode: body.mode || 'fighters_melt',
        strength: body.strength ?? 58,
        stack: body.stack !== false ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/doa/loop' && req.method === 'POST') {
      const body = await readJson(req);
      if (body.enabled) await ensureCheckpoint();
      const r = await pcsxLua('doa_loop', {
        enabled: body.enabled !== undefined ? (body.enabled ? 1 : 0) : 1,
        mode: body.mode || 'fighters_wave',
        strength: body.strength ?? 60,
        speed: body.speed ?? 1.3,
        stack: body.stack !== false ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/doa/restore' && req.method === 'POST') {
      const r = await pcsxLua('doa_restore', {});
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/doa/sliders' && req.method === 'POST') {
      const body = await readJson(req);
      if (!body.reset) await ensureCheckpoint();
      const r = await pcsxLua('doa_sliders', body);
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    // ---- GERMS: NERAWARETA MACHI SURGICAL 3D TOWN, SKY DOME & GTE FOV ENGINE ----
    if (pathname === '/api/germs/status' && req.method === 'GET') {
      const r = await pcsxLua('germs_status', {}, 'GET');
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/germs/glitch' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      const r = await pcsxLua('germs_glitch', {
        mode: body.mode || 'arch_melt',
        strength: body.strength ?? 62,
        stack: body.stack !== false ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/germs/loop' && req.method === 'POST') {
      const body = await readJson(req);
      if (body.enabled) await ensureCheckpoint();
      const r = await pcsxLua('germs_loop', {
        enabled: body.enabled !== undefined ? (body.enabled ? 1 : 0) : 1,
        mode: body.mode || 'arch_wave',
        strength: body.strength ?? 60,
        speed: body.speed ?? 1.2,
        stack: body.stack !== false ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/germs/restore' && req.method === 'POST') {
      const r = await pcsxLua('germs_restore', {});
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/germs/sliders' && req.method === 'POST') {
      const body = await readJson(req);
      if (!body.reset) await ensureCheckpoint();
      const r = await pcsxLua('germs_sliders', body);
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    // ---- PSX CIRCUIT LAB (NATIVE PS1 GPU PIPELINE, GTE RADAR WAVES, MODULAR PATCHBAY, 60 FPS VRAM & RECIPES) ----
    if (pathname === '/api/circuit/status' && req.method === 'GET') {
      let circuit = {
        modules: [],
        tr1Modes: [],
        doaModes: [],
        germsModes: [],
        hwMods: { cdScratchRate: 0, ditherMode: 1, bnwMdec: false },
        telemetry: { spuEnergy: 0, padEnergy: 0, motionEnergy: 0, spuTriggers: 0, otHeads: 0, lastPolysBent: 0, lastNoClearDrops: 0 },
        radar: { gteMatrices: 0, hotMotion: 0, vertexClusters: 0 },
      };
      try {
        const r = await pcsxLua('circuit_status', {}, 'GET');
        if (r.ok && r.data && r.data.ok) {
          circuit = r.data;
          syncCircuitVramMirror(circuit);
        }
      } catch {}
      return sendJson(res, { ok: true, ...circuit, recipes: loadRecipes(), currentGame: getCurrentGameIdentity() });
    }

    if (pathname === '/api/circuit/radar' && req.method === 'POST') {
      const r = await pcsxLua('circuit_radar', {});
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/gpu/add' && req.method === 'POST') {
      const body = await readJson(req);
      await ensureCheckpoint();
      const r = await pcsxLua('circuit_gpu_add', {
        fx: body.fx || 'vortex',
        strength: body.strength ?? 65,
        speed: body.speed ?? 35,
        spread: body.spread ?? 100,
        skipLowTx: body.skipLowTx ? 1 : 0,
        skipHud: body.skipHud ? 1 : 0,
        label: body.label || '',
      });
      await refreshCircuitVramMirrorFromLua();
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/wave/add' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      if (body.bake || body.zone === 'wild_ram' || body.zone === 'hot_motion') {
        await maybeSaveDiskUndo();
        markPreBlastState();
      }
      const r = await pcsxLua('circuit_wave_add', {
        zone: body.zone || 'gte_matrices',
        waveform: body.waveform || 'sine',
        depth: body.depth ?? 55,
        speed: body.speed ?? 35,
        spread: body.spread ?? 24,
        start: body.start ?? 0x080000,
        end: body.end ?? 0x1EFFFF,
        bake: body.bake ? 1 : 0,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/cable/add' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      if (body.dest === 'ram_crosswire') {
        await maybeSaveDiskUndo();
        markPreBlastState();
      }
      const r = await pcsxLua('circuit_cable_add', {
        source: body.source || 'spu_audio',
        dest: body.dest || 'gpu_shatter',
        gain: body.gain ?? 75,
        mode: body.mode || 'mix',
      });
      await refreshCircuitVramMirrorFromLua();
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/vram/add' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      const r = await pcsxLua('circuit_vram_add', {
        fx: body.fx || 'hsync_tear',
        target: body.target || 'auto',
        strength: body.strength ?? 65,
        speed: body.speed ?? 40,
      });
      await refreshCircuitVramMirrorFromLua();
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/spu/add' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      const r = await pcsxLua('circuit_spu_add', {
        fx: body.fx || 'reverb_cavern',
        strength: body.strength ?? 70,
        speed: body.speed ?? 40,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/hw' && req.method === 'POST') {
      const body = await readJson(req);
      const r = await pcsxLua('circuit_hw_set', {
        cd_scratch: body.cdScratchRate,
        dither: body.ditherMode,
        bnw_mdec: body.bnwMdec !== undefined ? (body.bnwMdec ? 1 : 0) : undefined,
        spu_interp: body.spuInterp,
        spu_speed: body.spuSpeed,
        spu_mono: body.spuMono !== undefined ? (body.spuMono ? 1 : 0) : undefined,
      });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    // ---- CROSS-GAME ORGAN SAMPLER (HARVEST & GRAFT TEXTURES/PALETTES ACROSS PS1 GAMES!) ----
    if (pathname === '/api/organs' && req.method === 'GET') {
      return sendJson(res, { ok: true, organs: loadOrganCatalog(), currentGame: getCurrentGameIdentity() });
    }

    if (pathname === '/api/organs/harvest' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, { ok: true, ...(await harvestGameOrgan(body.name)) });
    }

    if (pathname === '/api/organs/graft' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await graftGameOrgan(body));
    }

    if (pathname === '/api/organs/restore' && req.method === 'POST') {
      await restoreCircuitVramBackups();
      return sendJson(res, { ok: true });
    }

    const orgThumbMatch = pathname.match(/^\/api\/organs\/thumb\/([a-zA-Z0-9_-]+)\.png$/);
    if (orgThumbMatch && req.method === 'GET') {
      const tp = path.join(ORGANS_DIR, `${orgThumbMatch[1]}.png`);
      if (!fs.existsSync(tp)) return sendJson(res, { ok: false, error: 'Thumbnail not found' }, 404);
      return sendBin(res, fs.readFileSync(tp), 'image/png');
    }

    const orgDelMatch = pathname.match(/^\/api\/organs\/([a-zA-Z0-9_-]+)$/);
    if (orgDelMatch && req.method === 'DELETE') {
      return sendJson(res, { ok: true, organs: deleteGameOrgan(orgDelMatch[1]) });
    }

    if (pathname === '/api/circuit/mod/update' && req.method === 'POST') {
      const body = await readJson(req);
      if (body.tr1Mode) {
        const r = await pcsxLua('tr1_loop', { enabled: 1, stack: 1, mode: body.tr1Mode, strength: body.strength ?? 55, speed: body.speed });
        return sendJson(res, r.data, r.ok ? 200 : r.status);
      }
      if (body.doaMode) {
        const r = await pcsxLua('doa_loop', { enabled: 1, stack: 1, mode: body.doaMode, strength: body.strength ?? 60, speed: body.speed });
        return sendJson(res, r.data, r.ok ? 200 : r.status);
      }
      if (body.germsMode) {
        const r = await pcsxLua('germs_loop', { enabled: 1, stack: 1, mode: body.germsMode, strength: body.strength ?? 60, speed: body.speed });
        return sendJson(res, r.data, r.ok ? 200 : r.status);
      }
      const r = await pcsxLua('circuit_mod_update', {
        id: body.id || 0,
        action: body.action || 'toggle',
        strength: body.strength,
        speed: body.speed,
        spread: body.spread,
      });
      await refreshCircuitVramMirrorFromLua();
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/mod/remove' && req.method === 'POST') {
      const body = await readJson(req);
      if (body.tr1Mode) {
        const r = await pcsxLua('tr1_loop', { enabled: 0, mode: body.tr1Mode });
        return sendJson(res, r.data, r.ok ? 200 : r.status);
      }
      if (body.doaMode) {
        const r = await pcsxLua('doa_loop', { enabled: 0, mode: body.doaMode });
        return sendJson(res, r.data, r.ok ? 200 : r.status);
      }
      if (body.germsMode) {
        const r = await pcsxLua('germs_loop', { enabled: 0, mode: body.germsMode });
        return sendJson(res, r.data, r.ok ? 200 : r.status);
      }
      const r = await pcsxLua('circuit_mod_remove', { id: body.id || 0 });
      await refreshCircuitVramMirrorFromLua();
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/clear' && req.method === 'POST') {
      const body = await readJson(req);
      const r = await pcsxLua('circuit_clear', { restore: body.restore !== false ? 1 : 0 });
      studioSignal.sync([]);
      engine.circuitVram.vramFx = [];
      engine.circuitVram.vramCables = [];
      if (body.restore !== false) await restoreCircuitVramBackups().catch(() => {});
      else engine.circuitVram.origBackups.clear();
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/circuit/recipes/save' && req.method === 'POST') {
      const body = await readJson(req);
      const { rack, seed } = await rackController.capture();
      const count = countRack(rack);
      if (!count) return sendJson(res, { ok: false, error: 'Add at least one effect to save a Recipe.' }, 400);
      const entry = {
        id: 'rcp_' + crypto.randomUUID(),
        version: 2,
        name: String(body.name || '').trim().slice(0, 60) || 'Signal Chain (' + count + ' fx)',
        ...getCurrentGameIdentity(), ...rack, seed, createdAt: new Date().toISOString(),
      };
      const list = [entry, ...loadRecipes()];
      saveRecipes(list);
      return sendJson(res, { ok: true, entry, recipes: list });
    }

    if (pathname === '/api/circuit/recipes/apply' && req.method === 'POST') {
      const body = await readJson(req);
      const entry = loadRecipes().find(item => item.id === body.id);
      if (!entry) return sendJson(res, { ok: false, error: 'Recipe not found' }, 404);
      const result = await rackController.apply({ rack: entry, seed: entry.seed, replace: body.replace === true });
      return sendJson(res, { ...result, entry: { id: entry.id, name: entry.name } });
    }

    const rcpDelMatch = pathname.match(/^\/api\/circuit\/recipes\/([a-zA-Z0-9_-]+)$/);
    if (rcpDelMatch && req.method === 'DELETE') {
      const next = loadRecipes().filter((x) => x.id !== rcpDelMatch[1]);
      saveRecipes(next);
      return sendJson(res, { ok: true, recipes: next });
    }

    if (pathname === '/api/preset/run' && req.method === 'POST') {
      const body = await readJson(req);
      const stack = body.stack !== false; // STACK BY DEFAULT so clicking multiple presets layers chaos!
      await refreshGameProfileAndVram(false);
      const profile = engine.activeProfile || PROFILES.generic;
      const preset = (profile.presets || []).find((p) => p.id === body.presetId);
      if (!preset) return sendJson(res, { ok: false, error: 'Preset not found for active game profile' }, 404);

      const act = preset.action;
      if (act.variable || act.type === 'ape_glitch' || act.type === 'ape_texture') {
        return sendJson(res, await runMemoryPreset(preset, stack, body));
      }
      if (act.type === 'circuit_gpu' || act.type === 'circuit_gpu_combo') {
        const modules = (act.bends || [act]).map(b => {
          const layer = act.bends && profile.presets.find(p => p.id === b.fx);
          return {
            kind: 'gpu', fx: b.fx, strength: b.strength, speed: b.speed, spread: b.spread,
            skipHud: b.skipHud, skipLowTx: b.skipLowTx,
            label: !act.bends ? preset.name : layer ? preset.name + ' · ' + layer.name : preset.name + ': ' + b.fx,
          };
        });
        const result = await rackController.apply({ rack: { modules }, replace: !stack });
        if (!stack) {
          await pcsxLua('ram_live', { enabled: 0 });
          await pcsxLua('ram_freeze_clear', { restore: 0 });
          engine.pinnedLayers = [];
        }
        return sendJson(res, { ...result, preset, stacked: stack, liveKind: 'circuit_gpu' });
      }
      if (act.type === 'gt2_texture') {
        const { gpuInfo, freshScan } = await refreshGameProfileAndVram(true);
        if (!freshScan || engine.activeProfile.id !== 'gt2' || !GT2Signal.pageAvailable(act.rect, engine.latestFrame, gpuInfo)) {
          return sendJson(res, {ok:false, error:'This texture page is unavailable. Try the 320 × 240 Shelby replay.'}, 409);
        }
        await ensureCheckpoint();
        const before = await rackController.capture();
        if (!stack) await stopAllEffects();
        // Take the destination only from the profile. Never fall back to the
        // screen or accept an arbitrary rectangle from a preset request.
        const { x, y, width, height } = act.rect;
        const original = extractVramRect(await getRawVram(), x, y, width, height);
        const data = Buffer.alloc(width * height * 2);
        for (let row = 0; row < height; row++) {
          for (let col = 0; col < width; col++) {
            data.writeUInt16LE(GT2Signal.textureWord(preset.id, col, row), (row * width + col) * 2);
          }
        }
        await postVramRect(x, y, width, height, data);
        rackController.record({ ...before, restorePixels: () => postVramRect(x, y, width, height, original) });
        return sendJson(res, {ok:true, preset, stacked:stack, rect:act.rect});
      }
      await ensureCheckpoint();
      const before = await rackController.capture();
      const applied = (result, liveKind, live) => {
        if (!result.ok || !result.data.ok) return sendJson(res, result.data, 400);
        if (liveKind && liveKind !== 'ram_loop') rackController.record(before);
        else rackController.recordMemory(before, result.data.undoStamp);
        return sendJson(res, { ok: true, preset, stacked: stack, liveKind, live, result: result.data });
      };
      if (!stack) await stopAllEffects();
      const findTargetRect = (tid) => {
        const t = (engine.vramTargets || []).find((x) => x.id === tid) || (engine.vramTargets || [])[0];
        return t ? t.rect : { x: 0, y: 0, width: 320, height: 240 };
      };

      if (act.type === 'tr1_glitch') {
        const r = await pcsxLua('tr1_glitch', { mode: act.mode, strength: act.strength ?? 60, stack: stack ? 1 : 0 });
        return applied(r);
      }
      if (act.type === 'tr1_loop') {
        const r = await pcsxLua('tr1_loop', { enabled: 1, mode: act.mode, strength: act.strength ?? 60, speed: act.speed ?? 1.2, stack: stack ? 1 : 0 });
        return applied(r, 'tr1_loop');
      }
      if (act.type === 'doa_glitch') {
        const r = await pcsxLua('doa_glitch', { mode: act.mode, strength: act.strength ?? 60, stack: stack ? 1 : 0 });
        return applied(r);
      }
      if (act.type === 'doa_loop') {
        const r = await pcsxLua('doa_loop', { enabled: 1, mode: act.mode, strength: act.strength ?? 60, speed: act.speed ?? 1.3, stack: stack ? 1 : 0 });
        return applied(r, 'doa_loop');
      }
      if (act.type === 'germs_glitch') {
        const r = await pcsxLua('germs_glitch', { mode: act.mode, strength: act.strength ?? 62, stack: stack ? 1 : 0 });
        return applied(r);
      }
      if (act.type === 'germs_loop') {
        const r = await pcsxLua('germs_loop', { enabled: 1, mode: act.mode, strength: act.strength ?? 60, speed: act.speed ?? 1.2, stack: stack ? 1 : 0 });
        return applied(r, 'germs_loop');
      }
      if (act.type === 'vram_fx') {
        const rect = findTargetRect(act.target);
        const fxOpts = {
          ...rect,
          mode: act.mode || 'bitshift',
          amount: act.amount ?? 80,
          shift: act.shift ?? 2,
          driftX: 6,
          driftY: 3,
          srcX: 0,
          srcY: 0,
          xorMask: 0,
          blockSize: 16,
        };
        if (act.continuous) {
          rackController.record(before);
          Object.assign(engine.vramFxLoop, { enabled: true, ...fxOpts });
          return sendJson(res, { ok: true, preset, targetId: act.target, liveKind: 'vram_fx', rect });
        }
        const r = await singleVramEdit(fxOpts, false, before);
        return sendJson(res, { ok: true, preset, targetId: act.target, rect, result: r });
      }
      if (act.type === 'ram_feed') {
        rackController.record(before);
        const rect = findTargetRect(act.target);
        Object.assign(engine.ramFeedLoop, {
          enabled: true,
          source: 'live',
          offset: 0x080000,
          stride: 1,
          scrollSpeed: act.scrollSpeed ?? 4096,
          bitShift: Math.floor(((act.noise ?? 25) / 100) * 6),
          xorMask: 0,
          corruptPct: Math.round((act.noise ?? 25) * 0.5),
          ...rect,
        });
        return sendJson(res, { ok: true, preset, targetId: act.target, liveKind: 'ram_feed', rect });
      }
      if (act.type === 'ram_blast' || act.type === 'ram_loop') {
        await maybeSaveDiskUndo();
        const smart = await detectSmartRamRanges();
        const chosen = smart[act.target || 'safe'] || smart.safe;
        const s = act.strength ?? 35;
        const intensity = Math.max(4, Math.round(Math.pow(s / 100, 1.85) * 180));
        const step = Math.max(3, Math.round((s / 100) * 40));
        markPreBlastState();
        if (act.type === 'ram_loop') {
          const r = await pcsxLua('ram_live', {
            enabled: 1, every_n: 6, start: chosen.start, end: chosen.end,
            intensity, mode: act.mode || 'add', step, align: 2, skip_zero: 1, strobe_frames: 90,
          });
          return applied(r, 'ram_loop', {
            enabled: true, everyN: 6, startAddr: chosen.start, endAddr: chosen.end,
            intensity, mode: act.mode || 'add', step, strobeFrames: 90, align: 2, skipZero: true,
          });
        }
        const r = await pcsxLua('ram_blast', {
          start: chosen.start, end: chosen.end,
          intensity, mode: act.mode || 'add', step, align: 2, skip_zero: 1, save_undo: 1,
        });
        return applied(r);
      }
      return sendJson(res, { ok: false, error: 'Unsupported preset action' }, 400);
    }

    if (pathname === '/api/ram/blast' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      // Route Tomb Raider 1 surgical 3D targets directly to our 100% crash-proof TR1 3D engine!
      if (typeof body.target === 'string' && body.target.startsWith('tr1_')) {
        const modeMap = {
          tr1_rooms: body.mode === 'random' ? 'rooms_spike' : 'rooms_melt',
          tr1_lara: body.mode === 'bitflip' ? 'lara_bighead' : 'lara_warp',
          tr1_objects: 'objects_warp',
          tr1_lighting: body.mode === 'random' ? 'lighting_horror' : 'lighting_disco',
        };
        const r = await pcsxLua('tr1_glitch', {
          mode: modeMap[body.target] || 'rooms_melt',
          strength: body.strength ?? Math.min(100, Math.max(15, Math.round((body.intensity || 25) * 1.2))),
        });
        return sendJson(res, { ...r.data, surgical3d: true, engineName: 'Tomb Raider', mutated: r.data.affected || 0 }, r.ok ? 200 : r.status);
      }
      if (typeof body.target === 'string' && body.target.startsWith('doa_')) {
        const modeMap = {
          doa_fighters: body.mode === 'random' ? 'fighters_spike' : (body.mode === 'bitflip' ? 'giant_limbs' : 'fighters_melt'),
          doa_p1: body.mode === 'random' ? 'p1_spike' : 'p1_melt',
          doa_p2: body.mode === 'random' ? 'p2_spike' : 'p2_melt',
          doa_skeleton: 'skeleton_melt',
        };
        const r = await pcsxLua('doa_glitch', {
          mode: modeMap[body.target] || 'fighters_melt',
          strength: body.strength ?? Math.min(100, Math.max(15, Math.round((body.intensity || 25) * 1.2))),
        });
        return sendJson(res, { ...r.data, surgical3d: true, engineName: 'Dead or Alive', mutated: r.data.affected || 0 }, r.ok ? 200 : r.status);
      }
      if (typeof body.target === 'string' && body.target.startsWith('germs_')) {
        const modeMap = {
          germs_town: body.mode === 'random' ? 'arch_spike' : 'arch_melt',
          germs_props: body.mode === 'bitflip' ? 'giant_props' : 'props_melt',
          germs_sky: 'sky_melt',
        };
        const r = await pcsxLua('germs_glitch', {
          mode: modeMap[body.target] || 'arch_melt',
          strength: body.strength ?? Math.min(100, Math.max(15, Math.round((body.intensity || 25) * 1.2))),
        });
        return sendJson(res, { ...r.data, surgical3d: true, engineName: 'Germs', mutated: r.data.affected || 0 }, r.ok ? 200 : r.status);
      }
      await maybeSaveDiskUndo();
      let start = body.start;
      let end = body.end;
      if (body.target && body.target !== 'custom') {
        const smart = await detectSmartRamRanges();
        const chosen = smart[body.target] || smart.safe;
        start = chosen.start;
        end = chosen.end;
      }
      markPreBlastState();
      const r = await pcsxLua('ram_blast', {
        start, end,
        intensity: body.intensity,
        mode: body.mode,
        step: body.step,
        align: body.align ?? 2,
        skip_zero: body.skipZero !== false ? 1 : 0,
        restore_first: body.restoreFirst ? 1 : 0,
        freeze: body.freeze ? 1 : 0,
        save_undo: 1,
      });
      return sendJson(res, { ...r.data, start, end }, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/ram/live' && req.method === 'POST') {
      const body = await readJson(req);
      if (typeof body.target === 'string' && body.target.startsWith('tr1_')) {
        if (body.enabled) await ensureCheckpoint();
        const modeMap = {
          tr1_rooms: 'rooms_wave',
          tr1_lara: 'lara_warp',
          tr1_objects: 'objects_warp',
          tr1_lighting: 'lighting_disco',
        };
        const r = await pcsxLua('tr1_loop', {
          enabled: body.enabled ? 1 : 0,
          mode: modeMap[body.target] || 'rooms_wave',
          strength: body.strength ?? 55,
          speed: 1.3,
        });
        return sendJson(res, { ...r.data, surgical3d: true }, r.ok ? 200 : r.status);
      }
      if (typeof body.target === 'string' && body.target.startsWith('doa_')) {
        if (body.enabled) await ensureCheckpoint();
        const modeMap = {
          doa_fighters: 'fighters_wave',
          doa_p1: 'p1_wave',
          doa_p2: 'p2_wave',
          doa_skeleton: 'skeleton_wave',
        };
        const r = await pcsxLua('doa_loop', {
          enabled: body.enabled ? 1 : 0,
          mode: modeMap[body.target] || 'fighters_wave',
          strength: body.strength ?? 60,
          speed: 1.3,
        });
        return sendJson(res, { ...r.data, surgical3d: true }, r.ok ? 200 : r.status);
      }
      if (typeof body.target === 'string' && body.target.startsWith('germs_')) {
        if (body.enabled) await ensureCheckpoint();
        const modeMap = {
          germs_town: 'arch_wave',
          germs_props: 'props_wave',
          germs_sky: 'sky_wave',
        };
        const r = await pcsxLua('germs_loop', {
          enabled: body.enabled ? 1 : 0,
          mode: modeMap[body.target] || 'arch_wave',
          strength: body.strength ?? 60,
          speed: 1.2,
        });
        return sendJson(res, { ...r.data, surgical3d: true }, r.ok ? 200 : r.status);
      }
      if (body.enabled) {
        await ensureCheckpoint();
        await maybeSaveDiskUndo();
        markPreBlastState();
      }
      let start = body.start;
      let end = body.end;
      if (body.target && body.target !== 'custom') {
        const smart = await detectSmartRamRanges();
        const chosen = smart[body.target] || smart.safe;
        start = chosen.start;
        end = chosen.end;
      }
      const r = await pcsxLua('ram_live', {
        enabled: body.enabled !== undefined ? (body.enabled ? 1 : 0) : undefined,
        every_n: body.everyN,
        start, end,
        intensity: body.intensity,
        mode: body.mode,
        step: body.step,
        align: body.align ?? 2,
        skip_zero: body.skipZero !== false ? 1 : 0,
        strobe_frames: body.strobeFrames,
      });
      // Include resolved addresses so automation can record short gestures
      // before the next status poll, even for a named RAM target.
      const live = body.enabled ? {
        enabled: true, everyN: body.everyN, startAddr: start, endAddr: end,
        intensity: body.intensity, mode: body.mode, step: body.step,
        strobeFrames: body.strobeFrames, align: body.align ?? 2, skipZero: body.skipZero !== false,
      } : { enabled: false };
      return sendJson(res, { ...r.data, live }, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/ram/freeze-clear' && req.method === 'POST') {
      const r = await pcsxLua('ram_freeze_clear', { restore: 1 });
      return sendJson(res, r.data, r.ok ? 200 : r.status);
    }

    if (pathname === '/api/vram/raw' && req.method === 'GET') {
      return sendBin(res, await getRawVram());
    }

    if (pathname === '/api/vram/inject' && req.method === 'POST') {
      await ensureCheckpoint();
      const rect = clampRect(query.get('x'), query.get('y'), query.get('width'), query.get('height'));
      const pin = query.get('pin') === '1' || query.get('pin') === 'true';
      const name = (query.get('name') || 'Live Image').slice(0, 64);
      const buf = await readBody(req, 4 * 1024 * 1024);
      if (buf.length !== rect.width * rect.height * 2) {
        return sendJson(res, { ok: false, error: 'Image buffer size mismatch' }, 400);
      }
      await postVramRect(rect.x, rect.y, rect.width, rect.height, buf);
      const sec = query.get('mirror') === '0' ? null : findMatchingSecondaryRect(rect.x, rect.y, rect.width, rect.height);
      if (sec && sec.secondary && sec.secondary.width === rect.width && sec.secondary.height === rect.height) {
        await postVramRect(sec.secondary.x, sec.secondary.y, sec.secondary.width, sec.secondary.height, buf).catch(() => {});
      }
      if (pin) {
        const existing = engine.pinnedLayers.find((l) => l.name === name);
        if (existing) Object.assign(existing, { ...rect, data: buf, enabled: true });
        else engine.pinnedLayers.push({ id: engine.nextLayerId++, name, ...rect, data: buf, enabled: true });
      }
      return sendJson(res, { ok: true, ...rect, pinned: pin });
    }

    if (pathname === '/api/vram/layers/clear' && req.method === 'POST') {
      engine.pinnedLayers = [];
      return sendJson(res, { ok: true });
    }

    const layerMatch = pathname.match(/^\/api\/vram\/layers\/(\d+)(\/toggle)?$/);
    if (layerMatch) {
      const id = Number(layerMatch[1]);
      if (layerMatch[2] === '/toggle' && req.method === 'POST') {
        const layer = engine.pinnedLayers.find((l) => l.id === id);
        if (!layer) return sendJson(res, { ok: false, error: 'Layer not found' }, 404);
        layer.enabled = !layer.enabled;
        return sendJson(res, { ok: true, id, enabled: layer.enabled });
      }
      if (!layerMatch[2] && req.method === 'DELETE') {
        engine.pinnedLayers = engine.pinnedLayers.filter((l) => l.id !== id);
        return sendJson(res, { ok: true, id });
      }
    }

    if (pathname === '/api/vram/glitch' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      if (body.continuous !== undefined) {
        const rect = clampRect(
          body.x ?? engine.vramFxLoop.x, body.y ?? engine.vramFxLoop.y,
          body.width ?? engine.vramFxLoop.width, body.height ?? engine.vramFxLoop.height
        );
        Object.assign(engine.vramFxLoop, {
          enabled: Boolean(body.continuous),
          mode: body.mode || engine.vramFxLoop.mode,
          ...rect,
          srcX: Number(body.srcX ?? engine.vramFxLoop.srcX),
          srcY: Number(body.srcY ?? engine.vramFxLoop.srcY),
          amount: Number(body.amount ?? engine.vramFxLoop.amount),
          shift: Number(body.shift ?? engine.vramFxLoop.shift),
          driftX: Number(body.driftX ?? engine.vramFxLoop.driftX),
          driftY: Number(body.driftY ?? engine.vramFxLoop.driftY),
          xorMask: Number(body.xorMask ?? engine.vramFxLoop.xorMask),
          blockSize: Number(body.blockSize ?? engine.vramFxLoop.blockSize),
        });
        return sendJson(res, { ok: true, loop: engine.vramFxLoop });
      }
      return sendJson(res, { ok: true, ...(await singleVramEdit(body)) });
    }

    if (pathname === '/api/vram/ram-feed' && req.method === 'POST') {
      await ensureCheckpoint();
      const body = await readJson(req);
      if (body.continuous !== undefined) {
        const rect = clampRect(
          body.x ?? engine.ramFeedLoop.x, body.y ?? engine.ramFeedLoop.y,
          body.width ?? engine.ramFeedLoop.width, body.height ?? engine.ramFeedLoop.height
        );
        Object.assign(engine.ramFeedLoop, {
          enabled: Boolean(body.continuous),
          source: body.source || engine.ramFeedLoop.source,
          offset: Number(body.offset ?? engine.ramFeedLoop.offset),
          stride: Number(body.stride ?? engine.ramFeedLoop.stride),
          scrollSpeed: Number(body.scrollSpeed ?? engine.ramFeedLoop.scrollSpeed),
          xorMask: Number(body.xorMask ?? engine.ramFeedLoop.xorMask),
          bitShift: Number(body.bitShift ?? engine.ramFeedLoop.bitShift),
          corruptPct: Number(body.corruptPct ?? engine.ramFeedLoop.corruptPct),
          ...rect,
        });
        return sendJson(res, { ok: true, loop: engine.ramFeedLoop });
      }
      return sendJson(res, { ok: true, ...(await singleVramEdit(body, true)) });
    }

    if (pathname === '/api/dumps' && req.method === 'GET') {
      return sendJson(res, { ok: true, dumps: listDumps() });
    }

    if (pathname === '/api/dumps/capture' && req.method === 'POST') {
      const body = await readJson(req);
      const rawName = (body.name || `ps1_ram_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const filename = rawName.endsWith('.bin') ? rawName : `${rawName}.bin`;
      const ram = await getRawRam();
      fs.writeFileSync(path.join(DUMPS_DIR, filename), ram);
      dumpCache.delete(filename);
      return sendJson(res, { ok: true, name: filename, size: ram.length, dumps: listDumps() });
    }

    if (pathname === '/api/dumps/upload' && req.method === 'POST') {
      const rawName = (query.get('name') || `imported_${Date.now()}.bin`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const filename = rawName.endsWith('.bin') ? rawName : `${rawName}.bin`;
      const buf = await readBody(req, 16 * 1024 * 1024);
      if (!buf.length) return sendJson(res, { ok: false, error: 'Empty dump file' }, 400);
      fs.writeFileSync(path.join(DUMPS_DIR, filename), buf);
      dumpCache.delete(filename);
      return sendJson(res, { ok: true, name: filename, size: buf.length, dumps: listDumps() });
    }

    if (pathname === '/api/dumps/graft-ram' && req.method === 'POST') {
      await ensureCheckpoint();
      await maybeSaveDiskUndo();
      const body = await readJson(req);
      const buf = loadDumpBuffer(body.source || '');
      if (!buf) return sendJson(res, { ok: false, error: 'RAM dump not found' }, 404);
      const smart = await detectSmartRamRanges();
      const dstOffset = body.dstOffset !== undefined ? Number(body.dstOffset) : smart.safe.start;
      const srcOffset = clamp(Math.floor(Number(body.srcOffset) || 0x040000), 0, buf.length - 1);
      const size = clamp(Math.floor(Number(body.size) || 4096), 64, Math.min(buf.length - srcOffset, 0x200000 - dstOffset));
      const undo = await pcsxLua('undo_push', {});
      markPreBlastState();
      await postRamSlice(dstOffset, Buffer.from(buf.subarray(srcOffset, srcOffset + size)));
      return sendJson(res, { ok: true, srcOffset, dstOffset, size, undoStamp: undo.data.undoStamp });
    }

    // Static files
    let filePath = pathname === '/' ? '/index.html' : pathname;
    const safeRel = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
    // Keep Guide.html usable both from disk and in Help without exposing the project root.
    const guideClip = (req.method === 'GET' || req.method === 'HEAD') && /^\/docs\/clips\/[\w-]+\.mp4$/.test(pathname);
    const guideAsset = guideClip || pathname === '/Guide.html' || pathname === '/docs/guide.css' ||
      /^\/docs\/screenshots\/[\w-]+\.(?:jpg|png|gif)$/.test(pathname) ||
      /^\/public\/(?:alpine-(?:dusk|rot)|synth-(?:[1-9]|1[01]))\.png$/.test(pathname);
    const fullPath = path.join(guideAsset ? ROOT_DIR : PUBLIC_DIR, safeRel);
    const file = (guideAsset || fullPath.startsWith(PUBLIC_DIR + path.sep)) && fs.existsSync(fullPath) && fs.statSync(fullPath);
    if (file && file.isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
      let range;
      if (guideClip) {
        headers['Accept-Ranges'] = 'bytes';
        headers['Content-Length'] = file.size;
        if (req.method === 'GET' && req.headers.range !== undefined) {
          range = clipRange(req.headers.range, file.size);
          if (!range) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + file.size, 'Content-Length': 0 });
            return res.end();
          }
          headers['Content-Range'] = `bytes ${range.start}-${range.end}/${file.size}`;
          headers['Content-Length'] = range.end - range.start + 1;
        }
      }
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(fullPath, range);
      res.on('close', () => stream.destroy());
      stream.on('error', () => res.destroy());
      stream.pipe(res);
      return;
    }

    sendJson(res, { ok: false, error: 'Not found' }, 404);
}

// Media players seek with one inclusive byte range, sometimes counting back from the end.
function clipRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2]))) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

// Native RFC 6455 WebSocket upgrade at /ws/video
server.on('upgrade', (req, socket) => {
  if (req.url !== '/ws/video') {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  attachWsClient(socket);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('==========================================================');
  console.log('  SCPH-ROT - 60 FPS PS1 Glitch Studio Host Controller');
  console.log(`  Web UI + WS:  http://127.0.0.1:${PORT}`);
  console.log(`  TCP Stream:   127.0.0.1:${STREAM_PORT} (60 FPS Lua bridge)`);
  console.log(`  PCSX-Redux:   ${PCSX_BASE}`);
  console.log('==========================================================');
  console.log('');
});

module.exports = { server, tcpServer };
