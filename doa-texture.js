'use strict';

const { createHash } = require('node:crypto');
const { canonicalSerial } = require('./disc-identity');
const { readRect, overlaps } = require('./surfaces');
const { rng } = require('./public/studio-core');

// SLUS-00606, indoor arena with the portrait screens. Three 85-row bands
// of 8-bit scenery use pages 152/154. The 4-bit ring and danger tiles share
// page 15 with the HUD. Stop at U=127, immediately before the pause graphics.
const wall = { x:512, y:256, width:192, height:255 };
const floor = { x:960, y:192, width:32, height:64 };
const targets = new Map([
  ['crosswire', { rect:wall, signature:'88cbe4c92ee82478' }],
  ['rift', { rect:floor, signature:'39bb5a2d5d84be49' }],
]);
// Spare the animated palettes. These two stable CLUTs identify the stage
// independently of the two editable rectangles, so both rolls can coexist.
const markers = [
  [{ x:256, y:496, width:256, height:1 }, 'cfbd77f40c56ef8e'],
  [{ x:144, y:480, width:16, height:1 }, 'acef9f9e1e60284c'],
];
function requireStage(ok, message = 'Enter the arena with the portrait screens in Dead or Alive (USA).') {
  if (!ok) throw Object.assign(new Error(message), { status:409 });
}
function checkScene(frame, gpu) {
  requireStage(frame?.width === 512 && frame.height === 480 && frame.bpp === 0 &&
    gpu?.dispW === 512 && gpu.dispH === 480 && canonicalSerial(gpu.discSerial) === 'SLUS_006.06');
}
function checkTarget(mode, gpu, restoring = false) {
  const target = targets.get(mode);
  requireStage(target && gpu?.dispW === 512 && gpu.dispH === 480 &&
    canonicalSerial(gpu.discSerial) === 'SLUS_006.06' && gpu.framebuffers?.length);
  requireStage(!gpu.framebuffers.some(fb => overlaps(fb, target.rect) || markers.some(([r]) => overlaps(fb,r))));
  if (!restoring) {
    const active = (x,y,bpp) => gpu.tpages?.some(p => p.x === x && p.y === y && p.bpp === bpp && p.count > 0);
    requireStage(target.rect === wall ? active(512,256,1) && active(640,256,1) : active(960,0,0));
  }
  return target;
}

// Cross-connect sections of the arena's scrolling display. Each block reads
// another part of the 384-texel backdrop through a damaged address stride.
function crosswire(src, data, pick, strength) {
  const w = 8 << pick(4), h = 2 << pick(4);
  const across = pick(2), bank = pick(256);
  for (let y=0; y<255; y+=h) {
    for (let x=0; x<384; x+=w) {
      const u = pick(384), v = pick(255), stride = 1 << pick(4);
      const mask = pick(3) ? pick(256) ^ bank : 0;
      const flip = pick(2);
      if (pick(100) >= strength && (x || y)) continue;
      for (let j=0; j<h && j+y<255; j++) {
        for (let i=0; i<w; i++) {
          const a = across ? i : j, b = across ? j : i;
          const sx = (u + (flip ? 384-a : a)) % 384;
          const sy = (v + b*stride) % 255;
          data[(y+j)*384+x+i] = src[sy*384+sx] ^ mask;
        }
      }
    }
  }
}

// Split each repeating tile into slanted strips. Pull texels from the
// pulsing perimeter into the ring, with missing runs and exposed edge lines.
function rift(src, data, pick, strength) {
  const size = 3+pick(9), slope = pick(17)-8, sideways = pick(2);
  const cuts = Array.from({length:64}, () => ({
    u:pick(128), v:pick(64), gap:1+pick(size-1), mask:pick(16), amount:pick(100),
  }));
  for (let y=0; y<64; y++) {
    for (let x=0; x<128; x++) {
      const a = sideways ? x : y, b = sideways ? y : x;
      const d = (a + ((b*slope) >> 3)) & 63;
      const cut = cuts[Math.floor(d/size)];
      if (cut.amount >= strength && d >= size) continue;
      const u = (cut.u+b) & 127, v = (cut.v+d%size) & 63;
      const sample = src[v*64+(u>>1)] >> ((u&1)*4) & 15;
      const index = d%size === 0 ? 1 : d%size < cut.gap ? 0 : sample ^ cut.mask;
      const dest = y*64+(x>>1), shift = (x&1)*4;
      data[dest] = (data[dest] & ~(15<<shift)) | (index<<shift);
    }
  }
}

function distortAtlas(mode, clean, { seed=1, strength=85 } = {}) {
  const target = targets.get(mode);
  requireStage(target && clean?.length === target.rect.width*target.rect.height*2);
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff ||
      !Number.isInteger(strength) || strength < 1 || strength > 100) {
    throw Object.assign(new Error('Choose a seed from 1 to 4294967295 and strength from 1 to 100.'), { status:400 });
  }
  const random = rng(seed);
  const data = Buffer.from(clean);
  const edit = mode === 'crosswire' ? crosswire : rift;
  edit(clean, data, n => Math.floor(random()*n), strength);
  return data;
}
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0,16);
}
function restore(rect, current, undo) {
  requireStage(undo.rect === rect && current.equals(undo.data) && undo.before.length === current.length,
    'The game replaced that part of the arena. Reload the checkpoint to restore the stage.');
  return { rect, data:undo.before };
}
function prepare(mode, gpu, vram, undo, options, cache) {
  const { rect, signature } = checkTarget(mode, gpu, !!undo);
  requireStage(vram?.length === 1024*512*2);
  for (const [marker, hash] of markers) requireStage(digest(readRect(vram, marker)) === hash);
  const before = readRect(vram, rect);
  if (undo) return restore(rect, before, undo);
  const clean = cache?.recent.some(bytes => before.equals(bytes)) ? cache.clean : before;
  requireStage(digest(clean) === signature, 'Reload the original arena textures or undo earlier edits.');
  const data = distortAtlas(mode, clean, options);
  requireStage(!data.equals(before), 'This variation is already active. Change the seed or strength.');
  return { rect, before, data, clean };
}

module.exports = { checkScene, checkTarget, prepare, distortAtlas, restore };
