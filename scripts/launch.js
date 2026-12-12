'use strict';

const { execFileSync } = require('node:child_process');
const { once } = require('node:events');

async function waitForStudio({ server, tcpServer }) {
  try {
    await Promise.all([once(server, 'listening'), once(tcpServer, 'listening')]);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    throw new Error(`Port ${error.port} is busy. Check for another studio or application using it, then run launch.bat again.`);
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
    throw new Error(`Could not verify SCPH-ROT on port ${port}. Check for another application or an unresponsive studio, then run launch.bat again.`);
  }
  if (status.synthSupported !== 3 || !build || status.studioBuild !== build) {
    throw new Error([
      `A different version of SCPH-ROT is running on port ${port}.`,
      'Save your work and close PCSX-Redux. Press Ctrl+C in the old studio terminal,',
      'then run launch.bat again. Closing the browser alone leaves the old host running.',
    ].join('\n'));
  }
  return url;
}

if (require.main === module) {
  const { studioBuild } = require('../studio-build');
  ensureStudio(Number(process.env.PORT || 3333), studioBuild(), () => require('../server'))
    .then(url => {
      console.log(`[SCPH-ROT] Opening ${url}`);
      try {
        execFileSync('cmd.exe', ['/d', '/c', 'start', url], { windowsHide: true, stdio: 'ignore' });
      } catch {
        console.error(`[SCPH-ROT] Open ${url} in your browser.`);
      }
    })
    .catch(error => {
      console.error(`[SCPH-ROT] ${error.message}`);
      // One of the two listeners may already be running on a failed startup.
      process.exit(1);
    });
}

module.exports = { ensureStudio };
