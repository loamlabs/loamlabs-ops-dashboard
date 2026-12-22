// Run with: npm test
// Social tag book: matching, tokens to Instagram / Facebook text, limits, saving, counts, the missing table (no network, no real Instagram or Facebook).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../lib/social-tags');
const S = require('../lib/social');
const { createMemorySocialStore, createSupabaseSocialStore } = require('../lib/social-store');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const book = [
  { id: 'a', display: 'DT Swiss', aliases: ['DT', 'dt swiss bikes'], instagram: 'dtswiss_bikes', facebook_name: 'DT Swiss', times_used: 2 },
  { id: 'b', display: 'Dirt Merchant', aliases: [], instagram: 'dirtmerchant', facebook_name: '', times_used: 9 },
  { id: 'c', display: 'Reserve', aliases: ['reserve wheels'], instagram: 'reservewheels', facebook_name: 'Reserve Wheels', times_used: 0 },
  { id: 'd', display: 'Hope Tech', aliases: ['hope'], instagram: 'hopetech', facebook_name: '', times_used: 5 },
  { id: 'e', display: 'Swiss Side', aliases: [], instagram: 'swissside', facebook_name: '', times_used: 50 },
];

test('matching: starts-with first, then contains, most used first inside each group; display, alias and handle all count', () => {
  const ids = (q) => T.matchTags(book, q).map((t) => t.id);
  assert.deepEqual(ids('d'), ['b', 'a', 'e'], 'Dirt Merchant (9 uses) then DT Swiss (2) start with d; Swiss Side only contains one');
  assert.deepEqual(ids('swiss'), ['e', 'a'], 'Swiss Side starts with it; DT Swiss only contains it');
  assert.deepEqual(ids('hope'), ['d']);
  assert.deepEqual(ids('@hope'), ['d'], 'the @ is ignored');
  assert.deepEqual(ids('dtswiss_b'), ['a'], 'a handle matches too');
  assert.deepEqual(ids(''), ['e', 'b', 'd', 'a', 'c'], 'nothing typed yet: most used first');
  assert.deepEqual(ids('zzz'), []);
  assert.equal(T.matchTags(book, '', 2).length, 2, 'the list is short');
});

test('alias match: "DT" (any case) finds "DT Swiss" even though the Instagram handle is different', () => {
  assert.deepEqual(T.matchTags(book, 'DT').map((t) => t.id), ['a']);
  assert.deepEqual(T.matchTags(book, 'dt swiss b').map((t) => t.id), ['a']);
  assert.equal(book[0].instagram, 'dtswiss_bikes');
});

test('typing: the @word at the caret is found; picking it writes @handle and keeps a reference', () => {
  assert.deepEqual(T.activeMention('Thanks @dt sw', 13), { start: 7, query: 'dt sw' });
  assert.deepEqual(T.activeMention('@', 1), { start: 0, query: '' });
  assert.equal(T.activeMention('mail me at a@b.com', 18), null, 'an @ inside a word is not a mention');
  assert.equal(T.activeMention('no mention here', 15), null);
  const m = T.activeMention('Thanks @dt', 10), r = T.applyTag('Thanks @dt', m, book[0], 10);
  assert.equal(r.text, 'Thanks @dtswiss_bikes '); assert.deepEqual(r.ref, { handle: 'dtswiss_bikes', display: 'DT Swiss', fb: 'DT Swiss' });
  const none = T.applyTag('@x', T.activeMention('@x', 2), { id: 'z', display: 'New Shop', instagram: '', facebook_name: 'New Shop Page' }, 2);
  assert.equal(none.text, 'New Shop '); assert.equal(none.ref, null, 'no Instagram handle yet: the plain name is written');
});

test('token to Instagram text (@handle) and to Facebook text (Page name; display name when there is no Page name; hand-typed handles stay)', () => {
  const refs = [{ handle: 'dtswiss_bikes', display: 'DT Swiss', fb: 'DT Swiss Bikes Page' }, { handle: 'dirtmerchant', display: 'Dirt Merchant', fb: '' }];
  const cap = 'Thanks @dtswiss_bikes and @DirtMerchant! cc @typed_by_hand, @dtswiss_bikes_other, mail a@dtswiss_bikes.com';
  assert.equal(T.instagramText(cap), cap);
  assert.equal(T.facebookText(cap, refs), 'Thanks DT Swiss Bikes Page and Dirt Merchant! cc @typed_by_hand, @dtswiss_bikes_other, mail a@dtswiss_bikes.com');
  assert.equal(T.facebookText('plain text', refs), 'plain text'); assert.equal(T.facebookText('@x', null), '@x');
  assert.equal(T.facebookText('Hi @dtswiss_bikes', [{ handle: 'bad handle!', display: 'x', fb: 'y' }]), 'Hi @dtswiss_bikes', 'a malformed reference is dropped');
});

test('limits: more than 20 @tags is warned (Instagram allows 20 @ tags in a caption; 30 is the hashtag limit)', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `@acct${i}`).join(' ');
  assert.equal(T.tagWarning(many(20)), ''); assert.match(T.tagWarning(many(21)), /21 @tags; Instagram allows 20/);
  assert.equal(T.tagCount('@a @A @b'), 2, 'the same account twice counts once');
  assert.match(S.scheduleProblems({ platform: 'instagram', scheduled_at: '2099-01-01T12:00:00Z', data: { type: 'photo', caption: many(21), media: [{ id: 'm', kind: 'image', url: 'https://x/a.jpg' }] } }, new Date('2026-12-21T12:00:00Z')).join(' '), /21 @mentions; the limit is 20/);
});

