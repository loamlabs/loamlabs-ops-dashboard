// lib/social-store.js
// Storage for the Social tab: Supabase table `social_posts` (one row per post) and `social_store` (small key -> JSON values:
// caption snippets, later the NAS folder listing and token dates). See SOCIAL_TABLES.sql. Only the server uses them.
// The memory store has the same methods, for tests.

const POSTS = 'social_posts', KV = 'social_store', TAGS = 'social_tags';
const missing = (error) => /does not exist|could not find the table|schema cache/i.test(String(error && error.message));
const fail = (what, error) => new Error(`${what} failed: ${String(error.message).slice(0, 120)}`);

function createSupabaseSocialStore(supabase) {
    const store = {
        missingTable: false,
        /** posts whose scheduled_at is inside [from, to) plus every post without a time (drafts) when includeUnscheduled */
        async list({ from, to, includeUnscheduled = true } = {}) {
            let q = supabase.from(POSTS).select('*').order('scheduled_at', { ascending: true, nullsFirst: false }).limit(2000);
            if (from && to) q = includeUnscheduled ? q.or(`and(scheduled_at.gte.${from},scheduled_at.lt.${to}),scheduled_at.is.null`) : q.gte('scheduled_at', from).lt('scheduled_at', to);
            const { data, error } = await q;
            if (error) { if (missing(error)) { store.missingTable = true; return []; } throw fail('reading posts', error); }
            return data || [];
        },
        /** every post, however many (the database hands out at most 1000 rows at a time): needed before a stored file is removed */
        async listAll() {
            const all = [];
            for (let from = 0; ; from += 1000) {
                const { data, error } = await supabase.from(POSTS).select('*').order('id', { ascending: true }).range(from, from + 999);
                if (error) { if (missing(error)) { store.missingTable = true; return []; } throw fail('reading posts', error); }
                all.push(...(data || []));
                if (!data || data.length < 1000) return all;
            }
        },
        async get(id) {
            const { data, error } = await supabase.from(POSTS).select('*').eq('id', id).maybeSingle();
            if (error) { if (missing(error)) { store.missingTable = true; return null; } throw fail('reading the post', error); }
            return data || null;
        },
        async insert(row) {
            const { data, error } = await supabase.from(POSTS).insert(row).select().single();
            if (error) throw fail('saving the post', error);
            return data;
        },
        /** update; with `onlyIfStatus` the row changes only while it still has that status. Returns the new row, or null when nothing matched. */
        async update(id, patch, onlyIfStatus) {
            let q = supabase.from(POSTS).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
            if (onlyIfStatus) q = q.eq('status', onlyIfStatus);
            const { data, error } = await q.select();
            if (error) throw fail('saving the post', error);
            return data && data[0] ? data[0] : null;
        },
        async remove(id) {
            const { error } = await supabase.from(POSTS).delete().eq('id', id);
            if (error) throw fail('deleting the post', error);
        },
        /** scheduled posts whose time has come, and posts stuck in "publishing" */
        async dueAndStuck(nowIso) {
            const { data, error } = await supabase.from(POSTS).select('*').or(`and(status.eq.scheduled,scheduled_at.lte.${nowIso}),status.eq.publishing,status.eq.confirming`).order('scheduled_at', { ascending: true }).limit(50);
            if (error) { if (missing(error)) { store.missingTable = true; return []; } throw fail('reading due posts', error); }
            return data || [];
        },
        /** the tag book: one small read (a few dozen rows). `tagsMissing` is set when SOCIAL_TAGS_TABLE.sql has not been run. */
        tagsMissing: false,
        async listTags() {
            const { data, error } = await supabase.from(TAGS).select('*').order('times_used', { ascending: false }).limit(500);
            if (error) { if (missing(error)) { store.tagsMissing = true; return []; } throw fail('reading the tag book', error); }
            return data || [];
        },
        async insertTag(row) { const { data, error } = await supabase.from(TAGS).insert(row).select().single(); if (error) throw fail('saving the tag', error); return data; },
        /** many tags at once (an import): one insert per batch of rows, never one call per row */
        async insertTags(rows) { const { data, error } = await supabase.from(TAGS).insert(rows).select('id'); if (error) throw fail('saving the tags', error); return (data || []).length; },
        async removeTagsByBatch(batch) { const { data, error } = await supabase.from(TAGS).delete().eq('imported_batch', batch).eq('imported', true).select('id'); if (error) throw fail('undoing the import', error); return (data || []).length; },
        async updateTag(id, patch) { const { data, error } = await supabase.from(TAGS).update(patch).eq('id', id).select(); if (error) throw fail('saving the tag', error); return data && data[0] ? data[0] : null; },
        async removeTag(id) { const { error } = await supabase.from(TAGS).delete().eq('id', id); if (error) throw fail('deleting the tag', error); },
        async kvGet(key, fallback) {
            const { data, error } = await supabase.from(KV).select('value').eq('key', key).maybeSingle();
            if (error) { if (missing(error)) { store.missingTable = true; return fallback; } throw fail('reading settings', error); }
            return data && data.value !== null && data.value !== undefined ? data.value : fallback;
        },
        async kvSet(key, value) {
            const { error } = await supabase.from(KV).upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
            if (error) throw fail('saving settings', error);
        },
    };
    return store;
}

