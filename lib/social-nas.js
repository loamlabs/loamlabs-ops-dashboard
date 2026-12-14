// lib/social-nas.js
// PURE rules for the talk between the dashboard and the NAS job (docker/social). The NAS job:
//   - sends the list of files in the Social folder and its Used subfolder (with a small preview picture each),
//   - gets back its work: which files to prepare for which post, and which files must stay in Used,
//   - reports each prepared file (its public address), and moves any other file it once moved to Used back to Social.
// The dashboard never touches the NAS itself.

const S = require('./social');
const str = (v) => (v === undefined || v === null ? '' : String(v));
const ACTIVE = ['draft', 'scheduled', 'failed', 'missed'];
const CLEAN_AFTER_DAYS = 3;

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
function nasWork(posts) {
    const prepare = [], keep = new Set();
    for (const p of posts || []) {
        const d = S.cleanData(p.data);
        for (const m of d.media) {
            if (m.source !== 'nas' || !m.nasFile) continue;
            keep.add(m.nasFile);
            if (ACTIVE.includes(p.status) && !m.prepared && !m.note.startsWith('PREP FAILED')) prepare.push({ postId: p.id, mediaId: m.id, file: m.nasFile, kind: m.kind, type: d.type });
        }
    }
    return { prepare, keepUsed: [...keep].sort() };
}

/** the post's data after the NAS job reported a prepared file (or a failure). Returns null when the post has no such media any more. */
function applyPrepared(post, report) {
    const d = S.cleanData(post.data);
    const m = d.media.find((x) => x.id === report.mediaId && x.source === 'nas');
    if (!m) return null;
    if (report.error) { m.note = ('PREP FAILED: ' + str(report.error)).slice(0, 300); m.prepared = false; m.url = ''; }
    else {
        m.url = str(report.url).slice(0, 1000); m.prepared = !!m.url;
        m.width = Number(report.width) || null; m.height = Number(report.height) || null; m.bytes = Number(report.bytes) || null;
        m.note = str(report.warning).slice(0, 300);
        if (report.thumb) m.thumb = str(report.thumb).slice(0, 1000);
    }
    return d;
}

/** storage paths (inside the bucket) of the prepared copies of posts that went out more than CLEAN_AFTER_DAYS ago and were not cleaned yet */
function cleanupPlan(posts, now, bucketPublicPrefix) {
    const out = [];
    for (const p of posts || []) {
        if (p.status !== 'posted' || !p.published_at || (p.result && p.result.cleaned)) continue;
        if ((now.getTime() - Date.parse(p.published_at)) / 86400000 < CLEAN_AFTER_DAYS) continue;
        const paths = S.cleanData(p.data).media.map((m) => m.url).filter((u) => u && u.startsWith(bucketPublicPrefix)).map((u) => decodeURIComponent(u.slice(bucketPublicPrefix.length)));
        out.push({ postId: p.id, paths });
    }
    return out;
}

/** files Jerry can pick: in the Social folder, pictures and videos (raw camera files are listed apart, they cannot be used) */
function pickable(listing) {
    const files = (listing && listing.files) || [];
    return { files: files.filter((f) => f.where === 'social' && f.kind !== 'raw'), raw: files.filter((f) => f.where === 'social' && f.kind === 'raw').length, used: files.filter((f) => f.where === 'used').length };
}

/** minutes since the NAS job last reported; null when it never did */
function nasAgeMinutes(listing, now) {
    const t = Date.parse((listing && listing.at) || '');
    return Number.isFinite(t) ? Math.max(0, Math.round((now.getTime() - t) / 60000)) : null;
}

module.exports = { ACTIVE, CLEAN_AFTER_DAYS, cleanListing, nasWork, applyPrepared, cleanupPlan, pickable, nasAgeMinutes };
