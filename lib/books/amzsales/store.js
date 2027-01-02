// lib/books/amzsales/store.js  Supabase implementation for the Amazon sales tables (service role; row level security, no public policy). Reads are paged, one request at a time.
const CHUNK = 200, PAGE = 1000;
const missing = (e) => /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(String(e && e.message));
class AmzSalesStoreError extends Error { constructor(m, code) { super(m); this.code = code; } }

function createAmzSalesStore(supabase) {
    const fail = (e, what) => { if (/amazon_payout|books_bank_lines_flag_check|books_vendor_rules_flag_check/i.test(String(e && e.message))) throw new AmzSalesStoreError('This needs the Amazon sales SQL file. Run sql/books_007_amazon_sales.sql once in Supabase (SQL Editor), then try again. Nothing was changed.', 'NEEDS_SQL'); if (missing(e)) throw new AmzSalesStoreError('The Amazon sales tables do not exist yet. Run sql/books_007_amazon_sales.sql once in Supabase (SQL Editor).', 'NO_TABLES'); throw new AmzSalesStoreError(`${what} failed: ${String(e.message).slice(0, 140)}`, 'DB'); };
    const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
    async function all(table, build) { const rows = []; for (let from = 0; ; from += PAGE) { let q = supabase.from(table).select('*').range(from, from + PAGE - 1); if (build) q = build(q); const { data, error } = await q; if (error) fail(error, `reading ${table}`); rows.push(...data); if (data.length < PAGE) break; } return rows; }
    return {
        async fileByHash(h) { const { data, error } = await supabase.from('books_amz_sales_files').select('id').eq('file_hash', h).maybeSingle(); if (error) fail(error, 'reading files'); return data; },
        async listFiles() { return all('books_amz_sales_files', (q) => q.order('period_start')); },
        async insertFile(row) { const { data, error } = await supabase.from('books_amz_sales_files').insert(row).select('id').single(); if (error) fail(error, 'saving the file record'); return data.id; },
        async existingHashes(hashes) { const set = new Set(); for (const c of chunks(hashes, CHUNK)) { const { data, error } = await supabase.from('books_amz_sales_lines').select('line_hash').in('line_hash', c); if (error) fail(error, 'reading lines'); data.forEach((r) => set.add(r.line_hash)); } return set; },
        async insertLines(rows) { for (const c of chunks(rows, CHUNK)) { const { error } = await supabase.from('books_amz_sales_lines').insert(c); if (error) fail(error, 'saving lines'); } },
        async loadLines({ kind, from, to } = {}) { return all('books_amz_sales_lines', (q) => { if (kind) q = q.eq('kind', kind); if (from) q = q.gte('txn_date', from); if (to) q = q.lte('txn_date', to); return q.order('txn_date').order('id'); }); },
        async updateLine(id, f) { const { error } = await supabase.from('books_amz_sales_lines').update(f).eq('id', id); if (error) fail(error, 'saving a cost'); },
        async getSetting(key, dflt = null) { const { data, error } = await supabase.from('books_settings').select('value').eq('key', key).maybeSingle(); if (error) fail(error, 'reading settings'); return data && data.value !== null && data.value !== undefined ? data.value : dflt; },
        async setSetting(key, value) { const { error } = await supabase.from('books_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' }); if (error) fail(error, 'saving a setting'); },
        async getRules() { return all('books_cost_rules', (q) => q.eq('active', true)); },
        async insertRule(row) { const { data, error } = await supabase.from('books_cost_rules').insert(row).select('id').single(); if (error) fail(error, 'saving the rule'); return data; },
        async fallbackMargin() { const v = await this.getSetting('fallback_margin_pct', 30); return Number(v); },
        /** Amazon's own margin setting; when never set it follows the Shopify fallback margin */
        async amzMargin() { const v = await this.getSetting('amz_fallback_margin_pct', null); return v === null || v === '' || Number.isNaN(Number(v)) ? this.fallbackMargin() : Number(v); },
        /** deposits in checking that look like Amazon payouts (money in, account 4924): filed as "Amazon sales payout" or not yet decided */
        async bankDeposits(from, to) { return all('books_bank_lines', (q) => q.gt('amount', 0).gte('posted_date', from).lte('posted_date', to).or('flag.eq.amazon_payout,description.ilike.%amazon%').order('posted_date')); },
        async lastCheckingDate() { const { data, error } = await supabase.from('books_bank_lines').select('posted_date').eq('account_last4', '4924').order('posted_date', { ascending: false }).limit(1); if (error) fail(error, 'reading bank lines'); return data && data[0] ? data[0].posted_date : null; },
        async audit(row) { const { error } = await supabase.from('books_audit').insert({ actor: 'dashboard', ...row }); if (error) fail(error, 'writing the audit row'); },
    };
}
module.exports = { createAmzSalesStore, AmzSalesStoreError };
