'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { findEmulator, emulatorLocation, pcsxStatesRoot, linuxPicker, macPicker } = require('../platform');
const { focusLinuxWindow } = require('../emulator-process');
const { browserCommand } = require('../scripts/launch');

const root = '/opt/PS1 Studio';
const options = {
  platform:'linux',home:'/home/DJ',env:{PATH:'.::/bin:/usr/local/bin'},
};
const exists = files => name => files.includes(name);

test('Linux launcher is LF-only and browser opens without shell expansion', () => {
  const launcher = fs.readFileSync(path.join(__dirname,'..','launch.sh'),'utf8');
  assert.match(launcher,/^#!\/bin\/sh\n/);
  assert.doesNotMatch(launcher,/\r/);
  const url = 'http://127.0.0.1:3333';
  assert.deepEqual(browserCommand(url,'linux'),['xdg-open',[url]]);
  assert.deepEqual(browserCommand(url,'darwin'),['open',[url]]);
  assert.deepEqual(browserCommand(url,'win32'),['cmd.exe',['/d','/c','start',url]]);
});

test('Linux searches executable override, local binary, AppImage, then absolute PATH entries', () => {
  const bin = root+'/emulator/pcsx-redux';
  const image = bin+'.AppImage';
  const system = '/usr/local/bin/pcsx-redux';
  const custom = '/home/DJ/Apps/PCSX Redux.AppImage';
  const all = [bin,image,system,custom];
  for (let i=0;i<3;i++) {
    assert.equal(findEmulator(root,{...options,canRun:exists(all.slice(i))}),all[i]);
  }
  const env = {...options.env,PCSX_REDUX:custom};
  assert.equal(findEmulator(root,{...options,env,canRun:exists(all)}),custom);
  assert.throws(() => findEmulator(root,{...options,env,canRun:exists([bin])}),/PCSX_REDUX/);
  assert.throws(() => findEmulator(root,{...options,canRun:exists(['pcsx-redux'])}),/execute permission/);
});

test('macOS searches app bundles before bare executables and honors an explicit override', () => {
  const home = '/Users/PS1 DJ';
  const mac = {...options,platform:'darwin',home};
  const bundle = '/PCSX-Redux.app/Contents/MacOS/PCSX-Redux';
  const candidates = [root+'/emulator'+bundle,home+'/Applications'+bundle,'/Applications'+bundle,
    root+'/emulator/pcsx-redux','/usr/local/bin/pcsx-redux'];
  for (const [i,file] of candidates.entries()) {
    assert.equal(findEmulator(root,{...mac,canRun:exists(candidates.slice(i))}),file);
  }
  const custom = '/Volumes/My Apps'+bundle;
  const env = {PCSX_REDUX:custom};
  assert.equal(findEmulator(root,{...mac,env,canRun:exists([...candidates,custom])}),custom);
  assert.throws(() => findEmulator(root,{...mac,env,canRun:exists(candidates)}),/PCSX_REDUX/);
  assert.throws(() => findEmulator(root,{...mac,canRun:exists([])}),/PCSX-Redux\.app/);
  assert.throws(() => findEmulator(root,{...mac,canRun:exists(['pcsx-redux',root+'/emulator/pcsx-redux.AppImage'])}),/PCSX-Redux\.app/);
});

test('macOS uses the same portable directory for launch and state lookup', () => {
  const home = '/Users/PS1 DJ';
  const mac = {platform:'darwin',home,env:{},canRun:()=>true};
  const exe = root+'/emulator/PCSX-Redux.app/Contents/MacOS/PCSX-Redux';
  const cwd = home+'/Library/Application Support/pcsx-redux';
  const disk = {mkdirSync() {},accessSync() {}};
  assert.equal(pcsxStatesRoot(mac),cwd);
  assert.deepEqual(emulatorLocation(root,{...mac,disk}),{exe,cwd,args:['-portable',cwd]});
  const override = '/Volumes/DJ "東京"/Redux States';
  mac.env.PCSX_REDUX_STATES = override;
  assert.equal(pcsxStatesRoot(mac),override);
  assert.deepEqual(emulatorLocation(root,{...mac,disk}),{exe,cwd:override,args:['-portable',override]});
});

test('macOS uses one static picker script and passes paths as individual arguments', async () => {
  const home = '/Users/DJ';
  const folder = home+`/東京 "Games" & DJ's $(example)`;
  const bios = folder+'/BIOS 日本語.bin';
  const calls = [];
  const disk = {statSync:dir => ({isDirectory:() => dir === folder})};
  const invoke = async (tool,args,opts) => {
    calls.push([tool,args,opts]);
    return {stdout:args[2] === 'folder' ? folder+'/\n' : bios+'\n'};
  };
  const mac = {home,disk,invoke};
  assert.equal(await macPicker('folder',folder,mac),folder+'/');
  assert.equal(await macPicker('bios',bios,mac),bios);
  const script = calls[0][1][1];
  assert.ok(!script.includes(home));
  assert.match(script,/choose folder/);
  assert.match(script,/choose file/);
  assert.match(script,/on error number -128\s+return ""/);
  assert.deepEqual(calls,[
    ['/usr/bin/osascript',['-e',script,'folder',folder],{encoding:'utf8'}],
    ['/usr/bin/osascript',['-e',script,'bios',home],{encoding:'utf8'}],
  ]);
});

test('macOS falls back from stale folders and distinguishes cancel from picker failure', async () => {
  const home = '/Users/DJ';
  const disk = {statSync() { throw new Error('unmounted'); }};
  const starts = [];
  const invoke = async (tool,args) => {
    starts.push(args[3]);
    return {stdout:'\n'};
  };
  assert.equal(await macPicker('folder','/Volumes/Old Disk',{home,disk,invoke}),'');
  assert.equal(await macPicker('bios','',{home,disk,invoke}),'');
  assert.deepEqual(starts,[home,home]);
  const failure = () => { throw Object.assign(new Error('failed'),{code:1}); };
  await assert.rejects(macPicker('bios','',{home,disk,invoke:failure}),/BIOS field/);
  await assert.rejects(macPicker('folder','',{home,disk,invoke:failure}),/games folder field/);
});

test('Redux and the host use the same writable Linux state directory for XDG and explicit overrides', () => {
  assert.equal(pcsxStatesRoot(options),'/home/DJ/.config/pcsx-redux');
  assert.equal(pcsxStatesRoot({...options,env:{XDG_CONFIG_HOME:'relative'}}),'/home/DJ/.config/pcsx-redux');
  const env = {XDG_CONFIG_HOME:'/home/DJ/Other Config'};
  assert.equal(pcsxStatesRoot({...options,env}),'/home/DJ/Other Config/pcsx-redux');
  const cwd = '/media/USB/PCSX state';
  env.PCSX_REDUX_STATES=cwd;
  const calls = [];
  const disk = { mkdirSync:(p,args)=>calls.push([p,args]), accessSync:p=>calls.push(p) };
  const params = {...options,env,canRun:()=>true,disk};
  assert.deepEqual(emulatorLocation(root,params),{
    exe:root+'/emulator/pcsx-redux',cwd,args:['-portable',cwd],
  });
  assert.deepEqual(calls,[[cwd,{recursive:true}],cwd]);
  disk.accessSync = () => { throw new Error('Read only'); };
  assert.throws(()=>emulatorLocation(root,params),/writable directory/);
});

test('Windows keeps its existing bundled executable, working directory and roaming states', () => {
  const options = {platform:'win32',env:{APPDATA:'C:\\Users\\DJ\\AppData\\Roaming'},canRun:()=>true};
  assert.deepEqual(emulatorLocation('C:\\Program Files\\PS1',options),{
    exe:'C:\\Program Files\\PS1\\emulator\\pcsx-redux.exe',cwd:'C:\\Program Files\\PS1\\emulator',args:[],
  });
  assert.equal(pcsxStatesRoot(options),'C:\\Users\\DJ\\AppData\\Roaming\\pcsx-redux');
});

test('Linux pickers preserve the path as one argument, fall back on missing tools and honor cancel', async () => {
  const folder = '/home/DJ/PS1 $(example) & friends';
  const calls = [];
  const missing = () => { throw Object.assign(new Error('missing'),{code:'ENOENT'}); };
  const invoke = async (tool,args) => {
    calls.push([tool,args]);
    if (tool==='zenity') missing();
    return {stdout:folder+'\n'};
  };
  assert.equal(await linuxPicker('folder',folder,{...options,invoke}),folder);
  assert.deepEqual(calls[0],['zenity',['--file-selection','--title=Select PS1 games folder','--filename='+folder+'/','--directory']]);
  assert.deepEqual(calls[1],['kdialog',['--title','Select PS1 games folder','--getexistingdirectory',folder]]);
  await assert.rejects(linuxPicker('bios','',{...options,invoke:missing}),/BIOS field/);
  let count = 0;
  const cancel = async (tool,args) => {
    count++;
    assert.equal(tool,'kdialog');
    assert.ok(args.includes('--getopenfilename'));
    throw Object.assign(new Error('cancelled'),{code:1});
  };
  assert.equal(await linuxPicker('bios','',{...options,env:{XDG_CURRENT_DESKTOP:'KDE'},invoke:cancel}),'');
  assert.equal(count,1);
});

test('X11 focus selects only a window belonging to the tracked live process', async () => {
  const calls = [];
  const child = {pid:123,exitCode:null,signalCode:null,killed:false};
  const invoke = async (tool,args) => {
    calls.push([tool,...args]);
    return {stdout:'0x001 0 500 host PCSX-Redux\n0x013 1 123 host PS1\n'};
  };
  assert.equal(await focusLinuxWindow(child,invoke),true);
  assert.deepEqual(calls,[['wmctrl','-lp'],['wmctrl','-ia','0x013']]);
  assert.equal(await focusLinuxWindow({...child,pid:888},invoke),false);
  assert.equal(await focusLinuxWindow({...child,killed:true},assert.fail),false);
});
