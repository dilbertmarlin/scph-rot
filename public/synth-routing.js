'use strict';

// Route IDs are shared with the PS1 patch decoder. Zero disconnects a slot.
// Depth is stored with a bias of 100 so the control line stays unsigned.
const SynthRouting = (() => {
  const sources = ['Bass', 'Mid', 'High', 'Beat', 'Sine 1', 'Triangle 2', 'Square 1', 'Random 2', 'Beat envelope'];
  // SYN4 words 27–42, following the eight route words. Shared by host and UI.
  const controls = [
    ['layer', 0, 11, 0, 'Source B'],
    ['blend', 0, 3, 0, 'Blend'],
    ['opacity', 0, 100, 65, 'B level'],
    ['layerSpeed', 0, 100, 40, 'B speed'],
    ['layerHue', 0, 255, 110, 'B hue'],
    ['zoom', 0, 100, 50, 'Zoom'],
    ['rotate', 0, 100, 50, 'Rotation'],
    ['decay', 0, 100, 0, 'Decay'],
    ['shift', 0, 100, 0, 'Color shift'],
    ['displace', 0, 100, 0, 'Displace'],
    ['material', 0, 100, 0, 'Texture mix'],
    ['lfo1', 1, 100, 23, 'LFO 1 rate'],
    ['lfo2', 1, 100, 41, 'LFO 2 rate'],
    ['attack', 1, 100, 10, 'Attack'],
    ['release', 1, 100, 55, 'Release'],
    ['layerWarp', 0, 100, 65, 'B warp'],
  ];
  const effects = [
    ['tear', 'Vertex tear', 'Stretch vertices into spikes.'],
    ['drop', 'Packet loss', 'Drop pieces of the GPU drawing list.'],
    ['crush', 'Color rot', 'Corrupt color bits in the shaded geometry.'],
    ['slip', 'Scan slip', 'Cut horizontal strips from the previous frame.'],
    ['splice', 'Splice', 'Swap endpoints and scramble the drawing order.'],
    ['echo', 'RGB echo', 'Split the previous frame into displaced color channels.'],
  ];
  const targets = ['Speed', 'Warp', 'Symmetry', 'Hue', 'Trails', ...effects.map(e => e[1]),
    'B level', 'B speed', 'B hue', 'Zoom', 'Rotation', 'Decay', 'Color shift', 'Displace', 'Texture mix', 'B warp'];
  const slots = Array.from({ length: 8 }, (_, i) => 'route' + (i + 1));
  function encode(source, target, depth) {
    if (!Number.isInteger(source) || source < 1 || source > sources.length ||
        !Number.isInteger(target) || target < 1 || target > targets.length ||
        !Number.isInteger(depth) || Math.abs(depth) > 100) return 0;
    return (source * 100 + target) * 1000 + depth + 100;
  }
  function decode(word) {
    const source = Math.floor(word / 100000);
    const target = Math.floor(word / 1000) % 100;
    const depth = word % 1000 - 100;
    return word && encode(source, target, depth) === word ? {source, target, depth} : null;
  }
  function normalize(list) {
    return slots.map((_, i) => decode(list?.[i]) ? list[i] : 0);
  }
  const damage = [encode(1,6,74), encode(2,11,46), encode(3,8,82), encode(4,9,96)];
  const motion = [encode(1,2,42), encode(2,4,-55), encode(3,5,62), encode(4,3,34)];
  const presets = [
    ['Razorwire', [75,  8,  0,  0, 14,  0]],
    ['Dropout',   [ 0, 81,  0, 11,  0, 22]],
    ['Bit rot',   [ 0,  0, 85,  0,  0, 12]],
    ['Bad sync',  [ 0,  6,  0, 94,  0, 27]],
    ['Crosswire', [13,  0,  0,  0, 80,  0]],
    ['Afterglow', [ 0,  0,  0,  0,  0, 30]],
  ].map(([name, values], i) => ({
    name, values, desc: effects[i][2], id: 'synth-fx-' + (i+1), image: 'synth-fx-' + (i+1) + '.png',
  }));
  // A single Strength control scales the largest fader. Both views can
  // recognize the same preset, even after a scene recall or a level change.
  function quickMix(preset, level) {
    const peak = Math.max(...preset.values);
    return preset.values.map(value => Math.round(value * level / peak));
  }
  function matchMix(values) {
    const level = Math.max(...values);
    return level ? presets.findIndex(p => quickMix(p,level).every((v,i) => v === values[i])) : -1;
  }
  return {sources, controls, effects, targets, slots, encode, decode, normalize, damage, motion, presets, quickMix, matchMix};
})();

if (typeof module !== 'undefined') module.exports = SynthRouting;
