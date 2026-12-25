// Run with: npm test
// Import of the accounts @loamlabs follows from Instagram's data export into the tag book (no network, no real Instagram call, no real accounts: small made-up samples).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const I = require('../lib/social-import');
const T = require('../lib/social-tags');
const { createMemorySocialStore } = require('../lib/social-store');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');

const block = (h, href, date) => `<div class="pam _3-95 _2ph- _a6-g uiBoxWhite noborder"><h2 class="_3-95 _2pim _a6-h _a6-i">${h}</h2><div class="_a6-p"><div><div><a target="_blank" href="${href}">${href}</a></div><div>${date}</div></div></div></div>`;
const HTML = '<html><body><main>' + [block('alpha_one', 'https://www.instagram.com/_u/alpha_one', 'Dec 24, 2026 4:27 pm'), block('Beta.Two', 'https://www.instagram.com/beta.two', 'Dec 23, 2026 1:00 pm'), block('alpha_one', 'https://www.instagram.com/_u/alpha_one', 'Dec 22, 2026 9:00 am'), block('bad name!', 'https://www.instagram.com/', 'Dec 1, 2026 1:00 am')].join('') + '</main></body></html>';
const JSON_A = JSON.stringify({ relationships_following: [{ title: 'alpha_one', string_list_data: [{ href: 'https://www.instagram.com/alpha_one', timestamp: 1766600000 }] }, { title: 'beta.two', string_list_data: [{ href: 'https://www.instagram.com/_u/beta.two', timestamp: 1766500000 }] }] });
const JSON_B = JSON.stringify({ relationships_following: [{ title: '', string_list_data: [{ href: 'https://www.instagram.com/alpha_one', value: 'alpha_one', timestamp: 1766600000 }] }, { string_list_data: [{ href: 'https://www.instagram.com/_u/beta.two?x=1', timestamp: 1766500000 }] }, { string_list_data: [] }] });

test('parse: the HTML export (heading handle, /_u/ links, duplicates, a bad row)', () => {
  const r = I.parseFollowing(HTML);
  assert.equal(r.layout, 'html');
  assert.deepEqual(r.rows.map((x) => x.handle), ['alpha_one', 'Beta.Two', 'alpha_one', '']);
  assert.equal(r.rows[3].bad, true);
  assert.equal(r.rows[0].date, 'Dec 24, 2026 4:27 pm');
  assert.equal(I.handleFromHref('https://www.instagram.com/_u/hedwheels'), 'hedwheels');
  assert.equal(I.handleFromHref('https://www.instagram.com/hedwheels/'), 'hedwheels');
});

test('parse: both following.json layouts (username in title, or in string_list_data value / href)', () => {
  const a = I.parseFollowing(JSON_A), b = I.parseFollowing(JSON_B);
  assert.equal(a.layout, 'json'); assert.deepEqual(a.rows.map((x) => x.handle), ['alpha_one', 'beta.two']);
  assert.deepEqual(b.rows.map((x) => x.handle), ['alpha_one', 'beta.two', '']);
  assert.equal(b.rows[2].bad, true);
  assert.deepEqual(I.parseFollowing('not a file').rows, []);
  assert.deepEqual(I.parseFollowing('[{"title":"x_y"}]').rows.map((x) => x.handle), ['x_y']);
});

test('plan: counts found, existing, new, duplicates, bad; mutual follow-backs marked; handles lowercase', () => {
  const tags = [{ id: 't1', display: 'ALPHA ONE', instagram: 'Alpha_One' }];
  const p = I.planImport(I.parseFollowing(HTML).rows, tags, new Set(['beta.two']));
  assert.deepEqual({ found: p.found, bad: p.bad, duplicates: p.duplicates, existing: p.existing, new: p.new }, { found: 4, bad: 1, duplicates: 1, existing: 1, new: 1 });
  assert.deepEqual(p.items, [{ handle: 'beta.two', date: 'Dec 23, 2026 1:00 pm', mutual: true }]);
});

test('import rows: lowercase handle, display = handle, imported flag and batch id, used count starts at 0', () => {
  const rows = I.importRows(['Beta.Two', 'beta.two', 'bad name!'], 'imp-x1');
  assert.deepEqual(rows, [{ display: 'beta.two', aliases: [], instagram: 'beta.two', facebook_name: '', facebook_page_id: '', note: '', imported: true, imported_batch: 'imp-x1' }]);
});

