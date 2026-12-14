// The "changes are not saved" popup of the Social post window: what counts as a change, and which uploaded files may be removed.
const test = require('node:test');
const assert = require('node:assert');
const { changeKey, cleanData } = require('../lib/social');
const { discardPlan } = require('../lib/social-nas');

const pic = (id, more) => ({ id, kind: 'image', name: id + '.jpg', url: 'u/' + id, thumb: 't/' + id, alt: '', source: 'upload', note: '', ...more });
const win = (more, data) => ({ date: '2026-12-20', time: '18:30', data: { type: 'carousel', caption: '', firstComment: '', alsoFacebook: false, media: [pic('a'), pic('b')], ...data }, ...more });
const changed = (a, b) => changeKey(a) !== changeKey(b);
const copy = (v) => JSON.parse(JSON.stringify(v));

test('a new window with nothing entered, and an untouched post, are unchanged', () => {
    const blank = { date: '2026-12-20', time: '18:30', data: { type: 'photo', caption: '', firstComment: '', alsoFacebook: false, media: [] } };
    assert.equal(changed(blank, copy(blank)), false);
    const saved = win({}, { collaborators: ['brand', 'shop'], caption: 'Hello' });
    assert.equal(changed(saved, copy(saved)), false);
});

test('every kind of change is seen', () => {
    const start = win();
    const cases = {
        type: win({}, { type: 'photo' }), day: win({ date: '2026-12-21' }), time: win({ time: '09:00' }), caption: win({}, { caption: 'x' }), 'one space': win({}, { caption: ' ' }),
        'first comment': win({}, { firstComment: 'x' }), collaborators: win({}, { collaborators: '@' }), 'facebook box': win({}, { alsoFacebook: true }),
        added: win({}, { media: [pic('a'), pic('b'), pic('c')] }), removed: win({}, { media: [pic('a')] }), reordered: win({}, { media: [pic('b'), pic('a')] }),
        'alt text': win({}, { media: [pic('a', { alt: 'a wheel' }), pic('b')] }), 'photo edit': win({}, { media: [pic('a', { edit: { adj: { exposure: 10 } } }), pic('b')] }),
        crop: win({}, { media: [pic('a', { edit: { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } } }), pic('b')] }),
    };
    for (const [name, now] of Object.entries(cases)) assert.equal(changed(start, now), true, name);
});

test('a change that is undone is no change, and what the app fills in by itself does not count', () => {
    const start = win({}, { collaborators: ['brand', 'shop'] });
    assert.equal(changed(start, win({}, { collaborators: 'brand shop' })), false);                       // typed and typed back
    assert.equal(changed(start, win({}, { collaborators: ['brand', 'shop'], caption: '' })), false);
    // a picture edited and then set back: the editor stores "no edit", and drops the post-ready copy of a NAS picture until it is made again
    const undone = win({}, { collaborators: ['brand', 'shop'], media: [pic('a', { edit: null, editKey: '', url: '', thumb: 'other', width: null, note: 'Over the size', thumb0: 't/a', origW: 4000, origH: 3000 }), pic('b', { edit: { adj: { exposure: 0 } } })] });
    assert.equal(changed(start, undone), false);
    assert.equal(changed(win({}, { caption: 'one\r\ntwo' }), win({}, { caption: 'one\ntwo' })), false);
});

test('a failed edit that now worked is a change', () => {
    const edit = { adj: { contrast: 20 } };
    const failed = win({}, { media: [pic('a', { edit, url: '', note: 'EDIT FAILED: no' })] }), worked = win({}, { media: [pic('a', { edit, url: 'u/new' })] });
    assert.equal(changed(failed, worked), true);
});

test('what the server stores is read back as unchanged', () => {
    const data = cleanData({ type: 'photo', caption: 'Hi', collaborators: '@brand', media: [pic('a', { edit: { adj: { exposure: 5 } } })] });
    assert.equal(changed(win({}, copy(data)), win({}, copy(cleanData(data)))), false);
});

const PRE = 'https://x.supabase.co/storage/v1/object/public/social-media/';
const up = (n) => `${PRE}uploads/2026-12-14/${n}`;

test('leaving removes only this window\'s uploads that no post uses', () => {
    const posts = [{ status: 'draft', data: { media: [{ url: up('kept.jpg'), original: up('orig.jpg'), thumb: up('thumb.jpg'), thumb0: up('thumb0.jpg') }] } }, { status: 'posted', data: { media: [{ url: up('posted.jpg') }] } }];
    const urls = [up('new.jpg'), up('new.jpg'), up('kept.jpg'), up('orig.jpg'), up('thumb.jpg'), up('thumb0.jpg'), up('posted.jpg')];
    assert.deepEqual(discardPlan(posts, urls, PRE), ['uploads/2026-12-14/new.jpg']);
});

test('nothing outside the browser uploads can be removed', () => {
    const bad = [`${PRE}nas/prepared/2026-12-14/a.jpg`, `${PRE}nas/work/2026-12-14/a.jpg`, 'https://elsewhere.example/uploads/2026-12-14/a.jpg', `${PRE}uploads/../nas/a.jpg`, `${PRE}uploads/2026-12-14/../../nas/a.jpg`, `${PRE}uploads/2026-12-14/a.jpg?x=1`, `${PRE}uploads/2026-12-14/`, null, 7];
    assert.deepEqual(discardPlan([], bad, PRE), []);
    assert.deepEqual(discardPlan([], 'not a list', PRE), []);
    assert.deepEqual(discardPlan([], [up('a..b.jpg')], PRE), ['uploads/2026-12-14/a..b.jpg']);
});
