const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../lib/social-edit');
const S = require('../lib/social');
const N = require('../lib/social-nas');
const { createMemorySocialStore } = require('../lib/social-store');
const { savePost, duplicatePost, publishDue, createMockPublisher } = require('../lib/social-run');

const NOW = new Date('2026-12-14T17:00:00Z');
const LATER = '2026-12-14T18:00:00.000Z';
const CROP45 = { rot: 0, crop: { x: 0, y: 0.03125, w: 1, h: 0.9375 }, aspect: '4:5' };   // a 3:4 picture cropped to 4:5
const nasPic = (over = {}) => ({ id: 'm1', kind: 'image', name: 'a.jpg', source: 'nas', nasFile: 'a.jpg', url: '', ...over });
const post = (media, over = {}) => ({ platform: 'instagram', scheduled_at: LATER, data: { type: 'photo', caption: 'Wheel', media }, ...over });
/** a small test picture: every pixel different, 4 bytes a pixel */
const picture = (w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; d[o] = (x * 37 + y * 11) % 256; d[o + 1] = (x * 5 + y * 53) % 256; d[o + 2] = (x * 91 + y * 7) % 256; d[o + 3] = 255; } return d; };
const px = (img, w, x, y) => [img[(y * w + x) * 4], img[(y * w + x) * 4 + 1], img[(y * w + x) * 4 + 2]];

test('edit settings: nothing changed is stored as no edit; values are kept inside their ranges; the fingerprint follows the picture', () => {
  assert.equal(E.cleanEdit(null), null);
  assert.equal(E.cleanEdit({}), null);
  assert.equal(E.cleanEdit(E.blankEdit()), null);
  assert.equal(E.cleanEdit({ crop: { x: 0, y: 0, w: 1, h: 1 }, adj: { exposure: 0 }, look: 'film', lookStrength: 0 }), null);   // a full-picture crop and a look at strength 0 change nothing
  const e = E.cleanEdit({ rot: 5, straighten: 40, adj: { exposure: 500, sharpen: -20, madeUp: 9 }, look: 'no-such-look', bw: true, extra: 'x' });
  assert.deepEqual([e.rot, e.straighten, e.adj.exposure, e.adj.sharpen, e.adj.madeUp, e.look, e.bw, e.extra], [1, 15, 100, 0, undefined, '', true, undefined]);
  assert.equal(E.editKey(null), '');
  assert.equal(E.editKey(E.blankEdit()), '');
  const k = E.editKey({ adj: { contrast: 20 } });
  assert.match(k, /^e[0-9a-f]{16}$/);
  assert.equal(E.editKey({ adj: { contrast: 20 }, aspect: '1:1' }), k);          // which preset button is lit does not change the picture
  assert.notEqual(E.editKey({ adj: { contrast: 21 } }), k);
  assert.notEqual(E.editKey({ adj: { contrast: 20 }, flipH: true }), k);
  assert.equal(E.editKey(JSON.parse(JSON.stringify(E.cleanEdit({ adj: { contrast: 20 } })))), k);   // the same after saving and reading back
});

test('an old post without edits is stored exactly as before; an edited photo keeps its settings; a video never carries an edit', () => {
  const old = S.cleanMedia({ id: 'm1', kind: 'image', name: 'a.jpg', url: 'https://f/a.jpg', source: 'upload' });
  assert.deepEqual(Object.keys(old).sort(), ['alt', 'bytes', 'height', 'id', 'kind', 'name', 'nasFile', 'note', 'prepared', 'source', 'thumb', 'url', 'width']);
  assert.equal(S.mediaReady(old), true);
  const m = S.cleanMedia(nasPic({ edit: { ...CROP45, adj: { contrast: 15 } }, editKey: 'e123', thumb0: 'https://f/t.jpg', origW: 3000, origH: 4000 }));
  assert.deepEqual([m.edit.crop.h, m.edit.adj.contrast, m.editKey, m.thumb0, m.origW, m.origH], [0.9375, 15, 'e123', 'https://f/t.jpg', 3000, 4000]);
  assert.equal(S.cleanMedia({ kind: 'video', name: 'c.mp4', edit: { adj: { contrast: 15 } } }).edit, undefined);
  // the copy counts only when it was made with the present settings
  const edit = { adj: { contrast: 15 } };
  assert.equal(S.mediaReady(S.cleanMedia(nasPic({ url: 'https://f/p.jpg', prepared: true, edit }))), false);                                  // made without the edit
  assert.equal(S.mediaReady(S.cleanMedia(nasPic({ url: 'https://f/p.jpg', prepared: true, edit, editKey: E.editKey({ adj: { contrast: 14 } }) }))), false);   // made with an older edit
  assert.equal(S.mediaReady(S.cleanMedia(nasPic({ url: 'https://f/p.jpg', prepared: true, edit, editKey: E.editKey(edit) }))), true);
  assert.equal(S.mediaReady(S.cleanMedia(nasPic({ url: 'https://f/p.jpg', prepared: true, editKey: 'e999' }))), false);                      // the edit was reset: the edited copy is not the picture any more
});

