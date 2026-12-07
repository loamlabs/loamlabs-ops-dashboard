// Run with: npm test   (no network; made-up fixtures)
// I9 BUILD GUIDE on the Order Sheet: Backend 1 sends wheel.guide = { title, lines, side } and sheet.guideHeading; the page draws it above that wheel's per-spoke list.
// Without those fields the page is exactly as on main 820c280. Also: the customer-spare numbers in the I9 list card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const view = require('../lib/order-sheet-view');
const F = require('./fixtures/order-list-fixtures');
const G = require('./fixtures/build-guide-fixtures');
const { renderSheet } = require('./helpers/render-sheet');
const { renderCard } = require('./helpers/render-card');

const ROOT = path.join(__dirname, '..');
const CARD = path.join(ROOT, 'components', 'tabs', 'OrderListCard.js');
const GOLD = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'order-sheet-golden-main-820c280.json'), 'utf8'));
const page = (state) => renderSheet(ROOT, { listStatus: 'present', ...state });
// the only difference from main in a sheet without a guide: the two new print-only style rules (.os-guide, .os-guide-beside)
const noGuideRule = (html) => html.replace(/\r?\n\s*\.os-guide(-beside)? \{[^}]*\}/g, '');
const unesc = (s) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const wheelHtml = (html, pos) => { const i = html.indexOf(`data-wheel="${pos}"`); const j = html.indexOf('data-wheel="', i + 12); return html.slice(i, j < 0 ? undefined : j); };

