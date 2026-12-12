'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {sources, targets, slots, effects, encode, decode, normalize, damage, motion, presets} = require('../public/synth-routing');
const {diff, applyDelta, morph} = require('../public/studio-core');
const {createSynthBridge} = require('../synth-bridge');

test('each frequency can address every picture and corruption control in either direction', () => {
  const bridge = createSynthBridge({isActive: () => true, sendControlToLua() {}});
  assert.equal(sources.length, 4);
  assert.equal(targets.length, 11);
  assert.equal(slots.length, 8);
  assert.deepEqual(effects.map(([key]) => key), ['tear','drop','crush','slip','splice','echo']);
  for (let source = 1; source <= sources.length; source++) {
    for (let target = 1; target <= targets.length; target++) {
      for (const depth of [-100, -1, 0, 1, 100]) {
        const code = encode(source,target,depth);
        assert.deepEqual(decode(code), {source,target,depth});
        const wire = ['SYN',6,10,20,5,99,50,0,...presets[0].values,...normalize([code])].join(' ');
        assert.equal(bridge.forwardControl(wire),wire);
      }
    }
  }
});

test('unused slots stay disconnected and malformed routes cannot redirect a control', () => {
  assert.deepEqual(normalize(), Array(8).fill(0));
  assert.deepEqual(normalize([100999, 101201, -1, 511000, 411200.1, '411200', 112000, 411200, 101000]),
    [0,0,0,0,0,0,0,411200]);
  assert.deepEqual(damage.map(code => targets[decode(code).target-1]), ['Vertex tear','RGB echo','Color rot','Scan slip']);
  assert.ok(motion.every(code => decode(code).target <= 5));
});

test('timeline and A/B restore route assignments without interpolating packed addresses', () => {
  const a = {synthMode:3, values:{vsTear:10}, rack:{modules:[]}, synthRoutes:normalize(damage)};
  const b = {...a, synthMode:6, values:{vsTear:90}, synthRoutes:normalize(motion)};
  const mid = morph(a,b,0.5);
  assert.equal(mid.values.vsTear,50);
  assert.deepEqual(mid.synthRoutes,b.synthRoutes);
  assert.deepEqual(morph(a,b,0.49).synthRoutes,a.synthRoutes);
  const event = JSON.parse(JSON.stringify(diff(a,b)));
  assert.deepEqual(applyDelta(structuredClone(a),event),b);
});
