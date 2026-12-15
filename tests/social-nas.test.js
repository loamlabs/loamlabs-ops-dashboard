const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const prep = require('../lib/social-prep');
const N = require('../lib/social-nas');
const S = require('../lib/social');
const { createMemorySocialStore } = require('../lib/social-store');
const { savePost, publishDue, createMockPublisher } = require('../lib/social-run');

const NOW = new Date('2026-12-14T17:00:00Z');
const nasMedia = (file, over = {}) => ({ id: 'm-' + file, kind: /mp4|mov/i.test(file) ? 'video' : 'image', name: file, source: 'nas', nasFile: file, url: '', ...over });

test('which files the folder list shows', () => {
  assert.equal(prep.kindOf('P1000123.JPG'), 'image');
  assert.equal(prep.kindOf('clip.MOV'), 'video');
  assert.equal(prep.kindOf('P1000123.RW2'), 'raw');
  assert.equal(prep.kindOf('notes.txt'), null);
  assert.equal(prep.kindOf('.hidden.jpg'), null);
  assert.equal(prep.kindOf('Thumbs.db'), null);
  assert.equal(prep.asciiName('Été à la plage (1).jpg'), 'Ete_a_la_plage_1_.jpg');
});

test('photo plan: resized to 1440 wide at most, and a warning when the shape will not work in the feed', () => {
  assert.deepEqual(prep.imagePlan(5184, 3888, 'photo'), { width: 1440, height: 1080, warning: '' });           // GH5 4:3
  assert.deepEqual(prep.imagePlan(1200, 1500, 'photo'), { width: 1200, height: 1500, warning: '' });           // 4:5 exactly
  assert.match(prep.imagePlan(3000, 4500, 'photo').warning, /taller than Instagram allows/);                    // 2:3 upright
  assert.match(prep.imagePlan(4000, 1500, 'carousel').warning, /wider than Instagram allows/);
  assert.equal(prep.imagePlan(1080, 1920, 'story').warning, '');
  assert.match(prep.imagePlan(5184, 3888, 'story').warning, /9:16/);
  assert.equal(prep.imagePlan(200, 200, 'photo').width, 320);
  assert.match(prep.imagePlan(0, 0, 'photo').warning, /could not be read/);
});

test('video plan: Instagram format, length limits per type, and made to fit the 50 MB storage limit', () => {
  const p = prep.videoPlan({ width: 3840, height: 2160, durationSec: 30, fps: 59.94 }, 'reel');
  assert.equal(p.ok, true);
  assert.deepEqual([p.width, p.height, p.fps], [1920, 1080, 60]);
  assert.ok(p.args.join(' ').includes('libx264') && p.args.join(' ').includes('yuv420p') && p.args.join(' ').includes('+faststart') && p.args.join(' ').includes('aac'));
  assert.equal(p.videoKbps, 8000);
  assert.match(p.warning, /9:16/);                                                  // a wide clip as a Reel
  const up = prep.videoPlan({ width: 2160, height: 3840, durationSec: 20, fps: 30 }, 'reel');
  assert.deepEqual([up.width, up.height], [1080, 1920]);
  assert.equal(up.warning, '');
  const long = prep.videoPlan({ width: 1080, height: 1920, durationSec: 300, fps: 30 }, 'reel');          // 5 minutes must fit 46 MB
  assert.ok(long.videoKbps < 1200 && long.videoKbps >= 300);
  assert.ok((long.videoKbps + 128) * 1000 * 300 / 8 <= prep.VIDEO_TARGET_BYTES);
  assert.match(long.warning, /compressed harder/);
  assert.match(prep.videoPlan({ width: 1080, height: 1920, durationSec: 90, fps: 30 }, 'story').error, /Story can be 1 min 0 s at most/);
  assert.match(prep.videoPlan({ width: 1080, height: 1920, durationSec: 2, fps: 30 }, 'reel').error, /at least 3/);
  assert.equal(prep.videoPlan({ width: 0, height: 0, durationSec: 0 }, 'reel').ok, false);
});

