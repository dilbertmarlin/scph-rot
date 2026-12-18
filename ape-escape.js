'use strict';

const { createHash } = require('node:crypto');
const { material, edit, readRect, overlaps } = require('./surfaces');
const { canonicalSerial } = require('./disc-identity');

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
const signatures = new Map([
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
  requireScene(!gpu.framebuffers.some(fb => [rect, source, edge].some(r => overlaps(fb, r))));
  // Undo can still restore a verified edit after the user switches gadgets.
  if (!restoring) {
    requireScene(gpu.tpages?.some(p => p.bpp === 0 && p.x === surface.x && p.y === surface.y && p.count > 0),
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

function prepare(mode, gpu, vram, undo) {
  const { rect, source } = checkTarget(mode, gpu, !!undo);
  requireScene(vram?.length === 1024 * 512 * 2);
  original(vram, edge);
  if (undo) {
    requireScene(undo.rect === rect && readRect(vram, rect).equals(undo.data),
      'The game replaced the edited data. Use Reset to Clean to reload your checkpoint.');
    return { rect, data:undo.before };
  }
  const before = original(vram, rect);
  const src = original(vram, source);
  if (mode === 'jacket') original(vram, jacket.rect);
  const data = mode === 'sort' ? edit(vram, net, 'sort', 100, null, 'right').data
    : mode === 'falls' ? tile(source, src, rect) : src;
  return { rect, before, data };
}

module.exports = { targets, checkScene, checkTarget, prepare, tile };
