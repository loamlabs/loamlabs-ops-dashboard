// lib/books/amazon/store.js  Supabase implementation (service role; the tables have row level security and no public policy). Reads are paged, one request at a time.
const CHUNK = 200, PAGE = 1000;
const missing = (e) => /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(String(e && e.message));
class AmazonStoreError extends Error { constructor(m, code) { super(m); this.code = code; } }

function createAmazonStore(supabase) {
    const fail = (e, what) => { if (missing(e)) throw new AmazonStoreError('The Amazon and equipment tables do not exist yet. Run sql/books_006_amazon_equipment.sql once in Supabase (SQL Editor).', 'NO_TABLES'); throw new AmazonStoreError(`${what} failed: ${String(e.message).slice(0, 140)}`, 'DB'); };
    const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
    async function all(table, build) { const rows = []; for (let from = 0; ; from += PAGE) { let q = supabase.from(table).select('*').range(from, from + PAGE - 1); if (build) q = build(q); const { data, error } = await q; if (error) fail(error, `reading ${table}`); rows.push(...data); if (data.length < PAGE) break; } return rows; }
    const one = async (table, col, val) => { const { data, error } = await supabase.from(table).select('*').eq(col, val).maybeSingle(); if (error) fail(error, `reading ${table}`); return data; };
    const upd = async (table, ids, fields, what) => { for (const c of chunks(ids, CHUNK)) { const { error } = await supabase.from(table).update(fields).in('id', c); if (error) fail(error, what); } };
    return {
        async getCategories() { return all('books_categories', (q) => q.order('sort_order')); },
        async orderByNumber(n) { return one('books_amazon_orders', 'order_number', n); },
        async orderByHash(h) { return one('books_amazon_orders', 'file_hash', h); },
        async orderById(id) { return one('books_amazon_orders', 'id', id); },
        async orderByBankLine(id) { return one('books_amazon_orders', 'bank_line_id', id); },
        async insertOrder(row) { const { data, error } = await supabase.from('books_amazon_orders').insert(row).select('*').single(); if (error) fail(error, 'saving the order'); return data; },
        async updateOrder(id, f) { await upd('books_amazon_orders', [id], f, 'saving the order'); },
        async listOrders() { return all('books_amazon_orders', (q) => q.order('order_date', { ascending: false })); },
        async insertItems(rows) { const out = []; for (const c of chunks(rows, CHUNK)) { const { data, error } = await supabase.from('books_amazon_items').insert(c).select('*'); if (error) fail(error, 'saving items'); out.push(...data); } return out.sort((a, b) => a.id - b.id); },
        async loadItems(orderIds) { const out = []; for (const c of chunks(orderIds, CHUNK)) { const { data, error } = await supabase.from('books_amazon_items').select('*').in('order_id', c).order('id'); if (error) fail(error, 'reading items'); out.push(...data); } return out; },
        async loadAllItems() { return all('books_amazon_items', (q) => q.order('id')); },
        async loadItemsByIds(ids) { const out = []; for (const c of chunks(ids, CHUNK)) { const { data, error } = await supabase.from('books_amazon_items').select('*').in('id', c); if (error) fail(error, 'reading items'); out.push(...data); } return out; },
        async updateItems(ids, f) { await upd('books_amazon_items', ids, f, 'saving items'); },
        async insertEquipment(row) { const { data, error } = await supabase.from('books_equipment').insert(row).select('id').single(); if (error) fail(error, 'saving equipment'); return data.id; },
        async updateEquipment(id, f) { await upd('books_equipment', [id], f, 'saving equipment'); },
        async deleteEquipment(id) { const { error } = await supabase.from('books_equipment').delete().eq('id', id); if (error) fail(error, 'removing equipment'); },
        async equipmentById(id) { return one('books_equipment', 'id', id); },
        async listEquipment() { return all('books_equipment', (q) => q.order('purchase_date')); },
        async setEquipmentPaidBy(orderId, paidBy) { const { error } = await supabase.from('books_equipment').update({ paid_by: paidBy }).eq('order_id', orderId); if (error) fail(error, 'saving equipment'); },
        async setEquipmentBankLine(orderId, id) { const { error } = await supabase.from('books_equipment').update({ bank_line_id: id }).eq('order_id', orderId); if (error) fail(error, 'saving equipment'); },
        async linkedBankLineIds() { const a = await all('books_amazon_orders', (q) => q.not('bank_line_id', 'is', null)); const b = await all('books_equipment', (q) => q.not('bank_line_id', 'is', null)); return new Set([...a, ...b].map((r) => r.bank_line_id)); },
        async findBankMatches({ amountCents, date, days }) {
            const d = new Date(date + 'T00:00:00Z'); const lo = new Date(d.getTime() - days * 864e5).toISOString().slice(0, 10), hi = new Date(d.getTime() + days * 864e5).toISOString().slice(0, 10);
            const { data, error } = await supabase.from('books_bank_lines').select('id,account_last4,posted_date,description,amount').eq('amount', (-amountCents / 100).toFixed(2)).gte('posted_date', lo).lte('posted_date', hi);
            if (error) fail(error, 'reading bank lines'); return data;
        },
        async bankLineByAmount({ amountCents, date, days, account }) { const m = await this.findBankMatches({ amountCents, date, days }); return m.find((l) => !account || l.account_last4 === account) || null; },
        async audit(row) { const { error } = await supabase.from('books_audit').insert({ actor: 'dashboard', ...row }); if (error) fail(error, 'writing the audit row'); },
    };
}
module.exports = { createAmazonStore, AmazonStoreError };