test('saving and reading back keeps the edit; Duplicate keeps it too', async () => {
  const store = createMemorySocialStore();
  const edit = { ...CROP45, straighten: -2.5, adj: { exposure: 10, grain: 20 }, look: 'film', lookStrength: 60 };
  const s = await savePost({ store, input: post([nasPic({ edit })]), intent: 'draft', now: NOW });
  const back = (await store.get(s.post.id)).data.media[0].edit;
  assert.deepEqual([back.straighten, back.adj.exposure, back.adj.grain, back.look, back.lookStrength, back.crop.h], [-2.5, 10, 20, 'film', 60, 0.9375]);
  assert.equal(E.editKey(back), E.editKey(edit));
  const d = await duplicatePost({ store, id: s.post.id });
  assert.equal(d.post.status, 'draft');
  assert.deepEqual(d.post.data.media[0].edit, back);
});

test('the NAS job gets the edit with its fingerprint, and makes the copy again when the edit changes', () => {
  const edit = { adj: { contrast: 15 } }, key = E.editKey(edit);
  const row = (m) => ({ id: 'p1', status: 'scheduled', data: { type: 'photo', media: [m] } });
  let w = N.nasWork([row(nasPic({ edit }))]);
  assert.deepEqual(w.prepare, [{ postId: 'p1', mediaId: 'm1', file: 'a.jpg', kind: 'image', type: 'photo', edit: E.cleanEdit(edit), editKey: key }]);
  // an unedited picture is handed out exactly as before the editor existed
  assert.deepEqual(N.nasWork([row(nasPic())]).prepare, [{ postId: 'p1', mediaId: 'm1', file: 'a.jpg', kind: 'image', type: 'photo' }]);
  // prepared with these settings: nothing to do. Prepared with other settings (or without): again.
  assert.equal(N.nasWork([row(nasPic({ edit, url: 'u', prepared: true, editKey: key }))]).prepare.length, 0);
  assert.equal(N.nasWork([row(nasPic({ edit, url: 'u', prepared: true, editKey: 'eold' }))]).prepare.length, 1);
  assert.equal(N.nasWork([row(nasPic({ edit, url: 'u', prepared: true }))]).prepare.length, 1);
  assert.equal(N.nasWork([row(nasPic({ url: 'u', prepared: true, editKey: key }))]).prepare.length, 1);   // the edit was reset: the plain copy is made again
  // a failure with these settings is not tried again; after a change it is
  assert.equal(N.nasWork([row(nasPic({ edit, note: 'PREP FAILED: x', editKey: key }))]).prepare.length, 0);
  assert.equal(N.nasWork([row(nasPic({ edit, note: 'PREP FAILED: x', editKey: 'eold' }))]).prepare.length, 1);
  // a NAS job from before the editor gets no edited work (it would make an unedited copy), but still keeps the file in Used
  w = N.nasWork([row(nasPic({ edit }))], { jobVersion: 1 });
  assert.deepEqual([w.prepare.length, w.keepUsed], [0, ['a.jpg']]);
  assert.equal(N.jobVersion({ job: 'social-job 1' }), 1);
  assert.equal(N.jobVersion({ job: 'social-job 2' }), 2);
  assert.equal(N.jobVersion({ job: '' }), 1);
});

