// Run with: npm test
// Hub Sound: status logic, file checks, list filters, which products count, and the server (fake Shopify, no network, no real writes).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../lib/hub-sound');
const { handleHubSound, rearProductIds } = require('../lib/hub-sound-api');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const prod = (o = {}) => ({ id: '1', title: 'Hope Pro5 Rear Hub - 6-Bolt', vendor: 'Hope', status: 'ACTIVE', tags: ['component:hub'], hasFreehub: true, ...o });

test('which products count: Active rear hubs with a freehub; not drafts, front-less data, kits or Your Own Hub', () => {
  assert.equal(H.isRearHubProduct(prod()), true);
  assert.equal(H.isRearHubProduct(prod({ status: 'DRAFT' })), false);
  assert.equal(H.isRearHubProduct(prod({ status: 'ARCHIVED' })), false);
  assert.equal(H.isRearHubProduct(prod({ tags: [] })), false);
  assert.equal(H.isRearHubProduct(prod({ hasFreehub: false })), false);
  assert.equal(H.isRearHubProduct(prod({ title: 'Axle End Cap Kit' })), false);
  assert.equal(H.isRearHubProduct(prod({ title: 'Your Own Hub' })), false);
  assert.equal(H.isRearHubProduct(prod({ title: 'Tairin R1 Rear Hub - 6-Bolt - 12x157 Superboost (148 w/SB kit)' })), true, 'an axle kit named inside a real hub title is still a hub');
  assert.equal(H.isRearHubProduct(null), false);
});

test('status: a clip decides first; without a clip, not-needed beats none', () => {
  assert.equal(H.statusOf({ hasSound: true, source: 'mine' }), 'mine');
  assert.equal(H.statusOf({ hasSound: true, source: 'borrowed' }), 'borrowed');
  assert.equal(H.statusOf({ hasSound: true, source: '' }), 'borrowed', 'an unmarked clip is never claimed as ours');
  assert.equal(H.statusOf({ hasSound: false, notNeeded: true }), 'not_needed');
  assert.equal(H.statusOf({ hasSound: false, notNeeded: false }), 'none');
  assert.equal(H.statusOf({ hasSound: true, notNeeded: true, source: 'mine' }), 'mine');
  const r = H.hubRow({ id: 7, title: 'x', vendor: 'v', sound: 'gid://shopify/GenericFile/1', source: 'MINE', notNeeded: 'false' });
  assert.equal(r.status, 'mine'); assert.equal(r.hasSound, true); assert.equal(H.hubRow({ id: 8, notNeeded: 'true' }).status, 'not_needed');
});

test('file checks: type, size, length warning (never a block)', () => {
  assert.equal(H.checkFile({ name: 'a.mp3', size: 1000, type: 'audio/mpeg' }).ok, true);
  assert.equal(H.checkFile({ name: 'a.M4A', size: 1000, type: 'audio/mp4' }).ok, true);
  assert.equal(H.checkFile({ name: 'a.wav', size: 2 * 1024 * 1024, type: 'audio/wav' }).ok, true, 'exactly 2 MB is fine');
  assert.equal(H.checkFile({ name: 'a.wav', size: 2 * 1024 * 1024 + 1 }).ok, false);
  assert.equal(H.checkFile({ name: 'a.ogg', size: 10 }).ok, false);
  assert.equal(H.checkFile({ name: 'a.mp3', size: 0 }).ok, false);
  assert.equal(H.checkFile({ name: 'noext', size: 10 }).ok, false);
  assert.equal(H.checkFile({ name: 'a.mp3', size: 10, type: 'image/png' }).ok, false);
  assert.equal(H.lengthWarning(15), ''); assert.match(H.lengthWarning(15.5), /seconds/); assert.equal(H.lengthWarning(0), '');
});

