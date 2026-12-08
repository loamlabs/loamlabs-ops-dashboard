// tests/alpina-long-barrel.test.js  The long Alpina lengths (312 to 338 mm on the builder product alpina-extralight-round-j-bend) follow Hoss's 340 mm Long Barrel stock (a 9th, optional page).
// Every branch: page missing, too old, unreadable, stock below the number, stock enough with Jerry's go switch off, stock enough with it on, one colour out but not the other;
// the guards (only matched variants count in the share); and the side effects (nothing else moves; only inventoryPolicy is ever written). No network. Fixtures are made-up numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../lib/alpina-hoss');
const P = require('../lib/alpina-hoss-pages');
const C = require('../lib/alpina-hoss-cli');

const FX = path.join(__dirname, 'fixtures', 'alpina');
const LB = A.LONG_BARREL;
const KEYS = Object.keys(A.HOSS_PAGES);
const NOW = new Date('2026-12-08T15:40:00Z');
const daysAgo = (d) => new Date(NOW.getTime() - d * 864e5);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'alpina-long-'));
const html = (k) => fs.readFileSync(path.join(FX, k + '.html'), 'utf8');
const pagesAll = () => Object.fromEntries(KEYS.map((k) => [k, A.parseHossPage(html(k))]));
const store0 = () => JSON.parse(fs.readFileSync(path.join(FX, 'store.json'), 'utf8'));
const enc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const LONG_LENGTHS = []; for (let l = LB.minMm; l <= LB.maxMm; l += 2) LONG_LENGTHS.push(l);

// a Long Barrel page as Hoss shows it: 340 mm rows with the given stock (null = leave that colour's 340 mm row out), plus the shorter barrel lengths
function lbHtml(black, silver, opts = {}) {
    const row = (color, len, qty) => ({ attributes: { attribute_color: color, attribute_length: len + 'mm' }, availability_html: qty ? `<p class="stock in-stock">${qty} in stock</p>` : '<p class="stock out-of-stock">Out of stock</p>', is_in_stock: qty > 0, max_qty: qty || '', sku: `FAKE-lbnt-${color[0]}${len}`, variation_id: len + (color === 'Black' ? 1 : 2) });
    const list = [row('Silver', 310, 120), row('Black', 310, 20), row('Silver', 270, 900), row('Black', 270, 400)];
    if (silver !== null) list.unshift(row('Silver', 340, silver)); if (black !== null) list.unshift(row('Black', 340, black));
    if (opts.conflict) list.find((v) => v.attributes.attribute_color === opts.conflict && v.attributes.attribute_length === '340mm').is_in_stock = false;   // text says "N in stock", flag says no: unknown
    return '<!doctype html><html><head><title>Alpina Extralite Round J-Bend LBNT – Hoss Active Sports Group</title></head><body><form class="variations_form cart" data-product_variations="' + enc(JSON.stringify(list)) + '"></form></body></html>';
}
const lb = (black, silver, opts) => ({ status: 'ok', page: A.parseHossPage(lbHtml(black, silver, opts)) });

// our store with the 28 long variants on the builder product (policy as given: 'DENY' = closed, the way Agent C creates them)
function storeLong(policy = 'DENY', perColor = {}) {
    const s = store0(); const p = s.find((x) => x.handle === LB.builder);
    for (const color of A.COLORS) for (const l of LONG_LENGTHS) p.variants.push({ id: `L${color[0]}${l}`, policy: perColor[color] || policy, opts: { Color: color, Length: l + 'mm' } });
    return s;
}
// the same store after one accepted run of the 8 pages (so the 8 pages propose 0 changes): what "today" looks like
function settled(store) { const r = A.plan({ pages: pagesAll(), store, cfg: { flipCapMin: 99999 } }); const to = new Map(r.flips.map((f) => [f.id, f.to])); for (const p of store) for (const v of p.variants) if (to.has(v.id)) v.policy = to.get(v.id); return store; }
const BIG = { flipCapMin: 99999 };
const longFlips = (r) => r.flips.filter((f) => f.long);
const ids = (r, to, color) => r.flips.filter((f) => f.long && f.to === to && (!color || f.color === color)).map((f) => f.lengthMm);