test('the report of the NAS job carries the fingerprint; an edited small picture replaces the preview and the first one is remembered', () => {
  const edit = { adj: { contrast: 15 } }, key = E.editKey(edit);
  const p = { id: 'p1', status: 'scheduled', data: { type: 'photo', media: [nasPic({ edit, thumb: 'https://f/first.jpg' })] } };
  const d = N.applyPrepared(p, { mediaId: 'm1', url: 'https://f/p.jpg', width: 1440, height: 1800, editKey: key, thumb: 'https://f/edited.jpg' });
  const m = S.cleanMedia(d.media[0]);
  assert.deepEqual([m.editKey, m.thumb, m.thumb0, S.mediaReady(m)], [key, 'https://f/edited.jpg', 'https://f/first.jpg', true]);
  const bad = N.applyPrepared(p, { mediaId: 'm1', error: 'The picture could not be read.', editKey: key });
  assert.deepEqual([bad.media[0].editKey, bad.media[0].url, bad.media[0].note], [key, '', 'PREP FAILED: The picture could not be read.']);
  // a report without a fingerprint (an unedited copy) clears an old one
  assert.equal(N.applyPrepared({ ...p, data: { type: 'photo', media: [nasPic({ editKey: 'eold' })] } }, { mediaId: 'm1', url: 'https://f/p.jpg' }).media[0].editKey, undefined);
});

test('a post is never sent with an unedited or older picture: it waits until the copy made with the present edits is there', async () => {
  const store = createMemorySocialStore();
  const edit = { ...CROP45, adj: { contrast: 15 } }, key = E.editKey(edit);
  const s = await savePost({ store, input: post([nasPic({ edit })]), intent: 'schedule', now: NOW });
  assert.equal(s.ok, true);
  const due = new Date('2026-12-14T18:00:30Z'), publisher = createMockPublisher();
  // the NAS job reports a copy made WITHOUT the edit (an old job, or a copy from before the edit)
  await store.update(s.post.id, { data: N.applyPrepared(store.posts[0], { mediaId: 'm1', url: 'https://f/unedited.jpg', width: 1440, height: 1920 }) });
  let r = await publishDue({ store, publisher, now: due });
  assert.deepEqual([r.posted.length, r.waiting, r.notReady, store.posts[0].status], [0, 1, 1, 'scheduled']);
  // ...then one made with an older edit
  await store.update(s.post.id, { data: N.applyPrepared(store.posts[0], { mediaId: 'm1', url: 'https://f/older.jpg', editKey: E.editKey({ adj: { contrast: 5 } }) }) });
  r = await publishDue({ store, publisher, now: due });
  assert.deepEqual([r.posted.length, store.posts[0].status], [0, 'scheduled']);
  // ...then the right one
  await store.update(s.post.id, { data: N.applyPrepared(store.posts[0], { mediaId: 'm1', url: 'https://f/edited.jpg', width: 1440, height: 1800, editKey: key }) });
  r = await publishDue({ store, publisher, now: due });
  assert.deepEqual([r.posted.length, store.posts[0].status, store.posts[0].data.media[0].url], [1, 'posted', 'https://f/edited.jpg']);
  // without the right copy it ends as Missed, not as a post
  const store2 = createMemorySocialStore();
  await savePost({ store: store2, input: post([nasPic({ edit, url: 'https://f/unedited.jpg', prepared: true })]), intent: 'schedule', now: NOW });
  const r2 = await publishDue({ store: store2, publisher, now: new Date('2026-12-14T19:30:00Z') });
  assert.deepEqual([r2.posted.length, r2.missed.length, store2.posts[0].status], [0, 1, 'missed']);
});

test('a failed edit of a PC picture blocks scheduling with a plain reason', () => {
  const m = { id: 'u1', kind: 'image', name: 'b.jpg', source: 'upload', url: '', original: 'https://f/b.jpg', edit: { adj: { contrast: 15 } }, note: 'EDIT FAILED: the post-ready picture could not be made with the edits (x).' };
  const problems = S.scheduleProblems(post([m]), NOW);
  assert.ok(problems.some((p) => /could not be saved with its edits/.test(p)));
  assert.equal(S.mediaReady(S.cleanMedia(m)), false);
});