const rows = [
  { id: '1', vendor: 'Hope', title: 'Hope Pro5 Rear Hub', status: 'mine' }, { id: '2', vendor: 'DT Swiss', title: 'DT Swiss 350 Rear Hub', status: 'borrowed' },
  { id: '3', vendor: 'Industry Nine', title: 'Industry Nine Hydra2 Rear Hub', status: 'none' }, { id: '4', vendor: 'Chris King', title: 'Chris King R45 Rear Hub', status: 'not_needed' }, { id: '5', vendor: 'Hope', title: 'Hope Pro4 Rear Hub', status: 'none' },
];
test('filters, search, sort by maker, counts and the copied names', () => {
  assert.deepEqual(H.countsOf(rows), { mine: 1, borrowed: 1, none: 2, not_needed: 1, all: 5 });
  assert.deepEqual(H.filterList(rows).map((r) => r.id), ['4', '2', '5', '1', '3'], 'sorted by maker, then name');
  assert.deepEqual(H.filterList(rows, { chip: 'none' }).map((r) => r.id), ['5', '3']);
  assert.deepEqual(H.filterList(rows, { search: 'pro' }).map((r) => r.id), ['5', '1']);
  assert.deepEqual(H.filterList(rows, { chip: 'none', search: 'hope' }).map((r) => r.id), ['5']);
  assert.equal(H.namesText(H.filterList(rows, { chip: 'none' })), 'Hope Pro4 Rear Hub\nIndustry Nine Hydra2 Rear Hub');
  assert.equal(H.namesText([]), '');
});

test('the library rear hub ids: Rear rows only, not retired, each product once', () => {
  const P = 'Variant Metafield: custom.wheel_spec_position [single_line_text_field]';
  const lib = [{ [P]: 'Rear', shopify_product_id: 11 }, { [P]: 'Rear', shopify_product_id: 11 }, { [P]: 'Front', shopify_product_id: 12 }, { [P]: 'Rear', shopify_product_id: 13, Status: 'retired' }, { [P]: 'Rear' }, { [P]: 'Rear', shopify_product_id: 14 }];
  assert.deepEqual(rearProductIds(lib), ['11', '14']);
});

