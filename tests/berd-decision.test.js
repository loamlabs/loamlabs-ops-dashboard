// Run with: npm test   (no network, no Supabase)
// The Berd decision: note format, the plan, the endpoint (Shopify first, then the library), the log and undo, and the guard on the library column.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../lib/berd-decision');
const { handleHubBerd } = require('../lib/hub-berd-api');
const { saveFiles } = require('../lib/components-store');

const KEY = B.BERD_KEY;
// ---------- fakes: a tiny GitHub (files by name, shas) and a tiny Shopify (products with variants) ----------
function fakeGithub(files, { failPut = [] } = {}) {
  const shas = new Map(Object.keys(files).map((n, i) => [n, `sha${i}`])); let n = 100; const puts = []; const blobs = new Map();
  const bump = (name) => { const s = `sha${++n}`; shas.set(name, s); blobs.set(s, JSON.stringify(files[name])); };
  Object.keys(files).forEach((name) => blobs.set(shas.get(name), JSON.stringify(files[name])));
  const fetchFn = async (url, init = {}) => {
    const m = String(url).match(/\/contents\/component-data\/([a-z-]+)\.json/); const b = String(url).match(/\/git\/blobs\/(sha\d+)/);
    if (b) return { ok: true, status: 200, text: async () => blobs.get(b[1]) };
    if (!m) return { ok: false, status: 404, json: async () => ({}) };
    const name = m[1];
    if ((init.method || 'GET') === 'GET') { if (!shas.has(name)) return { ok: false, status: 404, json: async () => ({}) }; return { ok: true, status: 200, json: async () => ({ sha: shas.get(name) }) }; }
    if (failPut.includes(name)) return { ok: false, status: 500, json: async () => ({}) };
    const body = JSON.parse(init.body); files[name] = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')); bump(name); puts.push({ name, message: body.message, content: files[name] });
    return { ok: true, status: 200, json: async () => ({ content: { sha: shas.get(name) } }) };
  };
  return { fetchFn, files, puts };
}
function fakeShopify(products) {
  const calls = []; const order = [];
  const gql = async (query, vars) => {
    if (/metafieldsSet/.test(query)) { calls.push('set'); order.push('shopify-set'); for (const m of vars.m) { const p = products[m.ownerId.split('/').pop()]; p.meta[m.key] = m.value; } return { metafieldsSet: { userErrors: [] } }; }
    if (/metafieldsDelete/.test(query)) { calls.push('del'); order.push('shopify-del'); for (const m of vars.m) { delete products[m.ownerId.split('/').pop()].meta[m.key]; } return { metafieldsDelete: { userErrors: [] } }; }
    calls.push('read'); const p = products[vars.id.split('/').pop()];
    if (!p) return { product: null };
    return { product: { id: vars.id, title: p.title, status: 'ACTIVE', tags: p.tags, bc: p.meta.berd_compatible ? { value: p.meta.berd_compatible } : null, bn: p.meta.berd_note ? { value: p.meta.berd_note } : null,
      variants: { pageInfo: { hasNextPage: !!p.more }, nodes: p.variants.map((v) => ({ id: `gid://shopify/ProductVariant/${v.id}`, title: v.title, bc: v.value ? { value: v.value } : null })) } } };
  };
  return { gql, calls, order, products };
}
const hubRow = (pid, vid, extra = {}) => ({ Vendor: 'Acme', Title: `Acme Hub ${pid}`, shopify_product_id: pid, shopify_variant_id: vid, 'Option1 Value': '28h', 'Metafield: custom.hub_type [single_line_text_field]': 'Classic Flange', _rid: `rid_${vid}`, ...extra });
function world({ productMeta = {}, variantValues = [], tags = ['component:hub'], failPut = [] } = {}) {
  const hubs = [hubRow(1001, 1), hubRow(1001, 2), hubRow(1001, 3), hubRow(2002, 4), hubRow(0, 0, { shopify_variant_id: '' })];
  const gh = fakeGithub({ hubs }, { failPut });   // no log file yet
  const sh = fakeShopify({ 1001: { title: 'Acme Hub 1001', tags, meta: { ...productMeta }, variants: [{ id: 1, title: 'v1', value: variantValues[0] || '' }, { id: 2, title: 'v2', value: variantValues[1] || '' }, { id: 3, title: 'v3', value: '' }] }, 2002: { title: 'Acme Hub 2002', tags, meta: {}, variants: [{ id: 4, title: 'v4', value: '' }] } });
  const env = { DASHBOARD_PASSWORD: 'pw', GITHUB_COMPONENTS_REPO: 'o/r', GITHUB_COMPONENTS_PAT: 'pat', BERD_WRITE_ENABLED: 'on' };
  const call = (method, bodyOrQuery, over = {}) => handleHubBerd({ method, query: method === 'GET' ? bodyOrQuery : {}, body: method === 'POST' ? bodyOrQuery : {}, headers: { 'x-dashboard-auth': 'pw' }, env: { ...env, ...over }, fetchFn: gh.fetchFn, gql: sh.gql });
  return { gh, sh, call, hubs: () => gh.files.hubs };
}

