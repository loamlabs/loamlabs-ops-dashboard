import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { RefreshCcw, Play, Pause, Upload, Trash2, Copy, Volume2, AlertTriangle } from 'lucide-react';

// Hub Sound: the sound clip of each rear hub model (the main product). Reads: the library's rear hubs + three fields from Shopify, in one request when the tab opens.
// Changes (upload, replace, mark, remove) go through /api/hub-sound and need the server switch HUB_SOUND_WRITE_ENABLED=on.
const H = require('../../lib/hub-sound');
const btn = 'px-3 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40 disabled:cursor-not-allowed';
const LOCKED = ' opacity-40 cursor-not-allowed';   // looks disabled but still answers a click with a message
const NOTE_STYLE = { ok: 'bg-emerald-50 text-emerald-800', warn: 'bg-amber-50 text-amber-900', info: 'bg-sky-50 text-sky-900', bad: 'bg-red-600 text-white' };
const WRAP = 'whitespace-pre-wrap min-w-0 [overflow-wrap:anywhere]';
const CHIP_STYLE = { mine: 'bg-emerald-100 text-emerald-800', borrowed: 'bg-amber-100 text-amber-800', none: 'bg-red-100 text-red-700', not_needed: 'bg-zinc-200 text-zinc-600' };

/** length of a chosen clip in seconds, read in the browser (0 if the browser cannot tell) */
function clipSeconds(file) {
  return new Promise((resolve) => {
    try { const a = new Audio(); const url = URL.createObjectURL(file); a.preload = 'metadata'; a.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(Number.isFinite(a.duration) ? a.duration : 0); }; a.onerror = () => { URL.revokeObjectURL(url); resolve(0); }; a.src = url; } catch (e) { resolve(0); }
  });
}