// ---------------- the page ----------------
test('the Long Barrel page is found by its title and is NEVER taken for the normal Extralite Round J-Bend page; other Long Barrel pages are not ours', () => {
    assert.equal(A.pageKeyFromTitle('Alpina Extralite Round J-Bend LBNT – Hoss Active Sports Group'), LB.key);
    assert.equal(A.pageKeyFromTitle('Alpina Extralite Round J-Bend Long Barrel'), LB.key);
    assert.equal(A.pageKeyFromTitle('Alpina Extralite Round J-Bend – Hoss Active Sports Group'), 'extralite-round-j-bend');
    for (const t of ['Alpina Extralite Aero J-Bend LBNT', 'Alpina Extralite Round Straight-Pull LBNT', 'Alpina Ultralite Round J-Bend LBNT', 'Alpina Extralite Aero Straight-Pull LBNT – Hoss']) assert.equal(A.pageKeyFromTitle(t), null, t);
    assert.equal(LB.path, '/product/alpina-extralite-round-j-bend-lbnt/'); assert.equal(LB.builder, 'alpina-extralight-round-j-bend'); assert.ok(!(LB.key in A.HOSS_PAGES)); assert.equal(KEYS.length, 8);
});
test('the fixture page parses (10 rows, J-bend); the 340 mm rows give the stock per colour: Black 500, Silver 0', () => {
    const p = A.parseHossPage(html(LB.key)); assert.equal(p.ok, true); assert.equal(p.pageKey, LB.key); assert.equal(p.rows.length, 10); assert.ok(p.rows.every((r) => r.hubType === 'j-bend'));
    const s = A.longBarrelStock({ status: 'ok', page: p }); assert.equal(s.usable, true); assert.deepEqual(s.byColor, { Black: 500, Silver: 0 });
});
test('the number: a colour needs 36 of the 340 mm by default (a full 36-spoke wheel); it is a config value; the go switch is OFF by default', () => {
    assert.equal(A.DEFAULTS.longMinStock, 36); assert.equal(A.DEFAULTS.longOpen, false);
});