test('note format: "<code>: free text", a code alone, anything else reads as other', () => {
  assert.deepEqual(B.parseNote('inline-bolt: OneUp 6-bolt flange'), { code: 'inline-bolt', text: 'OneUp 6-bolt flange' });
  assert.deepEqual(B.parseNote('inserts-only'), { code: 'inserts-only', text: '' });
  assert.deepEqual(B.parseNote('Berd says no, see their list'), { code: 'other', text: 'Berd says no, see their list' });
  assert.deepEqual(B.parseNote('madeup-code: x'), { code: 'other', text: 'madeup-code: x' });
  assert.deepEqual(B.parseNote(''), { code: '', text: '' });
  assert.equal(B.composeNote('inline-bolt', 'x'), 'inline-bolt: x');
  assert.equal(B.composeNote('radial-only', ''), 'radial-only');
  assert.equal(B.composeNote('', 'free text'), 'other: free text');
  assert.equal(B.composeNote('', ''), '');
  for (const c of B.CODES) assert.deepEqual(B.parseNote(B.composeNote(c, 'some text')), { code: c, text: 'some text' });
  assert.deepEqual(B.CODES, ['inline-bolt', 'radial-only', 'system-hub', 'dynamo-motor', 'paired-spokes', 'inserts-only', 'other']);
  assert.equal(B.CODES.includes('hole-diameter'), false, 'hole size is not a rule');
});

test('input is validated: decision list, known code, note length', () => {
  assert.equal(B.validateInput({ decision: 'maybe' }).ok, false);
  assert.equal(B.validateInput({ decision: 'no', code: 'hole-diameter' }).ok, false);
  assert.equal(B.validateInput({ decision: 'ok', text: 'x'.repeat(300) }).ok, false);
  assert.deepEqual(B.validateInput({ decision: 'NO', code: 'inline-bolt', text: 'a\nb' }), { ok: true, decision: 'no', note: 'inline-bolt: a b' });
  assert.deepEqual(B.validateInput({ decision: '', code: 'inline-bolt', text: 'ignored' }), { ok: true, decision: '', note: '' });
});

test('the plan writes only what changes: set, delete, or nothing', () => {
  assert.deepEqual(B.buildPlan({ decision: '', note: '' }, { decision: 'ok', note: '' }), { set: [{ key: 'berd_compatible', value: 'ok' }], del: [], unchanged: false });
  assert.deepEqual(B.buildPlan({ decision: 'ok', note: '' }, { decision: 'no', note: 'inline-bolt: x' }).set.map((s) => s.key), ['berd_compatible', 'berd_note']);
  assert.deepEqual(B.buildPlan({ decision: 'no', note: 'other: x' }, { decision: 'ok', note: '' }), { set: [{ key: 'berd_compatible', value: 'ok' }], del: ['berd_note'], unchanged: false });
  assert.deepEqual(B.buildPlan({ decision: 'no', note: 'other: x' }, { decision: '', note: '' }).del, ['berd_compatible', 'berd_note']);
  assert.equal(B.buildPlan({ decision: 'ok', note: '' }, { decision: 'ok', note: '' }).unchanged, true);
});

test('the library rows: only that hub, only the decision key, blank removes the key', () => {
  const rows = [hubRow(1, 1), hubRow(1, 2), hubRow(2, 3)];
  const a = B.applyDecisionToRows(rows, 1, 'no');
  assert.equal(a.changed, 2);
  assert.deepEqual(a.rows.map((r) => r[KEY]), ['no', 'no', undefined]);
  const b = B.applyDecisionToRows(a.rows, 1, '');
  assert.equal(b.changed, 2);
  assert.equal(b.rows.some((r) => KEY in r), false);
  assert.equal(B.applyDecisionToRows(rows, 1, '').changed, 0);
});

test('switched off: a preview and nothing is written anywhere', async () => {
  const w = world();
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: 'ok' }, { BERD_WRITE_ENABLED: undefined });
  assert.equal(r.body.ok, false); assert.equal(r.body.switchedOff, true);
  assert.deepEqual(r.body.preview.plan.set, [{ key: 'berd_compatible', value: 'ok' }]);
  assert.equal(w.gh.puts.length, 0); assert.deepEqual(w.sh.calls, ['read']);
});

