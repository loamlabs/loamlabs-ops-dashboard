// Run with: npm test   (no network; made-up fixtures)
// ORDER-LIST-PARTS: a Standard order with I9 hubs or rims gets orderList.scope "parts" from Backend 1; the card is titled "I9 parts to order" and shows only D hubs and E rims.
// System lists (scope "system" or no scope at all) must render byte for byte as on main defeec5 (golden HTML from tests/fixtures/make-order-list-golden.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const view = require('../lib/order-sheet-view');
const F = require('./fixtures/order-list-fixtures');
const { renderCard } = require('./helpers/render-card');

const ROOT = path.join(__dirname, '..');
const CARD = path.join(ROOT, 'components', 'tabs', 'OrderListCard.js');
const GOLD = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'order-list-golden-main-defeec5.json'), 'utf8'));
const render = (ol, label) => renderCard(CARD, label ? { ol, label } : { ol });
const SPOKE_BITS = ['A. PRE-BUILT', 'B. SPOKES', 'C. SPOKES', 'No safe cart link', 'Open I9 cart link', 'THE LINK ADDS', 'Check the cart', 'No spokes on the dealer list', '<table', 'I9 order list', 'dealer list snapshot'];

test('System list unchanged byte for byte: no scope (live API today) and scope "system" render exactly the main HTML', () => {
  const cases = { twoWheel: [F.twoWheelList()], twoWheelLabel: [F.twoWheelList(), 'Recalculated on 2026-11-13, may differ from what was sent'], oneWheel: [F.oneWheelList()], prebuilt: [F.prebuiltList()] };
  for (const [k, [list, label]] of Object.entries(cases)) {
    assert.equal(list.scope, undefined, 'the existing fixtures carry no scope');
    assert.equal(render(view.buildOrderList(list), label), GOLD[k], k + ' (no scope)');
    assert.equal(render(view.buildOrderList({ ...list, scope: 'system' }), label), GOLD[k], k + ' (scope system)');
  }
  for (const odd of [null, '', 'PARTS', 'other', 1]) assert.equal(view.buildOrderList({ ...F.twoWheelList(), scope: odd }).scope, 'system', String(odd));
  assert.equal(view.buildView(F.systemSheet()).orderList.scope, 'system');
});

test('#1485-like (two I9 hubs, customer rims): title "I9 parts to order", D hubs only, no A/B/C, no cart area, no empty E, Copy as text = orderList.text', () => {
  const v = view.buildView(F.standardPartsSheet());
  assert.equal(v.orderListStatus, 'present'); assert.equal(v.orderList.scope, 'parts'); assert.equal(v.orderList.text, F.PARTS_TEXT_1485);
  const html = render(v.orderList);
  assert.match(html, />I9 parts to order</); assert.match(html, /D\. HUBS \(from I9\)/);
  assert.match(html, /Front: Industry Nine Hydra2 Front Hub - 6-Bolt \(32h \/ Silver \/ 15x110mm\)/); assert.match(html, /Rear: Industry Nine Hydra2 Rear Hub - 6-Bolt \(32h \/ Silver \/ 12x148mm\), driver XD/);
  assert.ok(!html.includes('E. RIMS'), 'no empty rims section'); for (const s of SPOKE_BITS) assert.ok(!html.includes(s), 'must not show: ' + s);
  assert.match(html, />Copy as text</); assert.equal((html.match(/<li>/g) || []).length, 2);
});

test('hub plus rim on one wheel, nothing I9 on the other: only those lines, I9 code shown once', () => {
  const html = render(view.buildView(F.standardPartsSheet(F.partsHubRimList())).orderList);
  assert.match(html, /D\. HUBS/); assert.match(html, /E\. RIMS/);
  assert.match(html, /Rear: We Are One TRIAD Carbon Rim \(Enduro\) - 29&quot;, 32h \(I9 code TR303\)/); assert.equal((html.match(/I9 code/g) || []).length, 1);
  assert.equal((html.match(/<li>/g) || []).length, 2); assert.ok(!html.includes('Front:')); for (const s of SPOKE_BITS) assert.ok(!html.includes(s), s);
});

test('rim only: E shown, no empty D', () => {
  const html = render(view.buildView(F.standardPartsSheet(F.partsRimOnlyList())).orderList);
  assert.match(html, /E\. RIMS/); assert.ok(!html.includes('D. HUBS')); assert.match(html, /Front: Industry Nine Enduro 305 Aluminum Rim - 29&quot;, 32h/);
  for (const s of SPOKE_BITS) assert.ok(!html.includes(s), s);
});

test('customer-supplied rim rows from Backend 1 show with the System wording; a parts list with nothing in D or E says so instead of empty tables', () => {
  const l = F.partsList({ hubs: [{ position: 'front', text: 'Industry Nine Hydra2 Front Hub - 6-Bolt (32h / Silver / 15x110mm)', customerSupplied: false }], rims: [{ position: 'front', text: 'Customer rim', customerSupplied: true, i9Code: '' }] });
  assert.match(render(view.buildOrderList(l)), /Front: Customer rim \(customer supplied\)/);
  const empty = render(view.buildOrderList(F.partsList()));
  assert.match(empty, /No I9 hubs or rims in this order\./); assert.ok(!empty.includes('<ul'));
});

test('recalculated (fresh=1) parts list keeps its label; the recalculated path uses the same card', () => {
  const html = render(view.buildOrderList(F.parts1485List()), 'Recalculated on 2026-12-02, may differ from what was sent');
  assert.match(html, />I9 parts to order</); assert.match(html, /may differ from what was sent/);
});

test('not-applicable Standard order unchanged: quiet line kept, no card', () => {
  const v = view.buildView(F.standardSheet()); assert.equal(v.orderListStatus, 'not-applicable'); assert.equal(v.orderList, null);
  const src = fs.readFileSync(path.join(ROOT, 'components', 'tabs', 'OrderSheet.js'), 'utf8');
  assert.match(src, /view\.orderListStatus === 'not-applicable' \? <p className="os-sec text-xs text-zinc-500 no-print" data-testid="order-list-na">Standard builds have no I9 order list\.<\/p>/);
});

test('privacy: a customer value hidden in a parts list never shows and the forbidden-key guard blocks it', () => {
  const C = { email: 'buyer@example.test', name: 'Pat Fake' };
  const sheet = F.standardPartsSheet(); sheet.orderList.sections.hubs.wheels[0].email = C.email; sheet.orderList.customer_note = C.name; sheet.orderList.sections.rims.customer = { name: C.name };
  const v = view.buildView(sheet); const out = JSON.stringify(v) + render(v.orderList);
  for (const x of Object.values(C)) assert.ok(!out.includes(x), 'leaked: ' + x);
  assert.ok(view.findForbiddenKeys(sheet).length >= 2); assert.deepEqual(view.findForbiddenKeys(F.standardPartsSheet()), []);
});

test('print: the parts card is not forced onto one page (no os-keep on the section); each small block stays whole', () => {
  const html = render(view.buildOrderList(F.partsHubRimList()));
  assert.match(html, /^<section class="os-sec os-ol /); assert.ok(!/^<section class="[^"]*os-keep/.test(html));
  assert.equal((html.match(/class="os-keep"/g) || []).length, 2); assert.match(html, /class="no-print /, 'the copy button does not print');
});
