// lib/social-meta.js
// The real publisher of the Social tab: Instagram (and, when ticked, the Facebook Page) through Meta's Graph API,
// with "Facebook Login for Business" (host graph.facebook.com). Everything goes through an injected fetch, so tests use a fake Meta.
//
// Tokens: Jerry pastes ONE long-lived user token into Vercel (META_USER_TOKEN). "Connect" reads the Page he manages, the Page token
// (which has no end date) and the Instagram account linked to that Page, and keeps them in the private social_store table.
// No token is ever logged, emailed, or sent to the browser.
//
// Never double-post: the container id is stored the moment it exists, "publishCalled" is stored BEFORE media_publish is called,
// and a post that was interrupted is looked up on Instagram, never published a second time.

const TG = require('./social-tags');
const S = require('./social');
const GRAPH = 'https://graph.facebook.com/v27.0';
const WARN_DAYS = 10;
const GIVE_UP_MINUTES = 30;            // a video Instagram is still processing after this long is marked Failed
const NEEDED_SCOPES = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'];
const OPTIONAL_SCOPES = { pages_manage_posts: 'posting to the Facebook Page', instagram_manage_comments: 'the first comment' };

function makeGraph(fetchImpl) {
    /** one Graph call; returns the JSON, throws a plain-text Error (with .meta = Meta's error object) on failure. The token is never part of the message. */
    return async function graph(method, path, token, params = {}) {
        const url = new URL(path.startsWith('http') ? path : GRAPH + path);
        const body = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) { if (v === undefined || v === null || v === '') continue; (method === 'GET' ? url.searchParams : body).set(k, typeof v === 'string' ? v : JSON.stringify(v)); }
        (method === 'GET' ? url.searchParams : body).set('access_token', token);
        const res = await fetchImpl(url.toString(), method === 'GET' ? { method } : { method, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.error) {
            const e = json.error || {};
            const err = new Error(String(e.error_user_msg || e.message || `Meta answered ${res.status}`).replace(/access_token=[^&\s]+/g, 'access_token=…').slice(0, 300));
            err.meta = { code: e.code, subcode: e.error_subcode, type: e.type };
            throw err;
        }
        return json;
    };
}
const isAuthError = (e) => e && e.meta && (e.meta.code === 190 || e.meta.type === 'OAuthException' && [10, 200, 102].includes(e.meta.code));

/**
 * Connect: from the long-lived user token, find the Page, its token and the linked Instagram account.
 * @returns {Promise<{ok:boolean, error?:string, meta?:object}>} meta is what is stored (it holds the tokens: never send it to the browser)
 */
async function connect({ fetchImpl, userToken, now = new Date() }) {
    if (!userToken) return { ok: false, error: 'META_USER_TOKEN is not set in Vercel yet (or the dashboard was not redeployed after adding it).' };
    const graph = makeGraph(fetchImpl);
    let info = {};
    try { info = (await graph('GET', '/debug_token', userToken, { input_token: userToken })).data || {}; } catch (e) { return { ok: false, error: 'Meta does not accept the token: ' + e.message }; }
    if (info.is_valid === false) return { ok: false, error: 'Meta says the token is not valid (expired or withdrawn). Generate a new one.' };
    const scopes = info.scopes || [];
    const missing = NEEDED_SCOPES.filter((s) => !scopes.includes(s));
    if (missing.length) return { ok: false, error: `The token is missing these permissions: ${missing.join(', ')}. Generate it again with them ticked.` };
    let pages;
    try { pages = (await graph('GET', '/me/accounts', userToken, { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: 50 })).data || []; } catch (e) { return { ok: false, error: 'Could not read your Pages: ' + e.message }; }
    const withIg = pages.filter((p) => p.instagram_business_account && p.access_token);
    if (withIg.length === 0) return { ok: false, error: pages.length ? 'None of your Facebook Pages has an Instagram business account linked. Link Instagram to the Page first (Page settings, Linked accounts).' : 'The token sees no Facebook Page. Tick your Page when Meta asks which Pages the app may use.' };
    if (withIg.length > 1) return { ok: false, error: `The token sees ${withIg.length} Pages with Instagram (${withIg.map((p) => p.name).join(', ')}). Generate it again and tick only the one Page.` };
    const p = withIg[0];
    return { ok: true, meta: {
        pageId: p.id, pageName: p.name, pageToken: p.access_token, userToken,
        igUserId: p.instagram_business_account.id, igUsername: p.instagram_business_account.username || '',
        scopes, canFacebook: scopes.includes('pages_manage_posts'), canComment: scopes.includes('instagram_manage_comments'),
        userTokenExpiresAt: info.expires_at ? new Date(info.expires_at * 1000).toISOString() : null,
        dataAccessExpiresAt: info.data_access_expires_at ? new Date(info.data_access_expires_at * 1000).toISOString() : null,
        connectedAt: now.toISOString(), lastCheckAt: now.toISOString(), lastCheckOk: true, lastCheckError: '', warnedFor: null, live: false,
    } };
}

