// lib/ethirteen-wheel.js
// Picks the REAR wheel variant of an e*thirteen wheel-set rule from the vendor's product JSON. PURE: no network.
//
// Since the Oct 2026 re-listing, e*thirteen's rear-wheel pages are COMPLETE wheels: one variant per size / hub spacing / freehub
// ("29" / 148x12mm Boost / XD", SKU WHS50-209+HBS40-201), the freehub is already in the price, and the title no longer contains "Rear".
// The older listing had no freehub in the variant title and the freehub kit was added separately.
//   - listing with the freehub in the variant title ("complete wheel"): take exactly that freehub's variant, add NO separate kit price
//   - older listing (no freehub in any title): highest price among size/axle matches, kit price added by the caller (as before)
// If the rear wheel cannot be found, the caller must skip the rule. A missing rear wheel must never be priced as $0.
//
// One exception to "skip" (Dec 2026): e*thirteen takes a whole size / hub spacing OFF the page when it is gone (closeout).
// When the page itself is fine (every variant on it reads as "size / hub spacing / known freehub") and it simply has no
// variant for the rule's size / hub spacing, the answer carries notListed: true. The caller then treats the wheel set as
// SOLD OUT (normal two-run close) and leaves its price alone. Anything less certain stays a plain "not read".

const { kitForDriver } = require('./ethirteen-surcharge');

const clean = (t) => String(t || '').replace(/×/g, 'x').replace(/\s+/g, ' ').trim().toLowerCase().replace(/["']/g, '');
const cents = (v) => Math.max(Number(v.price) || 0, Number(v.compare_at_price) || 0);

// freehub kit named in the LAST segment of a variant title ("... / XD"), or null
function kitOfTitle(publicTitle) {
    const last = String(publicTitle || '').split(' / ').slice(-1)[0];
    return kitForDriver(last);
}

const SIZES = ['27.5', '29'], AXLES = ['148', '157'];

// true when EVERY variant on the page reads as a normal complete-wheel line: a known size, a known hub spacing, a known freehub.
// Only then may "this size / hub spacing is not on the page" be taken as "the vendor removed it" and not as "the page changed".
function pageIsReadable(variants) {
    return variants.length > 0 && variants.every(v => {
        const vt = clean(v.public_title);
        return SIZES.some(s => vt.includes(s)) && AXLES.some(a => vt.includes(a)) && kitOfTitle(v.public_title) !== null;
    });
}

// Stand-in "winner" for a wheel set the vendor no longer lists: sold out, at the price last read from the vendor.
// null when there is no last price (then the caller skips the rule as before).
function notListedWinner(lastPriceCents) {
    const cents = Number(lastPriceCents);
    if (!(cents > 0)) return null;
    return { price: cents, compare_at_price: null, available: false, notListed: true, public_title: 'Rear wheel no longer listed by the vendor' };
}

/**
 * @param {object[]} variants  vendor product variants (public_title, price, compare_at_price, available)
 * @param {object} want  { size: '29'|'27.5'|null, axle: '148'|'157'|null, superboost: boolean, driver: string|null (lower-case) }
 * @returns {{ok:true, variant:object, kitIncluded:boolean, price:number}|{ok:false, reason:string}}
 */
function pickRearVariant(variants, want) {
    const all = Array.isArray(variants) ? variants : [];
    if (all.length === 0) return { ok: false, reason: 'rear wheel page has no variants' };

    const legacyTitles = all.some(v => clean(v.public_title).includes('rear'));    // older listing: the word "rear" is in the title
    let candidates = all.filter(v => {
        const vt = clean(v.public_title);
        if (legacyTitles && !vt.includes('rear')) return false;
        if (want.size && !vt.includes(want.size)) return false;
        if (want.axle && !vt.includes(want.axle)) return false;
        if (want.superboost && !vt.includes('superboost') && !vt.includes('super boost') && !vt.includes('157')) return false;
        if (!want.superboost && (vt.includes('superboost') || vt.includes('super boost') || vt.includes('157'))) return false;
        return true;
    });
    if (candidates.length === 0) {
        if (pageIsReadable(all) && SIZES.includes(want.size) && AXLES.includes(want.axle) && kitForDriver(want.driver)) {
            return { ok: false, notListed: true, reason: 'e*thirteen no longer lists this size / hub spacing' };
        }
        return { ok: false, reason: 'no rear wheel variant matches this size / hub spacing on the vendor page' };
    }

    const completeListing = candidates.some(v => kitOfTitle(v.public_title) !== null);
    if (completeListing) {
        const kit = kitForDriver(want.driver);
        if (!kit) return { ok: false, reason: `freehub "${want.driver}" is not a known freehub for the complete-wheel listing` };
        candidates = candidates.filter(v => kitOfTitle(v.public_title) === kit);
        if (candidates.length === 0) return { ok: false, reason: `no rear wheel variant with freehub "${kit}" on the vendor page` };
    }
    const best = candidates.reduce((a, b) => (cents(a) >= cents(b) ? a : b));
    if (!(cents(best) > 0)) return { ok: false, reason: 'the matching rear wheel variant has no readable price' };
    return { ok: true, variant: best, kitIncluded: completeListing, price: cents(best) };
}

module.exports = { pickRearVariant, kitOfTitle, pageIsReadable, notListedWinner };
