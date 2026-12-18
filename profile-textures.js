'use strict';

const { createHash } = require('node:crypto');
const { canonicalSerial } = require('./disc-identity');
const { readRect, overlaps } = require('./surfaces');
const { rng } = require('./public/studio-core');

// Rectangles are in 16-bit VRAM words. Each 4-bit texel page is 64 words wide.
// Check a second, untouched page as well as the bytes we intend to replace.
const replay = {
  discs:['SCUS_944.55', 'SCUS_944.88'], hint:'Wait for the Shelby GT350 replay in Gran Turismo 2.',
  marker:{ x:832, y:0, width:64, height:224 }, signature:'28db4cb6f6aacace',
};
const town = {
  discs:['SLPS_021.07'], hint:'Return to the blue car outside the lit store in Germs.',
  // The page at (960,0) is replaced when entering Chiropr. Check it on Undo too.
  marker:{ x:960, y:0, width:64, height:224 }, signature:'4480e6c2d064f14f',
};
const targets = new Map([
  ['livery', { scene:replay, rect:{x:512,y:256,width:192,height:224}, signature:'28ac9067d9860399', edit:exchange }],
  ['asphalt', { scene:replay, rect:{x:768,y:0,width:64,height:224}, signature:'28453f9dd5eae248', edit:ruts }],
  ['facade', { scene:town, rect:{x:512,y:0,width:192,height:224}, signature:'61aa8f4c841c0de3', edit:exchange }],
  ['paving', { scene:town, rect:{x:448,y:256,width:64,height:224}, signature:'cddff58a8895e964', edit:ruts }],
  ['phosphor', { scene:town, rect:{x:0,y:486,width:48,height:3}, signature:'e098683e2f75b336', edit:palette }],
]);

function requireMatch(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { status:409 });
}
function sceneFor(mode, gpu) {
  const target = targets.get(mode);
  requireMatch(target && gpu?.dispW === 320 && gpu.dispH === 240 &&
    target.scene.discs.includes(canonicalSerial(gpu.discSerial)), target?.scene.hint || 'Unknown texture target.');
  return target;
}
function checkScene(frame, gpu, mode) {
  const { scene } = sceneFor(mode, gpu);
  requireMatch(frame?.bpp === 0 && frame.width === 320 && frame.height === 240, scene.hint);
}
function checkTarget(mode, gpu, restoring=false) {
  const target = sceneFor(mode, gpu);
  const { scene, rect } = target;
  requireMatch(Array.isArray(gpu.framebuffers) && gpu.framebuffers.length &&
    !gpu.framebuffers.some(fb => overlaps(fb,rect) || overlaps(fb,scene.marker)), scene.hint);
  // The office still draws the pavement page. Require a visible storefront
  // for town edits, plus the pavement itself when replacing its texels.
  const pages = scene === town ? [targets.get('facade').rect] : [rect];
  if (mode === 'paving') pages.push(rect);
  if (!restoring) requireMatch(Array.isArray(gpu.tpages) && pages.every(r => gpu.tpages.some(p =>
    p.bpp === 0 && p.count >= 3 && p.y === r.y && p.x >= r.x &&
    p.x < r.x+r.width && p.x%64 === 0)), scene.hint);
  return target;
}

// Exchange slanted strips between three car skins or three building pages.
// Use source indices with the destination's own palette and UV coordinates.
function exchange(src, out, pick, strength) {
  const rows = 2+pick(16), cols = 4 << pick(5);
  const tilt = pick(11)-5, drift = pick(32)+1;
  for (let page=0; page<3; page++) {
    for (let y=0; y<224; y+=rows) {
      for (let x=0; x<128; x+=cols) {
        const other = (page+1+pick(2))%3;
        const base = pick(128), row = pick(224), reverse = pick(2) ? 1 : -1;
        const mask = pick(2) ? pick(256) : 0;
        if (pick(100) >= strength && (x || y)) continue;
        for (let j=0; j<rows && y+j<224; j++) {
          const from = ((row+j)%224)*384+other*128;
          const to = (y+j)*384+page*128;
          for (let i=0; i<cols; i++) {
            out[to+((x+i+(y+j)*tilt)&127)] = src[from+((base+i*reverse+j*drift)&127)] ^ mask;
          }
        }
      }
    }
  }
}

// Break the road into lanes. A lane can run backwards, stretch to many
// times its length or repeat just a few rows of the original pavement.
function ruts(src, out, pick, strength) {
  const width = 2 << pick(5), turn = pick(13)-6, bend = 1+pick(8);
  for (let x=0; x<128; x+=width) {
    const start = pick(224), repeat = 3+pick(65), stride = pick(17)-8;
    const mask = pick(256), squash = 1+pick(5), offset = pick(128);
    const cuts = Array.from({length:14}, () => pick(100));
    for (let y=0; y<224; y++) {
      if (cuts[y>>4] >= strength && (x || y >= 16)) continue;
      const from = ((start+224+Math.floor(y*stride/squash)%repeat)%224)*128;
      const skew = Math.floor(y*turn/bend);
      for (let i=0; i<width; i++) {
        out[y*128+((x+i+skew)&127)] = src[from+((offset+i)&127)] ^ mask;
      }
    }
  }
}

// The street uses three 16-colour CLUTs on row 486. Buildings use two on
// row 487 and one on row 488. Preserve unused entries, transparency and STP.
function palette(src, out, pick, strength) {
  for (const [row, count] of [[0,48],[1,32],[2,16]]) {
    const shift = 1+pick(14), mask = 1+pick(32767);
    for (let i=0; i<count; i++) {
      const at = (row*48+i)*2, word = src.readUInt16LE(at);
      if (!word) continue;
      const bits = word & 0x7fff;
      const mixed = ((bits << shift) | (bits >>> (15-shift))) ^ mask ^ pick(32768);
      const keep = pick(100);
      if (keep >= strength && i%16 !== 1) continue;
      out.writeUInt16LE((word & 0x8000) | ((mixed & 0x7fff) || 1),at);
    }
  }
}

function distortAtlas(mode, clean, { seed, strength }) {
  const target = targets.get(mode);
  requireMatch(target && clean?.length === target.rect.width*target.rect.height*2, 'Texture size mismatch.');
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff ||
      !Number.isInteger(strength) || strength < 1 || strength > 100) {
    throw Object.assign(new Error('Invalid texture seed or strength.'), { status:400 });
  }
  const random = rng(seed), data = Buffer.from(clean);
  target.edit(clean, data, n => Math.floor(random()*n), strength);
  return data;
}
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0,16);
}
function prepare(mode, gpu, vram, undo, options, cache) {
  const { scene, rect, signature } = checkTarget(mode, gpu, !!undo);
  requireMatch(vram?.length === 1024*512*2 && digest(readRect(vram,scene.marker)) === scene.signature, scene.hint);
  const before = readRect(vram,rect);
  if (undo) {
    requireMatch(undo.rect === rect && before.equals(undo.data) && undo.before.length === before.length,
      'The game replaced these textures. Reload the checkpoint.');
    return { rect, data:undo.before };
  }
  const clean = cache?.recent.some(bytes => before.equals(bytes)) ? cache.clean : before;
  requireMatch(digest(clean) === signature, 'These textures have changed. Undo earlier edits or reload the checkpoint.');
  const data = distortAtlas(mode,clean,options);
  requireMatch(!data.equals(before), 'This variation is already active. Change the seed or strength.');
  return { rect, before, data, clean };
}

module.exports = { checkScene, checkTarget, distortAtlas, prepare };