// ---------------- every branch of the rule ----------------
test('page MISSING: the long variants are left exactly as they are (closed stay closed, open stay open), also with the go switch on', () => {
    for (const longOpen of [false, true]) for (const policy of ['DENY', 'CONTINUE']) {
        for (const longBarrel of [null, undefined, { status: 'missing' }]) { const r = A.plan({ pages: pagesAll(), store: storeLong(policy), cfg: { ...BIG, longOpen }, longBarrel }); assert.equal(longFlips(r).length, 0); assert.equal(r.long.status, 'missing'); assert.equal(r.long.variants, 28); assert.equal(r.long.left, 28); assert.equal(r.long.openNow, policy === 'CONTINUE' ? 28 : 0); }
    }
});
test('page TOO OLD or UNREADABLE: left exactly as they are; a colour whose 340 mm row is missing or contradicts itself is unknown and left alone while the other colour is still handled', () => {
    for (const status of ['stale', 'unreadable']) { const r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: { ...BIG, longOpen: true }, longBarrel: { status, reason: 'x', page: null } }); assert.equal(longFlips(r).length, 0); assert.equal(r.long.left, 28); assert.equal(r.long.status, status); }
    // a page that does not parse, or a page of another product handed in by mistake
    for (const page of [A.parseHossPage('<title>Alpina Extralite Round J-Bend LBNT – Hoss</title><p>log in</p>'), A.parseHossPage(html('extralite-round-j-bend')), A.parseHossPage(lbHtml(null, null))]) { const r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: { ...BIG, longOpen: true }, longBarrel: { status: 'ok', page } }); assert.equal(longFlips(r).length, 0); assert.equal(r.long.usable, false); assert.equal(r.long.left, 28); }
    // Silver 340 mm row not on the page: Silver unknown (left), Black (0 in stock) closes
    let r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: { ...BIG, longOpen: true }, longBarrel: lb(0, null) }); assert.deepEqual(ids(r, 'DENY', 'Black'), LONG_LENGTHS); assert.equal(ids(r, 'DENY', 'Silver').length, 0); assert.equal(r.long.byColor.Silver.left, 14);
    // Black row says "500 in stock" but the page flag says not in stock: unknown, never acted on
    r = A.plan({ pages: pagesAll(), store: storeLong('DENY'), cfg: { ...BIG, longOpen: true }, longBarrel: lb(500, 500, { conflict: 'Black' }) }); assert.equal(ids(r, 'CONTINUE', 'Black').length, 0); assert.deepEqual(ids(r, 'CONTINUE', 'Silver'), LONG_LENGTHS); assert.equal(r.long.stock.Black, null);
});
test('stock BELOW the number: open long variants close, with the go switch off as well as on (closing is always allowed); 35 closes, 36 does not; the number is configurable', () => {
    for (const longOpen of [false, true]) { const r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: { ...BIG, longOpen }, longBarrel: lb(35, 0) }); assert.equal(longFlips(r).length, 28); assert.ok(longFlips(r).every((f) => f.from === 'CONTINUE' && f.to === 'DENY' && f.handle === LB.builder)); assert.match(longFlips(r)[0].why, /Hoss 340 mm Long Barrel Black 35 < 36/); assert.equal(r.long.close, 28); assert.equal(r.long.openAfter, 0); }
    let r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: BIG, longBarrel: lb(36, 36) }); assert.equal(longFlips(r).length, 0); assert.equal(r.long.openAfter, 28);
    r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: { ...BIG, longMinStock: 72 }, longBarrel: lb(71, 72) }); assert.deepEqual(ids(r, 'DENY', 'Black'), LONG_LENGTHS); assert.equal(ids(r, 'DENY', 'Silver').length, 0);
    // already closed and below the number: nothing to do
    r = A.plan({ pages: pagesAll(), store: storeLong('DENY'), cfg: { ...BIG, longOpen: true }, longBarrel: lb(0, 10) }); assert.equal(longFlips(r).length, 0);
});
test('stock ENOUGH, go switch OFF: closed long variants stay CLOSED (reported as waiting for the switch); nothing opens, whatever Hoss has', () => {
    const r = A.plan({ pages: pagesAll(), store: storeLong('DENY'), cfg: BIG, longBarrel: lb(672, 5000) });
    assert.equal(longFlips(r).length, 0); assert.equal(r.flips.filter((f) => f.to === 'CONTINUE').length, 0); assert.equal(r.long.waiting, 28); assert.equal(r.long.goSwitch, false); assert.equal(r.long.openAfter, 0); assert.equal(r.totals.longOpen, 0);
});
test('stock ENOUGH, go switch ON: the closed long variants of that colour open, all 14 lengths 312 to 338', () => {
    const r = A.plan({ pages: pagesAll(), store: storeLong('DENY'), cfg: { ...BIG, longOpen: true }, longBarrel: lb(672, 36) });
    assert.deepEqual(ids(r, 'CONTINUE', 'Black'), LONG_LENGTHS); assert.deepEqual(ids(r, 'CONTINUE', 'Silver'), LONG_LENGTHS); assert.equal(r.totals.longOpen, 28); assert.match(longFlips(r)[0].why, /Hoss 340 mm Long Barrel Black 672 >= 36/); assert.ok(longFlips(r).every((f) => f.from === 'DENY' && f.kind === 'builder' && f.bundle === null));
});
test('one colour OUT but not the other (the fixture: Black 500, Silver 0): closed + switch on = only Black opens; open = only Silver closes; switch off = Black stays closed', () => {
    const page = { status: 'ok', page: A.parseHossPage(html(LB.key)) };
    let r = A.plan({ pages: pagesAll(), store: storeLong('DENY'), cfg: { ...BIG, longOpen: true }, longBarrel: page }); assert.deepEqual(ids(r, 'CONTINUE', 'Black'), LONG_LENGTHS); assert.equal(longFlips(r).filter((f) => f.color === 'Silver').length, 0);
    r = A.plan({ pages: pagesAll(), store: storeLong('CONTINUE'), cfg: BIG, longBarrel: page }); assert.deepEqual(ids(r, 'DENY', 'Silver'), LONG_LENGTHS); assert.equal(longFlips(r).filter((f) => f.color === 'Black').length, 0);
    r = A.plan({ pages: pagesAll(), store: storeLong('DENY'), cfg: BIG, longBarrel: page }); assert.equal(longFlips(r).length, 0); assert.equal(r.long.byColor.Black.waiting, 14); assert.equal(r.long.byColor.Silver.waiting, 0);
    // mixed start: Black open, Silver closed, switch on: nothing to do
    r = A.plan({ pages: pagesAll(), store: storeLong('DENY', { Black: 'CONTINUE' }), cfg: { ...BIG, longOpen: true }, longBarrel: page }); assert.equal(longFlips(r).length, 0);
});
test('only the 28 are long: 340 mm, an odd length, 310 mm, or a long length on another product are not driven by the Long Barrel page (unmatched, never touched)', () => {
    const s = storeLong('DENY'); const b = s.find((x) => x.handle === LB.builder); b.variants.push({ id: 'X340', policy: 'DENY', opts: { Color: 'Black', Length: '340mm' } }, { id: 'X313', policy: 'DENY', opts: { Color: 'Black', Length: '313mm' } });
    s.find((x) => x.handle === 'alpina-ultralight-round-j-bend').variants.push({ id: 'U312', policy: 'DENY', opts: { Color: 'Black', Length: '312mm' } });
    s.find((x) => x.handle === 'alpina-extralite-round-j-bend-spokes').variants.push({ id: 'R312', policy: 'DENY', opts: { Color: 'Black', Length: '312mm', 'Spoke Count': '14 Spokes' } });
    const r = A.plan({ pages: pagesAll(), store: s, cfg: { ...BIG, longOpen: true }, longBarrel: lb(672, 672) });
    assert.equal(longFlips(r).length, 28); for (const id of ['X340', 'X313', 'U312', 'R312']) assert.ok(!r.flips.some((f) => f.id === id), id); assert.equal(r.long.variants, 28);
    assert.equal(r.unmatched[LB.builder].length, 2); assert.equal(r.unmatched['alpina-ultralight-round-j-bend'].length, 1); assert.equal(r.unmatched['alpina-extralite-round-j-bend-spokes'].length, 1);
    assert.equal(A.isLongVariant({ lengthMm: 312, placeholder: false }, LB.builder, 'builder'), true); assert.equal(A.isLongVariant({ lengthMm: 310 }, LB.builder, 'builder'), false); assert.equal(A.isLongVariant({ lengthMm: 338 }, LB.builder, 'retail'), false);
});

