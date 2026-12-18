'use strict';

const { createHash } = require('node:crypto');
const { material, edit, readRect, overlaps } = require('./surfaces');
const { canonicalSerial } = require('./disc-identity');
const { rng } = require('./public/studio-core');

// Observed in the first waterfall clearing on SCUS_944.23. Physical X and
// width count 16-bit words, UVs count 4-bit texels. Keep fingerprints, never
// game pixels, in the registry. The game supplies both sides of every copy.
const grass = material({ page:24, clut:15479, u:64, v:0, right:127, bottom:63 });
const falls = material({ page:25, clut:13623, u:128, v:0, right:255, bottom:191 });
const net = material({ page:30, clut:32571, u:128, v:0, right:191, bottom:63 });
const jacket = material({ page:15, clut:14079, u:96, v:64, right:127, bottom:95 });
const targets = [
  { id:'ape_grass_tile', label:'Grass tile', rect:grass.rect, desc:'Repeating grass in the opening clearing.' },
  { id:'ape_waterfall', label:'Waterfall', rect:falls.rect, desc:'Falling water behind the first monkey.' },
  { id:'ape_time_net', label:'Time Net', rect:net.rect, desc:'Mesh on the equipped net.' },
  { id:'ape_coat', label:'Spike’s jacket', rect:jacket.rect, desc:'Red fabric on Spike’s back.' },
];

// The adjacent grass-to-dirt tile stays intact even when stacking all presets.
const edge = { x:544, y:256, width:16, height:64 };
// The two terrain pages and their palette rows fit in one off-screen write.
// All six captures across two boots matched this entire window byte for byte.
const atlas = { x:512, y:192, width:384, height:256 };
const signatures = new Map([
  [atlas, '15b9cec107fe2ad8'],
  [edge, 'e9f03bf34c4d25bd'], [grass.rect, 'a19ff65c3a36df23'],
  [falls.rect, '004e9e134b1ab3a7'], [falls.palette, '3f4714c51b85d45e'],
  [net.rect, 'd7400b806f670bbf'], [net.palette, 'ea5345035657fd61'],
  [jacket.palette, '6f01c2c45b0489a3'], [jacket.rect, 'c222b214dec9b954'],
]);
const edits = new Map([
  ['grass', { surface:grass, rect:grass.rect, source:net.rect }],
  ['falls', { surface:falls, rect:falls.rect, source:net.rect }],
  ['red', { surface:falls, rect:falls.palette, source:jacket.palette }],
  ['jacket', { surface:jacket, rect:jacket.palette, source:net.palette }],
  ['sort', { surface:net, rect:net.rect, source:net.palette }],
  ['interleave', { surface:grass, rect:atlas }],
  ['dropout', { surface:grass, rect:atlas }],
  ['smear', { surface:grass, rect:atlas }],
]);

function requireScene(ok, message = 'Return to the first waterfall clearing in Ape Escape (US) and try again.') {
  if (!ok) throw Object.assign(new Error(message), { status:409 });
}

function checkScene(frame, gpu) {
  requireScene(frame?.width === 384 && frame.height === 240 && frame.bpp === 0 &&
    gpu?.dispW === 384 && gpu.dispH === 240 && canonicalSerial(gpu.discSerial) === 'SCUS_944.23');
}

function checkTarget(mode, gpu, restoring = false) {
  const target = edits.get(mode);
  requireScene(target && gpu?.framebuffers?.length);
  const { surface, rect, source } = target;
  requireScene(!gpu.framebuffers.some(fb => [rect, source, edge].some(r => r && overlaps(fb, r))));
  // Undo can still restore a verified edit after the user switches gadgets.
  if (!restoring) {
    const active = s => gpu.tpages?.some(p => p.bpp === 0 && p.x === s.x && p.y === s.y && p.count > 0);
    requireScene(active(surface) && (rect !== atlas || active(falls)),
      mode === 'sort' ? 'Equip the Time Net in the opening clearing first.' : 'Face the waterfall and try again.');
  }
  return target;
}

function original(vram, rect) {
  const bytes = readRect(vram, rect);
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  requireScene(digest === signatures.get(rect),
    'The original texture or palette is unavailable. Undo earlier edits or reload the clearing checkpoint.');
  return bytes;
}

// Tile packed 4-bit indices without changing the receiving texture’s palette.
function tile(source, bytes, rect) {
  const data = Buffer.alloc(rect.width * rect.height * 2);
  for (let y = 0; y < rect.height; y++) {
    const start = (y % source.height) * source.width * 2;
    const row = bytes.subarray(start, start + source.width * 2);
    data.fill(row, y * rect.width * 2, (y + 1) * rect.width * 2);
  }
  return data;
}

