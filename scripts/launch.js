'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const launcher = process.platform === 'win32' ? 'launch.bat' : './launch.sh';

function browserCommand(url, platform = process.platform) {
  if (platform === 'win32') return ['cmd.exe', ['/d', '/c', 'start', url]];
  return [platform === 'darwin' ? 'open' : 'xdg-open', [url]];
}

async function waitForStudio({ server, tcpServer }, entryPoint = launcher) {
  try {
    await Promise.all([once(server, 'listening'), once(tcpServer, 'listening')]);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    throw new Error(`Port ${error.port} is busy. Check for another studio or application using it, then run ${entryPoint} again.`);
  }
}

async function ensureStudio(port, build, startHost) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid studio port.');
  const url = `http://127.0.0.1:${port}`;
  let status;
  try {
    const response = await fetch(`${url}/api/status`, { redirect: 'error', signal: AbortSignal.timeout(7000) });
    if (response.ok) status = await response.json();
  } catch (error) {
    // Only a refused connection means we can start a new host. A slow or
    // unrelated service must never be opened as the studio.
    if (error.cause?.code === 'ECONNREFUSED') {
      await waitForStudio(startHost());
      return url;
    }
  }
  if (status?.ok !== true || typeof status.streamConnected !== 'boolean' || typeof status.scene3dBuilt !== 'boolean') {
    throw new Error(`Could not verify SCPH-ROT on port ${port}. Check for another application or an unresponsive studio, then run ${launcher} again.`);
  }
  if (status.synthSupported !== 4 || !build || status.studioBuild !== build) {
    throw new Error([
      `A different version of SCPH-ROT is running on port ${port}.`,
      'Save your work and close PCSX-Redux. Choose Stop studio or press Ctrl+C in the old terminal,',
      `then run ${launcher} again. Closing the browser alone leaves the old host running.`,
    ].join('\n'));
  }
  return url;
}

if (require.main === module) {
  const { studioBuild } = require('../studio-build');
  ensureStudio(Number(process.env.PORT || 3333), studioBuild(), () => require('../server'))
    .then(url => {
      console.log(`[SCPH-ROT] Opening ${url}`);
      // xdg-open can remain alive for the browser's lifetime. Keep both
      // studio listeners responsive, even on a desktop with no default app.
      const [program,args] = browserCommand(url);
      const browser = spawn(program,args,{windowsHide:true,stdio:'ignore'});
      const fallback = () => console.error(`[SCPH-ROT] Open ${url} in your browser.`);
      browser.once('error',fallback);
      browser.once('exit',code => { if (code) fallback(); });
      browser.unref();
    })
    .catch(error => {
      console.error(`[SCPH-ROT] ${error.message}`);
      // One of the two listeners may already be running on a failed startup.
      process.exit(1);
    });
}

module.exports = { ensureStudio, browserCommand, waitForStudio };
