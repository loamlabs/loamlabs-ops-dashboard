// lib/social.js
// Social tab: PURE rules for scheduled posts (no network, no storage). Instagram first; every post carries a `platform`
// so another platform can be added later without a rebuild.
// Times are stored in UTC and shown / entered in Eastern time (America/New_York).

const PLATFORMS = { instagram: 'Instagram' };
const TYPES = {
    photo: { label: 'Photo', min: 1, max: 1, kinds: ['image'] },
    carousel: { label: 'Carousel', min: 2, max: 20, kinds: ['image', 'video'] },   // Meta: up to 20 images, videos or a mix
    reel: { label: 'Reel', min: 1, max: 1, kinds: ['video'] },
    story: { label: 'Story', min: 1, max: 1, kinds: ['image', 'video'], noCaption: true },   // Meta: a Story takes no caption through the API
};
const STATUSES = ['draft', 'scheduled', 'publishing', 'confirming', 'posted', 'failed', 'missed'];   // confirming = a clock call is checking a post that is mid-way
const EDITABLE = ['draft', 'scheduled', 'failed', 'missed'];
// Instagram's limits, read from Meta's IG User Media reference on Dec 13 2026: caption 2200 characters, 30 hashtags, 20 @mentions; alt text 1000 characters (photos only).
const LIMITS = { captionChars: 2200, hashtags: 30, mentions: 20, altChars: 1000, firstCommentChars: 2200 };
const LATE_MINUTES = 60;          // a post more than this late is never published: it becomes Missed
const STUCK_MINUTES = 10;         // a post left in "publishing" this long was interrupted: it is checked, never blindly sent again
const TZ = 'America/New_York';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const E = require('./social-edit');
const T = require('./social-tags');

