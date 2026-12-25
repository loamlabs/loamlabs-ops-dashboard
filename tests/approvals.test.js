const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/approve-token');
const W = require('../lib/store-windows');
const P = require('../lib/currency-pricing');
const { createMemoryStore } = require('../lib/currency-pricing-store');
const { createApprovals, approveAllButtonHtml } = require('../lib/approvals');
const { addProduct, saveProduct, runCheck, approve, getView, emailHtml } = require('../lib/currency-pricing-run');
const { currencyAdapter } = require('../lib/approval-adapters');

const SECRET = 'test-secret-not-real';
const AT = (iso) => new Date(iso);
const OPEN = '2026-12-14T17:00:00Z';          // 12:00 pm Eastern, no window

// ---------- the one window list: every edge (December = EST, UTC-5; July = EDT, UTC-4) ----------
test('windows: every edge, in winter and in summer', () => {
  const edges = [['13:59:59', false], ['14:00:00', true], ['14:59:59', true], ['15:00:00', false], ['15:14:59', false], ['15:15:00', true], ['16:29:59', true], ['16:30:00', false],
    ['18:59:59', false], ['19:00:00', true], ['19:44:59', true], ['19:45:00', false], ['08:49:59', false], ['08:50:00', true], ['09:19:59', true], ['09:20:00', false]];
  for (const [off, date] of [[5, '2026-12-14'], [4, '2026-07-14']]) for (const [hms, blocked] of edges) {
    const [h, m, s] = hms.split(':').map(Number);
    const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h + off, m, s));
    assert.equal(W.blockedWindow(d).blocked, blocked, `${date} ${hms} Eastern`);
  }
});
test('windows: the clock changes (spring forward Mar 8, fall back Nov 1) keep the same Eastern times', () => {
  assert.equal(W.blockedWindow(AT('2026-03-08T18:00:00Z')).blocked, true);    // 2:00 pm EDT, the day the clocks moved
  assert.equal(W.blockedWindow(AT('2026-03-08T17:59:59Z')).blocked, false);   // 1:59:59 pm EDT
  assert.equal(W.blockedWindow(AT('2026-11-01T19:00:00Z')).blocked, true);    // 2:00 pm EST, the day the clocks moved back
  assert.equal(W.blockedWindow(AT('2026-11-01T18:59:59Z')).blocked, false);
  assert.equal(W.blockedWindow(AT('2026-11-01T14:00:00Z')).blocked, true);    // 9:00 am EST (the Watcher window)
});
test('windows: endsAt is the real end, with a label', () => {
  const w = W.blockedWindow(AT('2026-12-14T19:30:15Z'));                       // 2:30:15 pm EST
  assert.equal(w.blocked, true); assert.equal(w.endsLabel, '3:00 pm'); assert.equal(w.endsAt.toISOString(), '2026-12-14T20:00:00.000Z');
  assert.equal(W.blockedWindow(AT('2026-12-14T21:00:00Z')).endsLabel, '4:30 pm'); // 4:00 pm
  assert.equal(W.blockedWindow(AT('2026-12-14T14:00:00Z')).endsLabel, '9:20 am'); // 9:00 am
  assert.equal(W.blockedWindow(AT('2026-12-15T00:30:00Z')).endsLabel, '7:45 pm'); // 7:30 pm
  assert.equal(P.blockedWindow(AT('2026-12-14T19:30:15Z')).blocked, true);     // Currency Pricing uses the same list
  assert.strictEqual(P.BLOCKED_WINDOWS, W.BLOCKED_WINDOWS);
});

