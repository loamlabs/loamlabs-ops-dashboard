const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../lib/social-rhythm');
const N = require('../lib/social-nas');
const { createSignal } = require('../lib/social-signal');
const { createMemorySocialStore } = require('../lib/social-store');
const { savePost, publishDue, createMockPublisher } = require('../lib/social-run');

// The real job (createJob), the real publishing and work rules, a fake clock, and a fake dashboard that counts its database calls.
const START = Date.parse('2026-12-15T15:00:00Z');
const MIN = 60000;

function world({ posts = [], oldServer = false, cacheWorks = true, skewMs = 0 } = {}) {
  let t = START;                                             // the dashboard's clock
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-quiet-'));
  process.env.SOCIAL_DIR = path.join(root, 'Social'); process.env.DATA_DIR = path.join(root, 'data'); process.env.DASHBOARD_URL = 'https://dashboard.test';
  fs.mkdirSync(process.env.SOCIAL_DIR, { recursive: true });
  delete require.cache[require.resolve('../lib/social-nas-job')];
  const job = require('../lib/social-nas-job');
  const cache = new Map();
  const signal = createSignal({ get: async (k) => (cacheWorks ? cache.get(k) ?? null : null), set: async (k, v) => { cache.set(k, v); } }, () => t);
  const store = createMemorySocialStore(posts);
  const seen = { calls: [], db: [] };                        // db: one entry per action that reads the database
  const fetchFake = async (url, opts) => {
    const b = JSON.parse(opts.body); seen.calls.push({ at: t, action: b.action });
    const answer = (out, status = 200) => ({ ok: status === 200, status, json: async () => out });
    if (b.action === 'nas_peek') return oldServer ? answer({ error: 'Unknown action.' }, 400) : answer(await signal.peek());
    seen.db.push({ at: t, action: b.action });
    const info = async () => { const all = await store.listAll(); return { ...N.nasWork(all), ...R.dueInfo(all), now: t }; };
    if (b.action === 'tick') { const r = await publishDue({ store, publisher: createMockPublisher(), now: new Date(t) }); const out = { ok: true, posted: r.posted.length, failed: r.failed.length, missed: r.missed.length }; return answer(oldServer ? out : { ...out, ...(await info()) }); }
    if (b.action === 'nas_check' || b.action === 'nas_sync') return answer({ ok: true, ...(await info()), workCopies: [] });
    return answer({ ok: true });
  };
  const running = job.createJob({ fetchImpl: fetchFake, sharpImpl: () => { throw new Error('no pictures in this test'); }, secret: 's', hasFfmpeg: false, now: () => t + skewMs });
  return {
    store, signal, seen, root,
    get time() { return t; },
    /** runs the job until the dashboard's clock reaches `until` */
    async run(until) { while (t < until) { const r = await running.step(); t += r.sleepMs; } },
    async save(at, now = t) { const r = await savePost({ store, input: { scheduled_at: new Date(at).toISOString(), data: { type: 'photo', caption: 'x', media: [{ id: 'm1', kind: 'image', name: 'a.jpg', url: 'https://x/a.jpg', source: 'upload', width: 1080, height: 1080 }] } }, intent: 'schedule', now: new Date(now) }); assert.equal(r.ok, true, r.error); await signal.changed(); return r.post; },
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('idle: one database read every 5 minutes, one clock step an hour, and nothing else', async () => {
  const w = world();
  await w.run(START + 2 * MIN);                               // settle
  w.seen.db.length = 0; w.seen.calls.length = 0;
  await w.run(START + 62 * MIN);
  const by = w.seen.db.reduce((m, c) => (m[c.action] = (m[c.action] || 0) + 1, m), {});
  assert.ok(by.nas_check >= 10 && by.nas_check <= 12, JSON.stringify(by));
  assert.equal(by.tick, 1);
  assert.equal(by.nas_sync, undefined, 'the folder did not change');
  assert.ok(w.seen.calls.filter((c) => c.action === 'nas_peek').length <= 61, 'once a minute when nobody is there');
  w.done();
});

test('a post saved while the job is idle and due within the next minute goes out on time', async () => {
  for (const lead of [65 * 1000, 3 * MIN, 47 * MIN]) {
    const w = world();
    await w.run(START + 7 * MIN + 13000);                      // idle for a while
    const due = Math.ceil((w.time + lead) / MIN) * MIN;
    const post = await w.save(due);
    await w.run(due + 3 * MIN);
    const sent = await w.store.get(post.id);
    assert.equal(sent.status, 'posted', `lead ${lead}`);
    const late = Date.parse(sent.published_at) - due;
    assert.ok(late >= 0 && late <= 5000, `lead ${lead}: ${late} ms after its time`);
    w.done();
  }
});

test('the job fires from its own watch: a post hours ahead, and a NAS clock that is off', async () => {
  for (const skewMs of [0, -7 * MIN, 4 * MIN]) {
    const w = world({ skewMs });
    const due = START + 3 * 60 * MIN;
    await w.run(START + MIN);
    const post = await w.save(due);
    await w.run(due + 2 * MIN);
    const late = Date.parse((await w.store.get(post.id)).published_at) - due;
    assert.ok(late >= 0 && late <= 5000, `skew ${skewMs}: ${late} ms`);
    w.done();
  }
});

test('the Social tab wakes the job: looks every 12 seconds while it is in front, then back to once a minute', async () => {
  const w = world();
  await w.run(START + 3 * MIN);
  const gaps = (from, to) => { const p = w.seen.calls.filter((c) => c.action === 'nas_peek' && c.at >= from && c.at <= to); return p.slice(1).map((c, i) => c.at - p[i].at); };
  await w.signal.tabSeen();
  const opened = w.time, db = w.seen.db.length;
  await w.run(opened + 3 * MIN);
  const first = w.seen.calls.find((c) => c.action === 'nas_peek' && c.at >= opened);
  assert.ok(first.at - opened <= R.RHYTHM.PEEK_IDLE_MS, 'noticed within a minute');
  assert.ok(gaps(first.at, opened + 3 * MIN).every((g) => g === R.RHYTHM.PEEK_ACTIVE_MS));
  assert.ok(w.seen.db.length - db <= 1, 'an open tab alone costs the database nothing extra');
  // a wish for an editing copy is seen at the next look
  const asked = w.time; await w.signal.changed(); await w.run(asked + 30000);
  const sync = w.seen.db.find((c) => c.action === 'nas_sync' && c.at >= asked);
  assert.ok(sync && sync.at - asked <= R.RHYTHM.PEEK_ACTIVE_MS);
  await w.run(asked + 10 * MIN);
  assert.ok(gaps(asked + 6 * MIN, asked + 10 * MIN).every((g) => g === R.RHYTHM.PEEK_IDLE_MS), 'quiet again');
  w.done();
});

test('a new file in the Social folder is reported without anyone asking', async () => {
  const w = world();
  await w.run(START + 3 * MIN);
  const before = w.seen.db.filter((c) => c.action === 'nas_sync').length;
  fs.writeFileSync(path.join(w.root, 'Social', 'new.rw2'), 'raw');
  await w.run(w.time + 90000);
  assert.equal(w.seen.db.filter((c) => c.action === 'nas_sync').length, before + 1);
  w.done();
});

test('no working signal (or an older dashboard): the old rhythm, clock and folder every minute, posts on time', async () => {
  for (const setup of [{ cacheWorks: false }, { oldServer: true }]) {
    const w = world(setup);
    await w.run(START + 3 * MIN);
    const n = w.seen.db.length, post = await w.save(START + 8 * MIN);
    await w.run(START + 13 * MIN);
    const by = w.seen.db.slice(n).map((c) => c.action);
    assert.ok(by.filter((a) => a === 'tick').length >= 9 && by.filter((a) => a === 'nas_sync').length >= 9, JSON.stringify(setup));
    assert.ok(!by.includes('nas_check'));
    const late = Date.parse((await w.store.get(post.id)).published_at) - (START + 8 * MIN);
    assert.ok(late >= 0 && late <= MIN, `${JSON.stringify(setup)}: ${late} ms`);
    w.done();
  }
});

test('an answer without the list of files in use moves nothing back', async () => {
  const w = world();
  const used = path.join(w.root, 'Social', 'Used');
  fs.mkdirSync(used, { recursive: true }); fs.writeFileSync(path.join(used, 'a.jpg'), 'a');
  fs.mkdirSync(path.join(w.root, 'data'), { recursive: true }); fs.writeFileSync(path.join(w.root, 'data', 'moved.json'), JSON.stringify({ 'a.jpg': 'then' }));
  const job = require('../lib/social-nas-job');
  const fetchFake = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, posted: 0, failed: 0, missed: 0 }) });
  await job.runRound({ fetchImpl: fetchFake, secret: 's', hasFfmpeg: false, tick: true, ask: null });
  assert.equal(fs.existsSync(path.join(used, 'a.jpg')), true);
  w.done();
});

