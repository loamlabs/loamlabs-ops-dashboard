// One-off: render the Order Sheet tab as it is on main (820c280, before the build guide) for sheets WITHOUT a guide; the tests compare the new code against this HTML.
// Run from the repo root with a scratch folder:  NODE_PATH=<repo>/node_modules node tests/fixtures/make-order-sheet-golden.js <empty scratch dir>   (needs git; the tests do not)
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.resolve(process.argv[2]);
for (const f of ['components/tabs/OrderSheet.js', 'components/tabs/OrderListCard.js', 'lib/order-sheet-view.js']) {
  fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
  fs.writeFileSync(path.join(OUT, f), execSync('git show 820c280:' + f, { cwd: ROOT }));
}
const { renderSheet } = require('../helpers/render-sheet');
const F = require('./order-list-fixtures');
const G = require('./build-guide-fixtures');
const cases = {
  twoWheel: { sheet: G.twoWheelGuideSheet({ guide: false }), listStatus: 'present' },
  systemPlain: { sheet: F.systemSheet(), listStatus: 'present' },
  standard: { sheet: F.standardSheet(), listStatus: 'not-applicable' },
};
const out = {};
for (const [k, state] of Object.entries(cases)) out[k] = renderSheet(OUT, state);
fs.writeFileSync(path.join(__dirname, 'order-sheet-golden-main-820c280.json'), JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out).map((k) => `${k} ${out[k].length}`).join(', '));