test('saving from an older page keeps a finished copy only when it was made with the same edit', async () => {
  const store = createMemorySocialStore();
  const edit = { adj: { contrast: 15 } }, key = E.editKey(edit);
  const s = await savePost({ store, input: post([nasPic({ edit })]), intent: 'draft', now: NOW });
  await store.update(s.post.id, { data: N.applyPrepared(store.posts[0], { mediaId: 'm1', url: 'https://f/edited.jpg', width: 1440, height: 1800, editKey: key, thumb: 'https://f/edited-thumb.jpg' }) });
  // the page still holds the picture without its copy, same edit: the copy is kept
  let again = await savePost({ store, id: s.post.id, input: post([nasPic({ edit })]), intent: 'draft', now: NOW });
  assert.deepEqual([again.post.data.media[0].url, again.post.data.media[0].editKey, again.post.data.media[0].thumb], ['https://f/edited.jpg', key, 'https://f/edited-thumb.jpg']);
  // the page saves a CHANGED edit: the old copy is not kept, so the NAS job makes a new one
  again = await savePost({ store, id: s.post.id, input: post([nasPic({ edit: { adj: { contrast: 30 } } })]), intent: 'draft', now: NOW });
  assert.deepEqual([again.post.data.media[0].url, again.post.data.media[0].prepared], ['', false]);
  assert.equal(N.nasWork(store.posts).prepare.length, 1);
});

test('crop to the nearest allowed shape: a 3:4 portrait becomes 4:5 and the warning clears', () => {
  const W = 3000, H = 4000;
  assert.match(E.outputSize(null, W, H, 'photo').warning, /taller than Instagram allows/);
  assert.equal(E.shapeCheck(null, W, H, 'photo').refused, true);
  const n = E.nearestAllowedCrop(null, W, H, 'photo');
  assert.deepEqual([n.ratio, n.crop.x, n.crop.w, n.crop.y, n.crop.h], [0.8, 0, 1, 0.03125, 0.9375]);   // centered, full width kept
  const out = E.outputSize({ crop: n.crop }, W, H, 'photo');
  assert.deepEqual([out.width, out.height, out.warning, out.cropW, out.cropH], [1440, 1800, '', 3000, 3750]);
  assert.equal(E.shapeCheck({ crop: n.crop }, W, H, 'photo').ok, true);
  assert.equal(E.nearestAllowedCrop({ crop: n.crop }, W, H, 'photo'), null);                          // already allowed: nothing to do
  // too wide becomes 1.91:1; a Story becomes 9:16
  assert.equal(E.nearestAllowedCrop(null, 4000, 1000, 'photo').ratio, 1.91);
  const st = E.nearestAllowedCrop(null, W, H, 'story');
  assert.equal(st.ratio, 9 / 16);
  assert.equal(E.outputSize({ crop: st.crop }, W, H, 'story').warning, '');
  // every preset fits inside the picture, also when it is straightened
  for (const a of E.ASPECTS.filter((x) => x.ratio)) for (const deg of [0, 7.5, -15]) assert.equal(E.cropValid(E.maxCrop(a.ratio, W, H, deg), W, H, deg), true, a.id + ' at ' + deg);
  // a frame pushed outside comes back inside
  const fixed = E.fitCrop({ x: 0.6, y: 0.6, w: 0.7, h: 0.7 }, W, H, 5);
  assert.equal(E.cropValid(fixed, W, H, 5), true);
});