// ---------- the signed token ----------
const ITEMS = [{ id: 'a', s: '1' }, { id: 'b', s: '2' }];
test('token: good, expired, tampered, wrong secret, garbage', () => {
  const now = AT(OPEN); const tok = T.signToken({ secret: SECRET, id: 'L1', kind: 'currency', items: ITEMS, now });
  const ok = T.readToken({ secret: SECRET, token: tok, now: AT('2026-12-15T17:00:00Z') });
  assert.equal(ok.ok, true); assert.equal(ok.id, 'L1'); assert.equal(ok.hash, T.itemsHash('currency', [...ITEMS].reverse()), 'order does not matter');
  assert.equal(T.readToken({ secret: SECRET, token: tok, now: AT('2026-12-17T17:00:01Z') }).reason, 'expired');   // 72 hours + 1 s
  assert.equal(T.readToken({ secret: SECRET, token: tok, now: AT('2026-12-17T16:59:59Z') }).ok, true);
  const [p, s] = tok.split('.');
  assert.equal(T.readToken({ secret: SECRET, token: p + '.' + s.slice(0, -2) + 'AA', now }).reason, 'bad');
  const forged = Buffer.from(JSON.stringify({ j: 'L1', k: 'currency', e: now.getTime() + 1e12, h: 'x' })).toString('base64url');
  assert.equal(T.readToken({ secret: SECRET, token: forged + '.' + s, now }).reason, 'bad');
  assert.equal(T.readToken({ secret: 'other', token: tok, now }).reason, 'bad');
  for (const g of ['', 'abc', null, undefined, 'a.b.c', 'x'.repeat(700)]) assert.equal(T.readToken({ secret: SECRET, token: g, now }).ok, false);
  assert.throws(() => T.signToken({ secret: '', id: 'x', kind: 'k', items: [] }));
});
test('token: a different item set or different snapshot gives a different hash', () => {
  assert.notEqual(T.itemsHash('currency', ITEMS), T.itemsHash('currency', [ITEMS[0]]));
  assert.notEqual(T.itemsHash('currency', ITEMS), T.itemsHash('currency', [{ id: 'a', s: '1' }, { id: 'b', s: '3' }]));
  assert.notEqual(T.itemsHash('currency', ITEMS), T.itemsHash('watcher', ITEMS));
});

// ---------- a fake adapter + the core ----------
function fakeKind({ items }) {
  const state = new Map(Object.entries(items));       // id -> { s, title, line }
  const applied = [];
  return {
    state, applied,
    check: async (it) => { const x = state.get(it.id); if (!x) return { ok: false, title: it.id, lines: [], reason: 'no longer waiting' }; if (it.s && x.s !== it.s) return { ok: false, title: x.title, lines: [x.line], reason: 'changed since the email' }; return { ok: true, title: x.title, lines: [x.line] }; },
    apply: async (its, ctx) => its.map((it) => { applied.push({ id: it.id, at: ctx.now.toISOString(), how: ctx.how }); state.delete(it.id); return { id: it.id, ok: true }; }),
  };
}
const fresh = () => { const kind = fakeKind({ items: { a: { s: '1', title: 'Item A', line: '$10 to $12' }, b: { s: '2', title: 'Item B', line: '$20 to $25' } } }); const store = createMemoryStore(); const mails = []; const ap = createApprovals({ store, secret: SECRET, adapters: { currency: kind }, sendEmail: async (s, h) => mails.push({ s, h }) }); return { kind, store, mails, ap }; };
const tokenOf = (link) => decodeURIComponent(link.path.split('t=')[1]);

