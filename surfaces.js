'use strict';

// PS1 texture coordinates count texels. Physical VRAM and the studio's
// selection, write and undo APIs count 16-bit words.
const W = 1024, H = 512;
const bends = ['gravity_melt', 'spike_extrude', 'liquid_uv', 'cubist_snap'];
const modes = ['rot', 'slip', 'pixel', 'palette', 'sort'];
function check(ok, error, status = 400) {
  if (!ok) throw Object.assign(new Error(error), {status});
}
const integer = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const coords = (page, clut) => ({
  x: (page & 15) * 64, y: (page & 16) * 16, depth: [4, 8, 15][page >> 7],
  px: (clut & 63) * 16, py: clut >> 6,
});
function material({ page, clut, u, v, right, bottom }) {
  check(integer(page, 287) && (page & 96) === 0 && integer(clut, 32767), 'Invalid texture page or palette.');
  const { x, y, depth, px, py } = coords(page, clut);
  const pack = depth === 15 ? 1 : 16 / depth;
  const entries = depth === 15 ? 0 : 1 << depth;
  check(px + entries <= W, 'The palette crosses the edge of VRAM.');
  check(integer(u, right) && integer(v, bottom) && integer(right, 255) && integer(bottom, 255)
    && x + (right / pack | 0) < W, 'The texture extends beyond its page.');
  const width = right - u + 1, height = bottom - v + 1;
  return {
    page, clut: entries ? clut : 0, u, v, right, bottom, width, height, x, y, depth, pack,
    rect: { x: x + Math.floor(u / pack), y: y + v, width: Math.floor(right / pack) - Math.floor(u / pack) + 1, height },
    palette: entries ? { x: px, y: py, width: entries, height: 1 } : null,
  };
}

function valueAt(vram, m, u, v) {
  const word = vram.readUInt16LE(((m.y + v) * W + m.x + Math.floor(u / m.pack)) * 2);
  if (!m.palette) return word;
  return (word >>> ((u % m.pack) * m.depth)) & (m.palette.width - 1);
}
function resolveColor(vram, m, value) {
  return !m.palette ? value : vram.readUInt16LE((m.palette.y * W + m.palette.x + value) * 2);
}
function colorAt(vram, m, u, v) {
  return resolveColor(vram, m, valueAt(vram, m, u, v));
}

function decode(vram, m, limit = 256) {
  const width = Math.min(m.width, limit), height = Math.min(m.height, limit);
  const out = Buffer.alloc(width * height * 2);
  for (let y = 0, at = 0; y < height; y++) {
    const v = m.v + Math.floor(y * m.height / height);
    for (let x = 0; x < width; x++, at += 2) {
      out.writeUInt16LE(colorAt(vram, m, m.u + Math.floor(x * m.width / width), v), at);
    }
  }
  return { width, height, pixels: out.toString('base64') };
}
function preview(vram, m) {
  const p = m.palette;
  const start = p && (p.x + p.y * W) * 2;
  return { ...decode(vram, m), colors: p ? vram.toString('base64', start, start + 2 * p.width) : '' };
}

// Sprites, TIMs awaiting upload, and engines batching several commands in
// one DMA packet may have no discoverable polygon. Decode an explicit
// word-aligned selection without guessing either its depth or palette.
function region({ x, y, width, height, depth, px, py }) {
  check([4,8,15].includes(depth) && integer(x,W-1) && integer(y,H-1) &&
    integer(width,W-x) && width && integer(height,H-y) && height, 'Select an area inside Video Memory.');
  const pack = depth === 15 ? 1 : 16/depth;
  const page = [4,8,15].indexOf(depth)*128 + (y >> 8)*16 + (x >> 6);
  const u = (x % 64)*pack, v = y % 256;
  check(u+width*pack <= 256 && v+height <= 256, 'Selection must fit one 256 × 256 texture page.');
  check(depth === 15 || (integer(px,W-1) && px%16 === 0 && integer(py,H-1)),
    'Use a CLUT X coordinate divisible by 16 and a Y coordinate from 0 to 511.');
  return material({page,clut:depth===15 ? 0 : py*64+px/16,u,v,right:u+width*pack-1,bottom:v+height-1});
}