test('turn, flip and crop move the right pixels; four turns and two flips give the picture back', () => {
  const w = 6, h = 4, src = picture(w, h);
  const plain = E.geometry(src, w, h, 4, null);
  assert.deepEqual([plain.width, plain.height, plain.same], [w, h, true]);
  const right = E.geometry(src, w, h, 4, { rot: 1 });
  assert.deepEqual([right.width, right.height], [h, w]);
  assert.deepEqual(px(right.data, h, h - 1, 0), px(src, w, 0, 0));        // the top left corner is now top right
  assert.deepEqual(px(right.data, h, 0, 0), px(src, w, 0, h - 1));        // the bottom left corner is now top left
  const fh = E.geometry(src, w, h, 4, { flipH: true });
  assert.deepEqual(px(fh.data, w, 0, 0), px(src, w, w - 1, 0));
  const fv = E.geometry(src, w, h, 4, { flipV: true });
  assert.deepEqual(px(fv.data, w, 0, 0), px(src, w, 0, h - 1));
  const crop = E.geometry(src, w, h, 4, { crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } });
  assert.deepEqual([crop.width, crop.height, px(crop.data, 3, 0, 0), px(crop.data, 3, 2, 1)], [3, 2, px(src, w, 3, 1), px(src, w, 5, 2)]);
  // 3 bytes a pixel in (as the NAS job reads a file) gives the same picture
  const rgb = new Uint8Array(w * h * 3); for (let i = 0; i < w * h; i++) { rgb[i * 3] = src[i * 4]; rgb[i * 3 + 1] = src[i * 4 + 1]; rgb[i * 3 + 2] = src[i * 4 + 2]; }
  assert.deepEqual([...E.geometry(rgb, w, h, 3, { rot: 1, flipH: true }).data], [...E.geometry(src, w, h, 4, { rot: 1, flipH: true }).data]);
  // the Turn and Flip buttons keep the same part of the picture in the frame
  let e = { crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 }, flipH: true };
  const first = E.geometry(src, w, h, 4, e);
  for (let i = 0; i < 4; i++) e = E.turned(e, 1);
  assert.deepEqual([...E.geometry(src, w, h, 4, e).data], [...first.data]);
  e = E.flipped(E.flipped(E.turned(E.turned(e, 1), -1), 'v'), 'v');
  assert.deepEqual([...E.geometry(src, w, h, 4, e).data], [...first.data]);
  const turnedOnce = E.geometry(src, w, h, 4, E.turned({ crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } }, 1));
  assert.deepEqual([turnedOnce.width, turnedOnce.height, px(turnedOnce.data, 2, 1, 0)], [2, 3, px(src, w, 3, 1)]);   // the crop's top left pixel is now its top right
  // straightening keeps the size of the crop and stays inside the picture
  const st = E.geometry(picture(60, 40), 60, 40, 4, { straighten: 10 });
  assert.ok(st.width < 60 && st.height < 40 && st.width > 30);
});

