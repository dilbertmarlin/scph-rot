'use strict';

const Maintenance = (() => {
  const $ = id => document.getElementById(id);
  const latest = 'https://api.github.com/repos/dilbertmarlin/scph-rot/releases/latest';
  const day = 24 * 60 * 60 * 1000;
  const cacheKey = 'scph-rot.release';
  const enabledKey = 'scph-rot.checkUpdates';
  const stable = /^v?(\d{1,8})\.(\d{1,8})\.(\d{1,8})$/;

  function newer(tag, installed) {
    const a = stable.exec(tag), b = stable.exec(installed);
    if (!a || !b) return false;
    for (let i = 1; i <= 3; i++) {
      if (+a[i] !== +b[i]) return +a[i] > +b[i];
    }
    return false;
  }

  // Cache failures too, so repeated launches offline don't keep trying.
  async function checkRelease(storage, manual, request = fetch) {
    if (!manual) {
      if (storage?.getItem(enabledKey) === 'off') return;
      let cached;
      try { cached = JSON.parse(storage?.getItem(cacheKey)); } catch { /* Ignore invalid cache. */ }
      const age = Date.now() - cached?.time;
      if (age >= 0 && age < day && (cached.tag === null || stable.test(cached.tag))) return cached.tag;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 8000);
    let tag = null;
    try {
      const response = await request(latest, {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: abort.signal,
      });
      if (response.ok) {
        const release = await response.json();
        if (!release.draft && !release.prerelease && typeof release.tag_name === 'string' &&
            stable.test(release.tag_name)) tag = release.tag_name;
      }
    } catch { /* Offline use is expected. */ }
    finally { clearTimeout(timer); }
    try { storage?.setItem(cacheKey, JSON.stringify({ time: Date.now(), tag })); } catch { /* Full cache. */ }
    return tag;
  }

  function setupUpdates(version) {
    const enabled = $('autoUpdates'), check = $('checkUpdates');
    const notice = $('updateNotice'), status = $('updateStatus');
    let storage;
    try {
      storage = window.localStorage;
      enabled.checked = storage.getItem(enabledKey) !== 'off';
    } catch { storage = null; }
    enabled.disabled = !storage;
    const current = 'Installed version ' + version + '.';
    async function run(manual) {
      check.disabled = true;
      status.textContent = 'Checking GitHub…';
      try {
        const tag = await checkRelease(storage, manual);
        const found = tag && newer(tag, version);
        notice.hidden = !found;
        notice.textContent = found ? 'Update ' + tag + ' ↗' : '';
        status.textContent = found ? tag + ' is available.' : tag ? 'Up to date (' + version + ').' :
          manual ? 'Check failed. Try again later.' : current;
      } catch { status.textContent = current; }
      finally { check.disabled = false; }
    }
    check.onclick = () => run(true);
    enabled.onchange = () => {
      try { storage.setItem(enabledKey, enabled.checked ? 'on' : 'off'); }
      catch { status.textContent = 'Could not save this preference.'; return; }
      if (enabled.checked && !check.disabled) run(false);
    };
    if (enabled.checked) run(false);
    else { status.textContent = current; check.disabled = false; }
  }

  function missing({ missingStates, missingThumbnails }) {
    let warning = '';
    if (+missingStates) warning += ' Missing save states (' + missingStates + '). Keep the old emulator data.';
    if (+missingThumbnails) warning += ' Missing previews (' + missingThumbnails + ').';
    return warning;
  }

  async function transfer(operation, body) {
    const response = await fetch('/api/backup/' + operation, {
      method: 'POST', headers: { 'X-SCPH-ROT': 'backup' }, body,
    });
    if (!response.ok) throw Error((await response.json()).error || 'Backup operation failed.');
    return response;
  }

  function setupBackups() {
    const save = $('backupDownload'), restore = $('backupRestore'), file = $('backupFile');
    const status = $('backupStatus');
    const dialog = $('restoreDialog');
    function promptRestore(title, message, done = false) {
      $('restoreTitle').textContent = title;
      $('restoreMessage').textContent = message;
      $('cancelRestore').hidden = done;
      $('acceptRestore').textContent = done ? 'Reload studio' : 'Restore backup';
      dialog.returnValue = 'cancel';
      return new Promise(resolve => {
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'restore'), { once: true });
        dialog.showModal();
      });
    }
    function show(message, warn = false) {
      status.textContent = message;
      status.classList.toggle('warning', warn);
    }
    async function busy(message, action) {
      save.disabled = restore.disabled = true;
      show(message);
      try { await action(); }
      catch (error) { show(error.message, true); }
      finally { save.disabled = restore.disabled = false; }
    }

    save.onclick = () => busy('Preparing backup…', async () => {
      let preferences = {}, warning = '';
      try { preferences = StudioPreferences.collect(localStorage); }
      catch { warning = ' Browser settings were unavailable.'; }
      const response = await transfer('export', JSON.stringify(preferences));
      const headers = response.headers;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'studio.scphrot-backup';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      warning += missing({
        missingStates: headers.get('X-Missing-States'), missingThumbnails: headers.get('X-Missing-Thumbnails'),
      });
      show('Backup ready. Check your downloads for ' + link.download + '.' + warning, !!warning);
    });
    restore.onclick = () => file.click();
    file.onchange = async () => {
      const backup = file.files[0];
      file.value = '';
      if (!backup) return;
      if (backup.size > 256 * 1024 * 1024) return show('Choose a backup up to 256 MiB.', true);
      if (!await promptRestore('Restore backup', 'Restore ' + backup.name + ' and reload the studio?\n\n' +
        'Only restore your own trusted backups. Included catalogs and settings replace current ones. ' +
        'Save a fresh backup first to keep your current browser preferences.')) return;
      busy('Checking and restoring backup…', async () => {
        const result = await (await transfer('restore', backup)).json();
        let message = 'Restored ' + result.files + (result.files === 1 ? ' file.' : ' files.') + missing(result);
        if (result.recovery) message += '\nPrevious files are in ' + result.recovery + '.';
        if (result.preferences) {
          try { StudioPreferences.apply(localStorage, result.preferences); }
          catch { message += '\nCould not restore browser settings. Check browser storage and try again.'; }
        }
        await promptRestore('Backup restored', message + '\n\nReload to use the restored settings.', true);
        window.location.reload();
      });
    };
  }

  function start(version) {
    setupBackups();
    setupUpdates(version);
  }

  return { start, newer, checkRelease };
})();

if (typeof module !== 'undefined') module.exports = Maintenance;
else window.Maintenance = Maintenance;
