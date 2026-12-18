// Run with: npm test
// The background copy of the Component library (lib/component-warm.js): it is read only, used once, dropped after any save / undo / Apply / conflict,
// and a stale copy can never be saved over newer data (the server's version check still decides). No network, no real files.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createWarmCache, fetchComponentTabs, IDLE_LIMIT_MS, TABS } = require('../lib/component-warm');
const { readFile, saveFiles } = require('../lib/components-store');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const clock = (t0 = 1000) => { const c = { t: t0, now: () => c.t }; return c; };

test('warm copy: used once, then gone', () => {
  const c = clock(); const w = createWarmCache({ now: c.now });
  const token = w.begin(); assert.equal(w.put(token, { n: 1 }), true); assert.equal(w.has(), true);
  assert.deepEqual(w.take(), { n: 1 });
  assert.equal(w.take(), null); assert.equal(w.has(), false);
});

test('warm copy: older than the idle limit is not used', () => {
  const c = clock(); const w = createWarmCache({ now: c.now });
  w.put(w.begin(), { n: 1 }); c.t += IDLE_LIMIT_MS - 1; assert.equal(w.has(), true);
  c.t += 2; assert.equal(w.has(), false); assert.equal(w.take(), null);
  assert.ok(IDLE_LIMIT_MS <= 5 * 60 * 1000, 'a few minutes at most');
});

test('warm copy: a save / undo / Apply / conflict drops it, and a fetch that was still running cannot store it afterwards', () => {
  const w = createWarmCache();
  w.put(w.begin(), { n: 1 }); w.drop(); assert.equal(w.take(), null);
  const token = w.begin();              // a background fetch starts ...
  w.drop();                             // ... a save happens meanwhile ...
  assert.equal(w.put(token, { n: 'stale' }), false);   // ... the late answer is refused
  assert.equal(w.take(), null);
  const t2 = w.begin(); w.take();       // a real load started (take) while a background fetch was running
  assert.equal(w.put(t2, { n: 'late' }), false);
});

test('fetchComponentTabs reads the four files through the dashboard route and returns the versions (GET only)', async () => {
  const seen = [];
  const fetchFn = async (url, init) => { seen.push({ url, method: (init && init.method) || 'GET' }); const tab = /tab=(\w+)/.exec(url)[1]; return { ok: true, status: 200, json: async () => ({ [tab]: [{ Title: tab }], shas: { [tab]: 'sha_' + tab } }) }; };
  const out = await fetchComponentTabs({ auth: 'x', fetchFn, cb: 1 });
  assert.deepEqual(Object.keys(out.data).sort(), [...TABS].sort()); assert.equal(out.shas.hubs, 'sha_hubs');
  assert.equal(seen.length, 4); assert.ok(seen.every((s) => s.method === 'GET' && s.url.startsWith('/api/components?tab=')));
  const bad = async () => ({ ok: false, status: 502, json: async () => ({ error: 'GitHub down' }) });
  await assert.rejects(() => fetchComponentTabs({ auth: 'x', fetchFn: bad }), /GitHub down/);
});

// --- a stale warmed copy cannot be saved over a newer one -------------------------------------------------------------------------------------------------------------
const sha = (text) => crypto.createHash('sha1').update(text).digest('hex');
function fakeGithub(files) {
  const store = {}; const commits = [];
  for (const [name, rows] of Object.entries(files)) { const text = JSON.stringify(rows, null, 2); store[name] = { text, sha: sha(text) }; }
  const fetchFn = async (url, init = {}) => {
    const m = /contents\/component-data\/([\w-]+)\.json/.exec(url);
    if (m && (init.method || 'GET') === 'GET') { const f = store[m[1]]; return { ok: true, status: 200, json: async () => ({ sha: f.sha }) }; }
    const b = /git\/blobs\/(\w+)/.exec(url);
    if (b) { const f = Object.values(store).find((x) => x.sha === b[1]); return { ok: !!f, status: f ? 200 : 404, text: async () => (f ? f.text : '') }; }
    if (m && init.method === 'PUT') {
      const body = JSON.parse(init.body); const f = store[m[1]];
      if (!f || body.sha !== f.sha) return { ok: false, status: 409, json: async () => ({}) };
      const text = Buffer.from(body.content, 'base64').toString('utf8'); store[m[1]] = { text, sha: sha(text) }; commits.push({ file: m[1], message: body.message });
      return { ok: true, status: 200, json: async () => ({ content: { sha: store[m[1]].sha } }) };
    }
    throw new Error('unexpected ' + url);
  };
  return { fetchFn, store, commits };
}
const rim = (n, erd = 600) => ({ shopify_variant_id: String(1000 + n), Title: `Rim ${n}`, Vendor: 'Acme', 'Option1 Value': '29"', 'Option2 Value': '28h', 'Variant Metafield: custom.rim_erd [number_decimal]': erd, _rid: `rid_${n}` });
const rows = (n) => Array.from({ length: n }, (_, i) => rim(i + 1));

