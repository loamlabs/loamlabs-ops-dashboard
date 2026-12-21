// lib/watcher-need-all.js
// Several vendor variants can match one Watcher rule (for example BOX lists the Front and the Rear of a rim color separately). By default the rule is "available" when ANY of them is.
// A rule tagged `need-all` is "available" only when EVERY matching variant is (a pair order needs both ends). Pure.
const NEED_ALL_TAG = 'need-all';
const wantsAll = (rule) => Array.isArray(rule && rule.tags) && rule.tags.includes(NEED_ALL_TAG);

/** the availability of a rule from its matching vendor variants: any (default) or every (need-all). No match = not available. */
function aggregateAvailability(candidates, rule) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (!list.length) return false;
    return wantsAll(rule) ? list.every((c) => !!c.available) : list.some((c) => !!c.available);
}

module.exports = { NEED_ALL_TAG, wantsAll, aggregateAvailability };
