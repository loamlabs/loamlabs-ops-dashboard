// lib/social-nas.js
// PURE rules for the talk between the dashboard and the NAS job (docker/social). The NAS job:
//   - sends the list of files in the Social folder and its Used subfolder (with a small preview picture each),
//   - gets back its work: which files to prepare for which post, and which files must stay in Used,
//   - reports each prepared file (its public address), and moves any other file it once moved to Used back to Social.
// The dashboard never touches the NAS itself.

const S = require('./social');
const E = require('./social-edit');
const { NAS_QUIET_MINUTES } = require('./social-rhythm');
const str = (v) => (v === undefined || v === null ? '' : String(v));
const ACTIVE = ['draft', 'scheduled', 'failed', 'missed'];
const CLEAN_AFTER_DAYS = 3;
const WORK_COPY_DAYS = 14;        // an editing copy no open post uses is removed after this long

/** the folder list as stored: { at, files: [{ name, kind, bytes, mtime, thumb, where: 'social' | 'used' }] } */
function cleanListing(input, now) {
    const files = (Array.isArray(input && input.files) ? input.files : []).slice(0, 3000).map((f) => ({
        name: str(f.name).slice(0, 300), kind: f.kind === 'video' ? 'video' : f.kind === 'raw' ? 'raw' : 'image',
        bytes: Number(f.bytes) || 0, mtime: str(f.mtime).slice(0, 40), thumb: str(f.thumb).slice(0, 1000), where: f.where === 'used' ? 'used' : 'social',
    })).filter((f) => f.name && !/[\\/]/.test(f.name));
    return { at: now.toISOString(), files, ffmpeg: input && input.ffmpeg === true, job: str(input && input.job).slice(0, 80) };
}

/**
 * The NAS job's work, from all posts.
 * prepare: media picked from the NAS folder that has no post-ready copy yet (only on posts that can still go out)
 * keepUsed: every NAS file some post still refers to (it must stay in Used); a file not listed here goes back to Social
 */
function nasWork(posts, { jobVersion = 2 } = {}) {
    const prepare = [], keep = new Set();
    for (const p of posts || []) {
        const d = S.cleanData(p.data);
        for (const m of d.media) {
            if (m.source !== 'nas' || !m.nasFile) continue;
            keep.add(m.nasFile);
            if (!ACTIVE.includes(p.status)) continue;
            // the copy is made (again) when there is none, or when it was made with other photo edit settings than the post has now
            const key = E.editKey(m.edit), stale = (m.editKey || '') !== key;
            if (m.prepared && !stale) continue;
            if (m.note.startsWith('PREP FAILED') && !stale) continue;   // it failed with these very settings: not tried again until something changes
            if (m.edit && jobVersion < 2) continue;                      // a NAS job from before the photo editor would post the picture unedited: it gets no edited work
            const w = { postId: p.id, mediaId: m.id, file: m.nasFile, kind: m.kind, type: d.type };
            if (m.edit) { w.edit = m.edit; w.editKey = key; }
            prepare.push(w);
        }
    }
    return { prepare, keepUsed: [...keep].sort() };
}

/** the post's data after the NAS job reported a prepared file (or a failure). Returns null when the post has no such media any more. */
function applyPrepared(post, report) {
    const d = S.cleanData(post.data);
    const m = d.media.find((x) => x.id === report.mediaId && x.source === 'nas');
    if (!m) return null;
    const key = str(report.editKey).slice(0, 40);   // the settings the NAS job worked with ('' = no edit)
    if (key) m.editKey = key; else delete m.editKey;
    if (report.error) { m.note = ('PREP FAILED: ' + str(report.error)).slice(0, 300); m.prepared = false; m.url = ''; }
    else {
        m.url = str(report.url).slice(0, 1000); m.prepared = !!m.url;
        m.width = Number(report.width) || null; m.height = Number(report.height) || null; m.bytes = Number(report.bytes) || null;
        m.note = str(report.warning).slice(0, 300);
        if (report.thumb) { if (!m.thumb0 && m.thumb) m.thumb0 = m.thumb; m.thumb = str(report.thumb).slice(0, 1000); }
    }
    return d;
}

