const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../lib/own-orders');

const ENV = { OWN_ORDERS_URL: 'https://o.example/api/own-orders', OWN_ORDERS_SECRET: 's1', BENCH_ADMIN_URL: 'https://b.example/api/bench-admin', BENCH_ADMIN_SECRET: 's2' };
const B = (id, job, createdAt, data = {}) => ({ id, job, name: null, createdAt, data: { wheel: 'Rear', rim: 'Rim X', hub: 'Hub Y', spoke: 'Sapim CX-Ray', spokeCount: 28, crossL: 3, crossR: 3, leftMm: 262, rightMm: 260, geoLeftMm: 261.42, geoRightMm: 259.1, tensionLeftKgf: 85, tensionRightKgf: 120, ...data } });
const ORD = (name, extra = {}) => ({ id: 'gid://o/' + name, name, createdAt: '2026-12-20T10:00:00Z', customerName: 'Pat Jones', parts: [{ wheel: 'Rear', kind: 'hub', title: 'Own hub' }], note: '', hasLengthBlock: false, ...extra });

test('order number from the job text: the cases', () => {
  const n = (job, name) => O.orderNumberOf({ job, name: name || null });
  assert.equal(n('Pat Jones Order #1482'), '1482'); assert.equal(n('Order 1482'), '1482'); assert.equal(n('#1482 Smith'), '1482'); assert.equal(n('order#1482'), '1482');
  assert.equal(n('Smith, no number'), null); assert.equal(n(null, null), null); assert.equal(n('ab #12'), null, 'too short');
  assert.equal(n('Order #1482 and #1500'), '1482', 'two numbers: the one after Order'); assert.equal(n('#1500 and #1482'), '1500', 'fallback: the first #');
  assert.equal(n(null, 'Pat Order #2001'), '2001', 'the name is used when there is no job'); assert.equal(O.digitsOf('#1482'), '1482');
});
test('matching: newest build shown, older listed, unmatched kept for the dropdown', () => {
  const builds = [B('b3', 'Pat Jones Order #1482', '2026-12-25T10:00:00Z'), B('b2', 'Lee Order #1500', '2026-12-24T10:00:00Z'), B('b1', 'Pat Jones Order #1482', '2026-12-22T10:00:00Z'), B('b0', 'no number here', '2026-12-21T10:00:00Z')];
  const { rows, unmatched } = O.matchBuilds([ORD('#1482'), ORD('#1600')], builds);
  assert.equal(rows[0].build.id, 'b3'); assert.deepEqual(rows[0].older.map((x) => x.id), ['b1']); assert.equal(rows[1].build, null);
  assert.deepEqual(unmatched.map((x) => x.id), ['b2', 'b0']);
});
test('status: waiting, calculated, on order note; awaited part text', () => {
  assert.equal(O.statusOf({ build: null, hasLengthBlock: false }), 'Waiting for part'); assert.equal(O.statusOf({ build: {}, hasLengthBlock: false }), 'Calculated'); assert.equal(O.statusOf({ build: {}, hasLengthBlock: true }), 'On order note');
  assert.equal(O.awaitedOf(ORD('#1')), "Rear hub (customer's own)");
});
test('the sheet: single wheel and wheelset, empty values dropped', () => {
  const one = O.sheetOf(B('a', 'Pat Order #1482', '2026-12-25T10:00:00Z')); assert.equal(one.wheels.length, 1);
  const get = (w, k) => (w.rows.find(([x]) => x === k) || [])[1];
  assert.equal(get(one.wheels[0], 'Recommended length (L / R)'), '262 / 260 mm'); assert.equal(get(one.wheels[0], 'Geometric length (L / R)'), '261.42 / 259.1 mm'); assert.equal(get(one.wheels[0], 'Spoke'), 'Sapim CX-Ray, 28 spokes'); assert.equal(get(one.wheels[0], 'Hub type'), undefined);
  const set = O.sheetOf({ id: 's', job: 'J', createdAt: '2026-12-25T00:00:00Z', data: { wheel: 'Both', front: { leftMm: 290, rightMm: 288 }, rear: { leftMm: 262, rightMm: 260 } } }); assert.deepEqual(set.wheels.map((w) => w.title), ['Front', 'Rear']);
  const txt = O.sheetText(B('a', 'Pat Order #1482', '2026-12-25T10:00:00Z'), { name: '#1482', customerName: 'Pat Jones' }); assert.match(txt, /Order #1482 - Pat Jones/); assert.match(txt, /Job: Pat Order #1482/);
});
test('not set up: any of the four settings missing = a clear answer and no call', async () => {
  let calls = 0; const f = async () => { calls++; throw new Error('no'); };
  for (const env of [{}, { OWN_ORDERS_URL: 'x', OWN_ORDERS_SECRET: 'y' }, { BENCH_ADMIN_URL: 'x', BENCH_ADMIN_SECRET: 'y' }]) { const v = await O.loadView(env, f); assert.equal(v.ok, true); assert.deepEqual(v.rows, []); assert.ok(!(v.configured.orders && v.configured.builds)); }
  assert.equal(calls, 0);
});
test('load: reads both APIs (list and list-builds with the right headers), pages builds, matches, makes the status; nothing is written', async () => {
  const calls = [];
  const f = async (url, init) => { const body = JSON.parse(init.body); calls.push({ url, body, headers: init.headers });
    if (url === ENV.OWN_ORDERS_URL) return { ok: true, json: async () => ({ ok: true, orders: [ORD('#1482'), ORD('#1600', { hasLengthBlock: true })] }) };
    return { ok: true, json: async () => ({ ok: true, items: body.before ? [B('b1', 'Old Order #1600', '2026-12-01T00:00:00Z')] : [B('b2', 'Pat Order #1482', '2026-12-25T00:00:00Z')], nextBefore: body.before ? null : '2026-12-25T00:00:00Z' }) }; };
  const v = await O.loadView(ENV, f);
  assert.deepEqual(v.rows.map((r) => r.status), ['Calculated', 'On order note']); assert.equal(v.rows[0].build.id, 'b2');
  assert.ok(calls.every((c) => ['list', 'list-builds'].includes(c.body.action)), 'only reads'); assert.equal(calls.find((c) => c.url === ENV.OWN_ORDERS_URL).headers['x-own-orders-secret'], 's1'); assert.equal(calls.find((c) => c.url === ENV.BENCH_ADMIN_URL).headers['x-bench-admin-secret'], 's2');
});
test('confirm-then-note: no write without confirm: true; preview never writes', async () => {
  const sent = []; const f = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ ok: true, text: 'BLOCK', replaced: false }) }; };
  await assert.rejects(() => O.writeNote(ENV, f, { orderId: 'o1', note: 'N', version: 'v1' }), /confirm/); await assert.rejects(() => O.writeNote(ENV, f, { orderId: 'o1', note: 'N', version: 'v1', confirm: 'yes' }), /confirm/); assert.equal(sent.length, 0);
  const p = await O.previewNote(ENV, f, { orderId: 'o1', build: { leftMm: 1 } }); assert.equal(p.text, 'BLOCK'); assert.equal(sent[0].action, 'preview');
  const w = await O.writeNote(ENV, f, { orderId: 'o1', note: 'N', version: 'v1', confirm: true }); assert.equal(w.ok, true); assert.equal(sent[1].action, 'note');
});
test('an API error comes back as a plain message', async () => {
  const f = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: { message: 'Not allowed.' } }) });
  await assert.rejects(() => O.loadView(ENV, f), /Not allowed/);
});
test('email path: goes through the mail function once, to Jerry\'s side only (the function decides the address), plain text sheet', async () => {
  const sent = []; await O.emailReport({ order: { name: '#1482', customerName: 'Pat Jones' }, build: B('a', 'Pat Order #1482', '2026-12-25T10:00:00Z'), mail: async (m) => sent.push(m) });
  assert.equal(sent.length, 1); assert.match(sent[0].subject, /#1482/); assert.match(sent[0].text, /262 \/ 260 mm/); assert.equal(sent[0].to, undefined);
});
test('the API route: password needed; note without confirm is refused; email sends to REPORT_EMAIL only', async () => {
  process.env.DASHBOARD_PASSWORD = 'pw'; Object.assign(process.env, ENV);
  const { default: h } = await import('../pages/api/own-orders.js');
  const run = async (body, auth = 'pw', method = 'POST') => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; await h({ method, headers: auth ? { 'x-dashboard-auth': auth } : {}, body }, r); return r; };
  assert.equal((await run({ action: 'load' }, 'bad')).code, 401); assert.equal((await run({ action: 'load' }, null)).code, 401); assert.equal((await run({}, 'pw', 'GET')).code, 405);
  const n = await run({ action: 'note', orderId: 'o1', build: {} }); assert.equal(n.code, 502); assert.match(n.body.error, /confirm/);
  delete process.env.RESEND_API_KEY; delete process.env.REPORT_EMAIL; assert.equal((await run({ action: 'email', order: {}, build: {} })).code, 409);
  assert.equal((await run({ action: 'zzz' })).code, 400);
});

