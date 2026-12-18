'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const guide = read('Guide.html');
const pages = fs.readdirSync(path.join(root, 'docs')).filter(file => file.endsWith('.md'));
const ids = [...guide.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
const repo = 'https://github.com/dilbertmarlin/scph-rot';

test('the game research table lists the serials recognized for each disc profile', () => {
  const { PROFILES, resolveProfile, profileResearch } = require('../profiles');
  const serialsIn = text => Array.from(text.matchAll(/`([A-Z]{4}_\d{3}\.\d{2})`/g), match => match[1]).sort();
  const table = read('docs/Game-profiles.md').split(/\r?\n/).filter(line => line.startsWith('| ') && serialsIn(line).length);
  const games = Object.values(PROFILES).filter(profile => profile.serials.length);
  assert.equal(table.length, games.length, 'Update the game profiles table when adding a game');
  for (const { id, name, serials, researchSerials } of games) {
    const title = name.replace(/ \(PS1\)$/, '');
    const row = table.find(line => line.split('|')[1].trim() === title);
    assert.ok(row, title);
    const listed = serialsIn(row);
    assert.deepEqual(listed, [...serials].sort(), title);
    assert.deepEqual(serialsIn(row.split('|')[2]), [...researchSerials].sort(), title);
    for (const discSerial of listed) {
      assert.equal(resolveProfile({ discSerial }).id, id);
      const coverage = researchSerials.includes(discSerial) ? 'mapped' : 'recognized';
      assert.deepEqual(profileResearch(id, discSerial), { serial: discSerial, title: name, coverage });
    }
  }
});

test('the README advertises the release version, latest download and both guides', () => {
  const readme = read('README.md');
  assert.equal(readme.split(/\r?\n/, 1)[0], '# SCPH-ROT ' + version);
  for (const target of ['/releases/latest', '/releases/latest/download/scph-rot-windows.zip', '/wiki']) {
    assert.ok(readme.includes('](' + repo + target + ')'), target);
  }
  assert.ok(readme.includes('Guide.html'));
});

test('the offline guide was rebuilt after edits to the chapter sources', () => {
  const hashes = new Map([...guide.matchAll(/<section id="([^"]+)" data-source-sha256="([a-f0-9]+)">/g)]
    .map(([, page, hash]) => [page + '.md', hash]));
  assert.deepEqual([...hashes.keys()].sort(), [...pages].sort(), 'Run npm run docs:build');
  for (const file of pages) {
    const source = read('docs/' + file).replace(/\r\n/g, '\n');
    const expected = createHash('sha256').update(source).digest('hex');
    assert.equal(hashes.get(file), expected, file + ' changed. Run npm run docs:build');
  }
});

test('the offline guide includes each chapter and resolves all local links and illustrations', () => {
  assert.ok(guide.includes('<title>SCPH-ROT ' + version + ' ·'));
  assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
  for (const file of pages) {
    const page = file.slice(0, -3);
    assert.ok(ids.includes(page) && guide.includes('href="#' + page + '"'), file);
    for (const [, image] of read('docs/' + file).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
      const src = path.posix.join('docs', image);
      assert.ok(guide.includes('src="' + src + '"') || guide.includes('poster="' + src + '"'), src);
    }
  }
  for (const [, attr, target] of guide.matchAll(/ (href|src|poster)="([^"]+)"/g)) {
    if (target.startsWith('#')) assert.ok(ids.includes(target.slice(1)), target);
    else if (attr !== 'href' || !/^https?:/.test(target)) {
      assert.ok(fs.statSync(path.join(root, target)).isFile(), target);
    }
  }
});

test('game profile clips have local players, labeled previews and visible MP4 links', () => {
  const source = read('docs/Game-profiles.md');
  const chapter = guide.split('<section id="Game-profiles"')[1].split('</section>')[0];
  const clips = [...source.matchAll(/\[!\[[^\]]+\]\((screenshots\/[^)]+)\)\]\((clips\/[^)]+\.mp4)\)/g)];
  assert.ok(clips.length, 'Expected a game profile clip');
  const figures = [...chapter.matchAll(/<figure class="clip">([\s\S]*?)<\/figure>/g)];
  assert.equal(figures.length, clips.length);
  function header(file) {
    const fd = fs.openSync(path.join(root, 'docs', file), 'r');
    const bytes = Buffer.alloc(8);
    try { fs.readSync(fd, bytes); } finally { fs.closeSync(fd); }
    return bytes.toString('ascii');
  }
  for (const [i, [, poster, movie]] of clips.entries()) {
    const figure = figures[i][1];
    assert.ok(figure.includes('poster="docs/' + poster + '"'), poster);
    assert.ok(figure.includes('src="docs/' + movie + '"'), movie);
    assert.match(figure, /<video controls [^>]*aria-label="[^"]+"/);
    assert.doesNotMatch(figure, /<video [^>]*\bautoplay\b/);
    assert.ok(figure.includes('<a href="docs/' + movie + '">Open MP4</a>'), movie);
    assert.equal(header(movie).slice(4), 'ftyp', movie);
    if (poster.endsWith('.gif')) assert.match(header(poster), /^GIF8[79]a/, poster);
  }
});

test('README and manual links point to existing Wiki chapters and headings', () => {
  const wiki = repo + '/wiki/';
  for (const file of ['README.md', 'CONTRIBUTING.md', 'ROADMAP.md', ...pages.map(page => 'docs/' + page)]) {
    for (const [, url] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      const [link, section] = url.split('#');
      if (link.startsWith(wiki) || pages.includes(link)) {
        const page = link.startsWith(wiki) ? link.slice(wiki.length) : link.slice(0, -3);
        assert.ok(pages.includes(page + '.md'), url);
        if (section) assert.ok(ids.includes(page + '-' + section), url);
      } else if (link.startsWith(repo + '/issues/new?template=')) {
        const template = new URL(link).searchParams.get('template');
        assert.ok(fs.statSync(path.join(root, '.github/ISSUE_TEMPLATE', template)).isFile(), url);
      } else if (link.startsWith(repo + '/blob/main/')) {
        assert.ok(fs.statSync(path.join(root, link.slice((repo + '/blob/main/').length))).isFile(), url);
      } else if (!/^https?:/.test(link)) {
        assert.ok(fs.statSync(path.resolve(root, path.dirname(file), link)).isFile(), url);
      }
    }
  }
});
