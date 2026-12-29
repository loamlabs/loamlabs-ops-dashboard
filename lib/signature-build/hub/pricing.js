// lib/signature-build/hub/pricing.js
// Price of one hub-choice variant = the builder's own total for that exact recipe (default colours), minus 10 percent, same method as the masters
// (AGENT_C_PRECONFIGURED_MASTERS_REPORT.md; verified: master 4 list $2,403.00 -> $2,162.70). A manual override per hub wins. Pure.
const { ASSEMBLY, HOOK_FLANGE_FEE, DISCOUNT } = require('./constants');

const lc = (s) => String(s || '').trim().toLowerCase();
const round2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * The builder's assembly fee per wheel for a wheel SET (not a single wheel): hub rate and rim rate, the higher one when both exist,
 * else the one that exists, else the default. Returns { fee, rule } so the plan can say where the number came from.
 */
function assemblyPerWheel(hubVendor, rimVendor, table = ASSEMBLY, opts = {}) {
    const base = assemblyBase(hubVendor, rimVendor, table);
    // HOOK FLANGE: half the fee, rounded up to the next variant that exists; never for a customer's own hub or rim
    const own = lc(hubVendor) === 'your own component' || lc(rimVendor) === 'your own component';
    if (opts.hookFlange && !own && HOOK_FLANGE_FEE[base.fee] !== undefined) {
        const half = HOOK_FLANGE_FEE[base.fee];
        return { fee: half, rule: `${base.rule}; hook flange hub: half the fee rounded up to the next variant ($${base.fee} -> $${half})` };
    }
    return base;
}
function assemblyBase(hubVendor, rimVendor, table) {
    const skip = ((table.hubNoRateWithRim || {})[lc(hubVendor)] || []).includes(lc(rimVendor));
    const h = skip ? undefined : table.hub[lc(hubVendor)];
    const r = table.rim[lc(rimVendor)];
    if (h !== undefined && r !== undefined) return h >= r ? { fee: h, rule: `hub vendor ${hubVendor} ($${h}) is not lower than rim vendor ${rimVendor} ($${r})` } : { fee: r, rule: `rim vendor ${rimVendor} ($${r}) is higher than hub vendor ${hubVendor} ($${h})` };
    if (h !== undefined) return { fee: h, rule: `hub vendor ${hubVendor} ($${h}); the rim vendor ${rimVendor} has no rate in the builder` };
    if (r !== undefined) return { fee: r, rule: `rim vendor ${rimVendor} ($${r}); the hub vendor ${hubVendor} has no rate in the builder` };
    return { fee: table.default, rule: `neither ${hubVendor} nor ${rimVendor} has a rate in the builder, so the default $${table.default}` };
}

// PER-SPOKE: the builder discounts per unit and Shopify floors the 10% discount of ONE unit to the cent ($319.99 -> $288.00, $64.99 -> $58.50, $1.72 -> $1.55),
// so a per-spoke line is (price - floor(10% of price)) x quantity. Whole cents inside, dollars outside.
function discountedUnit(price) {
    const cents = Math.round(Number(price) * 100);
    return (cents - Math.floor(cents / 10)) / 100;
}
/** NIPPLE-PER-COUNT: a builder nipple variant priced per nipple has a unit price below $2.00 ($0.63 Brass, $0.82 Aluminum); the flat per-wheel prices are $19.99 and $25.99. The same test the order engine uses. */
const NIPPLE_PER_COUNT_MAX_UNIT = 2;
const isPerNipplePrice = (price) => Number(price) > 0 && Number(price) < NIPPLE_PER_COUNT_MAX_UNIT;
/** A wheel's spokes at a per-spoke price: list price and the discounted price (per-unit floor) for `count` spokes. */
function perSpokeWheel(price, count) {
    return { list: round2(Number(price) * count), discounted: round2(discountedUnit(price) * count) };
}

