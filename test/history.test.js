'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { auditionFrames, historyLabel, synthVariationControls } = require('../public/history');
const { controls } = require('../public/synth-routing');
const { vary } = require('../public/studio-core');

function preview(actions) {
  return {
    items: ['A', 'B', 'C'],
    valid: () => true,
    cancelled: () => false,
    save: async () => actions.push('save'),
    load: async () => actions.push('load'),
    release: async () => actions.push('release'),
    play: async item => actions.push('play ' + item),
    frame: async i => actions.push('frame ' + i),
    finish: async () => actions.push('finish'),
  };
}

test('Evolution captures real frames and starts each variation from the same PS1 state', async () => {
  const actions = [];
  assert.equal(await auditionFrames(preview(actions)), 3);
  assert.deepEqual(actions, ['save', 'play A', 'frame 0', 'load', 'play B', 'frame 1',
    'load', 'play C', 'frame 2', 'load', 'finish', 'release']);
});

test('render cancellation and stream errors still return controls and release the temporary save', async () => {
  const actions = [];
  assert.equal(await auditionFrames({ ...preview(actions), cancelled: () => actions.includes('play B') }), 1);
  assert.deepEqual(actions.slice(-4), ['play B', 'load', 'finish', 'release']);
  actions.length = 0;
  await assert.rejects(auditionFrames({ ...preview(actions), frame: async () => { throw Error('stalled'); } }), /stalled/);
  assert.deepEqual(actions, ['save', 'play A', 'load', 'finish', 'release']);
  actions.length = 0;
  await assert.rejects(auditionFrames({ ...preview(actions), save: async () => { throw Error('busy'); } }), /busy/);
  assert.deepEqual(actions, []);
});

test('a replaced session cannot receive old previews or a late settings restore', async () => {
  const actions = [];
  assert.equal(await auditionFrames({ ...preview(actions), valid: () => !actions.includes('play A') }), 0);
  assert.deepEqual(actions, ['save', 'play A', 'release']);
  actions.length = 0;
  assert.equal(await auditionFrames({ ...preview(actions), valid: () => !actions.includes('load') }), 1);
  assert.deepEqual(actions, ['save', 'play A', 'frame 0', 'load', 'release']);
});

test('history labels discrete edits and avoids recording reads, restores and streaming controls', () => {
  assert.equal(historyLabel('/api/preset/run', {}, { preset:{ name:'Torn sky' } }), 'Torn sky');
  assert.equal(historyLabel('/api/synth', {}, {}, 'Orbit'), 'Orbit');
  const label = historyLabel('/api/synth', {}, {}, captured => 'Pattern ' + captured.synthMode);
  assert.equal(label({ synthMode:9 }), 'Pattern 9');
  assert.equal(historyLabel('/api/ram/blast'), 'RAM mutation');
  assert.equal(historyLabel('/api/vram/glitch'), 'Video memory');
  assert.equal(historyLabel('/api/surfaces/edit'), 'Surface edit');
  assert.equal(historyLabel('/api/surfaces/bend'), 'Surface bend');
  for (const path of ['/api/history','/api/status','/api/surfaces/restore','/api/rack/controls','/api/rewind']) {
    assert.equal(historyLabel(path), '');
  }
});

test('Evolution varies visible secondary synth and feedback parameters within locks and ranges', () => {
  const synthLab = Object.fromEntries(controls.map(([key,,,initial]) => [key,initial]));
  const original = { values:{vsTrails:0}, synthLab };
  assert.deepEqual(synthVariationControls(original, controls), []);
  synthLab.layer = 4;
  original.values.vsTrails = 45;
  const params = synthVariationControls(original, controls).filter(p => p.path[1] !== 'opacity');
  const children = vary(original, params, 1994, 32);
  assert.ok(new Set(children.map(c => c.synthLab.layerHue)).size >= 6);
  for (const c of children) {
    assert.equal(c.synthLab.layer, 4);
    assert.equal(c.synthLab.opacity, synthLab.opacity);
    for (const [key,lo,hi] of controls) assert.ok(c.synthLab[key] >= lo && c.synthLab[key] <= hi);
    for (const key of ['layerSpeed','layerWarp','zoom','rotate']) assert.notEqual(c.synthLab[key], synthLab[key]);
  }
});
