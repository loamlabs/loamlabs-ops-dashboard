// lib/books/store.js
// Supabase implementation of the Books store (service role key; the tables have row level security and no public policies).
// Every read is paged one request at a time (the project is on the Nano plan with a tight disk IO budget).
const { createClient } = require('@supabase/supabase-js');
const { createBankStore } = require('./bank/store');
const { createFilingStore } = require('./filing/store');
const { createAmzSalesStore } = require('./amzsales/store');
const { createAmazonStore } = require('./amazon/store');

const PAGE = 1000;
const CHUNK = 200;
const missing = (e) => /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(String(e && e.message));

class BooksStoreError extends Error { constructor(message, code) { super(message); this.code = code; } }

function createBooksStore(supabase) {
    const fail = (e, what) => {
        if (missing(e)) throw new BooksStoreError('The Books tables do not exist yet. Run sql/books_001_core.sql once in Supabase (SQL Editor).', 'NO_TABLES');
        throw new BooksStoreError(`${what} failed: ${String(e.message).slice(0, 140)}`, 'DB');
    };
    const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

    async function selectAll(table, build) {
        const rows = [];
        for (let from = 0; ; from += PAGE) {
            let q = supabase.from(table).select('*').range(from, from + PAGE - 1);
            if (build) q = build(q);
            const { data, error } = await q;
            if (error) fail(error, `reading ${table}`);
            rows.push(...data);
            if (data.length < PAGE) break;
        }
        return rows;
    }

    const store = {
        selectAll,
        async getSetting(key, dflt = null) {
            const { data, error } = await supabase.from('books_settings').select('value').eq('key', key).maybeSingle();
            if (error) fail(error, 'reading settings');
            return data && data.value !== null && data.value !== undefined ? data.value : dflt;
        },
        async setSetting(key, value) {
            const { error } = await supabase.from('books_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
            if (error) fail(error, 'saving a setting');
        },
        async getSyncState() { return (await store.getSetting('sync_state', {})) || {}; },
        async setSyncState(v) { await store.setSetting('sync_state', v); },
        async getSettings() {
            const rows = await selectAll('books_settings');
            const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
            return { fallbackMarginPct: Number(m.fallback_margin_pct ?? 30), homeSharePct: Number(m.home_share_pct ?? 0), openingInventory: m.opening_inventory || {}, currentYear: Number(m.current_year ?? new Date().getFullYear()), productOptions: m.product_options || {} };
        },
        async getRules() { return selectAll('books_cost_rules', (q) => q.eq('active', true)); },
        async getExistingLines(ids) {
            const out = {};
            for (const c of chunks(ids, CHUNK)) {
                const { data, error } = await supabase.from('books_order_lines').select('shopify_line_id,unit_cost_at_sale,cost_source,cost_frozen_at,needs_check,note').in('shopify_line_id', c);
                if (error) fail(error, 'reading existing lines');
                for (const r of data) out[r.shopify_line_id] = r;
            }
            return out;
        },
        async savePage({ orders, lines, taxes, refunds, orderIds, keep }) {
            for (const c of chunks(orders, CHUNK)) { const { error } = await supabase.from('books_orders').upsert(c, { onConflict: 'shopify_order_id' }); if (error) fail(error, 'saving orders'); }
            for (const c of chunks(lines, CHUNK)) { const { error } = await supabase.from('books_order_lines').upsert(c, { onConflict: 'shopify_line_id' }); if (error) fail(error, 'saving lines'); }
            // lines that are no longer on an order (order edited) are removed
            for (const id of orderIds) {
                const { data, error } = await supabase.from('books_order_lines').select('shopify_line_id').eq('shopify_order_id', id);
                if (error) fail(error, 'reading lines');
                const stale = data.map((r) => r.shopify_line_id).filter((x) => !(keep[id] || []).includes(x));
                if (stale.length) { const { error: e2 } = await supabase.from('books_order_lines').delete().in('shopify_line_id', stale); if (e2) fail(e2, 'removing lines'); }
            }
            for (const c of chunks(orderIds, CHUNK)) {
                const { error } = await supabase.from('books_sales_tax').delete().in('shopify_order_id', c);
                if (error) fail(error, 'replacing tax rows');
            }
            for (const c of chunks(taxes, CHUNK)) { const { error } = await supabase.from('books_sales_tax').upsert(c, { onConflict: 'shopify_order_id,jurisdiction' }); if (error) fail(error, 'saving tax rows'); }
            for (const c of chunks(refunds, CHUNK)) { const { error } = await supabase.from('books_refunds').upsert(c, { onConflict: 'shopify_refund_id' }); if (error) fail(error, 'saving refunds'); }
        },
        async upsertPayouts(rows) {
            for (const c of chunks(rows, CHUNK)) {
                let { error } = await supabase.from('books_payouts').upsert(c, { onConflict: 'shopify_payout_id' });
                if (error && /column|schema cache/i.test(String(error.message))) {   // books_008 SQL not run yet: save the basic columns only (the sync must never break on this)
                    const basic = c.map((r) => ({ shopify_payout_id: r.shopify_payout_id, payout_date: r.payout_date, status: r.status, amount: r.amount, fees: r.fees, synced_at: r.synced_at }));
                    ({ error } = await supabase.from('books_payouts').upsert(basic, { onConflict: 'shopify_payout_id' }));
                }
                if (error) fail(error, 'saving payouts');
            }
        },
        // ---- reads for the pages ----
        async loadRange(fromDate, toDate) {
            const orders = await selectAll('books_orders', (q) => q.gte('order_date', fromDate).lte('order_date', toDate).order('shopify_order_id'));
            const lines = await selectAll('books_order_lines', (q) => q.gte('order_date', fromDate).lte('order_date', toDate).order('shopify_line_id'));
            const taxes = await selectAll('books_sales_tax', (q) => q.gte('order_date', fromDate).lte('order_date', toDate).order('id'));
            const refunds = await selectAll('books_refunds', (q) => q.gte('refund_date', fromDate).lte('refund_date', toDate).order('shopify_refund_id'));
            // refunds of orders from an earlier year need their order (to know it is not a test) and lines (for cost put back in stock)
            const have = new Set(orders.map((o) => o.shopify_order_id));
            const extra = [...new Set(refunds.map((r) => r.shopify_order_id).filter((id) => !have.has(id)))];
            for (const c of chunks(extra, CHUNK)) {
                const { data, error } = await supabase.from('books_orders').select('*').in('shopify_order_id', c);
                if (error) fail(error, 'reading orders');
                orders.push(...data);
                const { data: ld, error: le } = await supabase.from('books_order_lines').select('*').in('shopify_order_id', c);
                if (le) fail(le, 'reading lines');
                lines.push(...ld);
            }
            return { orders, lines, taxes, refunds };
        },
        async loadPayments() { return selectAll('books_sales_tax_payments', (q) => q.order('paid_date')); },
        async loadPayouts(fromDate, toDate) { return selectAll('books_payouts', (q) => q.gte('payout_date', fromDate).lte('payout_date', toDate).order('payout_date')); },
        async loadQueueLines() { return selectAll('books_order_lines', (q) => q.eq('excluded', false).or('cost_source.in.(missing,estimated_margin),needs_check.eq.true').order('order_date')); },
        async loadCostLines() { return selectAll('books_order_lines', (q) => q.eq('excluded', false).order('order_date')); },
        async loadExcludedOrders() { return selectAll('books_orders', (q) => q.or('test_order.eq.true,cancelled.eq.true,excluded_reason.not.is.null').order('order_date')); },
        async findLines({ handle, title, vendor, lineIds, onlyQueue, fromMonth }) {
            return selectAll('books_order_lines', (q) => {
                q = q.eq('excluded', false);
                if (lineIds) return q.in('shopify_line_id', lineIds);
                if (handle) q = q.eq('product_handle', handle); else q = q.is('product_handle', null).eq('product_title', title);
                if (vendor) q = q.eq('vendor', vendor);
                if (onlyQueue) q = q.or('cost_source.in.(missing,estimated_margin),needs_check.eq.true');
                if (fromMonth) q = q.gte('order_date', fromMonth + '-01');
                return q;
            });
        },
        async updateLine(id, fields) { const { error } = await supabase.from('books_order_lines').update(fields).eq('shopify_line_id', id); if (error) fail(error, 'saving a cost'); },
        async insertRule(rule) { const { data, error } = await supabase.from('books_cost_rules').insert(rule).select('id').single(); if (error) fail(error, 'saving a rule'); return data; },
        async listRules() { return selectAll('books_cost_rules', (q) => q.order('id')); },
        // report types (books_002_report_types.sql). Until that file has been run the list is empty and `missing` is true: reports fall back to the store's own types.
        async loadReportTypes() {
            const { data, error } = await supabase.from('books_report_types').select('*').order('id').range(0, 999);
            if (error) { if (missing(error)) return { rules: [], missing: true }; fail(error, 'reading report types'); }
            return { rules: data, missing: false };
        },
        async saveReportType(id, row) {
            const now = new Date().toISOString();
            if (id) { const { data, error } = await supabase.from('books_report_types').update({ ...row, updated_at: now }).eq('id', id).select('*').single(); if (error) fail(error, 'saving the report type'); return data; }
            const { data, error } = await supabase.from('books_report_types').insert(row).select('*').single(); if (error) fail(error, 'saving the report type'); return data;
        },
        async setReportTypeActive(id, active) { const { error } = await supabase.from('books_report_types').update({ active, updated_at: new Date().toISOString() }).eq('id', id); if (error) fail(error, 'saving the report type'); },
        async audit(row) { const { error } = await supabase.from('books_audit').insert({ actor: 'dashboard', ...row }); if (error) fail(error, 'writing the audit row'); },
        async addTaxPayment(row) { const { data, error } = await supabase.from('books_sales_tax_payments').insert(row).select('*').single(); if (error) fail(error, 'saving the payment'); return data; },
        async deleteTaxPayment(id) { const { error } = await supabase.from('books_sales_tax_payments').delete().eq('id', id); if (error) fail(error, 'removing the payment'); },
    };
    store.bank = createBankStore(supabase);
    store.filing = createFilingStore(supabase);
    store.amz = createAmzSalesStore(supabase);
    store.amazon = createAmazonStore(supabase);
    return store;
}

function createBooksStoreFromEnv(env) {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new BooksStoreError('Storage settings are missing on the server.', 'NO_ENV');
    return createBooksStore(createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY));
}

module.exports = { createBooksStore, createBooksStoreFromEnv, BooksStoreError };
