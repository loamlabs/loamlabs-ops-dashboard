const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/social');
const { createMemorySocialStore } = require('../lib/social-store');
const { savePost, movePost, duplicatePost, deletePost, publishDue, createMockPublisher } = require('../lib/social-run');

const AT = (iso) => new Date(iso);
const NOW = AT('2026-12-14T17:00:00Z');            // Mon Dec 14, 12:00 pm Eastern
const img = (n = 'a.jpg') => ({ kind: 'image', name: n, url: 'https://files.example/' + n });
const vid = (n = 'a.mp4') => ({ kind: 'video', name: n, url: 'https://files.example/' + n });
const post = (over = {}) => ({ platform: 'instagram', scheduled_at: '2026-12-14T23:30:00Z', data: { type: 'photo', caption: 'New wheels @someone #wheels', media: [img()] }, ...over });

test('caption counting: characters, hashtags, @mentions (an email address is not a mention)', () => {
  const c = S.analyzeCaption('Built for @loam.labs and @Some_Shop #mtb #wheelbuild  write to me@example.com 🚲');
  assert.equal(c.hashtags, 2);
  assert.deepEqual(c.names, ['@loam.labs', '@Some_Shop']);
  assert.equal(S.analyzeCaption('🚲🚲').chars, 2);
  assert.equal(S.analyzeCaption('').chars, 0);
});

test('Eastern time: entered Eastern, stored UTC, winter and summer, and shown in 12-hour form', () => {
  assert.equal(S.easternToIso('2026-12-14', '18:30'), '2026-12-14T23:30:00.000Z');   // EST = UTC-5
  assert.equal(S.easternToIso('2026-07-01', '18:30'), '2026-07-01T22:30:00.000Z');   // EDT = UTC-4
  assert.equal(S.easternToIso('2026-12-14', '00:05'), '2026-12-14T05:05:00.000Z');
  assert.equal(S.easternToIso('nonsense', '18:30'), null);
  assert.equal(S.easternLabel('2026-12-14T23:30:00.000Z'), 'Mon, Dec 14, 6:30 pm');
  assert.equal(S.easternParts(AT('2026-12-15T02:00:00Z')).date, '2026-12-14');         // 9:00 pm Eastern is still the 14th
  assert.equal(S.moveToDay('2026-12-14T23:30:00.000Z', '2026-12-20'), '2026-12-20T23:30:00.000Z');
  assert.equal(S.moveToDay('2026-12-14T23:30:00.000Z', '2026-07-04'), '2026-07-04T22:30:00.000Z');   // same clock time across the time change
});

test('what stops a post from being scheduled', () => {
  assert.deepEqual(S.scheduleProblems(post(), NOW), []);
  assert.match(S.scheduleProblems(post({ data: { type: 'photo', media: [] } }), NOW).join(' '), /needs a file/);
  assert.match(S.scheduleProblems(post({ data: { type: 'carousel', media: [img()] } }), NOW).join(' '), /at least 2 files/);
  assert.match(S.scheduleProblems(post({ data: { type: 'carousel', media: Array.from({ length: 21 }, (_, i) => img(i + '.jpg')) } }), NOW).join(' '), /at most 20/);
  assert.match(S.scheduleProblems(post({ data: { type: 'reel', media: [img()] } }), NOW).join(' '), /cannot use a photo/);
  assert.match(S.scheduleProblems(post({ data: { type: 'photo', media: [vid()] } }), NOW).join(' '), /cannot use a video/);
  assert.deepEqual(S.scheduleProblems(post({ data: { type: 'story', media: [vid()] } }), NOW), []);
  assert.match(S.scheduleProblems(post({ data: { type: 'photo', media: [{ kind: 'image', name: 'x.jpg', url: '' }] } }), NOW).join(' '), /not finished/);
  assert.match(S.scheduleProblems(post({ scheduled_at: '2026-12-14T16:00:00Z' }), NOW).join(' '), /in the past/);
  assert.match(S.scheduleProblems(post({ scheduled_at: null }), NOW).join(' '), /Pick a day/);
  assert.match(S.scheduleProblems(post({ data: { type: 'photo', media: [img()], caption: 'x'.repeat(2201) } }), NOW).join(' '), /2201 characters; the limit is 2200/);
  assert.match(S.scheduleProblems(post({ data: { type: 'photo', media: [img()], caption: Array.from({ length: 31 }, (_, i) => '#t' + i).join(' ') } }), NOW).join(' '), /31 hashtags; the limit is 30/);
  assert.match(S.scheduleProblems(post({ data: { type: 'photo', media: [img()], caption: Array.from({ length: 20 }, (_, i) => '#t' + i).join(' '), firstComment: Array.from({ length: 11 }, (_, i) => '#c' + i).join(' ') } }), NOW).join(' '), /together have 31 hashtags/);
});