// Decode only bounded, exact-length textured flat/Gouraud GP0 triangles
// and quads in plausible DMA lists. Old lists can overlap newer ones.
// A match is a candidate, never a claim to know a game's object IDs.
function polygons(ram, width, height) {
  const out = [];
  for (let i = 0x10000; i + 32 <= ram.length && out.length < 16384; i += 4) {
    const length = ram[i + 3];
    if (length !== 7 && length !== 9 && length !== 12) continue;
    const op = ram[i + 7];
    if ((op & 0xe4) !== 0x24) continue;
    const gouraud = !!(op & 16), count = (op & 8) ? 4 : 3;
    const stride = gouraud ? 12 : 8;
    if (length !== (gouraud ? count * 3 : count * 2 + 1) || i + 4 + 4 * length > ram.length) continue;
    const next = ram.readUInt32LE(i) & 0xffffff;
    if (next !== 0xffffff && (next < 0x10000 || next >= ram.length || (next & 3) || next === i)) continue;
    const tp = ram.readUInt16LE(i + 14 + stride), palette = ram.readUInt16LE(i + 14);
    if (tp >= 0x800 || (tp & 384) === 384) continue;
    const page = tp & 0x19f, clut = page >= 256 ? 0 : palette;
    // Direct-color primitives can leave the unused CLUT field uninitialized.
    if (clut >= 0x8000) continue;
    const {x:base,px,depth} = coords(page,clut);
    if (depth !== 15 && px + (1 << depth) > W) continue;
    const vertices = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let left = 255, top = 255, right = 0, bottom = 0;
    for (let n = 0; n < count; n++) {
      const at = i + 8 + stride * n;
      const x = ram.readInt16LE(at), y = ram.readInt16LE(at + 2);
      if (x < -1024 || x > 1023 || y < -1024 || y > 1023) break;
      const u = ram[at + 4], v = ram[at + 5];
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      left = Math.min(left, u); top = Math.min(top, v);
      right = Math.max(right, u); bottom = Math.max(bottom, v);
      vertices.push({x,y,u,v});
    }
    if (vertices.length !== count || maxX < 0 || maxY < 0 || minX >= width || minY >= height ||
        maxX <= minX || maxY <= minY || maxX-minX > 1023 || maxY-minY > 511 ||
        base + Math.floor(right / (depth === 15 ? 1 : 16 / depth)) >= W) continue;
    out.push({ page, clut, addr: i, vertices, minX, minY, maxX, maxY, u:left, v:top, right, bottom });
    i += length * 4;
  }
  return out;
}

