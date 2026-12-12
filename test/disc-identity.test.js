'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { canonicalSerial, readBootSerial, discHash, compatibleDisc } = require('../disc-identity');
const { resolveProfile } = require('../profiles');

test('only a supported serial can turn on a game-specific profile', () => {
  for (const isoPath of ['Tomb Raider - The Last Revelation.cue','Tomb Raider.cue','Germs.bin','dead or alive 2.img']) {
    assert.equal(resolveProfile({isoPath}).id, 'generic');
    assert.equal(resolveProfile({isoPath,discSerial:'SLUS_008.85'}).id, 'generic');
  }
  assert.equal(canonicalSerial('folder/slus-00152'), '');
  for (const discSerial of ['SLUS_001.52', 'slus-00152', 'SLUS00152']) {
    assert.equal(resolveProfile({discSerial}).id, 'tomb_raider_1');
  }
});

test('CUE identity covers every track and the layout, independent of paths and titles', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'scph-rot-disc-'));
  t.after(() => fs.rm(folder,{recursive:true,force:true}));
  const file = name => path.join(folder, name);
  const cue = file('wrong name.cue');
  const data = file('data track.bin');
  const audio = file('audio.bin');
  const layout = 'FILE "data track.bin" BINARY\n TRACK 01 MODE2/2352\n INDEX 01 00:00:00\nFILE "audio.bin" BINARY\n TRACK 02 AUDIO\n INDEX 01 00:00:00';
  await fs.writeFile(data,'SLUS_008.85\0BOOT = cdrom:\\SLUS_001.52;1\r\n');
  await fs.writeFile(audio,'audio');
  await fs.writeFile(cue,layout);
  assert.equal(await readBootSerial(cue),'SLUS_001.52');
  assert.equal(await readBootSerial(data),'SLUS_001.52');
  const hash = await discHash(cue);
  await fs.rename(data,file('moved.bin'));
  await fs.writeFile(cue,layout.replace('data track','moved'));
  assert.equal(await discHash(cue),hash);
  await fs.appendFile(cue,'\n PREGAP 00:02:00\n');
  assert.notEqual(await discHash(cue),hash);
  await fs.writeFile(cue,layout.replace('data track','moved'));
  await fs.appendFile(audio,'revision');
  assert.notEqual(await discHash(cue),hash);
  await fs.writeFile(cue,'FILE "../outside.bin" BINARY');
  await assert.rejects(discHash(cue), /disc folder/);
});

test('bookmarks reject conflicting revisions, unrelated profile matches and empty paths', () => {
  const candidate = {iso:'game.iso',hash:'a'.repeat(64), serial:'SLUS_001.52'};
  const entry = {profileId:'tomb_raider_1', gameKey:'SLUS00152', discHash:candidate.hash};
  assert.equal(compatibleDisc(entry,candidate), true);
  assert.equal(compatibleDisc({...entry,discHash:'b'.repeat(64),iso:candidate.iso},candidate), false);
  assert.equal(compatibleDisc({...entry,gameKey:'SLES_000.24'},candidate), false);
  assert.equal(compatibleDisc({gameKey:entry.gameKey},candidate), true);
  assert.equal(compatibleDisc({profileId:entry.profileId},candidate), false);
  assert.equal(compatibleDisc({iso:''},{iso:''}), false);
  assert.equal(compatibleDisc({iso:candidate.iso,imported:true},candidate), false);
});