// ---------------- the guards: only matched variants count in the share ----------------
const zeroPage = (pages, k) => ({ ...pages[k], rows: pages[k].rows.map((r) => ({ ...r, stockQty: 0, kind: 'out-of-stock' })) });
test('guard "would close the whole product" still triggers with 28 OPEN long variants on the product (they do not count as orderable in the share)', () => {
    const pages = pagesAll(); const p2 = { ...pages, 'extralite-round-j-bend': zeroPage(pages, 'extralite-round-j-bend') };
    for (const longBarrel of [null, lb(672, 672)]) {
        const r = A.plan({ pages: p2, store: storeLong('CONTINUE'), cfg: BIG, longBarrel }); const st = r.perProduct[LB.builder];
        assert.match(st.held, /would close the whole product/); assert.equal(st.orderableAfter, 28); assert.equal(st.mAfter, 0); assert.equal(st.shareAfter, 0);
        assert.equal(r.flips.filter((f) => f.handle === LB.builder && !f.long).length, 0); assert.ok(r.held.some((h) => h.handle === LB.builder));
    }
});
test('guard "under 3 percent orderable" still triggers with 28 open long variants; without the fix the 28 would have hidden it', () => {
    const pages = pagesAll(); const z = zeroPage(pages, 'extralite-round-j-bend'); z.rows[z.rows.findIndex((r) => r.lengthMm === 280 && r.color === 'Black')].stockQty = 500;   // one length left: 1 of 52 = 1.9%
    const r = A.plan({ pages: { ...pages, 'extralite-round-j-bend': z }, store: storeLong('CONTINUE'), cfg: BIG, longBarrel: lb(672, 672) }); const st = r.perProduct[LB.builder];
    assert.equal(st.mAfter, 1); assert.match(st.held, /only 1\.9% would stay orderable: looks like a bad parse/); assert.equal(st.orderableAfter / st.variants > 0.03, true);   // the old sum (29 of 80) would have passed
});
test('the 30 percent drop guard and the change cap are kept: the drop is measured on matched variants; long changes count toward the cap; a held product still lets its long variants close', () => {
    const pages = pagesAll(); const base = A.plan({ pages, store: storeLong('CONTINUE'), cfg: BIG, longBarrel: lb(672, 672) }); const share = base.perProduct[LB.builder].shareAfter;
    assert.equal(share, A.plan({ pages, store: store0(), cfg: BIG }).perProduct[LB.builder].shareAfter);   // the share of the product is the same with or without the long variants
    const r = A.plan({ pages, store: storeLong('CONTINUE'), cfg: BIG, state: { lastShare: { [LB.builder]: Math.min(1, share + 0.35) } }, longBarrel: lb(0, 0) }); const st = r.perProduct[LB.builder];
    assert.match(st.held, /orderable share would fall from/); assert.equal(r.flips.filter((f) => f.handle === LB.builder && !f.long).length, 0); assert.equal(longFlips(r).length, 28);   // the product's own closes are held; the long ones (another page) still close
    // the cap: 40 changes at least; 28 long closes alone are under it, a full first run is over it
    const s = settled(storeLong('CONTINUE')); let c = A.plan({ pages, store: s, longBarrel: lb(0, 0) }); assert.equal(c.flips.length, 28); assert.equal(c.overCap, false); assert.equal(c.ok, true);
    c = A.plan({ pages, store: s, cfg: { flipCapMin: 10, flipCapPct: 0.001 }, longBarrel: lb(0, 0) }); assert.equal(c.overCap, true); assert.equal(c.ok, false); assert.match(c.blocked[0], /28 changes proposed, the limit is 10/);
});

