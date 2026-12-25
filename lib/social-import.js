// lib/social-import.js
// Import of the accounts @loamlabs follows into the tag book, from Instagram's own "Download your information" export. PURE rules, no network:
//  - parseFollowing(text): the HTML file (one block per account: <h2>handle</h2> and a link .../HANDLE or .../_u/HANDLE) or following.json (both known layouts)
//  - readZipEntry(bytes, wanted): reads one file out of the export .zip in the browser (DecompressionStream)
//  - planImport(rows, existingTags, mutual): counts, the new list and what is skipped
// Nothing is looked up on Instagram. The list stays in the owner's own database; it is never written to a file or to GitHub.
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const BATCH_SIZE = 200;   // rows per insert (Supabase Nano: a few small batches, never one call per row)
const lowH = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();

/** the handle in an Instagram link (https://www.instagram.com/HANDLE or /_u/HANDLE, with or without a trailing slash or query) or '' */
function handleFromHref(href) {
    const m = /instagram\.com\/(?:_u\/)?([A-Za-z0-9._]+)\/?(?:[?#].*)?$/i.exec(String(href || '').trim());
    return m ? m[1] : '';
}
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&#x40;|&#64;/g, '@').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;|&#x27;/g, "'");
const stripTags = (s) => decode(String(s).replace(/<[^>]*>/g, '')).trim();

/** rows from the HTML export: [{ handle, bad, date }]. One block per account; the heading holds the handle, the link is the fallback. */
function parseHtml(html) {
    const rows = [];
    const blocks = String(html).split(/<h2\b/i).slice(1);
    for (const b of blocks) {
        const head = stripTags(b.slice(b.indexOf('>') + 1, b.indexOf('</h2>') < 0 ? undefined : b.indexOf('</h2>')));
        const link = /href="([^"]*instagram\.com[^"]*)"/i.exec(b);
        const date = /<div>([A-Z][a-z]{2} \d{1,2}, \d{4}[^<]*)<\/div>/.exec(b);
        let handle = HANDLE.test(head) ? head : '';
        if (!handle && link) handle = handleFromHref(decode(link[1]));
        rows.push({ handle: handle || '', bad: !handle, date: date ? date[1].trim() : '' });
    }
    if (!rows.length) {   // no headings: use the links alone
        const re = /href="([^"]*instagram\.com[^"]*)"/gi; let m;
        while ((m = re.exec(html))) { const h = handleFromHref(decode(m[1])); rows.push({ handle: h, bad: !h, date: '' }); }
    }
    return rows;
}
/** rows from following.json: { relationships_following: [ { title, string_list_data: [ { href, value, timestamp } ] } ] }, or a bare list of those entries */
function parseJson(text) {
    let j; try { j = JSON.parse(text); } catch (e) { return null; }
    const list = Array.isArray(j) ? j : (j && (j.relationships_following || j.relationships_followers)) || [];
    if (!Array.isArray(list)) return null;
    return list.map((e) => {
        const s = (e && e.string_list_data && e.string_list_data[0]) || {};
        const cands = [e && e.title, s.value, handleFromHref(s.href)].map((x) => String(x || '').trim().replace(/^@/, ''));
        const handle = cands.find((c) => HANDLE.test(c)) || '';
        return { handle, bad: !handle, date: s.timestamp ? new Date(s.timestamp * 1000).toISOString().slice(0, 10) : '' };
    });
}
/** any of the known layouts. Returns { rows, layout } or { rows: [], layout: 'unknown' } */
function parseFollowing(text) {
    const t = String(text || '').replace(/^\uFEFF/, '');
    if (/^\s*[\[{]/.test(t)) { const r = parseJson(t); if (r) return { rows: r, layout: 'json' }; }
    if (/<h2\b|instagram\.com/i.test(t)) return { rows: parseHtml(t), layout: 'html' };
    return { rows: [], layout: 'unknown' };
}

/** what an import would do: counts and the new accounts. existingTags = the tag book as loaded; mutual = a Set of lowercase handles that follow back (optional) */
function planImport(rows, existingTags, mutual) {
    const have = new Set();
    for (const t of existingTags || []) { if (t.instagram) have.add(lowH(t.instagram)); if (t.display) have.add(lowH(t.display)); }
    const seen = new Set(), items = [];
    let bad = 0, duplicates = 0, existing = 0;
    for (const r of rows || []) {
        if (!r || r.bad || !HANDLE.test(r.handle || '')) { bad++; continue; }
        const h = lowH(r.handle);
        if (seen.has(h)) { duplicates++; continue; }
        seen.add(h);
        if (have.has(h)) { existing++; continue; }
        items.push({ handle: h, date: r.date || '', mutual: !!(mutual && mutual.has(h)) });
    }
    return { found: (rows || []).length, bad, duplicates, existing, new: items.length, items };
}
/** tag book rows to insert for the chosen handles: handle lowercase, display = handle until edited, flagged and batched */
function importRows(handles, batch) {
    return [...new Set((handles || []).map(lowH).filter((h) => HANDLE.test(h)))].map((h) => ({ display: h, aliases: [], instagram: h, facebook_name: '', facebook_page_id: '', note: '', imported: true, imported_batch: String(batch) }));
}
const chunk = (list, n = BATCH_SIZE) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const newBatchId = (now = new Date()) => 'imp-' + now.toISOString().replace(/[-:T]/g, '').slice(0, 12) + '-' + Math.random().toString(36).slice(2, 6);

/** one file out of a .zip (stored or deflated). bytes = Uint8Array. wanted = (name) => boolean. Returns { name, text } or null. */
async function readZipEntry(bytes, wanted) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    for (let n = 0; n < count; n++) {
        if (v.getUint32(p, true) !== 0x02014b50) return null;
        const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
        const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen));
        p += 46 + nlen + xlen + clen;
        if (!wanted(name)) continue;
        const lnlen = v.getUint16(off + 26, true), lxlen = v.getUint16(off + 28, true), start = off + 30 + lnlen + lxlen;
        const raw = bytes.subarray(start, start + csize);
        let data;
        if (method === 0) data = raw;
        else if (method === 8) { const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')); data = new Uint8Array(await new Response(ds).arrayBuffer()); }
        else return null;
        return { name, text: new TextDecoder().decode(data) };
    }
    return null;
}

module.exports = { HANDLE, BATCH_SIZE, handleFromHref, parseHtml, parseJson, parseFollowing, planImport, importRows, chunk, newBatchId, readZipEntry };