test('link: opening and previewing approves nothing; only confirm approves, and only the listed items', async () => {
  const { ap, kind } = fresh(); kind.state.set('c', { s: '9', title: 'Item C (not in this email)', line: 'x' });
  const link = await ap.createLink('currency', ITEMS, AT(OPEN)); assert.match(link.path, /^\/approve\?t=/);
  const pv = await ap.preview(tokenOf(link), AT(OPEN));
  assert.equal(pv.status, 'ready'); assert.deepEqual(pv.items.map((i) => i.title), ['Item A', 'Item B']); assert.equal(pv.willApply, 2);
  await ap.preview(tokenOf(link), AT(OPEN));
  assert.equal(kind.applied.length, 0, 'preview (the page opening, a mail scanner) changed nothing');
  const out = await ap.confirm(tokenOf(link), AT(OPEN));
  assert.equal(out.status, 'applied'); assert.deepEqual(out.applied.map((a) => a.id), ['a', 'b']);
  assert.deepEqual(kind.applied.map((a) => a.id), ['a', 'b']); assert.ok(kind.state.has('c'), 'item C was not in the email and was left alone');
  assert.equal(kind.applied[0].how, 'email approve-all');
});
test('link: replay, double click and a forwarded copy approve nothing a second time', async () => {
  const { ap, kind } = fresh(); const link = await ap.createLink('currency', ITEMS, AT(OPEN)); const t = tokenOf(link);
  const [r1, r2] = await Promise.all([ap.confirm(t, AT(OPEN)), (async () => { await new Promise((r) => setImmediate(r)); return ap.confirm(t, AT(OPEN)); })()]);
  const statuses = [r1.status, r2.status].sort(); assert.deepEqual(statuses, ['applied', 'used']);
  assert.equal((await ap.confirm(t, AT('2026-12-15T17:00:00Z'))).status, 'used');
  assert.equal((await ap.preview(t, AT(OPEN))).status, 'used'); assert.equal(kind.applied.length, 2);
});
test('link: expired and tampered links approve nothing and say so', async () => {
  const { ap, kind } = fresh(); const link = await ap.createLink('currency', ITEMS, AT(OPEN)); const t = tokenOf(link);
  assert.equal((await ap.confirm(t, AT('2026-12-18T17:00:00Z'))).status, 'expired');
  assert.equal((await ap.confirm(t.slice(0, -3) + 'abc', AT(OPEN))).status, 'bad');
  assert.equal((await ap.preview('nonsense', AT(OPEN))).status, 'bad'); assert.equal(kind.applied.length, 0);
});
test('link: the stored item list is checked against the token (wrong item set = nothing approved)', async () => {
  const { ap, kind, store } = fresh(); const link = await ap.createLink('currency', [ITEMS[0]], AT(OPEN)); const t = tokenOf(link);
  const a = await store.get('approvals'); const id = Object.keys(a.links)[0]; a.links[id].items.push({ id: 'b', s: '2' }); await store.set('approvals', a);
  assert.equal((await ap.confirm(t, AT(OPEN))).status, 'bad'); assert.equal(kind.applied.length, 0);
  const other = await ap.createLink('currency', [ITEMS[1]], AT(OPEN));
  assert.equal(other.count, 1);
});
test('link: no secret or nothing to approve = no link (the email just has no button)', async () => {
  const { store, kind } = fresh(); const none = createApprovals({ store, secret: '', adapters: { currency: kind } });
  assert.equal(await none.createLink('currency', ITEMS, AT(OPEN)), null); assert.equal(await fresh().ap.createLink('currency', [], AT(OPEN)), null);
});
test('changed item is skipped and listed; the rest is applied', async () => {
  const { ap, kind } = fresh(); const link = await ap.createLink('currency', ITEMS, AT(OPEN));
  kind.state.get('b').s = '99';                     // b moved after the email
  const pv = await ap.preview(tokenOf(link), AT(OPEN)); assert.equal(pv.items.find((i) => i.id === 'b').ok, false); assert.equal(pv.willApply, 1);
  const out = await ap.confirm(tokenOf(link), AT(OPEN));
  assert.deepEqual(out.applied.map((a) => a.id), ['a']); assert.deepEqual(out.skipped.map((a) => [a.id, a.reason]), [['b', 'changed since the email']]);
});
test('every approval is written to the log: who, when, how', async () => {
  const { ap, store } = fresh(); await ap.confirm(tokenOf(await ap.createLink('currency', ITEMS, AT(OPEN))), AT(OPEN));
  const log = (await store.get('approvals')).log; assert.equal(log.length, 2);
  assert.deepEqual([log[0].who, log[0].how, log[0].outcome, log[0].at], ['Jerry', 'email approve-all', 'applied', AT(OPEN).toISOString()]);
});
test('the email button: one plain link, count, nothing approved by opening it', () => {
  const h = approveAllButtonHtml('https://x.example/approve?t=a.b', 3); assert.match(h, /href="https:\/\/x\.example\/approve\?t=a\.b"/); assert.match(h, /Approve all \(3\)/); assert.match(h, /Nothing is approved until you press Confirm/);
});

