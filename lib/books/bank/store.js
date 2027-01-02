// lib/books/bank/store.js  Supabase implementation of the bank store (service role; tables have row level security and no public policy). Reads are paged, one request at a time.
const CHUNK = 200, PAGE = 1000;
const missing = (e) => /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(String(e && e.message));
class BankStoreError extends Error { constructor(m, code) { super(m); this.code = code; } }

function createBankStore(supabase) {
    const fail = (e, what) => { if (/tax_payment_id|books_bank_lines_flag_check|books_vendor_rules_flag_check|books_vendor_rules_direction_check|column .*direction/i.test(String(e && e.message))) throw new BankStoreError('This needs one more SQL file. Run sql/books_005_review_signs.sql once in Supabase (SQL Editor), then try again. Nothing was changed.', 'NEEDS_SQL'); if (missing(e)) throw new BankStoreError('The bank tables do not exist yet. Run sql/books_003_bank.sql once in Supabase (SQL Editor).', 'NO_TABLES'); throw new BankStoreError(`${what} failed: ${String(e.message).slice(0, 140)}`, 'DB'); };
    const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
    async function all(table, build) { const rows = []; for (let from = 0; ; from += PAGE) { let q = supabase.from(table).select('*').range(from, from + PAGE - 1); if (build) q = build(q); const { data, error } = await q; if (error) fail(error, `reading ${table}`); rows.push(...data); if (data.length < PAGE) break; } return rows; }
    return {
        async getAccounts() { const rows = await all('books_accounts'); return Object.fromEntries(rows.map((r) => [r.last4, r])); },
        async listAccounts() { return all('books_accounts', (q) => q.order('id')); },
        async getRules() { return all('books_vendor_rules', (q) => q.eq('active', true)); },
        async listRules() { return all('books_vendor_rules', (q) => q.order('id')); },
        async getCategories() { return all('books_categories', (q) => q.order('sort_order')); },
        async fileByHash(h) { const { data, error } = await supabase.from('books_statement_files').select('id').eq('file_hash', h).maybeSingle(); if (error) fail(error, 'reading files'); return data; },
        async listFiles() { return all('books_statement_files', (q) => q.order('period_end', { ascending: false })); },
        async existingHashes(hashes) { const set = new Set(); for (const c of chunks(hashes, CHUNK)) { const { data, error } = await supabase.from('books_bank_lines').select('dedupe_hash').in('dedupe_hash', c); if (error) fail(error, 'reading lines'); data.forEach((r) => set.add(r.dedupe_hash)); } return set; },
        async insertStatementFile(row) { const { data, error } = await supabase.from('books_statement_files').insert(row).select('id').single(); if (error) fail(error, 'saving the file record'); return data.id; },
        async insertLines(rows) { const out = []; for (const c of chunks(rows, CHUNK)) { const { data, error } = await supabase.from('books_bank_lines').insert(c).select('id,flag'); if (error) fail(error, 'saving lines'); out.push(...data); } return out; },
        async loadLinesByIds(ids) { const out = []; for (const c of chunks(ids, CHUNK)) { const { data, error } = await supabase.from('books_bank_lines').select('*').in('id', c); if (error) fail(error, 'reading lines'); out.push(...data); } return out; },
        async updateRule(id, fields) { const { error } = await supabase.from('books_vendor_rules').update(fields).eq('id', id); if (error) fail(error, 'saving the rule'); },
        async createTaxPayment(row) { const { data, error } = await supabase.from('books_sales_tax_payments').insert(row).select('id').single(); if (error) fail(error, 'saving the tax payment'); return data.id; },
        async deleteTaxPayment(id) { const { error } = await supabase.from('books_sales_tax_payments').delete().eq('id', id); if (error) fail(error, 'removing the tax payment'); },
        async setTaxPaymentPeriod(id, period) { const { error } = await supabase.from('books_sales_tax_payments').update({ period }).eq('id', id); if (error) fail(error, 'saving the period'); },
        async lineHistory(id) { const { data, error } = await supabase.from('books_audit').select('at,action,detail').eq('target', String(id)).in('action', ['edit_bank_line']).order('at', { ascending: false }).limit(30); if (error) fail(error, 'reading history'); return data; },
        async loadLines({ status, unconfirmedOnly, from, to } = {}) { return all('books_bank_lines', (q) => { if (status) q = q.eq('status', status); if (unconfirmedOnly) q = q.in('status', ['auto', 'review']); if (from) q = q.gte('posted_date', from); if (to) q = q.lte('posted_date', to); return q.order('posted_date').order('id'); }); },
        async updateLines(ids, fields) { for (const c of chunks(ids, CHUNK)) { const { error } = await supabase.from('books_bank_lines').update(fields).in('id', c); if (error) fail(error, 'saving lines'); } },
        async insertRule(row) { const { data, error } = await supabase.from('books_vendor_rules').insert(row).select('id').single(); if (error) fail(error, 'saving the rule'); return data; },
        async setRuleActive(id, active) { const { error } = await supabase.from('books_vendor_rules').update({ active }).eq('id', id); if (error) fail(error, 'saving the rule'); },
        async loadPayouts(from, to) { return all('books_payouts', (q) => q.gte('payout_date', from).lte('payout_date', to)); },
        async audit(row) { const { error } = await supabase.from('books_audit').insert({ actor: 'dashboard', ...row }); if (error) fail(error, 'writing the audit row'); },
    };
}
module.exports = { createBankStore, BankStoreError };