test('ok on one hub: 3 Shopify calls (read, set, read back), the old values are logged first, then one library commit of that hub\'s rows only', async () => {
  const w = world();
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: 'ok' });
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.shopifyCalls, 3);
  assert.deepEqual(w.sh.calls, ['read', 'set', 'read']);
  assert.equal(w.sh.products[1001].meta.berd_compatible, 'ok');
  assert.equal(w.sh.products[1001].meta.berd_note, undefined);
  assert.deepEqual(w.gh.puts.map((p) => p.name), ['berd-log', 'hubs'], 'the log is written BEFORE the library save, and both after the read');
  assert.deepEqual(w.gh.puts[0].content[0].old, { decision: '', note: '' });
  assert.equal(r.body.library.saved, true); assert.equal(r.body.library.rows, 3);
  assert.deepEqual(w.hubs().map((x) => x[KEY]), ['ok', 'ok', 'ok', undefined, undefined]);
});

test('no with a reason: both fields go to Shopify; hubs.json gets the decision only, never the note or the reason', async () => {
  const w = world();
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: 'no', code: 'inline-bolt', text: 'OneUp rotor bolts line up with spoke holes' });
  assert.equal(r.body.ok, true);
  assert.equal(w.sh.products[1001].meta.berd_compatible, 'no');
  assert.equal(w.sh.products[1001].meta.berd_note, 'inline-bolt: OneUp rotor bolts line up with spoke holes');
  const file = JSON.stringify(w.hubs());
  for (const secret of ['inline-bolt', 'OneUp rotor', 'berd_note', 'line up']) assert.equal(file.includes(secret), false, `hubs.json must not contain "${secret}"`);
  assert.deepEqual(w.hubs().filter((x) => x[KEY]).map((x) => x[KEY]), ['no', 'no', 'no']);
  const libCommit = w.gh.puts.find((p) => p.name === 'hubs');
  assert.equal(libCommit.message.includes('inline-bolt'), false);
});

test('clearing deletes both fields in Shopify and removes the key from the rows', async () => {
  const w = world({ productMeta: { berd_compatible: 'no', berd_note: 'other: x' } });
  await w.call('POST', { action: 'apply', productId: 1001, decision: 'no' });   // first mirror it
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: '' });
  assert.equal(r.body.ok, true);
  assert.equal(w.sh.products[1001].meta.berd_compatible, undefined); assert.equal(w.sh.products[1001].meta.berd_note, undefined);
  assert.equal(w.hubs().some((x) => KEY in x), false);
});

test('Shopify is written first: if the library save fails the answer says so and Shopify keeps the value', async () => {
  const w = world({ failPut: ['hubs'] });
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: 'check' });
  assert.equal(r.body.ok, true);
  assert.equal(r.body.library.saved, false); assert.ok(r.body.library.error);
  assert.equal(w.sh.products[1001].meta.berd_compatible, 'check');
});

test('if the log cannot be written, nothing is written to Shopify', async () => {
  const w = world({ failPut: ['berd-log'] });
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: 'no' });
  assert.equal(r.body.ok, false);
  assert.deepEqual(w.sh.calls, ['read']); assert.equal(w.sh.products[1001].meta.berd_compatible, undefined);
});

test('refused: a variant with its own value, a product that is not a hub, an unknown product, a wrong decision, no password', async () => {
  const a = world({ variantValues: ['no'] });
  const r1 = await a.call('POST', { action: 'apply', productId: 1001, decision: 'ok' });
  assert.equal(r1.status, 422); assert.match(r1.body.error, /carry their own Berd value/); assert.deepEqual(a.sh.calls, ['read']);
  const b = world({ tags: ['component:rim'] });
  assert.match((await b.call('POST', { action: 'apply', productId: 1001, decision: 'ok' })).body.error, /not tagged as a hub/);
  const c = world();
  assert.match((await c.call('POST', { action: 'apply', productId: 9999, decision: 'ok' })).body.error, /no product/);
  assert.equal((await c.call('POST', { action: 'apply', productId: 1001, decision: 'maybe' })).status, 422);
  const bad = await handleHubBerd({ method: 'POST', body: { productId: 1001, decision: 'ok' }, headers: {}, env: { DASHBOARD_PASSWORD: 'pw', GITHUB_COMPONENTS_REPO: 'o/r', GITHUB_COMPONENTS_PAT: 'p' }, fetchFn: c.gh.fetchFn, gql: c.sh.gql });
  assert.equal(bad.status, 401);
});