test('without guide fields the page is byte for byte what main shows, apart from the two new print style rules (System two wheels, System list, Standard)', () => {
  assert.equal((page({ sheet: F.systemSheet() }).match(/\.os-guide \{/g) || []).length, 1);
  assert.equal(noGuideRule(page({ sheet: G.twoWheelGuideSheet({ guide: false }) })), GOLD.twoWheel);
  assert.equal(noGuideRule(page({ sheet: G.twoWheelGuideSheet({ guide: false }), source: 'recalculated' })), GOLD.twoWheel, 'before Backend 1 deploys nothing changes');
  assert.equal(noGuideRule(page({ sheet: F.systemSheet() })), GOLD.systemPlain);
  assert.equal(noGuideRule(page({ sheet: F.standardSheet(), listStatus: 'not-applicable' })), GOLD.standard);
});

test('with a guide: each wheel shows its own heading, title and lines unchanged, above its per-spoke list', () => {
  const html = unesc(page({ sheet: G.twoWheelGuideSheet(), source: 'recalculated' }));
  assert.equal((html.match(/data-testid="build-guide"/g) || []).length, 2);
  for (const [pos, g, other] of [['front', G.FRONT, G.REAR], ['rear', G.REAR, G.FRONT]]) {
    const w = wheelHtml(html, pos);
    assert.ok(w.includes(G.HEADING) && w.includes(g.title));
    for (const line of g.lines) assert.ok(w.includes('>' + line + '<'), pos + ' line: ' + line);
    assert.ok(!w.includes(other.title));
    assert.ok(w.indexOf('data-testid="build-guide"') < w.indexOf('Per-spoke list ('), 'above the spoke list');
  }
});

test('the tension side is marked on that side\'s list heading only', () => {
  const html = page({ sheet: G.twoWheelGuideSheet() });
  assert.match(wheelHtml(html, 'front'), /Rotor side \(high tension\)<span data-testid="tension-side"> - tension side \(set this one\)<\/span>/);
  assert.match(wheelHtml(html, 'rear'), /Drive side \(high tension\)<span data-testid="tension-side">/);
  assert.equal((html.match(/data-testid="tension-side"/g) || []).length, 2);
});

test('guideOf: a Solix guide passes through; broken or empty values give nothing; a Standard sheet never shows a guide', () => {
  assert.deepEqual(view.guideOf(G.SOLIX), G.SOLIX);
  for (const bad of [null, undefined, 'x', {}, { lines: 'a' }, { lines: [] }, { lines: ['', 5, null] }]) assert.equal(view.guideOf(bad), null);
  assert.equal(view.guideOf({ title: 'T', lines: ['a'], side: 'left' }).side, '');
  const std = { ...F.standardSheet(), wheels: [{ position: 'front', guide: G.FRONT }] };
  assert.equal(view.guidesOf(std), null); assert.equal(view.buildView(std).wheels[0].guide, null);
  const noHeading = G.twoWheelGuideSheet(); delete noHeading.guideHeading;
  assert.equal(view.buildView(noHeading).guideHeading, 'I9 build guide');
});

test('a sheet saved before the guide existed: a button to recalculate; the recalculated guide shows above the wheels with its label; not offered otherwise', () => {
  const old = G.twoWheelGuideSheet({ guide: false });
  const asked = page({ sheet: old, source: 'saved' });
  assert.match(asked, /data-testid="guide-not-saved"/); assert.match(asked, /Show recalculated guide/); assert.ok(!asked.includes('data-testid="build-guide"'));
  const shown = unesc(page({ sheet: old, source: 'saved', freshGuide: { guides: view.guidesOf(G.twoWheelGuideSheet()), label: 'Recalculated on Dec 7, 2026, may differ from what was sent' } }));
  assert.equal((shown.match(/data-testid="build-guide"/g) || []).length, 2); assert.equal((shown.match(/data-testid="build-guide-label"/g) || []).length, 2);
  assert.match(wheelHtml(shown, 'rear'), /Hub shell: single dot = 148 Boost\./);
  assert.ok(!page({ sheet: G.twoWheelGuideSheet(), source: 'saved' }).includes('guide-not-saved'), 'a saved sheet that has the guide');
  assert.ok(!page({ sheet: F.standardSheet(), source: 'saved', listStatus: 'not-applicable' }).includes('guide-not-saved'), 'Standard');
  const src = fs.readFileSync(path.join(ROOT, 'components', 'tabs', 'OrderSheet.js'), 'utf8');
  assert.match(src, /order=\$\{n\}&fresh=1/); assert.match(src, /const guides = guidesOf\(body\.sheet\)/, 'only the guide of the fresh answer is used');
});

test('Copy as text carries the guide above the spoke list; unchanged without one', () => {
  const text = view.sheetToText(G.twoWheelGuideSheet());
  assert.ok(text.includes(G.HEADING + '\n' + G.FRONT.title + '\n' + G.FRONT.lines[0]));
  assert.ok(text.indexOf(G.REAR.title) < text.lastIndexOf('Spoke  Side   Color'));
  const without = view.sheetToText(G.twoWheelGuideSheet({ guide: false }));
  assert.ok(!without.includes('BUILD GUIDE'));
  assert.equal(text.split('\n').length - without.split('\n').length, (G.FRONT.lines.length + 4) + (G.REAR.lines.length + 4), 'only the guide blocks are added');
});

test('print: a wheel with pictures prints one whole copy beside its last picture (the screen block does not print); a wheel without pictures prints the block above its list', () => {
  const html = page({ sheet: G.twoWheelGuideSheet() });
  for (const pos of ['front', 'rear']) {
    const w = wheelHtml(html, pos);
    assert.match(w, /class="os-guide os-keep [^"]*no-print" data-testid="build-guide"/, 'screen block does not print');
    assert.match(w, /class="os-guide os-guide-beside os-keep hidden text-sm" data-testid="build-guide-paper"/);
    assert.ok(w.lastIndexOf('<figure') < w.indexOf('data-testid="build-guide-paper"') && w.indexOf('data-testid="build-guide-paper"') < w.indexOf('Per-spoke list ('), 'after the pictures, above the list');
    const g = pos === 'front' ? G.FRONT : G.REAR; const paper = unesc(w.slice(w.indexOf('data-testid="build-guide-paper"'), w.indexOf('data-testid="build-guide"')));
    for (const line of g.lines) assert.ok(paper.includes('>' + line + '<'), 'paper copy line: ' + line);
  }
  const noPics = G.twoWheelGuideSheet(); noPics.wheels.forEach((w) => { w.images = []; });
  const plain = page({ sheet: noPics });
  assert.ok(!plain.includes('build-guide-paper')); assert.match(plain, /class="os-guide os-keep [^"]*" data-testid="build-guide"/); assert.ok(!/no-print" data-testid="build-guide"/.test(plain));
  const src = fs.readFileSync(path.join(ROOT, 'components', 'tabs', 'OrderSheet.js'), 'utf8'); const css = src.slice(src.indexOf('<style>{`') + 9, src.indexOf('`}</style>')); const p = css.slice(css.indexOf('@media print'));
  assert.match(p, /.os-guide { font-size: 9pt;/); assert.match(p, /.os-guide-beside { display: block !important; float: left; width: 3.35in;/); assert.ok(!css.slice(0, css.indexOf('@media print')).includes('os-guide'));
});

test('privacy: the new field names pass the guard; nothing else of a guide object is shown; no price or discount words in what the page adds', () => {
  assert.deepEqual(view.findForbiddenKeys(G.twoWheelGuideSheet()), []);
  assert.deepEqual(view.findForbiddenKeys({ orderList: G.sparesList() }), [], 'customerSpares is not a customer field');
  const sheet = G.twoWheelGuideSheet(); sheet.wheels[0].guide.secretish = 'Pat Fake'; assert.ok(!JSON.stringify(view.buildView(sheet)).includes('Pat Fake'));
  const added = fs.readFileSync(path.join(ROOT, 'components', 'tabs', 'BuildGuide.js'), 'utf8') + G.HEADING + [G.FRONT, G.REAR, G.SOLIX].flatMap((g) => g.lines).join(' ');
  assert.ok(!/\$|price|discount|% off/i.test(added.replace(/\$\{[^}]*\}/g, '')));
});

test('customer spares in the I9 list card: counted per row, the sum reads right, one summary line; a list without them is unchanged', () => {
  const ol = view.buildOrderList(G.sparesList());
  assert.equal(ol.customerSpares, 6);
  assert.deepEqual(ol.dealer.sides[0].entries.map((e) => [e.color, e.n, e.spare, e.customerSpares, e.qty]), [['Black', 8, 1, 1, 10], ['Bronze', 8, 0, 2, 10]]);
  const html = renderCard(CARD, { ol });
  assert.match(html, /8 \+ 1 spare \+ 1 customer spare = 10/); assert.match(html, /8 \+ 2 customer spares = 10/); assert.match(html, />3 customer spares</);
  assert.match(html, /data-testid="customer-spares">Includes 6 customer spares \(counted in the rows below and in section C\)/);
  const plain = renderCard(CARD, { ol: view.buildOrderList(F.twoWheelList()) });
  assert.ok(!/customer spare/i.test(plain)); assert.match(plain, /8 \+ 1 spare = 9/);
});
