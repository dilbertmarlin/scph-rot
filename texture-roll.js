'use strict';

const { material, readRect, overlaps } = require('./surfaces');

function check(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

// Local Mulberry32 stream. A roll must not advance the game's RNG or change
// with the order in which Lua enumerated the active texture pages.
function generator(seed) {
  return limit => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor(((t ^ (t >>> 14)) >>> 0) * limit / 0x100000000);
  };
}

function validRect(r) {
  return r && [r.x,r.y,r.width,r.height].every(Number.isInteger) &&
    r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 &&
    r.x + r.width <= 1024 && r.y + r.height <= 512;
}

function candidates(gpu) {
  const buffers = gpu?.framebuffers;
  check(gpu?.ok !== false && gpu?.freshScan !== false &&
    Array.isArray(buffers) && buffers.length && [...buffers].every(validRect) &&
    Array.isArray(gpu.tpages), 'Wait for a live GPU scan before editing a texture.');
  const pages = new Map();
  for (const p of gpu.tpages) {
    // Mirror gpu_analyze's minimum polygon count. A page must fit without
    // wrapping at the right edge, even if only a few blocks will change.
    if (!p || !Number.isSafeInteger(p.count) || p.count < 3 || ![0,1,2].includes(p.bpp) ||
        !Number.isInteger(p.x) || p.x < 0 || p.x % 64 || ![0,256].includes(p.y) ||
        (!p.x && !p.y) || p.x + (64 << p.bpp) > 1024) continue;
    const page = (p.bpp << 7) | (p.y >> 4) | (p.x >> 6);
    const { rect } = material({ page, clut:0, u:0, v:0, right:255, bottom:255 });
    if ((p.w !== undefined && p.w !== rect.width) || (p.h !== undefined && p.h !== rect.height) ||
        buffers.some(fb => overlaps(fb, rect))) continue;
    pages.set(page, rect);
  }
  return [...pages.values()].sort((a,b) => a.y - b.y || a.x - b.x || a.width - b.width);
}

// One 256 × 256 texel page. Widths and offsets below count *words*, so the
// operation works on four packed 4-bit indices, two 8-bit indices or one
// RGB555 color at a time. All reads come from the unmodified page.
function mutate(mode, before, width, random, strength) {
  const data = Buffer.from(before);
  const stride = mode === 'stride';
  const w = stride ? width : width >> (2 + random(3));
  const h = stride ? 2 << random(2) : 8 << random(3);
  const tiles = Array.from({ length:width * 256 / (w * h) }, (_,i) => i);
  const budget = Math.ceil(tiles.length * strength / 100);
  const words = width * 256;
  const step = random(width) * 2 + 1; // Odd pitch slides each row out of alignment.
  const start = random(words);
  // A partial shuffle makes higher strength add to the same edit. Never
  // apply a tile twice or spend the whole roll copying an empty patch.
  for (let changed = 0; tiles.length && changed < budget;) {
    const index = random(tiles.length);
    const tile = tiles[index];
    tiles[index] = tiles[tiles.length - 1];
    tiles.pop();
    const x = tile * w % width, y = Math.floor(tile * w / width) * h;
    const src = stride ? start + y * step : random(words);
    let mask = 0xffff;
    if (mode === 'planes') {
      // Apply the same plane selection to every packed texel. Keep the
      // original transparency flag on direct-color pages.
      const bits = width === 64 ? 4 : width === 128 ? 8 : 15;
      mask = (1 + random((1 << bits) - 2)) * (bits === 4 ? 0x1111 : bits === 8 ? 0x101 : 1);
    }
    let moved = false;
    for (let j = 0; j < h; j++) {
      const row = src + j * (stride ? step : width);
      for (let i = 0; i < w; i++) {
        const at = ((y + j) * width + x + i) * 2;
        const old = before.readUInt16LE(at);
        const donor = before.readUInt16LE(((row + i) % words) * 2);
        const next = (old & ~mask) | (donor & mask);
        if (next === old) continue;
        data.writeUInt16LE(next, at);
        moved = true;
      }
    }
    if (moved) changed++;
  }
  return data;
}

function prepare(mode, gpu, vram, undo, options) {
  check(['splice','stride','planes'].includes(mode), 'Unknown texture roll.', 400);
  check(Buffer.isBuffer(vram) && vram.length === 1024 * 512 * 2, 'Wait for a complete VRAM read.');
  const pages = candidates(gpu);
  if (undo != null) {
    const rect = pages.find(r => r.x === undo.rect?.x && r.y === undo.rect.y &&
      r.width === undo.rect.width && r.height === undo.rect.height);
    check(rect && Buffer.isBuffer(undo.before) && undo.before.length === rect.width * rect.height * 2 &&
      Buffer.isBuffer(undo.data) && readRect(vram, rect).equals(undo.data),
      'The texture changed or is no longer active. Use Reset to Clean to reload your checkpoint.');
    return { rect, data:undo.before };
  }
  const { seed, strength } = options || {};
  check(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff &&
    Number.isInteger(strength) && strength > 0 && strength <= 100, 'Invalid texture seed or strength.', 400);
  const random = generator(seed);
  while (pages.length) {
    const [rect] = pages.splice(random(pages.length), 1);
    const before = readRect(vram, rect);
    const data = mutate(mode, before, rect.width, random, strength);
    if (!before.equals(data)) return { rect, before, data };
  }
  check(false, 'No active texture page could be changed outside the screen buffers. Try another view.');
}

module.exports = { prepare };
