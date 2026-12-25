// lib/social-tags.js
// The Social tab's "tag book": saved @ shortcuts. PURE rules (no network, no storage).
// A caption is written once. A picked tag is stored as the plain text `@instagramhandle` in the caption, plus a small reference
// { handle, display, fb } in post data (`tagRefs`) so the Facebook version can say the Page name instead. Tags typed by hand
// (no reference) stay as typed. Nothing is looked up on Instagram or Facebook (Meta has no search-as-you-type for accounts).
const str = (v) => (v === undefined || v === null ? '' : String(v));
const low = (v) => str(v).toLowerCase().trim();
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const MAX_REFS = 40;

/** a tag book entry as saved */
function cleanTag(input) {
    const o = input && typeof input === 'object' ? input : {};
    const aliases = (Array.isArray(o.aliases) ? o.aliases : str(o.aliases).split(/[,\n]/)).map((a) => str(a).trim().slice(0, 40)).filter(Boolean);
    const ig = str(o.instagram).trim().replace(/^@/, '');
    return {
        display: str(o.display).trim().slice(0, 80),
        aliases: [...new Set(aliases)].slice(0, 12),
        instagram: HANDLE.test(ig) ? ig : '',
        facebook_name: str(o.facebook_name).trim().slice(0, 120),
        facebook_page_id: str(o.facebook_page_id).replace(/\D/g, '').slice(0, 30),   // kept for later; tagging another Page by id needs a Meta feature the app does not have yet
        note: str(o.note).trim().slice(0, 300),
    };
}
/** problems that stop a tag from being saved ([] when fine) */
function tagProblems(t, all = [], id = null) {
    const out = [];
    if (!t.display) out.push('Give the name you know it by (for example DT Swiss).');
    if (!t.instagram && !t.facebook_name) out.push('Add an Instagram handle, a Facebook Page name, or both.');
    if (t.display && all.some((x) => x.id !== id && low(x.display) === low(t.display))) out.push(`"${t.display}" is already in the tag book.`);
    return out;
}

