import React, { useState, useMemo } from 'react';
import { X, Trash2 } from 'lucide-react';
import { matchTags } from '../../lib/social-tags';
import SocialTagImport from './SocialTagImport';

// The tag book screen: the saved @ shortcuts. List, search, add, edit, delete. Nothing is looked up on Instagram or Facebook.
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
const blank = { display: '', aliases: '', instagram: '', facebook_name: '', note: '' };
export default function SocialTagBook({ tags, tagsMissing, api, onChanged, onClose }) {
  const [q, setQ] = useState('');
  const [form, setForm] = useState(null);      // { id?, display, aliases (text), instagram, facebook_name, note }
  const [msg, setMsg] = useState(null);
  const [importing, setImporting] = useState(false);   // the import-from-Instagram-export screen
  const [show, setShow] = useState('all');             // all | mine | imported
  const shown = useMemo(() => { const pool = tags.filter((t) => show === 'all' || (show === 'imported' ? t.imported : !t.imported)); return q.trim() ? matchTags(pool, q, 200) : [...pool].sort((a, b) => (a.imported ? 1 : 0) - (b.imported ? 1 : 0) || a.display.localeCompare(b.display)); }, [tags, q, show]);
  const save = async () => {
    setMsg(null);
    const d = await api({ action: 'tag_save', id: form.id || null, tag: { ...form, aliases: form.aliases } });
    if (d && d.ok) { setForm(null); await onChanged(); setMsg({ kind: 'ok', text: 'Saved.' }); } else setMsg({ kind: 'bad', text: (d && d.error) || 'That did not save.' });
  };
  const del = async (t) => {
    if (!window.confirm(`Remove "${t.display}" from the tag book? Posts already written keep their text.`)) return;
    const d = await api({ action: 'tag_delete', id: t.id }); if (d && d.ok) await onChanged(); else setMsg({ kind: 'bad', text: (d && d.error) || 'That did not delete.' });
  };
  const edit = (t) => setForm({ id: t.id, display: t.display, aliases: (t.aliases || []).join(', '), instagram: t.instagram || '', facebook_name: t.facebook_name || '', note: t.note || '' });
  const field = 'w-full p-2 rounded-lg border border-zinc-300 text-sm';
  return (
    <div data-tag-book className="fixed inset-0 z-[900] bg-black/40 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl p-6 my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1"><h2 className="text-2xl font-black italic uppercase">Tag book</h2><button onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <p className="text-[11px] text-zinc-600 mb-4">Your saved @ shortcuts. In a caption, type @ and the name you know it by (or one of its other words) and pick it. Instagram gets the handle; the Facebook version gets the Page name.</p>
        {tagsMissing && <div className="mb-4 p-3 rounded-xl bg-red-600 text-white font-bold text-sm">The tag book table does not exist yet. Run SOCIAL_TAGS_TABLE.sql once in Supabase (SQL Editor), then reload this tab.</div>}
        {msg && <div className={`mb-3 p-2 rounded-lg text-xs font-bold ${msg.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-600 text-white'} whitespace-pre-wrap`}>{msg.text}</div>}
        {!form && <div className="flex gap-2 mb-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, other words or handle" className="flex-grow p-2 rounded-lg border border-zinc-300 text-sm" />
          <select value={show} onChange={(e) => setShow(e.target.value)} className="p-2 rounded-lg border border-zinc-300 text-xs font-bold"><option value="all">All</option><option value="mine">Mine</option><option value="imported">Imported</option></select>
          <button disabled={tagsMissing} onClick={() => setImporting(true)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Import from Instagram export</button>
          <button disabled={tagsMissing} onClick={() => setForm({ ...blank })} className={`${btn} bg-black text-white border-black`}>Add</button>
        </div>}
        {form && (
          <div className="mb-4 p-4 rounded-2xl border border-zinc-300 bg-zinc-50 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[10px] font-black uppercase text-zinc-600">Name you know it by<input value={form.display} onChange={(e) => setForm({ ...form, display: e.target.value })} placeholder="DT Swiss" className={`${field} mt-1 font-normal normal-case text-zinc-900`} /></label>
            <label className="text-[10px] font-black uppercase text-zinc-600">Other words that find it (commas)<input value={form.aliases} onChange={(e) => setForm({ ...form, aliases: e.target.value })} placeholder="DT, dt swiss bikes" className={`${field} mt-1 font-normal normal-case text-zinc-900`} /></label>
            <label className="text-[10px] font-black uppercase text-zinc-600">Instagram handle (no @)<input value={form.instagram} onChange={(e) => setForm({ ...form, instagram: e.target.value })} placeholder="dtswiss_bikes" className={`${field} mt-1 font-normal normal-case text-zinc-900`} /></label>
            <label className="text-[10px] font-black uppercase text-zinc-600">Facebook Page name<input value={form.facebook_name} onChange={(e) => setForm({ ...form, facebook_name: e.target.value })} placeholder="DT Swiss" className={`${field} mt-1 font-normal normal-case text-zinc-900`} /></label>
            <label className="text-[10px] font-black uppercase text-zinc-600 sm:col-span-2">Note<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={`${field} mt-1 font-normal normal-case text-zinc-900`} /></label>
            <div className="sm:col-span-2 flex gap-2"><button onClick={save} className={`${btn} bg-black text-white border-black`}>{form.id ? 'Save changes' : 'Add to the tag book'}</button><button onClick={() => { setForm(null); setMsg(null); }} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Cancel</button></div>
          </div>
        )}
        <div className="border border-zinc-200 rounded-2xl divide-y divide-zinc-100">
          {shown.length === 0 && <div className="p-4 text-sm text-zinc-600 font-bold">{tags.length ? 'Nothing matches.' : 'The tag book is empty. Press Add.'}</div>}
          {shown.map((t) => (
            <div key={t.id} className="p-3 flex flex-wrap items-center gap-x-4 gap-y-1">
              <div className="min-w-[140px] font-bold text-sm">{t.display}{t.imported && <span className="ml-2 text-[9px] font-black uppercase text-zinc-500 border border-zinc-300 rounded px-1">imported</span>}</div>
              <div className="text-sm text-zinc-700">{t.instagram ? '@' + t.instagram : <span className="text-zinc-500">no Instagram handle</span>}</div>
              <div className="text-xs text-zinc-600">{t.facebook_name ? 'Facebook: ' + t.facebook_name : 'Facebook: uses the name above'}</div>
              {(t.aliases || []).length > 0 && <div className="text-[11px] text-zinc-500">also: {t.aliases.join(', ')}</div>}
              <div className="ml-auto flex items-center gap-2 text-[11px] text-zinc-500"><span>used {t.times_used || 0}x</span><button onClick={() => edit(t)} className="px-2 py-1 rounded border border-zinc-300 font-black uppercase text-[10px] text-zinc-700">Edit</button><button onClick={() => del(t)} aria-label="Delete" className="p-1 rounded border border-red-200 text-red-600"><Trash2 size={12} /></button></div>
            </div>
          ))}
        </div>
      </div>
      {importing && <SocialTagImport tags={tags} api={api} onChanged={onChanged} onClose={() => setImporting(false)} />}
    </div>
  );
}
