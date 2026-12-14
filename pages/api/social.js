import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { createSupabaseSocialStore } from '../../lib/social-store';
import { savePost, movePost, duplicatePost, deletePost, publishDue, createMockPublisher } from '../../lib/social-run';
import { LIMITS, TYPES, PLATFORMS, LATE_MINUTES } from '../../lib/social';
import { cleanListing, nasWork, applyPrepared, cleanupPlan, pickable, nasAgeMinutes, ACTIVE } from '../../lib/social-nas';
import { asciiName, STORAGE_MAX_BYTES } from '../../lib/social-prep';

// /api/social   (dashboard password; the clock call "tick" also accepts the cron secret)
//   GET  ?from=ISO&to=ISO      posts in that range plus drafts without a time, the caption snippets, the limits
//   POST { action }            save | move | duplicate | delete | snippets | upload_url | tick
//   POST from the NAS job (cron secret): tick | nas_sync (folder list in, work list out) | nas_upload_url | nas_prepared
// Stage 1: the publisher is the MOCK. Nothing is sent to Instagram or Facebook from here.
const BUCKET = 'social-media';
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;   // Supabase free plan: 50 MB per file
const safeName = (n) => String(n || 'file').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || 'file';

export default async function handler(req, res) {
    const auth = (req.headers['x-dashboard-auth'] || req.headers['x-loam-secret'] || '').trim();
    const okDash = auth && auth === process.env.DASHBOARD_PASSWORD?.trim();
    const okCron = auth && auth === process.env.CRON_SECRET?.trim();
    if (!okDash && !okCron) return res.status(401).json({ error: 'Unauthorized' });
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'Storage settings are missing on the server.' });
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const store = createSupabaseSocialStore(supabase);
    const publisher = createMockPublisher();
    const now = new Date();
    try {
        if (req.method === 'GET') {
            if (!okDash) return res.status(403).json({ error: 'Only the dashboard may read posts.' });
            const posts = await store.list({ from: req.query.from, to: req.query.to });
            const snippets = await store.kvGet('snippets', []);
            const listing = await store.kvGet('nas_folder', null);
            const pick = pickable(listing);
            const nas = { seen: !!listing, ageMinutes: nasAgeMinutes(listing, now), files: pick.files, raw: pick.raw, used: pick.used, ffmpeg: !!(listing && listing.ffmpeg) };
            return res.status(200).json({ posts, snippets, nas, missingTable: store.missingTable, publisher: publisher.name, limits: LIMITS, types: TYPES, platforms: PLATFORMS, lateMinutes: LATE_MINUTES, maxUploadBytes: MAX_UPLOAD_BYTES });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const body = req.body || {};
        const action = String(body.action || '');
        const NAS_ACTIONS = ['tick', 'nas_sync', 'nas_upload_url', 'nas_prepared'];
        if (!okDash && !NAS_ACTIONS.includes(action)) return res.status(403).json({ error: 'The NAS job may only run the clock and report its files.' });
        await store.kvGet('snippets', []);   // finds out whether the tables exist
        if (store.missingTable) return res.status(409).json({ error: 'The storage tables do not exist yet. Run SOCIAL_TABLES.sql once in Supabase (SQL Editor).' });

        let out;
        if (action === 'save') out = await savePost({ store, id: body.id || null, input: body.post || {}, intent: body.intent === 'schedule' ? 'schedule' : 'draft', now });
        else if (action === 'move') out = await movePost({ store, id: body.id, date: body.date, now });
        else if (action === 'duplicate') out = await duplicatePost({ store, id: body.id });
        else if (action === 'delete') out = await deletePost({ store, id: body.id });
        else if (action === 'snippets') {
            const list = (Array.isArray(body.snippets) ? body.snippets : []).slice(0, 40).map((s) => ({ name: String(s.name || '').slice(0, 60), text: String(s.text || '').slice(0, 2200) })).filter((s) => s.name && s.text);
            await store.kvSet('snippets', list);
            out = { ok: true, snippets: list };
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
        else if (action === 'tick') {
            const mail = process.env.RESEND_API_KEY && process.env.REPORT_EMAIL
                ? async (subject, html) => { await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Watcher <system@loamlabsusa.com>', to: process.env.REPORT_EMAIL, subject, html }); }
                : null;
            const r = await publishDue({ store, publisher, now, sendEmail: mail });
            // post-ready copies are deleted from the file bucket a few days after the post went out (originals stay on the NAS)
            let cleaned = 0;
            try {
                const prefix = supabase.storage.from(BUCKET).getPublicUrl('').data.publicUrl.replace(/\/?$/, '/');
                for (const c of cleanupPlan(await store.list({}), now, prefix).slice(0, 5)) {
                    if (c.paths.length) { const { error } = await supabase.storage.from(BUCKET).remove(c.paths); if (error) continue; }
                    const p = await store.get(c.postId);
                    if (p) { await store.update(c.postId, { result: { ...(p.result || {}), cleaned: now.toISOString() } }, 'posted'); cleaned++; }
                }
            } catch (ce) { /* cleaning is tried again on a later minute */ }
            out = { ok: true, posted: r.posted.length, failed: r.failed.length, missed: r.missed.length, waiting: r.waiting, notReady: r.notReady || 0, emailed: r.emailed, publisher: r.publisher, cleaned };
        }
        else if (action === 'nas_sync') {
            await store.kvSet('nas_folder', cleanListing(body.listing || {}, now));
            out = { ok: true, ...nasWork(await store.list({})) };
        }
        else if (action === 'nas_upload_url') {
            const purpose = body.purpose === 'thumb' ? 'thumbs' : 'prepared';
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
        else return res.status(400).json({ error: 'Unknown action.' });
        return res.status(out.ok ? 200 : 400).json(out);
    } catch (e) {
        return res.status(500).json({ error: 'Social failed: ' + String(e.message).slice(0, 160) });
    }
}
