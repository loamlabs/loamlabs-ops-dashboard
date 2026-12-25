import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { createSupabaseSocialStore } from '../../lib/social-store';
import { cleanTag, tagProblems, usedTagIds, cleanDefaultHashtags, advanceHashtags } from "../../lib/social-tags";
import { importRows, planImport, chunk, newBatchId } from "../../lib/social-import";
import { savePost, movePost, duplicatePost, deletePost, publishDue, createMockPublisher } from '../../lib/social-run';
import { LIMITS, TYPES, PLATFORMS, LATE_MINUTES } from '../../lib/social';
import { cleanListing, nasWork, applyPrepared, cleanupPlan, cleanedResult, discardPlan, pickable, nasAgeMinutes, listingNeedsSave, ACTIVE, jobVersion, workCopyPlan, askWorkCopies, applyWorkCopy } from '../../lib/social-nas';
import { cleanSavedLooks } from '../../lib/social-edit';
import { asciiName, STORAGE_MAX_BYTES } from '../../lib/social-prep';
import { connect, publicMeta, tokenCare, createMetaPublisher } from '../../lib/social-meta';
import { vercelSignal } from '../../lib/social-signal';
import { dueInfo } from '../../lib/social-rhythm';

export const config = { maxDuration: 60 };   // publishing a post can take several Meta calls

// /api/social   (dashboard password; the clock call "tick" also accepts the cron secret)
//   GET  ?from=ISO&to=ISO      posts in that range plus drafts without a time, the caption snippets, the limits
//   POST { action }            save | move | duplicate | delete | hashtags_save (default hashtags: { on, pinned, pool, slots }) | snippets | looks (saved photo looks) | nas_want (ask for editing copies) | upload_url | discard_uploads (files of a window closed without saving) | tick
//   POST from the NAS job (cron secret): nas_peek (anything new? no database) | tick | nas_check (one read: the posts) |
//        nas_sync (folder list in, work list out) | nas_upload_url | nas_prepared | nas_work_done (an editing copy)
//   POST here (dashboard): the Social tab is in front (no database)
//   POST (dashboard only): meta_connect | meta_dry | meta_live
// The publisher is the MOCK until Instagram is connected AND Jerry switched "live" on. Tokens stay on the server.
const BUCKET = 'social-media';
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;   // Supabase free plan: 50 MB per file
const signal = vercelSignal();
// after one of these the NAS job has something to look at
const CHANGES = ['save', 'move', 'duplicate', 'delete', 'meta_connect', 'meta_live'];
// soonest first, posts without a time last (the order the job's work is done in)
const soonest = (posts) => [...posts].sort((a, b) => String(a.scheduled_at || '9999').localeCompare(String(b.scheduled_at || '9999')));
// A read that failed because the database is still waking up can look like "no posts". The job must never be told that
// no post uses its files: it would move them back.
const NOT_READY = { error: 'The posts could not be read just now. Nothing is moved; the job asks again.' };
const safeName = (n) => String(n || 'file').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || 'file';

