// lib/books/bank/memory-store.js  an in-memory bank store with the same methods as store.js: used by the tests and by the dry-run import of the 2026 files.
const { SEED_RULES, SEED_RULES_005 } = require('./seed-rules');
const CATEGORIES = ['Gross receipts', 'Returns', 'Purchases for resale / cost of goods', 'Advertising', 'Commissions and fees (Shopify and card processing)', 'Insurance', 'Legal and professional', 'Office expense', 'Repairs and maintenance', 'Supplies', 'Taxes and licenses', 'Utilities', 'Software and web hosting', 'Bank fees', 'Shipping and postage', 'Equipment (for depreciation, accountant decides)', 'Other expenses', 'Owner draw / contribution (not P&L)', 'Personal (not business)'].map((name, i) => ({ id: i + 1, name, sort_order: (i + 1) * 10 }));

function createMemoryBankStore({ seed = true, accounts } = {}) {
    const s = { files: [], lines: [], rules: [], auditRows: [], nextLine: 1, nextFile: 1, nextRule: 1, payouts: [], taxPayments: [], nextTax: 1 };
    const idOf = (name) => (CATEGORIES.find((c) => c.name === name) || {}).id || null;
    if (seed) for (const r of [...SEED_RULES, ...SEED_RULES_005]) s.rules.push({ id: s.nextRule++, match_text: r.match_text, direction: r.direction || null, vendor: r.vendor, category_id: r.category ? idOf(r.category) : null, flag: r.flag === 'cost_of_goods' ? 'business' : r.flag, cost_of_goods: !!r.cost_of_goods, amount_min: r.amount_min, amount_max: r.amount_max, account_last4: r.account_last4, note: r.note, active: true });
    const acc = accounts || { 4924: { last4: '4924', business_until: null }, 3007: { last4: '3007', business_until: null }, 3576: { last4: '3576', business_until: '2026-06-30' } };
    return Object.assign(s, {
        categoryId: idOf,
        async getAccounts() { return acc; }, async listAccounts() { return Object.values(acc); },
        async getRules() { return s.rules.filter((r) => r.active); }, async listRules() { return s.rules; },
        async getCategories() { return CATEGORIES; },
        async fileByHash(h) { return s.files.find((f) => f.file_hash === h) || null; }, async listFiles() { return s.files; },
        async existingHashes(hs) { const set = new Set(s.lines.map((l) => l.dedupe_hash)); return new Set(hs.filter((h) => set.has(h))); },
        async insertStatementFile(row) { const id = s.nextFile++; s.files.push({ id, ...row }); return id; },
        async insertLines(rows) { const out = []; for (const r of rows) { if (s.lines.some((l) => l.dedupe_hash === r.dedupe_hash)) throw new Error('duplicate line hash'); const row = { id: s.nextLine++, tax_payment_id: null, ...r }; s.lines.push(row); out.push({ id: row.id, flag: row.flag }); } return out; },
        async loadLinesByIds(ids) { return s.lines.filter((l) => ids.includes(l.id)); },
        async updateRule(id, f) { Object.assign(s.rules.find((r) => r.id === id), f); },
        async createTaxPayment(row) { const id = s.nextTax++; s.taxPayments.push({ id, ...row }); return id; },
        async deleteTaxPayment(id) { s.taxPayments = s.taxPayments.filter((p) => p.id !== id); },
        async setTaxPaymentPeriod(id, period) { s.taxPayments.find((p) => p.id === id).period = period; },
        async lineHistory(id) { return s.auditRows.filter((a) => a.action === 'edit_bank_line' && a.target === String(id)).map((a) => ({ at: a.at || null, action: a.action, detail: a.detail })).reverse(); },
        async loadLines({ status, unconfirmedOnly, from, to } = {}) { return s.lines.filter((l) => (!status || l.status === status) && (!unconfirmedOnly || ['auto', 'review'].includes(l.status)) && (!from || l.posted_date >= from) && (!to || l.posted_date <= to)); },
        async updateLines(ids, f) { for (const l of s.lines) if (ids.includes(l.id)) Object.assign(l, f); },
        async insertRule(r) { const row = { id: s.nextRule++, active: true, ...r }; s.rules.push(row); return { id: row.id }; },
        async setRuleActive(id, a) { s.rules.find((r) => r.id === id).active = a; },
        async loadPayouts() { return s.payouts; },
        async audit(r) { s.auditRows.push({ at: new Date().toISOString(), ...r }); },
    });
}
module.exports = { createMemoryBankStore, CATEGORIES };