test('work list: prepare only what is picked and not ready; every file a post refers to stays in Used', () => {
  const posts = [
    { id: 'p1', status: 'scheduled', data: { type: 'photo', media: [nasMedia('a.jpg')] } },
    { id: 'p2', status: 'draft', data: { type: 'carousel', media: [nasMedia('b.jpg', { prepared: true, url: 'https://x/b.jpg' }), nasMedia('c.jpg')] } },
    { id: 'p3', status: 'posted', data: { type: 'photo', media: [nasMedia('d.jpg', { prepared: true, url: 'https://x/d.jpg' })] } },
    { id: 'p4', status: 'draft', data: { type: 'photo', media: [{ id: 'u', kind: 'image', name: 'pc.jpg', source: 'upload', url: 'https://x/pc.jpg' }] } },
    { id: 'p5', status: 'draft', data: { type: 'photo', media: [nasMedia('bad.jpg', { note: 'PREP FAILED: unreadable' })] } },
  ];
  const w = N.nasWork(posts);
  assert.deepEqual(w.prepare.map((x) => [x.postId, x.file, x.type]), [['p1', 'a.jpg', 'photo'], ['p2', 'c.jpg', 'carousel']]);
  assert.deepEqual(w.keepUsed, ['a.jpg', 'b.jpg', 'bad.jpg', 'c.jpg', 'd.jpg']);
  assert.deepEqual(N.nasWork([]).keepUsed, []);
});

test('a prepared file is written into the post; a failure is shown on the file and blocks scheduling', () => {
  const post = { id: 'p1', status: 'draft', scheduled_at: '2026-12-14T23:30:00Z', data: { type: 'photo', caption: '', media: [nasMedia('a.jpg')] } };
  const ok = N.applyPrepared(post, { mediaId: 'm-a.jpg', url: 'https://files/a.jpg', width: 1440, height: 1080, bytes: 500000, warning: '' });
  assert.equal(ok.media[0].prepared, true);
  assert.equal(ok.media[0].url, 'https://files/a.jpg');
  const bad = N.applyPrepared(post, { mediaId: 'm-a.jpg', error: 'The picture could not be read.' });
  assert.match(bad.media[0].note, /^PREP FAILED: The picture could not be read/);
  assert.match(S.scheduleProblems({ ...post, data: bad }, NOW).join(' '), /could not be prepared on the NAS/);
  assert.equal(N.applyPrepared(post, { mediaId: 'other', url: 'x' }), null);
});

test('a post with a NAS file still being prepared can be scheduled; the clock waits for it, then it is Missed, never sent without the file', async () => {
  const store = createMemorySocialStore();
  const pub = createMockPublisher(); let calls = 0; const real = pub.publish; pub.publish = async (...a) => { calls++; return real(...a); };
  const input = { platform: 'instagram', scheduled_at: '2026-12-14T23:30:00Z', data: { type: 'photo', caption: 'x', media: [nasMedia('a.jpg')] } };
  const s = await savePost({ store, input, intent: 'schedule', now: NOW });
  assert.equal(s.ok, true);
  const t1 = await publishDue({ store, publisher: pub, now: new Date('2026-12-14T23:31:00Z') });
  assert.equal(t1.notReady, 1);
  assert.equal(store.posts[0].status, 'scheduled');
  assert.equal(calls, 0);
  // the NAS job reports the copy: the next minute it goes out
  await store.update(store.posts[0].id, { data: N.applyPrepared(store.posts[0], { mediaId: 'm-a.jpg', url: 'https://files/a.jpg' }) });
  const t2 = await publishDue({ store, publisher: pub, now: new Date('2026-12-14T23:32:00Z') });
  assert.equal(t2.posted.length, 1);
  // and one that never gets its copy becomes Missed with a clear reason
  const store2 = createMemorySocialStore();
  await savePost({ store: store2, input, intent: 'schedule', now: NOW });
  const late = await publishDue({ store: store2, publisher: pub, now: new Date('2026-12-15T00:45:00Z') });
  assert.equal(late.missed.length, 1);
  assert.match(store2.posts[0].result.error, /no post-ready copy/);
});