// ---------- the queue ----------
const BLOCKED = '2026-12-14T19:30:00Z';      // 2:30 pm Eastern
const AFTER = '2026-12-14T20:00:00Z';        // 3:00:00 pm Eastern (open)
test('queue: approving inside a window queues it (shows the time), applies after the window, never inside one', async () => {
  const { ap, kind } = fresh();
  const q = await ap.confirm(tokenOf(await ap.createLink('currency', ITEMS, AT(BLOCKED))), AT(BLOCKED));
  assert.equal(q.status, 'queued'); assert.equal(q.applyAt, '3:00 pm'); assert.equal(q.queued.length, 2); assert.equal(kind.applied.length, 0);
  assert.equal((await ap.processQueue(AT('2026-12-14T19:59:59Z'))).ran, false, 'still blocked at 2:59:59');
  assert.equal(kind.applied.length, 0);
  assert.equal((await ap.queueView(AT(BLOCKED))).queued.length, 2);
  const r = await ap.processQueue(AT(AFTER)); assert.deepEqual([r.ran, r.applied, r.skipped, r.emailed], [true, 2, 0, false]);
  assert.deepEqual(kind.applied.map((a) => a.how), ['queued approval', 'queued approval']); assert.equal((await ap.queueView(AT(AFTER))).queued.length, 0);
  assert.equal((await ap.processQueue(AT('2026-12-14T20:01:00Z'))).applied, 0, 'nothing is applied twice');
});
test('queue: the trigger firing inside the 3:00 to 3:15 gap or another window follows the same rule', async () => {
  const { ap, kind } = fresh(); await ap.approveItems({ kind: 'currency', items: [ITEMS[0]], how: 'dashboard', now: AT(BLOCKED) });
  assert.equal((await ap.processQueue(AT('2026-12-14T21:00:00Z'))).ran, false);              // 4:00 pm, inside 3:15 to 4:30
  assert.equal((await ap.processQueue(AT('2026-12-14T20:10:00Z'))).ran, true);               // 3:10 pm, the open gap
  assert.equal(kind.applied.length, 1);
});
test('queue: a queued item that changed meanwhile is skipped, and ONE short email says so; no email when all applied', async () => {
  const { ap, kind, mails } = fresh(); await ap.confirm(tokenOf(await ap.createLink('currency', ITEMS, AT(BLOCKED))), AT(BLOCKED));
  kind.state.get('a').s = '77';
  const r = await ap.processQueue(AT(AFTER)); assert.deepEqual([r.applied, r.skipped, r.emailed], [1, 1, true]);
  assert.equal(mails.length, 1); assert.equal(mails[0].s, 'Queued approvals: 1 applied, 1 skipped');
  const clean = fresh(); await clean.ap.approveItems({ kind: 'currency', items: ITEMS, how: 'dashboard', now: AT(BLOCKED) }); await clean.ap.processQueue(AT(AFTER)); assert.equal(clean.mails.length, 0);
});
test('queue: cancel before it applies; duplicate clicks queue once; dashboard approve queues too', async () => {
  const { ap, kind } = fresh();
  const one = await ap.approveItems({ kind: 'currency', items: [ITEMS[0]], how: 'dashboard', now: AT(BLOCKED) }); assert.equal(one.status, 'queued');
  const two = await ap.approveItems({ kind: 'currency', items: [ITEMS[0]], how: 'dashboard', now: AT(BLOCKED) }); assert.equal(two.queued[0].already, true);
  const v = await ap.queueView(AT(BLOCKED)); assert.equal(v.queued.length, 1); assert.equal(v.window.blocked, true);
  assert.equal((await ap.cancel(v.queued[0].id, AT(BLOCKED))).ok, true); assert.equal((await ap.cancel(v.queued[0].id, AT(BLOCKED))).ok, false);
  assert.equal((await ap.processQueue(AT(AFTER))).applied, 0); assert.equal(kind.applied.length, 0);
  assert.equal((await ap.cancel('nope')).ok, false);
});
test('outside a window an approval applies at once; the queue is not used', async () => {
  const { ap, kind } = fresh(); const r = await ap.approveItems({ kind: 'currency', items: ITEMS, how: 'dashboard', now: AT(OPEN) });
  assert.equal(r.status, 'applied'); assert.equal(kind.applied.length, 2); assert.equal((await ap.queueView(AT(OPEN))).queued.length, 0);
});