/** what the page may show about the connection: no tokens */
function publicMeta(meta) {
    if (!meta) return { connected: false, live: false };
    const { pageToken, userToken, ...rest } = meta;
    return { connected: true, ...rest };
}

/**
 * Daily token care. The Page token has no end date, so there is nothing to refresh; what can lapse is Meta's "data access" (about 90 days
 * after the token was made) or the token being withdrawn. Returns { meta (updated), email: null | { subject, html } }.
 */
async function tokenCare({ fetchImpl, meta, now = new Date() }) {
    if (!meta) return { meta, email: null };
    const today = now.toISOString().slice(0, 10);
    if ((meta.lastCheckAt || '').slice(0, 10) === today) return { meta, email: null };
    const graph = makeGraph(fetchImpl);
    const next = { ...meta, lastCheckAt: now.toISOString() };
    let email = null;
    try {
        await graph('GET', `/${meta.igUserId}`, meta.pageToken, { fields: 'id' });
        next.lastCheckOk = true; next.lastCheckError = '';
        try {
            const info = (await graph('GET', '/debug_token', meta.userToken, { input_token: meta.pageToken })).data || {};
            if (info.data_access_expires_at) next.dataAccessExpiresAt = new Date(info.data_access_expires_at * 1000).toISOString();
        } catch (e) { /* the user token may have ended; the Page token still works, the stored date is kept */ }
    } catch (e) {
        next.lastCheckOk = false; next.lastCheckError = e.message;
        if (meta.lastCheckOk !== false) email = { subject: 'Social: the Instagram connection stopped working', html: `<div style="font-family:sans-serif"><p style="color:#b00020"><b>The Instagram connection stopped working.</b> Scheduled posts will fail until it is fixed.</p><p>Meta said: ${esc(e.message)}</p><p>Fix: generate a new token (the Stage 3 walk-through), put it into Vercel as META_USER_TOKEN, redeploy, and press Connect on the Social tab.</p></div>` };
    }
    const lapse = next.dataAccessExpiresAt ? Date.parse(next.dataAccessExpiresAt) : NaN;
    if (!email && Number.isFinite(lapse)) {
        const days = Math.floor((lapse - now.getTime()) / 86400000);
        if (days <= WARN_DAYS && next.warnedFor !== next.dataAccessExpiresAt) {
            next.warnedFor = next.dataAccessExpiresAt;
            email = { subject: `Social: the Instagram login lapses in ${Math.max(0, days)} days`, html: `<div style="font-family:sans-serif"><p><b>Meta's permission for the Social tab lapses on ${esc(S.easternLabel(next.dataAccessExpiresAt))} Eastern.</b> Meta asks for a fresh login about every 90 days; this cannot be renewed automatically.</p><p>Before then: generate a new token (the Stage 3 walk-through, about 3 minutes), put it into Vercel as META_USER_TOKEN, redeploy, and press Connect on the Social tab.</p></div>` };
        }
    }
    return { meta: next, email };
}
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Instagram container parameters for one media item of a post */
function containerParams(type, m, extra = {}) {
    if (type === 'story') return { media_type: 'STORIES', ...(m.kind === 'video' ? { video_url: m.url } : { image_url: m.url }) };
    if (type === 'reel') return { media_type: 'REELS', video_url: m.url, share_to_feed: 'true', ...extra };
    if (m.kind === 'video') return { media_type: 'VIDEO', video_url: m.url, ...extra };
    return { image_url: m.url, ...(m.alt ? { alt_text: m.alt } : {}), ...extra };
}
const collaboratorsOf = (d) => (Array.isArray(d.collaborators) ? d.collaborators : []).map((c) => String(c).replace(/^@/, '').trim()).filter(Boolean).slice(0, 3);

