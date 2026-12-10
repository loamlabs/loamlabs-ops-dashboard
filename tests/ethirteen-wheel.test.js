const test = require('node:test');
const assert = require('node:assert/strict');
const { pickRearVariant, kitOfTitle } = require('../lib/ethirteen-wheel');
const pages = require('./fixtures/ethirteen-wheel-pages.json');

const pick = (page, want) => pickRearVariant(pages[page], { size: '29', axle: '148', superboost: false, driver: 'xd', ...want });
const dollars = (r) => r.price / 100;

test('complete-wheel listing: the rule freehub variant is taken, kit is included (no separate surcharge)', () => {
  const r = pick('alloy', {});
  assert.equal(r.ok, true);
  assert.equal(r.kitIncluded, true);
  assert.equal(dollars(r), 575.97);                       // compare-at of 29 / 148 / XD = what Shopify shows today
});
test('Superboost and 27.5 are picked by size and spacing', () => {
  assert.equal(dollars(pick('alloy', { size: '27.5', axle: '157', superboost: true, driver: 'xd' })), 585.97);
  assert.equal(dollars(pick('carbon', {})), 1065.97);
  assert.equal(dollars(pick('enduro', {})), 1145.97);
});
test('downhill: Mini HG and 7spd are different prices, never the highest of both', () => {
  assert.equal(dollars(pick('downhill', { driver: 'mini hg' })), 1295.97);
  assert.equal(dollars(pick('downhill', { driver: '7spd integrated cassette' })), 1400.97);
});
test('freehub names in the rule map to the vendor names (MS = Microspline, HG)', () => {
  assert.equal(pick('carbon', { driver: 'ms' }).ok, true);
  assert.equal(pick('carbon', { driver: 'hg' }).ok, true);
  assert.equal(kitOfTitle('29" / 148x12mm Boost / Microspline'), 'Microspline');
});
test('availability follows the exact variant (sold-out 27.5 Boost, in-stock Superboost)', () => {
  assert.equal(pick('alloy', { size: '27.5' }).variant.available, false);
  assert.equal(pick('alloy', { size: '27.5', axle: '157', superboost: true }).variant.available, true);
});
test('older listing (word "rear", no freehub in title): highest match, kit price still to be added by the caller', () => {
  const r = pick('legacy', {});
  assert.equal(r.ok, true);
  assert.equal(r.kitIncluded, false);
  assert.equal(dollars(r), 575.97);
});
test('rear wheel not found is a problem, never a $0 price', () => {
  assert.equal(pickRearVariant([], { size: '29', axle: '148', superboost: false, driver: 'xd' }).ok, false);
  assert.equal(pickRearVariant(pages.alloy, { size: '26', axle: '148', superboost: false, driver: 'xd' }).ok, false);
  assert.equal(pickRearVariant(pages.alloy, { size: '29', axle: '110', superboost: false, driver: 'xd' }).ok, false);
});
test('unknown freehub on a complete-wheel listing is a problem, not a guess', () => {
  assert.equal(pick('carbon', { driver: 'banana' }).ok, false);
  assert.equal(pick('alloy', { driver: 'mini hg' }).ok, false);     // the alloy wheel has no Mini HG
  assert.equal(pick('carbon', { driver: null }).ok, false);
});
test('a variant without a readable price is a problem', () => {
  const broken = [{ public_title: '29" / 148x12mm Boost / XD', price: 0, compare_at_price: 0, available: true }];
  assert.equal(pickRearVariant(broken, { size: '29', axle: '148', superboost: false, driver: 'xd' }).ok, false);
});

// --- Dec 2026: e*thirteen takes a whole size / hub spacing off the page (closeout). Page fine + size/spacing gone = "not listed". ---
const { pageIsReadable, notListedWinner } = require('../lib/ethirteen-wheel');
const v = (t, compare) => ({ public_title: t, price: compare - 100, compare_at_price: compare, available: true });
const dhOnly29 = [v('29" / 148x12mm Boost / 7spd Integrated Cassette', 140097), v('29" / 148x12mm Boost / Mini HG', 129597), v('29" / 157x12mm Super Boost / 7spd Integrated Cassette', 140097), v('29" / 157x12mm Super Boost / Mini HG', 129597)];
const carbonOnly275sb = [v('27.5" / 157x12mm Super Boost / XD', 106597), v('27.5" / 157x12mm Super Boost / Microspline', 106597), v('27.5" / 157x12mm Super Boost / HG', 106597)];