test('saving a post from an older copy of the page keeps the post-ready copy the NAS job reported meanwhile', async () => {
  const store = createMemorySocialStore();
  const input = { platform: 'instagram', scheduled_at: '2026-12-14T23:30:00Z', data: { type: 'photo', caption: 'first', media: [nasMedia('a.jpg')] } };
  const s = await savePost({ store, input, intent: 'draft', now: NOW });
  await store.update(s.post.id, { data: N.applyPrepared(store.posts[0], { mediaId: 'm-a.jpg', url: 'https://files/a.jpg', width: 1440, height: 1080 }) });
  const again = await savePost({ store, id: s.post.id, input: { ...input, data: { ...input.data, caption: 'edited' } }, intent: 'draft', now: NOW });
  assert.equal(again.post.data.caption, 'edited');
  assert.equal(again.post.data.media[0].prepared, true);
  assert.equal(again.post.data.media[0].url, 'https://files/a.jpg');
});

test('old post-ready copies are listed for deletion 3 days after posting, once', () => {
  const prefix = 'https://proj.supabase.co/storage/v1/object/public/social-media/';
  const posts = [
    { id: 'old', status: 'posted', published_at: '2026-12-10T12:00:00Z', result: {}, data: { type: 'photo', media: [{ id: 'a', kind: 'image', url: prefix + 'nas/prepared/2026-12-10/x-a.jpg', source: 'nas', nasFile: 'a.jpg', prepared: true }] } },
    { id: 'new', status: 'posted', published_at: '2026-12-13T12:00:00Z', result: {}, data: { type: 'photo', media: [{ id: 'b', kind: 'image', url: prefix + 'nas/prepared/2026-12-13/x-b.jpg' }] } },
    { id: 'done', status: 'posted', published_at: '2026-12-01T12:00:00Z', result: { cleaned: '2026-12-05T00:00:00Z' }, data: { type: 'photo', media: [{ id: 'c', kind: 'image', url: prefix + 'c.jpg' }] } },
    { id: 'draft', status: 'draft', published_at: null, data: { type: 'photo', media: [{ id: 'd', kind: 'image', url: prefix + 'd.jpg' }] } },
  ];
  assert.deepEqual(N.cleanupPlan(posts, NOW, prefix), [{ postId: 'old', paths: ['nas/prepared/2026-12-10/x-a.jpg'] }]);
});

test('the picker shows only files still in the Social folder; raw camera files are counted, not offered', () => {
  const listing = N.cleanListing({ ffmpeg: true, files: [{ name: 'a.jpg', kind: 'image', where: 'social' }, { name: 'b.rw2', kind: 'raw', where: 'social' }, { name: 'c.jpg', kind: 'image', where: 'used' }, { name: '../evil.jpg', kind: 'image', where: 'social' }] }, NOW);
  const p = N.pickable(listing);
  assert.deepEqual(p.files.map((f) => f.name), ['a.jpg']);
  assert.equal(p.raw, 1);
  assert.equal(p.used, 1);
  assert.equal(N.nasAgeMinutes(listing, new Date('2026-12-14T17:07:00Z')), 7);
  assert.equal(N.nasAgeMinutes(null, NOW), null);
});