test('an unknown handle typed by hand still works: it is kept in the caption and goes out as typed', () => {
  const d = S.cleanData({ caption: 'hi @some.new_account', tagRefs: [] });
  assert.equal(d.caption, 'hi @some.new_account'); assert.deepEqual(d.tagRefs, []);
  assert.equal(T.facebookText(d.caption, d.tagRefs), 'hi @some.new_account');
});

test('post data keeps the references, drops bad ones and duplicates; they count as a change for the "unsaved changes" check', () => {
  const d = S.cleanData({ caption: '@a', tagRefs: [{ handle: '@dtswiss_bikes', display: 'DT Swiss', fb: 'DT' }, { handle: 'DTSWISS_BIKES' }, { handle: 'no good' }, null] });
  assert.deepEqual(d.tagRefs, [{ handle: 'dtswiss_bikes', display: 'DT Swiss', fb: 'DT' }]);
  const w = (refs) => S.changeKey({ date: '2026-12-25', time: '18:30', data: { caption: 'x', tagRefs: refs } });
  assert.notEqual(w([]), w([{ handle: 'a', display: 'A', fb: '' }]));
});

test('saving a tag: cleaned, needs a name and a handle or Page name, no duplicate names, bad handle refused', () => {
  const t = T.cleanTag({ display: ' DT Swiss ', aliases: 'DT, dt swiss bikes, DT', instagram: '@dtswiss_bikes', facebook_name: 'DT Swiss', facebook_page_id: 'x123y' });
  assert.deepEqual(t, { display: 'DT Swiss', aliases: ['DT', 'dt swiss bikes'], instagram: 'dtswiss_bikes', facebook_name: 'DT Swiss', facebook_page_id: '123', note: '' });
  assert.deepEqual(T.tagProblems(t, []), []);
  assert.match(T.tagProblems(T.cleanTag({ instagram: 'x' }), []).join(' '), /name you know it by/);
  assert.match(T.tagProblems(T.cleanTag({ display: 'X' }), []).join(' '), /Instagram handle, a Facebook Page name/);
  assert.match(T.tagProblems(t, [{ id: 'q', display: 'dt swiss' }]).join(' '), /already in the tag book/);
  assert.deepEqual(T.tagProblems(t, [{ id: 'q', display: 'dt swiss' }], 'q'), [], 'editing itself is fine');
  assert.equal(T.cleanTag({ display: 'X', instagram: 'has space' }).instagram, '');
});

test('counts: only the saved tags a scheduled post used go up (caption @handle or collaborator)', () => {
  assert.deepEqual(T.usedTagIds(book, 'Thanks @dtswiss_bikes and @HOPETECH', ['@reservewheels']).sort(), ['a', 'c', 'd']);
  assert.deepEqual(T.usedTagIds(book, 'nothing', []), []);
});

test('store (memory): add, update, list (most used first), remove', async () => {
  const s = createMemorySocialStore(), a = await s.insertTag({ display: 'A', instagram: 'a' }), b = await s.insertTag({ display: 'B', instagram: 'b' });
  await s.updateTag(b.id, { times_used: 3 }); assert.deepEqual((await s.listTags()).map((t) => t.display), ['B', 'A']);
  await s.removeTag(a.id); assert.equal((await s.listTags()).length, 1);
});

test('screen with the table missing: a clear flag instead of an error; the page and the table file say so', async () => {
  const fake = { from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: 'relation "public.social_tags" does not exist' } }) }) }) }) };
  const s = createSupabaseSocialStore(fake); assert.deepEqual(await s.listTags(), []); assert.equal(s.tagsMissing, true);
  const other = createSupabaseSocialStore({ from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: 'connection reset' } }) }) }) }) });
  await assert.rejects(() => other.listTags(), /reading the tag book failed/);
  assert.match(read('components/tabs/SocialTagBook.js'), /Run SOCIAL_TAGS_TABLE\.sql once in Supabase/);
  assert.match(read('components/tabs/SocialCaptionBox.js'), /Run SOCIAL_TAGS_TABLE\.sql/);
  assert.match(read('pages/api/social.js'), /The tag book table does not exist yet\. Run SOCIAL_TAGS_TABLE\.sql/);
  const sql = read('SOCIAL_TAGS_TABLE.sql'); assert.match(sql, /create table if not exists public\.social_tags/); assert.match(sql, /enable row level security/); assert.match(sql, /NOT RUN/);
});

test('wiring: the caption box and the tag book are in the Social tab; the tag book read is one small read when the tab opens', () => {
  const ui = read('components/tabs/Social.js'); assert.match(ui, /<SocialCaptionBox/); assert.match(ui, /<SocialTagBook/); assert.match(ui, /data-collab-suggest/);
  const api = read('pages/api/social.js'); assert.equal((api.match(/store\.listTags\(\)/g) || []).length >= 1, true); assert.match(api, /tags, tagsMissing: store\.tagsMissing/);
  assert.equal(/business_discovery|graph\.facebook\.com/.test(read('lib/social-tags.js') + read('components/tabs/SocialTagBook.js') + read('components/tabs/SocialCaptionBox.js')), false, 'nothing is looked up on Instagram or Facebook');
});
