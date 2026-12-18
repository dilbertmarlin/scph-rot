'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { canonicalSerial, readBootSerial, discHash, compatibleDisc } = require('../disc-identity');
const { PROFILES, resolveProfile, profileResearch } = require('../profiles');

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

test('Tomb Raider restricts the eight researched rolls to the US disc without hiding shared effects', () => {
  const us = resolveProfile({discSerial:'slus-00152'});
  const rolls = us.presets.filter(p => p.discSerial);
  assert.deepEqual(rolls.map(p => p.id), [
    'tr1_fold', 'tr1_shear', 'tr1_flicker', 'tr1_lara_splay', 'tr1_lara_coil',
    'tr1_prop_spines', 'tr1_scratch', 'tr1_chime',
  ]);
  assert.ok(rolls.every(p => p.action.variable && p.discSerial === 'SLUS_001.52'));
  for (const discSerial of ['SLES_000.24', 'SLPS_006.17']) {
    const other = resolveProfile({discSerial});
    assert.equal(other.id, us.id);
    assert.deepEqual(other.presets, us.presets.filter(p => !p.discSerial));
    assert.ok(other.presets.some(p => p.id === 'tr1_rooms_bitrot'));
    assert.ok(other.presets.some(p => p.id === 'spu_glitch_splice'));
  }
  assert.equal(resolveProfile({discSerial:'SLUS_001.52'}).presets.length, us.presets.length);
});

test('Dead or Alive reserves the new fighter, stage and sound methods for the US edition', () => {
  const us = resolveProfile({discSerial:'slus-00606'});
  const rolls = us.presets.filter(p => p.discSerial);
  assert.deepEqual(rolls.map(p => p.id), [
    'doa_p1_fan', 'doa_p2_fan', 'doa_p1_knot', 'doa_p2_knot', 'doa_crossover',
    'doa_crosswire', 'doa_rift', 'doa_exchange', 'doa_ring',
  ]);
  assert.ok(rolls.every(p => p.action.variable && p.discSerial === 'SLUS_006.06'));
  for (const discSerial of ['SLPS_012.89','SLES_012.59']) {
    const other = resolveProfile({discSerial});
    assert.equal(other.id, us.id);
    assert.deepEqual(other.presets, us.presets.filter(p => !p.discSerial));
    assert.ok(other.presets.some(p => p.id === 'doa_fighters_bitrot'));
    assert.ok(other.presets.some(p => p.id === 'spu_glitch_splice'));
  }
});

test('research metadata uses canonical disc serials and only names matching profiles', () => {
  assert.deepEqual(profileResearch('tomb_raider_1', 'slus-00152'),
    { serial: 'SLUS_001.52', title: 'Tomb Raider (PS1)', coverage: 'mapped' });
  assert.deepEqual(profileResearch('dead_or_alive', 'SLES01259'),
    { serial: 'SLES_012.59', title: 'Dead or Alive (PS1)', coverage: 'recognized' });
  assert.deepEqual(profileResearch('generic', 'slus-00885'),
    { serial: 'SLUS_008.85', title: '', coverage: 'generic' });
  assert.deepEqual(profileResearch('dead_or_alive', 'SLUS_001.52'),
    { serial: 'SLUS_001.52', title: '', coverage: 'generic' });
  for (const serial of [undefined, '', 'private/SLUS_001.52', 'Tomb Raider.cue', 'ps1_bios']) {
    assert.deepEqual(profileResearch('tomb_raider_1', serial),
      { serial: '', title: '', coverage: 'unknown' });
  }
  for (const id of ['scene3d', 'synth']) {
    assert.deepEqual(profileResearch(id, 'SLUS_001.52'),
      { serial: '', title: PROFILES[id].name, coverage: 'builtin' });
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

// Synthetic ISO directory with padding before SYSTEM.CNF and a misleading
// boot string outside the file. Keep raw and cooked fixtures independent of
// any real disc or emulator.
function bootImage(stride, header, index = 0, configBlock = 25) {
  const bytes = Buffer.alloc((index + configBlock + 1) * stride);
  function sector(n) {
    const start = (n + index) * stride + header;
    return bytes.subarray(start, start + 2048);
  }
  function record(dest, name, block, size, flags) {
    dest[0] = (33 + name.length + 1) & ~1;
    dest.writeUInt32LE(block, 2);
    dest.writeUInt32LE(size, 10);
    dest[25] = flags;
    dest[32] = name.length;
    dest.write(name, 33);
  }
  sector(3).write('BOOT = cdrom:\\SLUS_001.52;1\r\n');
  const volume = sector(16);
  volume.write('\x01CD001\x01');
  volume.writeUInt32LE(configBlock + 1, 80);
  volume.writeUInt16LE(2048, 128);
  record(volume.subarray(156), '\0', 21, 4096, 2);
  record(sector(21), '\0', 21, 4096, 2);
  const entry = sector(22);
  const config = 'BOOT = cdrom:\\SLUS_006.06;1\r\n';
  record(entry, 'system.cnf;1', configBlock, config.length, 0);
  sector(configBlock).write(config);
  return { bytes, entry, volume };
}

test('ISO root lookup follows a late SYSTEM.CNF and ignores unrelated boot strings', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'scph-rot-iso-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'disc.bin');
  for (const [stride, header] of [[2352, 24], [2352, 16], [2048, 0], [2336, 8]]) {
    const { bytes } = bootImage(stride, header, 0, 1100);
    await fs.writeFile(file, bytes);
    assert.equal(await readBootSerial(file), 'SLUS_006.06');
  }
});

test('CUE boot lookup reads the data file from INDEX 01 and skips audio', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'scph-rot-cue-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const cue = path.join(folder, 'disc.cue');
  const audio = 'FILE "audio.bin" BINARY\n TRACK 01 AUDIO\n INDEX 01 00:00:00\n';
  await fs.writeFile(path.join(folder, 'audio.bin'), 'BOOT = cdrom:\\SLUS_001.52;1');
  await fs.writeFile(cue, audio);
  assert.equal(await readBootSerial(cue), '');
  await fs.writeFile(path.join(folder, 'track.bin'), bootImage(2352, 24, 150).bytes);
  await fs.writeFile(cue, audio + 'FILE "track.bin" BINARY\n TRACK 02 MODE2/2352\n INDEX 00 00:00:00\n INDEX 01 00:02:00');
  assert.equal(await readBootSerial(cue), 'SLUS_006.06');
});

test('invalid ISO entries cannot select a profile from unrelated bytes', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'scph-rot-bad-iso-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'disc.iso');
  for (const corrupt of [
    ({ entry }) => entry.write('X', 33),
    ({ entry }) => { entry[0] = 1; },
    ({ entry }) => entry.writeUInt32LE(4, 10),
    ({ entry }) => entry.writeUInt32LE(0xffffffff, 2),
    ({ volume }) => volume.writeUInt32LE(0xffffffff, 166),
    image => { image.bytes = image.bytes.subarray(0, 25 * 2048); },
  ]) {
    const image = bootImage(2048, 0);
    corrupt(image);
    await fs.writeFile(file, image.bytes);
    assert.equal(await readBootSerial(file), '');
  }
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