test('resize and the light and colour engine: steady, repeatable, and each tool does what its name says', () => {
  const flat = new Uint8ClampedArray(40 * 30 * 4).fill(120); for (let i = 3; i < flat.length; i += 4) flat[i] = 255;
  const small = E.resize(flat, 40, 30, 13, 9);
  assert.equal(small.length, 13 * 9 * 4);
  assert.ok(small.every((v, i) => (i % 4 === 3 ? v === 255 : v === 120)));          // a plain grey picture stays the same grey at any size
  const src = picture(48, 36);
  assert.deepEqual([...E.renderPixels(new Uint8ClampedArray(src), 48, 36, null)], [...src]);     // no edit: not one pixel changes
  const run = (edit, opts) => E.renderPixels(new Uint8ClampedArray(src), 48, 36, edit, opts);
  const mean = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; };
  const all = { adj: { exposure: 20, brightness: -10, contrast: 25, highlights: -30, shadows: 30, whites: 10, blacks: -10, saturation: 15, vibrance: 20, temperature: 12, tint: -8, hue: 5, sharpen: 40, clarity: 30, noise: 30, vignette: -40, grain: 30 }, look: 'film', lookStrength: 70 };
  assert.deepEqual([...run(all)], [...run(all)]);                                       // the same settings give the same pixels every time (grain included)
  assert.ok(mean(run({ adj: { exposure: 40 } })) > mean(src) + 10);
  assert.ok(mean(run({ adj: { exposure: -40 } })) < mean(src) - 10);
  assert.ok(mean(run({ adj: { brightness: 40 } })) > mean(src));
  const bw = run({ bw: true });
  assert.ok(bw.every((v, i) => i % 4 === 3 || Math.abs(v - bw[i - (i % 4)]) <= 1));     // black and white: the three colours are equal
  const sep = run({ look: 'sepia' });
  assert.ok(sep[0] > sep[2]);                                                          // sepia is warm: more red than blue
  const warm = run({ adj: { temperature: 60 } }), cool = run({ adj: { temperature: -60 } });
  const chan = (d, c) => { let s = 0; for (let i = c; i < d.length; i += 4) s += d[i]; return s; };
  assert.ok(chan(warm, 0) > chan(cool, 0) && chan(warm, 2) < chan(cool, 2));
  const dark = run({ adj: { vignette: -80 } }), light = run({ adj: { vignette: 80 } });
  assert.deepEqual(px(dark, 48, 24, 18), px(src, 48, 24, 18));                         // the middle is untouched by a vignette
  assert.ok(dark[0] < src[0] || src[0] === 0);
  assert.ok(light[1] >= src[1]);
  // the tone curve never runs backwards and stays between black and white
  const p = E.effective(all); let last = -1;
  for (let i = 0; i <= 255; i++) { const v = E.toneCurve(i / 255, p); assert.ok(v >= last - 1e-9 && v >= 0 && v <= 1); last = v; }
  // a look is the sliders it stands for, scaled by its strength
  assert.equal(E.effective({ look: 'warm', lookStrength: 50 }).temperature, 0.175);
  assert.equal(E.effective({ look: 'warm', lookStrength: 50, adj: { temperature: 10 } }).temperature, 0.275);
  assert.equal(E.effective({ look: 'bw', lookStrength: 40 }).bw, 0.4);
  // auto enhance: a dark, flat picture gets brighter and more contrast; the answer is plain slider values
  const dim = new Uint8ClampedArray(src); for (let i = 0; i < dim.length; i += 4) { dim[i] = 40 + dim[i] / 5; dim[i + 1] = 40 + dim[i + 1] / 5; dim[i + 2] = 40 + dim[i + 2] / 5; }
  const a = E.autoEnhance(dim, 48, 36);
  assert.ok(a.exposure > 0 && a.contrast > 0 && a.blacks < 0);
  assert.ok(Object.keys(a).every((k) => E.SLIDERS[k] && Number.isInteger(a[k]) && a[k] >= E.SLIDERS[k][0] && a[k] <= E.SLIDERS[k][1]));
});

test('the finished picture has the post size, from the original\'s size even when the engine works on a smaller copy', () => {
  const src = picture(60, 80);                                  // a small copy of a 3000 x 4000 original
  const n = E.nearestAllowedCrop(null, 3000, 4000, 'photo');
  const r = E.renderFromSource(src, 60, 80, 4, { crop: n.crop, adj: { contrast: 10 } }, { origW: 3000, origH: 4000, postType: 'photo' });
  assert.deepEqual([r.width, r.height, r.warning, r.data.length], [1440, 1800, '', 1440 * 1800 * 4]);
  const tiny = E.renderFromSource(picture(40, 30), 40, 30, 4, { adj: { contrast: 10 } }, {});
  assert.deepEqual([tiny.width, tiny.height], [320, 240]);        // under 320 wide is made 320, as before
});

test('a small editing copy and the big original show the very same part of the picture (no shift), also when straightened', () => {
  // the same smooth picture at two sizes: the "original" and an "editing copy" a third of its size
  const make = (w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, u = (x + 0.5) / w, v = (y + 0.5) / h; d[o] = 255 * u; d[o + 1] = 255 * v; d[o + 2] = 127 + 120 * Math.sin(u * 9) * Math.cos(v * 7); d[o + 3] = 255; } return d; };
  const big = make(900, 1200), small = make(300, 400);
  for (const edit of [{ crop: { x: 0.137, y: 0.211, w: 0.613, h: 0.547 } }, { straighten: 4.3 }, { rot: 1, flipH: true, straighten: -7.1, crop: E.maxCrop(0.8, 1200, 900, -7.1) }]) {
    const a = E.renderFromSource(big, 900, 1200, 4, edit, { origW: 900, origH: 1200 }), b = E.renderFromSource(small, 300, 400, 4, edit, { origW: 900, origH: 1200 });
    assert.deepEqual([b.width, b.height], [a.width, a.height]);
    let worst = 0, sum = 0; for (let i = 0; i < a.data.length; i++) { const d = Math.abs(a.data[i] - b.data[i]); sum += d; if (d > worst) worst = d; }
    assert.ok(sum / a.data.length < 0.6 && worst <= 4, `mean ${(sum / a.data.length).toFixed(2)}, worst ${worst} for ${JSON.stringify(edit).slice(0, 60)}`);
  }
});