export default function HubSound({ getAuth }) {
  const [view, setView] = useState(null);          // { rows, counts, enabled, fieldsReady, ... }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');            // product id being changed
  const [note, setNote] = useState(null);          // { kind: 'ok' | 'bad' | 'warn', text }
  const [chip, setChip] = useState('all');
  const [search, setSearch] = useState('');
  const [playing, setPlaying] = useState('');
  const audioRef = useRef(null);
  const [copyFrom, setCopyFrom] = useState(null);   // the row whose clip is being copied
  const [picked, setPicked] = useState({});
  const [rowNote, setRowNote] = useState(null);     // { id, kind, text, raw }: the message shown right at the row that was clicked
  const [ticks, setTicks] = useState({});           // 'No sound needed' boxes ticked at once, before the save is confirmed
  const pickFor = useRef(null); const fileInput = useRef(null);

  const call = useCallback(async (body) => {
    const res = await fetch('/api/hub-sound', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': getAuth() }, body: JSON.stringify(body) }
      : { headers: { 'x-dashboard-auth': getAuth() } });
    const data = await res.json().catch(() => ({ error: 'The server sent no readable answer.' }));
    return { ok: res.ok, data };
  }, [getAuth]);

  const load = useCallback(async () => {
    setError('');
    const { ok, data } = await call(null);
    if (ok) setView(data); else setError(data.error || 'Could not load the hubs.');
  }, [call]);
  useEffect(() => { load(); return () => { if (audioRef.current) audioRef.current.pause(); }; }, [load]);

  const rows = view ? view.rows : [];
  const counts = view ? view.counts : { mine: 0, borrowed: 0, none: 0, not_needed: 0, all: 0 };
  const shown = useMemo(() => H.filterList(rows, { chip, search }), [rows, chip, search]);
  const off = view && !view.enabled;
  const lock = H.lockReason(view);
  // one message right at the row; a Shopify error is explained in plain words first, the raw text below it
  const say = (r, kind, text, raw) => { const e = kind === 'bad' ? H.explainError(text) : { plain: text, raw: raw || '' }; setRowNote({ id: r.id, kind, text: e.plain, raw: e.raw }); };
  const guard = (r) => { if (lock) { say(r, 'warn', lock); return true; } return false; };

  const play = (r) => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (playing === r.id) { setPlaying(''); return; }
    if (!r.url) { setNote({ kind: 'bad', text: 'This clip has no playable link yet (the store app may need the read_files permission, or the file is still processing).' }); return; }
    const a = new Audio(r.url); audioRef.current = a; setPlaying(r.id); a.onended = () => setPlaying(''); a.onerror = () => { setPlaying(''); setNote({ kind: 'bad', text: 'The clip could not be played.' }); }; a.play().catch(() => setPlaying(''));
  };

  const act = async (r, body, okText) => {
    if (guard(r)) return false;
    setBusy(r.id); setNote(null); setRowNote(null);
    const { data } = await call({ ...body, productId: r.id });
    setBusy('');
    if (data.ok) { say(r, 'ok', okText); await load(); return true; }
    say(r, 'bad', data.message || data.error || 'The change failed.'); return false;
  };

  const openCopy = (r) => {
    if (guard(r)) return;
    const t = H.copyTargets(rows, r); setPicked(Object.fromEntries(t.filter((x) => x.twin).map((x) => [x.id, true]))); setCopyFrom(r);
  };
  const doCopy = async () => {
    const r = copyFrom, targets = H.copyTargets(rows, r).filter((x) => picked[x.id]);
    if (!targets.length) { say(r, 'bad', 'Tick at least one hub to copy to.'); return; }
    const replacing = targets.filter((x) => x.hasSound);
    const msg = `Copy the clip of ${r.title} to:\n${targets.map((x) => '- ' + x.title + (x.hasSound ? '  (its clip will be REPLACED)' : '')).join('\n')}\n\nThe same file is used; nothing is uploaded again.`;
    if (!window.confirm(msg)) return;
    setBusy(r.id); setNote(null); setRowNote(null);
    const { data } = await call({ action: 'copy', productId: r.id, targets: targets.map((x) => x.id), confirmReplace: replacing.length > 0 });
    setBusy(''); setCopyFrom(null);
    if (data.ok) { say(r, 'ok', `${r.title}: clip copied to ${data.copied} hub${data.copied === 1 ? '' : 's'}, marked ${data.source === 'mine' ? 'Mine' : 'Borrowed'}.`); await load(); }
    else say(r, 'bad', data.message || data.error || 'The copy failed.');
  };

  // the switch is checked BEFORE the file picker opens, so nobody picks a file for nothing
  const chooseFile = (r) => { if (guard(r)) return; setRowNote(null); pickFor.current = r; if (fileInput.current) { fileInput.current.value = ''; fileInput.current.click(); } };
  const onFile = async (e) => {
    const input = e.target, file = input.files && input.files[0], r = pickFor.current;
    if (!file || !r) { say(r || { id: '' }, 'warn', 'No file was chosen. Nothing was uploaded.'); return; }
    const chk = H.checkFile({ name: file.name, size: file.size, type: file.type });
    if (!chk.ok) { say(r, 'bad', `${file.name}: ${chk.error} Nothing was uploaded.`); input.value = ''; return; }
    const secs = await clipSeconds(file), warn = H.lengthWarning(secs);
    if (warn && !window.confirm(`${r.title}: ${warn}\n\nUpload it anyway?`)) { say(r, 'warn', `${file.name}: not uploaded (${Math.round(secs)} seconds is longer than the 15 seconds that is best).`); input.value = ''; return; }
    if (r.hasSound && !window.confirm(`${r.title} already has a clip. Replace it with ${file.name}?`)) { say(r, 'warn', 'Not replaced.'); input.value = ''; return; }
    if (guard(r)) { input.value = ''; return; }
    setBusy(r.id); setNote(null); say(r, 'info', `Uploading ${file.name} (${Math.round(file.size / 1024)} KB)...`);
    try {
      const st = await call({ action: 'stage', productId: r.id, filename: file.name, size: file.size, mime: file.type || chk.mime });
      if (!st.data.ok) throw new Error(st.data.message || st.data.error || 'Could not prepare the upload.');
      say(r, 'info', `Uploading ${file.name}... sending the file to Shopify.`);
      const t = st.data.target, form = new FormData();
      (t.parameters || []).forEach((p) => form.append(p.name, p.value)); form.append('file', file);
      const up = await fetch(t.url, { method: 'POST', body: form });
      if (!up.ok) throw new Error(`The file was not accepted by the upload address (HTTP ${up.status}).`);
      say(r, 'info', `Uploading ${file.name}... saving it on the hub.`);
      const at = await call({ action: 'attach', productId: r.id, resourceUrl: t.resourceUrl, filename: file.name, source: r.source || 'borrowed', confirmReplace: r.hasSound });
      if (!at.data.ok) throw new Error(at.data.message || at.data.error || 'The clip was uploaded but not attached.');
      await load();
      say(r, 'ok', `${r.title}: clip saved. It is marked ${at.data.source === 'mine' ? 'My recording' : 'Borrowed'}; press Mine or Borrowed if that is wrong.`);
    } catch (err) { say(r, 'bad', `${file.name}: ${err.message}`); }
    setBusy(''); input.value = '';   // reset, so the same file can be picked twice in a row
  };

  const copyNames = async () => {
    const text = H.namesText(shown);
    try { await navigator.clipboard.writeText(text); setNote({ kind: 'ok', text: `Copied ${shown.length} name${shown.length === 1 ? '' : 's'}.` }); } catch (e) { setNote({ kind: 'bad', text: 'The browser did not allow copying.' }); }
  };

  const define = async () => {
    if (!window.confirm('Create the missing Hub Sound fields in Shopify (3 product fields, readable by the store)?')) return;
    setNote(null); const { data } = await call({ action: 'define' });
    if (data.ok) { setNote({ kind: 'ok', text: `Created: ${(data.created || []).join(', ') || 'nothing was missing'}.` }); await load(); } else setNote({ kind: 'bad', text: data.message || data.error || 'Could not create the fields.' });
  };

  if (error) return <div className="p-8 text-red-600 font-bold text-sm">{error} <button className={`${btn} ml-2 border-zinc-300`} onClick={load}>Try again</button></div>;
  if (!view) return <div className="p-10 text-[10px] font-black uppercase tracking-widest text-zinc-400">Loading the hubs...</div>;

  return (
    <div className="animate-in fade-in duration-300">
      <input ref={fileInput} type="file" accept=".mp3,.m4a,.wav,audio/*" className="hidden" onChange={onFile} />
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-4xl font-black tracking-tight text-zinc-900 uppercase italic">Hub Sound</h1>
          <div className="text-[11px] font-black text-zinc-600 uppercase tracking-widest mt-1">One clip per rear hub model. mp3, m4a or wav, up to 2 MB, about 15 seconds or less.</div>
        </div>
        <button onClick={load} title="Read the hubs again" className={`${btn} border-zinc-300 bg-white`}><RefreshCcw size={12} className="inline mr-1" /> Refresh</button>
      </div>

      {off && <div className="mb-4 p-4 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-900 font-bold">Uploads and changes are switched off. You can look at everything and play clips, but nothing can be saved until the Vercel variable HUB_SOUND_WRITE_ENABLED is set to on.</div>}
      {!view.fieldsReady && (
        <div className="mb-4 p-4 rounded-2xl bg-red-50 border border-red-300 text-xs text-red-800 font-bold">
          <AlertTriangle size={14} className="inline mr-1" /> These product fields do not exist in Shopify yet: {view.missingFields.join(', ')}. Create them (type, name and storefront access are listed in the report), or press the button when changes are switched on.
          <button onClick={define} disabled={off} className={`${btn} ml-3 border-red-400 bg-white`}>Create the fields</button>
        </div>
      )}
      {!view.canUpload && <div className={`mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-300 text-[12px] text-amber-900 font-bold ${WRAP}`}>{H.scopeNotice(view)}</div>}
      {note && <div className={`mb-4 p-3 rounded-2xl text-xs font-bold ${WRAP} ${NOTE_STYLE[note.kind] || NOTE_STYLE.bad}`}>{note.text}</div>}

      <div className="grid grid-cols-4 gap-3 mb-6">
        {['mine', 'borrowed', 'none', 'not_needed'].map((k) => (
          <div key={k} className="bg-white rounded-2xl border border-zinc-200 p-4"><div className="text-3xl font-black italic">{counts[k]}</div><div className="text-[10px] font-black uppercase text-zinc-400 tracking-widest">{k === 'mine' ? 'My recordings' : H.CHIP_LABELS[k]}</div></div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {H.CHIPS.map((k) => (
          <button key={k} onClick={() => setChip(k)} className={`${btn} ${chip === k ? 'bg-black text-white border-black' : 'bg-white border-zinc-300 text-zinc-600'}`}>{H.CHIP_LABELS[k]} ({counts[k]})</button>
        ))}
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search maker or hub" className="ml-auto p-2 px-3 rounded-xl border border-zinc-300 text-xs w-64" />
        <button onClick={copyNames} title="Copy the names in this list as plain text" className={`${btn} border-zinc-300 bg-white`}><Copy size={12} className="inline mr-1" /> Copy names ({shown.length})</button>
      </div>

      <div className="bg-white rounded-3xl border border-zinc-200 overflow-hidden">
        {shown.length === 0 && <div className="p-8 text-zinc-400 text-sm font-bold">No hubs in this list.</div>}
        {shown.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 p-4 border-b border-zinc-100 last:border-0">
            <div className="w-40 text-[10px] font-black uppercase text-zinc-500 tracking-widest">{r.vendor}{r.system && <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">System</span>}</div>
            <div className="flex-grow min-w-[260px] font-bold text-sm text-zinc-900">{r.title}</div>
            <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase ${CHIP_STYLE[r.status]}`}>{H.CHIP_LABELS[r.status]}</span>
            <button disabled={!r.hasSound} onClick={() => play(r)} className={`${btn} border-zinc-300 bg-white`} title={r.hasSound ? 'Play the clip' : 'No clip'}>{playing === r.id ? <Pause size={12} className="inline" /> : <Play size={12} className="inline" />}</button>
            <button disabled={busy === r.id} onClick={() => chooseFile(r)} title={lock || (r.hasSound ? 'Replace the clip' : 'Upload a clip')} className={`${btn} border-zinc-300 bg-white${lock ? LOCKED : ''}`}><Upload size={12} className="inline mr-1" />{r.hasSound ? 'Replace' : 'Upload'}</button>
            <button disabled={!r.hasSound || busy === r.id} onClick={() => openCopy(r)} title={lock || 'Copy this clip to another hub (the same file is used)'} className={`${btn} border-zinc-300 bg-white${lock ? LOCKED : ''}`}><Copy size={12} className="inline mr-1" />Copy clip to...</button>
            <div className="flex rounded-xl overflow-hidden border border-zinc-300">
              {H.SOURCES.map((s) => <button key={s} disabled={!r.hasSound || busy === r.id} title={lock || (s === 'mine' ? 'Mark as my own recording' : 'Mark as borrowed')} onClick={() => r.source !== s && act(r, { action: 'source', source: s }, `${r.title}: marked ${s === 'mine' ? 'Mine' : 'Borrowed'}.`)} className={`px-3 py-2 text-[10px] font-black uppercase disabled:opacity-40 disabled:cursor-not-allowed ${lock ? LOCKED : ''} ${r.source === s ? 'bg-black text-white' : 'bg-white text-zinc-700'}`}>{s === 'mine' ? 'Mine' : 'Borrowed'}</button>)}
            </div>
            <label title={lock || 'Tick when this hub needs no sound'} className={`flex items-center gap-1 text-[10px] font-black uppercase text-zinc-600 ${lock ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}><input type="checkbox" checked={ticks[r.id] !== undefined ? ticks[r.id] : r.notNeeded} disabled={busy === r.id} onChange={async (e) => {
              const v = e.target.checked;
              if (guard(r)) return;   // switched off or no fields: stays unticked and says why
              setTicks((t) => ({ ...t, [r.id]: v }));   // ticks at once
              const ok = await act(r, { action: 'not_needed', value: v }, `${r.title}: ${v ? 'no sound needed' : 'sound needed again'}.`);
              setTicks((t) => { const n = { ...t }; delete n[r.id]; return n; });   // saved: the list shows the real value; failed: it unticks
              if (!ok) return;
            }} /> No sound needed</label>
            <button disabled={!r.hasSound || busy === r.id} onClick={() => !guard(r) && window.confirm(`Remove the clip from ${r.title}?`) && act(r, { action: 'remove' }, `${r.title}: clip removed.`)} className={`${btn} border-red-300 text-red-600 bg-white${lock ? LOCKED : ''}`} title={lock || 'Remove sound'}><Trash2 size={12} className="inline mr-1" />Remove</button>
            {rowNote && rowNote.id === r.id && <div className={`basis-full p-3 rounded-xl text-xs font-bold ${WRAP} ${NOTE_STYLE[rowNote.kind] || NOTE_STYLE.bad}`} role="status">{rowNote.text}{rowNote.raw && <div className="mt-1 font-mono font-normal text-[11px] opacity-90">{rowNote.raw}</div>}</div>}
          </div>
        ))}
      </div>
      {copyFrom && (
        <div className="fixed inset-0 z-[1000] bg-black/40 flex items-center justify-center p-4" onClick={() => setCopyFrom(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl p-6 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Copy clip to...</div>
            <div className="text-lg font-black mb-1">{copyFrom.title}</div>
            <div className="text-[11px] text-zinc-500 mb-3">The same clip file is used (nothing is uploaded again) and the Mine / Borrowed mark is copied. The likely twin is ticked.</div>
            <div className="overflow-y-auto border border-zinc-200 rounded-2xl divide-y divide-zinc-100">
              {H.copyTargets(rows, copyFrom).map((x) => (
                <label key={x.id} className="flex items-center gap-3 p-3 cursor-pointer hover:bg-zinc-50">
                  <input type="checkbox" checked={!!picked[x.id]} onChange={(e) => setPicked((p) => ({ ...p, [x.id]: e.target.checked }))} />
                  <div className="flex-grow"><div className="text-[10px] font-black uppercase text-zinc-400 tracking-widest">{x.vendor}{x.system ? ' · System' : ''}{x.twin ? ' · likely twin' : ''}</div><div className="text-sm font-bold">{x.title}</div></div>
                  <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase ${CHIP_STYLE[x.status]}`}>{H.CHIP_LABELS[x.status]}</span>
                </label>
              ))}
            </div>
            <div className="mt-4 flex gap-2"><button onClick={doCopy} className={`${btn} bg-black text-white border-black`}>Copy to {Object.values(picked).filter(Boolean).length} hub(s)</button><button onClick={() => setCopyFrom(null)} className={`${btn} ml-auto border-zinc-300 bg-white`}>Cancel</button></div>
          </div>
        </div>
      )}
      <div className="mt-3 text-[10px] text-zinc-400 font-bold uppercase tracking-widest"><Volume2 size={11} className="inline mr-1" />Borrowed clips play for customers until you replace them with your own recording.</div>
    </div>
  );
}
