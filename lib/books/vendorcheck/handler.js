// lib/books/vendorcheck/handler.js  the Vendor check view of /api/books (read only).
const V = require('./index');
const { loadRaw } = require('../yearend/handler');

const VIEWS = ['vendor_check'];
async function vendorGet({ view, query, store }) {
    if (!VIEWS.includes(view) || !store.bank) return null;
    const year = /^\d{4}$/.test(String(query.year || '')) ? String(query.year) : '2026';
    const raw = await loadRaw({ store, year });
    // which bank names are which vendor, and which suppliers are distributors, live in the database (settings vendor_aliases / vendor_distributors), not in the code
    const aliases = (await store.getSetting('vendor_aliases', {})) || {};
    const distributors = (await store.getSetting('vendor_distributors', [])) || [];
    const out = V.buildVendorCheck({ raw, year, aliases, distributors });
    const csv = query.csv ? String(query.csv) : null;
    if (csv === 'misfiled') return { status: 200, csv: V.misfiledCsv(out), filename: `books-vendor-check-other-lines-${year}.csv` };
    if (csv) return { status: 200, csv: V.vendorCsv(out), filename: `books-vendor-check-${year}.csv` };
    const products = out.products.filter((p) => p.estCost > 0).sort((a, b) => b.estCost - a.estCost).slice(0, 40);
    return { status: 200, json: { year, rows: out.rows, distributors: out.distributors, misfiled: out.misfiled.slice(0, 300), misfiledCount: out.misfiled.length, purchasedNoSales: out.purchasedNoSales, totals: out.totals, pool: out.pool, topEstimated: products, aliasesLoaded: Object.keys(aliases).length, distributorsLoaded: distributors.length } };
}
module.exports = { vendorGet, VIEWS };