// ---------- Currency Pricing: the LOWER hold ----------
const day = (n) => AT(new Date(Date.UTC(2026, 11, 1 + n, 17, 0, 0)).toISOString());          // Dec 1 + n, 12:00 pm Eastern
const iso = (n) => P.easternDate(day(n));
test('hold: raises pass at once; a lower price waits holdDays from the day it first appeared; the number is today\'s when it ends', () => {
  const raise = { variantId: 'r', direction: 'raise', old: 100, new: 120 }, low = (n) => ({ variantId: 'l', direction: 'lower', old: 200, new: n });
  let held = {}, r;
  r = P.applyLowerHold({ items: [raise, low(150)], prevHeld: held, oldProposal: null, today: iso(0), holdDays: 7 }); held = r.held;
  assert.deepEqual(r.items.map((i) => i.variantId), ['r']); assert.equal(held.l.since, iso(0));
  r = P.applyLowerHold({ items: [low(149)], prevHeld: held, oldProposal: null, today: iso(6), holdDays: 7 }); held = r.held; assert.equal(r.items.length, 0);
  r = P.applyLowerHold({ items: [low(148)], prevHeld: held, oldProposal: null, today: iso(7), holdDays: 7 }); assert.deepEqual(r.items.map((i) => i.new), [148]);
});
test('hold: a brand-new lower price counts its 7 days from the first low day, not after the 7-check counter', () => {
  const low = { variantId: 'l', direction: 'lower', old: 200, new: 150 }; const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];
  const a = P.applyLowerHold({ items: [low], prevHeld: {}, oldProposal: null, today: '2026-12-07', holdDays: 7, lowDays: { l: days } });   // 7th low check
  assert.equal(a.held.l.since, '2026-12-01'); assert.equal(a.items.length, 0, 'day 7 of 7: still waiting');
  assert.equal(P.applyLowerHold({ items: [low], prevHeld: a.held, oldProposal: null, today: '2026-12-08', holdDays: 7, lowDays: { l: [...days, '2026-12-08'] } }).items.length, 1, 'released on the 8th day = 7 days after the first low day');
});
test('hold: a proposal made before this rule (Dec 23) starts its clock on that day and is released around Dec 30', () => {
  const old = { createdAt: '2026-12-23T14:05:00Z', items: [{ variantId: 'l', direction: 'lower' }] }; const low = { variantId: 'l', direction: 'lower', old: 200, new: 150 };
  const a = P.applyLowerHold({ items: [low], prevHeld: {}, oldProposal: old, today: '2026-12-26', holdDays: 7 }); assert.equal(a.items.length, 0); assert.equal(a.held.l.since, '2026-12-23');
  assert.equal(P.applyLowerHold({ items: [low], prevHeld: a.held, oldProposal: null, today: '2026-12-29', holdDays: 7 }).items.length, 0);
  assert.equal(P.applyLowerHold({ items: [low], prevHeld: a.held, oldProposal: null, today: '2026-12-30', holdDays: 7 }).items.length, 1);
});
test('hold: when the lower number stops holding the clock is dropped (a later lower price starts a new one)', () => {
  const low = { variantId: 'l', direction: 'lower', old: 200, new: 150 };
  let r = P.applyLowerHold({ items: [low], prevHeld: {}, oldProposal: null, today: '2026-12-01', holdDays: 7 });
  r = P.applyLowerHold({ items: [], prevHeld: r.held, oldProposal: null, today: '2026-12-05', holdDays: 7 }); assert.deepEqual(r.held, {});
  r = P.applyLowerHold({ items: [low], prevHeld: r.held, oldProposal: null, today: '2026-12-06', holdDays: 7 }); assert.equal(r.held.l.since, '2026-12-06');
});

