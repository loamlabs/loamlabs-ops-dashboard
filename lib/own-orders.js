// Own-component orders: orders where the customer sends a hub or rim. Jerry saves the finished calculation on his Bench account with the job name
// "<customer name> Order #1482". This file matches builds to orders, builds the sheet text, and talks to the two private APIs (Backend 1's order API, the Bench admin read).
// Nothing is stored here: names and orders are shown from the live answers only.
const crypto = require('crypto');

const ORDER_RE = /order\s*#?\s*(\d{3,7})/i;
const HASH_RE = /#(\d{3,7})/;
/** the order number (digits) a saved build belongs to, from its job text, else its name; null when there is none */
function orderNumberOf(build) {
  const d = (build && build.data) || {};
  for (const text of [build && build.job, build && build.name, d.job, d.name]) {
    if (typeof text !== 'string' || !text) continue;
    const m = text.match(ORDER_RE) || text.match(HASH_RE);
    if (m) return m[1];
  }
  return null;
}
const digitsOf = (orderName) => { const m = String(orderName || '').match(/(\d{3,7})/); return m ? m[1] : null; };

/** which Bench builds belong to which order. Newest build is shown; older ones are listed. builds: newest first. */
function matchBuilds(orders, builds) {
  const byNum = new Map();
  for (const b of builds) { const n = orderNumberOf(b); if (!n) continue; if (!byNum.has(n)) byNum.set(n, []); byNum.get(n).push(b); }
  const used = new Set();
  const rows = orders.map((o) => {
    const list = (byNum.get(digitsOf(o.name)) || []).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    list.forEach((b) => used.add(b.id));
    return { ...o, build: list[0] || null, older: list.slice(1) };
  });
  return { rows, unmatched: builds.filter((b) => !used.has(b.id)) };
}
/** small tag for an order whose payment is authorized but not captured yet (Backend 1 sends financialStatus; an old service sends nothing) */
const paymentTag = (row) => (row && row.financialStatus === 'authorized' ? 'Payment authorized, not captured yet' : '');
const SKIP_TEXT = { notPaidOrAuthorized: 'not paid yet', cancelled: 'cancelled', fulfilled: 'already fulfilled', systemBuild: 'I9 System build', noCustomerPart: 'with no customer part', buildUnreadable: 'with an unreadable build', overListLimit: 'over the list limit' };
/** one quiet line from Backend 1's list summary ('' when the service is old and sends none). Counts only. */
function summaryLine(sm) {
  if (!sm || typeof sm !== 'object' || !Number.isFinite(sm.ordersLookedAt) || !Number.isFinite(sm.listed)) return '';
  let t = 'Looked at ' + sm.ordersLookedAt + ' open order' + (sm.ordersLookedAt === 1 ? '' : 's') + ', listed ' + sm.listed + '.';
  const parts = Object.keys(SKIP_TEXT).filter((k) => Number.isFinite(sm.skipped && sm.skipped[k]) && sm.skipped[k] > 0).map((k) => sm.skipped[k] + ' ' + SKIP_TEXT[k]);
  if (parts.length) t += ' Skipped: ' + parts.join(', ') + '.';
  if (sm.complete === false) t += ' The list stopped early.';
  return t;
}
const statusOf = (row) => (row.hasLengthBlock ? 'On order note' : row.build ? 'Calculated' : 'Waiting for part');
const awaitedOf = (o) => (o.parts || []).map((p) => (p.wheel || '') + ' ' + (p.kind || '') + ' (customer\'s own)').map((s) => s.trim().replace(/^./, (c) => c.toUpperCase())).join(', ') || 'Customer\'s own part';

