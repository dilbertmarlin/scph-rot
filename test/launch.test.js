'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { once } = require('node:events');
const { ensureStudio } = require('../scripts/launch');

const current = { ok: true, streamConnected: false, scene3dBuilt: true, studioBuild: 'abc', synthSupported: 3 };

async function listen(t, server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections?.();
  });
  return server.address().port;
}

test('launcher reuses only the matching studio and never opens an old host or an unrelated service', async t => {
  let status = current;
  const port = await listen(t, http.createServer((req, res) => {
    assert.equal(req.url, '/api/status');
    res.end(JSON.stringify(status));
  }));
  const open = () => ensureStudio(port, 'abc', assert.fail);
  assert.equal(await open(), `http://127.0.0.1:${port}`);
  status = { ...current, streamConnected: true, scene3d: { active: true } };
  assert.equal(await open(), `http://127.0.0.1:${port}`);
  status = { ...current, synthSupported: 2 };
  await assert.rejects(open(), /different version/);
  status = { ...current, synthSupported: true, studioBuild: undefined };
  await assert.rejects(open(), /Ctrl\+C/);
  status = { ...current, studioBuild: 'old' };
  await assert.rejects(open(), /different version/);
  status = { ok: true };
  await assert.rejects(open(), /Could not verify/);
});

test('launcher waits for both ports and reports a conflicting stream listener', async t => {
  const server = http.createServer();
  const tcpServer = net.createServer();
  const port = await listen(t, server);
  await new Promise(resolve => server.close(resolve));
  t.after(() => tcpServer.close());
  const url = await ensureStudio(port, 'abc', () => ({
    server: server.listen(port, '127.0.0.1'),
    tcpServer: tcpServer.listen(0, '127.0.0.1'),
  }));
  assert.equal(url, `http://127.0.0.1:${port}`);
  assert.ok(server.listening && tcpServer.listening);
  await new Promise(resolve => server.close(resolve));
  const streamPort = tcpServer.address().port;
  await assert.rejects(ensureStudio(port, 'abc', () => ({
    server: server.listen(port, '127.0.0.1'),
    tcpServer: net.createServer().listen(streamPort, '127.0.0.1'),
  })), new RegExp(`Port ${streamPort} is busy`));
});
