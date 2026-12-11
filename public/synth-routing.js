'use strict';

// Route IDs are shared with the PS1 patch decoder. Zero disconnects a slot.
// Depth is stored with a bias of 100 so the control line stays unsigned.
const SynthRouting = (() => {
  const sources = ['Bass', 'Mid', 'High', 'Beat'];
  const effects = [
    ['tear', 'Vertex tear', 'Stretch vertices into spikes.'],
    ['drop', 'Packet loss', 'Drop pieces of the GPU drawing list.'],
    ['crush', 'Color rot', 'Corrupt color bits in the shaded geometry.'],
    ['slip', 'Scan slip', 'Cut horizontal strips from the previous frame.'],
    ['splice', 'Splice', 'Swap endpoints and scramble the drawing order.'],
    ['echo', 'RGB echo', 'Split the previous frame into displaced color channels.'],
  ];
  const targets = ['Speed', 'Warp', 'Symmetry', 'Hue', 'Trails', ...effects.map(e => e[1])];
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
  return {sources, effects, targets, slots, encode, decode, normalize, damage, motion, presets};
})();

if (typeof module !== 'undefined') module.exports = SynthRouting;
