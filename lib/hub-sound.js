// lib/hub-sound.js
// Hub Sound: one sound clip per rear hub MODEL (the main product). Pure logic: which products count, the status of a hub, the file checks, the list filters.
// Fields on the main product (namespace custom, storefront PUBLIC_READ): hub_sound (file), hub_sound_source ("mine" | "borrowed"), hub_sound_not_needed (true | false).
const NS = 'custom';
const KEYS = { sound: 'hub_sound', source: 'hub_sound_source', notNeeded: 'hub_sound_not_needed' };
const SOURCES = ['mine', 'borrowed'];
const MAX_BYTES = 2 * 1024 * 1024;       // about 2 MB
const WARN_SECONDS = 15;                 // about 15 seconds or less: warned, never blocked
const EXTENSIONS = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav' };
const CHIPS = ['all', 'mine', 'borrowed', 'none', 'not_needed'];
const CHIP_LABELS = { all: 'All', mine: 'My recording', borrowed: 'Borrowed', none: 'No sound yet', not_needed: 'Not needed' };

/** The three definitions Agent C (or the Create button) must have: type, name, storefront access. */
const DEFINITIONS = [
    { key: KEYS.sound, name: 'Hub sound', type: 'file_reference', storefront: 'PUBLIC_READ', description: 'Short recording of this rear hub (mp3, m4a or wav, about 2 MB, about 15 seconds).' },
    { key: KEYS.source, name: 'Hub sound source', type: 'single_line_text_field', storefront: 'PUBLIC_READ', description: 'mine = our own recording, borrowed = taken from the internet until we record it.' },
    { key: KEYS.notNeeded, name: 'Hub sound not needed', type: 'boolean', storefront: 'PUBLIC_READ', description: 'True when this hub needs no sound, so it never counts as missing.' },
];

const lower = (s) => String(s || '').toLowerCase();
/** A real rear hub main product with a freehub: ACTIVE, tagged component:hub, rear, at least one variant with a freehub list, and not a kit or the "Your Own Hub" placeholder. */
function isRearHubProduct(p) {
    if (!p || p.status !== 'ACTIVE') return false;
    if (!Array.isArray(p.tags) || !p.tags.includes('component:hub')) return false;
    if (!p.hasFreehub) return false;
    if (/\bkit\b|own hub|your own/i.test(`${p.title || ''}`) && !/\bw\/\s*(sb|dh)\s*kit\b/i.test(p.title || '')) return false;   // "(148 w/SB kit)" is an axle kit inside a real hub's name, not a kit product
    return true;
}
/** the status chip of a hub: a clip decides first (mine / borrowed); with no clip, "not needed" beats "none" */
function statusOf({ hasSound, source, notNeeded }) {
    if (hasSound) return source === 'mine' ? 'mine' : 'borrowed';   // a clip with no mark counts as borrowed (not claimed as ours)
    return notNeeded ? 'not_needed' : 'none';
}
const boolOf = (v) => v === true || lower(v) === 'true';
/** one list row from what Shopify returned for a product */
function hubRow(p) {
    const hasSound = !!p.sound;
    return { id: String(p.id), vendor: p.vendor || '', title: p.title || '', hasSound, url: p.soundUrl || '', source: SOURCES.includes(lower(p.source)) ? lower(p.source) : '', notNeeded: boolOf(p.notNeeded),
        status: statusOf({ hasSound, source: lower(p.source), notNeeded: boolOf(p.notNeeded) }) };
}
const countsOf = (list) => { const c = { mine: 0, borrowed: 0, none: 0, not_needed: 0, all: list.length }; list.forEach((r) => { c[r.status] += 1; }); return c; };
const sortByMaker = (list) => list.slice().sort((a, b) => a.vendor.localeCompare(b.vendor, 'en', { sensitivity: 'base' }) || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
function filterList(list, { chip = 'all', search = '' } = {}) {
    const q = lower(search).trim();
    return sortByMaker(list.filter((r) => (chip === 'all' || r.status === chip) && (!q || lower(`${r.vendor} ${r.title}`).includes(q))));
}
/** plain text for "the hubs I still need to record": one name per line */
const namesText = (list) => list.map((r) => `${r.vendor} ${r.title}`.replace(new RegExp(`^(${r.vendor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s+\\1\\s+`, 'i'), `${r.vendor} `).trim()).join('\n');

/** file checks (type by extension, size). { ok, error } */
function checkFile({ name, size, type } = {}) {
    const ext = lower(String(name || '').split('.').pop());
    if (!EXTENSIONS[ext]) return { ok: false, error: 'Only mp3, m4a or wav files are accepted.' };
    if (!(size > 0)) return { ok: false, error: 'The file is empty.' };
    if (size > MAX_BYTES) return { ok: false, error: `The file is ${(size / 1048576).toFixed(1)} MB; the limit is 2 MB.` };
    if (type && !/^audio\//.test(type) && !/^(application\/octet-stream)?$/.test(type)) return { ok: false, error: 'That does not look like an audio file.' };
    return { ok: true, ext, mime: EXTENSIONS[ext] };
}
/** a long clip is warned about, never blocked */
const lengthWarning = (seconds) => (seconds > WARN_SECONDS ? `This clip is ${Math.round(seconds)} seconds; about ${WARN_SECONDS} or less is best. It can still be uploaded.` : '');

module.exports = { NS, KEYS, SOURCES, MAX_BYTES, WARN_SECONDS, EXTENSIONS, CHIPS, CHIP_LABELS, DEFINITIONS, isRearHubProduct, statusOf, hubRow, countsOf, sortByMaker, filterList, namesText, checkFile, lengthWarning };
