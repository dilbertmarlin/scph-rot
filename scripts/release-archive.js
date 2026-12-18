'use strict';

const fs = require('node:fs');
const path = require('node:path');

const required = [
  'package.json', 'README.md', 'server.js', 'SCPH-ROT.exe', 'launch.bat', 'launch.sh',
  'scripts/launch.js', 'scripts/desktop-host.js', 'scripts/setup-emulator.ps1',
  'homebrew/scene3d.exe', 'homebrew/synth.exe', 'lua/glitch_bridge.lua',
  'Guide.html', 'docs/guide.css', 'docs/Home.md', 'docs/scph-rot-demo.gif',
  'test/guide.test.js', 'test/desktop.test.js',
];

// Match each path component, including force-added files nested under another folder.
const excluded = [
  /^(config|recipes|user-profiles|settings)\.json($|\.)/,
  /\.json\..*\.tmp$|\.(bak|backup|scphrot-backup|log|o|elf)$|~$/,
  /^(studio-data|runtime|toolchain|organs|node_modules|dist|\.ds_store|thumbs\.db|picker\.exe)$/,
  /^(backups?|dumps?|saves?|save[-_ ]?states?|states?|bios|roms?|discs?|isos?|mem(ory)?[-_ ]?cards?)$/,
  /^(emulators?|sdk|node|node\.exe|psx\.exe)$|^(pcsx|duckstation|epsxe|node-v\d|scph[-_ ]?\d)/,
  /^(psn00bsdk|psyq|psx[-_]?sdk|mips(el)?-(none|unknown|elf)-)/,
  /\.(bin|cue|iso|img|chd|pbp|ccd|sub|mds|mdf|cso|ecm|toc|m3u|rom|bios|raw|dmp|dump|ram|vram)$/,
  /\.(scphrot-pack|sav|save|state\d*|savestate|sstate|srm|mcr|mcd|mcx|mcs|gme|vgs|vmp|psv|mem|s\d\d\d)$/,
  /\.(zip|7z|rar|gz|xz|appimage)$/,
];

function checkTree(listing) {
  const entries = new Set();
  const names = new Set();
  for (const record of listing.split('\0')) {
    if (!record) continue;
    const [mode, file] = record.split('\t');
    const directory = mode === '040000';
    if (!directory && mode !== '100644' && mode !== '100755') {
      throw new Error('Unsafe Git mode ' + mode + ' for ' + file);
    }
    if (!file || record !== mode + '\t' + file || /[\x00-\x1f\x7f<>:"\\|?*\ufffd]/.test(file)) {
      throw new Error('Unsafe release path ' + record);
    }
    const key = file.normalize('NFC').toLowerCase();
    for (const part of key.split('/')) {
      if (!part || /[. ]$|^(\.git|con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/.test(part)) {
        throw new Error('Unsafe release path ' + file);
      }
      if (excluded.some(pattern => pattern.test(part))) throw new Error('Excluded release path ' + file);
    }
    // ls-tree -t includes directories, so this also catches differently cased parents.
    if (names.has(key)) throw new Error('Case collision in release path ' + file);
    names.add(key);
    entries.add(file + (directory ? '/' : ''));
  }
  return entries;
}

function checkListing(entries, prefix, listing) {
  const expected = new Set([prefix]);
  for (const file of entries) expected.add(prefix + file);
  for (const file of listing.replace(/\r?\n$/, '').split(/\r?\n/)) {
    if (!expected.delete(file)) throw new Error('Unexpected or duplicate ZIP entry ' + file);
  }
  if (expected.size) throw new Error('Missing ZIP entry ' + expected.values().next().value);
}

function checkFiles(root, entries) {
  const assets = [...entries].filter(file => /^(docs|public)\//.test(file) && !file.endsWith('/'));
  if (!assets.some(file => file.startsWith('docs/screenshots/'))) throw new Error('Missing screenshots');
  for (const file of [...required, ...assets]) {
    const stat = fs.lstatSync(path.join(root, file), { throwIfNoEntry: false });
    if (!entries.has(file) || !stat?.isFile() || !stat.size) throw new Error('Missing or empty ' + file);
  }
  // An untracked clip or poster can work locally but be absent from git archive.
  const guide = fs.readFileSync(path.join(root, 'Guide.html'), 'utf8');
  for (const [tag] of guide.matchAll(/<(?:img|video)\b[^>]*>/g)) {
    for (const [, file] of tag.matchAll(/ (?:src|poster)="([^"]+)"/g)) {
      if (!entries.has(file)) throw new Error('Guide media missing from ZIP: ' + file);
    }
  }
  for (const file of ['homebrew/scene3d.exe', 'homebrew/synth.exe']) {
    const bytes = fs.readFileSync(path.join(root, file));
    if (bytes.length <= 2048 || bytes.toString('latin1', 0, 8) !== 'PS-X EXE' ||
        bytes.readUInt32LE(0x1c) !== bytes.length - 2048) {
      throw new Error('Invalid PS1 program ' + file);
    }
  }
}

module.exports = { checkTree, checkListing, checkFiles };
