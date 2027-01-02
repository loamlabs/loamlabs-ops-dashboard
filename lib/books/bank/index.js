// lib/books/bank/index.js  one entry: bytes or text of an uploaded statement -> { ok, kind, accountLast4, periodStart, periodEnd, lines, reconciliation, fileHash, ... }
const { sha256 } = require('./common');
const { pdfPages } = require('./pdf-text');
const { parseChaseChecking } = require('./chase-checking');
const { parseChaseCard } = require('./chase-card');
const { parseFidelityCard } = require('./fidelity-card');
const { parseCardCsv } = require('./card-csv');

const isPdf = (buf) => buf.length > 4 && buf.slice(0, 5).toString('latin1') === '%PDF-';
/** @param buf Buffer  @param opts { fileName, account } (account = the last 4 digits the user chose; needed for a CSV) */
async function parseStatement(buf, { fileName = '', account = '' } = {}) {
    const fileHash = sha256(buf);
    let r;
    if (isPdf(buf)) {
        let pages;
        try { pages = await pdfPages(buf); } catch (e) { return { ok: false, error: 'The PDF could not be read as text (' + String(e.message).slice(0, 80) + '). Scanned pictures are not supported.', fileHash }; }
        const text = pages.flat().join('\n');
        if (!text.trim()) return { ok: false, error: 'The PDF has no text in it (it may be a scan). Scanned pictures are not supported.', fileHash };
        if (/Fidelity|Elan Financial/i.test(text) && /Ending in : ?\d{4}|Ending in\s*:/.test(text)) r = parseFidelityCard(pages);
        else if (/JPMorgan Chase Bank/i.test(text) && /CHECKING SUMMARY/.test(text)) r = parseChaseChecking(pages);
        else if (/XXXX XXXX XXXX \d{4}/.test(text) && /ACCOUNT ACTIVITY/.test(text)) r = parseChaseCard(pages);
        else r = { ok: false, error: 'I do not recognise this PDF. It should be a Chase checking statement, a Chase card statement, or the Fidelity card statement.' };
    } else {
        if (!/^\S/.test(buf.toString('utf8', 0, 20))) return { ok: false, error: 'I cannot read this file.', fileHash };
        if (!/^"?date"?,/i.test(buf.toString('utf8', 0, 200).replace(/^\uFEFF/, ''))) return { ok: false, error: 'This file is not a PDF and not the card CSV (it should start with Date, Transaction, Name, Memo, Amount).', fileHash };
        if (!/^\d{4}$/.test(String(account))) return { ok: false, error: 'Choose the account for a CSV file.', fileHash };
        r = parseCardCsv(buf.toString('utf8'), String(account));
    }
    if (!r.ok) return { ...r, fileHash };
    if (account && /^\d{4}$/.test(String(account)) && r.accountLast4 !== String(account)) return { ok: false, error: `This statement is for the account ending ${r.accountLast4}, but you chose ${account}. Choose the right account, or upload it again.`, fileHash };
    return { ...r, fileName, fileHash };
}
module.exports = { parseStatement, isPdf };
