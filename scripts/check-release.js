'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkTree, checkListing, checkFiles } = require('./release-archive');

const filename = 'scph-rot-windows.zip';
const windows = process.platform === 'win32';
const output = (command, args) => execFileSync(command, args, { encoding: 'utf8' });

function verify(temp, wiki) {
  const revision = output('git', ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  const { version } = JSON.parse(output('git', ['show', revision + ':package.json']));
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version');
  const prefix = 'scph-rot-' + version + '/';
  const entries = checkTree(output('git', ['ls-tree', '-rtz', '--format=%(objectmode)%x09%(path)', revision]));
  const zip = path.join(temp, filename);
  console.log('Checking ' + prefix + ' at ' + revision);
  execFileSync('git', ['archive', '--format=zip', '--prefix=' + prefix, '--output=' + zip, revision]);
  const listing = windows ? output('tar.exe', ['-tf', zip]) : output('unzip', ['-Z1', zip]);
  checkListing(entries, prefix, listing);
  if (windows) execFileSync('tar.exe', ['-xf', zip, '-C', temp]);
  else execFileSync('unzip', ['-q', zip, '-d', temp]);

  const cwd = path.join(temp, prefix);
  checkFiles(cwd, entries);
  // Invoke npm's JS entry point directly so Windows needs no shell or path quoting.
  const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
    { cwd, stdio: 'inherit' });
  if (!wiki) {
    // Generate the comparison Wiki separately. Building in the extraction
    // would silently repair a stale README or offline guide before checking it.
    const reference = path.join(temp, 'reference');
    fs.cpSync(cwd, reference, { recursive: true });
    execFileSync('pwsh', ['-NoProfile', '-File', 'scripts/build-guide.ps1'], { cwd: reference, stdio: 'inherit' });
    wiki = path.join(reference, 'dist', 'wiki');
  }
  npm('run', 'docs:check', '--', '-WikiPath', wiki);
  npm('test');

  const hash = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  fs.mkdirSync('dist', { recursive: true });
  if (!fs.lstatSync('dist').isDirectory()) throw new Error('Expected a local dist directory');
  // Stage on the destination volume so even a failed copy preserves the previous ZIP.
  const stage = fs.mkdtempSync(path.join('dist', 'release-'));
  const destination = path.join('dist', filename);
  try {
    const staged = path.join(stage, filename);
    fs.copyFileSync(zip, staged);
    fs.renameSync(staged, destination);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  console.log(destination + ' at ' + revision + '\nSHA-256: ' + hash);
}

function main(args) {
  if (args.length && (args.length !== 2 || args[0] !== '--wiki' || !args[1])) {
    throw new Error('Usage: npm run release:check [-- --wiki <path>]');
  }
  const wiki = args.length ? path.resolve(args[1]) : null;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'scph-rot-release-'));
  try {
    verify(temp, wiki);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error('Release check failed: ' + error.message);
  process.exitCode = 1;
}
