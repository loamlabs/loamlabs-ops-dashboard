// lib/books/amazon/memory-store.js  in-memory Amazon store (same methods as store.js) for the tests and the dry run
const { CATEGORIES } = require('../bank/memory-store');
function createMemoryAmazonStore({ bankLines = [] } = {}) {
    const s = { orders: [], items: [], equipment: [], auditRows: [], bankLines, nextOrder: 1, nextItem: 1, nextEq: 1 };
    return Object.assign(s, {
        categoryId: (n) => (CATEGORIES.find((c) => c.name === n) || {}).id || null,
        async getCategories() { return CATEGORIES; },
        async orderByNumber(n) { return s.orders.find((o) => o.order_number === n) || null; },
        async orderByHash(h) { return s.orders.find((o) => o.file_hash && o.file_hash === h) || null; },
        async orderById(id) { return s.orders.find((o) => o.id === id) || null; },
        async orderByBankLine(id) { return s.orders.find((o) => o.bank_line_id === id) || null; },
        async insertOrder(row) { const r = { id: s.nextOrder++, bank_line_id: null, ...row }; s.orders.push(r); return r; },
        async updateOrder(id, f) { Object.assign(s.orders.find((o) => o.id === id), f); },
        async listOrders() { return [...s.orders].sort((a, b) => String(b.order_date).localeCompare(String(a.order_date))); },
        async insertItems(rows) { return rows.map((r) => { const x = { id: s.nextItem++, ...r }; s.items.push(x); return x; }); },
        async loadItems(ids) { return s.items.filter((i) => ids.includes(i.order_id)); },
        async loadAllItems() { return s.items; },
        async loadItemsByIds(ids) { return s.items.filter((i) => ids.includes(i.id)); },
        async updateItems(ids, f) { for (const i of s.items) if (ids.includes(i.id)) Object.assign(i, f); },
        async insertEquipment(row) { const id = s.nextEq++; s.equipment.push({ id, ...row }); return id; },
        async updateEquipment(id, f) { Object.assign(s.equipment.find((e) => e.id === id), f); },
        async deleteEquipment(id) { s.equipment = s.equipment.filter((e) => e.id !== id); },
        async equipmentById(id) { return s.equipment.find((e) => e.id === id) || null; },
        async listEquipment() { return s.equipment; },
        async setEquipmentPaidBy(oid, p) { s.equipment.filter((e) => e.order_id === oid).forEach((e) => { e.paid_by = p; }); },
        async setEquipmentBankLine(oid, id) { s.equipment.filter((e) => e.order_id === oid).forEach((e) => { e.bank_line_id = id; }); },
        async linkedBankLineIds() { return new Set([...s.orders, ...s.equipment].filter((r) => r.bank_line_id).map((r) => r.bank_line_id)); },
        async findBankMatches({ amountCents, date, days }) { const d = new Date(date + 'T00:00:00Z').getTime(); return s.bankLines.filter((l) => Math.round(Number(l.amount) * 100) === -amountCents && Math.abs(new Date(l.posted_date + 'T00:00:00Z').getTime() - d) <= days * 864e5); },
        async audit(r) { s.auditRows.push({ at: new Date().toISOString(), ...r }); },
    });
}
module.exports = { createMemoryAmazonStore };