test('a read that does not match what was written is reported, not hidden', async () => {
  const w = world();
  const orig = w.sh.gql; let reads = 0;
  const lying = async (q, v) => { const d = await orig(q, v); if (/product\(id/.test(q) && ++reads === 2) d.product.bc = { value: 'something-else' }; return d; };
  const r = await handleHubBerd({ method: 'POST', body: { action: 'apply', productId: 1001, decision: 'ok' }, headers: { 'x-dashboard-auth': 'pw' }, env: { DASHBOARD_PASSWORD: 'pw', GITHUB_COMPONENTS_REPO: 'o/r', GITHUB_COMPONENTS_PAT: 'p', BERD_WRITE_ENABLED: 'on' }, fetchFn: w.gh.fetchFn, gql: lying });
  assert.equal(r.body.ok, false); assert.match(r.body.error, /did not read back as written/);
  assert.equal(w.gh.puts.some((p) => p.name === 'hubs'), false, 'no library save after a bad read back');
});

test('undo puts the old values back exactly (including a free-text note) and does not undo an undo', async () => {
  const w = world({ productMeta: { berd_compatible: 'check', berd_note: 'Berd says: ask them first' } });
  const e1 = await w.call('POST', { action: 'apply', productId: 1001, decision: 'no', code: 'inline-bolt', text: 'x' });
  assert.equal(e1.body.ok, true);
  const u = await w.call('POST', { action: 'undo', productId: 1001 });
  assert.equal(u.body.ok, true);
  assert.equal(w.sh.products[1001].meta.berd_compatible, 'check');
  assert.equal(w.sh.products[1001].meta.berd_note, 'Berd says: ask them first');
  assert.deepEqual(w.hubs().filter((x) => x[KEY]).map((x) => x[KEY]), ['check', 'check', 'check']);
  const log = w.gh.files['berd-log'];
  assert.deepEqual(log.map((x) => x.kind), ['edit', 'undo']);
  assert.equal((await w.call('POST', { action: 'undo', productId: 2002 })).status, 404);
});

test('GET: the current values from Shopify, the parsed reason, writing on or off, and whether an undo exists', async () => {
  const w = world({ productMeta: { berd_compatible: 'no', berd_note: 'inline-bolt: bolts line up' } });
  const g = await w.call('GET', { productId: '1001' });
  assert.equal(g.status, 200);
  assert.deepEqual([g.body.decision, g.body.code, g.body.text, g.body.enabled, g.body.canUndo], ['no', 'inline-bolt', 'bolts line up', true, false]);
  assert.deepEqual(g.body.codes.map((c) => c.code), B.CODES);
  const off = await w.call('GET', { productId: '1001' }, { BERD_WRITE_ENABLED: 'off' });
  assert.equal(off.body.enabled, false);
});

test('the grid cannot change the Berd column: a normal save that does is refused; the endpoint\'s own save is allowed', async () => {
  const rows = [hubRow(1, 1), hubRow(1, 2)];
  const gh = fakeGithub({ hubs: rows });
  const edited = rows.map((r) => ({ ...r, [KEY]: 'ok' }));
  const refused = await saveFiles({ fetchFn: gh.fetchFn, repo: 'o/r', pat: 'p', changes: { hubs: edited }, baseShas: { hubs: 'sha0' }, lockedKeys: [KEY] });
  assert.equal(refused.status, 422); assert.equal(refused.body.code, 'LOCKED_COLUMN'); assert.equal(gh.puts.length, 0);
  const noChange = await saveFiles({ fetchFn: gh.fetchFn, repo: 'o/r', pat: 'p', changes: { hubs: rows.map((r) => ({ ...r, 'Option1 Value': '32h' })) }, baseShas: { hubs: 'sha0' }, lockedKeys: [KEY] });
  assert.equal(noChange.status, 200, 'other edits still save');
  const allowed = await saveFiles({ fetchFn: gh.fetchFn, repo: 'o/r', pat: 'p', changes: { hubs: edited.map((r) => ({ ...r, 'Option1 Value': '32h' })) }, baseShas: { hubs: 'sha101' }, lockedKeys: [KEY], allowLocked: true });
  assert.equal(allowed.status, 200);
});

test('no Supabase anywhere in the Berd code, and the old bulk endpoint is not used', () => {
  for (const f of ['lib/berd-decision.js', 'lib/hub-berd-api.js', 'pages/api/hub-berd.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.equal(/supabase/i.test(src.replace(/No Supabase|no Supabase|Nothing here talks to Supabase/g, '')), false, f);
    assert.equal(src.includes('bulk-update-metafields'), false, f);
  }
});

// ---------- the grid, the dialog and the page ----------
const { hydrateRows } = require('../lib/component-rows');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a library row keeps its id when its Berd decision is set or cleared (selection and unsaved edits stay attached)', () => {
  const row = { Vendor: 'Acme', Title: 'Hub', shopify_product_id: 1, shopify_variant_id: 2, 'Option1 Value': '28h' };
  const a = hydrateRows([row])[0]._rid, b = hydrateRows([{ ...row, [KEY]: 'no' }])[0]._rid, c = hydrateRows([{ ...row, [KEY]: 'ok' }])[0]._rid;
  assert.equal(a, b); assert.equal(a, c);
});

