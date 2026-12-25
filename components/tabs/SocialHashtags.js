import React, { useState } from 'react';
import { cleanHashtag, nextHashtags, hashtagSettingWarning, SUGGESTED_HASHTAGS, HASHTAG_LIMIT } from '../../lib/social-tags';

// Default hashtags: PINNED (the same on every post) plus a rotating POOL (round robin) so a new post gets up to 5 in total.
// Saved with the other Social settings; the rotation position is kept by the server and moves only when a new post is first saved.
function ListEditor({ title, note, list, setList }) {
  const [word, setWord] = useState('');
  const add = () => { const h = cleanHashtag(word); if (!h) return; if (!list.some((x) => x.toLowerCase() === h.toLowerCase())) setList([...list, h]); setWord(''); };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; setList(n); };
  return (
    <div className="mb-4">
      <div className="text-[11px] font-black uppercase text-zinc-600">{title}</div>
      <div className="text-[11px] text-zinc-500 mb-1">{note}</div>
      <ol className="mb-2 space-y-1 max-h-48 overflow-y-auto">
        {list.map((h, i) => (
          <li key={h} className="flex items-center gap-2 text-sm"><span className="w-5 text-[10px] text-zinc-400">{i + 1}</span><span className="font-bold flex-1">{h}</span>
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="px-2 border rounded text-xs">Up</button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} className="px-2 border rounded text-xs">Down</button>
            <button type="button" onClick={() => setList(list.filter((x) => x !== h))} className="px-2 border rounded text-xs text-red-700">Remove</button></li>
        ))}
        {!list.length && <li className="text-xs text-zinc-500">Empty.</li>}
      </ol>
      <div className="flex gap-2"><input value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { add(); e.preventDefault(); } }} placeholder="#hashtag" spellCheck={false} className="flex-1 p-2 rounded border border-zinc-300 text-sm" /><button type="button" onClick={add} className="px-3 rounded border text-xs font-black uppercase">Add</button></div>
    </div>
  );
}

export default function SocialHashtags({ setting, onSave, onClose }) {
  const [on, setOn] = useState(setting.on !== false);
  const [pinned, setPinned] = useState(setting.pinned || []);
  const [pool, setPool] = useState(setting.pool || []);
  const [slots, setSlots] = useState(Number.isInteger(setting.slots) ? setting.slots : 2);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const draft = { on, pinned, pool, slots, next: setting.next || 0 };
  const nextSet = nextHashtags(draft).tags;
  const warn = hashtagSettingWarning(draft);
  const loadSuggested = () => {
    if (!window.confirm('Fill both lists with the suggested hashtags? This replaces what is in the two lists on screen. Nothing is saved until you press Save.')) return;
    setPinned(SUGGESTED_HASHTAGS.pinned); setPool(SUGGESTED_HASHTAGS.pool); setSlots(2);
  };
  const save = async () => { setBusy(true); setErr(''); const d = await onSave({ on, pinned, pool, slots }); setBusy(false); if (d && d.ok) onClose(); else setErr((d && d.error) || 'That did not save.'); };
  return (
    <div data-hashtags-dialog className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl p-5 w-full max-w-lg shadow-xl max-h-[92vh] overflow-y-auto">
        <div className="text-sm font-black uppercase mb-2">Default hashtags</div>
        <label className="text-[11px] font-bold text-zinc-700 flex items-center gap-2 mb-3"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Add them at the bottom of every new post</label>
        <ListEditor title="Always on (pinned)" note="The same on every post." list={pinned} setList={setPinned} />
        <label className="text-[11px] font-bold text-zinc-700 flex items-center gap-2 mb-4">Pinned slots <input type="number" min="0" max="10" value={slots} onChange={(e) => setSlots(Math.min(10, Math.max(0, parseInt(e.target.value, 10) || 0)))} className="w-14 p-1 rounded border border-zinc-300 text-sm" /> <span className="font-normal text-zinc-500">(how many of the pinned list every post uses)</span></label>
        <ListEditor title="Rotating pool" note={`Ranked list. Each new post takes the next few, enough to reach ${HASHTAG_LIMIT} in total with the pinned ones, then moves on.`} list={pool} setList={setPool} />
        <div data-next-hashtags className="mb-2 p-2 rounded-lg bg-zinc-50 border border-zinc-200 text-[12px]"><span className="font-black uppercase text-zinc-500">Next post gets: </span>{on ? (nextSet.length ? nextSet.join(' ') : 'no hashtags yet') : 'nothing (the box above is off)'}</div>
        {warn && <div className="text-xs font-bold text-amber-700 bg-amber-100 rounded px-2 py-1 mb-2">{warn}</div>}
        <div className="text-[11px] text-zinc-500 mb-3">Instagram takes {HASHTAG_LIMIT} hashtags per post; the post window warns when there are more. Search each tag in the Instagram app before you first use it.</div>
        {err && <div className="text-xs font-bold text-red-600 mb-2">{err}</div>}
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={save} className="px-4 py-2 rounded-lg bg-black text-white text-[10px] font-black uppercase">Save</button><button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-zinc-300 text-[10px] font-black uppercase">Cancel</button><button type="button" onClick={loadSuggested} className="ml-auto px-4 py-2 rounded-lg border border-zinc-300 text-[10px] font-black uppercase">Load suggested list</button></div>
      </div>
    </div>
  );
}
