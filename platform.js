'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

function executable(filename) {
  try {
    fs.accessSync(filename,fs.constants.X_OK);
    return fs.statSync(filename).isFile();
  } catch { return false; }
}

// Recheck at launch. Installing Redux after opening the studio should work
// without losing the open library or requiring a server restart.
function findEmulator(root, {platform=process.platform, env=process.env, home=os.homedir(), canRun=executable} = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const override = env.PCSX_REDUX;
  if (override) {
    const file = paths.resolve(root,override);
    if (canRun(file)) return file;
    throw new Error('PCSX_REDUX does not point to an executable file: ' + file);
  }
  const local = paths.join(root,'emulator');
  if (platform === 'win32') {
    const file = paths.join(local,'pcsx-redux.exe');
    if (canRun(file)) return file;
    throw new Error('PCSX-Redux not found at ' + file + '. Run launch.bat to set it up.');
  }
  const candidates = [];
  if (platform === 'darwin') {
    for (const dir of [local,paths.join(home,'Applications'),'/Applications']) {
      candidates.push(paths.join(dir,'PCSX-Redux.app/Contents/MacOS/PCSX-Redux'));
    }
  }
  candidates.push(paths.join(local,'pcsx-redux'));
  if (platform !== 'darwin') candidates.push(paths.join(local,'pcsx-redux.AppImage'));
  for (const dir of (env.PATH || '').split(paths.delimiter)) {
    if (paths.isAbsolute(dir)) candidates.push(paths.join(dir,'pcsx-redux'));
  }
  const found = candidates.find(canRun);
  if (!found && platform === 'darwin') {
    throw new Error('Install PCSX-Redux.app in Applications or set PCSX_REDUX to the executable inside the app.');
  }
  if (!found) throw new Error('Install pcsx-redux on PATH, put an executable pcsx-redux or pcsx-redux.AppImage in emulator/, or set PCSX_REDUX to its full path. Check execute permission.');
  return found;
}

function pcsxStatesRoot({platform=process.platform, env=process.env, home=os.homedir()} = {}) {
  if (platform === 'win32') {
    return path.win32.join(env.APPDATA || path.win32.join(home,'AppData','Roaming'),'pcsx-redux');
  }
  if (env.PCSX_REDUX_STATES) return path.posix.resolve(env.PCSX_REDUX_STATES);
  if (platform === 'darwin') return path.posix.join(home,'Library','Application Support','pcsx-redux');
  const config = path.posix.isAbsolute(env.XDG_CONFIG_HOME || '') ? env.XDG_CONFIG_HOME : path.posix.join(home,'.config');
  return path.posix.join(config,'pcsx-redux');
}

function studioDataRoot(root) {
  if (process.platform !== 'linux') return root;
  try {
    fs.accessSync(root,fs.constants.W_OK | fs.constants.X_OK);
    return root;
  } catch {
    const data = process.env.XDG_DATA_HOME;
    return path.join(path.isAbsolute(data || '') ? data : path.join(os.homedir(),'.local','share'),'scph-rot');
  }
}

// Redux otherwise derives its persistent directory from HOME. Keep its
// config and state paths in sync with the studio, including under XDG.
function emulatorLocation(root, options = {}) {
  const exe = findEmulator(root,options);
  if ((options.platform || process.platform) === 'win32') {
    return {exe,cwd:path.win32.dirname(exe),args:[]};
  }
  const cwd = pcsxStatesRoot(options);
  try {
    const disk = options.disk || fs;
    disk.mkdirSync(cwd,{recursive:true});
    disk.accessSync(cwd,fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    throw new Error('Cannot write PCSX-Redux settings in ' + cwd + '. Set PCSX_REDUX_STATES to a writable directory.');
  }
  return {exe,cwd,args:['-portable',cwd]};
}

const macPickerScript = `
on run argv
  try
    set startFolder to (POSIX file (item 2 of argv)) as alias
  on error
    set startFolder to path to home folder
  end try
  try
    if item 1 of argv is "folder" then
      set picked to choose folder with prompt "Select PS1 games folder" default location startFolder
    else
      set picked to choose file with prompt "Select PS1 BIOS file" default location startFolder
    end if
    return POSIX path of picked
  on error number -128
    return ""
  end try
end run`;

async function macPicker(mode, start, {home=os.homedir(), invoke=run, disk=fs} = {}) {
  const dir = path.posix.resolve(home,String(start || ''));
  let initial = home;
  try {
    if (disk.statSync(dir).isDirectory()) initial = dir;
  } catch { /* The previous folder may no longer be mounted. */ }
  try {
    const {stdout} = await invoke('/usr/bin/osascript',['-e',macPickerScript,mode,initial],{encoding:'utf8'});
    return stdout.replace(/\n$/,'');
  } catch {
    throw new Error('Could not open the macOS picker. Type the path into the ' +
      (mode === 'folder' ? 'games folder field and choose Rescan.' : 'BIOS field.'));
  }
}

async function linuxPicker(mode, start, {home=os.homedir(), env=process.env, invoke=run} = {}) {
  const folder = mode === 'folder';
  const title = folder ? 'Select PS1 games folder' : 'Select PS1 BIOS file';
  const dir = path.posix.resolve(home,String(start || ''));
  const zenity = ['--file-selection','--title=' + title,'--filename=' + path.posix.join(dir,'/')];
  if (folder) zenity.push('--directory');
  const kdialog = ['--title',title,folder ? '--getexistingdirectory' : '--getopenfilename',dir];
  const commands = [['zenity',zenity],['kdialog',kdialog]];
  if (env.XDG_CURRENT_DESKTOP?.toLowerCase().includes('kde')) commands.reverse();
  for (const [tool,args] of commands) {
    try {
      const {stdout} = await invoke(tool,args,{encoding:'utf8'});
      return stdout.replace(/\r?\n$/,'');
    } catch (error) {
      if (error.code === 1 && !error.stderr?.trim()) return '';
      if (error.code !== 'ENOENT' && error.code !== 1) break;
    }
  }
  throw new Error('Could not open a desktop picker. Install zenity or kdialog, or type the path into the ' +
    (folder ? 'games folder field and choose Rescan.' : 'BIOS field.'));
}

module.exports = {findEmulator, pcsxStatesRoot, emulatorLocation, studioDataRoot, linuxPicker, macPicker};
