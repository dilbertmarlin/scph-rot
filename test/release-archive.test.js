'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkTree, checkListing, checkFiles } = require('../scripts/release-archive');

const entry = (file, mode = '100644') => mode + '\t' + file + '\0';

test('release rejects local settings, saves, build products and platform clutter anywhere', () => {
  for (const file of [
    'CONFIG.json', 'recipes.json.bak', 'user-profiles.json', 'data.json.42.tmp',
    'studio-data/x', 'my.scphrot-backup', 'backups/data', 'old.bak', 'runtime/x',
    'emulator/x', 'toolchain/x', 'dumps/x', 'SaveStates/x', 'organs/x',
    'homebrew/a.o', 'homebrew/a.elf', 'scripts/Picker.exe', 'node_modules/x',
    'dist/x', 'debug.log', '.DS_Store', 'Thumbs.db',
  ]) assert.throws(() => checkTree(entry('nested/' + file)), /Excluded/, file);
});

test('release rejects game media, memory cards, BIOS, emulator and SDK files', () => {
  for (const file of [
    'disc.CUE', 'track.bin', 'game.iso', 'disc.chd', 'game.pbp', 'track.img', 'track.mdf',
    'bios/firmware', 'SCPH1001.ROM', 'saves/x', 'slot.sstate', 'game.sav', 'ram.dump',
    'card.MCD', 'game.mcr', 'memory-cards/card', 'scph-rot-all-games-1states.SCPHROT-pack',
    'pcsx-redux.exe', 'DuckStation/data',
    'node.exe', 'PSn00bSDK-0.24-win32/include/a.h', 'sdk/x', 'mipsel-none-elf-gcc.exe',
  ]) assert.throws(() => checkTree(entry('nested/' + file)), /Excluded/, file);
});

test('release rejects unsafe Windows paths, links, submodules and case collisions', () => {
  for (const file of ['../x', '/abs', 'a//b', './x', 'C:/x', 'a\\b', 'x:stream',
    'x\ny', 'x\ty', 'x.', 'x ', 'NUL.txt', 'dir/COM1', '.git/config']) {
    assert.throws(() => checkTree(entry(file)), /Unsafe/, file);
  }
  for (const mode of ['120000', '160000']) {
    assert.throws(() => checkTree(entry('link', mode)), /Unsafe Git mode/);
  }
  assert.throws(() => checkTree(entry('a') + entry('A')), /collision/);
  assert.throws(() => checkTree(entry('docs', '040000') + entry('DOCS', '040000')), /collision/);
});

test('ZIP listing must match the validated tree under one versioned directory', () => {
  const entries = checkTree(entry('lua', '040000') + entry('lua/bridge.lua') +
    entry('launch.sh', '100755') + entry('backup.js') + entry('emulator-process.js'));
  const prefix = 'scph-rot-1.2.3/';
  const listing = [prefix, ...[...entries].map(file => prefix + file)].join('\r\n') + '\r\n';
  checkListing(entries, prefix, listing);
  for (const extra of ['../x', 'other/file', prefix + 'launch.sh', prefix + '../x']) {
    assert.throws(() => checkListing(entries, prefix, listing + extra), /Unexpected/);
  }
  assert.throws(() => checkListing(entries, prefix, listing.split('\r\n')[0]), /Missing/);
});

test('release requires non-empty programs, launchers, guide sources and illustrations', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = new Set([
    'package.json', 'README.md', 'server.js', 'SCPH-ROT.exe', 'launch.bat', 'launch.sh',
    'scripts/launch.js', 'scripts/desktop-host.js', 'scripts/setup-emulator.ps1',
    'homebrew/scene3d.exe', 'homebrew/synth.exe', 'lua/glitch_bridge.lua',
    'Guide.html', 'docs/guide.css', 'docs/Home.md', 'docs/scph-rot-demo.gif',
    'test/guide.test.js', 'test/desktop.test.js', 'docs/Setup.md', 'docs/screenshots/a.jpg', 'public/synth-1.png',
    'docs/screenshots/example.gif', 'docs/clips/example.mp4',
  ]);
  const program = Buffer.alloc(4096);
  program.write('PS-X EXE');
  program.writeUInt32LE(2048, 0x1c);
  function contents(file) {
    if (file.startsWith('homebrew/')) return program;
    if (file === 'Guide.html') return '<video controls poster="docs/screenshots/example.gif" src="docs/clips/example.mp4"></video>';
    return 'example';
  }
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents(file));
  }
  checkFiles(root, files);
  for (const missing of ['docs/screenshots/example.gif', 'docs/clips/example.mp4']) {
    const incomplete = new Set(files);
    incomplete.delete(missing);
    assert.throws(() => checkFiles(root, incomplete), /Guide media missing from ZIP/, missing);
  }
  for (const file of files) {
    fs.truncateSync(path.join(root, file));
    assert.throws(() => checkFiles(root, files), /Missing or empty/, file);
    fs.writeFileSync(path.join(root, file), contents(file));
  }
  const synth = path.join(root, 'homebrew/synth.exe');
  for (const bad of ['placeholder', program.subarray(0, 3000), Buffer.alloc(4096)]) {
    fs.writeFileSync(synth, bad);
    assert.throws(() => checkFiles(root, files), /Invalid PS1 program/);
  }
  fs.writeFileSync(synth, program);
  fs.unlinkSync(path.join(root, 'launch.sh'));
  assert.throws(() => checkFiles(root, files), /launch.sh/);
});
