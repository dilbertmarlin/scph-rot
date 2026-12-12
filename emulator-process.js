'use strict';

const net = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const run = promisify(execFile);

// This project's Windows launcher keeps pcsx-redux.exe alive as the parent
// of pcsx-redux.main. After a host restart, names alone cannot establish
// ownership. Match the listener, parent, installation and project Lua script.
function studioPair({ processes, listeners }, { exe, lua, port }) {
  const parentPath = exe.toLowerCase();
  const childPath = parentPath.replace(/\.exe$/, '.main');
  const flags = ' -webserver -webserver-port ' + port + ' -dofile ' + lua.toLowerCase() + ' -run';
  function matches(p, image) {
    const line = (p.CommandLine || '').replaceAll('"', '').toLowerCase();
    return Number.isInteger(p.ProcessId) && p.ProcessId > 0 &&
      p.ExecutablePath?.toLowerCase() === image && (line + ' ').startsWith(image + flags + ' ');
  }
  const children = processes.filter(p => listeners.includes(p.ProcessId) && matches(p, childPath));
  if (children.length !== 1) return null;
  const child = children[0];
  const parent = processes.find(p => p.ProcessId === child.ParentProcessId && matches(p, parentPath));
  return parent ? { launcher: parent.ProcessId, window: child.ProcessId } : null;
}

async function findStudioPair(config) {
  if (process.platform !== 'win32') return null;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    '$processes = @(Get-CimInstance Win32_Process -Filter "Name = \'pcsx-redux.exe\' OR Name = \'pcsx-redux.main\'" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine)',
    '$listeners = @(Get-NetTCPConnection -LocalPort $env:SCPH_ROT_PORT -State Listen | Select-Object -ExpandProperty OwningProcess)',
    '@{processes=$processes;listeners=$listeners} | ConvertTo-Json -Depth 3 -Compress',
  ].join('\n');
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 5000, env: { ...process.env, SCPH_ROT_PORT: String(config.port) } });
    return studioPair(JSON.parse(stdout), config);
  } catch { return null; }
}

// A failed or inconclusive connection is never permission to terminate an
// unknown process. Only ECONNREFUSED means the local port is free.
function portBusy(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    function done(busy) { socket.destroy(); resolve(busy); }
    socket.once('error', err => done(err.code !== 'ECONNREFUSED'));
    socket.once('connect', () => done(true));
    socket.setTimeout(500, () => done(true));
  });
}

// A PID from the currently running child is the only ownership signal we
// have on Linux. Never target a window or process by title or binary name.
async function focusLinuxWindow(child, invoke = run) {
  if (!child?.pid || child.killed || child.exitCode !== null || child.signalCode !== null) return false;
  try {
    const { stdout } = await invoke('wmctrl', ['-lp'], { timeout: 1200 });
    for (const line of stdout.split('\n')) {
      const [id,,pid] = line.trim().split(/\s+/);
      if (!/^0x[a-f0-9]+$/i.test(id) || Number(pid) !== child.pid) continue;
      if (child.exitCode !== null || child.signalCode !== null || child.killed) return false;
      await invoke('wmctrl', ['-ia', id], { timeout: 1200 });
      return true;
    }
  } catch { /* Wayland and minimal desktops may not support wmctrl. */ }
  return false;
}

async function stopTree(pid, child) {
  if (process.platform === 'win32') {
    await run('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 4500 });
  } else {
    child.kill();
  }
}

async function releaseEmulatorPort(config, child,
  { busy = portBusy, identify = findStudioPair, stop = stopTree } = {}) {
  const conflict = () => Object.assign(new Error(
    'PCSX-Redux port ' + config.port + ' is busy. Save your work and close the emulator using this port before trying again.'
  ), { status: 409 });
  const tracked = child?.pid && child.exitCode === null && child.signalCode === null && !child.killed;
  let pid = tracked && child.pid;
  if (!pid) {
    if (!await busy(config.port)) return;
    pid = (await identify(config))?.launcher;
    if (!pid) throw conflict();
  }
  try { await stop(pid, tracked ? child : null); }
  catch {
    // The child may already have exited between checking and stopping.
    if ((tracked && child.exitCode === null && child.signalCode === null) || await busy(config.port)) throw conflict();
  }
  // Let Redux finish a graceful SIGTERM and release the HTTP listener.
  const attempts = process.platform === 'linux' ? 40 : 8;
  for (let i = 0; i < attempts; i++) {
    if (!await busy(config.port)) return;
    await delay(50);
  }
  throw conflict();
}

module.exports = { releaseEmulatorPort, findStudioPair, studioPair, focusLinuxWindow };