// The PS1 interpolates UVs affinely, including the second half of a quad.
function triangle(a, b, c, x, y) {
  const det = (b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
  if (!det) return null;
  const s = ((b.y-c.y)*(x-c.x)+(c.x-b.x)*(y-c.y)) / det;
  const t = ((c.y-a.y)*(x-c.x)+(a.x-c.x)*(y-c.y)) / det;
  if (s < 0 || t < 0 || s+t > 1.000001) return null;
  return {
    u: Math.round(a.u*s + b.u*t + c.u*(1-s-t)),
    v: Math.round(a.v*s + b.v*t + c.v*(1-s-t)),
  };
}
function texel({vertices:[a,b,c,d]}, x, y) {
  return triangle(a,b,c,x,y) || (d && triangle(b,c,d,x,y)) || null;
}

function catalog(packets, vram, pick) {
  const groups = new Map();
  for (const p of packets) {
    let uv = null;
    if (pick) {
      if (pick.x < p.minX || pick.x > p.maxX || pick.y < p.minY || pick.y > p.maxY) continue;
      uv = texel(p, pick.x, pick.y);
      if (!uv) continue;
    }
    const key = p.page + p.clut * 512;
    let g = groups.get(key);
    if (!g) {
      g = {page:p.page, clut:p.clut, u:p.u, v:p.v, right:p.right, bottom:p.bottom, count:0, score:Infinity};
      groups.set(key,g);
    }
    g.count++;
    if (pick) {
      // Prefer a nontransparent texel of similar color. Lighting, occlusion,
      // drawing offsets and stale ordering tables can leave several candidates.
      const sample = colorAt(vram, material(p), uv.u, uv.v);
      let score = sample === 0 ? 4000 : 0;
      if (pick.color != null) {
        for (const shift of [0,5,10]) score += (((sample >> shift)&31) - ((pick.color >> shift)&31)) ** 2;
      }
      if (score < g.score) Object.assign(g, {score, u:p.u, v:p.v, right:p.right, bottom:p.bottom,
        hit:{...uv,vertices:p.vertices,addr:p.addr}});
    } else {
      g.u = Math.min(g.u, p.u); g.v = Math.min(g.v, p.v);
      g.right = Math.max(g.right, p.right); g.bottom = Math.max(g.bottom, p.bottom);
    }
  }
  return [...groups.values()].sort((a,b) => pick ? a.score-b.score : b.count-a.count)
    .slice(0,128).map(g => {
      const m = material(g);
      return {...m, count:g.count, hit:g.hit, thumb:decode(vram, m, 40)};
    });
}

// Paint circles along each line instead of isolated pointer events, then
// project just the covered screen pixels back onto the picked material.
function projectStroke(packets, m, stroke, radius, width, height) {
  check(Array.isArray(stroke) && stroke.length && stroke.length <= 1024 && integer(radius, 32) && radius > 0,
    'Invalid brush size or stroke.');
  const mask = new Uint8Array(width * height);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  function stamp(x, y) {
    minX = Math.min(minX,x-radius); minY = Math.min(minY,y-radius);
    maxX = Math.max(maxX,x+radius); maxY = Math.max(maxY,y+radius);
    for (let row = Math.max(0,y-radius); row <= Math.min(height-1,y+radius); row++) {
      const span = Math.floor(Math.sqrt(radius*radius - (row-y)**2));
      mask.fill(1, row*width + Math.max(0,x-span), row*width + Math.min(width,x+span+1));
    }
  }
  let last, distance = 0;
  for (const p of stroke) {
    check(p && integer(p.x, width-1) && integer(p.y, height-1), 'Stroke outside the PS1 screen.');
    last ||= p;
    const dx = p.x-last.x, dy = p.y-last.y, length = Math.hypot(dx,dy);
    distance += length;
    check(distance <= 16384, 'Paint a shorter stroke.');
    const steps = Math.max(1, Math.ceil(length / Math.max(1, radius / 2)));
    for (let k=1;k<=steps;k++) stamp(last.x+Math.round(dx*k/steps), last.y+Math.round(dy*k/steps));
    last=p;
  }
  const selected = new Set();
  let work = 0;
  for (const p of packets) {
    if (p.page !== m.page || p.clut !== m.clut) continue;
    const x0 = Math.max(0, p.minX, minX), x1 = Math.min(width-1, p.maxX, maxX);
    const y0 = Math.max(0, p.minY, minY), y1 = Math.min(height-1, p.maxY, maxY);
    if (x1 < x0 || y1 < y0) continue;
    work += (x1-x0+1)*(y1-y0+1);
    check(work <= 4000000, 'Too many overlapping polygons. Try a shorter stroke.');
    for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) {
      if (!mask[y*width+x]) continue;
      const pt = texel(p,x,y);
      if (pt && pt.u >= m.u && pt.u <= m.right && pt.v >= m.v && pt.v <= m.bottom) {
        selected.add((pt.v << 8) | pt.u);
      }
    }
  }
  check(selected.size, 'No texels hit. Paint over the selected surface or pick it again.', 409);
  return selected;
}
function readRect(vram, r) {
  const out = Buffer.alloc(2*r.width*r.height);
  for (let row=0;row<r.height;row++) {
    const start = ((r.y+row)*W+r.x)*2;
    vram.copy(out, 2*row*r.width, start, start+2*r.width);
  }
  return out;
}
function overlaps(a, b) {
  return a.x < b.x+b.width && b.x < a.x+a.width && a.y < b.y+b.height && b.y < a.y+a.height;
}

// Sort the original texture values (indices on a paletted page) by their
// resolved PS1 colors. A run never crosses a brush gap or changes transparency.
function sortTexture(vram, m, strength, painted, direction, write) {
  check(['right','left','down','up'].includes(direction), 'Invalid pixel sort direction.');
  check(!m.palette || !overlaps(m.rect, m.palette), 'The selection overlaps its palette. Pick a smaller area.', 409);
  const vertical = direction === 'down' || direction === 'up';
  const order = direction === 'up' || direction === 'left' ? -1 : 1;
  const cutoff = (100 - strength) * 31; // RGB555 luma scaled to 0..3100
  const length = vertical ? m.height : m.width;
  const lines = vertical ? m.width : m.height;
  const run = [];
  for (let line = 0; line < lines; line++) {
    function flush(end) {
      if (run.length > 1) {
        run.sort((a,b) => order * (a.light - b.light));
        for (let k = 0; k < run.length; k++) {
          const pos = end - run.length + k;
          write(m.u + (vertical ? line : pos), m.v + (vertical ? pos : line), run[k].value);
        }
      }
      run.length = 0;
    }
    let highBit;
    for (let pos = 0; pos < length; pos++) {
      const u = m.u + (vertical ? line : pos), v = m.v + (vertical ? pos : line);
      if (painted && !painted.has((v << 8) | u)) { flush(pos); continue; }
      const value = valueAt(vram, m, u, v);
      const color = resolveColor(vram, m, value);
      const light = 3 * (color & 31) + 6 * ((color >> 5) & 31) + ((color >> 10) & 31);
      // Zero is transparent. 0x8000 is visible black. Leave the PS1
      // semi-transparency bit at its original position in both formats.
      if (color === 0 || light * 10 < cutoff) { flush(pos); continue; }
      if (run.length && highBit !== (color & 0x8000)) flush(pos);
      highBit = color & 0x8000;
      run.push({value, light});
    }
    flush(length);
  }
}