// Physical word coordinates. The dirt, grass, grass shadows and waterfall
// all use four indices per word. Keep the neighboring scene marker intact.
const terrain = [
  { x:512, y:256, width:16, height:64 }, grass.rect,
  { x:560, y:256, width:16, height:64 },
  { x:512, y:320, width:32, height:64 }, falls.rect,
];
const offset = (x,y) => ((y - atlas.y) * atlas.width + x - atlas.x) * 2;
function distortAtlas(mode, before, { seed = 1, strength = 85 } = {}) {
  requireScene(edits.get(mode)?.rect === atlas && before.length === atlas.width * atlas.height * 2);
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff ||
      !Number.isInteger(strength) || strength < 1 || strength > 100) {
    throw Object.assign(new Error('Choose a seed from 1 to 4294967295 and strength from 1 to 100.'), { status:400 });
  }
  const random = rng(seed);
  const pick = n => Math.floor(random() * n);
  const horizontal = pick(2) === 0;
  const slope = pick(7) - 3;
  const density = mode === 'dropout' ? 55 + pick(35) : 100;
  const data = Buffer.from(before);

  // Cut each page into blocks of packed words. Generate the entire plan from
  // the seed, even for skipped blocks, so increasing strength adds more cuts.
  for (const region of terrain) {
    const strip = mode === 'smear';
    const w = (strip && horizontal ? 8 : 1) << pick(3);
    const h = (strip && !horizontal ? 32 : 4) << pick(3);
    const columns = Math.ceil(region.width / w);
    const count = columns * Math.ceil(region.height / h);
    const first = pick(count);
    const blocks = Array.from({ length:count }, (_, i) => {
      const source = mode === 'interleave' ? terrain[pick(terrain.length)] : region;
      return {
        source, x:pick(source.width), y:pick(source.height),
        flip:pick(2), bits:pick(0x10000), stretch:2 + pick(5),
        amount:i === first ? 0 : pick(100),
      };
    });
    for (let y = 0; y < region.height; y++) {
      for (let x = 0; x < region.width; x++) {
        const column = (x + region.width + slope * (y >> 5)) % region.width;
        const block = blocks[Math.floor(y/h) * columns + Math.floor(column/w)];
        if (block.amount * 100 >= density * strength) continue;
        const dest = offset(region.x+x, region.y+y);
        const src = block.source;
        let u = x, v = y;
        if (mode === 'interleave') {
          // Swap address lines and pull blocks from a different terrain tile.
          u = horizontal ? y >> 2 : column;
          v = horizontal ? x << 2 : y;
          if (block.flip) v ^= 63;
        } else if (mode === 'smear') {
          // Repeat a narrow strip up to 64 times along one texture axis.
          if (horizontal) u >>= block.stretch;
          else v >>= block.stretch;
        } else {
          // Knock out whole blocks or selected 4-bit texels within a block.
          const mask = block.flip ? 0 : 15 << (4 * (block.bits & 3));
          data.writeUInt16LE(before.readUInt16LE(dest) & mask, dest);
          continue;
        }
        const at = offset(src.x + (block.x + u) % src.width, src.y + (block.y + v) % src.height);
        let word = before.readUInt16LE(at);
        if (mode === 'interleave') word ^= block.bits;
        data.writeUInt16LE(word, dest);
      }
    }
  }
  // The 16-color terrain, cliff, foliage and cloud palettes share one column.
  // The distant hills and sky each use a full 256-color palette.
  const shift = pick(2) ? 5 : 10;
  const xor = pick(0x8000);
  function remap(x, y, count) {
    const stride = mode === 'interleave' ? pick(0x4000) * 2 + 1 : 0;
    const cut = pick(8);
    for (let i = 0; i < count; i++) {
      const at = offset(x+i,y), color = before.readUInt16LE(at);
      // Index zero must become fully transparent for terrain dropout.
      if (mode === 'dropout' && i === 0) {
        data.writeUInt16LE(0, at);
        continue;
      }
      if (pick(100) >= strength || !color) continue;
      const mask = color & 0x8000, rgb = color & 0x7fff;
      const rotated = (rgb << shift | rgb >> (15-shift)) & 0x7fff;
      const next = mode === 'dropout' && (i & 7) === cut ? 0
        : mask | (rotated ^ ((xor + i*stride) & 0x7fff));
      data.writeUInt16LE(next, at);
    }
  }
  for (const y of [193,194,198,200,206,207,211,212,215,240,241,243,244,245]) remap(880,y,16);
  remap(608,249,256);
  remap(608,250,256);
  return data;
}

// Restore exactly what was captured, even if controls have changed since the
// edit. The complete window must still match, including unmodified gaps.
function restore(rect, current, undo) {
  requireScene(undo.rect === rect && current.equals(undo.data),
    'The game replaced the edited data. Use Reset to Clean to reload your checkpoint.');
  return { rect, data:undo.before };
}

function prepare(mode, gpu, vram, undo, options, cache) {
  const { rect, source } = checkTarget(mode, gpu, !!undo);
  requireScene(vram?.length === 1024 * 512 * 2);
  original(vram, edge);
  if (undo) return restore(rect, readRect(vram, rect), undo);
  if (rect === atlas) {
    const before = readRect(vram, rect);
    const clean = cache?.recent.some(bytes => before.equals(bytes)) ? cache.clean : original(vram, rect);
    const data = distortAtlas(mode, clean, options);
    requireScene(!before.equals(data), 'That terrain variation is already active. Unlock the seed or change strength.');
    return { rect, before, data, clean };
  }
  const before = original(vram, rect);
  const src = original(vram, source);
  if (mode === 'jacket') original(vram, jacket.rect);
  const data = mode === 'sort' ? edit(vram, net, 'sort', 100, null, 'right').data
    : mode === 'falls' ? tile(source, src, rect) : src;
  return { rect, before, data };
}

module.exports = { targets, checkScene, checkTarget, prepare, tile, distortAtlas, restore };
