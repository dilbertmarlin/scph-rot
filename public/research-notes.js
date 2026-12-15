'use strict';

// Build a shareable snapshot from explicit fields. Never serialize a status
// response, a saved target or gameIdentity (which can contain local filenames).
const ResearchNotes = (() => {
  const coverage = {
    mapped: ['Research disc', 'The serial matches the research disc. Check this revision in play.'],
    recognized: ['Needs testing', 'The profile recognizes this edition. Its effects still need play tests.'],
    generic: ['Generic controls', 'No dedicated profile matches this serial.'],
    unknown: ['Unknown disc', 'The studio could not identify the disc.'],
    builtin: ['Built-in', 'This is a built-in program. It cannot verify a game profile.'],
  };
  const hex = n => '0x' + n.toString(16).padStart(6, '0').toUpperCase();

  function build({ research, studioVersion, display, ram, vram }) {
    const serial = typeof research?.serial === 'string' && /^[A-Z]{4}_\d{3}\.\d{2}$/.test(research.serial)
      ? research.serial : '';
    const type = research?.coverage === 'builtin' ? 'builtin'
      : serial && ['mapped', 'recognized', 'generic'].includes(research.coverage) ? research.coverage : 'unknown';
    const [label, detail] = coverage[type];
    const dedicated = type === 'mapped' || type === 'recognized';
    const title = dedicated || type === 'builtin' ? research.title : '';
    const version = typeof studioVersion === 'string' && /^\d+\.\d+\.\d+$/.test(studioVersion) ? studioVersion : 'Unknown';
    const { dispW: w, dispH: h } = display || {};
    const resolution = [w, h].every(n => Number.isInteger(n) && n > 0) ? w + ' × ' + h : 'Unknown';
    const lines = [
      'SCPH-ROT ' + version + ' · Research notes',
      title ? (dedicated ? 'Game profile: ' : 'Built-in program: ') + title : 'Game: Unknown · Profile: GPU Auto-Detect',
      'Disc serial: ' + (type === 'builtin' ? 'N/A' : serial || 'Unknown'),
      'Coverage: ' + label + '. ' + detail,
      'Display: ' + resolution,
    ];
    if (vram) {
      const { x, y, width, height } = vram;
      if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 ||
          width < 1 || height < 1 || x + width > 1024 || y + height > 512) {
        throw new Error('Select a rectangle inside VRAM or omit video memory.');
      }
      lines.push('VRAM rectangle (words): x=' + x + ', y=' + y + ', width=' + width + ', height=' + height);
    }
    if (ram) {
      const { start, end } = ram;
      if (![start, end].every(Number.isInteger) || start < 0 || end < start || end >= 0x200000) {
        throw new Error('Check the range in RAM or turn off Include RAM range.');
      }
      lines.push('RAM range (inclusive): ' + hex(start) + ' to ' + hex(end));
    }
    lines.push('',
      'Help me investigate one effect in SCPH-ROT. Ask me about the game, scene, what should change, what should stay intact and my PCSX-Redux build.',
      'Suggest one read-only comparison I can repeat after a reload. Wait for my observations. Treat coordinates as clues and separate hypotheses from play tests.',
      'Keep files and raw memory local. When we have findings, draft the report in .github/ISSUE_TEMPLATE/game_profile.md for my review. Leave unknowns explicit.');
    return { label, text: lines.join('\n') };
  }
  return { build };
})();

if (typeof module !== 'undefined') module.exports = ResearchNotes;