/**
 * The stored files of posts that went out more than CLEAN_AFTER_DAYS ago: which to remove now.
 * A file that another post still mentions (a duplicate, say) is kept until that post is deleted or is itself due.
 * Returns [{ postId, paths, waiting? }]; `waiting` = the post still has a file that is kept, so it is not finished yet.
 */
function cleanupPlan(posts, now, bucketPublicPrefix) {
    const done = (p) => !!(p.result && p.result.cleaned);
    const due = (p) => p.status === 'posted' && !!p.published_at && !done(p) && (now.getTime() - Date.parse(p.published_at)) / 86400000 >= CLEAN_AFTER_DAYS;
    const held = JSON.stringify((posts || []).filter((p) => !done(p) && !due(p)).map((p) => p.data));
    const out = [];
    for (const p of (posts || []).filter(due)) {
        const urls = [...new Set(S.cleanData(p.data).media.flatMap((m) => [m.url, m.original]).filter((u) => u && u.startsWith(bucketPublicPrefix)))];
        const before = (p.result && p.result.removed) || [];
        const paths = urls.filter((u) => !held.includes(u)).map((u) => decodeURIComponent(u.slice(bucketPublicPrefix.length))).filter((x) => !before.includes(x));
        const waiting = urls.some((u) => held.includes(u));
        if (paths.length || !waiting) out.push(waiting ? { postId: p.id, paths, waiting } : { postId: p.id, paths });
    }
    return out;
}
/** the post's `result` after the files of one entry of the plan were removed */
function cleanedResult(result, entry, now) {
    const out = { ...(result || {}), removed: [...((result && result.removed) || []), ...entry.paths] };
    if (!entry.waiting) out.cleaned = now.toISOString();
    return out;
}

/**
 * The post window was closed without saving: which of the files it uploaded may be removed. Only files made by an upload from the
 * browser (uploads/<day>/<name>, never anything under nas/) and only when no post, of any status, mentions the address.
 */
function discardPlan(posts, urls, bucketPublicPrefix) {
    const used = JSON.stringify(posts || []), out = new Set();
    for (const u of (Array.isArray(urls) ? urls : []).slice(0, 200)) {
        const url = str(u), path = url.startsWith(bucketPublicPrefix) ? url.slice(bucketPublicPrefix.length) : '';
        if (/^uploads\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9._-]+$/.test(path) && !used.includes(url)) out.add(path);
    }
    return [...out];
}

/** the job's version number from its name in the folder list ('social-job 2' -> 2); 1 when unknown */
function jobVersion(listing) { const m = /(\d+)\s*$/.exec(str(listing && listing.job)); return m ? Number(m[1]) : 1; }

/**
 * Editing copies. The photo editor works on a smaller copy of a NAS picture (about 2600 px), which the NAS job makes when asked.
 * want: { file: when asked }   work: { file: { url, width, height, origW, origH, at } or { error, at } }
 * Returns what the job must make now, and both lists without the files that left the folder (and without old copies no open post uses).
 */
function workCopyPlan(want, work, listing, posts, now) {
    const inFolder = new Set(((listing && listing.files) || []).filter((f) => f.kind === 'image').map((f) => f.name));
    const active = new Set();
    for (const p of posts || []) if (ACTIVE.includes(p.status)) for (const m of S.cleanData(p.data).media) if (m.source === 'nas' && m.nasFile) active.add(m.nasFile);
    const outWant = {}, outWork = {}, removed = [];
    for (const [f, v] of Object.entries(work || {})) {
        const age = (now.getTime() - Date.parse((v && v.at) || '')) / 86400000;
        if (inFolder.has(f) && (active.has(f) || !(age > WORK_COPY_DAYS))) outWork[f] = v; else if (v && v.url) removed.push(v.url);
    }
    for (const [f, v] of Object.entries(want || {})) if (inFolder.has(f) && !(outWork[f] && outWork[f].url)) outWant[f] = v;
    return { make: Object.keys(outWant).sort().slice(0, 20), want: outWant, work: outWork, removed };
}
/**
 * The photo editor asks for editing copies (and asks again every few seconds while it waits).
 * `retry` is true only when a picture is being opened: then an earlier failure is forgotten and the job tries again.
 * A repeat ask leaves a failure in place, so the editor gets to see it and the job does not try over and over.
 */