test('the signal: blind until its own mark can be read back, and a failing cache breaks nothing', async () => {
  let t = START; const m = new Map();
  const s = createSignal({ get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, () => t);
  assert.equal((await s.peek()).blind, true);
  assert.equal((await s.peek()).blind, false);
  assert.equal(await s.jobAt(), START);
  t += 5 * MIN; await s.peek(); assert.equal(await s.jobAt(), t);
  const broken = createSignal({ get: async () => { throw new Error('down'); }, set: async () => { throw new Error('down'); } }, () => t);
  assert.equal((await broken.peek()).blind, true);
  assert.equal(await broken.tabSeen(), false);
  assert.equal(await broken.changed(), false);
});

test('the stopped warning waits for three quiet checks, and the database mark is saved only when the cache has none', () => {
  assert.equal(R.NAS_QUIET_MINUTES, 15);
  assert.equal(N.NAS_QUIET_MINUTES, R.NAS_QUIET_MINUTES);
  assert.ok(N.HEARTBEAT_MINUTES < N.NAS_QUIET_MINUTES);
  const report = (min) => N.cleanListing({ ffmpeg: true, job: 'social-job 3', files: [] }, new Date(START + min * MIN));
  assert.equal(N.listingNeedsSave(report(0), report(600), { stillAlive: false }), false);
  assert.equal(N.listingNeedsSave(report(0), report(11), { stillAlive: true }), true);
});

test('without a cache that all server copies share, the answer stays blind (never a memory of one copy)', async () => {
  const { vercelSignal } = require('../lib/social-signal');
  const s = vercelSignal();                                  // the real library, outside Vercel: it has only its own memory
  await s.changed();
  assert.equal((await s.peek()).blind, true);
  assert.equal((await s.peek()).blind, true);
  assert.equal(await s.jobAt(), 0);
  // the way Vercel hands a request its shared cache
  const key = Symbol.for('@vercel/request-context'), m = new Map();
  globalThis[key] = { get: () => ({ cache: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } } }) };
  try {
    assert.equal((await s.peek()).blind, true, 'first look: no mark yet');
    assert.equal((await s.peek()).blind, false);
    await s.changed();
    assert.ok((await s.peek()).changedAt > 0);
  } finally { delete globalThis[key]; }
});