/** matches for what was typed after the @: starts-with first, then contains, most used first. Matches display name, aliases and handle. */
function matchTags(tags, query, limit = 8) {
    const q = low(query).replace(/^@/, '');
    const rows = [];
    for (const t of tags || []) {
        const names = [t.display, ...(t.aliases || []), t.instagram].map(low).filter(Boolean);
        let rank = 9;
        if (!q) rank = 1;
        else if (names.some((n) => n.startsWith(q))) rank = 0;
        else if (names.some((n) => n.includes(q))) rank = 1;
        if (rank < 9) rows.push({ t, rank });
    }
    // accounts imported from the Instagram export rank below the ones saved by hand
    rows.sort((a, b) => (a.t.imported ? 1 : 0) - (b.t.imported ? 1 : 0) || a.rank - b.rank || (b.t.times_used || 0) - (a.t.times_used || 0) || low(a.t.display).localeCompare(low(b.t.display)));
    return rows.slice(0, limit).map((r) => r.t);
}
/** the "@word" being typed at the caret: { start, query } or null */
function activeMention(text, caret) {
    const before = str(text).slice(0, caret === undefined ? str(text).length : caret);
    const m = /(?:^|[\s(])@([A-Za-z0-9._ ]{0,30})$/.exec(before);
    if (!m) return null;
    const q = m[1];
    return { start: before.length - q.length - 1, query: q };
}
/** a tag picked: the text with the @word replaced by @handle (or the display name when the person has no Instagram handle yet), and the reference to keep */
function applyTag(text, mention, tag, caret) {
    const t = str(text), end = caret === undefined ? t.length : caret;
    const word = tag.instagram ? `@${tag.instagram}` : tag.display;
    return { text: `${t.slice(0, mention.start)}${word} ${t.slice(end)}`, caret: mention.start + word.length + 1, ref: tag.instagram ? { handle: tag.instagram, display: tag.display, fb: tag.facebook_name || '' } : null };
}
function cleanRefs(refs) {
    const seen = new Set(), out = [];
    for (const r of Array.isArray(refs) ? refs : []) {
        const handle = str(r && r.handle).replace(/^@/, '').trim();
        if (!HANDLE.test(handle) || seen.has(low(handle))) continue;
        seen.add(low(handle));
        out.push({ handle, display: str(r.display).slice(0, 80), fb: str(r.fb).slice(0, 120) });
        if (out.length >= MAX_REFS) break;
    }
    return out;
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** the Instagram caption is the stored text itself (the tag is already @handle) */
const instagramText = (caption) => str(caption);
/** the Facebook Page version: each saved tag becomes the Page name (plain text, no @, because tagging another Page needs a Meta feature we do not have), or the display name when it has none. A hand-typed @name stays as typed. */
function facebookText(caption, refs) {
    let t = str(caption);
    for (const r of cleanRefs(refs)) t = t.replace(new RegExp(`(?<![\\w.])@${esc(r.handle)}(?![A-Za-z0-9._])`, 'gi'), () => r.fb || r.display || r.handle);
    return t;
}
/** how many distinct @tags the post uses (caption @words plus collaborators): Instagram allows 20 @ tags in a caption */
function tagCount(caption, collaborators) {
    const names = new Set((str(caption).match(/(?<![\w.])@[A-Za-z0-9._]+/g) || []).map(low));
    return names.size;
}
const TAG_LIMIT = 20;
const tagWarning = (caption) => (tagCount(caption) > TAG_LIMIT ? `The caption has ${tagCount(caption)} @tags; Instagram allows ${TAG_LIMIT}.` : '');
/** the saved tags a scheduled post used (their counts go up): by @handle in the caption or a collaborator name */
function usedTagIds(tags, caption, collaborators) {
    const inCap = new Set((str(caption).match(/(?<![\w.])@[A-Za-z0-9._]+/g) || []).map((n) => low(n.slice(1))));
    const collab = new Set((collaborators || []).map((c) => low(str(c).replace(/^@/, ''))));
    return (tags || []).filter((t) => t.instagram && (inCap.has(low(t.instagram)) || collab.has(low(t.instagram)))).map((t) => t.id);
}

// ---- the @ popup: opens only while TYPING; a caret move or click never opens it ---------------------------------------------------------------------------
/** after a text change: the mention to offer, or null when none, or when this token was dismissed ('not now') in this post. dismissed = array of token start positions. */
function mentionOnType(text, caret, dismissed) {
    const m = activeMention(text, caret);
    if (!m) return null;
    if ((dismissed || []).includes(m.start)) return null;
    return m;
}
/** after a caret move / click / arrow key: an open popup stays only while the caret is still inside the same @word; it is never opened here */
function mentionAfterCaretMove(text, caret, mention) {
    if (!mention) return null;
    const m = activeMention(text, caret);
    return m && m.start === mention.start ? m : null;
}

// ---- default hashtags -------------------------------------------------------------------------------------------------------------------------------------------
const HASHTAG_LIMIT = 5;   // Instagram caps a post at 5 hashtags (rolled out from December 2025); a warning, not a block
const HASHTAG_RE = /(?<![\w&])#[\p{L}\p{N}_]+/gu;
const MAX_DEFAULT_HASHTAGS = 30;
/** one hashtag as typed -> '#word' (letters, numbers, underscore) or '' */
function cleanHashtag(v) { const w = str(v).trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 60); return w ? '#' + w : ''; }
/** a clean ordered list of hashtags (no duplicates, case ignored) */
function cleanList(raw, skip) {
    const seen = new Set(skip || []), out = [];
    for (const h of Array.isArray(raw) ? raw : []) { const c = cleanHashtag(h); if (c && !seen.has(low(c))) { seen.add(low(c)); out.push(c); } if (out.length >= MAX_DEFAULT_HASHTAGS) break; }
    return out;
}
/** the saved setting: { on, pinned, pool, slots, next }
 *  pinned = always on; slots = how many of the pinned list every post uses (default 2); pool = the long ranked list that rotates; next = where the rotation stands.
 *  An older saved { on, list } becomes the pool. */
function cleanDefaultHashtags(v) {
    const o = v && typeof v === 'object' ? v : {};
    const pinned = cleanList(o.pinned);
    const pool = cleanList(o.pool !== undefined ? o.pool : o.list, pinned.map(low));
    const slots = Number.isInteger(o.slots) ? Math.min(Math.max(o.slots, 0), 10) : 2;
    const next = pool.length && Number.isInteger(o.next) && o.next >= 0 ? o.next % pool.length : 0;
    return { on: o.on !== false, pinned, pool, slots, next };
}
/** the hashtags the next NEW post gets: the pinned ones plus enough pool items to reach 5, round robin from setting.next. { tags, taken } (taken = pool items used, for moving the pointer) */
function nextHashtags(setting) {
    const s = cleanDefaultHashtags(setting);
    if (!s.on) return { tags: [], taken: 0 };
    const pinned = s.pinned.slice(0, s.slots);
    const want = Math.max(0, HASHTAG_LIMIT - pinned.length), taken = Math.min(want, s.pool.length);
    const picks = [];
    for (let i = 0; i < taken; i++) picks.push(s.pool[(s.next + i) % s.pool.length]);
    return { tags: [...pinned, ...picks], taken };
}
/** the setting after a new post took its hashtags: only the pointer moves */
function advanceHashtags(setting) {
    const s = cleanDefaultHashtags(setting), { taken } = nextHashtags(s);
    return { ...s, next: s.pool.length ? (s.next + taken) % s.pool.length : 0 };
}
/** a problem with the lists themselves ('' when fine) */
function hashtagSettingWarning(setting) {
    const s = cleanDefaultHashtags(setting);
    return s.on && Math.min(s.pinned.length, s.slots) > HASHTAG_LIMIT ? 'More than ' + HASHTAG_LIMIT + ' hashtags are always on; Instagram takes only ' + HASHTAG_LIMIT + '.' : '';
}
/** the text a NEW post starts with: a blank line, then the hashtags (empty when the switch is off or there are none) */
function defaultCaption(setting) { const t = nextHashtags(setting).tags; return t.length ? '\n\n' + t.join(' ') : ''; }
/** the suggested list from the SEO 1 research report (Dec 24 2026), ranked; left out: #customwheels (car wheels), #hudsonvalley (off topic). Jerry reviews and saves it himself. */
const SUGGESTED_HASHTAGS = {
    pinned: ['#loamlabs', '#handbuiltwheels'],
    pool: ['#wheelbuilding', '#wheelbuilder', '#bikebuild', '#cycling', '#mtb', '#gravelbike', '#mtblife', '#roadbike', '#gravelcycling', '#mtbwheels', '#carbonwheels', '#industrynine', '#dtswiss', '#hopetech', '#gravelride', '#mountainbike', '#bikemechanic', '#bikecheck', '#roadcycling', '#bikeshop', '#enduromtb', '#yonkers'],
};
/** hashtags in a caption, in order */
const hashtagsIn = (caption) => str(caption).match(HASHTAG_RE) || [];
const hashtagCount = (caption) => hashtagsIn(caption).length;
const hashtagWarning = (caption) => (hashtagCount(caption) > HASHTAG_LIMIT ? `The caption has ${hashtagCount(caption)} hashtags; Instagram now takes only ${HASHTAG_LIMIT}.` : '');
/** the caption with every hashtag after the first `keep` taken out (spaces tidied) */
function keepFirstHashtags(caption, keep = HASHTAG_LIMIT) {
    let n = 0;
    const out = str(caption).replace(HASHTAG_RE, (m) => (++n > keep ? '' : m));
    return out.split('\n').map((l) => l.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
}

module.exports = { mentionOnType, mentionAfterCaretMove, HASHTAG_LIMIT, cleanHashtag, cleanDefaultHashtags, nextHashtags, advanceHashtags, hashtagSettingWarning, SUGGESTED_HASHTAGS, defaultCaption, hashtagsIn, hashtagCount, hashtagWarning, keepFirstHashtags, HANDLE, TAG_LIMIT, cleanTag, tagProblems, matchTags, activeMention, applyTag, cleanRefs, instagramText, facebookText, tagCount, tagWarning, usedTagIds };