function fakeShop(products) {
  const calls = [];
  const gql = async (query, variables) => {
    calls.push({ query, variables }); const pid = String(variables.id || variables.productId).split('/').pop(); const p = products[pid];
    if (/productVariantsBulkUpdate/.test(query)) { for (const inp of variables.variants) p.variants.find((x) => x.id === inp.id.split('/').pop()).price = inp.price; return { productVariantsBulkUpdate: { productVariants: [], userErrors: [] } }; }
    return { product: { id: 'gid://shopify/Product/' + pid, title: p.title, vendor: p.vendor, status: 'ACTIVE', handle: 'h', variants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: p.variants.map((v) => ({ id: 'gid://shopify/ProductVariant/' + v.id, title: v.title, price: String(v.price), compareAtPrice: null })) } } };
  };
  gql.writes = () => calls.filter((c) => /productVariantsBulkUpdate/.test(c.query));
  return gql;
}
const rates = (date) => async () => ({ ok: true, status: 200, text: async () => `<Cube><Cube time='${date}'><Cube currency='USD' rate='1.1610'/><Cube currency='GBP' rate='0.88'/></Cube></Cube>` });
async function currencySetup(price) {
  const products = { 10000001: { title: 'Front part', vendor: 'V', variants: [{ id: '501', title: 'Black', price }, { id: '502', title: 'Blue', price }] } };
  const gql = fakeShop(products), store = createMemoryStore();
  await addProduct({ store, gql, input: '10000001' }); await saveProduct({ store, gql, productId: '10000001', patch: { costAll: 55, settings: { bufferPct: 0 } } }); await saveProduct({ store, gql, productId: '10000001', patch: { active: true } });
  return { products, gql, store };
}
const check = (s, n, extra = {}) => runCheck({ store: s.store, gql: s.gql, fetchFn: rates(iso(n)), now: day(n), ...extra });