const num = (v, d) => (Number.isFinite(v) ? String(Math.round(v * Math.pow(10, d)) / Math.pow(10, d)) : '');
const pair = (l, r, d, unit) => (Number.isFinite(l) || Number.isFinite(r) ? (num(l, d) || '-') + ' / ' + (num(r, d) || '-') + (unit ? ' ' + unit : '') : '');
/** the wheels inside a saved build: a wheelset gives two, a single wheel one */
function wheelsOf(data) {
  const d = data || {};
  if (d.wheel === 'Both') return [['Front', d.front || {}], ['Rear', d.rear || {}]];
  return [[d.wheel || d.position || 'Wheel', d]];
}
/** the clean sheet as rows [label, value] per wheel; empty values are dropped */
function sheetOf(build) {
  const data = (build && build.data) || {};
  const wheels = wheelsOf(data).map(([title, w]) => ({
    title,
    rows: [
      ['Rim', w.rim], ['Hub', w.hub], ['Hub type', w.hubType],
      ['Spoke', [w.spoke, Number.isFinite(w.spokeCount) ? w.spokeCount + ' spokes' : ''].filter(Boolean).join(', ')],
      ['Crosses (L / R)', pair(w.crossL, w.crossR, 0)],
      ['Recommended length (L / R)', pair(w.leftMm, w.rightMm, 0, 'mm')],
      ['Geometric length (L / R)', pair(w.geoLeftMm, w.geoRightMm, 2, 'mm')],
      ['Tension (L / R)', pair(w.tensionLeftKgf, w.tensionRightKgf, 0, 'kgf')],
      ['Tension ratio', Number.isFinite(w.tensionRatio) ? num(w.tensionRatio, 0) + '%' : ''],
      ['Bracing angle (L / R)', pair(w.bracingLeftDeg, w.bracingRightDeg, 1, 'deg')],
      ['ERD', Number.isFinite(w.erdMm) ? num(w.erdMm, 1) + ' mm' : ''], ['Weight', Number.isFinite(w.weightG) ? num(w.weightG, 0) + ' g' : ''],
    ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''),
  }));
  return { job: (build && (build.job || data.job)) || '', name: (build && (build.name || data.name)) || '', savedAt: (build && build.createdAt) || '', wheels };
}
function sheetText(build, order) {
  const s = sheetOf(build); const lines = [];
  if (order) lines.push('Order ' + (order.name || '') + (order.customerName ? ' - ' + order.customerName : ''));
  if (s.job) lines.push('Job: ' + s.job);
  if (s.savedAt) lines.push('Saved: ' + String(s.savedAt).slice(0, 10));
  for (const w of s.wheels) { lines.push('', w.title.toUpperCase()); for (const [k, v] of w.rows) lines.push(k + ': ' + v); }
  return lines.join('\n');
}

const configured = (env) => ({ orders: !!(env.OWN_ORDERS_URL && env.OWN_ORDERS_SECRET), builds: !!(env.BENCH_ADMIN_URL && env.BENCH_ADMIN_SECRET) });

// Backend 1's errors are { ok:false, error:'CODE', message } (the code is a STRING); the Bench admin read uses { error:{ code, message } }. Both come out as one plain sentence.
const ERROR_TEXT = {
  NOT_CONFIGURED: 'The order service is not set up yet (its secret is missing on that project).',
  UNAUTHORIZED: 'The order service did not accept the secret. Check that the same OWN_ORDERS_SECRET is set on both projects.',
  TOO_LARGE: 'That request was too large for the order service.',
  RATE_LIMITED: 'The order service says too many requests. Wait a minute and try again.',
  BAD_REQUEST: 'The order service could not accept that build (a field it does not know, or a value that is not valid).',
  ORDER_NOT_FOUND: 'That order was not found. It may have been archived; press Refresh.',
  ORDER_CANCELLED: 'That order is cancelled, so nothing was written.',
  NOTE_TOO_LONG: 'The note is over the 5000 character limit, so nothing was written.',
  NOTE_CHANGED: 'The note was changed in Shopify after you opened this. Press Preview again.',
  NOTHING_TO_UNDO: 'There is no earlier note to put back.',
  BACKUP_NOT_AVAILABLE: "The note could not be backed up, so nothing was written. Try again in a minute; if it keeps happening, tell Jerry's lead agent.",
  SHOPIFY_ERROR: 'Shopify did not answer the order service. Nothing was written; try again in a moment.',
};
function errorSentence(j, status) {
  const code = j && (typeof j.error === 'string' ? j.error : j.error && j.error.code);
  if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
  if (code === 'unauthorized') return ERROR_TEXT.UNAUTHORIZED;
  if (code === 'service_unavailable') return 'The Bench service is not available right now (or its secret is not set).';
  const m = j && ((j.error && j.error.message) || j.message);
  return (typeof m === 'string' && m ? m : 'The service answered with status ' + status + '.').slice(0, 200);
}
async function postJson(fetchFn, url, headerName, secret, body) {
  const r = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/json', [headerName]: secret }, body: JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch (e) { /* not json */ }
  if (!r.ok || !j || j.ok === false) {
    const e = new Error(errorSentence(j, r.status));
    e.code = j && (typeof j.error === 'string' ? j.error : j.error && j.error.code) || null;   // Backend 1's code (the page turns it into plain words)
    if (j && typeof j.version === 'string') e.version = j.version;
    throw e;
  }
  return j;
}
const ordersApi = (env, fetchFn) => (body) => postJson(fetchFn, env.OWN_ORDERS_URL, 'x-own-orders-secret', env.OWN_ORDERS_SECRET, body);
const benchApi = (env, fetchFn) => (body) => postJson(fetchFn, env.BENCH_ADMIN_URL, 'x-bench-admin-secret', env.BENCH_ADMIN_SECRET, body);

