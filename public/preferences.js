'use strict';

// Only the settings the studio owns travel between browser profiles.
const StudioPreferences = (() => {
  const performanceKey = /^scph-rot\.performance\.v1\.[\w-]{1,80}$/;
  const studioKey = /^scph-rot\.2\.(advanced|keys|favorites)$/;
  const record = x => x && typeof x === 'object' && !Array.isArray(x);
  const string = x => typeof x === 'string';

  function validatePreferences(prefs) {
    if (!record(prefs) || Object.keys(prefs).length > 128) return false;
    try {
      return Object.entries(prefs).every(([name, value]) => {
        if (!string(value) || value.length > 128 * 1024) return false;
        const data = JSON.parse(value);
        if (performanceKey.test(name)) {
          return record(data) && Array.isArray(data.assignments) && data.assignments.length <= 8 &&
            data.assignments.every(a => a === null || (string(a?.label) && string(a?.key))) &&
            record(data.mappings) && Object.entries(data.mappings).every(([target, m]) =>
              /^(m[0-7]|morph|pad\/.+)$/.test(target) && string(m?.key) && string(m?.description));
        }
        if (name === 'scph-rot.2.advanced') return typeof data === 'boolean';
        if (name === 'scph-rot.2.favorites') return Array.isArray(data) && data.every(string);
        return name === 'scph-rot.2.keys' && record(data) &&
          Object.entries(data).every(([key, v]) => /^[a-z]+$/.test(key) && string(v) && v.length <= 16);
      });
    } catch { return false; }
  }

  function collect(storage) {
    const result = {};
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (studioKey.test(name) || performanceKey.test(name)) result[name] = storage.getItem(name);
    }
    return result;
  }

  function apply(storage, prefs) {
    if (!validatePreferences(prefs)) throw Error('Invalid browser settings.');
    const previous = new Map();
    try {
      for (const [name, value] of Object.entries(prefs)) {
        const old = storage.getItem(name);
        if (old === value) continue;
        storage.setItem(name, value);
        previous.set(name, old);
      }
    } catch (error) {
      for (const [name, old] of [...previous].reverse()) {
        if (old === null) storage.removeItem(name);
        else storage.setItem(name, old);
      }
      throw error;
    }
  }

  return { validatePreferences, collect, apply };
})();

if (typeof module !== 'undefined') module.exports = StudioPreferences;
