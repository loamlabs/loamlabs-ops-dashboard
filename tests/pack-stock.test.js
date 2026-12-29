const test = require('node:test');
const assert = require('node:assert/strict');
const { packSizeOf, isVelonixRow, packStockMode, packStockDecision } = require('../lib/pack-stock');

const V = 'https://velonixcyclesupply.com/products/double-square-14g-14mm.js';
const nip = (n) => ({ title: `Sapim Aluminum Spoke Nipples - 14G - 16mm - Double Square (Pink / ${n})`, vendor_url: V, tags: ['spoke_nipples', 'nipples'] });
const jb = { title: 'Sapim Race J-Bend Spokes (Silver / 260mm / 38 Spokes)', vendor_url: 'https://velonixcyclesupply.com/products/race-j-bend-long-barrel-non-threaded-spokes', tags: ['j_bend', 'spokes'] };
const ask = (rule, o = {}) => packStockDecision({ rule, vendorInStock: false, shopifyQty: 0, policy: 'CONTINUE', mode: 'on', ...o });

test('pack size: the number at the end of the title, in a nipple pack or a spoke box; nothing when it is not clearly there', () => {
  assert.equal(packSizeOf(nip(100).title), 100); assert.equal(packSizeOf(nip(40).title), 40); assert.equal(packSizeOf(nip(80).title), 80);
  assert.equal(packSizeOf(jb.title), 38);
  for (const t of ['Sapim Brass Nipples - Hex Polyax (Hex Polyax HBT Coated Standard, 12 mm / Black)', 'Sapim Race (Black / 14mm)', 'No option', '', null, 'X (Pink / 0)', 'X (Pink / 100000)']) assert.equal(packSizeOf(t), null, String(t));
});
test('only rows read from velonixcyclesupply.com; mode off by default', () => {
  assert.equal(isVelonixRow({ vendor_url: V }), true); assert.equal(isVelonixRow({ vendor_url: 'https://www.velonixcyclesupply.com/x' }), true);
  assert.equal(isVelonixRow({ vendor_url: 'https://example.com/velonixcyclesupply.com' }), false); assert.equal(isVelonixRow({}), false);
  assert.equal(packStockMode({}), 'off'); assert.equal(packStockMode({ VELONIX_PACK_RULE: 'ON ' }), 'on'); assert.equal(packStockMode({ VELONIX_PACK_RULE: 'baseline' }), 'baseline'); assert.equal(packStockMode({ VELONIX_PACK_RULE: 'yes' }), 'off');
  assert.equal(ask(nip(100), { mode: 'off' }), null);
  assert.equal(ask({ ...nip(100), vendor_url: 'https://other.example/p.js' }), null);
});
test('the four review rows: vendor out of stock, my stock 0, open (CONTINUE) = close them, no approval', () => {
  for (const r of [nip(100), nip(40), nip(80)]) { const d = ask(r); assert.equal(d.stockAction, 'deny'); assert.equal(d.covered, false); }
  assert.equal(ask(jb), null, 'spoke sets are not pack-ruled; the old rule closes them at stock 0');
});
test('my stock covers the pack: Pink 40 with 40 stays open; Pink 100 needs 100, 99 closes', () => {
  assert.equal(ask(nip(40), { shopifyQty: 40 }), null);
  assert.equal(ask(nip(40), { shopifyQty: 41 }), null);
  assert.equal(ask(nip(40), { shopifyQty: 39 }).stockAction, 'deny');
  assert.equal(ask(nip(100), { shopifyQty: 99 }).stockAction, 'deny'); assert.equal(ask(nip(100), { shopifyQty: 100 }), null);
  assert.equal(ask(nip(100), { shopifyQty: 40 }).stockAction, 'deny', 'Pink 40 stock does not cover Pink 100');
});
test('a closed variant whose pack is now covered by my stock is opened again; already-closed and uncovered stays closed', () => {
  assert.equal(ask(nip(40), { policy: 'DENY', shopifyQty: 40 }).stockAction, 'continue');
  assert.equal(ask(nip(40), { policy: 'DENY', shopifyQty: 39 }), null);
  assert.equal(ask(nip(40), { policy: 'DENY', shopifyQty: 0 }), null);
});
test('vendor in stock, unread stock, no pack in the title, or the ignore tag: this rule says nothing', () => {
  assert.equal(ask(nip(40), { vendorInStock: true }), null);
  assert.equal(ask(nip(40), { shopifyQty: undefined }), null); assert.equal(ask(nip(40), { shopifyQty: NaN }), null);
  assert.equal(ask({ ...nip(40), title: 'Sapim Brass Nipples (Hex, 12 mm / Black)' }), null);
  assert.equal(ask({ ...nip(40), tags: ['watcher-ignore'] }), null);
});
test('baseline mode gives the same answer, marked baseline (sync.js then writes nothing)', () => {
  assert.equal(ask(nip(40), { mode: 'baseline' }).mode, 'baseline'); assert.equal(ask(nip(40), { mode: 'baseline' }).stockAction, 'deny');
});

test('spoke sets: 2 sets on hand, vendor out, open = nothing to do (was a would-close because 2 < 38 spokes)', () => {
  for (const n of [14, 18, 26, 38]) for (const q of [0, 1, 2, 5]) for (const policy of ['CONTINUE', 'DENY']) assert.equal(ask({ ...jb, title: `Sapim Race J-Bend Spokes (Silver / 260mm / ${n} Spokes)` }, { shopifyQty: q, policy }), null);
  assert.equal(ask({ ...jb, title: 'Sapim Race J-Bend Spokes (Silver / 260mm / 18 Spokes)' }, { shopifyQty: 2, mode: 'baseline' }), null);
  assert.equal(ask(nip(100), { shopifyQty: 2 }).stockAction, 'deny');   // nipple packs still follow the pack rule
});

test('the email line shows the mode the code read, never the raw text, and says so when the value is not recognised', () => {
  const { packStockModeLine } = require('../lib/pack-stock');
  assert.equal(packStockModeLine({ VELONIX_PACK_RULE: 'on' }), 'Velonix pack rule: on');
  assert.equal(packStockModeLine({ VELONIX_PACK_RULE: ' On ' }), 'Velonix pack rule: on');
  assert.equal(packStockModeLine({ VELONIX_PACK_RULE: 'baseline' }), 'Velonix pack rule: baseline');
  assert.match(packStockModeLine({}), /^Velonix pack rule: off \(the setting is empty or missing/);
  const bad = packStockModeLine({ VELONIX_PACK_RULE: '"on"' });
  assert.match(bad, /^Velonix pack rule: off \(.*does not recognise/);
  assert.doesNotMatch(bad, /"on"/);   // the raw text is never echoed
});
