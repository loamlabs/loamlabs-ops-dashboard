// The clean-up of stored files after a post went out: a file another post still uses is kept, and a copy of an already cleaned post is not broken.
const test = require('node:test');
const assert = require('node:assert');
const N = require('../lib/social-nas');
const R = require('../lib/social-run');
const S = require('../lib/social');
const { createMemorySocialStore, createSupabaseSocialStore } = require('../lib/social-store');

const PRE = 'https://x.supabase.co/storage/v1/object/public/social-media/';
const NOW = new Date('2026-12-14T12:00:00Z');
const OLD = '2026-12-01T12:00:00Z', NEW = '2026-12-13T12:00:00Z';
const PC = 'uploads/2026-12-01/a.jpg', NAS = 'nas/prepared/2026-12-01/b.jpg';
const pcPic = { id: 'm1', kind: 'image', name: 'a.jpg', url: PRE + PC, thumb: PRE + PC, source: 'upload' };
const nasPic = { id: 'm2', kind: 'image', name: 'b.jpg', nasFile: 'b.jpg', url: PRE + NAS, thumb: PRE + 'nas/thumbs/b.jpg', source: 'nas', prepared: true, width: 1440, height: 1800 };
const posted = (id, media, when = OLD, result = {}) => ({ id, status: 'posted', published_at: when, result, data: { type: 'photo', media } });

/** what the server does on a clock call, with the files that are left */
async function clean(store, files, now = NOW) {
    for (const c of N.cleanupPlan(await store.listAll(), now, PRE).slice(0, 5)) {
        for (const p of c.paths) files.delete(p);
        const post = await store.get(c.postId);
        await store.update(c.postId, { result: N.cleanedResult(post.result, c, now) }, 'posted');
    }
}

for (const [what, pic, path] of [['a PC upload', pcPic, PC], ['a NAS picture', nasPic, NAS]]) {
    test(`a duplicate keeps ${what} alive, and it is removed once nothing uses it`, async () => {
        const store = createMemorySocialStore([posted('a', [pic])]), files = new Set([path]);
        const copy = (await R.duplicatePost({ store, id: 'a' })).post;
        await clean(store, files);
        assert.ok(files.has(path));
        assert.equal((await store.get('a')).result.cleaned, undefined);
        assert.deepEqual(N.cleanupPlan(await store.listAll(), NOW, PRE), []);   // nothing to do while the copy is there: no call is made again and again
        await R.deletePost({ store, id: copy.id });
        await clean(store, files);
        assert.equal(files.size, 0);
        assert.ok((await store.get('a')).result.cleaned);
    });
}

test('a copy that goes out too takes the file with it after its own three days', async () => {
    const store = createMemorySocialStore([posted('a', [pcPic]), posted('b', [pcPic], NEW)]), files = new Set([PC]);
    await clean(store, files);
    assert.ok(files.has(PC));
    await clean(store, files, new Date('2026-12-20T12:00:00Z'));
    assert.equal(files.size, 0);
    for (const id of ['a', 'b']) assert.ok((await store.get(id)).result.cleaned, id);
});

test('a post with one shared and one own file: the own one goes at once, only once', async () => {
    const store = createMemorySocialStore([posted('a', [pcPic, nasPic]), { id: 'd', status: 'draft', data: { type: 'photo', media: [pcPic] } }]), files = new Set([PC, NAS]);
    await clean(store, files);
    assert.deepEqual([...files], [PC]);
    assert.deepEqual((await store.get('a')).result.removed, [NAS]);
    assert.deepEqual(N.cleanupPlan(await store.listAll(), NOW, PRE), []);
});

test('an edited copy keeps the original it was made from', () => {
    const edited = { ...pcPic, url: PRE + 'uploads/2026-12-02/a-edited.jpg', original: PRE + PC };
    const plan = N.cleanupPlan([posted('a', [pcPic]), { id: 'd', status: 'scheduled', data: { media: [edited] } }], NOW, PRE);
    assert.deepEqual(plan, []);
});

test('copying a post that was already cleaned: the NAS picture is prepared again, the PC picture says it is gone', async () => {
    for (const result of [{ cleaned: NEW }, { removed: [PC, NAS] }]) {
        const store = createMemorySocialStore([posted('a', [pcPic, nasPic], OLD, result)]);
        const copy = (await R.duplicatePost({ store, id: 'a' })).post;
        const [pc, nas] = copy.data.media;
        assert.equal(nas.url, ''); assert.equal(nas.prepared, false); assert.equal(nas.thumb, nasPic.thumb);
        assert.equal(N.nasWork([copy]).prepare.length, 1);
        assert.equal(pc.url, ''); assert.equal(pc.thumb, ''); assert.match(pc.note, /^FILE REMOVED/);
        assert.equal(S.mediaReady(pc), false);
        const problems = S.scheduleProblems({ scheduled_at: '2027-01-01T12:00:00Z', data: { type: 'carousel', media: copy.data.media } }, NOW);
        assert.equal(problems.length, 1); assert.match(problems[0], /deleted after an earlier post/);
    }
});

test('a copy of a post that was not cleaned is copied as it is', async () => {
    const store = createMemorySocialStore([posted('a', [nasPic])]);
    const copy = (await R.duplicatePost({ store, id: 'a' })).post;
    assert.equal(copy.data.media[0].url, nasPic.url); assert.equal(copy.data.media[0].prepared, true);
});

test('every post is read before a file is removed, also past the 1000 the database hands out at once', async () => {
    const rows = Array.from({ length: 2300 }, (_, i) => ({ id: i }));
    const calls = [];
    const fake = { from: () => ({ select: () => ({ order: () => ({ range: async (a, b) => { calls.push([a, b]); return { data: rows.slice(a, b + 1), error: null }; } }) }) }) };
    assert.equal((await createSupabaseSocialStore(fake).listAll()).length, 2300);
    assert.deepEqual(calls, [[0, 999], [1000, 1999], [2000, 2999]]);
});
