// lib/social-run.js
// Social tab actions, shared by /api/social and the tests (plain CommonJS). Everything outside comes in as a parameter:
// store (lib/social-store.js), publisher ({ name, publish(post), check(post) }), sendEmail(subject, html), now.
//
// Never double-post: a post is CLAIMED (scheduled -> publishing, only if it is still scheduled) before the publisher is called,
// the publisher's ids are stored as soon as they exist, and a post found still "publishing" later is CHECKED with the publisher,
// never sent a second time.

const S = require('./social');
const E = require('./social-edit');
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** create or update a post. intent: 'draft' | 'schedule'. A post that is publishing or posted cannot be edited. */
async function savePost({ store, id, input, intent, now = new Date() }) {
    const row = { platform: S.PLATFORMS[input.platform] ? input.platform : 'instagram', scheduled_at: input.scheduled_at || null, data: S.cleanData(input.data) };
    if (row.scheduled_at && !Number.isFinite(Date.parse(row.scheduled_at))) row.scheduled_at = null;
    if (intent === 'schedule') {
        const problems = S.scheduleProblems(row, now);
        if (problems.length) return { ok: false, error: problems.join(' '), problems };
        row.status = 'scheduled';
    } else row.status = 'draft';
    if (!id) return { ok: true, post: await store.insert({ ...row, result: null }) };
    const old = await store.get(id);
    if (!old) return { ok: false, error: 'This post no longer exists.' };
    if (!S.EDITABLE.includes(old.status)) return { ok: false, error: `A post that is ${old.status} cannot be changed. Duplicate it instead.` };
    // the page may hold an older copy of the post: a post-ready copy the NAS job reported in the meantime is kept
    const before = new Map(S.cleanData(old.data).media.filter((m) => m.source === 'nas').map((m) => [m.id + '|' + m.nasFile, m]));
    // ...but only when that copy was made with the same photo edit settings the page is saving now (an older edit's copy is made again)
    row.data.media = row.data.media.map((m) => {
        const o = m.source === 'nas' ? before.get(m.id + '|' + m.nasFile) : null;
        if (!o || !(o.prepared || o.note) || m.prepared || (o.editKey || '') !== E.editKey(m.edit)) return m;
        const kept = { ...m, url: o.url, prepared: o.prepared, width: o.width, height: o.height, bytes: o.bytes, note: o.note, thumb: m.edit ? (o.thumb || m.thumb) : (m.thumb || o.thumb) };
        if (o.editKey) kept.editKey = o.editKey;
        if (o.thumb0 && !kept.thumb0) kept.thumb0 = o.thumb0;
        return kept;
    });
    // an edited Failed or Missed post starts clean: its old result is kept only as history text
    const post = await store.update(id, { ...row, result: old.status === 'failed' || old.status === 'missed' ? { previous: old.result || null } : old.result }, old.status);
    return post ? { ok: true, post } : { ok: false, error: 'The post changed while you were editing it (it may be going out now). Reload and look again.' };
}

/** drag to another day: same Eastern clock time on the new day */
async function movePost({ store, id, date, now = new Date() }) {
    const old = await store.get(id);
    if (!old) return { ok: false, error: 'This post no longer exists.' };
    if (!S.EDITABLE.includes(old.status)) return { ok: false, error: `A post that is ${old.status} cannot be moved.` };
    const scheduled_at = S.moveToDay(old.scheduled_at, date);
    if (!scheduled_at) return { ok: false, error: 'That is not a day.' };
    if (old.status === 'scheduled' && Date.parse(scheduled_at) <= now.getTime()) return { ok: false, error: 'That time is in the past. Change the time, or save it as a draft first.' };
    const patch = { scheduled_at };
    if (old.status === 'failed' || old.status === 'missed') patch.status = 'draft';   // a moved Failed / Missed post becomes a draft: it goes out only after Schedule is pressed again
    const post = await store.update(id, patch, old.status);
    return post ? { ok: true, post } : { ok: false, error: 'The post changed in the meantime. Reload and look again.' };
}

/**
 * A picture of a post whose stored files were already removed (some days after it went out), made fit to be copied:
 * a NAS picture is prepared again by the NAS job from the original in Used; a picture added from the PC is gone, and says so.
 */
function copyMedia(m, result) {
    const deleted = (u) => !!u && !!result && (!!result.cleaned || (result.removed || []).some((p) => u.endsWith('/' + p)));
    if (!deleted(m.url)) return m;
    // only `url` and `original` are ever removed; a small picture is a file of its own unless it is one of those two
    const removed = [m.url, m.original].filter(deleted), left = (u) => (u && !removed.includes(u) ? u : '');
    const out = { ...m, url: '', width: null, height: null, bytes: null, thumb: left(m.thumb) || left(m.thumb0) };
    delete out.editKey;
    if (!left(out.thumb0)) delete out.thumb0;
    if (m.source === 'nas') return { ...out, prepared: false, note: '' };
    delete out.original; delete out.edit;
    return { ...out, note: 'FILE REMOVED: this file was deleted some days after that post went out. Remove it here and add it again.' };
}

