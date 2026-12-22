const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../lib/social-meta');
const N = require('../lib/social-nas');
const { createMemorySocialStore } = require('../lib/social-store');
const { savePost, publishDue, emailHtml } = require('../lib/social-run');

// ---------- a fake Meta (Graph API) ----------
function fakeMeta(opts = {}) {
  const st = { calls: [], containers: {}, published: [], comments: [], page: [], n: 0, statusQueue: opts.statusQueue || {}, ...opts };
  const json = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
  const err = (message, code = 100, type = 'GraphMethodException') => json({ error: { message, code, type } }, false, 400);
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const method = (init && init.method) || 'GET';
    const params = method === 'GET' ? Object.fromEntries(u.searchParams) : Object.fromEntries(new URLSearchParams(init.body));
    const path = u.pathname.replace(/^\/v[\d.]+/, '');
    const token = params.access_token; delete params.access_token;
    st.calls.push({ method, path, params, token });
    if (st.failAll) return err('Error validating access token: Session has expired', 190, 'OAuthException');
    if (path === '/debug_token') return json({ data: { is_valid: st.valid !== false, scopes: st.scopes || [...M.NEEDED_SCOPES, 'pages_manage_posts', 'instagram_manage_comments'], expires_at: 1800000000, data_access_expires_at: st.dataAccess || 1805000000 } });
    if (path === '/me/accounts') return json({ data: st.pages || [{ id: 'PAGE1', name: 'My Page', access_token: 'PAGE_TOKEN', instagram_business_account: { id: 'IG1', username: 'myshop' } }] });
    if (path === '/IG1' && method === 'GET') return json({ id: 'IG1' });
    if (path === '/IG1/content_publishing_limit') return json({ data: [{ quota_usage: 2, config: { quota_total: 100, quota_duration: 86400 } }] });
    if (path === '/IG1/media' && method === 'POST') {
      if (st.refuseAlt && params.alt_text && params.is_carousel_item) return err('Param alt_text is not supported on carousel items');
      if (st.refuseContainer) return err(st.refuseContainer);
      const id = 'C' + (++st.n); st.containers[id] = { params, status: (st.statusQueue[id] || ['FINISHED']) }; return json({ id });
    }
    if (path === '/IG1/media' && method === 'GET') return json({ data: st.published.map((p) => ({ id: p.id, timestamp: p.at, permalink: 'https://instagram.example/p/' + p.id, caption: p.caption })) });
    if (path === '/IG1/media_publish') {
      const c = st.containers[params.creation_id];
      const id = 'M' + (st.published.length + 1);
      st.published.push({ id, container: params.creation_id, caption: c.params.caption || '', at: st.publishAt || new Date().toISOString() });
      if (st.loseAnswer) throw new Error('socket hang up');
      return json({ id });
    }
    if (/^\/C\d+$/.test(path)) { const c = st.containers[path.slice(1)]; const s = c.status.length > 1 ? c.status.shift() : c.status[0]; return json({ status_code: s, status: s === 'ERROR' ? '2207026 unsupported video format' : '' }); }
    if (/^\/M\d+$/.test(path)) return json({ permalink: 'https://instagram.example/p/' + path.slice(1) });
    if (/^\/M\d+\/comments$/.test(path)) { if (st.refuseComment) return err('comments are limited'); st.comments.push(params.message); return json({ id: 'CM1' }); }
    if (path === '/PAGE1/photos') { if (st.refusePage) return err('(#200) The permission pages_manage_posts is missing'); const id = 'PH' + (st.page.length + 1); st.page.push({ kind: 'photo', params }); return json({ id, post_id: 'PAGE1_' + id }); }
    if (path === '/PAGE1/videos') { st.page.push({ kind: 'video', params }); return json({ id: 'V1' }); }
    if (path === '/PAGE1/feed') { st.page.push({ kind: 'feed', params }); return json({ id: 'PAGE1_F1' }); }
    return err('unknown path ' + path);
  };
  return { st, fetchImpl };
}
const META = { pageId: 'PAGE1', pageName: 'My Page', pageToken: 'PAGE_TOKEN', userToken: 'USER_TOKEN', igUserId: 'IG1', igUsername: 'myshop', live: true, lastCheckAt: '2026-12-13T12:00:00.000Z', lastCheckOk: true, dataAccessExpiresAt: '2027-03-01T00:00:00.000Z' };
const pubFor = (f) => M.createMetaPublisher({ fetchImpl: f.fetchImpl, meta: META, sleep: async () => {} });
const NOW = new Date('2026-12-14T17:00:00Z'), DUE = new Date('2026-12-14T23:30:10Z');
const img = (n, alt = '') => ({ id: 'm' + n, kind: 'image', name: n + '.jpg', url: `https://files.example/${n}.jpg`, alt });
const vid = (n) => ({ id: 'm' + n, kind: 'video', name: n + '.mp4', url: `https://files.example/${n}.mp4` });
const input = (data) => ({ platform: 'instagram', scheduled_at: '2026-12-14T23:30:00Z', data });
const publishCalls = (f) => f.st.calls.filter((c) => c.path === '/IG1/media_publish').length;

