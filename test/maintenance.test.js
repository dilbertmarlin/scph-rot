'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { newer, checkRelease } = require('../public/maintenance');
const { validatePreferences, collect, apply } = require('../public/preferences');

function browserStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    get length() { return items.size; },
    key: index => [...items.keys()][index],
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  };
}

test('update notices use numeric stable versions, never links from the release response', () => {
  for (const tag of ['v3.2.10', '3.10.0', 'v4.0.0']) assert.ok(newer(tag, '3.2.9'));
  for (const tag of ['3.2.9', 'v2.99.0', 'v3.2.8', 'v4.0.0-beta', '<a>', null]) {
    assert.equal(newer(tag, '3.2.9'), false);
  }
});

test('automatic checks omit credentials, honor the opt-out, and cache the result for one day', async () => {
  const storage = browserStorage();
  let calls = 0;
  const request = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.github.com/repos/dilbertmarlin/scph-rot/releases/latest');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.ok(options.signal);
    return { ok: true, json: async () => ({ tag_name: 'v3.4.0' }) };
  };
  assert.equal(await checkRelease(storage, false, request), 'v3.4.0');
  assert.equal(await checkRelease(storage, false, request), 'v3.4.0');
  assert.equal(calls, 1);
  storage.setItem('scph-rot.release', JSON.stringify({ tag: 'v3.3.0', time: Date.now() - 86400000 }));
  assert.equal(await checkRelease(storage, false, request), 'v3.4.0');
  storage.setItem('scph-rot.checkUpdates', 'off');
  assert.equal(await checkRelease(storage, false, request), undefined);
  assert.equal(calls, 2);
  assert.equal(await checkRelease(storage, true, request), 'v3.4.0');
  assert.equal(calls, 3);
});

test('offline and prerelease checks stay quiet and allow a manual retry', async () => {
  const storage = browserStorage();
  const request = async () => { throw Error('offline'); };
  assert.equal(await checkRelease(storage, false, request), null);
  for (const release of [{ draft: true }, { prerelease: true }, { tag_name: 'junk' }, { tag_name: ['v4.0.0'] }]) {
    assert.equal(await checkRelease(storage, true, async () => ({
      ok: true, json: async () => ({ tag_name: 'v4.0.0', ...release }),
    })), null);
  }
  const online = async () => ({ ok: true, json: async () => ({ tag_name: 'v4.0.0' }) });
  assert.equal(await checkRelease(storage, false, online), null);
  assert.equal(await checkRelease(storage, true, online), 'v4.0.0');
});

test('only portable studio preferences transfer and a failed browser write rolls back', () => {
  const prefs = {
    'scph-rot.2.advanced': 'true',
    'scph-rot.2.favorites': '["tile"]',
    'scph-rot.2.keys': '{"undo":"U"}',
    'scph-rot.performance.v1.synth': JSON.stringify({
      assignments: [null, { key: 'test', label: 'test' }],
      mappings: { m0: { key: 'abc', description: 'slider' } },
    }),
  };
  assert.deepEqual(collect(browserStorage({ unrelated: 'value', 'scph-rot.release': 'old', ...prefs })), prefs);
  assert.ok(validatePreferences(prefs));
  for (const invalid of [{ unrelated: 'true' }, { 'scph-rot.2.favorites': '{}' }, { 'scph-rot.2.keys': 'false' }]) {
    assert.equal(validatePreferences(invalid), false);
  }
  const dest = browserStorage({ 'scph-rot.2.advanced': 'false' });
  const write = dest.setItem;
  dest.setItem = (k, v) => {
    if (k.endsWith('keys')) throw Error('storage full');
    write(k, v);
  };
  assert.throws(() => apply(dest, prefs), /storage full/);
  assert.deepEqual(collect(dest), { 'scph-rot.2.advanced': 'false' });
  dest.setItem = write;
  apply(dest, prefs);
  assert.deepEqual(collect(dest), prefs);
});