// ---------- one round of the NAS job, with a fake dashboard and a fake picture tool, in a throwaway folder ----------
test('NAS job round: previews, move to Used, post-ready copy, report; and the file goes back when no post uses it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-job-'));
  process.env.SOCIAL_DIR = path.join(root, 'Social'); process.env.DATA_DIR = path.join(root, 'data'); process.env.DASHBOARD_URL = 'https://dashboard.test';
  fs.mkdirSync(process.env.SOCIAL_DIR, { recursive: true });
  for (const f of ['a.jpg', 'b.jpg', 'notes.txt']) fs.writeFileSync(path.join(process.env.SOCIAL_DIR, f), 'original ' + f);
  delete require.cache[require.resolve('../lib/social-nas-job')];
  const job = require('../lib/social-nas-job');
  const sharpFake = (file) => { const c = { rotate: () => c, resize: () => c, toColourspace: () => c, jpeg: () => c, metadata: async () => ({ width: 4000, height: 3000 }), toFile: async (out) => { fs.writeFileSync(out, 'jpeg of ' + path.basename(file)); } }; return c; };
  const seen = { actions: [], uploads: 0, prepared: [], secret: null };
  let work = { prepare: [{ postId: 'p1', mediaId: 'm1', file: 'a.jpg', kind: 'image', type: 'photo' }], keepUsed: ['a.jpg'] };
  const fetchFake = async (url, opts) => {
    if (String(url).startsWith('https://upload.test/')) { seen.uploads++; return { ok: true, status: 200 }; }
    const b = JSON.parse(opts.body); seen.actions.push(b.action); seen.secret = opts.headers['x-loam-secret'];
    let out = { ok: true };
    if (b.action === 'tick') out = { ok: true, posted: 0, failed: 0, missed: 0 };
    if (b.action === 'nas_upload_url') out = { ok: true, uploadUrl: 'https://upload.test/' + b.name, publicUrl: 'https://public.test/' + b.purpose + '/' + b.name };
    if (b.action === 'nas_sync') { seen.listing = b.listing; out = { ok: true, ...work }; }
    if (b.action === 'nas_prepared') seen.prepared.push(b);
    return { ok: true, status: 200, json: async () => out };
  };
  const r1 = await job.runRound({ fetchImpl: fetchFake, sharpImpl: sharpFake, secret: 's3', hasFfmpeg: false });
  assert.equal(seen.actions[0], 'tick');                                             // the clock comes first
  assert.equal(seen.secret, 's3');
  assert.deepEqual(seen.listing.files.map((f) => [f.name, f.where]).sort(), [['a.jpg', 'social'], ['b.jpg', 'social']]);
  assert.ok(seen.listing.files.every((f) => f.thumb.startsWith('https://public.test/thumb/')));
  assert.equal(r1.thumbs, 2);
  assert.equal(r1.movedToUsed, 1);
  assert.equal(r1.prepared, 1);
  assert.equal(fs.existsSync(path.join(process.env.SOCIAL_DIR, 'a.jpg')), false);
  assert.equal(fs.readFileSync(path.join(process.env.SOCIAL_DIR, 'Used', 'a.jpg'), 'utf8'), 'original a.jpg');   // moved, not changed
  assert.equal(seen.prepared[0].postId, 'p1');
  assert.match(seen.prepared[0].url, /^https:\/\/public\.test\/prepared\//);
  assert.equal(seen.prepared[0].width, 1440);
  assert.deepEqual(fs.readdirSync(path.join(process.env.DATA_DIR, 'work')), []);     // the job's temporary copies are gone
  // the post is deleted: the dashboard no longer lists the file, so it goes back
  work = { prepare: [], keepUsed: [] };
  const r2 = await job.runRound({ fetchImpl: fetchFake, sharpImpl: sharpFake, secret: 's3', hasFfmpeg: false });
  assert.equal(r2.movedBack, 1);
  assert.equal(r2.thumbs, 0);                                                        // previews are made once per file
  assert.equal(fs.readFileSync(path.join(process.env.SOCIAL_DIR, 'a.jpg'), 'utf8'), 'original a.jpg');
  // a file Jerry put into Used himself is never moved by the job
  fs.writeFileSync(path.join(process.env.SOCIAL_DIR, 'Used', 'mine.jpg'), 'mine');
  await job.runRound({ fetchImpl: fetchFake, sharpImpl: sharpFake, secret: 's3', hasFfmpeg: false });
  assert.equal(fs.existsSync(path.join(process.env.SOCIAL_DIR, 'Used', 'mine.jpg')), true);
  // the dashboard does not answer: nothing is moved
  work = { prepare: [{ postId: 'p2', mediaId: 'm2', file: 'b.jpg', kind: 'image', type: 'photo' }], keepUsed: ['b.jpg'] };
  const down = async (url, opts) => { const b = JSON.parse(opts.body); if (b.action === 'nas_sync') return { ok: false, status: 500, json: async () => ({ error: 'down' }) }; return fetchFake(url, opts); };
  const r3 = await job.runRound({ fetchImpl: down, sharpImpl: sharpFake, secret: 's3', hasFfmpeg: false });
  assert.equal(r3.movedToUsed, 0);
  assert.equal(fs.existsSync(path.join(process.env.SOCIAL_DIR, 'b.jpg')), true);
  // a video without the video tool: reported as a failure on the file, the original stays where it is (in Used, still listed)
  fs.writeFileSync(path.join(process.env.SOCIAL_DIR, 'clip.mp4'), 'video');
  work = { prepare: [{ postId: 'p3', mediaId: 'm3', file: 'clip.mp4', kind: 'video', type: 'reel' }], keepUsed: ['clip.mp4'] };
  const r4 = await job.runRound({ fetchImpl: fetchFake, sharpImpl: sharpFake, secret: 's3', hasFfmpeg: false });
  assert.equal(r4.prepFailed, 1);
  assert.match(seen.prepared[seen.prepared.length - 1].error, /ffmpeg is missing/);
  assert.equal(fs.readFileSync(path.join(process.env.SOCIAL_DIR, 'Used', 'clip.mp4'), 'utf8'), 'video');
  fs.rmSync(root, { recursive: true, force: true });
});