test('Currency Pricing: a LOWER price is held silently (no proposal, no email) and released with an email + Approve all button after the wait', async () => {
  const s = await currencySetup(300);                // needed is 168.99: lower
  const mails = []; const links = [];
  const send = async (subject, html) => mails.push({ subject, html });
  const approveLink = async (items) => { links.push(items); return 'https://dash.example/approve?t=T'; };
  let released = null;
  for (let n = 0; n <= 16; n++) { await check(s, n, { sendEmail: send, approveLink }); const st = await store0(s); if (!released && st.proposals['10000001']) released = n; }
  const first = P.daysBetween('2026-12-01', '2026-12-01');
  assert.equal(first, 0);
  // first low day = day 0; the 7th low check is day 6 (still waiting); the proposal appears on day 7
  assert.equal(released, 7, 'proposed on day 7: the wait is 7 days in total, counted from the first low day (day 0)');
  assert.equal(mails.length, 1, 'one email, only when the hold ended'); assert.match(mails[0].html, /Approve all \(1\)/); assert.match(mails[0].html, /LOWER/);
  assert.deepEqual(links[0].map((l) => l.id), ['10000001']); assert.equal(s.gql.writes().length, 0);
});
async function store0(s) { return s.store.get('state'); }
test('Currency Pricing: while held, the page shows "day N of 7" and the approvals list has nothing', async () => {
  const s = await currencySetup(300);
  for (let n = 0; n <= 4; n++) await check(s, n);       // first low day = day 0; day 4 is day 5 of 7 (the 7-check counter is still running, so nothing is held yet)
  assert.deepEqual(Object.keys((await getView({ store: s.store, now: day(4) })).held), []);
  for (let n = 5; n <= 6; n++) await check(s, n);      // the 7th low check (day 6) ends the counting; the item is now waiting out the last day
  const v = await getView({ store: s.store, now: day(6) });
  assert.deepEqual(Object.keys(v.proposals), []); assert.equal(Object.keys(v.held).length, 1);
  const h = v.held['10000001']; assert.equal(h.holdDays, 7); assert.deepEqual([...new Set(h.items.map((i) => i.day))], [7]); assert.equal(h.items.length, 2);
});
test('Currency Pricing: if the lower number stops holding, the clock resets and nothing is sent', async () => {
  const s = await currencySetup(300); const mails = [];
  for (let n = 0; n <= 6; n++) await check(s, n, { sendEmail: async (a) => mails.push(a) });   // day 6: held, one day from release
  s.products['10000001'].variants.forEach((v) => { v.price = 168.99; });        // the store price is now in line with the needed price
  await check(s, 7, { sendEmail: async (a) => mails.push(a) });
  let st = await store0(s); assert.deepEqual(st.held, {}); assert.deepEqual(st.proposals, {});
  s.products['10000001'].variants.forEach((v) => { v.price = 300; });
  for (let n = 8; n <= 14; n++) await check(s, n, { sendEmail: async (a) => mails.push(a) });
  assert.equal(mails.length, 0, 'nothing was said: the clock started again on day 8 and the new wait is not over');
  st = await store0(s); assert.deepEqual(Object.keys(st.proposals), []);
});
test('Currency Pricing: raises are proposed and emailed at once (with the button)', async () => {
  const s = await currencySetup(100); const mails = [];
  await check(s, 0, { sendEmail: async (a, h) => mails.push({ a, h }), approveLink: async () => 'https://dash.example/approve?t=T' });
  assert.equal(mails.length, 1); assert.match(mails[0].h, /raise/); assert.match(mails[0].h, /Approve all \(1\)/);
  assert.deepEqual((await store0(s)).held, {});
});
test('Currency Pricing: the migration case: a lower proposal already made on Dec 23 is held back and reaches the email around Dec 30', async () => {
  const s = await currencySetup(300);
  // the old state: a lower proposal exists, made (and emailed) on Dec 23, with the 7 daily counts already done
  const days = []; for (let i = 17; i <= 23; i++) days.push(`2026-12-${i}`);
  const state = await store0(s); state.lowDays = { 10000001: { 501: days, 502: days } };
  const items = ['501', '502'].map((id) => ({ variantId: id, title: id, old: 300, new: 168.99, direction: 'lower', marginOld: 60, marginNew: 40 }));
  state.proposals['10000001'] = { key: P.proposalKey(items), title: 'Front part', items, rate: 1.161, rateDate: '2026-12-23', currency: 'EUR', createdAt: '2026-12-23T14:05:00Z', updatedAt: '2026-12-23T14:05:00Z', emailedKey: P.proposalKey(items) };
  await s.store.set('state', state);
  const run = (d, h) => runCheck({ store: s.store, gql: s.gql, fetchFn: rates(`2026-12-${d}`), now: AT(`2026-12-${d}T${h}:00Z`) });
  await run(26, '14'); let st = await store0(s); assert.deepEqual(st.proposals, {}, 'gone from the approvals list'); assert.equal(st.held['10000001']['501'].since, '2026-12-23');
  await run(29, '14'); assert.deepEqual((await store0(s)).proposals, {});
  await run(30, '14'); assert.deepEqual(Object.keys((await store0(s)).proposals), ['10000001']);
});
test('Currency Pricing adapter: checks against the current proposal key; apply uses the same approve() and records how', async () => {
  const s = await currencySetup(100); await check(s, 0);
  const key = (await store0(s)).proposals['10000001'].key;
  const ad = currencyAdapter({ store: s.store, gql: s.gql });
  assert.equal((await ad.check({ id: '10000001', s: key })).ok, true); assert.equal((await ad.check({ id: '10000001', s: 'old-key' })).ok, false); assert.equal((await ad.check({ id: '99', s: key })).ok, false);
  const out = await ad.apply([{ id: '10000001', s: key }], { now: day(0), how: 'email approve-all' });
  assert.equal(out[0].ok, true); assert.equal(s.gql.writes().length, 1);
  assert.equal((await s.store.get('log'))[0].how, 'email approve-all');
  assert.equal(emailHtml(await store0(s), await s.store.get('config'), day(0), null).includes('Approve all'), false);
});