test('looks: the ready-made set has plain names; saved looks carry sliders and a look but never a crop; "apply to all" keeps each crop', () => {
  assert.equal(E.LOOKS.length, 12);
  assert.equal(new Set(E.LOOKS.map((l) => l.id)).size, 12);
  for (const l of E.LOOKS) { assert.ok(!/best|perfect|amazing|pro\b|premium|sale|deal|free|guarantee|%|\$/i.test(l.name), l.name); for (const k of Object.keys(l.adj)) assert.ok(E.SLIDERS[k], k); }
  const saved = E.cleanSavedLooks([{ name: '  Shop light ', tone: { adj: { exposure: 10 }, look: 'film', lookStrength: 50, crop: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, rot: 1 } }, { name: 'Shop light', tone: {} }, { name: '', tone: {} }]);
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].name, saved[0].tone.adj.exposure, saved[0].tone.look, saved[0].tone.lookStrength, saved[0].tone.crop, saved[0].tone.rot], ['Shop light', 10, 'film', 50, undefined, undefined]);
  const other = { rot: 1, crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, adj: { exposure: -30 }, bw: true };
  const applied = E.withTone(other, saved[0].tone);
  assert.deepEqual([applied.rot, applied.crop, applied.adj.exposure, applied.bw, applied.look, applied.lookStrength], [1, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 10, false, 'film', 50]);
});

test('editing copies: asked for, made once, and removed when the file leaves the folder', () => {
  const listing = { files: [{ name: 'a.jpg', kind: 'image', where: 'social' }, { name: 'b.jpg', kind: 'image', where: 'used' }, { name: 'c.mp4', kind: 'video', where: 'social' }] };
  let plan = N.workCopyPlan({ 'a.jpg': 't', 'gone.jpg': 't', 'c.mp4': 't' }, {}, listing, [], NOW);
  assert.deepEqual([plan.make, Object.keys(plan.want)], [['a.jpg'], ['a.jpg']]);                       // only a picture that is in the folder
  let st = N.applyWorkCopy(plan.want, plan.work, { file: 'a.jpg', url: 'https://f/w.jpg', width: 2000, height: 1500, origW: 5184, origH: 3888 }, NOW);
  assert.deepEqual([Object.keys(st.want), st.work['a.jpg'].url, st.work['a.jpg'].origW], [[], 'https://f/w.jpg', 5184]);
  plan = N.workCopyPlan({ 'a.jpg': 't' }, st.work, listing, [], NOW);
  assert.deepEqual([plan.make, plan.removed], [[], []]);                                                // made already: not made again
  st = N.applyWorkCopy({ 'b.jpg': 't' }, st.work, { file: 'b.jpg', error: 'unreadable' }, NOW);
  assert.equal(st.work['b.jpg'].error, 'unreadable');
  plan = N.workCopyPlan({}, st.work, { files: [] }, [], NOW);
  assert.deepEqual([Object.keys(plan.work), plan.removed], [[], ['https://f/w.jpg']]);                  // the file left the folder: its copy is removed
  // an old copy is kept while an open post uses the file, and removed otherwise
  const oldWork = { 'a.jpg': { url: 'https://f/w.jpg', at: '2026-11-01T00:00:00Z' } };
  assert.equal(N.workCopyPlan({}, oldWork, listing, [{ status: 'draft', data: { media: [nasPic()] } }], NOW).removed.length, 0);
  assert.equal(N.workCopyPlan({}, oldWork, listing, [{ status: 'posted', data: { media: [nasPic()] } }], NOW).removed.length, 1);
});

