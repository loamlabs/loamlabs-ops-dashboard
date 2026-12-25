import React, { useState } from 'react';
import { cleanHashtag, HASHTAG_LIMIT } from '../../lib/social-tags';

// Default hashtags: an ordered list added at the bottom of every NEW post, with an on/off switch. Saved with the other Social settings.
export default function SocialHashtags({ setting, onSave, onClose }) {
  const [on, setOn] = useState(setting.on !== false);
  const [list, setList] = useState(setting.list || []);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const add = () => { const h = cleanHashtag(word); if (!h) return; if (!list.some((x) => x.toLowerCase() === h.toLowerCase())) setList([...list, h]); setWord(''); };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; setList(n); };
  const save = async () => { setBusy(true); setErr(''); const d = await onSave({ on, list }); setBusy(false); if (d && d.ok) onClose(); else setErr((d && d.error) || 'That did not save.'); };
  return (
    <div data-hashtags-dialog className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl p-5 w-full max-w-md shadow-xl">
        <div className="text-sm font-black uppercase mb-2">Default hashtags</div>
        <label className="text-[11px] font-bold text-zinc-700 flex items-center gap-2 mb-3"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Add them at the bottom of every new post</label>
        <ol className="mb-3 space-y-1">
          {list.map((h, i) => (
            <li key={h} className="flex items-center gap-2 text-sm"><span className="font-bold flex-1">{h}</span>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="px-2 border rounded text-xs">Up</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} className="px-2 border rounded text-xs">Down</button>
              <button type="button" onClick={() => setList(list.filter((x) => x !== h))} className="px-2 border rounded text-xs text-red-700">Remove</button></li>
          ))}
          {!list.length && <li className="text-xs text-zinc-500">The list is empty. Add hashtags below.</li>}
        </ol>
        <div className="flex gap-2 mb-2"><input value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { add(); e.preventDefault(); } }} placeholder="#hashtag" spellCheck={false} className="flex-1 p-2 rounded border border-zinc-300 text-sm" /><button type="button" onClick={add} className="px-3 rounded border text-xs font-black uppercase">Add</button></div>
        <div className="text-[11px] text-zinc-500 mb-3">Instagram takes {HASHTAG_LIMIT} hashtags per post; the post window warns when there are more.</div>
        {err && <div className="text-xs font-bold text-red-600 mb-2">{err}</div>}
        <div className="flex gap-2"><button type="button" disabled={busy} onClick={save} className="px-4 py-2 rounded-lg bg-black text-white text-[10px] font-black uppercase">Save</button><button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-zinc-300 text-[10px] font-black uppercase">Cancel</button></div>
      </div>
    </div>
  );
}
