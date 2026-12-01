// Run with: npm test
// Wording of the Watcher email lines for changes the Watcher wrote by itself (tags auto-approve-oos / auto-approve-price): they say what happened, not "Auto-approved".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { autoStockLines, groupLines, priceLines, AUTO_STOCK_LABELS, AUTO_PRICE_LABEL } = require('../lib/watcher-safety');

const items = (product, action, n) => Array.from({ length: n }, () => ({ product, action }));

test('a close: label "Closed by the Watcher (no approval needed)", text line unchanged', () => {
    const r = autoStockLines(items('e*thirteen SYLVAN Sidekick Race Aluminum All Mountain Wheels', 'closed', 6));
    assert.deepEqual(r, [{ title: 'e*thirteen SYLVAN Sidekick Race Aluminum All Mountain Wheels: 6 colors closed', action: '📦 Closed by the Watcher (no approval needed)' }]);
});

test('a reopen: label "Reopened by the Watcher (no approval needed)"', () => {
    const r = autoStockLines(items('Phil Wood Classic Rear Hub', 'opened', 1));
    assert.deepEqual(r, [{ title: 'Phil Wood Classic Rear Hub: 1 color opened', action: '📦 Reopened by the Watcher (no approval needed)' }]);
});

test('closes and reopens on one product: one line (as before), label names both', () => {
    const r = autoStockLines([...items('Hub X', 'closed', 2), ...items('Hub X', 'opened', 1)]);
    assert.equal(r.length, 1);
    assert.equal(r[0].title, 'Hub X: 2 colors closed, 1 color opened');
    assert.equal(r[0].action, '📦 Closed and reopened by the Watcher (no approval needed)');
});

test('same number of lines, same order and same text as groupLines for any mix (only the label differs)', () => {
    const mix = [...items('A', 'closed', 3), ...items('B', 'opened', 2), ...items('C', 'closed', 1), ...items('B', 'closed', 1)];
    const old = groupLines(mix), now = autoStockLines(mix);
    assert.deepEqual(now.map((x) => x.title), old);
    assert.equal(autoStockLines([]).length, 0);
});

test('price line label: "Repriced by the Watcher (no approval needed)"; the line text from priceLines is untouched', () => {
    assert.equal(AUTO_PRICE_LABEL, '💲 Repriced by the Watcher (no approval needed)');
    assert.deepEqual(priceLines([{ product: 'P', from: 100, to: 105 }], 'repriced'), ['P: 1 variant repriced (for example $100.00 to $105.00)']);
});

test('sync.js uses the new labels and no email line still says Auto-approved', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'sync.js'), 'utf8');
    assert.match(src, /autoStockLines\(autoApprovedItems\)\.forEach\(\(l\) => stockChanges\.push\(l\)\)/);
    assert.match(src, /priceLines\(autoPriceItems, 'repriced'\)\.forEach\(\(l\) => stockChanges\.push\(\{ title: l, action: AUTO_PRICE_LABEL \}\)\)/);
    assert.ok(!/action: '[^']*Auto-approved/.test(src));
    assert.deepEqual(Object.values(AUTO_STOCK_LABELS).filter((x) => /Auto-approved/i.test(x)), []);
});