function createMemorySocialStore(rows = []) {
    const posts = rows.map((r) => ({ ...r })), kv = {}, tags = [];
    let n = 0;
    const copy = (v) => JSON.parse(JSON.stringify(v));
    return {
        missingTable: false, posts,
        async list({ from, to, includeUnscheduled = true } = {}) { return copy(posts.filter((p) => (!from || !to) ? true : (p.scheduled_at ? p.scheduled_at >= from && p.scheduled_at < to : includeUnscheduled))); },
        async listAll() { return copy(posts); },
        async get(id) { const p = posts.find((x) => x.id === id); return p ? copy(p) : null; },
        async insert(row) { const p = { id: `id-${++n}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), result: null, published_at: null, ...copy(row) }; posts.push(p); return copy(p); },
        async update(id, patch, onlyIfStatus) { const p = posts.find((x) => x.id === id); if (!p || (onlyIfStatus && p.status !== onlyIfStatus)) return null; Object.assign(p, copy(patch), { updated_at: new Date().toISOString() }); return copy(p); },
        async remove(id) { const i = posts.findIndex((x) => x.id === id); if (i >= 0) posts.splice(i, 1); },
        async dueAndStuck(nowIso) { return copy(posts.filter((p) => (p.status === 'scheduled' && p.scheduled_at && p.scheduled_at <= nowIso) || p.status === 'publishing' || p.status === 'confirming')); },
        tagsMissing: false, tags,
        async listTags() { return copy(tags).sort((a, b) => (b.times_used || 0) - (a.times_used || 0)); },
        async insertTag(row) { const t = { id: `tag-${++n}`, times_used: 0, last_used: null, created_at: new Date().toISOString(), ...copy(row) }; tags.push(t); return copy(t); },
        async insertTags(rows) { for (const r of rows) tags.push({ id: `tag-${++n}`, times_used: 0, last_used: null, created_at: new Date().toISOString(), ...copy(r) }); return rows.length; },
        async removeTagsByBatch(batch) { let k = 0; for (let i = tags.length - 1; i >= 0; i--) if (tags[i].imported && tags[i].imported_batch === batch) { tags.splice(i, 1); k++; } return k; },
        async updateTag(id, patch) { const t = tags.find((x) => x.id === id); if (!t) return null; Object.assign(t, copy(patch)); return copy(t); },
        async removeTag(id) { const i = tags.findIndex((x) => x.id === id); if (i >= 0) tags.splice(i, 1); },
        async kvGet(key, fallback) { return kv[key] === undefined ? fallback : copy(kv[key]); },
        async kvSet(key, value) { kv[key] = copy(value); },
    };
}

module.exports = { POSTS, KV, createSupabaseSocialStore, createMemorySocialStore };