/** everything the tab shows. Reads only. Pages the Bench list (newest first) up to maxBuilds. */
async function loadView(env, fetchFn, { maxBuilds = 300 } = {}) {
  const cfg = configured(env);
  if (!cfg.orders || !cfg.builds) return { ok: true, configured: cfg, rows: [], unmatched: [] };
  const [o, builds] = await Promise.all([ordersApi(env, fetchFn)({ action: 'list' }), (async () => {
    const all = []; let before = null;
    for (let i = 0; i < 5 && all.length < maxBuilds; i++) { const j = await benchApi(env, fetchFn)({ action: 'list-builds', limit: 100, before }); all.push(...(j.items || [])); before = j.nextBefore; if (!before) break; }
    return all;
  })()]);
  const { rows, unmatched } = matchBuilds(o.orders || [], builds);
  const out = { ok: true, configured: cfg, rows: rows.map((r) => ({ ...r, customerName: r.customerName || '', customerLabel: r.customerName || '(name not available)', status: statusOf(r), awaited: awaitedOf(r) })), unmatched };
  if (o && o.summary && typeof o.summary === 'object') out.summary = o.summary;   // only when the service sends it
  return out;
}

/* ---------------- the note: preview -> edit -> save -> undo (Backend 1's actions preview, note, restore) ---------------- */
const NOTE_LIMIT = 5000;
const noteLength = (t) => String(t == null ? '' : t).length;
const overLimit = (t) => noteLength(t) > NOTE_LIMIT;
/** what the preview answer means for the screen: { kind: 'old' | 'unreadable' | 'ok', ... }. An old service (not deployed yet) sends only { text }. */
function previewView(ans) {
  const a = ans && typeof ans === 'object' ? ans : {};
  if (a.noteError) return { kind: 'unreadable', text: typeof a.text === 'string' ? a.text : '', message: typeof a.noteError === 'string' ? a.noteError : 'The order note could not be read, so it cannot be changed from here.' };
  if (typeof a.proposed !== 'string' || typeof a.version !== 'string') return { kind: 'old' };
  return {
    kind: 'ok', original: typeof a.original === 'string' ? a.original : '', proposed: a.proposed, version: a.version,
    removed: Array.isArray(a.removed) ? a.removed.filter((r) => r && typeof r.text === 'string').map((r) => ({ wheel: r.wheel || '', text: r.text })) : [],
    replacedBlock: a.replacedBlock === true, cancelled: a.cancelled === true,
  };
}
const OLD_SERVICE_TEXT = 'The note preview is not available yet.';
/** Save is allowed only for a readable, not cancelled order, a text inside the limit, and a version from the preview */
const canSave = (pv, text) => !!pv && pv.kind === 'ok' && !pv.cancelled && !!pv.version && !overLimit(text) && String(text).trim() !== '';
/** plain words for the errors of save (context 'save') and undo (context 'undo'); never a code */
function noteErrorText(code, context, fallback) {
  if (code === 'NOTE_CHANGED') return context === 'undo' ? 'The note was changed in Shopify after you saved, so nothing was put back.' : ERROR_TEXT.NOTE_CHANGED;
  if (ERROR_TEXT[code]) return ERROR_TEXT[code];
  return String(fallback || 'The service could not do that.').slice(0, 200);
}
function savedText(ans) {
  const a = ans && typeof ans === 'object' ? ans : {};
  return { text: 'Saved to the order note.', warning: a.slipChanged === true ? String(a.warning || 'The customer slip part of the note was edited.').slice(0, 300) : '', version: typeof a.version === 'string' ? a.version : '' };
}

/** the preview (reads only): the note as it is and as it would become */
async function previewNote(env, fetchFn, { orderId, build }) { return ordersApi(env, fetchFn)({ action: 'preview', orderId, build }); }
/** saves the text Jerry edited, only with confirm === true (the page's Save button) and the version from the preview */
async function writeNote(env, fetchFn, { orderId, note, version, confirm }) {
  if (confirm !== true) throw new Error('The note is only written after you confirm it.');
  if (typeof note !== 'string' || !note.trim()) throw new Error('There is no note text to save.');
  if (typeof version !== 'string' || !version) throw new Error('The note has no version from the preview. Press Preview again.');
  return ordersApi(env, fetchFn)({ action: 'note', orderId, note, version });
}
/** Undo, one step: puts the note before the last save back */
async function restoreNote(env, fetchFn, { orderId, confirm }) {
  if (confirm !== true) throw new Error('The earlier note is only put back after you press Undo.');
  return ordersApi(env, fetchFn)({ action: 'restore', orderId });
}
/** the report email to Jerry (never to a customer) */
async function emailReport({ order, build, mail }) {
  const text = sheetText(build, order);
  await mail({ subject: 'Own-component order ' + (order && order.name ? order.name : '') + ': spoke lengths', text });
  return { ok: true };
}
const hashOf = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 10);

module.exports = { NOTE_LIMIT, OLD_SERVICE_TEXT, noteLength, overLimit, previewView, canSave, noteErrorText, savedText, restoreNote, paymentTag, summaryLine, errorSentence, orderNumberOf, digitsOf, matchBuilds, statusOf, awaitedOf, sheetOf, sheetText, wheelsOf, configured, loadView, previewNote, writeNote, emailReport, hashOf };
