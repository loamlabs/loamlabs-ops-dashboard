// lib/component-warm.js
// A background copy of the Component library, fetched shortly after the dashboard opens so the tab does not wait for GitHub when it is clicked.
// READ ONLY (GitHub through /api/components, never Supabase, never a write). Rules that keep it safe:
//  - it is used at most once (take() empties it) and only if it is younger than the idle limit;
//  - drop() empties it AND makes any copy still being fetched worthless (a fetch that started before the drop can no longer be stored);
//  - every load, save, undo, Apply and conflict drops it; every save still sends the version (sha) the page loaded, and the server still refuses a stale one.
const IDLE_LIMIT_MS = 3 * 60 * 1000;
const TABS = ['hubs', 'rims', 'spokes', 'nipples'];

function createWarmCache({ idleLimitMs = IDLE_LIMIT_MS, now = Date.now } = {}) {
    let entry = null; let generation = 0;
    return {
        /** call BEFORE fetching: the token says which generation the fetch belongs to */
        begin() { return generation; },
        /** store a finished background fetch; false (and nothing stored) if anything dropped the cache since begin() */
        put(token, payload) { if (token !== generation) return false; entry = { payload, at: now() }; return true; },
        /** the copy if there is one younger than the idle limit; either way the cache is empty afterwards and in-flight fetches are discarded */
        take() { const e = entry; entry = null; generation++; if (!e || now() - e.at > idleLimitMs) return null; return e.payload; },
        /** after any load, save, undo, Apply or conflict */
        drop() { entry = null; generation++; },
        has() { return !!entry && now() - entry.at <= idleLimitMs; },
    };
}

/** the four library files through the dashboard's own route: { data: {hubs,rims,spokes,nipples}, shas } ; throws a plain Error when any file cannot be read */
async function fetchComponentTabs({ auth, fetchFn = fetch, cb = Date.now() }) {
    const shas = {};
    const one = async (tab) => {
        const r = await fetchFn(`/api/components?tab=${tab}&cb=${cb}`, { headers: { 'x-dashboard-auth': auth } });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(d[tab])) throw new Error(d.error || `Could not load ${tab} (HTTP ${r.status}).`);
        shas[tab] = d.shas && d.shas[tab];
        return d[tab];
    };
    const lists = await Promise.all(TABS.map(one));
    const data = {}; TABS.forEach((t, i) => { data[t] = lists[i]; });
    return { data, shas };
}

module.exports = { createWarmCache, fetchComponentTabs, IDLE_LIMIT_MS, TABS };