test('skip existing and undo one batch: hand-made tags are never overwritten or removed', async () => {
  const store = createMemorySocialStore();
  await store.insertTag({ display: 'HED', aliases: ['hed wheels'], instagram: 'hedwheels', facebook_name: 'HED Cycling' });
  const plan = I.planImport(I.parseFollowing(HTML + '<h2>hedwheels</h2>').rows, await store.listTags());
  assert.ok(plan.existing >= 1);
  await store.insertTags(I.importRows(plan.items.map((i) => i.handle), 'imp-aaa111'));
  await store.insertTags(I.importRows(['other_one'], 'imp-bbb222'));
  assert.equal((await store.listTags()).length, 4);
  assert.equal(await store.removeTagsByBatch('imp-aaa111'), 2);
  const left = await store.listTags();
  assert.deepEqual(left.map((t) => t.instagram).sort(), ['hedwheels', 'other_one']);
  assert.equal(left.find((t) => t.instagram === 'hedwheels').facebook_name, 'HED Cycling');   // untouched
});

test('2,000 rows go in a few batches of 200, not one call per row', async () => {
  const handles = Array.from({ length: 2000 }, (_, i) => 'acct_' + i);
  const parts = I.chunk(I.importRows(handles, 'imp-big000'));
  assert.equal(parts.length, 10);
  assert.ok(parts.every((p) => p.length <= I.BATCH_SIZE));
  const store = createMemorySocialStore(); let calls = 0; const orig = store.insertTags; store.insertTags = async (r) => { calls++; return orig(r); };
  for (const part of parts) await store.insertTags(part);
  assert.equal(calls, 10); assert.equal((await store.listTags()).length, 2000);
});

test('the @ popup ranks imported accounts below the ones saved by hand', () => {
  const tags = [{ id: 'i', display: 'hedwheels', instagram: 'hedwheels', imported: true, times_used: 0 }, { id: 'm', display: 'Hope Tech', aliases: ['he'], instagram: 'hopetech', times_used: 0 }];
  assert.deepEqual(T.matchTags(tags, 'he').map((t) => t.id), ['m', 'i']);
  assert.deepEqual(T.matchTags(tags, 'hed').map((t) => t.id), ['i']);   // still found by handle
});

test('the export .zip is read in the browser: stored and deflated entries, the right file picked', async () => {
  const entry = (name, text, method) => { const data = Buffer.from(text); const comp = method === 8 ? zlib.deflateRawSync(data) : data; const n = Buffer.from(name); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26); return { n, comp, local: Buffer.concat([h, n, comp]), method, size: data.length }; };
  const es = [entry('connections/followers_and_following/followers_1.json', '[]', 0), entry('connections/followers_and_following/following.json', JSON_A, 8)];
  let off = 0; const locals = [], cds = [];
  for (const e of es) { const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.method, 10); c.writeUInt32LE(e.comp.length, 20); c.writeUInt32LE(e.size, 24); c.writeUInt16LE(e.n.length, 28); c.writeUInt32LE(off, 42); cds.push(Buffer.concat([c, e.n])); locals.push(e.local); off += e.local.length; }
  const cd = Buffer.concat(cds), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(es.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  const zip = new Uint8Array(Buffer.concat([...locals, cd, end]));
  const got = await I.readZipEntry(zip, (n) => /following\.json$/.test(n));
  assert.match(got.name, /following\.json$/); assert.equal(I.parseFollowing(got.text).rows.length, 2);
  assert.equal(await I.readZipEntry(zip, (n) => /nothing/.test(n)), null);
});

test('privacy and wiring: the export folder is ignored by git, the code carries no account list, the API saves in batches and returns counts', () => {
  for (const f of ['lib/social-import.js', 'components/tabs/SocialTagImport.js', 'pages/api/social.js']) assert.ok(!/social_import/.test(read(f)), f + ' must not point at the export folder');
  const api = read('pages/api/social.js');
  assert.match(api, /for \(const part of chunk\(importRows\(/);
  assert.match(api, /action === 'tag_import_undo'/);
  assert.match(api, /SOCIAL_TAGS_IMPORT\.sql/);
  assert.match(read('SOCIAL_TAGS_IMPORT.sql'), /add column if not exists imported_batch/);
  assert.match(read('components/tabs/SocialTagBook.js'), /Import from Instagram export/);
  assert.match(read('components/tabs/SocialTagImport.js'), /Undo this import/);
});