// ---------------- side effects ----------------
test('nothing else moves: with the 28 long variants and the Long Barrel page, every other variant of all 15 products gets exactly the same plan as before (retail bundles, the other 7 builder products, the share state)', () => {
    const pages = pagesAll(); const before = A.plan({ pages, store: store0(), cfg: BIG });
    for (const [policy, longBarrel, longOpen] of [['DENY', null, false], ['DENY', lb(672, 0), false], ['DENY', lb(672, 0), true], ['CONTINUE', lb(0, 0), false]]) {
        const after = A.plan({ pages, store: storeLong(policy), cfg: { ...BIG, longOpen }, longBarrel });
        assert.deepEqual(after.flips.filter((f) => !f.long), before.flips); assert.deepEqual(after.held, before.held); assert.equal(after.totals.variantsMatched, before.totals.variantsMatched); assert.equal(after.cap, before.cap);
        assert.deepEqual(A.shareState(after.perProduct), A.shareState(before.perProduct)); assert.deepEqual(after.unmatched, before.unmatched); assert.deepEqual(after.hossOnly, before.hossOnly);
        for (const h of Object.keys(before.perProduct)) { if (h === LB.builder) continue; assert.deepEqual(after.perProduct[h], before.perProduct[h], h); }
        const a = after.perProduct[LB.builder], b = before.perProduct[LB.builder]; for (const k of ['matched', 'open', 'close', 'leave', 'unmatched', 'unknown', 'mNow', 'mAfter', 'shareAfter', 'shareNow', 'held']) assert.deepEqual(a[k], b[k], k); assert.equal(a.long, 28); assert.equal(a.variants, b.variants + 28);
        assert.ok(longFlips(after).every((f) => f.handle === LB.builder));
    }
});