test('connect: finds the Page, its token and the linked Instagram account; nothing secret reaches the page', async () => {
  const f = fakeMeta();
  const c = await M.connect({ fetchImpl: f.fetchImpl, userToken: 'USER_TOKEN', now: NOW });
  assert.equal(c.ok, true);
  assert.deepEqual([c.meta.pageId, c.meta.igUserId, c.meta.igUsername, c.meta.canFacebook, c.meta.canComment, c.meta.live], ['PAGE1', 'IG1', 'myshop', true, true, false]);
  const pub = M.publicMeta(c.meta);
  assert.equal(pub.connected, true);
  assert.equal(JSON.stringify(pub).includes('TOKEN'), false);
  assert.equal(M.publicMeta(null).connected, false);
});
test('connect refuses clearly: no token, missing permission, no Page, two Pages, invalid token', async () => {
  assert.match((await M.connect({ fetchImpl: fakeMeta().fetchImpl, userToken: '' })).error, /META_USER_TOKEN is not set/);
  assert.match((await M.connect({ fetchImpl: fakeMeta({ scopes: ['instagram_basic'] }).fetchImpl, userToken: 't' })).error, /missing these permissions: instagram_content_publish/);
  assert.match((await M.connect({ fetchImpl: fakeMeta({ pages: [] }).fetchImpl, userToken: 't' })).error, /sees no Facebook Page/);
  assert.match((await M.connect({ fetchImpl: fakeMeta({ pages: [{ id: 'P', name: 'X', access_token: 'a' }] }).fetchImpl, userToken: 't' })).error, /Instagram business account linked/);
  const two = [{ id: 'A', name: 'One', access_token: 'a', instagram_business_account: { id: '1' } }, { id: 'B', name: 'Two', access_token: 'b', instagram_business_account: { id: '2' } }];
  assert.match((await M.connect({ fetchImpl: fakeMeta({ pages: two }).fetchImpl, userToken: 't' })).error, /tick only the one Page/);
  assert.match((await M.connect({ fetchImpl: fakeMeta({ valid: false }).fetchImpl, userToken: 't' })).error, /not valid/);
  const bad = await M.connect({ fetchImpl: fakeMeta({ failAll: true }).fetchImpl, userToken: 'SECRET_TOKEN_VALUE' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.includes('SECRET_TOKEN_VALUE'), false);
});

test('photo: container with caption, alt text and collaborators, then one publish, permalink, first comment', async () => {
  const f = fakeMeta(), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'photo', caption: 'New wheels @brand #mtb', firstComment: '#more #tags', collaborators: '@brand, other.shop', media: [img('a', 'A wheel on a stand')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.posted.length, 1);
  const create = f.st.calls.find((c) => c.path === '/IG1/media' && c.method === 'POST');
  assert.deepEqual([create.params.image_url, create.params.caption, create.params.alt_text, create.params.collaborators, create.token], ['https://files.example/a.jpg', 'New wheels @brand #mtb', 'A wheel on a stand', '["brand","other.shop"]', 'PAGE_TOKEN']);
  assert.equal(publishCalls(f), 1);
  const res = store.posts[0].result;
  assert.deepEqual([res.containerId, res.mediaId, res.permalink, res.publishCalled, res.commentId], ['C1', 'M1', 'https://instagram.example/p/M1', true, 'CM1']);
  assert.deepEqual(f.st.comments, ['#more #tags']);
  assert.equal(f.st.page.length, 0);                                             // Facebook only when ticked
  await publishDue({ store, publisher: pubFor(f), now: new Date('2026-12-14T23:32:00Z') });
  assert.equal(publishCalls(f), 1);
});

test('carousel: one container per file, then the carousel; alt text is dropped only if Meta refuses it there', async () => {
  const f = fakeMeta({ refuseAlt: true }), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'carousel', caption: 'Three', media: [img('a', 'first'), img('b'), vid('c')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.posted.length, 1);
  const made = Object.values(f.st.containers).map((c) => c.params);
  assert.deepEqual(made.slice(0, 3).map((p) => [p.is_carousel_item, p.image_url || p.video_url, p.media_type || '', p.alt_text || '', p.caption || '']), [['true', 'https://files.example/a.jpg', '', '', ''], ['true', 'https://files.example/b.jpg', '', '', ''], ['true', 'https://files.example/c.mp4', 'VIDEO', '', '']]);
  assert.deepEqual([made[3].media_type, made[3].children, made[3].caption], ['CAROUSEL', 'C1,C2,C3', 'Three']);
  assert.equal(publishCalls(f), 1);
});

test('Story takes no caption; a Reel is sent as REELS and shared to the feed', async () => {
  const f = fakeMeta(), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'story', caption: 'my own note', media: [img('s')] }), intent: 'schedule', now: NOW });
  await savePost({ store, input: input({ type: 'reel', caption: 'Truing', media: [vid('r')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.posted.length, 2);
  const made = Object.values(f.st.containers).map((c) => c.params);
  assert.deepEqual([made[0].media_type, made[0].image_url, made[0].caption], ['STORIES', 'https://files.example/s.jpg', undefined]);
  assert.deepEqual([made[1].media_type, made[1].video_url, made[1].share_to_feed, made[1].caption], ['REELS', 'https://files.example/r.mp4', 'true', 'Truing']);
});

test('a video Instagram is still processing: the post waits, is looked at every minute, and is published exactly once, also with two clock calls at once', async () => {
  const f = fakeMeta({ statusQueue: { C1: ['IN_PROGRESS', 'IN_PROGRESS', 'IN_PROGRESS', 'IN_PROGRESS', 'FINISHED'] } }), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'reel', caption: 'Clip', media: [vid('r')] }), intent: 'schedule', now: NOW });
  const t1 = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.deepEqual([t1.posted.length, t1.waiting, store.posts[0].status, publishCalls(f)], [0, 1, 'publishing', 0]);
  assert.equal(store.posts[0].result.containerId, 'C1');
  const t2 = await publishDue({ store, publisher: pubFor(f), now: new Date('2026-12-14T23:31:10Z') });   // still processing
  assert.deepEqual([t2.posted.length, store.posts[0].status, publishCalls(f)], [0, 'publishing', 0]);
  const at = new Date('2026-12-14T23:32:10Z');
  const [a, b] = await Promise.all([publishDue({ store, publisher: pubFor(f), now: at }), publishDue({ store, publisher: pubFor(f), now: at })]);
  assert.equal(a.posted.length + b.posted.length, 1);
  assert.equal(publishCalls(f), 1);
  assert.equal(store.posts[0].status, 'posted');
  assert.equal(store.posts[0].result.mediaId, 'M1');
});

