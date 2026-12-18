'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { PROFILES } = require('../profiles');
const { normalizeRack } = require('../rack');
const GpuEffects = require('../public/gpu-effects');
const GT2Signal = require('../public/gt2-signal');
const VramMap = require('../public/vram-map');

const video = profile => profile.presets.filter(p => GpuEffects.presetGroup(p.action) === 'video');

test('game-specific geometry, texture and sound controls render the corresponding captured examples', () => {
  const window = {}, draws = [];
  class Image {
    get naturalWidth() { return 1024; }
  }
  const context = { drawImage: (image, ...params) => draws.push([image.src, ...params]) };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/previews.js'), 'utf8'), {
    window, GpuEffects, Image, document: { createElement: () => ({getContext: () => context}) },
  });
  for (const [profile, sheet, visuals] of [
    [PROFILES.tomb_raider_1, 'tomb-raider.png', 6],
    [PROFILES.dead_or_alive, 'dead-or-alive.png', 7],
    [PROFILES.gt2, 'gt2.png', 7],
    [PROFILES.germs, 'germs.png', 8],
  ]) {
    const pads = profile.presets.filter(p => p.sheet === sheet);
    const png = fs.readFileSync(require.resolve('../public/' + sheet));
    assert.equal(pads.length, visuals + 2);
    assert.equal(png.readUInt32BE(16), 128*pads.length);
    assert.equal(png.readUInt32BE(20), 80);
    pads.forEach((p,i) => {
      assert.equal(GpuEffects.presetGroup(p.action), i < visuals ? 'corrupt' : 'sound');
      window.Previews.preset(p);
      assert.deepEqual(draws.at(-1), [sheet,128*i,0,128,80,0,0,128,80]);
    });
  }
});

test('every game and the test scene offer the same five Studio effects and two ordered stacks', () => {
  const originals = video(PROFILES.gt2);
  assert.deepEqual(originals.map(p => p.id), [...GT2Signal.effects, 'gt2_overdrive', 'gt2_pileup']);
  assert.deepEqual(video(PROFILES.synth), []);
  for (const profile of Object.values(PROFILES)) {
    if (profile.id === 'synth' || profile.id === 'gt2') continue;
    const pads = video(profile);
    assert.deepEqual(pads, profile.presets.slice(-7), profile.id);
    assert.deepEqual(pads.map(p => p.id), originals.map(p => p.id), profile.id);
    assert.deepEqual(pads.map(p => p.action), originals.map(p => p.action), profile.id);
    assert.equal(new Set(profile.presets.map(p => p.id)).size, profile.presets.length);
    for (const p of profile.presets) {
      const expected = profile.id === 'ape_escape' ? ['video', 'corrupt', 'sound', 'targets'] :
        profile.id === 'scene3d' ? ['video','ordinary'] : ['video', 'ordinary', 'corrupt', 'sound'];
      assert.ok(expected.includes(GpuEffects.presetGroup(p.action)), p.id);
    }
    for (const { name, desc, action } of pads) {
      assert.doesNotMatch(name + ' ' + desc, /asphalt|\brace\b|\btrack\b|\broad\b/i);
      const modules = (action.bends || [action]).map(b => ({ kind: 'gpu', ...b }));
      assert.deepEqual(normalizeRack({ modules }, profile.id).modules.map(m => m.fx), modules.map(m => m.fx));
    }
  }
});

test('Studio previews wait for the artwork and keep independent game and racing images for shared IDs', () => {
  const window = {}, art = new EventTarget();
  let reads = 0;
  class Canvas {
    getContext() { return this; }
    drawImage(source) { assert.equal(source, art); }
    createImageData(w,h) { return { data: new Uint8ClampedArray(w*h*4) }; }
    getImageData(x,y,w,h) {
      reads++;
      const data = Uint8Array.from({ length: w*h*4 }, (_,i) => (i*13 + (i>>7)) & 255);
      return { data };
    }
    putImageData({data}) { this.pixels = Buffer.from(data); }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/previews.js'), 'utf8'), {
    window, GpuEffects, GT2Signal, VramMap,
    document: { createElement: () => new Canvas() }, Image: function() { return art; },
  });
  const { preset } = window.Previews;
  const pads = video(PROFILES.generic).map(preset);
  assert.ok(pads.every(c => !c.pixels));
  const racing = video(PROFILES.gt2).map(preset);
  assert.ok(racing.every(c => c.pixels));
  Object.assign(art, { complete: true, naturalWidth: 320 });
  art.dispatchEvent(new Event('load'));
  assert.equal(new Set(pads.map(c => c.pixels.toString('base64'))).size, 7);
  video(PROFILES.scene3d).forEach((p,i) => {
    assert.equal(pads[i].pixels.length, 128*80*4);
    assert.notDeepEqual(pads[i].pixels, racing[i].pixels);
    assert.deepEqual(preset(p).pixels, pads[i].pixels);
    assert.deepEqual(preset(video(PROFILES.gt2)[i]).pixels, racing[i].pixels);
  });
  assert.equal(reads, 1);
});
