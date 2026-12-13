'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { games, current, change } = require('../public/quick-effects');
const { normalizeRack } = require('../rack');

test('every quick effect round-trips through both game and cabin racks', () => {
  assert.equal(new Set(games.map(e => e.fx)).size, 6);
  for (const {fx,name} of games) {
    for (const profile of ['generic','scene3d']) {
      for (const strength of [1,100]) {
        const {modules} = normalizeRack({modules:change([],fx,strength)}, profile);
        assert.equal(modules.length,1);
        const m = current(modules);
        assert.equal(m.kind,'gpu');
        assert.equal(m.fx,fx);
        assert.equal(m.strength,strength);
        assert.equal(m.label,'Quick: ' + name);
        assert.equal(m.enabled,true);
      }
    }
  }
});

test('changing or clearing a quick effect keeps the advanced rack and Undo snapshot intact', () => {
  const advanced = [
    {id:1,kind:'gpu',fx:'vortex',label:'Custom twist'},
    {id:2,kind:'gpu',fx:'shatter',label:'Quick: Twist'},
    {id:3,kind:'spu',fx:'reverb_cavern',label:'Quick: Twist'},
  ];
  assert.equal(current(advanced),undefined);
  assert.equal(change(advanced,''),advanced);
  const one = change(advanced,'vortex',42);
  const prior = structuredClone(one);
  const two = change(one,'shatter',73);
  assert.deepEqual(one,prior);
  assert.equal(current(two).strength,73);
  assert.equal(two.length, advanced.length + 1);
  assert.deepEqual(change(two,''),advanced);
  // Stacking a saved recipe can introduce a second quick module.
  const stacked = [...one, current(two)];
  assert.deepEqual(change(stacked,'vortex',42),one);
  assert.deepEqual(change(stacked,''),advanced);
});

test('amount edits preserve advanced options and do not reorder modules or duplicate Undo', () => {
  const [quick] = change([], 'hsync_poly', 36);
  Object.assign(quick,{id:7, speed:17, spread:29, skipHud:true});
  const other = {kind:'gpu', fx:'shatter', label:'Shatter'};
  const before = [quick,other];
  assert.equal(change(before,quick.fx,36),before);
  assert.deepEqual(change(before,quick.fx,81),[{...quick,strength:81},other]);
  assert.equal(quick.strength,36);
  assert.deepEqual(change([{...quick,enabled:false},other],quick.fx,36),before);
});