test('the folder list is saved when it changes, and otherwise only every 10 minutes', () => {
  const at = (min) => new Date(Date.parse('2026-12-14T17:00:00Z') + min * 60000);
  const report = (min, files = [{ name: 'a.jpg', kind: 'image', bytes: 10, mtime: 'm', thumb: 't', where: 'social' }], extra = {}) => N.cleanListing({ ffmpeg: true, job: 'social-job 2', files, ...extra }, at(min));
  // what the database hands back: the same content with the keys in another order
  const stored = (l) => ({ job: l.job, at: l.at, files: l.files.map((f) => ({ where: f.where, thumb: f.thumb, name: f.name, mtime: f.mtime, kind: f.kind, bytes: f.bytes })), ffmpeg: l.ffmpeg });
  assert.equal(N.listingNeedsSave(null, report(0)), true, 'nothing saved yet');
  let saved = stored(report(0)), saves = 0;
  for (let min = 1; min <= 60; min++) { const next = report(min); if (N.listingNeedsSave(saved, next)) { saved = stored(next); saves++; } }
  assert.equal(saves, 6, 'an hour of unchanged minutes: saved at 10, 20, 30, 40, 50, 60');
  assert.equal(N.listingNeedsSave(saved, report(61, [])), true, 'a file gone');
  assert.equal(N.listingNeedsSave(saved, report(61, [{ name: 'a.jpg', kind: 'image', bytes: 11, mtime: 'm', thumb: 't', where: 'social' }])), true, 'a file changed');
  assert.equal(N.listingNeedsSave(saved, report(61, undefined, { job: 'social-job 3' })), true, 'a newer job');
  assert.equal(N.listingNeedsSave(saved, report(61, undefined, { ffmpeg: false })), true, 'the video tool gone');
  assert.equal(N.listingNeedsSave(saved, report(59)), true, 'a saved time in the future is replaced');
  assert.ok(N.NAS_QUIET_MINUTES > N.HEARTBEAT_MINUTES, 'a healthy job never shows the stopped warning');
});