test('Instagram cannot process the video: Failed with the reason, nothing published', async () => {
  const f = fakeMeta({ statusQueue: { C1: ['ERROR'] } }), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'reel', caption: 'Clip', media: [vid('r')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.failed.length, 1);
  assert.match(store.posts[0].result.error, /could not process the file \(ERROR: 2207026/);
  assert.equal(publishCalls(f), 0);
});

test('the publish call went out but its answer was lost: the post is looked up on Instagram, never published a second time', async () => {
  const f = fakeMeta({ loseAnswer: true, publishAt: '2026-12-14T23:30:12Z' }), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'photo', caption: 'Lost answer', media: [img('a')] }), intent: 'schedule', now: NOW });
  const t1 = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.deepEqual([t1.posted.length, t1.failed.length, store.posts[0].status], [0, 0, 'publishing']);   // not Failed: it may be out
  assert.equal(store.posts[0].result.publishCalled, true);
  f.st.loseAnswer = false;
  const soon = await publishDue({ store, publisher: pubFor(f), now: new Date('2026-12-14T23:33:00Z') });
  assert.equal(soon.waiting, 1);
  const later = await publishDue({ store, publisher: pubFor(f), now: new Date('2026-12-14T23:45:00Z') });
  assert.equal(later.posted.length, 1);
  assert.equal(store.posts[0].result.mediaId, 'M1');
  assert.equal(publishCalls(f), 1);
  // and when it is NOT found on Instagram: Failed, with a clear instruction, still never sent again
  const g = fakeMeta({ loseAnswer: true, publishAt: '2026-12-14T23:30:12Z' }), store2 = createMemorySocialStore();
  await savePost({ store: store2, input: input({ type: 'photo', caption: 'Lost answer', media: [img('a')] }), intent: 'schedule', now: NOW });
  await publishDue({ store: store2, publisher: pubFor(g), now: DUE });
  g.st.published = [];
  const gone = await publishDue({ store: store2, publisher: pubFor(g), now: new Date('2026-12-14T23:45:00Z') });
  assert.equal(gone.failed.length, 1);
  assert.match(store2.posts[0].result.error, /Look at Instagram before scheduling it again/);
  assert.equal(publishCalls(g), 1);
});

