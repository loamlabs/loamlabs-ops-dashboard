// One-off: render the System order list card as it is on main (defeec5, before scope "parts") for the existing System fixtures, saved as the golden HTML the tests compare against.
// Run from the repo root: node tests/fixtures/make-order-list-golden.js   (needs git; the tests themselves do not)
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const view = require('../../lib/order-sheet-view');
const F = require('./order-list-fixtures');
const { renderCard } = require('../helpers/render-card');

const ROOT = path.join(__dirname, '..', '..');
const file = path.join(ROOT, 'components', 'tabs', 'OrderListCard.js');
const mainSrc = execSync('git show defeec5:components/tabs/OrderListCard.js', { cwd: ROOT }).toString();
const cases = {
  twoWheel: { ol: view.buildOrderList(F.twoWheelList()) },
  twoWheelLabel: { ol: view.buildOrderList(F.twoWheelList()), label: 'Recalculated on 2026-11-13, may differ from what was sent' },
  oneWheel: { ol: view.buildOrderList(F.oneWheelList()) },
  prebuilt: { ol: view.buildOrderList(F.prebuiltList()) },
};
const out = {};
for (const [k, props] of Object.entries(cases)) out[k] = renderCard(file, props, mainSrc);
fs.writeFileSync(path.join(__dirname, 'order-list-golden-main-defeec5.json'), JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out).map((k) => k + ' ' + out[k].length).join(', '));
