// lib/books/amzsales/memory-store.js  in-memory store (same methods as store.js) for the tests and the dry run
function createMemoryAmzSalesStore({ deposits = [], rules = [], settings = {} } = {}) {
    const s = { files: [], lines: [], rules, settings: { ...settings }, deposits, auditRows: [], nextFile: 1, nextLine: 1, nextRule: 1, lastChecking: null };
    return Object.assign(s, {
        async fileByHash(h) { return s.files.find((f) => f.file_hash === h) || null; }, async listFiles() { return s.files; },
        async insertFile(row) { const id = s.nextFile++; s.files.push({ id, ...row }); return id; },
        async existingHashes(hs) { const set = new Set(s.lines.map((l) => l.line_hash)); return new Set(hs.filter((h) => set.has(h))); },
        async insertLines(rows) { for (const r of rows) { if (s.lines.some((l) => l.line_hash === r.line_hash)) throw new Error('duplicate line hash'); s.lines.push({ id: s.nextLine++, ...r }); } },
        async loadLines({ kind, from, to } = {}) { return s.lines.filter((l) => (!kind || l.kind === kind) && (!from || l.txn_date >= from) && (!to || l.txn_date <= to)); },
        async updateLine(id, f) { Object.assign(s.lines.find((l) => l.id === id), f); },
        async getSetting(k, d) { return k in s.settings ? s.settings[k] : d; }, async setSetting(k, v) { s.settings[k] = v; },
        async getRules() { return s.rules.filter((r) => r.active !== false); }, async insertRule(r) { const row = { id: s.nextRule++, ...r }; s.rules.push(row); return { id: row.id }; },
        async fallbackMargin() { return Number(s.settings.fallback_margin_pct ?? 30); },
        async amzMargin() { const v = s.settings.amz_fallback_margin_pct; return v === undefined || v === null || v === '' ? Number(s.settings.fallback_margin_pct ?? 30) : Number(v); },
        async bankDeposits(from, to) { return s.deposits.filter((d) => Number(d.amount) > 0 && d.posted_date >= from && d.posted_date <= to && (d.flag === 'amazon_payout' || /amazon/i.test(d.description))); },
        async lastCheckingDate() { return s.lastChecking; },
        async audit(r) { s.auditRows.push(r); },
    });
}
module.exports = { createMemoryAmzSalesStore };