/** a copy as a Draft with no time; media entries are copied as they are (photo edits included), unless their files are gone */
async function duplicatePost({ store, id }) {
    const old = await store.get(id);
    if (!old) return { ok: false, error: 'This post no longer exists.' };
    const data = S.cleanData(old.data);
    data.media = data.media.map((m) => copyMedia(m, old.result));
    return { ok: true, post: await store.insert({ platform: old.platform, status: 'draft', scheduled_at: null, data, result: null }) };
}

async function deletePost({ store, id }) {
    const old = await store.get(id);
    if (!old) return { ok: true };
    if (old.status === 'publishing' || old.status === 'confirming') return { ok: false, error: 'This post is going out right now. Wait a minute and look again.' };
    await store.remove(id);
    return { ok: true, removed: old };
}

/**
 * The clock's step: publish what is due. Called every minute by the NAS job (and by the "Run due posts now" test button).
 * @returns {Promise<{posted:object[], failed:object[], missed:object[], waiting:number, emailed:boolean}>}
 */
async function publishDue({ store, publisher, now = new Date(), sendEmail = null }) {
    const out = { posted: [], failed: [], missed: [], waiting: 0, emailed: false, publisher: publisher.name };
    const rows = await store.dueAndStuck(now.toISOString());
    for (const row of rows) {
        if (row.status === 'confirming') {
            // another clock call is looking at this post right now; one left in this state for long was interrupted and goes back to be looked at again
            if ((now.getTime() - Date.parse(row.updated_at || '')) / 60000 >= S.STUCK_MINUTES) await store.update(row.id, { status: 'publishing' }, 'confirming');
            out.waiting++; continue;
        }
        if (row.status === 'publishing') {
            // either a video the publisher is still waiting for (looked at every minute), or a post interrupted earlier (looked at after a while).
            // Ask the publisher what happened; never send again.
            const startedAt = Date.parse((row.result && row.result.startedAt) || row.updated_at || '');
            const awaiting = !!(row.result && row.result.awaiting && !row.result.publishCalled && !row.result.mediaId);
            if (!awaiting && Number.isFinite(startedAt) && (now.getTime() - startedAt) / 60000 < S.STUCK_MINUTES) { out.waiting++; continue; }
            // only one clock call may look at it at a time (the look may finish the publishing)
            if (!(await store.update(row.id, { status: 'confirming' }, 'publishing'))) { out.waiting++; continue; }
            row.status = 'confirming';
            row.__save = async (r) => { row.result = r; await store.update(row.id, { result: r }, 'confirming'); };
            let verdict;
            try { verdict = await publisher.check(row, now); } catch (e) { verdict = (row.result && row.result.publishCalled) ? { state: 'unknown', error: 'The post may be on Instagram, but it could not be confirmed (' + String(e.message).slice(0, 120) + '). Look at Instagram before scheduling it again.' } : { state: 'unknown', error: String(e.message).slice(0, 200) }; }
            if (verdict.state === 'posted') {
                const p = await store.update(row.id, { status: 'posted', published_at: now.toISOString(), result: { ...row.result, ...verdict.result, awaiting: false, recovered: true } }, 'confirming');
                if (p) out.posted.push(p);
            } else if (verdict.state === 'in_progress') { await store.update(row.id, { status: 'publishing' }, 'confirming'); out.waiting++; }
            else {
                const p = await store.update(row.id, { status: 'failed', result: { ...row.result, error: verdict.error || 'The post was interrupted while going out and could not be confirmed. Check Instagram before trying again.' } }, 'confirming');
                if (p) out.failed.push(p);
            }
            continue;
        }
        const state = S.dueState(row, now);
        if (state === 'wait') continue;
        if (state === 'missed') {
            const notReady = S.cleanData(row.data).media.some((m) => !S.mediaReady(m));
            const p = await store.update(row.id, { status: 'missed', result: { error: notReady ? `A file from the NAS folder had no post-ready copy ${S.LATE_MINUTES} minutes after the posting time (is the NAS job running?), so it was not published.` : `More than ${S.LATE_MINUTES} minutes late (the clock was not running at the time), so it was not published.`, missedAt: now.toISOString() } }, 'scheduled');
            if (p) out.missed.push(p);
            continue;
        }
        // a file that has no post-ready copy yet, or whose copy was made before its present photo edits: the post cannot go out (never an unedited or half-edited picture). It stays Scheduled while it is on time (the NAS job may finish), then becomes Missed like any late post.
        if (S.cleanData(row.data).media.some((m) => !S.mediaReady(m))) { out.waiting++; out.notReady = (out.notReady || 0) + 1; continue; }
        // claim it: only one caller can move it from scheduled to publishing
        const claimed = await store.update(row.id, { status: 'publishing', result: { startedAt: now.toISOString(), publisher: publisher.name } }, 'scheduled');
        if (!claimed) continue;
        let res;
        try {
            // onProgress stores ids (for example the container id) the moment the publisher has them
            res = await publisher.publish(claimed, async (partial) => { claimed.result = { ...claimed.result, ...partial }; await store.update(row.id, { result: claimed.result }, 'publishing'); });
        } catch (e) {
            const r = claimed.result || {};
            if (r.mediaId) res = { ok: true, result: {} };                              // it is published; only a later step broke
            else if (r.publishCalled) res = { ok: false, pending: true };             // the publish call went out and its answer was lost: NOT a failure yet, it is looked up on the platform later, never sent again
            else res = { ok: false, error: String(e && e.message ? e.message : e).slice(0, 300) };
        }
        if (res.ok) {
            const p = await store.update(row.id, { status: 'posted', published_at: now.toISOString(), result: { ...claimed.result, ...res.result, finishedAt: now.toISOString() } }, 'publishing');
            if (p) out.posted.push(p);
        } else if (res.pending) {
            out.waiting++;   // the publisher is still working (for example a video being processed): stays "publishing", checked on a later minute
        } else {
            const p = await store.update(row.id, { status: 'failed', result: { ...claimed.result, error: res.error || 'Unknown problem.' } }, 'publishing');
            if (p) out.failed.push(p);
        }
    }
    if (sendEmail && (out.posted.length || out.failed.length || out.missed.length)) {
        try { await sendEmail(emailSubject(out), emailHtml(out)); out.emailed = true; } catch (e) { out.emailError = String(e.message).slice(0, 120); }
    }
    return out;
}