test('due, waiting, and Missed after 60 minutes', () => {
  const p = { scheduled_at: '2026-12-14T23:30:00Z' };
  assert.equal(S.dueState(p, AT('2026-12-14T23:29:00Z')), 'wait');
  assert.equal(S.dueState(p, AT('2026-12-14T23:30:00Z')), 'due');
  assert.equal(S.dueState(p, AT('2026-12-15T00:30:00Z')), 'due');
  assert.equal(S.dueState(p, AT('2026-12-15T00:31:00Z')), 'missed');
});

test('save: a draft may be incomplete; Schedule refuses an incomplete post; unknown fields are dropped', async () => {
  const store = createMemorySocialStore();
  const d = await savePost({ store, input: { data: { type: 'reel', caption: 'later', junk: 1 } }, intent: 'draft', now: NOW });
  assert.equal(d.ok, true);
  assert.equal(d.post.status, 'draft');
  assert.equal(d.post.platform, 'instagram');
  assert.equal(d.post.data.junk, undefined);
  const bad = await savePost({ store, id: d.post.id, input: { data: { type: 'reel', caption: 'later' } }, intent: 'schedule', now: NOW });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /needs a file/);
  const ok = await savePost({ store, id: d.post.id, input: post({ data: { type: 'reel', caption: 'go', media: [vid()] } }), intent: 'schedule', now: NOW });
  assert.equal(ok.post.status, 'scheduled');
  assert.equal(ok.post.data.media[0].alt, '');
});

test('move keeps the Eastern clock time; duplicate makes a draft with no time; posted posts cannot be edited or moved', async () => {
  const store = createMemorySocialStore();
  const a = (await savePost({ store, input: post(), intent: 'schedule', now: NOW })).post;
  const m = await movePost({ store, id: a.id, date: '2026-12-20', now: NOW });
  assert.equal(m.post.scheduled_at, '2026-12-20T23:30:00.000Z');
  assert.equal((await movePost({ store, id: a.id, date: '2026-12-01', now: NOW })).ok, false);   // into the past
  const c = await duplicatePost({ store, id: a.id });
  assert.equal(c.post.status, 'draft');
  assert.equal(c.post.scheduled_at, null);
  assert.equal(c.post.data.caption, a.data.caption);
  await store.update(a.id, { status: 'posted' });
  assert.equal((await savePost({ store, id: a.id, input: post(), intent: 'draft', now: NOW })).ok, false);
  assert.equal((await movePost({ store, id: a.id, date: '2026-12-21', now: NOW })).ok, false);
  assert.equal((await deletePost({ store, id: c.post.id })).ok, true);
  assert.equal(store.posts.length, 1);
});

test('the clock: nothing early, posts on time, one email line per post, and a second tick does not post again', async () => {
  const store = createMemorySocialStore();
  const pub = createMockPublisher();
  let calls = 0; const real = pub.publish; pub.publish = async (...a) => { calls++; return real(...a); };
  await savePost({ store, input: post(), intent: 'schedule', now: NOW });
  await savePost({ store, input: post({ scheduled_at: '2026-12-15T15:00:00Z' }), intent: 'schedule', now: NOW });
  const mails = [];
  const mail = async (subject, html) => mails.push({ subject, html });
  const early = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:29:00Z'), sendEmail: mail });
  assert.equal(early.posted.length + early.failed.length + early.missed.length, 0);
  assert.equal(mails.length, 0);
  const onTime = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:30:20Z'), sendEmail: mail });
  assert.equal(onTime.posted.length, 1);
  assert.equal(store.posts[0].status, 'posted');
  assert.equal(store.posts[0].result.containerId, 'mock-container-id-1');          // the container id was stored
  assert.equal(store.posts[1].status, 'scheduled');
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /^Social: posted 1 post$/);
  assert.match(mails[0].html, /Posted Photo on Instagram, Mon, Dec 14, 6:30 pm Eastern/);
  assert.match(mails[0].html, /TEST MODE/);
  const again = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:31:20Z'), sendEmail: mail });
  assert.equal(again.posted.length, 0);
  assert.equal(calls, 1);
  assert.equal(mails.length, 1);
});

test('two clock calls at the same moment publish a post once', async () => {
  const store = createMemorySocialStore();
  const pub = createMockPublisher();
  let calls = 0; const real = pub.publish; pub.publish = async (...a) => { calls++; await new Promise((r) => setTimeout(r, 5)); return real(...a); };
  await savePost({ store, input: post(), intent: 'schedule', now: NOW });
  const t = AT('2026-12-14T23:30:05Z');
  const [a, b] = await Promise.all([publishDue({ store, publisher: pub, now: t }), publishDue({ store, publisher: pub, now: t })]);
  assert.equal(calls, 1);
  assert.equal(a.posted.length + b.posted.length, 1);
});