test('Backend 1 errors (a string code) become plain sentences; the Bench admin error shape too', async () => {
  const mk = (status, body) => async () => ({ ok: false, status, json: async () => body });
  for (const code of ['NOT_CONFIGURED', 'UNAUTHORIZED', 'TOO_LARGE', 'RATE_LIMITED', 'BAD_REQUEST', 'ORDER_NOT_FOUND', 'ORDER_CANCELLED', 'NOTE_TOO_LONG', 'SHOPIFY_ERROR']) {
    await assert.rejects(() => O.previewNote(ENV, mk(400, { ok: false, error: code, message: 'raw words' }), { orderId: 'o', build: {} }), (e) => !/raw words|^[A-Z_]+$/.test(e.message) && e.message.length > 20, code);
  }
  await assert.rejects(() => O.previewNote(ENV, mk(404, { ok: false, error: 'ORDER_NOT_FOUND', message: 'x' }), { orderId: 'o', build: {} }), /not found/);
  await assert.rejects(() => O.previewNote(ENV, mk(409, { ok: false, error: 'ORDER_CANCELLED', message: 'x' }), { orderId: 'o', build: {} }), /cancelled/);
  await assert.rejects(() => O.loadView(ENV, mk(401, { ok: false, error: { code: 'unauthorized', message: 'Not allowed.' } })), /secret/);
  await assert.rejects(() => O.loadView(ENV, mk(500, null)), /status 500/);
});
test('the confirm flag is our own check and is never sent to Backend 1 (it refuses unknown fields); note sends exactly {action, orderId, note, version}; preview sends {action, orderId, build}', async () => {
  const sent = []; const f = async (u, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ ok: true, text: 'T', replaced: false }) }; };
  await O.writeNote(ENV, f, { orderId: '6123456789012', note: 'N', version: 'v1', confirm: true }); await O.previewNote(ENV, f, { orderId: '6123456789012', build: { leftMm: 1 } });
  assert.deepEqual(Object.keys(sent[0]).sort(), ['action', 'note', 'orderId', 'version']); assert.deepEqual(Object.keys(sent[1]).sort(), ['action', 'build', 'orderId']);
});
test('an empty customer name shows (name not available); the match still works by order number', async () => {
  const f = async (url, init) => { const b = JSON.parse(init.body);
    if (url === ENV.OWN_ORDERS_URL) return { ok: true, json: async () => ({ ok: true, orders: [ORD('#1482', { customerName: '' })] }) };
    return { ok: true, json: async () => ({ ok: true, items: [B('b1', 'Order #1482', '2026-12-25T00:00:00Z')], nextBefore: null }) }; };
  const v = await O.loadView(ENV, f); assert.equal(v.rows[0].customerLabel, '(name not available)'); assert.equal(v.rows[0].status, 'Calculated'); assert.equal(v.rows[0].build.id, 'b1');
});
test('the email sheet may carry the job name (Jerry\'s own); the page shows the help line, the confirm shows order number and customer', () => {
  assert.match(O.sheetText(B('a', 'Pat Jones Order #1482', '2026-12-25T00:00:00Z'), { name: '#1482', customerName: '' }), /Job: Pat Jones Order #1482/);
  const src = require('fs').readFileSync(require('path').join(__dirname, '../components/tabs/OwnOrders.js'), 'utf8');
  assert.match(src, /Shows open orders where the customer sends their own hub or rim\./); assert.match(src, /Order note: \{pv\.orderName\}/); assert.match(src, /The customer can read the order note\./);
});
