// lib/social-signal.js
// Three time stamps the dashboard's server functions share in Vercel's built-in Runtime Cache, so the NAS job can ask
// "anything new?" without touching the database:
//   tab     the Social tab was in front of somebody
//   changed something the job has to act on was saved (a post, a wish for an editing copy)
//   job     the NAS job asked (for the "job may be stopped" warning, and to see that the cache works at all)
// The cache is a hint only: it may drop a value at any time. So the job still looks at the database every few minutes, and
// when its own stamp cannot be read back ("blind") it goes back to asking the database every minute, as it did before.

const TTL_SECONDS = 24 * 3600;
const STAMP_EVERY_MS = 4 * 60 * 1000;   // the job's stamp is rewritten this often (cheap, and recent enough for the warning)
const KEYS = { tab: 'tab', changed: 'changed', job: 'job' };

/**
 * `cache` needs get(key) and set(key, value, { ttl }). A cache that fails or forgets never breaks a request.
 * `shared`: is this a cache all server copies see? A memory of one copy only is never read: it would look fine
 * while saved posts went unnoticed.
 */
function createSignal(cache, now = () => Date.now(), shared = () => true) {
    const get = async (k) => { try { return shared() ? Number(await cache.get(k)) || 0 : 0; } catch (e) { return 0; } };
    const set = async (k, v) => { try { await cache.set(k, v, { ttl: TTL_SECONDS }); return true; } catch (e) { return false; } };
    return {
        tabSeen: () => set(KEYS.tab, now()),
        // the one note that must not be lost (a post may be due in a minute): read back, written again if it is not there
        async changed() {
            const t = now();
            for (let tries = 0; tries < 3; tries++) { await set(KEYS.changed, t); if (await get(KEYS.changed) >= t) return true; }
            return false;
        },
        jobAt: () => get(KEYS.job),
        /** what the NAS job asks; no database */
        async peek() {
            const [tabAt, changedAt, jobAt] = await Promise.all([get(KEYS.tab), get(KEYS.changed), get(KEYS.job)]);
            const t = now(), blind = !jobAt;
            if (blind || t - jobAt >= STAMP_EVERY_MS) await set(KEYS.job, t);
            return { ok: true, now: t, tabAt, changedAt, blind };
        },
    };
}

// The library silently falls back to the memory of one server copy when Vercel gives it no cache. These are the two
// places it looks for the real one (@vercel/functions cache/index.js).
function sharedCacheThere() {
    const holder = globalThis[Symbol.for('@vercel/request-context')];
    const request = holder && holder.get ? holder.get() : null;
    return !!(request && request.cache) || !!(process.env.RUNTIME_CACHE_ENDPOINT && process.env.RUNTIME_CACHE_HEADERS);
}

/** the real one, on Vercel. Without a shared cache every answer says "blind" and the job keeps the old rhythm. */
function vercelSignal() {
    const { getCache } = require('@vercel/functions');
    return createSignal(getCache({ namespace: 'loam-social' }), undefined, sharedCacheThere);
}

module.exports = { createSignal, vercelSignal, sharedCacheThere, STAMP_EVERY_MS };