// ---------- the Watcher adapter and the test kind ----------
const { watcherAdapter, testAdapter } = require('../lib/approval-adapters');
function fakeRules(rows) {
  const db = { from: () => ({ select: () => ({ in: async (col, ids) => ({ data: rows.filter((r) => ids.map(String).includes(String(r.id))).map((r) => ({ ...r })), error: null }) }) }) };
  return db;
}
test('Watcher adapter: only rules still waiting with the same reason are applied; the sync call is the same one the dashboard makes', async () => {
  const rows = [{ id: 1, title: 'Hub A', needs_review: true, review_reason: 'Price Change: $10 -> $12' }, { id: 2, title: 'Hub B', needs_review: true, review_reason: 'Vendor OOS' }, { id: 3, title: 'Hub C', needs_review: false, review_reason: null }];
  const calls = []; const fetchImpl = async (url, o) => { calls.push({ url, o }); const ids = JSON.parse(o.body).ruleIds; rows.filter((r) => ids.includes(r.id)).forEach((r) => { r.needs_review = false; }); return { ok: true, status: 200 }; };
  const ad = watcherAdapter({ supabase: fakeRules(rows), baseUrl: 'https://dash.example', password: 'pw', fetchImpl });
  assert.equal((await ad.check({ id: 1, s: 'Price Change: $10 -> $12' })).ok, true);
  assert.equal((await ad.check({ id: 1, s: 'Price Change: $10 -> $15' })).reason.startsWith('changed since the email'), true);
  assert.equal((await ad.check({ id: 3, s: null })).reason, 'no longer waiting for approval'); assert.equal((await ad.check({ id: 99 })).ok, false);
  const out = await ad.apply([{ id: 1 }, { id: 2 }]);
  assert.deepEqual(out.map((o) => o.ok), [true, true]); assert.equal(calls.length, 1); assert.equal(calls[0].url, 'https://dash.example/api/sync');
  assert.deepEqual(JSON.parse(calls[0].o.body), { ruleIds: [1, 2], force_approve: true }); assert.equal(calls[0].o.headers['x-dashboard-auth'], 'pw');
  const bad = watcherAdapter({ supabase: fakeRules(rows), baseUrl: 'https://dash.example', password: 'pw', fetchImpl: async () => ({ ok: false, status: 500 }) });
  assert.equal((await bad.apply([{ id: 1 }]))[0].ok, false);
});
test('test kind: a link to three fake items; approving writes nothing but the fake items; the queue works on them too', async () => {
  const store = createMemoryStore(); const ad = testAdapter({ store });
  const ap = createApprovals({ store, secret: SECRET, adapters: { test: ad } });
  const items = await ad.make(AT(OPEN)); assert.equal(items.length, 3);
  const link = await ap.createLink('test', items, AT(OPEN)); const pv = await ap.preview(tokenOf(link), AT(OPEN)); assert.equal(pv.willApply, 3); assert.match(pv.items[0].title, /^TEST item/);
  const q = await ap.confirm(tokenOf(link), AT(BLOCKED)); assert.equal(q.status, 'queued');
  assert.equal((await ap.processQueue(AT(AFTER))).applied, 3);
  const t = await store.get('approvalTest'); assert.ok(Object.values(t.items).every((x) => x.done && x.how === 'queued approval'));
});
