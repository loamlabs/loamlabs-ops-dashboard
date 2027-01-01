// Run with: npm test
// Batch 5: the order-note screen (preview, edit, save, undo) against a FAKE Backend 1 service. No real order or note is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const O = require('../lib/own-orders');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const ENV = { OWN_ORDERS_URL: 'https://svc.example/api/own-orders', OWN_ORDERS_SECRET: 's3', BENCH_ADMIN_URL: 'https://b', BENCH_ADMIN_SECRET: 'b' };
// a fake of Backend 1's three note actions (shapes from AGENT_BACKEND1_OWN_ORDERS_NOTE_PREVIEW_REPORT.md)
function fakeService({ note = 'AUTOMATED\nREAR WHEEL:\nCALC FAILED - Skipping calculation: Customer is supplying their own rear rim.\n', failNext = null } = {}) {
  const st = { note, version: 'v1', backup: null, sent: [] };
  const fetchFn = async (url, init) => {
    const b = JSON.parse(init.body); st.sent.push({ url, headers: init.headers, body: b });
    const err = (status, error, extra = {}) => ({ ok: false, status, json: async () => ({ ok: false, error, message: error, ...extra }) });
    if (failNext && failNext.action === b.action) { const f = failNext; failNext = null; return err(f.status, f.error, f.extra); }
    if (b.action === 'preview') return { ok: true, status: 200, json: async () => ({ ok: true, original: st.note, proposed: 'AUTOMATED\n[email hidden #1]\n--- Own-component spoke lengths ---\nLeft: 270 mm\n--- end spoke lengths ---', removed: [{ wheel: 'Rear', text: 'REAR WHEEL: CALC FAILED - Customer is supplying their own rear rim.' }], added: 'BLOCK', replacedBlock: false, version: st.version, length: 90, tooLong: false, cancelled: false, text: 'BLOCK' }) };
    if (b.action === 'note') { if (b.version !== st.version) return err(409, 'NOTE_CHANGED', { version: 'v9' }); st.backup = st.note; st.note = b.note; st.version = 'v2'; return { ok: true, status: 200, json: async () => ({ ok: true, written: true, backedUp: true, slipChanged: /CUSTOMER SLIP/.test(b.note) === false && false, version: 'v2' }) }; }
    if (b.action === 'restore') { if (st.backup === null) return err(409, 'NOTHING_TO_UNDO'); const n = st.backup; st.backup = null; st.note = n; st.version = 'v3'; return { ok: true, status: 200, json: async () => ({ ok: true, restored: true, note: n, version: 'v3', savedAt: 'now' }) }; }
    throw new Error('unexpected ' + b.action);
  };
  return { fetchFn, st };
}

