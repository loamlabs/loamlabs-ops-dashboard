// lib/books/amazon/suggest.js
// A first guess at what an Amazon item is, from its title. It is ONLY a hint ("Suggested: ..."): every item starts as "review" and Jerry decides.
const EQUIPMENT = /\b(bosch|dewalt|milwaukee|makita|knipex|park tool|ifixit|capri tools|milton|tailonz|pneumatic|impact (driver|ready)|angle grinder|grinder|drill|battery|charger|work ?light|flashlight|nitecore|cut resistant|3d printer|nozzle|hotend|bowden|filament dryer|filament|heat press|heat transfer|htv|vinyl|ruler guide|vacuum cleaner|wet dry|air (blow|filter|tool|compressor)|coupler|torque|wrench|socket|pliers|cutters?|soldering|multimeter|vise|clamp|workbench|toolkit|tool kit|crown race)\b/i;
const CONSUMABLE = /\b(grinding wheel|flap disc|multi-wheel|abrasive|sandpaper|zip ties?|tape|lubricant|degreaser|solvent|cleaner|gloves?\b.*\b(work|cut)|wire hooks|hooks)\b/i;
const PERSONAL = /\b(socks|pants|trousers|hoodie|pullover|slippers?|boots|shoes|flats|sandals|tank tops?|t-?shirts?|tops\b|crop top|gloves?\b.*\b(fishnet|mesh|rhinestone)|fishnet|costume|tie[- ]dye|toys?|kids|girls|boys|women'?s|men'?s|hair|skin|acne|sunscreen|spf|cleanser|trimmer|protein|vitamin|supplement|gift card|paper plates|planter|houseplant|skillet|bowl|perfume|slipper|cosmetic|makeup|dyson|solar lights)\b/i;
/** @returns { cls: 'equipment'|'business_expense'|'personal'|'review', why } */
function suggestItem(title) {
    const t = String(title || '');
    if (EQUIPMENT.test(t) && !/\b(fishnet|costume|tie[- ]dye|toys?|kids|girls|boys|women'?s)\b/i.test(t)) return { cls: 'equipment', why: 'looks like a tool or machine for the shop' };
    if (PERSONAL.test(t) && !CONSUMABLE.test(t)) return { cls: 'personal', why: 'looks like a personal item (clothing, toys, gifts, beauty, food)' };
    if (CONSUMABLE.test(t)) return { cls: 'business_expense', why: 'looks like a shop supply that gets used up (supplies)' };
    if (PERSONAL.test(t)) return { cls: 'personal', why: 'looks personal' };
    return { cls: 'review', why: '' };
}
/** strip Amazon status words that the PDF text puts in front of a title */
function cleanTitle(t) {
    return String(t || '').replace(/^(Return complete|Delayed, not yet shipped)\s*/i, '').replace(/\bFit Type\/ Color\/ Size : [^|]*?(Delayed, not yet shipped)\s*/i, '').replace(/^FSA or HSA eligible:?\s*(\$[\d.]+ \(inc\. tax and shipping\))?\s*/i, '').replace(/\s+/g, ' ').trim();
}
module.exports = { suggestItem, cleanTitle, EQUIPMENT, PERSONAL };