export default async function handler(req, res) {
    const auth = (req.headers['x-dashboard-auth'] || req.headers['x-loam-secret'] || '').trim();
    const okDash = auth && auth === process.env.DASHBOARD_PASSWORD?.trim();
    const okCron = auth && auth === process.env.CRON_SECRET?.trim();
    if (!okDash && !okCron) return res.status(401).json({ error: 'Unauthorized' });
    // the two calls that come often: answered from Vercel's cache, the database is not touched
    const asked = req.method === 'POST' ? String((req.body || {}).action || '') : '';
    if (asked === 'here') { if (!okDash) return res.status(403).json({ error: 'Only the dashboard may say this.' }); await signal.tabSeen(); return res.status(200).json({ ok: true }); }
    if (asked === 'nas_peek') return res.status(200).json(await signal.peek());
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'Storage settings are missing on the server.' });
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const store = createSupabaseSocialStore(supabase);
    // read only by the actions that need it
    let meta = null, publisher = createMockPublisher();
    const loadMeta = async () => {
        try { meta = await store.kvGet('meta', null); } catch (e) { meta = null; }
        if (meta && meta.live) publisher = createMetaPublisher({ fetchImpl: fetch, meta });
    };
    const now = new Date();
    try {
        if (req.method === 'GET') {
            if (!okDash) return res.status(403).json({ error: 'Only the dashboard may read posts.' });
            await loadMeta();
            const posts = await store.list({ from: req.query.from, to: req.query.to });
            const snippets = await store.kvGet('snippets', []);
            const tags = await store.listTags();   // the tag book: one small read
            const defaultHashtags = cleanDefaultHashtags(await store.kvGet('default_hashtags', null));   // one small read, like the snippets
            const listing = await store.kvGet('nas_folder', null);
            const pick = pickable(listing);
            // the job's latest sign: its mark in the cache, or the time of the saved folder list, whichever is newer
            const jobAt = await signal.jobAt(), listAge = nasAgeMinutes(listing, now);
            const ageMinutes = jobAt ? Math.min(listAge === null ? Infinity : listAge, Math.max(0, Math.round((now.getTime() - jobAt) / 60000))) : listAge;
            const nas = { seen: !!listing, ageMinutes, files: pick.files, raw: pick.raw, used: pick.used, ffmpeg: !!(listing && listing.ffmpeg), jobVersion: jobVersion(listing), work: await store.kvGet('nas_work', {}) };
            return res.status(200).json({ posts, snippets, tags, defaultHashtags, tagsMissing: store.tagsMissing, looks: cleanSavedLooks(await store.kvGet('looks', [])), nas, meta: publicMeta(meta), tokenInVercel: !!process.env.META_USER_TOKEN, missingTable: store.missingTable, publisher: publisher.name, limits: LIMITS, types: TYPES, platforms: PLATFORMS, lateMinutes: LATE_MINUTES, maxUploadBytes: MAX_UPLOAD_BYTES });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const body = req.body || {};
        const action = String(body.action || '');
        const NAS_ACTIONS = ['tick', 'nas_check', 'nas_sync', 'nas_upload_url', 'nas_prepared', 'nas_work_done'];
        if (!okDash && !NAS_ACTIONS.includes(action)) return res.status(403).json({ error: 'The NAS job may only run the clock and report its files.' });
        if (!NAS_ACTIONS.includes(action)) await store.kvGet('snippets', []);   // finds out whether the tables exist
        if (store.missingTable) return res.status(409).json({ error: 'The storage tables do not exist yet. Run SOCIAL_TABLES.sql once in Supabase (SQL Editor).' });

        let out;
                if (action === 'save') {
            out = await savePost({ store, id: body.id || null, input: body.post || {}, intent: body.intent === 'schedule' ? 'schedule' : 'draft', now });
            // the hashtag rotation moves only when a NEW post is saved for the first time (one small write); reopening or editing a saved post never moves it
            if (!body.id && out && out.ok) { try { await store.kvSet('default_hashtags', advanceHashtags(await store.kvGet('default_hashtags', null))); } catch (e) { /* the post is saved; the rotation stays where it was */ } }
        }
        else if (action === 'move') out = await movePost({ store, id: body.id, date: body.date, now });
        else if (action === 'duplicate') out = await duplicatePost({ store, id: body.id });
        else if (action === 'delete') out = await deletePost({ store, id: body.id });
        else if (action === 'tag_save' || action === 'tag_delete') {
            if (action === 'tag_delete') { await store.removeTag(String(body.id || '')); out = { ok: true }; }
            else {
                const raw = body.tag || {}, t = cleanTag(raw), all = await store.listTags();
                if (store.tagsMissing) return res.status(409).json({ error: 'The tag book table does not exist yet. Run SOCIAL_TAGS_TABLE.sql once in Supabase (SQL Editor).' });
                const probs = tagProblems(t, all, body.id || null);
                if (String(raw.instagram || '').trim().replace(/^@/, '') && !t.instagram) probs.push('The Instagram handle may only have letters, numbers, dots and underscores (30 at most).');
                if (probs.length) return res.status(200).json({ ok: false, error: probs.join(' ') });
                out = { ok: true, tag: body.id ? await store.updateTag(String(body.id), t) : await store.insertTag(t) };
                if (!out.tag) out = { ok: false, error: 'That tag no longer exists.' };
            }
        }
        else if (action === 'hashtags_save') {
            const before = cleanDefaultHashtags(await store.kvGet('default_hashtags', null));
            const setting = cleanDefaultHashtags({ ...(body.hashtags || {}), next: before.next });   // the lists come from the page; where the rotation stands stays with the server
            await store.kvSet('default_hashtags', setting);
            out = { ok: true, defaultHashtags: setting };
        }
        else if (action === 'tag_import' || action === 'tag_import_undo') {
            const needSql = 'The tag book needs two new columns first. Run SOCIAL_TAGS_IMPORT.sql once in Supabase (SQL Editor).';
            try {
                if (action === 'tag_import_undo') {
                    const batch = String(body.batch || '');
                    if (!/^imp-[a-z0-9-]{6,40}$/.test(batch)) return res.status(200).json({ ok: false, error: 'No import batch to undo.' });
                    out = { ok: true, removed: await store.removeTagsByBatch(batch) };
                } else {
                    // the new accounts only: a handle already in the tag book is never touched; saved in a few batches of rows
                    const existing = await store.listTags();
                    if (store.tagsMissing) return res.status(409).json({ error: 'The tag book table does not exist yet. Run SOCIAL_TAGS_TABLE.sql once in Supabase (SQL Editor).' });
                    const plan = planImport((Array.isArray(body.handles) ? body.handles : []).slice(0, 5000).map((h) => ({ handle: String(h) })), existing);
                    const batch = newBatchId(now);
                    let added = 0;
                    for (const part of chunk(importRows(plan.items.map((i) => i.handle), batch))) added += await store.insertTags(part);
                    out = { ok: true, batch, added, skipped: plan.existing + plan.duplicates + plan.bad };
                }
            } catch (e) { if (/imported/i.test(String(e.message))) return res.status(409).json({ error: needSql }); throw e; }
        }
        else if (action === 'snippets') {
            const list = (Array.isArray(body.snippets) ? body.snippets : []).slice(0, 40).map((s) => ({ name: String(s.name || '').slice(0, 60), text: String(s.text || '').slice(0, 2200) })).filter((s) => s.name && s.text);
            await store.kvSet('snippets', list);
            out = { ok: true, snippets: list };
        }
        else if (action === 'looks') {
            // Jerry's own saved photo looks (slider settings under a name; never a crop)
            const list = cleanSavedLooks(body.looks);
            await store.kvSet('looks', list);
            out = { ok: true, looks: list };
        }
        else if (action === 'nas_want') {
            // the photo editor asks for the editing copy of NAS pictures; the NAS job makes them on its next round
            // the editor asks again every few seconds while it waits: only a change is written
            const next = askWorkCopies(await store.kvGet('nas_want', {}), await store.kvGet('nas_work', {}), body.files, body.retry === true, now);
            if (next.wantChanged) await store.kvSet('nas_want', next.want);
            if (next.workChanged) await store.kvSet('nas_work', next.work);
            if (next.wantChanged || next.workChanged) await signal.changed();   // a new wish: the job looks at its next glance
            out = { ok: true, work: next.work };
        }
        else if (action === 'upload_url') {
            // a one-time address the browser sends the file to directly (files never pass through this function)
            const size = Number(body.size) || 0, type = String(body.type || '');
            if (!/^(image|video)\//.test(type)) out = { ok: false, error: 'Only pictures and videos can be added.' };
            else if (size > MAX_UPLOAD_BYTES) out = { ok: false, error: `This file is ${(size / 1048576).toFixed(0)} MB. Files dropped from the PC can be at most 50 MB; put bigger files in the NAS Social folder instead.` };
            else {
                const path = `uploads/${now.toISOString().slice(0, 10)}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${safeName(body.name)}`;
                const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
                if (error) out = { ok: false, error: /not found/i.test(error.message) ? 'The file bucket does not exist yet. Run SOCIAL_TABLES.sql once in Supabase.' : 'Could not prepare the upload: ' + String(error.message).slice(0, 120) };
                else out = { ok: true, uploadUrl: data.signedUrl, publicUrl: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, path };
            }
        }
        else if (action === 'discard_uploads') {
            // the post window was closed without saving: remove what it had uploaded, unless a saved post uses it
            const prefix = supabase.storage.from(BUCKET).getPublicUrl('').data.publicUrl.replace(/\/?$/, '/');
            const paths = discardPlan(await store.listAll(), body.urls, prefix);
            const { error } = paths.length ? await supabase.storage.from(BUCKET).remove(paths) : { error: null };
            out = error ? { ok: false, error: 'Could not remove the unused files: ' + String(error.message).slice(0, 120) } : { ok: true, removed: paths.length };
        }
        else if (action === 'tick') {
            await loadMeta();
            const mail = process.env.RESEND_API_KEY && process.env.REPORT_EMAIL
                ? async (subject, html) => { await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Watcher <system@loamlabsusa.com>', to: process.env.REPORT_EMAIL, subject, html }); }
                : null;
            // once a day: is the Instagram connection still good, and does anything lapse within 10 days?
            if (meta) { try { const care = await tokenCare({ fetchImpl: fetch, meta, now }); if (care.meta !== meta) { await store.kvSet('meta', care.meta); } if (care.email && mail) await mail(care.email.subject, care.email.html); } catch (te) { /* tried again on a later minute */ } }
            const r = await publishDue({ store, publisher, now, sendEmail: mail });
            // post-ready copies are deleted from the file bucket a few days after the post went out (originals stay on the NAS)
            let cleaned = 0, all = null;
            try {
                const prefix = supabase.storage.from(BUCKET).getPublicUrl('').data.publicUrl.replace(/\/?$/, '/');
                all = await store.listAll();
                for (const c of cleanupPlan(all, now, prefix).slice(0, 5)) {
                    if (c.paths.length) { const { error } = await supabase.storage.from(BUCKET).remove(c.paths); if (error) continue; }
                    const p = await store.get(c.postId);
                    if (p) { await store.update(c.postId, { result: cleanedResult(p.result, c, now) }, 'posted'); if (!c.waiting) cleaned++; }
                }
            } catch (ce) { /* cleaning is tried again on a later minute */ }
            out = { ok: true, posted: r.posted.length, failed: r.failed.length, missed: r.missed.length, waiting: r.waiting, notReady: r.notReady || 0, emailed: r.emailed, publisher: r.publisher, cleaned, now: Date.now() };
            // what the job needs to know next, from the same read (left out when the posts could not be read: then it moves nothing)
            if (all && !store.missingTable) Object.assign(out, nasWork(soonest(all), { jobVersion: jobVersion({ job: body.job }) }), dueInfo(all));
        }
        else if (action === 'nas_check') {
            // the quiet job's safety look: one read, nothing written
            const all = await store.listAll();
            if (store.missingTable) return res.status(503).json(NOT_READY);
            out = { ok: true, ...nasWork(soonest(all), { jobVersion: jobVersion({ job: body.job }) }), ...dueInfo(all), now: Date.now() };
        }
        else if (action === 'nas_sync') {
            const listing = cleanListing(body.listing || {}, now);
            const stillAlive = !(await signal.jobAt());   // a time mark in the database only when the cache has none
            if (listingNeedsSave(await store.kvGet('nas_folder', null), listing, { stillAlive })) await store.kvSet('nas_folder', listing);
            const all = soonest(await store.listAll());
            if (store.missingTable) return res.status(503).json(NOT_READY);
            const want0 = await store.kvGet('nas_want', {}), work0 = await store.kvGet('nas_work', {});
            const plan = workCopyPlan(want0, work0, listing, all, now);
            if (JSON.stringify(plan.want) !== JSON.stringify(want0)) await store.kvSet('nas_want', plan.want);   // written only when something changed (this runs every minute)
            if (JSON.stringify(plan.work) !== JSON.stringify(work0)) await store.kvSet('nas_work', plan.work);
            if (plan.removed.length) { try { const prefix = supabase.storage.from(BUCKET).getPublicUrl('').data.publicUrl.replace(/\/?$/, '/'); await supabase.storage.from(BUCKET).remove(plan.removed.filter((u) => u.startsWith(prefix)).map((u) => decodeURIComponent(u.slice(prefix.length)))); } catch (re) { /* an old editing copy that stays is harmless */ } }
            out = { ok: true, ...nasWork(all, { jobVersion: jobVersion(listing) }), workCopies: plan.make, ...dueInfo(all), now: Date.now() };
        }
        else if (action === 'nas_upload_url') {
            const purpose = body.purpose === 'thumb' ? 'thumbs' : body.purpose === 'work' ? 'work' : 'prepared';
            if ((Number(body.size) || 0) > STORAGE_MAX_BYTES) out = { ok: false, error: 'The file is over the 50 MB storage limit.' };
            else {
                const path = `nas/${purpose}/${now.toISOString().slice(0, 10)}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${asciiName(body.name)}`;
                const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
                out = error ? { ok: false, error: 'Could not prepare the upload: ' + String(error.message).slice(0, 120) } : { ok: true, uploadUrl: data.signedUrl, publicUrl: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, path };
            }
        }
        else if (action === 'nas_prepared') {
            const p = await store.get(String(body.postId || ''));
            if (!p || !ACTIVE.includes(p.status)) out = { ok: true, ignored: 'the post is gone or can no longer change' };
            else {
                const data = applyPrepared(p, body);
                if (!data) out = { ok: true, ignored: 'the post no longer uses this file' };
                else out = (await store.update(p.id, { data }, p.status)) ? { ok: true } : { ok: true, ignored: 'the post changed in the meantime; it is prepared again on the next round' };
            }
        }
        else if (action === 'nas_work_done') {
            const next = applyWorkCopy(await store.kvGet('nas_want', {}), await store.kvGet('nas_work', {}), body, now);
            await store.kvSet('nas_want', next.want); await store.kvSet('nas_work', next.work);
            out = { ok: true };
        }
        else if (action === 'meta_connect') {
            const c = await connect({ fetchImpl: fetch, userToken: process.env.META_USER_TOKEN, now });
            if (c.ok) { await store.kvSet('meta', { ...c.meta, live: false }); out = { ok: true, meta: publicMeta(c.meta) }; } else out = c;
        }
        else if (action === 'meta_live') {
            await loadMeta();
            if (!meta) out = { ok: false, error: 'Connect Instagram first.' };
            else { const next = { ...meta, live: body.on === true }; await store.kvSet('meta', next); out = { ok: true, meta: publicMeta(next) }; }
        }
        else if (action === 'meta_dry') {
            await loadMeta();
            // creates an UNPUBLISHED container for one picture and reads the publishing limit. Nothing is published.
            if (!meta) out = { ok: false, error: 'Connect Instagram first.' };
            else {
                const all = await store.list({});
                const pic = all.flatMap((p) => (p.data && p.data.media) || []).reverse().find((m) => m.kind === 'image' && m.url);
                if (!pic) out = { ok: false, error: 'The dry test needs one picture with a public address: make a draft with a JPEG first.' };
                else { try { out = { ok: true, dry: await createMetaPublisher({ fetchImpl: fetch, meta }).dryTest(pic.url), picture: pic.name }; } catch (de) { out = { ok: false, error: 'Meta refused the dry test: ' + de.message }; } }
            }
        }
        else return res.status(400).json({ error: 'Unknown action.' });
        // a scheduled post uses its tags: their counts go up now (not while typing)
        if (action === 'save' && out.ok && body.intent === 'schedule' && out.post) {
            try {
                const d = out.post.data || {}, tags = await store.listTags(), ids = new Set(usedTagIds(tags, d.caption, d.collaborators));
                for (const t of tags.filter((x) => ids.has(x.id))) await store.updateTag(t.id, { times_used: (t.times_used || 0) + 1, last_used: now.toISOString() });
            } catch (e) { /* a counting problem never blocks scheduling */ }
        }
        if (out.ok && CHANGES.includes(action)) await signal.changed();
        return res.status(out.ok ? 200 : 400).json(out);
    } catch (e) {
        return res.status(500).json({ error: 'Social failed: ' + String(e.message).slice(0, 160) });
    }
}