function edit(vram, m, mode, strength, painted, direction = 'right') {
  check(modes.includes(mode) && integer(strength,100) && strength > 0, 'Invalid corruption controls.');
  const palette = mode === 'palette';
  check(!palette || (m.palette && !painted), 'Palette rotation requires an indexed texture.');
  const rect = palette ? m.palette : m.rect;
  const before = readRect(vram, rect), data = Buffer.from(before);
  let changed = 0;
  const mask = (1 << m.depth)-1;
  function write(u, v, next) {
    const at = ((v-m.v)*rect.width + m.x + Math.floor(u / m.pack) - rect.x)*2;
    const shift = (u % m.pack)*m.depth;
    const word = data.readUInt16LE(at);
    const updated = (word & ~(mask << shift)) | ((next & mask) << shift);
    if (word === updated) return;
    data.writeUInt16LE(updated, at);
    changed++;
  }
  if (mode === 'sort') {
    sortTexture(vram, m, strength, painted, direction, write);
    check(changed, 'No pixels moved. Raise Amount, change direction or pick another texture.', 409);
  } else if (palette) {
    // Leave transparent entries in place. Palette aliases on other pages
    // deliberately see the same edit.
    const slots = [];
    for (let i=0;i<rect.width;i++) if (before.readUInt16LE(i*2)) slots.push(i);
    const shift = Math.max(1, Math.floor((slots.length - 1) * strength / 100));
    slots.forEach((slot,i) => {
      const next = before.readUInt16LE(slots[(i+shift)%slots.length]*2);
      if (next !== before.readUInt16LE(slot*2)) changed++;
      data.writeUInt16LE(next,slot*2);
    });
  } else {
    const delta = Math.ceil(strength * (m.depth-1) / 100);
    const size = 1 + Math.ceil(strength / 6);
    for (let row=0;row<m.height;row++) {
      const slip = Math.round(Math.sin(row * 0.33) * strength * m.width / 300);
      for (let col=0;col<m.width;col++) {
        const u = col+m.u, v=row+m.v;
        if (painted && !painted.has((v<<8)|u)) continue;
        let next;
        if (mode === 'rot') {
          const bits = valueAt(vram,m,u,v) & mask;
          next = ((bits << delta) | (bits >>> (m.depth-delta))) & mask;
        } else if (mode === 'slip') {
          next = valueAt(vram,m,m.u+(col+slip+m.width)%m.width,v);
        } else {
          next = valueAt(vram,m,m.u+col-col%size,m.v+row-row%size);
        }
        write(u, v, next);
      }
    }
  }
  check(changed, 'This edit would leave the sampled pixels unchanged. Try another effect or area.', 409);
  return {rect, before, data, changed};
}