/**
 * @param {object} p { frontRim, rearRim, frontHub, rearHub, spokes, nipples (prices, per wheel for spokes and nipples), hubVendor, rimVendor, override|null, perSpoke?, perNipple? }
 *   perNipple = { price, frontCount, rearCount } when the nipple variant is priced per nipple (NIPPLE-PER-COUNT): nipples = price x the wheel's count, discounted per unit like the spokes; without it the flat price once per wheel.
 * @returns {{assembly:{perWheel:number, rule:string}, listTotal:number, builderPrice:number, price:number, overridden:boolean}}
 */
function variantPrice(p) {
    const a = assemblyPerWheel(p.hubVendor, p.rimVendor, p.table, { hookFlange: !!p.hookFlange });
    // PER-SPOKE (p.perSpoke = { price, frontCount, rearCount } when the spoke variant is a per-spoke one, Length "Each"): spokes = price per spoke x the wheel's count, discounted
    // per unit (floored 10% per spoke). Products without it (p.spokes = one price per wheel) use the flat price once per wheel. Both are summed line by line (see below).
    const per = p.perSpoke && Number(p.perSpoke.price) > 0 ? { f: perSpokeWheel(p.perSpoke.price, p.perSpoke.frontCount), r: perSpokeWheel(p.perSpoke.price, p.perSpoke.rearCount) } : null;
    const spokesList = per ? per.f.list + per.r.list : 2 * Number(p.spokes);
    // NIPPLE-PER-COUNT (p.perNipple = { price, frontCount, rearCount }): the nipple line is the per-nipple price x the wheel's count, discounted per unit. Without it: one flat price per wheel, exactly as before.
    const perN = p.perNipple && Number(p.perNipple.price) > 0 ? { f: perSpokeWheel(p.perNipple.price, p.perNipple.frontCount), r: perSpokeWheel(p.perNipple.price, p.perNipple.rearCount) } : null;
    const nipplesList = perN ? perN.f.list + perN.r.list : 2 * Number(p.nipples);
    const parts = Number(p.frontRim) + Number(p.rearRim) + Number(p.frontHub) + Number(p.rearHub) + spokesList + nipplesList;
    const listTotal = round2(parts + 2 * a.fee);
    // EXACT BUILDER TOTAL (Jerry, Nov 29: a master shows exactly what the builder charges). The theme discounts every cart line on its own: each unit loses floor(10% of its price in cents),
    // and the line is that unit price times its quantity (applyLineItemDiscount). So the total is the SUM OF THE LINES, each discounted per unit: front and rear rim, front and rear hub, the
    // spokes (per-spoke price x the wheel's count, or the flat price once per wheel), the nipples (one line per wheel) and the assembly fee (one unit per wheel, hook flange half fee).
    // This replaces round(list x 0.9) / round((list - spokes) x 0.9) + spokes, which came out 2 to 5 cents lower.
    const one = (x) => discountedUnit(x);
    const spokesNet = per ? per.f.discounted + per.r.discounted : 2 * one(p.spokes);
    const nipplesNet = perN ? perN.f.discounted + perN.r.discounted : 2 * one(p.nipples);
    const netCents = Math.round((one(p.frontRim) + one(p.rearRim) + one(p.frontHub) + one(p.rearHub) + spokesNet + nipplesNet + 2 * one(a.fee)) * 100);
    const builderPrice = round2(netCents / 100);
    const overridden = typeof p.override === 'number' && p.override > 0;
    return { assembly: { perWheel: a.fee, rule: a.rule }, listTotal, builderPrice, price: overridden ? round2(p.override) : builderPrice, overridden, ...(per ? { perSpoke: { front: per.f, rear: per.r } } : {}), ...(perN ? { perNipple: { front: perN.f, rear: perN.r } } : {}) };
}
module.exports = { assemblyPerWheel, variantPrice, discountedUnit, perSpokeWheel, isPerNipplePrice, NIPPLE_PER_COUNT_MAX_UNIT, round2 };
