// lib/books/bank/pdf-text.js
// Text out of a PDF statement (no OCR). Returns one array of text lines per page: the words of a row joined with single spaces, left to right.
// The PDF itself is never stored; only the text lines are read in memory.
async function pdfPages(bytes) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    // On Vercel the worker file is not found by its path ("Setting up fake worker failed"). Loading it here by name makes the deployment include it and hands it to pdf.js directly.
    if (!globalThis.pdfjsWorker) globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    const data = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes);
    const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        const items = tc.items.filter((i) => i.str && i.str.trim() !== '').map((i) => ({ s: i.str, x: i.transform[4], y: Math.round(i.transform[5]) }));
        const ys = [...new Set(items.map((i) => i.y))].sort((a, b) => b - a);
        const rows = [];
        for (const y of ys) {
            const last = rows[rows.length - 1];
            const its = items.filter((i) => i.y === y);
            if (last && Math.abs(last.y - y) <= 2) last.items.push(...its); else rows.push({ y, items: [...its] });
        }
        pages.push(rows.map((r) => r.items.sort((a, b) => a.x - b.x).map((i) => i.s.trim()).join(' ').replace(/\s+/g, ' ').trim()));
    }
    return pages;
}
module.exports = { pdfPages };
