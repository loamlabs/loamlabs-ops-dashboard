// Run with: npm test   (no network; made-up fixtures)
// The Order Sheet has NO build guide: it renders as before the guide (820c280), and guide fields left on a saved sheet are ignored.
// Also: the customer-spare numbers in the I9 list card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const view = require('../lib/order-sheet-view');
const F = require('./fixtures/order-list-fixtures');
const G = require('./fixtures/two-wheel-fixtures');
const { renderSheet } = require('./helpers/render-sheet');
const { renderCard } = require('./helpers/render-card');

const ROOT = path.join(__dirname, '..');
const CARD = path.join(ROOT, 'components', 'tabs', 'OrderListCard.js');
const GOLD = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'order-sheet-golden-main-820c280.json'), 'utf8'));
const page = (state) => renderSheet(ROOT, { listStatus: 'present', ...state });
const lf = (s) => s.replace(/\r\n/g, '\n');

test('the page is byte for byte what it was before the guide (System two wheels, System list, Standard)', () => {
  assert.equal(lf(page({ sheet: G.twoWheelSheet() })), lf(GOLD.twoWheel));
  assert.equal(lf(page({ sheet: F.systemSheet() })), lf(GOLD.systemPlain));
  assert.equal(lf(page({ sheet: F.standardSheet(), listStatus: 'not-applicable' })), lf(GOLD.standard));
});

test('a saved sheet that still carries guide fields shows none of it, on the page or in Copy as text', () => {
  const old = G.twoWheelSheet({ leftoverGuide: true });
  assert.equal(lf(page({ sheet: old })), lf(GOLD.twoWheel));
  assert.ok(!view.sheetToText(old).includes('LEFTOVER'));
  assert.equal(view.sheetToText(old), view.sheetToText(G.twoWheelSheet()));
  assert.ok(!JSON.stringify(view.buildView(old)).includes('LEFTOVER'));
});

test('customer spares in the I9 list card: counted per row, the sum reads right, one summary line; a list without them is unchanged', () => {
  assert.deepEqual(view.findForbiddenKeys({ orderList: G.sparesList() }), [], 'customerSpares is not a customer field');
  const ol = view.buildOrderList(G.sparesList());
  assert.equal(ol.customerSpares, 6);
  assert.deepEqual(ol.dealer.sides[0].entries.map((e) => [e.color, e.n, e.spare, e.customerSpares, e.qty]), [['Black', 8, 1, 1, 10], ['Bronze', 8, 0, 2, 10]]);
  const html = renderCard(CARD, { ol });
  assert.match(html, /8 \+ 1 spare \+ 1 customer spare = 10/); assert.match(html, /8 \+ 2 customer spares = 10/); assert.match(html, />3 customer spares</);
  assert.match(html, /data-testid="customer-spares">Includes 6 customer spares \(counted in the rows below and in section C\)/);
  const plain = renderCard(CARD, { ol: view.buildOrderList(F.twoWheelList()) });
  assert.ok(!/customer spare/i.test(plain)); assert.match(plain, /8 \+ 1 spare = 9/);
});