test('"Also post to my Facebook Page": photo, several photos, video; a Page problem is a note on a Posted post, not a failure', async () => {
  const f = fakeMeta(), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'photo', caption: 'One', alsoFacebook: true, media: [img('a')] }), intent: 'schedule', now: NOW });
  await savePost({ store, input: input({ type: 'carousel', caption: 'Two', alsoFacebook: true, media: [img('b'), img('c')] }), intent: 'schedule', now: NOW });
  await savePost({ store, input: input({ type: 'reel', caption: 'Three', alsoFacebook: true, media: [vid('d')] }), intent: 'schedule', now: NOW });
  await savePost({ store, input: input({ type: 'story', caption: '', alsoFacebook: true, media: [img('e')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.posted.length, 4);
  assert.deepEqual(f.st.page.map((p) => [p.kind, p.params.url || p.params.file_url || p.params.attached_media, p.params.caption || p.params.description || p.params.message || '', p.params.published || '']),
    [['photo', 'https://files.example/a.jpg', 'One', ''], ['photo', 'https://files.example/b.jpg', '', 'false'], ['photo', 'https://files.example/c.jpg', '', 'false'], ['feed', '[{"media_fbid":"PH2"},{"media_fbid":"PH3"}]', 'Two', ''], ['video', 'https://files.example/d.mp4', 'Three', '']]);
  assert.ok(f.st.calls.filter((c) => c.path.startsWith('/PAGE1/')).every((c) => c.token === 'PAGE_TOKEN'));
  const g = fakeMeta({ refusePage: true, refuseComment: true }), store2 = createMemorySocialStore();
  await savePost({ store: store2, input: input({ type: 'photo', caption: 'One', firstComment: '#x', alsoFacebook: true, media: [img('a')] }), intent: 'schedule', now: NOW });
  const r2 = await publishDue({ store: store2, publisher: pubFor(g), now: DUE });
  assert.equal(r2.posted.length, 1);
  assert.equal(store2.posts[0].result.warnings.length, 2);
  assert.match(emailHtml(r2), /Note: Not posted to the Facebook Page: \(#200\)/);
  assert.match(emailHtml(r2), /Note: The first comment was not posted/);
});

test('Meta refuses the post: Failed with Meta\'s words, and no token in the text', async () => {
  const f = fakeMeta({ refuseContainer: 'The aspect ratio is not supported.' }), store = createMemorySocialStore();
  await savePost({ store, input: input({ type: 'photo', caption: 'x', media: [img('a')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.failed.length, 1);
  assert.equal(store.posts[0].result.error, 'The aspect ratio is not supported.');
  assert.equal(JSON.stringify(store.posts[0]).includes('PAGE_TOKEN'), false);
});

test('dry test: an unpublished container and the limit; media_publish is never called', async () => {
  const f = fakeMeta();
  const d = await pubFor(f).dryTest('https://files.example/a.jpg');
  assert.deepEqual([d.account, d.published, d.containerId, d.containerStatus, d.limit.used, d.limit.total], ['myshop', false, 'C1', 'FINISHED', 2, 100]);
  assert.equal(publishCalls(f), 0);
});

test('token care: once a day; an email 10 days before Meta\'s permission lapses (once); an email when the connection breaks (once)', async () => {
  const f = fakeMeta({ dataAccess: Math.floor(Date.parse('2026-12-22T00:00:00Z') / 1000) });
  const same = await M.tokenCare({ fetchImpl: f.fetchImpl, meta: META, now: new Date('2026-12-13T20:00:00Z') });
  assert.equal(same.email, null);
  assert.equal(f.st.calls.length, 0);                                                          // already checked today
  const d1 = await M.tokenCare({ fetchImpl: f.fetchImpl, meta: META, now: new Date('2026-12-14T14:00:00Z') });
  assert.match(d1.email.subject, /lapses in 7 days/);
  assert.doesNotMatch(JSON.stringify(d1.email), /PAGE_TOKEN|[^_]USER_TOKEN/);                         // the token values never appear (the setting NAME may)
  const d2 = await M.tokenCare({ fetchImpl: f.fetchImpl, meta: d1.meta, now: new Date('2026-12-15T14:00:00Z') });
  assert.equal(d2.email, null);                                                                // warned once for that date
  const far = await M.tokenCare({ fetchImpl: fakeMeta().fetchImpl, meta: META, now: new Date('2026-12-14T14:00:00Z') });
  assert.equal(far.email, null);
  const broken = fakeMeta({ failAll: true });
  const b1 = await M.tokenCare({ fetchImpl: broken.fetchImpl, meta: META, now: new Date('2026-12-14T14:00:00Z') });
  assert.match(b1.email.subject, /stopped working/);
  assert.equal(b1.meta.lastCheckOk, false);
  const b2 = await M.tokenCare({ fetchImpl: broken.fetchImpl, meta: b1.meta, now: new Date('2026-12-15T14:00:00Z') });
  assert.equal(b2.email, null);
});

test('NAS files and the real publisher together: the prepared address is what Instagram is given', async () => {
  const f = fakeMeta(), store = createMemorySocialStore();
  const s = await savePost({ store, input: input({ type: 'photo', caption: 'From the NAS', media: [{ id: 'n1', kind: 'image', name: 'P1.JPG', source: 'nas', nasFile: 'P1.JPG', url: '' }] }), intent: 'schedule', now: NOW });
  await store.update(s.post.id, { data: N.applyPrepared(store.posts[0], { mediaId: 'n1', url: 'https://bucket.example/nas/prepared/P1.jpg', width: 1440, height: 1080 }) });
  await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(Object.values(f.st.containers)[0].params.image_url, 'https://bucket.example/nas/prepared/P1.jpg');
});

test('tag book: Instagram gets @handle, the Facebook Page post gets the Page name (plain text); a hand-typed @name stays as typed', async () => {
  const f = fakeMeta(), store = createMemorySocialStore();
  const refs = [{ handle: 'dtswiss_bikes', display: 'DT Swiss', fb: 'DT Swiss Bikes' }, { handle: 'nofb_handle', display: 'Some Shop', fb: '' }];
  await savePost({ store, input: input({ type: 'photo', caption: 'Thanks @dtswiss_bikes, @nofb_handle and @typed_by_hand', alsoFacebook: true, tagRefs: refs, media: [img('a')] }), intent: 'schedule', now: NOW });
  const r = await publishDue({ store, publisher: pubFor(f), now: DUE });
  assert.equal(r.posted.length, 1);
  const ig = f.st.calls.find((c) => /\/media$/.test(c.path) && c.params && c.params.caption);
  assert.equal(ig.params.caption, 'Thanks @dtswiss_bikes, @nofb_handle and @typed_by_hand');
  assert.equal(f.st.page[0].params.caption, 'Thanks DT Swiss Bikes, Some Shop and @typed_by_hand');
});
