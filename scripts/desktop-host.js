'use strict';

// The desktop app owns this process through a private pipe. Never attach
// its Stop button to an existing server, even one running the same build.
const { waitForStudio } = require('./launch');
process.stdin.on('end', () => process.exit(0)).on('error', () => process.exit(1)).resume();

async function start() {
  const host = require('../server');
  await waitForStudio(host, 'SCPH-ROT.exe');
  console.log('SCPH_READY ' + host.server.address().port);
}

start().catch(error => {
  // One listener may already be live. Flush the message before closing both.
  process.stdout.write('SCPH_ERROR ' + error.message + '\n', () => process.exit(1));
});