function emailSubject(out) {
    const bad = out.failed.length + out.missed.length;
    if (bad) return `Social: ${out.failed.length ? `${out.failed.length} FAILED` : ''}${out.failed.length && out.missed.length ? ', ' : ''}${out.missed.length ? `${out.missed.length} MISSED` : ''}${out.posted.length ? `, ${out.posted.length} posted` : ''}`;
    return `Social: posted ${out.posted.length} post${out.posted.length === 1 ? '' : 's'}`;
}
function emailHtml(out) {
    const parts = ['<div style="font-family:sans-serif;color:#222">'];
    const mock = out.publisher === 'mock' ? ' <b>(TEST MODE: nothing was sent to Instagram)</b>' : '';
    for (const p of out.failed) parts.push(`<p style="color:#b00020"><b>FAILED:</b> ${esc(S.postLine(p))}<br>Reason: ${esc((p.result && p.result.error) || 'unknown')}</p>`);
    for (const p of out.missed) parts.push(`<p style="color:#b00020"><b>MISSED:</b> ${esc(S.postLine(p))}<br>${esc((p.result && p.result.error) || '')}</p>`);
    for (const p of out.posted) parts.push(`<p>Posted ${esc(S.postLine(p))}${p.result && p.result.permalink ? ` <a href="${esc(p.result.permalink)}">open</a>` : ''}${p.result && p.result.facebook ? ' (also on the Facebook Page)' : ''}${mock}${((p.result && p.result.warnings) || []).map((w) => `<br><span style="color:#b00020">Note: ${esc(w)}</span>`).join('')}</p>`);
    parts.push('</div>');
    return parts.join('');
}

/**
 * Stage 1 publisher: sends nothing anywhere. A caption containing [fail] fails on purpose, [slow] stays "publishing" (for testing the page).
 */
function createMockPublisher() {
    return {
        name: 'mock',
        async publish(post, onProgress) {
            const cap = String((post.data && post.data.caption) || '');
            await onProgress({ containerId: `mock-container-${post.id}` });
            if (cap.includes('[fail]')) return { ok: false, error: 'Mock failure (the caption contains [fail]).' };
            if (cap.includes('[slow]')) return { ok: false, pending: true };
            return { ok: true, result: { mediaId: `mock-media-${post.id}`, permalink: '' } };
        },
        async check(post) {
            return post.result && post.result.mediaId ? { state: 'posted', result: {} } : { state: 'unknown', error: 'Mock: the post was interrupted and is marked Failed so it is never sent twice.' };
        },
    };
}

module.exports = { savePost, movePost, duplicatePost, deletePost, publishDue, emailSubject, emailHtml, createMockPublisher };
