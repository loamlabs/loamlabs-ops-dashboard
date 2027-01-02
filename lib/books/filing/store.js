// lib/books/filing/store.js  the only thing the Filing check stores: the list of findings marked "Not a problem" (books_settings, key filing_dismissed). No new table.
function createFilingStore(supabase) {
    return {
        async getSetting(key, dflt = null) { const { data, error } = await supabase.from('books_settings').select('value').eq('key', key).maybeSingle(); if (error) throw new Error('reading settings failed: ' + String(error.message).slice(0, 100)); return data && data.value !== null && data.value !== undefined ? data.value : dflt; },
        async setSetting(key, value) { const { error } = await supabase.from('books_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' }); if (error) throw new Error('saving a setting failed: ' + String(error.message).slice(0, 100)); },
    };
}
module.exports = { createFilingStore };