/**
 * @param {object} p { fetchImpl, meta (stored connection), sleep(ms) }
 * @returns publisher { name, publish(post, onProgress), check(post), dryTest(imageUrl) }
 */
function createMetaPublisher({ fetchImpl, meta, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const graph = makeGraph(fetchImpl);
    const ig = meta.igUserId;
    // Instagram calls use the Page token; if Meta refuses it as a login problem before anything was created, the user token is tried once
    const igCall = async (method, path, params, allowFallback) => {
        try { return await graph(method, path, meta.pageToken, params); }
        catch (e) { if (allowFallback && isAuthError(e) && meta.userToken) return graph(method, path, meta.userToken, params); throw e; }
    };
    const statusOf = async (containerId) => (await igCall('GET', `/${containerId}`, { fields: 'status_code,status' }, true));

    async function createContainers(post, onProgress) {
        const d = S.cleanData(post.data), collab = collaboratorsOf(post.data || {});
        const top = { ...(S.TYPES[d.type].noCaption ? {} : { caption: d.caption }), ...(collab.length && d.type !== 'story' ? { collaborators: collab } : {}) };
        if (d.type !== 'carousel') return (await igCall('POST', `/${ig}/media`, containerParams(d.type, d.media[0], top), true)).id;
        const children = [];
        for (const m of d.media) {
            let params = { ...containerParams('carousel', m), is_carousel_item: 'true' };
            let id;
            try { id = (await igCall('POST', `/${ig}/media`, params, true)).id; }
            catch (e) { if (params.alt_text && /alt_text|alt text/i.test(e.message)) { delete params.alt_text; id = (await igCall('POST', `/${ig}/media`, params, true)).id; } else throw e; }   // Meta's page is unclear on alt text inside a carousel
            children.push(id);
            await onProgress({ childIds: [...children] });
        }
        for (const id of children) await waitFinished(id, 8);   // a video inside a carousel must be processed before the carousel is made
        return (await igCall('POST', `/${ig}/media`, { media_type: 'CAROUSEL', children: children.join(','), ...top }, true)).id;
    }
    /** polls a container a few times; returns 'FINISHED' | 'IN_PROGRESS' | throws on ERROR / EXPIRED */
    async function waitFinished(containerId, tries) {
        for (let i = 0; i < tries; i++) {
            const s = await statusOf(containerId);
            if (s.status_code === 'FINISHED' || s.status_code === 'PUBLISHED') return s.status_code;
            if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not process the file (${s.status_code}${s.status ? ': ' + s.status : ''}).`);
            if (i < tries - 1) await sleep(3000);
        }
        return 'IN_PROGRESS';
    }
    async function publishContainer(post, containerId, onProgress) {
        await onProgress({ publishCalled: true });                       // stored BEFORE the call: after this point the post is never published again by this code
        const mediaId = (await igCall('POST', `/${ig}/media_publish`, { creation_id: containerId }, false)).id;
        await onProgress({ mediaId });
        return afterPublish(post, mediaId);
    }
    /** permalink, first comment, Facebook Page: none of these can turn a published post into a failure */
    async function afterPublish(post, mediaId) {
        const d = S.cleanData(post.data), result = { mediaId, warnings: [] };
        try { result.permalink = (await igCall('GET', `/${mediaId}`, { fields: 'permalink' }, true)).permalink || ''; } catch (e) { result.permalink = ''; }
        if (d.firstComment.trim() && d.type !== 'story') {
            try { result.commentId = (await igCall('POST', `/${mediaId}/comments`, { message: d.firstComment }, false)).id; } catch (e) { result.warnings.push('The first comment was not posted: ' + e.message); }
        }
        if (d.alsoFacebook && d.type !== 'story') {
            try { result.facebook = await postToPage(d); } catch (e) { result.warnings.push('Not posted to the Facebook Page: ' + e.message); }
        }
        return { ok: true, result };
    }
    /** the same post on the Facebook Page (Pages API, Page token). Photos and one video; a carousel becomes one post with several photos. */
    async function postToPage(d) {
        const page = meta.pageId, t = meta.pageToken;
        const fbText = TG.facebookText(d.caption, d.tagRefs);   // the Facebook version of the one caption: saved tags become the Page name
        const first = d.media[0];
        if (d.type === 'reel' || first.kind === 'video') return { id: (await graph('POST', `/${page}/videos`, t, { file_url: first.url, description: fbText })).id, kind: 'video' };
        const photos = d.media.filter((m) => m.kind === 'image');
        if (photos.length === 1) return { id: (await graph('POST', `/${page}/photos`, t, { url: photos[0].url, caption: fbText })).post_id || '', kind: 'photo' };
        const ids = [];
        for (const m of photos) ids.push((await graph('POST', `/${page}/photos`, t, { url: m.url, published: 'false' })).id);
        return { id: (await graph('POST', `/${page}/feed`, t, { message: fbText, attached_media: ids.map((id) => ({ media_fbid: id })) })).id, kind: 'photos' };
    }

    return {
        name: 'instagram',
        async publish(post, onProgress) {
            const containerId = await createContainers(post, onProgress);
            await onProgress({ containerId, awaiting: true });
            const state = await waitFinished(containerId, S.cleanData(post.data).media.some((m) => m.kind === 'video') ? 3 : 6);
            if (state === 'IN_PROGRESS') return { ok: false, pending: true };   // a video still being processed: looked at again on the next minute
            return publishContainer(post, containerId, onProgress);
        },
        /** a post found still "publishing": continue or confirm it, never publish twice. state: posted | in_progress | failed */
        async check(post, now = new Date()) {
            const r = post.result || {};
            if (r.mediaId) return { state: 'posted', result: {} };
            if (!r.containerId) return { state: 'failed', error: 'The post was interrupted before Instagram had the file. Nothing was published; schedule it again.' };
            if (r.publishCalled) {
                // the publish call was sent but its answer was lost: look for the post on Instagram instead of sending again
                const startedAt = Date.parse(r.startedAt || '') || 0;
                const recent = (await igCall('GET', `/${ig}/media`, { fields: 'id,timestamp,permalink,caption', limit: 10 }, true)).data || [];
                const cap = S.cleanData(post.data).caption.trim();
                const hit = recent.find((m) => Date.parse(m.timestamp) >= startedAt - 60000 && String(m.caption || '').trim() === cap);
                if (hit) return { state: 'posted', result: { mediaId: hit.id, permalink: hit.permalink || '' } };
                return { state: 'failed', error: 'The publish call was sent but its answer was lost, and the post was not found on Instagram. Look at Instagram before scheduling it again.' };
            }
            const s = await statusOf(r.containerId);
            if (s.status_code === 'PUBLISHED') return { state: 'posted', result: {} };
            if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') return { state: 'failed', error: `Instagram could not process the file (${s.status_code}${s.status ? ': ' + s.status : ''}).` };
            if (s.status_code === 'FINISHED') {
                let saved = { ...r };
                const done = await publishContainer(post, r.containerId, async (partial) => { saved = { ...saved, ...partial }; if (post.__save) await post.__save(saved); });
                return { state: 'posted', result: { ...saved, ...done.result } };
            }
            const started = Date.parse(r.startedAt || '') || now.getTime();
            if ((now.getTime() - started) / 60000 > GIVE_UP_MINUTES) return { state: 'failed', error: `Instagram was still processing the video after ${GIVE_UP_MINUTES} minutes. Nothing was published.` };
            return { state: 'in_progress' };
        },
        /** DRY TEST: creates an unpublished container for one picture and reads the publishing limit. media_publish is NOT called. */
        async dryTest(imageUrl) {
            const out = { account: meta.igUsername, published: false };
            const lim = await igCall('GET', `/${ig}/content_publishing_limit`, { fields: 'quota_usage,config' }, true);
            const q = (lim.data || [])[0] || {};
            out.limit = { used: q.quota_usage ?? null, total: q.config ? q.config.quota_total : null };
            out.containerId = (await igCall('POST', `/${ig}/media`, { image_url: imageUrl, caption: 'dry test, never published' }, true)).id;
            out.containerStatus = await waitFinished(out.containerId, 4);
            return out;
        },
    };
}

module.exports = { GRAPH, NEEDED_SCOPES, OPTIONAL_SCOPES, WARN_DAYS, GIVE_UP_MINUTES, makeGraph, connect, publicMeta, tokenCare, createMetaPublisher, containerParams, collaboratorsOf };