function createSurfaces({ engine, getRawRam, getRawVram, postVramRect, getCurrentGameIdentity, getFramebuffers,
  ensureCheckpoint, pcsxLua, rackController, readJson, sendJson }) {
  async function bend(selection) {
    const params = selection == null ? {fx:'off'} : {
      fx:selection.fx, strength:selection.strength, page:selection.page, clut:selection.clut,
      u:selection.u, v:selection.v, right:selection.right, bottom:selection.bottom,
    };
    const r = await pcsxLua('surface_set',params);
    check(r.ok && r.data?.ok && 'surface' in r.data, r.data?.error || 'Restart the studio and emulator for surface controls.', 409);
    return r.data.surface;
  }
  return async function surfaceRoute(req,res,pathname,query) {
    const post = req.method === 'POST', input = post ? await readJson(req) : Object.fromEntries(query);
    const session = Number(input.session), game = input.gameKey;
    const verify = () => {
      check(session === engine.sessionId && game && game === getCurrentGameIdentity().gameKey &&
        engine.activeProfile?.id !== 'synth' && !engine.synth && !engine.legacySynth &&
        !engine.scene3d?.legacySynth && !engine.recovering, 'PS1 session changed. Pick again.', 409);
    };
    verify();
    const op = pathname.split('/').pop();
    const screen = () => {
      const frame = engine.latestFrame;
      check(frame && integer(frame.width,1024) && integer(frame.height,512) && frame.width && frame.height, 'Wait for the PS1 picture.', 409);
      check(Number(input.width) === frame.width && Number(input.height) === frame.height, 'Resolution changed. Pick again.', 409);
      return frame;
    };
    if (req.method === 'GET' && op === 'scan') {
      const frame = screen();
      let pick = null;
      if (input.x != null || input.y != null) {
        const x=Number(input.x), y=Number(input.y);
        check(integer(x,frame.width-1) && integer(y,frame.height-1), 'Pick a point inside the picture.');
        const color = frame.bpp === 0 && !frame.studioProcessed ? frame.pixels.readUInt16LE((y*frame.width+x)*2) : null;
        pick = {x,y,color};
      }
      const [ram,vram] = await Promise.all([getRawRam(),getRawVram()]);
      verify();
      const packets = polygons(ram,frame.width,frame.height);
      const items = catalog(packets,vram,pick);
      return sendJson(res,{ok:true, items, polygons:packets.length});
    }
    if (req.method === 'GET' && op === 'preview') {
      const values = keys => Object.fromEntries(keys.map(k=>[k,Number(input[k])]));
      const m = input.depth != null ? region(values(['x','y','width','height','depth','px','py'])) :
        material(values(['page','clut','u','v','right','bottom']));
      const vram = await getRawVram();
      verify();
      return sendJson(res,{ok:true, material:m, ...preview(vram,m)});
    }
    check(post && ['edit','bend','restore'].includes(op), 'Unknown surface action.', 404);
    return rackController.serial(async () => {
      verify();
      const m = op === 'edit' || input.fx !== 'off' ? material(input) : null;
      if (op !== 'edit') {
        check(input.fx === 'off' || (bends.includes(input.fx) && integer(input.strength,100) && input.strength > 0),
          'Invalid geometry bend.');
        const next = m ? { ...m, fx:input.fx, strength:input.strength } : null;
        const before = op === 'bend' && await rackController.capture();
        const previous = before && (await pcsxLua('surface_set',{},'GET')).data?.surface;
        verify();
        const surface = await bend(next);
        if (before) rackController.record({...before, restorePixels:async () => { verify(); await bend(previous); }});
        return sendJson(res,{ok:true,surface});
      }
      const before = await rackController.capture();
      let mask;
      if (input.stroke != null) {
        const frame = screen();
        const packets = polygons(await getRawRam(),frame.width,frame.height);
        mask = projectStroke(packets,m,input.stroke,input.radius,frame.width,frame.height);
      }
      verify();
      const sorting = input.mode === 'sort';
      async function checkTextureTarget() {
        const buffers = await getFramebuffers();
        verify();
        check(engine.latestFrame?.bpp === 0 && buffers?.length,
          'Wait for a game scene with a live GPU scan before sorting.', 409);
        check(!buffers.some(r => overlaps(r, m.rect)),
          'Pixel Sort needs a texture outside the screen buffers. Pick another surface.', 409);
      }
      if (sorting) {
        await checkTextureTarget();
        if (!engine.hasCheckpoint && !engine.hasDiskCheckpoint) {
          await ensureCheckpoint();
          verify();
          check(engine.hasCheckpoint || engine.hasDiskCheckpoint, 'Save a checkpoint before sorting this texture.', 409);
        }
      } else if (!engine.hasCheckpoint) {
        await ensureCheckpoint();
        verify();
      }
      const vram = await getRawVram();
      verify();
      const result = edit(vram,m,input.mode,input.strength,mask,input.direction);
      const {x,y,width,height} = result.rect;
      await postVramRect(x,y,width,height,result.data);
      const undo = result.before;
      rackController.record({...before, restorePixels:async () => {
        verify();
        if (sorting) await checkTextureTarget();
        await postVramRect(x,y,width,height,undo);
      }});
      return sendJson(res,{ok:true,changed:result.changed});
    });
  };
}

module.exports = Object.assign(createSurfaces,{material,region,decode,preview,polygons,texel,catalog,projectStroke,edit,readRect,overlaps});