// --- the server, with a fake Shopify -----------------------------------------------------------------------------------------------------------------------------------
function fakeShopify({ scopes = ['read_products', 'write_products', 'read_files', 'write_files'], defs = ['hub_sound', 'hub_sound_source', 'hub_sound_not_needed'], withSound = false, denyUrl = false, appTitle = 'LoamLabs Vendor Watcher', sys = [] } = {}) {
  const calls = [];
  const node = (id, extra = {}) => ({ id: `gid://shopify/Product/${id}`, title: 'Hope Pro5 Rear Hub', status: 'ACTIVE', vendor: 'Hope', tags: ['component:hub'], variants: { nodes: [{ fh: { value: '["XD"]' } }] },
    sound: withSound ? { value: 'gid://shopify/GenericFile/9', reference: { url: 'https://cdn.example/a.mp3' } } : null, source: withSound ? { value: 'mine' } : null, notNeeded: null, ...extra });
  const gql = async (q, v) => {
    calls.push((/nodes\(ids/.test(q) ? 'READ_NODES' : q.trim().split(/[\s({]/).slice(0, 2).join(' ')) + (/mutation/.test(q) ? ' [MUTATION]' : ''));
    if (/products\(first/.test(q)) return { data: { products: { nodes: sys.map((s) => ({ id: `gid://shopify/Product/${s.id}`, tags: s.tags || ['component:hub', 'i9_system', 'rearhub'] })) } } };
    if (/nodes\(ids/.test(q)) { if (denyUrl && /GenericFile/.test(q)) return { errors: [{ message: 'Access denied for reference field' }] }; return { data: { nodes: v.ids.map((gid) => { const id = gid.split('/').pop(), s = sys.find((x) => String(x.id) === id); return s ? node(id, { title: s.title, vendor: 'Industry Nine', tags: ['component:hub', 'i9_system'] }) : node(id); }) } }; }
    if (/accessScopes/.test(q)) return { data: { currentAppInstallation: { app: { title: appTitle }, accessScopes: scopes.map((handle) => ({ handle })) } } };
    if (/metafieldDefinitions/.test(q)) return { data: { metafieldDefinitions: { nodes: defs.map((key) => ({ key })) } } };
    if (/product\(id/.test(q)) return { data: { product: node(v.id.split('/').pop()) } };
    if (/stagedUploadsCreate/.test(q)) return { data: { stagedUploadsCreate: { stagedTargets: [{ url: 'https://up.example', resourceUrl: 'https://up.example/f', parameters: [{ name: 'k', value: 'v' }] }], userErrors: [] } } };
    if (/fileCreate/.test(q)) return { data: { fileCreate: { files: [{ id: 'gid://shopify/GenericFile/77' }], userErrors: [] } } };
    if (/metafieldsSet/.test(q)) return { data: { metafieldsSet: { userErrors: [] } } };
    if (/metafieldsDelete/.test(q)) return { data: { metafieldsDelete: { userErrors: [] } } };
    if (/metafieldDefinitionCreate/.test(q)) return { data: { metafieldDefinitionCreate: { createdDefinition: { id: 'd' }, userErrors: [] } } };
    throw new Error('unexpected query ' + q.slice(0, 40));
  };
  return { gql, calls, mutations: () => calls.filter((c) => c.includes('[MUTATION]')) };
}
const P = 'Variant Metafield: custom.wheel_spec_position [single_line_text_field]';
const lib = [{ [P]: 'Rear', shopify_product_id: 11 }, { [P]: 'Rear', shopify_product_id: 12 }];
const env = (on) => ({ DASHBOARD_PASSWORD: 'pw', HUB_SOUND_WRITE_ENABLED: on ? 'on' : '' });
const H1 = { 'x-dashboard-auth': 'pw' };
const run = (f, o) => handleHubSound({ env: env(false), headers: H1, gql: f.gql, libraryRows: lib, ...o });

test('server: wrong password is refused before anything is read', async () => {
  const f = fakeShopify(); const r = await handleHubSound({ method: 'GET', env: env(true), headers: { 'x-dashboard-auth': 'no' }, gql: f.gql, libraryRows: lib });
  assert.equal(r.status, 401); assert.equal(f.calls.length, 0);
});

test('server: the list is one batched read, switched off by default, and no mutation runs', async () => {
  const f = fakeShopify({ withSound: true }); const r = await run(f, { method: 'GET' });
  assert.equal(r.status, 200); assert.equal(r.body.rows.length, 2); assert.equal(r.body.enabled, false); assert.equal(r.body.fieldsReady, true); assert.equal(r.body.canUpload, true);
  assert.equal(r.body.rows[0].status, 'mine'); assert.equal(r.body.rows[0].url, 'https://cdn.example/a.mp3');
  assert.equal(f.calls.filter((c) => c === 'READ_NODES').length, 1, 'one batched product read for 2 products');
  assert.equal(f.mutations().length, 0);
});

test('server: missing fields and missing file permissions are reported; an unreadable link falls back', async () => {
  const f = fakeShopify({ defs: ['hub_sound'], scopes: ['read_products', 'write_products'], denyUrl: true }); const r = await run(f, { method: 'GET' });
  assert.deepEqual(r.body.missingFields, ['hub_sound_source', 'hub_sound_not_needed']); assert.equal(r.body.fieldsReady, false); assert.equal(r.body.canUpload, false); assert.equal(r.body.urlReadable, false);
  assert.equal(r.body.rows.length, 2, 'the list still loads');
});

test('server: with the switch off every change is refused and NOTHING is written or staged', async () => {
  const f = fakeShopify();
  for (const body of [{ action: 'stage', productId: '11', filename: 'a.mp3', size: 10, mime: 'audio/mpeg' }, { action: 'attach', productId: '11', resourceUrl: 'https://x' }, { action: 'source', productId: '11', source: 'mine' }, { action: 'not_needed', productId: '11', value: true }, { action: 'remove', productId: '11' }, { action: 'define' }]) {
    const r = await run(f, { method: 'POST', body }); assert.equal(r.status, 200); assert.equal(r.body.switchedOff, true); assert.equal(r.body.ok, false);
  }
  assert.equal(f.calls.length, 0, 'not even a read');
});

test('server (switch on, fake store): stage checks the file; attach writes the three fields; a replace needs the confirmation', async () => {
  const f = fakeShopify(); const on = { env: env(true) };
  const bad = await run(f, { ...on, method: 'POST', body: { action: 'stage', productId: '11', filename: 'a.ogg', size: 10 } }); assert.equal(bad.status, 422);
  const big = await run(f, { ...on, method: 'POST', body: { action: 'stage', productId: '11', filename: 'a.mp3', size: 3 * 1024 * 1024 } }); assert.equal(big.status, 422);
  const st = await run(f, { ...on, method: 'POST', body: { action: 'stage', productId: '11', filename: 'a.mp3', size: 1000, mime: 'audio/mpeg' } }); assert.equal(st.body.ok, true); assert.equal(st.body.target.url, 'https://up.example');
  const at = await run(f, { ...on, method: 'POST', body: { action: 'attach', productId: '11', resourceUrl: 'https://up.example/f', filename: 'a.mp3', source: 'mine' } });
  assert.equal(at.body.ok, true); assert.equal(at.body.source, 'mine');
  const f2 = fakeShopify({ withSound: true });
  const no = await handleHubSound({ method: 'POST', env: env(true), headers: H1, gql: f2.gql, body: { action: 'attach', productId: '11', resourceUrl: 'https://up.example/f', source: 'mine' } });
  assert.equal(no.status, 409); assert.equal(no.body.needsConfirm, true); assert.equal(f2.mutations().length, 0, 'an existing clip is never replaced without the confirmation');
  const yes = await handleHubSound({ method: 'POST', env: env(true), headers: H1, gql: f2.gql, body: { action: 'attach', productId: '11', resourceUrl: 'https://up.example/f', source: 'borrowed', confirmReplace: true } });
  assert.equal(yes.body.ok, true);
  const bs = await run(f, { ...on, method: 'POST', body: { action: 'source', productId: '11', source: 'bad' } }); assert.equal(bs.status, 422);
});

test('server: never writes a field other than the three Hub Sound fields', () => {
  const api = read('lib/hub-sound-api.js');
  const writes = (api.match(/key: '[a-z_]+'|H\.KEYS\.\w+/g) || []);
  assert.equal(/berd|price|inventory|compare/i.test(api.replace(/\/\/[^\n]*/g, '')), false, 'no other product field is written');
  assert.ok(writes.length > 0);
  assert.equal(/supabase|createClient/i.test(api.replace(/\/\/[^\n]*/g, '')), false, 'no Supabase');
});

test('page: the tab is in the sidebar, loads only on click (never in the background), and has no Supabase', () => {
  const p = read('pages/index.js');
  assert.ok(p.includes("label=\"Hub Sound\"") && p.includes("activeTab === 'hub_sound'"));
  const bg = p.slice(p.indexOf('const BACKGROUND_CODE = ['), p.indexOf('];', p.indexOf('const BACKGROUND_CODE = [')));
  assert.equal(/HubSound/.test(bg), false);
  assert.equal(/supabase/i.test((read('components/tabs/HubSound.js') + read('pages/api/hub-sound.js')).replace(/\/\/[^\n]*/g, '')), false);
});

// --- copy a clip to another hub (the Centerlock / 6-Bolt twin) ---------------------------------------------------------------------------------------------------------
test('copy picker order: the likely twin (same maker and model, other brake interface) first, the rest by maker', () => {
  const r = (id, vendor, title) => ({ id, vendor, title, status: 'none' });
  const list = [r('1', 'Hope', 'Hope Pro5 Rear Hub - 6-Bolt'), r('2', 'Hope', 'Hope Pro5 Rear Hub - Centerlock'), r('3', 'Hope', 'Hope Pro4 Rear Hub - Centerlock'), r('4', 'DT Swiss', 'DT Swiss 350 Rear Hub - Centerlock'), r('5', 'DT Swiss', 'DT Swiss 350 Rear Hub - 6-Bolt')];
  assert.deepEqual(H.copyTargets(list, list[0]).map((x) => x.id + (x.twin ? '*' : '')), ['2*', '5', '4', '3']);
  assert.deepEqual(H.copyTargets(list, list[3]).map((x) => x.id + (x.twin ? '*' : '')), ['5*', '3', '1', '2']);
  assert.equal(H.copyTargets(list, list[0]).some((x) => x.id === '1'), false, 'never itself');
  assert.equal(H.copyTargets(list, r('9', 'Chris King', 'Chris King R45 Rear Hub')).some((x) => x.twin), false);
});

function copyStore({ sound = { '11': 'gid://shopify/GenericFile/9' }, src = { '11': 'mine' } } = {}) {
  const calls = [], writes = [];
  const gql = async (q, v) => {
    calls.push(q);
    if (/product\(id/.test(q)) { const id = v.id.split('/').pop(); return { data: { product: { id: v.id, title: 'Hub ' + id, sound: sound[id] ? { value: sound[id] } : null, source: src[id] ? { value: src[id] } : null } } }; }
    if (/metafieldsSet/.test(q)) { writes.push(...v.m); return { data: { metafieldsSet: { userErrors: [] } } }; }
    throw new Error('unexpected ' + q.slice(0, 40));
  };
  return { gql, calls, writes };
}
const cp = (f, body, on = true) => handleHubSound({ method: 'POST', env: env(on), headers: H1, gql: f.gql, body: { action: 'copy', productId: '11', ...body } });

test('copy: to one hub and to several; the same file is used, the mark is copied, only the three fields are written, the source is untouched', async () => {
  const f = copyStore(); const r = await cp(f, { targets: ['12', '13'] });
  assert.equal(r.body.ok, true); assert.equal(r.body.copied, 2);
  assert.equal(f.writes.length, 6); assert.ok(f.writes.every((m) => ['hub_sound', 'hub_sound_source', 'hub_sound_not_needed'].includes(m.key)));
  assert.ok(f.writes.filter((m) => m.key === 'hub_sound').every((m) => m.value === 'gid://shopify/GenericFile/9' && m.type === 'file_reference'), 'the SAME file, no new upload');
  assert.ok(f.writes.filter((m) => m.key === 'hub_sound_source').every((m) => m.value === 'mine'));
  assert.ok(f.writes.filter((m) => m.key === 'hub_sound_not_needed').every((m) => m.value === 'false'));
  assert.ok(f.writes.every((m) => /Product\/(12|13)$/.test(m.ownerId)), 'the source (11) is never written');
  assert.equal(f.calls.some((q) => /fileCreate|stagedUploads|metafieldsDelete/.test(q)), false);
  const one = copyStore(); assert.equal((await cp(one, { targets: ['12'] })).body.copied, 1);
});

test('copy: over an existing clip it is refused without the confirmation, allowed with it', async () => {
  const f = copyStore({ sound: { '11': 'gid://shopify/GenericFile/9', '12': 'gid://shopify/GenericFile/5' } });
  const no = await cp(f, { targets: ['12', '13'] }); assert.equal(no.status, 409); assert.equal(no.body.needsConfirm, true); assert.deepEqual(no.body.replacing, ['Hub 12']); assert.equal(f.writes.length, 0, 'nothing written, not even the free target');
  const yes = await cp(f, { targets: ['12', '13'], confirmReplace: true }); assert.equal(yes.body.ok, true); assert.equal(f.writes.length, 6);
});

test('copy: refused when switched off, with no source clip, onto itself, or with no targets', async () => {
  const off = copyStore(); const a = await cp(off, { targets: ['12'] }, false); assert.equal(a.body.switchedOff, true); assert.equal(off.calls.length, 0);
  const none = copyStore({ sound: {} }); assert.equal((await cp(none, { targets: ['12'] })).status, 422); assert.equal(none.writes.length, 0);
  const f = copyStore(); assert.equal((await cp(f, { targets: ['11'] })).status, 422); assert.equal((await cp(f, { targets: [] })).status, 422); assert.equal(f.writes.length, 0);
});

test('copy: a clip with no mark is copied as borrowed; remove still only clears the fields (the file stays for the other hubs)', async () => {
  const f = copyStore({ src: {} }); await cp(f, { targets: ['12'] }); assert.equal(f.writes.find((m) => m.key === 'hub_sound_source').value, 'borrowed');
  const api = read('lib/hub-sound-api.js'); assert.equal(/fileDelete/.test(api), false, 'a file is never deleted');
});

// --- upload and menu fix ---------------------------------------------------------------------------------------------------------------------------------------------
const SAMPLE = path.join(__dirname, '..', '..', 'loamlabs-system-builder', 'data', 'hub_sound_tab', 'Solix_hub_audio.mp3');
const sampleSize = fs.existsSync(SAMPLE) ? fs.statSync(SAMPLE).size : 149 * 1024;   // the 9.5 second, 149 KB sample from the job; its size is used when the file is not on this machine
const post = (f, body, on = true) => handleHubSound({ method: 'POST', env: env(on), headers: H1, gql: f.gql, body });

test('lock reasons: switched off, fields missing, or open', () => {
  assert.match(H.lockReason({ enabled: false, fieldsReady: true }), /switched off, so nothing was saved/);
  assert.match(H.lockReason({ enabled: true, fieldsReady: false }), /Create the fields first/);
  assert.equal(H.lockReason({ enabled: true, fieldsReady: true }), '');
  assert.equal(H.lockReason(null), '');
});

test('switch off: every control refuses and writes nothing (Upload is refused at the staging step too)', async () => {
  const f = fakeShopify({ withSound: true });
  const bodies = [{ action: 'stage', productId: '11', filename: 'Solix_hub_audio.mp3', size: sampleSize, mime: 'audio/mpeg' }, { action: 'attach', productId: '11', resourceUrl: 'https://x', confirmReplace: true }, { action: 'source', productId: '11', source: 'mine' }, { action: 'not_needed', productId: '11', value: true }, { action: 'remove', productId: '11' }, { action: 'copy', productId: '11', targets: ['12'], confirmReplace: true }];
  for (const body of bodies) { const r = await post(f, body, false); assert.equal(r.body.ok, false); assert.equal(r.body.switchedOff, true); assert.match(r.body.message, /switched off/); }
  assert.equal(f.calls.length, 0);
});

test('switch on: the sample mp3 uploads (stage, then file + three fields), and No sound needed saves', async () => {
  assert.equal(H.checkFile({ name: 'Solix_hub_audio.mp3', size: sampleSize, type: 'audio/mpeg' }).ok, true);
  const f = fakeShopify();
  const st = await post(f, { action: 'stage', productId: '11', filename: 'Solix_hub_audio.mp3', size: sampleSize, mime: 'audio/mpeg' }); assert.equal(st.body.ok, true);
  const at = await post(f, { action: 'attach', productId: '11', resourceUrl: st.body.target.resourceUrl, filename: 'Solix_hub_audio.mp3', source: 'borrowed' });
  assert.equal(at.body.ok, true); assert.equal(at.body.source, 'borrowed');
  const nn = await post(f, { action: 'not_needed', productId: '12', value: true }); assert.equal(nn.body.ok, true);
  assert.equal(f.mutations().length, 4, 'stage, file record, the three fields, and the not-needed box');
});

test('a too-big file is refused with a message; a too-long clip is warned and the page asks before uploading', async () => {
  const big = H.checkFile({ name: 'x.mp3', size: 3 * 1024 * 1024, type: 'audio/mpeg' }); assert.equal(big.ok, false); assert.match(big.error, /limit is 2 MB/);
  const f = fakeShopify(); const r = await post(f, { action: 'stage', productId: '11', filename: 'x.mp3', size: 3 * 1024 * 1024 }); assert.equal(r.status, 422); assert.equal(f.mutations().length, 0);
  assert.match(H.lengthWarning(40), /40 seconds/); assert.equal(H.lengthWarning(9.5), '');
  const ui = read('components/tabs/HubSound.js'); assert.match(ui, /Upload it anyway\?/); assert.match(ui, /not uploaded \(/);
});

test('fields missing: the page says so; the controls show "Create the fields first"', () => {
  assert.match(H.lockReason({ enabled: true, fieldsReady: false }), /^Create the fields first/);
  const ui = read('components/tabs/HubSound.js'); assert.match(ui, /const lock = H\.lockReason\(view\)/);
});

test('the app name and the missing scopes come from Shopify (no secrets) and clear once the scopes are added', async () => {
  const f = fakeShopify({ scopes: ['read_products', 'write_products'] }); const r = await run(f, { method: 'GET' });
  assert.equal(r.body.appName, 'LoamLabs Vendor Watcher'); assert.deepEqual(r.body.missingScopes, ['read_files', 'write_files']); assert.equal(r.body.canUpload, false);
  assert.equal(H.scopeNotice(r.body), 'Connected as: LoamLabs Vendor Watcher. Has: read_products, write_products. Missing: read_files, write_files. Uploads are refused until the app has those; add them to this app (your action), then press Refresh.');
  const ok = await run(fakeShopify(), { method: 'GET' }); assert.equal(ok.body.canUpload, true); assert.deepEqual(ok.body.missingScopes, []); assert.equal(H.scopeNotice(ok.body), '');
  assert.equal(JSON.stringify(r.body).includes('client'), false);
  assert.match(read('lib/hub-sound-api.js'), /currentAppInstallation \{ app \{ title \} accessScopes/);
});

test('an ACCESS_DENIED from Shopify is explained in plain words first, the raw text stays below; long errors are not cut', () => {
  const raw = 'Access denied for stagedUploadsCreate field. Required access: write_files access scope. ' + 'x'.repeat(300);
  const e = H.explainError(raw); assert.equal(e.plain, 'Shopify refused: the app has no permission for files. See the yellow notice.'); assert.equal(e.raw, raw);
  assert.deepEqual(H.explainError('Could not do it'), { plain: 'Could not do it', raw: '' });
  const ui = read('components/tabs/HubSound.js'); assert.match(ui, /overflow-wrap:anywhere/); assert.match(ui, /whitespace-pre-wrap/);
});

test('the page never goes silent: the switch is checked before the file picker opens, the picker resets, the box reverts on failure', () => {
  const ui = read('components/tabs/HubSound.js');
  assert.match(ui, /const chooseFile = \(r\) => \{ if \(guard\(r\)\) return;/, 'switch checked BEFORE the picker');
  assert.match(ui, /input\.value = ''/); assert.match(ui, /Uploading \$\{file\.name\}/);
  assert.match(ui, /if \(guard\(r\)\) return;   \/\/ switched off/); assert.match(ui, /delete n\[r\.id\]/);
  assert.match(ui, /rowNote && rowNote\.id === r\.id/);
});

test('sidebar: inactive menu labels are light enough on the black sidebar', () => {
  const idx = read('pages/index.js'); assert.match(idx, /hover:bg-zinc-800 hover:text-white text-zinc-300/); assert.equal(/hover:bg-zinc-900 text-zinc-600/.test(idx), false);
});

// --- System hubs ---------------------------------------------------------------------------------------------------------------------------------------------------------
const SYS = [{ id: 901, title: 'Industry Nine Solix SYSTEM Rear Hub - Centerlock' }, { id: 902, title: 'Industry Nine Hydra2 SYSTEM Rear Hub - 6-Bolt' }];

test('System hubs (tag i9_system) join the list even though the library has no row for them; the chip flag is set; counts include them', async () => {
  const f = fakeShopify({ sys: SYS }); const r = await run(f, { method: 'GET' });
  assert.equal(r.body.rows.length, 4); const s = r.body.rows.filter((x) => x.system); assert.equal(s.length, 2); assert.equal(r.body.rows.filter((x) => !x.system).length, 2, 'standard rows are not flagged');
  assert.equal(r.body.counts.all, 4); assert.equal(r.body.counts.none, 4);
  assert.equal(f.calls.filter((c) => c === 'READ_NODES').length, 1, 'still one batched read');
  assert.equal(f.mutations().length, 0);
});

test('System hubs: a front hub or a non-hub with the tag is left out; a failed System lookup never hides the standard hubs; an id already in the library is not read twice', async () => {
  const f = fakeShopify({ sys: [{ id: 903, title: 'x', tags: ['i9_system'] }, { id: 11, title: 'Industry Nine Solix SYSTEM Rear Hub', tags: ['component:hub', 'i9_system'] }] }); const r = await run(f, { method: 'GET' });
  assert.equal(r.body.rows.length, 2, 'the untagged-as-hub one is skipped and id 11 (library) is not doubled');
  const bad = { ...fakeShopify() }; const g = bad.gql; bad.gql = async (q, v) => { if (/products\(first/.test(q)) throw new Error('boom'); return g(q, v); };
  const r2 = await run(bad, { method: 'GET' }); assert.equal(r2.status, 200); assert.equal(r2.body.rows.length, 2);
});

test('System hubs: upload writes only the three fields on the System product, like any other row', async () => {
  const f = fakeShopify({ sys: SYS }); const on = { env: env(true) };
  const at = await run(f, { ...on, method: 'POST', body: { action: 'attach', productId: '901', resourceUrl: 'https://up.example/f', filename: 'a.mp3', source: 'mine' } }); assert.equal(at.body.ok, true);
  const nn = await run(f, { ...on, method: 'POST', body: { action: 'not_needed', productId: '902', value: true } }); assert.equal(nn.body.ok, true);
  assert.equal(f.mutations().length, 3, 'file record + three-field set, then the not-needed box; nothing else');
});

test('System hubs: copy from the standard Solix row to its System row; twin ordering both ways', async () => {
  const std = { id: '1', vendor: 'Industry Nine', title: 'Industry Nine Solix Rear Hub - Centerlock', system: false }, sysSolix = { id: '901', vendor: 'Industry Nine', title: 'Industry Nine Solix SYSTEM Rear Hub - Centerlock', system: true };
  const hyd = { id: '2', vendor: 'Industry Nine', title: 'Industry Nine Hydra2 Rear Hub - 6-Bolt', system: false }, sysHyd = { id: '902', vendor: 'Industry Nine', title: 'Industry Nine Hydra2 SYSTEM Rear Hub - 6-Bolt', system: true };
  const other = { id: '5', vendor: 'Hope', title: 'Hope Pro5 Rear Hub - 6-Bolt' }; const rows = [other, hyd, sysHyd, sysSolix, std];
  assert.equal(H.copyTargets(rows, std)[0].id, '901'); assert.equal(H.copyTargets(rows, std)[0].twin, true);
  assert.equal(H.copyTargets(rows, sysSolix)[0].id, '1'); assert.equal(H.copyTargets(rows, sysHyd)[0].id, '2'); assert.equal(H.copyTargets(rows, hyd)[0].id, '902');
  assert.equal(H.copyTargets(rows, std).filter((x) => x.twin).length, 1, 'Hydra2 is not the Solix twin');
});

test('System hubs: the chip is drawn next to the maker name and in the copy picker', () => {
  const ui = read('components/tabs/HubSound.js'); assert.match(ui, /r\.system && <span[^>]*>System<\/span>/); assert.match(ui, /x\.system \? ' · System'/);
});