// ---------- the NAS job with the real picture tool, in a throwaway folder (skipped where the tool is not installed) ----------
let sharp = null; try { sharp = require('sharp'); } catch (e) { sharp = null; }
test('NAS job: an edited photo is made from the original with the settings, and the original stays byte for byte the same', { skip: !sharp && 'the picture tool (sharp) is not installed here' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-edit-'));
  process.env.SOCIAL_DIR = path.join(root, 'Social'); process.env.DATA_DIR = path.join(root, 'data'); process.env.DASHBOARD_URL = 'https://dashboard.test';
  fs.mkdirSync(process.env.SOCIAL_DIR, { recursive: true });
  // a 3:4 portrait stored on its side with a "turn me" mark, as a phone does
  const file = path.join(process.env.SOCIAL_DIR, 'portrait.jpg');
  const raw = Buffer.alloc(400 * 300 * 3); for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) { const o = (y * 400 + x) * 3; raw[o] = x < 200 ? 220 : 30; raw[o + 1] = 90; raw[o + 2] = y < 150 ? 200 : 40; }
  await sharp(raw, { raw: { width: 400, height: 300, channels: 3 } }).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toFile(file);
  const before = fs.readFileSync(file);
  delete require.cache[require.resolve('../lib/social-nas-job')];
  const job = require('../lib/social-nas-job');
  const copy = await job.makeWorkCopy(file, sharp);
  assert.deepEqual([copy.width, copy.height, copy.origW, copy.origH], [300, 400, 300, 400]);          // upright
  const n = E.nearestAllowedCrop(null, 300, 400, 'photo');
  const edit = { crop: n.crop, adj: { contrast: 20, sharpen: 30 }, look: 'warm', lookStrength: 80 };
  const uploads = {}, reports = [];
  const fetchFake = async (url, opts) => {
    if (String(url).startsWith('https://upload.test/')) { uploads[String(url).slice(20)] = Buffer.from(opts.body); return { ok: true, status: 200 }; }
    const b = JSON.parse(opts.body); let out = { ok: true };
    if (b.action === 'nas_upload_url') out = { ok: true, uploadUrl: 'https://upload.test/' + b.purpose + '/' + b.name, publicUrl: 'https://public.test/' + b.purpose + '/' + b.name };
    if (b.action === 'nas_sync') out = { ok: true, prepare: [{ postId: 'p1', mediaId: 'm1', file: 'portrait.jpg', kind: 'image', type: 'photo', edit, editKey: E.editKey(edit) }], keepUsed: ['portrait.jpg'], workCopies: ['portrait.jpg'] };
    if (b.action === 'nas_prepared' || b.action === 'nas_work_done') reports.push(b);
    return { ok: true, status: 200, json: async () => out };
  };
  const r = await job.runRound({ fetchImpl: fetchFake, sharpImpl: sharp, secret: 's', hasFfmpeg: false, tick: false });
  assert.deepEqual([r.workCopies, r.prepared, r.prepFailed, r.problems], [1, 1, 0, []]);
  const done = reports.find((x) => x.action === 'nas_prepared'), wc = reports.find((x) => x.action === 'nas_work_done');
  assert.deepEqual([done.width, done.height, done.warning, done.editKey, !!done.thumb], [320, 400, '', E.editKey(edit), true]);   // 4:5, upright, the warning is gone
  assert.deepEqual([wc.file, wc.width, wc.height, wc.origW, wc.origH], ['portrait.jpg', 300, 400, 300, 400]);
  const made = uploads[Object.keys(uploads).find((k) => k.startsWith('prepared/'))];
  const meta = await sharp(made).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.orientation || 1], ['jpeg', 320, 400, 1]);
  const pixels = await sharp(made).raw().toBuffer();
  assert.ok(pixels[(10 * 320 + 160) * 3] > 150 && pixels[(390 * 320 + 160) * 3] < 100);   // upright: the stored left half (red) is at the top after the phone's turn
  // the original: moved to Used, and exactly the same bytes
  assert.equal(fs.existsSync(file), false);
  assert.ok(before.equals(fs.readFileSync(path.join(process.env.SOCIAL_DIR, 'Used', 'portrait.jpg'))));
  fs.rmSync(root, { recursive: true, force: true });
});