test('a stale background copy is refused on save when the library changed after it was read, and the newer data stays', async () => {
  const g = fakeGithub({ rims: rows(20) }); const ctx = { fetchFn: g.fetchFn, repo: 'o/r', pat: 'x' };
  const warmed = await readFile({ ...ctx, name: 'rims' });                       // the background copy (version = warmed.sha)
  const w = createWarmCache(); w.put(w.begin(), { data: { rims: warmed.data }, shas: { rims: warmed.sha } });
  // meanwhile somebody else (or a Berd Apply) commits a newer library
  const now = await readFile({ ...ctx, name: 'rims' });
  const newer = rows(20).concat([rim(30)]);
  assert.equal((await saveFiles({ ...ctx, changes: { rims: newer }, baseShas: { rims: now.sha } })).status, 200);
  // the page opens the tab and uses the warmed copy; its version is the OLD one, so saving over the same row is refused
  const copy = w.take(); const edit = copy.data.rims.concat([rim(40)]);   // the user's own change, made on the old copy
  const res = await saveFiles({ ...ctx, changes: { rims: edit }, baseShas: { rims: copy.shas.rims } });
  assert.notEqual(res.status, 200); assert.equal(res.body.code, 'CONFLICT');
  assert.equal(g.commits.length, 1, 'no second commit');
  const final = JSON.parse(g.store.rims.text);
  assert.equal(final.some((r) => r.Title === 'Rim 30'), true, 'the newer row is still there');
  assert.equal(final.some((r) => r.Title === 'Rim 40'), false, 'the stale change did not land');
});

test('a save without the loaded version is still refused (the version check is not bypassed by a warm copy)', async () => {
  const g = fakeGithub({ rims: rows(5) });
  const res = await saveFiles({ fetchFn: g.fetchFn, repo: 'o/r', pat: 'x', changes: { rims: rows(5) }, baseShas: {} });
  assert.equal(res.status, 400); assert.equal(res.body.code, 'NO_BASE'); assert.equal(g.commits.length, 0);
});

// --- the page: where the warm copy is used and dropped, and what runs in the background -----------------------------------------------------------------------------
test('page: the warm copy is used only by the automatic first load; refresh, save, conflict and Apply drop it', () => {
  const p = read('pages/index.js');
  assert.equal((p.match(/useWarm: true/g) || []).length, 1, 'one place asks for the warm copy');
  assert.match(p, /opts && opts\.useWarm === true \? warmCacheRef\.current\.take\(\) : null/);
  assert.match(p, /if \(!warm\) warmCacheRef\.current\.drop\(\)/, 'a real read drops anything warmed earlier');
  const drops = (p.match(/warmCacheRef\.current\.drop\(\)/g) || []).length;
  assert.ok(drops >= 4, 'real read + save done + save conflict/failure + Berd Apply, found ' + drops);
  const save = p.slice(p.indexOf('const saveComponentChanges'), p.indexOf('const fetchComponentHistory'));
  assert.ok(save.includes('baseShas: { [tab]: componentShas[tab] }'), 'every save still sends the loaded version');
  assert.ok(save.includes('warmCacheRef.current.drop()'));
  const berd = p.slice(p.indexOf('const handleBerdApplied'), p.indexOf('const handleBerdApplied') + 400);
  assert.ok(berd.includes('warmCacheRef.current.drop()') && berd.includes('fetchComponentLibrary()'));
});

test('background work: only tab code and the GitHub read of the library; nothing that writes and no Supabase tab', () => {
  const p = read('pages/index.js');
  const code = p.slice(p.indexOf('const BACKGROUND_CODE = ['), p.indexOf('];', p.indexOf('const BACKGROUND_CODE = [')));
  const calls = code.replace(/\(\) => import\('[^']+'\),?\s*/g, '').replace(/\/\/[^\n]*/g, '').replace(/const BACKGROUND_CODE = \[/, '').trim();
  assert.equal(calls, '', 'the list holds only import() loaders (code, no mounting, no data)');
  const eff = p.slice(p.indexOf('// 2a. After the dashboard'), p.indexOf('// 2b. Staged')).replace(/\/\/[^\n]*/g, '');
  assert.ok(eff.includes('fetchComponentTabs({ auth })') && eff.includes('BACKGROUND_CODE.forEach'));
  assert.equal(/fetch\(|supabase|method:\s*'(POST|PUT|DELETE|PATCH)'|get-rules|get-sync-logs|get-abandoned|currency-pricing|api\/social/i.test(eff), false, 'no other data call in the background effect');
  const lib = read('lib/component-warm.js');
  assert.equal(/supabase|POST|PUT|DELETE|PATCH|baseShas|saveFiles/.test(lib.replace(/\/\/[^\n]*/g, '')), false, 'the module only reads');
  // tabs that read Supabase are never mounted (and so never load) in the background: only the dynamic import() of their code runs
  assert.equal(/<(Social|CurrencyPricing|AdminModule|Insights)\b/.test(eff), false);
});

test('page: the Berd dialog still reads Shopify fresh every time it opens', () => {
  const d = read('components/BerdDecisionDialog.js');
  assert.ok(d.includes('/api/hub-berd') && /useEffect\(/.test(d));
  assert.equal(/warm/i.test(d), false, 'the dialog knows nothing about the warm copy');
});

test('grid: rows are built in steps but the list, selection and saves use the whole list', () => {
  const g = read('components/ComponentLibraryGrid.js');
  assert.ok(g.includes('function StagedRows') && g.includes('<StagedRows tab={componentTab} rows={finalFilteredList}'));
  assert.ok(g.includes('setSelectedComponents(finalFilteredList.map('), 'Select all still takes the whole list');
});
