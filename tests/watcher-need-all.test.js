// Run with: npm test
// The `need-all` tag: a rule that follows several vendor variants (BOX Front + Rear of one color) is available only if every one is.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { aggregateAvailability, wantsAll, NEED_ALL_TAG } = require('../lib/watcher-need-all');
const pageOf = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const v = (t, a) => ({ public_title: t, available: a });

test('without the tag: available if ANY matching variant is (unchanged behavior)', () => {
  const rule = { tags: ['polite', 'stock-only'] };
  assert.equal(aggregateAvailability([v('Front / Black', true), v('Rear / Black', true)], rule), true);
  assert.equal(aggregateAvailability([v('Front / Black', true), v('Rear / Black', false)], rule), true);
  assert.equal(aggregateAvailability([v('Front / Black', false), v('Rear / Black', false)], rule), false);
  assert.equal(aggregateAvailability([], rule), false);
  assert.equal(aggregateAvailability([v('x', true)], { tags: null }), true);
});

test('with need-all: available only if EVERY matching variant is', () => {
  const rule = { tags: ['polite', NEED_ALL_TAG] }; assert.equal(wantsAll(rule), true);
  assert.equal(aggregateAvailability([v('Front / Black', true), v('Rear / Black', true)], rule), true);
  assert.equal(aggregateAvailability([v('Front / Black', true), v('Rear / Black', false)], rule), false);
  assert.equal(aggregateAvailability([v('Front / Black', false), v('Rear / Black', true)], rule), false);
  assert.equal(aggregateAvailability([v('Rear / Black', true)], rule), true, 'one-ended page (24 inch Rear): that one decides');
  assert.equal(aggregateAvailability([], rule), false);
});

test('the tag name must match exactly (no look-alike)', () => {
  assert.equal(wantsAll({ tags: ['need-all-ish'] }), false); assert.equal(wantsAll({ tags: ['Need-All'] }), false); assert.equal(wantsAll({}), false);
});

test('sync.js uses the helper for the several-match case and keeps the any-default', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'sync.js'), 'utf8');
  assert.match(src, /from '\.\.\/\.\.\/lib\/watcher-need-all'/);
  assert.match(src, /aggregateAvailability\(candidates, rule\)/);
  assert.equal(/candidates\.some\(c => c\.available\)/.test(src), false, 'the old inline any-check is gone');
});

test('on the real BOX alloy rim pages (read Dec 20): need-all reads both ends, one end out closes the pair', () => {
  const { candidates } = (() => { const normalize = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase(); return { candidates: (variants, color) => variants.filter((x) => normalize(x.public_title).includes(normalize(color))) }; })();
  const pg = pageOf('box-one-20x1-75-36-hole-rim.js.json');
  const rule = { tags: [NEED_ALL_TAG] };
  const black = candidates(pg.variants, 'black'); assert.equal(black.length, 2);
  assert.equal(aggregateAvailability(black, rule), true);
  const oneOut = black.map((x) => (x.public_title.startsWith('Rear') ? { ...x, available: false } : x));
  assert.equal(aggregateAvailability(oneOut, rule), false); assert.equal(aggregateAvailability(oneOut, { tags: [] }), true);
});