test('the Hubs grid always shows the Berd column, builds its cell from the dialog file and has no other way to edit it', () => {
  const grid = read('components/ComponentLibraryGrid.js');
  assert.ok(grid.includes("componentTab === 'hubs' && !specCols.includes(BERD_KEY)"));
  assert.ok(grid.includes('if (col === BERD_KEY)') && grid.includes('<BerdCell'));
  assert.ok(grid.includes('onBerdEdit'));
  assert.ok(/linked=\{!!\(row\.shopify_variant_id/.test(grid), 'library-only rows are read-only');
  const page = read('pages/index.js');
  assert.ok(page.includes("if (colKey === BERD_KEY)"), 'grid edits and pastes of the column are refused');
  assert.ok(page.includes('delete newComp[BERD_KEY]'), 'a duplicated hub starts without a decision');
  assert.ok(page.includes("key: 'berd_compatible'") && page.includes("categories: ['HUB'], target: 'product'"), 'Sync Audit compares it with Shopify');
  assert.ok(read('pages/api/components.js').includes('lockedKeys: [BERD_KEY]'), 'the grid\'s own save cannot change it');
  const tab = read('components/tabs/ComponentLibrary.js');
  assert.ok(tab.includes('<BerdDecisionDialog') && tab.includes('onBerdEdit={setBerdRow}'));
});

test('the dialog: reads Shopify when it opens, asks before a "no", shows switched-off and variant-value warnings, never sends the note to the library', () => {
  const d = read('components/BerdDecisionDialog.js');
  assert.ok(d.includes('/api/hub-berd?productId='));
  assert.ok(d.includes('Customers will no longer be offered Berd spokes with ${title}. Continue?'));
  assert.ok(d.includes('BERD_WRITE_ENABLED') && d.includes('carry their own Berd value'));
  assert.equal(d.includes('/api/components'), false, 'the dialog never calls the library save itself');
  assert.ok(d.includes('Undo last change'));
});

test('the new Berd files and the audit engine: the registry entry is a product-level HUB field with the exact library column name', () => {
  const page = read('pages/index.js');
  assert.ok(page.includes(`label: '${KEY}'`));
});

test('Sync Selected from Shopify leaves the Berd column to its dialog (Sync Audit still shows a mismatch; Apply with the same values lines the library up)', async () => {
  assert.ok(read('pages/index.js').includes('if (label === BERD_KEY) return;'));
  const w = world({ productMeta: { berd_compatible: 'ok' } });   // Shopify has ok, the library rows have nothing
  const r = await w.call('POST', { action: 'apply', productId: 1001, decision: 'ok' });
  assert.equal(r.body.ok, true); assert.equal(r.body.unchanged, true);
  assert.deepEqual(w.sh.calls, ['read'], 'nothing is written to Shopify');
  assert.deepEqual(w.hubs().filter((x) => x[KEY]).length, 3, 'the library copy is saved');
  assert.equal(w.gh.puts.some((p) => p.name === 'berd-log'), false, 'no log entry for a change that changes nothing in Shopify');
});

test('the dialog is drawn through a portal on the page body, above every layer, and scrolls itself on a short window', () => {
  const d = read('components/BerdDecisionDialog.js');
  assert.ok(d.includes("import { createPortal } from 'react-dom'") && d.includes('createPortal('), 'a portal');
  assert.ok(d.includes('setHost(document.body)'), 'the target is the page body');
  assert.ok(d.includes('fixed inset-0 z-[1000]'), 'above the grid header (z-[100]) and every other layer of the dashboard');
  assert.equal(/className="[^"]*z-\[(80|100)\]/.test(d), false, 'no low layer left on the dialog');
  assert.ok(d.includes('max-h-[calc(100vh-2rem)] overflow-y-auto'), 'the box scrolls inside a short window');
  const grid = read('components/ComponentLibraryGrid.js');
  assert.ok(grid.includes('z-[100]'), 'the grid keeps its own sticky layers (not lowered)');
});