test('preview: the answer becomes a view with the removed lines, the proposed note and the version; "replaced" versus "added" is read from replacedBlock', async () => {
  const s = fakeService(); const v = O.previewView(await O.previewNote(ENV, s.fetchFn, { orderId: '6123456789012', build: { wheel: 'Rear' } }));
  assert.equal(v.kind, 'ok'); assert.equal(v.version, 'v1'); assert.equal(v.removed.length, 1); assert.match(v.removed[0].text, /supplying their own rear rim/); assert.match(v.proposed, /Own-component spoke lengths/);
  assert.equal(v.replacedBlock, false); assert.equal(O.previewView({ ok: true, proposed: 'x', version: 'v', replacedBlock: true, removed: [] }).replacedBlock, true);
  assert.deepEqual(O.previewView({ proposed: 'x', version: 'v' }).removed, []);
  assert.equal(s.st.sent[0].body.action, 'preview'); assert.equal(s.st.sent.length, 1, 'preview writes nothing');
});
test('preview with an order that could not be read: only text and noteError, no Save', () => {
  const v = O.previewView({ text: 'BLOCK', noteError: 'The order note could not be read.' });
  assert.equal(v.kind, 'unreadable'); assert.equal(v.text, 'BLOCK'); assert.equal(O.canSave(v, 'anything'), false);
  const page = read('components/tabs/OwnOrders.js'); assert.ok(page.includes("pv.view.kind === 'unreadable'") && page.includes('data-testid="note-unreadable"'));
});
test('an old-style service answer (only text) says the preview is not available yet and does not fall back to the old button', () => {
  assert.equal(O.previewView({ ok: true, text: 'BLOCK', replaced: false }).kind, 'old'); assert.equal(O.previewView(null).kind, 'old');
  assert.equal(O.OLD_SERVICE_TEXT, 'The note preview is not available yet.');
  const page = read('components/tabs/OwnOrders.js'); const ask = page.slice(page.indexOf('const askNote'), page.indexOf('const previewAgain'));
  assert.ok(ask.includes("v.kind === 'old'") && ask.includes('O.OLD_SERVICE_TEXT') && !ask.includes("action: 'note'"));
});
test('save sends the text AS EDITED and the version from the preview, and nothing else', async () => {
  const s = fakeService(); await O.writeNote(ENV, s.fetchFn, { orderId: '6123456789012', note: 'my edited note [email hidden #1]', version: 'v1', confirm: true });
  const b = s.st.sent[0].body; assert.deepEqual(Object.keys(b).sort(), ['action', 'note', 'orderId', 'version']); assert.equal(b.note, 'my edited note [email hidden #1]'); assert.equal(b.version, 'v1'); assert.equal(b.action, 'note');
  await assert.rejects(() => O.writeNote(ENV, s.fetchFn, { orderId: '1', note: 'x', version: 'v1' }), /confirm/);
  await assert.rejects(() => O.writeNote(ENV, s.fetchFn, { orderId: '1', note: 'x', confirm: true }), /version/);
  await assert.rejects(() => O.writeNote(ENV, s.fetchFn, { orderId: '1', note: '  ', version: 'v1', confirm: true }), /no note text/);
  const page = read('components/tabs/OwnOrders.js'); assert.ok(page.includes("note: pv.text, version: pv.view.version, confirm: true"));
});
test('NOTE_CHANGED: plain sentence, the typed text is kept until the person chooses, Save stays off while stale', async () => {
  const s = fakeService(); s.st.version = 'v2';   // changed in Shopify after the preview
  let err; try { await O.writeNote(ENV, s.fetchFn, { orderId: '1', note: 'typed by Jerry', version: 'v1', confirm: true }); } catch (e) { err = e; }
  assert.equal(err.code, 'NOTE_CHANGED'); assert.equal(O.noteErrorText(err.code, 'save', err.message), 'The note was changed in Shopify after you opened this. Press Preview again.');
  const page = read('components/tabs/OwnOrders.js'); const save = page.slice(page.indexOf('const saveNote'), page.indexOf('const undoNote'));
  assert.ok(save.includes("stale: e.code === 'NOTE_CHANGED' ? true : p.stale"));
  assert.ok(!/text:\s*p\./.test(save.slice(save.indexOf('catch'))), 'the error path never touches the text in the box');
  assert.ok(page.includes('Keep my text') && page.includes('Use the new proposed note') && page.includes('disabled={pv.saving || pv.stale ||'));
});
test('too long: the counter goes red and Save is off over 5000; at 5000 it is on', () => {
  const ok = O.previewView({ proposed: 'x', version: 'v' });
  assert.equal(O.NOTE_LIMIT, 5000); assert.equal(O.canSave(ok, 'a'.repeat(5000)), true); assert.equal(O.canSave(ok, 'a'.repeat(5001)), false);
  assert.equal(O.canSave(ok, ''), false); assert.equal(O.canSave({ ...ok, cancelled: true }, 'x'), false);
  const page = read('components/tabs/OwnOrders.js'); assert.ok(page.includes("O.overLimit(pv.text) ? 'text-red-600'") && page.includes('O.canSave(pv.view, pv.text)'));
  assert.equal(O.noteErrorText('NOTE_TOO_LONG', 'save'), 'The note is over the 5000 character limit, so nothing was written.');
  assert.ok(page.includes("t + ' (' + O.noteLength(p.text) + ' characters)'"), 'the service refusal shows the count');
});
test('Undo: puts the earlier note back once; a second Undo says there is nothing to put back', async () => {
  const s = fakeService(); const original = s.st.note;
  await O.writeNote(ENV, s.fetchFn, { orderId: '1', note: 'new note', version: 'v1', confirm: true }); assert.equal(s.st.note, 'new note');
  const r = await O.restoreNote(ENV, s.fetchFn, { orderId: '1', confirm: true }); assert.equal(r.note, original); assert.equal(s.st.note, original);
  assert.deepEqual(Object.keys(s.st.sent[1].body).sort(), ['action', 'orderId']);
  let err; try { await O.restoreNote(ENV, s.fetchFn, { orderId: '1', confirm: true }); } catch (e) { err = e; }
  assert.equal(err.code, 'NOTHING_TO_UNDO'); assert.equal(O.noteErrorText(err.code, 'undo', err.message), 'There is no earlier note to put back.');
  await assert.rejects(() => O.restoreNote(ENV, s.fetchFn, { orderId: '1' }), /Undo/);
  const page = read('components/tabs/OwnOrders.js'); assert.ok(page.includes("'Put the earlier note back.'") && page.includes('data-testid="undo"') && page.includes('data-testid="row-undo"') && page.includes('Undo is available until you leave this page.'));
});
test('after a save: "Saved to the order note.", the slip warning only when slipChanged, the row refreshes to On order note', () => {
  assert.deepEqual(O.savedText({ written: true, slipChanged: false, version: 'v2' }), { text: 'Saved to the order note.', warning: '', version: 'v2' });
  assert.match(O.savedText({ slipChanged: true, warning: 'You edited the customer slip part.' }).warning, /customer slip/);
  assert.ok(O.savedText({ slipChanged: true }).warning.length > 0);
  const page = read('components/tabs/OwnOrders.js'); assert.ok(page.includes('data-testid="slip-warning"') && page.includes('bg-amber-100'));
  const save = page.slice(page.indexOf('const saveNote'), page.indexOf('const undoNote')); assert.ok(save.includes('load();'));
});
test('every error is plain words, never a code', () => {
  const want = { ORDER_CANCELLED: /cancelled, so nothing was written/, BACKUP_NOT_AVAILABLE: /^The note could not be backed up, so nothing was written\. Try again in a minute; if it keeps happening, tell Jerry's lead agent\.$/, NOTE_CHANGED: /Press Preview again/, NOTHING_TO_UNDO: /no earlier note/, NOTE_TOO_LONG: /5000/ };
  for (const [code, re] of Object.entries(want)) assert.match(O.noteErrorText(code, 'save', code), re);
  assert.equal(O.noteErrorText('NOTE_CHANGED', 'undo'), 'The note was changed in Shopify after you saved, so nothing was put back.');
  assert.equal(O.noteErrorText('SOMETHING_NEW', 'save', 'The service said this.'), 'The service said this.');
  assert.ok(!/[A-Z_]{8,}/.test(O.noteErrorText('SOMETHING_NEW', 'save', 'plain words')));
});
test('the screen keeps what worked: list, violet tag, summary line, email, print; and the grey text about hidden details', () => {
  const page = read('components/tabs/OwnOrders.js');
  for (const t of ['O.paymentTag(r)', 'O.summaryLine(view.summary)', 'Email me the report', 'window.print()', 'The customer can read the order note.', '[email hidden #1] and [phone hidden #1] stand for the customer', 'Will be removed:', 'Nothing to remove', 'Show the note as it is now', 'Save note', 'data-testid="removed-list"', 'data-testid="note-text"']) assert.ok(page.includes(t), t);
});
test('no secret reaches the browser: the page holds no secret name or env access, and the route answers only the service reply or a short error', () => {
  const page = read('components/tabs/OwnOrders.js');
  assert.ok(!/process\.env|x-own-orders-secret|x-bench-admin-secret|env\.OWN_ORDERS|env\.BENCH/.test(page), 'no env access or secret header in the page');
  const route = read('pages/api/own-orders.js'); assert.ok(route.includes('x-dashboard-auth') && route.includes('DASHBOARD_PASSWORD'));
  assert.ok(!/OWN_ORDERS_SECRET/.test(route) && /return res\.status\(502\)\.json\(\{ error: String\(e\.message/.test(route));
  const s = fakeService(); return O.previewNote(ENV, s.fetchFn, { orderId: '1', build: {} }).then((ans) => { assert.ok(!JSON.stringify(ans).includes('s3')); assert.equal(s.st.sent[0].headers['x-own-orders-secret'], 's3'); });
});
