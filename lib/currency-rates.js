// lib/currency-rates.js
// Official daily reference rates from the European Central Bank (free, no key): one XML file with the latest day,
// one with the last 90 days. The ECB quotes every currency per 1 euro, so dollars per unit of currency X = USD / X.
// The list of currencies comes from the file itself: a currency the ECB adds works with no code change.

const ECB_DAILY = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const ECB_90_DAYS = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml';
const KEEP_DAYS = 400;

/** ECB XML -> { 'YYYY-MM-DD': { USD: 1.082, GBP: 0.83505, ... } } (rates per 1 EUR). Unreadable text gives {}. */
function parseEcbXml(xml) {
    const out = {};
    const text = String(xml || '');
    const dayRe = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g;
    let m;
    while ((m = dayRe.exec(text))) {
        const rates = {};
        const curRe = /<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]\s*\/>/g;
        let c;
        while ((c = curRe.exec(m[2]))) { const r = Number(c[2]); if (r > 0) rates[c[1]] = r; }
        if (rates.USD) out[m[1]] = rates;
    }
    return out;
}

/** dollars per ONE unit of `currency` on that day's rates, or null when the currency is not in the day */
function usdPer(currency, dayRates) {
    const cur = String(currency || '').toUpperCase();
    if (!dayRates || !(dayRates.USD > 0)) return null;
    if (cur === 'USD') return 1;
    if (cur === 'EUR') return dayRates.USD;
    return dayRates[cur] > 0 ? dayRates.USD / dayRates[cur] : null;
}

/** newest date in a history object, or null */
const latestDate = (history) => Object.keys(history || {}).sort().pop() || null;

/** currencies a product can be set to, from the newest day (plus EUR, the ECB's base) */
function currenciesOf(history) {
    const d = latestDate(history);
    const list = d ? Object.keys(history[d]).filter((c) => c !== 'USD') : ['CAD', 'GBP'];
    return ['EUR', ...list.sort()];
}

/** old history + new days, trimmed to the last KEEP_DAYS days */
function mergeHistory(history, fresh) {
    const all = { ...(history || {}), ...(fresh || {}) };
    const keep = Object.keys(all).sort().slice(-KEEP_DAYS);
    return Object.fromEntries(keep.map((d) => [d, all[d]]));
}

/**
 * Reads the ECB files. The 90-day file is read only when the stored history is short (first use).
 * @returns {Promise<{ok:boolean, history:object, error?:string}>} never throws; on failure the stored history comes back unchanged
 */
async function refreshRates(fetchFn, history) {
    const have = history || {};
    try {
        const urls = Object.keys(have).length < 5 ? [ECB_90_DAYS, ECB_DAILY] : [ECB_DAILY];
        let merged = have, got = 0;
        for (const url of urls) {
            const r = await fetchFn(url, { headers: { Accept: 'application/xml,text/xml' } });
            if (!r.ok) throw new Error(`the rate source answered ${r.status}`);
            const days = parseEcbXml(await r.text());
            got += Object.keys(days).length;
            merged = mergeHistory(merged, days);
        }
        if (got === 0) throw new Error('the rate file could not be read');
        return { ok: true, history: merged };
    } catch (e) {
        return { ok: false, history: have, error: String(e && e.message ? e.message : e).slice(0, 160) };
    }
}

module.exports = { ECB_DAILY, ECB_90_DAYS, parseEcbXml, usdPer, latestDate, currenciesOf, mergeHistory, refreshRates };
