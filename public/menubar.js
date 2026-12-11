'use strict';

(() => {
  const bar = document.getElementById('menuBar');
  const headings = [...bar.querySelectorAll('button[aria-controls]')];
  const panel = heading => document.getElementById(heading.getAttribute('aria-controls'));
  const command = item => document.getElementById(item.dataset.command);
  const mnemonic = (list, key) => list.find(b => b.querySelector('u')?.textContent.toLowerCase() === key);
  let active = null, previous = null;

  function available(item, target) {
    if (!target || target.matches(':disabled, [aria-disabled=true]')) return false;
    // Only these menus follow toolbar visibility. Help commands deliberately
    // use hidden proxy buttons, and drawers can contain usable commands.
    return !item.closest('#editMenu, #emulationMenu, #captureMenu') || !target.matches('[hidden], .hidden');
  }

  function hide() {
    if (!active) return;
    active.setAttribute('aria-expanded', 'false');
    panel(active).hidden = true;
    active = null;
  }

  function dismiss() {
    hide();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
    if (bar.contains(document.activeElement)) document.activeElement.blur();
  }

  function position() {
    if (!active) return;
    const menu = panel(active);
    const { left, bottom } = active.getBoundingClientRect();
    const room = document.documentElement.clientWidth - menu.offsetWidth;
    menu.style.left = Math.max(0, Math.min(left, room)) + 'px';
    menu.style.top = bottom + 'px';
    menu.style.maxHeight = Math.max(0, innerHeight - bottom) + 'px';
  }

  function items() {
    return [...panel(active).querySelectorAll('button[data-command]:enabled')];
  }

  function open(heading, last = false) {
    // Move focus before hiding a sibling menu to retain the return target.
    heading.focus();
    hide();
    active = heading;
    heading.setAttribute('aria-expanded', 'true');
    const menu = panel(heading);
    for (const item of menu.querySelectorAll('button[data-command]')) {
      const target = command(item);
      item.disabled = !available(item, target);
      if (item.getAttribute('role') === 'menuitemcheckbox') {
        item.setAttribute('aria-checked', !!target?.checked);
      }
      const shortcut = item.querySelector('kbd[data-key]');
      if (shortcut) shortcut.textContent = Studio.shortcutKey(shortcut.dataset.key) || '';
    }
    menu.hidden = false;
    position();
    items().at(last ? -1 : 0)?.focus();
  }

  for (const heading of headings) {
    heading.tabIndex = heading === headings[0] ? 0 : -1;
    heading.addEventListener('click', () => active === heading ? dismiss() : open(heading));
    heading.addEventListener('pointerenter', e => {
      if (active && active !== heading && e.pointerType === 'mouse') open(heading);
    });
    for (const item of panel(heading).querySelectorAll('button[data-command]')) {
      item.tabIndex = -1;
      item.addEventListener('pointerenter', e => {
        if (e.pointerType === 'mouse' && !item.disabled) item.focus({ preventScroll: true });
      });
      item.addEventListener('click', () => {
        const target = command(item);
        dismiss();
        if (available(item, target)) target.click();
      });
    }
  }

  // Tab visits the bar once. Restore the original control before opening a
  // dialog so that the dialog can also return focus when it closes.
  document.addEventListener('focusin', e => {
    if (!bar.contains(e.target)) return hide();
    if (!bar.contains(e.relatedTarget)) previous = e.relatedTarget;
    if (headings.includes(e.target)) {
      for (const heading of headings) heading.tabIndex = heading === e.target ? 0 : -1;
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!bar.contains(e.target) || e.target === bar) hide();
    // Separators and unavailable items must not drop focus into the game.
    else if (active && !e.target.closest('button:enabled')) e.preventDefault();
  });
  window.addEventListener('blur', hide);
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position);

  // Consume menu keys before the camera, gamepad and studio shortcuts.
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey) return;
    const key = e.key.toLowerCase();
    const inside = bar.contains(e.target);
    const altMenu = e.altKey && mnemonic(headings, key);
    const f10 = key === 'f10' && !e.shiftKey && !e.altKey;
    if ((!inside && !altMenu && !f10) || document.querySelector('dialog[open]')) return;
    if (key === 'tab') {
      if (active) active.focus();
      hide();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (key === 'escape' || (f10 && inside)) return dismiss();
    if (f10) return headings[0].focus();
    if (altMenu) return open(altMenu);
    if (key === 'enter' || key === ' ') return !e.repeat && e.target.click();
    if (!active && (key === 'arrowup' || key === 'arrowdown')) return open(e.target, key === 'arrowup');

    const horizontal = key === 'arrowleft' || key === 'arrowright';
    const list = active && !horizontal ? items() : headings;
    if (!list.length) return;
    const index = list.indexOf(horizontal && active ? active : e.target);
    if (horizontal || key === 'arrowup' || key === 'arrowdown') {
      const delta = key === 'arrowleft' || key === 'arrowup' ? -1 : 1;
      const next = list[(index + delta + list.length) % list.length];
      if (horizontal && active) open(next);
      else next.focus();
    } else if (key === 'home' || key === 'end') {
      list.at(key === 'home' ? 0 : -1).focus();
    } else if (!e.repeat) mnemonic(list, key)?.click();
  }, true);
})();