function askWorkCopies(want, work, files, retry, now) {
    const wt = { ...(want || {}) }, w = { ...(work || {}) };
    let wantChanged = false, workChanged = false;
    for (const f of (Array.isArray(files) ? files : []).slice(0, 20).map((x) => str(x).slice(0, 300))) {
        if (!f || /[\\/]/.test(f) || (w[f] && w[f].url)) continue;
        if (w[f]) { if (!retry) continue; delete w[f]; workChanged = true; }
        if (!wt[f]) { wt[f] = now.toISOString(); wantChanged = true; }
    }
    return { want: wt, work: w, wantChanged, workChanged };
}
/** the editing-copy list after the job reported one (or a failure) */
function applyWorkCopy(want, work, report, now) {
    const f = str(report.file).slice(0, 300), w = { ...(work || {}) }, wt = { ...(want || {}) };
    if (!f) return { want: wt, work: w };
    delete wt[f];
    w[f] = report.error ? { error: str(report.error).slice(0, 200), at: now.toISOString() }
        : { url: str(report.url).slice(0, 1000), width: Number(report.width) || 0, height: Number(report.height) || 0, origW: Number(report.origW) || 0, origH: Number(report.origH) || 0, at: now.toISOString() };
    return { want: wt, work: w };
}

/** files Jerry can pick: in the Social folder, pictures and videos (raw camera files are listed apart, they cannot be used) */
function pickable(listing) {
    const files = (listing && listing.files) || [];
    return { files: files.filter((f) => f.where === 'social' && f.kind !== 'raw'), raw: files.filter((f) => f.where === 'social' && f.kind === 'raw').length, used: files.filter((f) => f.where === 'used').length };
}

// The NAS job reports every minute. Saving that every time made the small database store and archive a log file every two
// minutes, all day. So the folder list is saved only when it changed, or as a "still alive" mark every HEARTBEAT_MINUTES.
// Since the quiet rhythm the "still alive" mark normally lives in Vercel's cache (lib/social-signal.js), not in the database:
// it is saved in the database only when that mark is not there (an older NAS job, or a cache that does not work).
const HEARTBEAT_MINUTES = 10;   // keep below NAS_QUIET_MINUTES
/** the same text for the same content, whatever order the keys are in (the database hands them back reordered) */
const sameText = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
function listingNeedsSave(old, next, { stillAlive = true } = {}) {
    if (!old || !old.at) return true;
    const age = (Date.parse(next.at) - Date.parse(old.at)) / 60000;
    if (stillAlive && !(age >= 0 && age < HEARTBEAT_MINUTES)) return true;
    return sameText({ ...old, at: '' }) !== sameText({ ...next, at: '' });
}

/** minutes since the NAS job's report was last saved; null when it never was */
function nasAgeMinutes(listing, now) {
    const t = Date.parse((listing && listing.at) || '');
    return Number.isFinite(t) ? Math.max(0, Math.round((now.getTime() - t) / 60000)) : null;
}

module.exports = { ACTIVE, CLEAN_AFTER_DAYS, WORK_COPY_DAYS, HEARTBEAT_MINUTES, NAS_QUIET_MINUTES, listingNeedsSave, cleanListing, nasWork, applyPrepared, cleanupPlan, cleanedResult, discardPlan, pickable, nasAgeMinutes, jobVersion, workCopyPlan, askWorkCopies, applyWorkCopy };