/** { chars, hashtags, mentions, tags:[...], names:[...] } of a caption */
function analyzeCaption(text) {
    const t = str(text);
    const tags = t.match(/#[\p{L}\p{N}_]+/gu) || [];
    const names = t.match(/(?<![\w.])@[A-Za-z0-9._]+/g) || [];
    return { chars: [...t].length, hashtags: tags.length, mentions: names.length, tags, names };
}

/**
 * media item as stored: { id, kind: 'image'|'video', name, url, thumb, alt, source: 'upload'|'nas', nasFile, prepared, width, height, bytes, note }
 * A photo edited in the photo editor also has: edit (the settings, see lib/social-edit.js; the original file is never changed),
 * editKey (the fingerprint of the settings the post-ready copy in `url` was made with), original (a PC upload's untouched file),
 * thumb0 (the small picture from before the edit), origW / origH (the original's upright size). An unedited photo has none of them.
 */
function cleanMedia(m) {
    const o = m && typeof m === 'object' ? m : {};
    const kind = o.kind === 'video' ? 'video' : 'image';
    const out = {
        id: str(o.id) || `m${Math.random().toString(36).slice(2, 10)}`, kind, name: str(o.name).slice(0, 200), url: str(o.url).slice(0, 1000), thumb: str(o.thumb).slice(0, 1000),
        alt: str(o.alt).slice(0, LIMITS.altChars), source: o.source === 'nas' ? 'nas' : 'upload', nasFile: str(o.nasFile).slice(0, 400),
        prepared: o.prepared === true, width: Number(o.width) || null, height: Number(o.height) || null, bytes: Number(o.bytes) || null, note: str(o.note).slice(0, 300),
    };
    const edit = kind === 'image' ? E.cleanEdit(o.edit) : null;
    if (edit) out.edit = edit;
    if (str(o.editKey)) out.editKey = str(o.editKey).slice(0, 40);
    if (str(o.original)) out.original = str(o.original).slice(0, 1000);
    if (str(o.thumb0)) out.thumb0 = str(o.thumb0).slice(0, 1000);
    if (Number(o.origW) > 0 && Number(o.origH) > 0) { out.origW = Math.round(Number(o.origW)); out.origH = Math.round(Number(o.origH)); }
    return out;
}
/** can this file go out as it is? It needs a post-ready copy, and that copy must have been made with the photo's present edit settings (never an unedited or older picture). */
function mediaReady(m) {
    return !!(m && m.url) && str(m.editKey) === E.editKey(m.edit);
}

/**
 * Everything Jerry can change in the post window, as one string: two equal strings mean nothing was changed (the window then closes
 * without asking). Things the app fills in by itself (addresses, small pictures, sizes, notes) are left out, so a change that is
 * undone counts as no change.
 * @param {object} w the window's post { date, time, data }
 */
function changeKey(w) {
    const d = (w && w.data) || {}, lines = (v) => str(v).replace(/\r\n?/g, '\n');
    return JSON.stringify([str(w && w.date), str(w && w.time), str(d.type) || 'photo', lines(d.caption), lines(d.firstComment), !!d.alsoFacebook, JSON.stringify(T.cleanRefs(d.tagRefs)),
        Array.isArray(d.collaborators) ? d.collaborators.join(' ') : str(d.collaborators),
        (d.media || []).map((m) => [str(m.id), str(m.alt), E.editKey(m.edit), str(m.note).startsWith('EDIT FAILED')])]);   // in order: a moved picture is a change
}

/** post content as stored in the `data` column; unknown fields are dropped */
function cleanData(d) {
    const o = d && typeof d === 'object' ? d : {};
    return {
        type: TYPES[o.type] ? o.type : 'photo',
        caption: str(o.caption),
        firstComment: str(o.firstComment),
        alsoFacebook: o.alsoFacebook === true,
        tagRefs: T.cleanRefs(o.tagRefs),
        collaborators: (Array.isArray(o.collaborators) ? o.collaborators : str(o.collaborators).split(/[\s,]+/)).map((c) => str(c).replace(/^@/, '').trim()).filter((c) => /^[A-Za-z0-9._]+$/.test(c)).slice(0, 3),
        media: (Array.isArray(o.media) ? o.media : []).map(cleanMedia),
    };
}

/**
 * Problems that stop a post from being SCHEDULED (a Draft may have any of them). Returns [] when it can go out.
 * @param {object} post { platform, scheduled_at, data }  @param {Date} now
 */
function scheduleProblems(post, now) {
    const out = [];
    const d = cleanData(post.data), t = TYPES[d.type];
    if (!PLATFORMS[post.platform || 'instagram']) out.push('Unknown platform.');
    if (d.media.length < t.min) out.push(`${t.label} needs ${t.min === 1 ? 'a file' : `at least ${t.min} files`}.`);
    if (d.media.length > t.max) out.push(`${t.label} takes at most ${t.max} file${t.max === 1 ? '' : 's'}.`);
    const wrong = d.media.filter((m) => !t.kinds.includes(m.kind));
    if (wrong.length) out.push(`${t.label} cannot use ${wrong[0].kind === 'video' ? 'a video' : 'a photo'} (${wrong[0].name || 'file'}).`);
    // a file picked from the NAS folder may still be waiting for its post-ready copy: it can be scheduled, and the clock checks again at posting time
    const removed = (m) => !!m.note && m.note.startsWith('FILE REMOVED');
    if (d.media.some((m) => !m.url && m.source !== 'nas' && !removed(m))) out.push('A file has not finished uploading yet.');
    if (d.media.some(removed)) out.push('A file was deleted after an earlier post went out (see the red note on it). Remove it and add it again.');
    if (d.media.some((m) => m.note && m.note.startsWith('PREP FAILED'))) out.push('A file could not be prepared on the NAS (see the red note on it). Remove it or pick another.');
    if (d.media.some((m) => m.note && m.note.startsWith('EDIT FAILED'))) out.push('A photo could not be saved with its edits (see the red note on it). Open Edit photo and press Done again, or remove it.');
    const c = analyzeCaption(d.caption);
    if (c.chars > LIMITS.captionChars) out.push(`The caption is ${c.chars} characters; the limit is ${LIMITS.captionChars}.`);
    if (c.hashtags > LIMITS.hashtags) out.push(`The caption has ${c.hashtags} hashtags; the limit is ${LIMITS.hashtags}.`);
    if (c.mentions > LIMITS.mentions) out.push(`The caption has ${c.mentions} @mentions; the limit is ${LIMITS.mentions}.`);
    const fc = analyzeCaption(d.firstComment);
    if (fc.chars > LIMITS.firstCommentChars) out.push(`The first comment is ${fc.chars} characters; the limit is ${LIMITS.firstCommentChars}.`);
    if (c.hashtags + fc.hashtags > LIMITS.hashtags) out.push(`Caption and first comment together have ${c.hashtags + fc.hashtags} hashtags; the limit is ${LIMITS.hashtags}.`);
    const at = Date.parse(post.scheduled_at || '');
    if (!Number.isFinite(at)) out.push('Pick a day and a time.');
    else if (at <= now.getTime()) out.push('The time is in the past.');
    return [...new Set(out)];
}

/** 'wait' | 'due' | 'missed' for a scheduled post at `now` */
function dueState(post, now) {
    const at = Date.parse(post.scheduled_at || '');
    if (!Number.isFinite(at)) return 'wait';
    const late = (now.getTime() - at) / 60000;
    if (late < 0) return 'wait';
    return late > LATE_MINUTES ? 'missed' : 'due';
}

// ---------- Eastern time ----------
function easternParts(date) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(date).map((x) => [x.type, x.value]));
    return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: Number(p.minute), weekday: p.weekday, date: `${p.year}-${p.month}-${p.day}`, time: `${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}` };
}
/** Eastern wall time ('YYYY-MM-DD', 'HH:MM' 24-hour) -> ISO string in UTC; null when unreadable */
function easternToIso(dateStr, timeStr) {
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(dateStr)), tm = /^(\d{1,2}):(\d{2})$/.exec(str(timeStr));
    if (!dm || !tm) return null;
    const want = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], +tm[1], +tm[2]);
    let guess = want;
    for (let i = 0; i < 3; i++) {                       // settle on the UTC instant whose Eastern wall time is the one asked for
        const p = easternParts(new Date(guess));
        const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
        if (shown === want) break;
        guess += want - shown;
    }
    return new Date(guess).toISOString();
}
/** "Mon, Dec 14, 6:30 pm" in Eastern time */
function easternLabel(iso) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(t)).replace(' AM', ' am').replace(' PM', ' pm');
}
/** the same Eastern clock time on another Eastern day (used when a post is dragged to another day) */
function moveToDay(iso, dateStr) {
    const t = Date.parse(iso || '');
    return easternToIso(dateStr, Number.isFinite(t) ? easternParts(new Date(t)).time : '12:00');
}

/** one line for the "Posted" email */
function postLine(post) {
    const d = cleanData(post.data);
    const cap = d.caption.replace(/\s+/g, ' ').trim();
    return `${TYPES[d.type].label} on ${PLATFORMS[post.platform || 'instagram'] || post.platform}, ${easternLabel(post.scheduled_at)} Eastern: ${cap ? `"${cap.slice(0, 80)}${cap.length > 80 ? '...' : ''}"` : '(no caption)'}`;
}

module.exports = { PLATFORMS, TYPES, STATUSES, EDITABLE, LIMITS, LATE_MINUTES, STUCK_MINUTES, TZ, changeKey, analyzeCaption, cleanMedia, mediaReady, cleanData, scheduleProblems, dueState, easternParts, easternToIso, easternLabel, moveToDay, postLine };
