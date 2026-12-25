import React, { useState, useMemo } from 'react';
import { X } from 'lucide-react';
import { parseFollowing, planImport, readZipEntry } from '../../lib/social-import';

// Import from Instagram's "Download your information" export (the .zip, following.json or following.html). The file is read in this browser;
// only the chosen handles are sent to the server. Nothing is looked up on Instagram. The list never goes to GitHub or a file.
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.zip')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const f = await readZipEntry(bytes, (n) => /following\.(json|html)$/i.test(n) && !/pending|recent|unfollow|close_friends|blocked/i.test(n));
    const fo = await readZipEntry(bytes, (n) => /followers_1\.(json|html)$/i.test(n));
    return { following: f ? f.text : '', followers: fo ? fo.text : '' };
  }
  const text = await file.text();
  return /followers/i.test(name) ? { following: '', followers: text } : { following: text, followers: '' };
}
export default function SocialTagImport({ tags, api, onChanged, onClose, lastBatch }) {
  const [rows, setRows] = useState(null);
  const [mutual, setMutual] = useState(null);
  const [layout, setLayout] = useState('');
  const [picked, setPicked] = useState(new Set());
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [batch, setBatch] = useState(lastBatch || '');
  const plan = useMemo(() => (rows ? planImport(rows, tags, mutual) : null), [rows, tags, mutual]);
  const shown = useMemo(() => (plan ? plan.items.filter((i) => !q.trim() || i.handle.includes(q.trim().toLowerCase().replace(/^@/, ''))) : []), [plan, q]);
  const choose = async (e) => {
    setMsg(null);
    try {
      let following = '', followers = '';
      for (const file of Array.from(e.target.files || [])) { const r = await readFile(file); following = following || r.following; followers = followers || r.followers; }
      const f = parseFollowing(following);
      if (!f.rows.length) { setMsg({ kind: 'bad', text: 'I could not find any accounts in that file. Pick the zip from Instagram, or following.json, or following.html.' }); return; }
      setRows(f.rows); setLayout(f.layout);
      setMutual(followers ? new Set(parseFollowing(followers).rows.map((r) => r.handle.toLowerCase())) : null);
      setPicked(new Set(planImport(f.rows, tags).items.map((i) => i.handle)));
    } catch (err) { setMsg({ kind: 'bad', text: 'That file could not be read: ' + err.message }); }
  };
  const toggle = (h) => setPicked((s) => { const n = new Set(s); n.has(h) ? n.delete(h) : n.add(h); return n; });
  const run = async () => {
    setBusy(true); setMsg(null);
    const d = await api({ action: 'tag_import', handles: [...picked] });
    setBusy(false);
    if (d && d.ok) { setBatch(d.batch); setRows(null); await onChanged(); setMsg({ kind: 'ok', text: `Imported ${d.added} accounts (${d.skipped} skipped because they were already there or not valid). You can undo this import below.` }); }
    else setMsg({ kind: 'bad', text: (d && d.error) || 'That did not import.' });
  };
  const undo = async () => {
    if (!window.confirm('Remove every account added by that import? Accounts you saved by hand, and imported accounts you edited into your own, stay only if they were not part of this batch.')) return;
    setBusy(true); const d = await api({ action: 'tag_import_undo', batch }); setBusy(false);
    if (d && d.ok) { setBatch(''); await onChanged(); setMsg({ kind: 'ok', text: `Removed ${d.removed} accounts.` }); } else setMsg({ kind: 'bad', text: (d && d.error) || 'That did not undo.' });
  };
  return (
    <div data-tag-import onClick={(e) => e.stopPropagation()} className="fixed inset-0 z-[950] bg-black/40 flex items-start justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl p-6 my-6">
        <div className="flex items-center justify-between mb-1"><h2 className="text-xl font-black italic uppercase">Import from Instagram export</h2><button onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <p className="text-[11px] text-zinc-600 mb-3">Pick the file from Instagram's "Download your information" (the .zip, or following.json or following.html; add followers_1.html too to see who follows you back). It is read here in your browser; only the accounts you tick are saved, with the handle as the name until you edit it.</p>
        {msg && <div className={`mb-3 p-2 rounded-lg text-xs font-bold ${msg.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-600 text-white'} whitespace-pre-wrap`}>{msg.text}</div>}
        <input type="file" multiple accept=".zip,.json,.html,.htm" onChange={choose} className="mb-3 text-sm" />
        {plan && (
          <div>
            <div data-import-counts className="mb-2 text-[12px] font-bold text-zinc-700">Found {plan.found} ({layout}) · already in the tag book {plan.existing} · new {plan.new} · duplicates {plan.duplicates} · bad rows {plan.bad}</div>
            <div className="flex gap-2 mb-2"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="flex-grow p-2 rounded-lg border border-zinc-300 text-sm" />
              <button type="button" onClick={() => setPicked(new Set(plan.items.map((i) => i.handle)))} className={`${btn} bg-white border-zinc-300`}>Select all</button>
              <button type="button" onClick={() => setPicked(new Set())} className={`${btn} bg-white border-zinc-300`}>Select none</button></div>
            <div className="border border-zinc-200 rounded-2xl divide-y divide-zinc-100 max-h-72 overflow-y-auto mb-3">
              {shown.map((i) => <label key={i.handle} className="p-2 flex items-center gap-3 text-sm"><input type="checkbox" checked={picked.has(i.handle)} onChange={() => toggle(i.handle)} /><span className="font-bold">@{i.handle}</span>{i.mutual && <span className="text-[10px] font-black uppercase text-emerald-700">follows you back</span>}<span className="ml-auto text-[11px] text-zinc-500">{i.date}</span></label>)}
              {!shown.length && <div className="p-3 text-sm text-zinc-500">Nothing to show.</div>}
            </div>
            <button disabled={busy || !picked.size} onClick={run} className={`${btn} bg-black text-white border-black`}>Import selected ({picked.size})</button>
          </div>
        )}
        {batch && <div className="mt-4 pt-3 border-t border-zinc-200 text-[11px] text-zinc-600">Last import in this window: <button disabled={busy} onClick={undo} className={`${btn} bg-white border-red-300 text-red-700 ml-2`}>Undo this import</button></div>}
      </div>
    </div>
  );
}