test('size gone from a readable page: not listed (downhill has no 27.5 any more)', () => {
  for (const want of [{ size: '27.5', axle: '148', superboost: false }, { size: '27.5', axle: '157', superboost: true }]) {
    const r = pickRearVariant(dhOnly29, { ...want, driver: 'mini hg' });
    assert.equal(r.ok, false);
    assert.equal(r.notListed, true);
  }
});
test('hub spacing gone from a readable page: not listed (carbon has only 27.5 Super Boost left)', () => {
  assert.equal(pickRearVariant(carbonOnly275sb, { size: '27.5', axle: '148', superboost: false, driver: 'xd' }).notListed, true);
  assert.equal(pickRearVariant(carbonOnly275sb, { size: '29', axle: '148', superboost: false, driver: 'ms' }).notListed, true);
  assert.equal(pickRearVariant(carbonOnly275sb, { size: '29', axle: '157', superboost: true, driver: 'hg' }).notListed, true);
});
test('what is still on the page is still read normally, never "not listed"', () => {
  const r = pickRearVariant(dhOnly29, { size: '29', axle: '148', superboost: false, driver: 'mini hg' });
  assert.equal(r.ok, true);
  assert.equal(dollars(r), 1295.97);
  assert.equal(pickRearVariant(carbonOnly275sb, { size: '27.5', axle: '157', superboost: true, driver: 'xd' }).ok, true);
});
test('a page that changed its wording is NOT "not listed": it stays a plain "not read"', () => {
  const renamed = [v('29in / Boost / XD', 57597), v('29in / Super Boost / XD', 58597)];
  const r = pickRearVariant(renamed, { size: '27.5', axle: '148', superboost: false, driver: 'xd' });
  assert.equal(r.ok, false);
  assert.equal(r.notListed, undefined);
  const oneOdd = [...dhOnly29, v('Something new', 99900)];
  assert.equal(pickRearVariant(oneOdd, { size: '27.5', axle: '148', superboost: false, driver: 'mini hg' }).notListed, undefined);
  assert.equal(pageIsReadable(oneOdd), false);
  assert.equal(pageIsReadable(dhOnly29), true);
  assert.equal(pageIsReadable([]), false);
});
test('unclear rules are NOT "not listed": unknown size, unknown spacing, unknown freehub, older listing, empty page', () => {
  assert.equal(pickRearVariant(dhOnly29, { size: null, axle: '148', superboost: false, driver: 'mini hg' }).notListed, undefined);
  assert.equal(pickRearVariant(pages.alloy, { size: '26', axle: '148', superboost: false, driver: 'xd' }).notListed, undefined);
  assert.equal(pickRearVariant(pages.alloy, { size: '29', axle: '110', superboost: false, driver: 'xd' }).notListed, undefined);
  assert.equal(pickRearVariant(carbonOnly275sb, { size: '29', axle: '148', superboost: false, driver: 'banana' }).notListed, undefined);
  assert.equal(pickRearVariant(pages.legacy, { size: '27.5', axle: '157', superboost: true, driver: 'xd' }).notListed, undefined);
  assert.equal(pickRearVariant([], { size: '29', axle: '148', superboost: false, driver: 'xd' }).notListed, undefined);
});
test('freehub missing for a size that IS listed stays a problem, not "not listed"', () => {
  const r = pickRearVariant(dhOnly29, { size: '29', axle: '148', superboost: false, driver: 'xd' });
  assert.equal(r.ok, false);
  assert.equal(r.notListed, undefined);
});
test('stand-in for a wheel set that is not listed: sold out at the last price read; no last price = no stand-in', () => {
  const w = notListedWinner(140097);
  assert.equal(w.available, false);
  assert.equal(w.price, 140097);
  assert.equal(w.notListed, true);
  assert.equal(notListedWinner(0), null);
  assert.equal(notListedWinner(null), null);
  assert.equal(notListedWinner(undefined), null);
});
