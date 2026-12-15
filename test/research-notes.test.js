'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { profileResearch } = require('../profiles');
const { build } = require('../public/research-notes');

test('research notes distinguish the documented disc from an untested edition and generic controls', () => {
  const notes = (id, serial) => build({ research: profileResearch(id, serial) });
  const mapped = notes('tomb_raider_1', 'slus-00152');
  assert.equal(mapped.label, 'Research disc');
  assert.match(mapped.text, /Tomb Raider .*\nDisc serial: SLUS_001\.52/);
  const alternate = notes('dead_or_alive', 'SLES_012.59');
  assert.equal(alternate.label, 'Needs testing');
  assert.match(alternate.text, /Dead or Alive/);
  assert.equal(notes('generic', 'SLUS_008.85').label, 'Generic controls');
  assert.equal(notes('generic', '').label, 'Unknown disc');
  const builtin = notes('scene3d', 'SLUS_001.52');
  assert.equal(builtin.label, 'Built-in');
  assert.doesNotMatch(builtin.text, /SLUS/);
});

test('only approved metadata and coordinates reach the prompt, including at memory boundaries', () => {
  const secret = 'PRIVATE';
  const { text } = build({
    research: { ...profileResearch('generic', ''), gameKey: secret, title: secret },
    studioVersion: '3.3.0', display: { dispW: 320, dispH: 240, tpages: [secret] },
    ram: { start: 0, end: 0x1fffff, name: secret, bytes: [secret] },
    vram: { x: 1023, y: 511, width: 1, height: 1, name: secret, pixels: [secret] },
  });
  assert.doesNotMatch(text, /PRIVATE/);
  assert.match(text, /SCPH-ROT 3\.3\.0/);
  assert.match(text, /Disc serial: Unknown/);
  assert.match(text, /320 × 240/);
  assert.match(text, /0x000000 to 0x1FFFFF/);
  assert.match(text, /x=1023, y=511, width=1, height=1/);
  assert.match(text, /read-only/);
  assert.match(text, /game_profile\.md/);
});

test('malformed or omitted fields do not produce misleading research data', () => {
  const notes = build({ research: { serial: 'PRIVATE.bin', coverage: 'mapped', title: 'PRIVATE' },
    studioVersion: 'PRIVATE', display: { dispW: 'PRIVATE', dispH: 240 } });
  assert.doesNotMatch(notes.text, /PRIVATE|VRAM rectangle|RAM range/);
  assert.match(notes.text, /Display: Unknown/);
  assert.throws(() => build({ ram: { start: 5, end: 1 } }), /RAM/);
  assert.throws(() => build({ ram: { start: 0, end: 0x200000 } }), /RAM/);
  assert.throws(() => build({ vram: { x: 1, y: 0, width: 1024, height: 5 } }), /VRAM/);
});
