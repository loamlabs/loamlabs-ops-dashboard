// lib/currency-pricing-store.js
// Private storage for Currency Pricing: one small Supabase table (CURRENCY_PRICING_TABLE.sql), key -> JSON value.
// Only the server (service role key) reads or writes it. Vendor costs live here and nowhere else.
//   config : { products: { <productId>: { title, vendor, active, settings, costs: { <variantId>: number }, addedAt } } }
//   rates  : { 'YYYY-MM-DD': { USD, GBP, ... } }   (per 1 EUR, see lib/currency-rates.js)
//   state  : { proposals: { <productId>: {...} }, lowDays: { <productId>: { <variantId>: [dates] } }, flags: {...}, lastCheck, lastEmailDate, batches: [...] }
//   approvals : { links: { <id>: { kind, items, exp } }, used: { <id>: { at, result } }, queue: [...], log: [...] }   (lib/approvals.js: approve-all links, queued approvals, who/when/how)
//   log    : [ { at, productId, variantId, action, old, new, rate, margin... } ]   newest last, capped

const TABLE = 'currency_pricing_store';
const EMPTY = { config: { products: {} }, rates: {}, state: { proposals: {}, lowDays: {}, held: {}, flags: {}, lastCheck: null, lastEmailDate: null, batches: [] }, log: [], approvals: { links: {}, used: {}, queue: [], log: [] }, approvalTest: { items: {} } };
const clone = (v) => JSON.parse(JSON.stringify(v));

/** store on a Supabase client. get(key) -> value (or the empty default); set(key, value). `missingTable` is true when the SQL has not been run yet. */
function createSupabaseStore(supabase) {
    const store = {
        missingTable: false,
        async get(key) {
            const { data, error } = await supabase.from(TABLE).select('value').eq('key', key).maybeSingle();
            if (error) {
                if (/does not exist|could not find the table|schema cache/i.test(String(error.message))) { store.missingTable = true; return clone(EMPTY[key]); }
                throw new Error('storage read failed: ' + String(error.message).slice(0, 120));
            }
            return data && data.value !== null && data.value !== undefined ? data.value : clone(EMPTY[key]);
        },
        async set(key, value) {
            const { error } = await supabase.from(TABLE).upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
            if (error) throw new Error('storage write failed: ' + String(error.message).slice(0, 120));
        },
    };
    return store;
}

/** in-memory store for tests and dry runs */
function createMemoryStore(initial) {
    const data = clone({ ...EMPTY, ...(initial || {}) });
    return { missingTable: false, data, async get(key) { return clone(data[key] === undefined ? EMPTY[key] : data[key]); }, async set(key, value) { data[key] = clone(value); } };
}

module.exports = { TABLE, EMPTY, createSupabaseStore, createMemoryStore };