// ---------------- the pages folder (9th page, optional) ----------------
function folder(o = {}) {   // the 8 pages (age o.age, default 0.5 days) and, unless o.lb === false, the Long Barrel page (o.lbHtml, age o.lbAge)
    const d = tmp(); const put = (name, text, age) => { const f = path.join(d, name); fs.writeFileSync(f, text); const w = daysAgo(age); fs.utimesSync(f, w, w); };
    for (const k of KEYS) put(k + '.html', html(k), o.age === undefined ? 0.5 : o.age);
    if (o.lb !== false) put(o.lbName || 'Alpina Extralite Round J-Bend LBNT – Hoss Active Sports Group.html', o.lbHtml || html(LB.key), o.lbAge === undefined ? 0.5 : o.lbAge);
    return d;
}
test('pages folder: the 9th page is found by its title, same age rule; missing, too old or half-saved it NEVER stops the 8 pages (the run is ok, the long variants are left alone)', () => {
    let ev = P.evaluatePages({ dir: folder(), now: NOW }); assert.equal(ev.status, 'ok'); assert.equal(Object.keys(ev.pages).length, 8); assert.equal(ev.longBarrel.status, 'ok'); assert.deepEqual(ev.longBarrel.stock, { Black: 500, Silver: 0 }); assert.equal(ev.pages['extralite-round-j-bend'].rows.length, 192);
    ev = P.evaluatePages({ dir: folder({ lb: false }), now: NOW }); assert.equal(ev.status, 'ok'); assert.equal(ev.longBarrel.status, 'missing');
    ev = P.evaluatePages({ dir: folder({ lbAge: 4.1 }), now: NOW }); assert.equal(ev.status, 'ok'); assert.equal(ev.longBarrel.status, 'stale'); assert.match(ev.longBarrel.reason, /4\.1 days old \(limit 4 days\)/); assert.equal(ev.longBarrel.page, null);
    assert.equal(P.evaluatePages({ dir: folder({ lbAge: 3.9 }), now: NOW }).longBarrel.status, 'ok');
    for (const bad of ['<title>Alpina Extralite Round J-Bend LBNT – Hoss</title><p>Please log in</p>', '<title>Alpina Extralite Round J-Bend LBNT – Hoss</title><form data-product_variations="[]"></form>', lbHtml(null, null)]) { ev = P.evaluatePages({ dir: folder({ lbHtml: bad }), now: NOW }); assert.equal(ev.status, 'ok'); assert.equal(ev.longBarrel.status, 'unreadable'); assert.equal(ev.longBarrel.page, null); }
    // the 8 pages too old: the run stops as before, whatever the 9th page says
    ev = P.evaluatePages({ dir: folder({ age: 5 }), now: NOW }); assert.equal(ev.status, 'stopped'); assert.equal(ev.kind, 'stale');
});
test('pages folder: a NEWER Long Barrel file never replaces the normal Extralite Round J-Bend page; the scheduled gates look at the 8 pages only; a change of the 340 mm stock changes the fingerprint', () => {
    const d = folder({ age: 1, lbAge: 0.1 }); const ev = P.evaluatePages({ dir: d, now: NOW }); assert.equal(ev.pages['extralite-round-j-bend'].rows.length, 192); assert.ok(ev.pages['extralite-round-j-bend'].rows.every((r) => r.lengthMm <= 310));
    const state = { lastPagesReadAt: daysAgo(0.5).toISOString() }; const sk = P.evaluatePages({ dir: d, now: NOW, scheduled: true, state }); assert.equal(sk.status, 'skip'); assert.equal(sk.kind, 'no-new');   // only the 9th page is new: no scheduled run
    assert.equal(P.evaluatePages({ dir: folder({ age: 0.2, lbAge: 3 }), now: NOW, scheduled: true, state }).status, 'ok');   // 8 new pages and an older 9th: the run goes ahead
    const f1 = P.evaluatePages({ dir: folder(), now: NOW }).fingerprint, f2 = P.evaluatePages({ dir: folder({ lbHtml: lbHtml(499, 0) }), now: NOW }).fingerprint, f3 = P.evaluatePages({ dir: folder({ lbHtml: lbHtml(500, 0) }), now: NOW }).fingerprint; assert.notEqual(f1, f2); assert.equal(f1, f3);
    const t = P.pagesStatusText({ dir: folder({ lb: false }), now: NOW }); assert.match(t, /8 of 8 pages found/); assert.match(t, /MISSING {3}extralite-round-j-bend-lbnt \(9th page, optional/); assert.match(P.pagesStatusText({ dir: folder(), now: NOW }), /new {7}extralite-round-j-bend-lbnt .*340 mm Black 500, Silver 0/); assert.match(P.pagesStatusText({ dir: folder({ lbAge: 6 }), now: NOW }), /TOO OLD {3}extralite-round-j-bend-lbnt/);
});

// ---------------- the command ----------------
const mk = (over = {}) => { const out = tmp(); const mails = []; const say = []; const deps = { say: (m) => say.push(String(m)), env: { SHOPIFY_SHOP_NAME: 'x', ALPINA_SOURCE: 'pages' }, envFile: path.join(out, 'none.env'), now: () => NOW, fast: true, mail: async (x) => mails.push(x), ...over }; fs.writeFileSync(path.join(out, 'state.json'), JSON.stringify({ baselineApproved: true, lastShare: {}, lastAttemptAt: null, lastSuccessAt: null })); return { out, mails, say, deps }; };
const gqlMock = (store) => { const log = []; const byPid = new Map(store.map((p) => [p.id, p])); const gql = async (q, v) => { if (/mutation/.test(q)) { log.push({ q, v }); if (!/productVariantsBulkUpdate/.test(q)) throw new Error('unexpected mutation'); const p = byPid.get(v.pid); for (const x of v.v) { const vv = p.variants.find((y) => 'gid://shopify/ProductVariant/' + y.id === x.id); if (vv) vv.policy = x.inventoryPolicy; } return { productVariantsBulkUpdate: { userErrors: [] } }; } if (/product\(id:\$id\)/.test(q)) { const p = byPid.get(v.id); return { product: { variants: { pageInfo: { hasNextPage: false, endCursor: null }, edges: p.variants.map((y) => ({ node: { id: 'gid://shopify/ProductVariant/' + y.id, inventoryPolicy: y.policy } })) } } }; } throw new Error('unexpected ' + q.slice(0, 30)); }; gql.log = log; return gql; };
const sfile = (store) => { const f = path.join(tmp(), 's.json'); fs.writeFileSync(f, JSON.stringify(store)); return f; };

test('command, go switch OFF (the default): Hoss has 500 Black, the 28 stay closed, 0 changes, nothing is written; the report says so', async () => {
    const store = settled(storeLong('DENY')); const m = mk(); m.deps.gql = gqlMock(store);
    const r = await C.main(['--pages', folder(), '--force', '--apply', '--store', sfile(store), '--out', m.out], m.deps);
    assert.equal(r.result.flips.length, 0); assert.equal(m.deps.gql.log.length, 0); assert.equal(r.result.long.waiting, 14); assert.equal(store.find((p) => p.handle === LB.builder).variants.filter((v) => /^L/.test(v.id) && v.policy === 'DENY').length, 28);
    assert.match(r.text, /LONG LENGTHS 312 to 338 mm on alpina-extralight-round-j-bend/); assert.match(r.text, /go switch: OFF \(the job never opens them; it may close them\)/); assert.match(r.text, /Black: Hoss 500; 14 variants, orderable now 0, after 0; open 0, close 0, enough stock but waiting for the go switch 14/); assert.match(r.text, /Silver: Hoss 0; 14 variants, orderable now 0, after 0; open 0, close 0$/m); assert.match(r.text, /every other variant: 0 close, 0 open/);
});
test('command, go switch ON (--long-go, or ALPINA_LONG_OPEN=1): the 14 Black long variants open and nothing else; the undo file lists exactly those 14; ONLY inventoryPolicy is sent (no price, cost or quantity)', async () => {
    for (const how of ['flag', 'env']) {
        const store = settled(storeLong('DENY')); const before = JSON.stringify(store.filter((p) => p.handle !== LB.builder)); const m = mk(); const gql = gqlMock(store); m.deps.gql = gql; if (how === 'env') m.deps.env.ALPINA_LONG_OPEN = '1';
        const r = await C.main(['--pages', folder(), '--force', '--apply', '--store', sfile(store), '--out', m.out, ...(how === 'flag' ? ['--long-go'] : [])], m.deps);
        assert.equal(r.code, 0); assert.equal(r.written, 14); assert.equal(gql.log.length, 1); const w = gql.log[0];
        assert.ok(/productVariantsBulkUpdate/.test(w.q) && !/price|cost|inventoryQuantit|inventoryItem|sku|metafield/i.test(w.q)); assert.equal(w.v.pid, store.find((p) => p.handle === LB.builder).id);
        assert.ok(w.v.v.every((x) => Object.keys(x).sort().join() === 'id,inventoryPolicy' && x.inventoryPolicy === 'CONTINUE')); assert.deepEqual(w.v.v.map((x) => x.id.split('/').pop()).sort(), LONG_LENGTHS.map((l) => 'LB' + l).sort());
        const undoFile = fs.readdirSync(m.out).find((f) => /^alpina_undo_/.test(f)); const undo = JSON.parse(fs.readFileSync(path.join(m.out, undoFile), 'utf8')); assert.equal(undo.changes.length, 14); assert.ok(undo.changes.every((c) => /^LB3\d\d$/.test(c.id) && c.from === 'DENY' && c.to === 'CONTINUE' && c.handle === LB.builder));
        assert.equal(JSON.stringify(store.filter((p) => p.handle !== LB.builder)), before);   // the other 14 products: not one variant changed
        const b = store.find((p) => p.handle === LB.builder); assert.equal(b.variants.filter((v) => /^LS/.test(v.id) && v.policy === 'DENY').length, 14); assert.equal(b.variants.filter((v) => /^LB/.test(v.id) && v.policy === 'CONTINUE').length, 14);
        assert.match(r.text, /go switch: ON/); assert.match(r.text, /long variants \(312 to 338 mm\): 0 close, 14 open; every other variant: 0 close, 0 open/);
    }
});
test('command: with the Long Barrel page missing or too old the run still does its normal work and leaves the 28 alone (open ones stay open), switch on or off; a Silver sell-out closes Silver without the switch', async () => {
    for (const [fo, re] of [[{ lb: false }, /Long Barrel page: MISSING/], [{ lbAge: 5 }, /Long Barrel page: STALE \(the Long Barrel page is 5\.0 days old \(limit 4 days\)\)/]]) {
        const store = settled(storeLong('CONTINUE')); const m = mk(); m.deps.gql = gqlMock(store); const r = await C.main(['--pages', folder(fo), '--force', '--apply', '--long-go', '--store', sfile(store), '--out', m.out], m.deps);
        assert.equal(r.code, 0); assert.equal(r.result.flips.length, 0); assert.equal(m.deps.gql.log.length, 0); assert.match(r.text, re); assert.match(r.text, /left exactly as they are/); assert.equal(r.result.long.left, 28);
    }
    const store = settled(storeLong('CONTINUE')); const m = mk(); const gql = gqlMock(store); m.deps.gql = gql; const r = await C.main(['--pages', folder(), '--force', '--apply', '--store', sfile(store), '--out', m.out], m.deps);
    assert.equal(r.written, 14); assert.ok(gql.log[0].v.v.every((x) => x.inventoryPolicy === 'DENY' && /LS3\d\d$/.test(x.id))); assert.equal(store.find((p) => p.handle === LB.builder).variants.filter((v) => /^LB/.test(v.id) && v.policy === 'CONTINUE').length, 14);
});
test('command: the test sources (--saved, --readings) use the Long Barrel page when it is among the pages; the number comes from --long-min-stock or ALPINA_LONG_MIN_STOCK; a wrong number stops', async () => {
    const store = settled(storeLong('DENY')); const m = mk(); let r = await C.main(['--saved', folder(), '--long-go', '--store', sfile(store), '--out', m.out], m.deps); assert.equal(r.result.totals.longOpen, 14); assert.equal(r.result.long.minStock, 36); assert.equal(m.mails.length, 0);
    r = await C.main(['--saved', folder(), '--long-go', '--long-min-stock', '501', '--store', sfile(store), '--out', mk().out], m.deps); assert.equal(r.result.totals.longOpen, 0); assert.equal(r.result.long.minStock, 501);
    const m2 = mk(); m2.deps.env.ALPINA_LONG_MIN_STOCK = '72'; r = await C.main(['--saved', folder(), '--store', sfile(store), '--out', m2.out], m2.deps); assert.equal(r.result.long.minStock, 72);
    const m3 = mk(); r = await C.main(['--saved', folder(), '--long-min-stock', '0', '--store', sfile(store), '--out', m3.out], m3.deps); assert.equal(r.code, 1);
    const m4 = mk(); r = await C.main(['--saved', folder({ lb: false }), '--long-go', '--store', sfile(store), '--out', m4.out], m4.deps); assert.equal(r.result.long.status, 'missing'); assert.equal(r.result.flips.length, 0);
});
test('safety by design: the long rule only ever produces policy changes on the one builder product; the modules that decide and read have no network code; the NAS switch is a file that is off by default', () => {
    const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'alpina-hoss.js'), 'utf8').replace(/^\s*\/\/.*$/gm, ''); assert.ok(!/fetch\(|require\('https?'\)/.test(lib));
    const cli = fs.readFileSync(path.join(__dirname, '..', 'lib', 'alpina-hoss-cli.js'), 'utf8'); const muts = cli.match(/mutation\([^`]*`/g) || []; assert.equal(muts.length, 1); assert.match(muts[0], /productVariantsBulkUpdate/); assert.match(cli, /inventoryPolicy: f\.to \}\)\)/);
    const ep = path.join(__dirname, '..', 'docker', 'alpina', 'entrypoint.sh'); if (fs.existsSync(ep)) { const sh = fs.readFileSync(ep, 'utf8'); assert.match(sh, /\[ -f "\$DATA\/LONG_SPOKES_GO" \] && echo "--long-go"/); assert.match(sh, /long-go\)\s+touch "\$DATA\/LONG_SPOKES_GO"/); assert.match(sh, /long-stop\)\s+rm -f "\$DATA\/LONG_SPOKES_GO"/); }
});