test('a failed post is marked Failed and emailed with the reason; it is not tried again by itself', async () => {
  const store = createMemorySocialStore();
  const pub = createMockPublisher();
  await savePost({ store, input: post({ data: { type: 'photo', caption: 'oops [fail]', media: [img()] } }), intent: 'schedule', now: NOW });
  const mails = [];
  const r = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:30:05Z'), sendEmail: async (s, h) => mails.push({ s, h }) });
  assert.equal(r.failed.length, 1);
  assert.equal(store.posts[0].status, 'failed');
  assert.match(mails[0].s, /1 FAILED/);
  assert.match(mails[0].h, /Reason: Mock failure/);
  const r2 = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:32:05Z'), sendEmail: async (s, h) => mails.push({ s, h }) });
  assert.equal(r2.failed.length + r2.posted.length, 0);
  assert.equal(mails.length, 1);
  // edited and scheduled again by hand: it becomes a normal scheduled post
  const fixed = await savePost({ store, id: store.posts[0].id, input: post({ scheduled_at: '2026-12-15T23:30:00Z' }), intent: 'schedule', now: AT('2026-12-14T23:40:00Z') });
  assert.equal(fixed.post.status, 'scheduled');
});

test('more than 60 minutes late (the clock was off): Missed, emailed, never published', async () => {
  const store = createMemorySocialStore();
  const pub = createMockPublisher();
  let calls = 0; pub.publish = async () => { calls++; return { ok: true, result: {} }; };
  await savePost({ store, input: post(), intent: 'schedule', now: NOW });
  const mails = [];
  const r = await publishDue({ store, publisher: pub, now: AT('2026-12-15T00:45:00Z'), sendEmail: async (s, h) => mails.push({ s, h }) });
  assert.equal(r.missed.length, 1);
  assert.equal(calls, 0);
  assert.equal(store.posts[0].status, 'missed');
  assert.match(mails[0].s, /1 MISSED/);
  // exactly 60 minutes late still goes out
  const store2 = createMemorySocialStore();
  await savePost({ store: store2, input: post(), intent: 'schedule', now: NOW });
  assert.equal((await publishDue({ store: store2, publisher: createMockPublisher(), now: AT('2026-12-15T00:30:00Z') })).posted.length, 1);
});

test('a post interrupted while going out is checked with the publisher, never sent a second time', async () => {
  const store = createMemorySocialStore();
  const pub = createMockPublisher();
  let publishCalls = 0;
  pub.publish = async (p, onProgress) => { publishCalls++; await onProgress({ containerId: 'c1' }); throw Object.assign(new Error('connection lost'), {}); };
  await savePost({ store, input: post(), intent: 'schedule', now: NOW });
  // a thrown error is a clean failure: Failed, with the container id kept
  const r = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:30:05Z') });
  assert.equal(r.failed.length, 1);
  assert.equal(store.posts[0].result.containerId, 'c1');
  // now a post left in "publishing" (the function died mid-way)
  await store.update(store.posts[0].id, { status: 'publishing', result: { startedAt: '2026-12-14T23:30:05Z', containerId: 'c1' } });
  const soon = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:33:00Z') });
  assert.equal(soon.waiting, 1);                                                  // under 10 minutes: left alone
  pub.check = async () => ({ state: 'posted', result: { mediaId: 'm1' } });
  const later = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:45:00Z') });
  assert.equal(later.posted.length, 1);
  assert.equal(store.posts[0].result.recovered, true);
  assert.equal(publishCalls, 1);                                                  // publish was never called again
  // and when the publisher cannot confirm it: Failed, still not re-sent
  await store.update(store.posts[0].id, { status: 'publishing', result: { startedAt: '2026-12-14T23:30:05Z' } });
  pub.check = async () => ({ state: 'unknown' });
  const unk = await publishDue({ store, publisher: pub, now: AT('2026-12-14T23:50:00Z') });
  assert.equal(unk.failed.length, 1);
  assert.match(store.posts[0].result.error, /Check Instagram before trying again/);
  assert.equal(publishCalls, 1);
});

test('a post that is going out cannot be deleted or edited', async () => {
  const store = createMemorySocialStore();
  const a = (await savePost({ store, input: post(), intent: 'schedule', now: NOW })).post;
  await store.update(a.id, { status: 'publishing' });
  assert.equal((await deletePost({ store, id: a.id })).ok, false);
  assert.equal((await savePost({ store, id: a.id, input: post(), intent: 'draft', now: NOW })).ok, false);
});
