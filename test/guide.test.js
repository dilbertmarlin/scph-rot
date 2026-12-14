'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const guide = read('Guide.html');
const pages = fs.readdirSync(path.join(root, 'docs')).filter(file => file.endsWith('.md'));
const ids = [...guide.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);

test('the offline guide includes each chapter and resolves all local links and illustrations', () => {
  assert.ok(guide.includes('<title>SCPH-ROT ' + version + ' ·'));
  assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
  for (const file of pages) {
    const page = file.slice(0, -3);
    assert.ok(ids.includes(page) && guide.includes('href="#' + page + '"'), file);
    for (const [, image] of read('docs/' + file).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
      const src = path.posix.join('docs', image);
      assert.ok(guide.includes('src="' + src + '"'), src);
    }
  }
  for (const [, attr, target] of guide.matchAll(/ (href|src)="([^"]+)"/g)) {
    if (target.startsWith('#')) assert.ok(ids.includes(target.slice(1)), target);
    else if (attr !== 'href' || !/^https?:/.test(target)) {
      assert.ok(fs.statSync(path.join(root, target)).isFile(), target);
    }
  }
});

test('README and manual links point to existing Wiki chapters and headings', () => {
  const wiki = 'https://github.com/dilbertmarlin/scph-rot/wiki/';
  for (const file of ['README.md', ...pages.map(page => 'docs/' + page)]) {
    for (const [, url] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      const [link, section] = url.split('#');
      if (link.startsWith(wiki) || pages.includes(link)) {
        const page = link.startsWith(wiki) ? link.slice(wiki.length) : link.slice(0, -3);
        assert.ok(pages.includes(page + '.md'), url);
        if (section) assert.ok(ids.includes(page + '-' + section), url);
      } else if (!/^https?:/.test(link)) {
        assert.ok(fs.statSync(path.resolve(root, path.dirname(file), link)).isFile(), url);
      }
    }
  }
});