test('a "something was saved" note that the cache drops is written again', async () => {
  const m = new Map(); let drop = 2;
  const s = createSignal({ get: async (k) => m.get(k) ?? null, set: async (k, v) => { if (drop-- > 0) return; m.set(k, v); } }, () => START);
  assert.equal(await s.changed(), true);
  assert.equal(m.get('changed'), START);
});

test('a failed editing copy reaches the editor, and is tried again only when the picture is opened again', () => {
  const now = new Date(START);
  // the picture is opened
  let s = N.askWorkCopies({}, {}, ['a.jpg'], true, now);
  assert.deepEqual([Object.keys(s.want), s.wantChanged, s.workChanged], [['a.jpg'], true, false]);
  // the NAS job could not make the copy
  let after = N.applyWorkCopy(s.want, s.work, { file: 'a.jpg', error: 'The editing copy could not be made: broken file' }, now);
  // the editor's repeat ask sees the failure, asks for nothing, writes nothing
  s = N.askWorkCopies(after.want, after.work, ['a.jpg'], false, now);
  assert.equal(s.work['a.jpg'].error, 'The editing copy could not be made: broken file');
  assert.deepEqual([s.want, s.wantChanged, s.workChanged], [{}, false, false]);
  // opened again: one new try
  s = N.askWorkCopies(after.want, after.work, ['a.jpg'], true, now);
  assert.equal(s.work['a.jpg'], undefined);
  assert.deepEqual([Object.keys(s.want), s.wantChanged, s.workChanged], [['a.jpg'], true, true]);
  // a finished copy is never asked for again, and a repeat ask while the job is working changes nothing
  after = N.applyWorkCopy(s.want, s.work, { file: 'a.jpg', url: 'https://x/a-work.jpg' }, now);
  for (const retry of [true, false]) assert.equal(N.askWorkCopies(after.want, after.work, ['a.jpg'], retry, now).wantChanged, false);
  const waiting = N.askWorkCopies({ 'b.jpg': 'earlier' }, {}, ['b.jpg'], false, now);
  assert.deepEqual([waiting.want['b.jpg'], waiting.wantChanged, waiting.workChanged], ['earlier', false, false]);
  assert.deepEqual(N.askWorkCopies({}, {}, ['../x.jpg', ''], true, now).want, {});
});

test('the editor marks only its first ask as a retry', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'SocialPhotoEditor.js'), 'utf8');
  assert.match(editor, /action: 'nas_want', files: \[media\.nasFile\], retry: tries === 0/);
});
