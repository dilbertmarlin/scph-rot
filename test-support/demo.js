#!/usr/bin/env node
'use strict';

// Local integration fixture. Run "node test-support/demo.js 17333 [SLPS_021.07]".
// This is a synthetic PSXF stream and a subset of the PCSX HTTP API. No games,
// launcher, BIOS, user saves, Lua execution, or real game behavior are involved.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const os = require('node:os');
const zlib = require('node:zlib');

const base = Number(process.argv[2] || 17333);
if (!Number.isInteger(base) || base < 1024 || base > 65533) throw new Error('Expected port 1024–65533');
const serial = process.argv[3] || 'DEMO_000.00';
const host = '127.0.0.1';
const src = path.resolve(__dirname, '..');
const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'scphrot-demo-'));
process.on('exit', () => {
  if (fs.existsSync(dir) && fs.realpathSync(dir) === dir && path.dirname(dir) === temp &&
      /^scphrot-demo-[\w-]{6}$/.test(path.basename(dir))) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
Object.assign(process.env, {
  PORT: base, STREAM_PORT: base + 1, PCSX_PORT: base + 2, PCSX_HOST: host,
  PSX_BIOS: '', APPDATA: dir, HOME: dir, USERPROFILE: dir,
});
fs.mkdirSync(path.join(dir, 'public'));
for (const name of require('../studio-build').hostModules) {
  fs.copyFileSync(path.join(src, name), path.join(dir, name));
}
fs.mkdirSync(path.join(dir, 'docs'));
for (const name of ['Guide.html', 'docs/guide.css', 'docs/screenshots', 'docs/clips']) {
  fs.cpSync(path.join(src, name), path.join(dir, name), { recursive: true });
}
function copyPublic(name) {
  if (!name || !/^[\w.-]+\.(js|css|html|svg|png)$/.test(name)) return;
  const file = path.join(src, 'public', name);
  if (fs.existsSync(file) && fs.lstatSync(file).isFile()) fs.copyFileSync(file, path.join(dir, 'public', name));
}
fs.readdirSync(path.join(src, 'public')).forEach(copyPublic);
// Editors on Windows can briefly lock a file between writes and renames.
// Retry just that file instead of taking down the active test session.
function refreshPublic(name, attempt = 0) {
  try { copyPublic(name); }
  catch (error) {
    if (attempt < 4 && ['EBUSY', 'EPERM', 'ENOENT'].includes(error.code)) {
      setTimeout(() => refreshPublic(name, attempt + 1), 60);
    } else console.warn('Could not refresh', name, error.message);
  }
}
fs.watch(path.join(src, 'public'), (_, name) => refreshPublic(name));
const saveDir = path.join(dir, process.platform === 'win32' ? '' :
  process.platform === 'darwin' ? 'Library/Application Support' : '.config', 'pcsx-redux');
fs.mkdirSync(saveDir, { recursive: true });

const ram = Buffer.alloc(0x200000), vram = Buffer.alloc(1024 * 512 * 2);
const width = 320, height = 240;
const packet = Buffer.alloc(16 + width * height * 2);
packet.write('PSXF');
packet.writeUInt16LE(width, 4);
packet.writeUInt16LE(height, 6);
packet.writeUInt32LE(packet.length - 16, 12);
const pixels = new Uint16Array(packet.buffer, 16);
let running = true, frame = 0, id = 0;
const fresh = () => ({ modules: [], tr1Modes: [], doaModes: [], germsModes: [], hwMods: {} });
let rack = fresh();
const gpu = { discSerial: serial, dispW: width, dispH: height, totalPolys: 42,
  framebuffers: [{ x: 0, y: 0, width, height }],
  textures: { x: 320, y: 0, width: 256, height: 256 },
  tpages: [{ x: 320, y: 0, w: 256, h: 256, bpp: 2, count: 42 }],
};
for (let y = 0; y < 256; y++) {
  for (let x = 320; x < 576; x++) vram.writeUInt16LE((x * 7 ^ y * 51) & 32767, (y * 1024 + x) * 2);
}
function render() {
  const strength = rack.modules.reduce((n, m) => n + (m.enabled ? m.strength : 0), 0);
  packet.writeUInt16LE(frame & 65535, 10);
  for (let y = 0; y < height; y++) {
    const shift = Math.round(Math.sin(y / 8 + frame / 12) * strength * 0.45);
    for (let x = 0; x < width; x++) {
      const dx = x - 160 + shift;
      const rings = Math.round(Math.hypot(dx, y - 120) * 0.4 - frame * 0.3);
      pixels[y * width + x] = (rings & 31) | ((y / 8 + strength & 31) << 5) | ((dx / 8 + frame / 4 & 31) << 10);
    }
    packet.copy(vram, y * 2048, 16 + y * width * 2, 16 + (y + 1) * width * 2);
  }
  for (let i = 0; i < 48; i++) {
    ram.writeInt16LE((frame + i) % 500, 0xb0000 + i * 8);
    ram.writeInt16LE(i - 24, 0xb0002 + i * 8);
    ram.writeInt16LE(i * 3, 0xb0004 + i * 8);
  }
  ram.writeUInt32LE(0x0cffffff, 0x128000);
  ram.writeUInt32LE(0x3c884400 + frame % 256, 0x128004);
}

// Generate an actual RGB PNG from the synthetic frame for bookmark thumbnails.
function still() {
  const bytes = Buffer.alloc((width * 3 + 1) * height), header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2;
  for (let i = 0; i < pixels.length; i++) {
    const offset = i * 3 + Math.floor(i / width) + 1;
    for (let j = 0; j < 3; j++) bytes[offset + j] = (pixels[i] >> (5 * j) & 31) << 3;
  }
  function chunk(name, data) {
    const buf = Buffer.alloc(12 + data.length);
    buf.writeUInt32BE(data.length); buf.write(name, 4); data.copy(buf, 8);
    let crc = -1;
    for (const byte of buf.subarray(4, -4)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    buf.writeUInt32BE((~crc) >>> 0, buf.length - 4);
    return buf;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(bytes)), chunk('IEND', Buffer.alloc(0))]);
}

function lua(name, p) {
  if (name === 'glitch_status') return { frameCount: frame, rawPC: 0x800abc18, staticRamFrames: 0,
    undoDepth: 0, rewindDepth: 1, scene3d: { active: false }, anchors: [], live: { enabled: false } };
  if (name === 'gpu_analyze') return gpu;
  if (name === 'ram_scan') return { blocks: Array(32).fill(30) };
  if (name === 'circuit_status') return { ...rack, radar: {}, telemetry: { lastPolysBent: rack.modules.length * 4 } };
  if (name === 'circuit_clear') rack = fresh();
  const add = name.match(/^circuit_(gpu|spu|wave|cable|vram)_add$/);
  if (add) {
    const m = { ...p, id: ++id, kind: add[1], label: p.label || p.fx || p.dest || p.zone, enabled: p.enabled !== '0',
      strength: +(p.strength ?? p.gain ?? p.depth), skipHud: p.skipHud === '1', skipLowTx: p.skipLowTx === '1' };
    for (const k of ['speed', 'spread', 'start', 'end']) if (p[k] != null) m[k] = +p[k];
    rack.modules.push(m);
    return m;
  }
  const loop = name.match(/^(tr1|doa|germs)_loop$/);
  if (loop) {
    const key = loop[1] + 'Modes';
    rack[key] = p.mode ? rack[key].filter(m => m.mode !== p.mode) : [];
    if (p.enabled === '1') rack[key].push({ mode: p.mode, strength: +p.strength, speed: +(p.speed ?? 1.2) });
  }
  if (name === 'circuit_mod_remove') rack.modules = rack.modules.filter(m => m.id !== +p.id);
  if (name === 'circuit_mod_update') {
    const m = rack.modules.find(m => m.id === +p.id);
    if (!m) return { ok: false, error: 'Unknown module' };
    if (p.action === 'toggle') m.enabled = !m.enabled;
    for (const k of ['strength', 'speed', 'spread']) if (p[k] != null) m[k] = +p[k];
  }
  if (name === 'circuit_hw_set' || name === 'circuit_controls') {
    const keys = { cd_scratch: 'cdScratchRate', dither: 'ditherMode', bnw_mdec: 'bnwMdec',
      spu_interp: 'spuInterp', spu_speed: 'spuSpeed', spu_mono: 'spuMono' };
    for (const [k, dest] of Object.entries(keys)) if (p[k] != null) rack.hwMods[dest] = +p[k];
    if (p.mods) {
      const kinds = ['gpu', 'wave', 'cable', 'vram', 'spu'];
      const sorted = kinds.flatMap(k => rack.modules.filter(m => m.kind === k));
      const rows = p.mods.split(';');
      if (rows.length !== sorted.length) return { ok: false, error: 'Rack changed' };
      rows.forEach((row, index) => {
        const [, level, rate, spread, enabled] = row.split(',');
        Object.assign(sorted[index], { strength: +level, speed: +rate, spread: +spread, enabled: enabled === '1' });
      });
    }
    if (p.modes) for (const row of p.modes.split(';')) {
      const [group, mode, strength, speed] = row.split(',');
      const item = rack[group]?.find(m => m.mode === mode);
      if (item) Object.assign(item, { strength: +strength, speed: +speed });
    }
    return rack;
  }
  if (name === 'ram_blast') return { mutated: Number(p.intensity) };
  return {};
}

const mock = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const route = url.pathname.slice('/api/v1/'.length);
    const p = Object.fromEntries(url.searchParams);
    const send = fields => res.end(JSON.stringify({ ok: true, ...fields }));
    if (route.startsWith('lua/')) return send(lua(route.slice(4), p));
    if (route === 'execution-flow') {
      if (p.function) running = p.function !== 'pause';
      if (p.function === 'reset') frame = 0;
      return send({ running });
    }
    if (route === 'screen/still') return res.end(still());
    if (route === 'state/save' || route === 'state/load') {
      const key = path.basename(p.name || 'slot-' + p.slot).replace(/[^a-z0-9_-]/gi, '_');
      const file = path.join(saveDir, key + '.sstate');
      if (route === 'state/save') fs.writeFileSync(file, JSON.stringify({ frame }));
      else frame = JSON.parse(fs.readFileSync(file)).frame;
      return send({});
    }
    if (route === 'gpu/vram/raw' || route === 'cpu/ram/raw') {
      const memory = route === 'gpu/vram/raw' ? vram : ram;
      if (req.method === 'GET') return res.end(memory);
      const data = [];
      for await (const part of req) data.push(part);
      const buf = Buffer.concat(data);
      if (memory === ram) buf.copy(memory, +p.offset);
      else for (let j = 0; j < +p.height; j++) {
        buf.copy(memory, ((+p.y + j) * 1024 + +p.x) * 2, j * p.width * 2, (j + 1) * p.width * 2);
      }
      return send({});
    }
    res.writeHead(404).end();
  } catch (err) { res.writeHead(400).end(err.message); }
});

mock.listen(base + 2, host, () => {
  require(path.join(dir, 'server.js'));
  console.log('Synthetic fixture ·', dir, '· press Enter to stop');
  const socket = net.connect(base + 1, host);
  let queue = '';
  socket.on('data', chunk => {
    queue += chunk.toString();
    const lines = queue.split('\n');
    queue = lines.pop();
    for (const line of lines) {
      const [op, id, strength, speed, spread] = line.split(' ');
      if (op !== 'MOD') continue;
      const m = rack.modules.find(item => item.id === +id);
      if (m && +strength >= 0) m.strength = +strength;
      if (m && +speed >= 0) m.speed = +speed;
      if (m && m.kind === 'gpu' && +spread >= 5) m.spread = Math.min(100, +spread);
    }
  });
  setInterval(() => {
    if (!running || socket.writableLength > packet.length * 2) return;
    frame++;
    render();
    socket.write(packet);
  }, 33);
  process.stdin.once('data', () => process.exit(0));
  setTimeout(() => process.exit(0), 3600000);
});
