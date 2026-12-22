import React, { useState, useRef, useMemo } from 'react';
import { matchTags, activeMention, applyTag, cleanRefs, facebookText, tagWarning } from '../../lib/social-tags';

// The caption box of the Social tab with the tag book: typing @ (or @ and letters) offers saved tags. A picked tag is written as @handle
// (the Instagram text) and remembered in `tagRefs` so the Facebook version can use the Page name. Nothing is looked up on Instagram.
export default function SocialCaptionBox({ value, refs, onChange, tags, tagsMissing, disabled, alsoFacebook, onAddTag, limits, placeholder }) {
  const ta = useRef(null);
  const [mention, setMention] = useState(null);   // { start, query }
  const [index, setIndex] = useState(0);
  const [adding, setAdding] = useState(null);     // { handle, fb } the mini form inside the popup
  const [err, setErr] = useState('');
  const matches = useMemo(() => (mention ? matchTags(tags, mention.query) : []), [mention, tags]);
  const shownRefs = useMemo(() => cleanRefs(refs).filter((r) => new RegExp(`(?<![\\w.])@${r.handle.replace(/[.]/g, '\\.')}(?![A-Za-z0-9._])`, 'i').test(value)), [refs, value]);
  const fb = facebookText(value, shownRefs);
  const warn = tagWarning(value);

  const emit = (caption, nextRefs) => onChange({ caption, tagRefs: cleanRefs(nextRefs) });
  const onText = (e) => {
    const caption = e.target.value, m = activeMention(caption, e.target.selectionStart);
    setMention(m); setIndex(0); setAdding(null); setErr('');
    emit(caption, shownRefs);
  };
  const pick = (tag) => {
    const r = applyTag(value, mention, tag, ta.current ? ta.current.selectionStart : undefined);
    emit(r.text, r.ref ? [...shownRefs.filter((x) => x.handle.toLowerCase() !== r.ref.handle.toLowerCase()), r.ref] : shownRefs);
    setMention(null); setAdding(null);
    setTimeout(() => { if (ta.current) { ta.current.focus(); ta.current.setSelectionRange(r.caret, r.caret); } }, 0);
  };
  const saveNew = async () => {
    setErr('');
    const d = await onAddTag({ display: mention.query.trim(), instagram: adding.handle, facebook_name: adding.fb });
    if (d && d.ok && d.tag) pick(d.tag); else setErr((d && d.error) || 'That did not save.');
  };
  const onKey = (e) => {
    if (!mention || adding) { if (adding && e.key === 'Escape') { setAdding(null); e.preventDefault(); } return; }
    const n = matches.length + (mention.query.trim() ? 1 : 0);   // the last row is "Add this to the tag book"
    if (e.key === 'ArrowDown') { setIndex((i) => (n ? (i + 1) % n : 0)); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { setIndex((i) => (n ? (i - 1 + n) % n : 0)); e.preventDefault(); }
    else if (e.key === 'Enter' && n) { index < matches.length ? pick(matches[index]) : setAdding({ handle: '', fb: '' }); e.preventDefault(); }
    else if (e.key === 'Escape') { setMention(null); e.preventDefault(); }
  };

  return (
    <div className="relative">
      <textarea ref={ta} data-caption disabled={disabled} value={value} onChange={onText} onKeyDown={onKey} onClick={(e) => setMention(activeMention(value, e.target.selectionStart))} onBlur={() => setTimeout(() => { setMention(null); }, 200)} rows={6} placeholder={placeholder} className="w-full p-3 rounded-xl border border-zinc-300 text-sm" />
      {mention && !disabled && (
        <div data-tag-popup className="absolute left-3 right-3 z-30 mt-1 bg-white border border-zinc-300 rounded-xl shadow-xl overflow-hidden text-sm">
          {tagsMissing && <div className="p-3 text-xs font-bold text-red-700">The tag book table does not exist yet. Run SOCIAL_TAGS_TABLE.sql once in Supabase.</div>}
          {!adding && matches.map((t, i) => (
            <button key={t.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(t)} onMouseEnter={() => setIndex(i)} className={`w-full text-left px-3 py-2 flex items-baseline gap-2 ${i === index ? 'bg-zinc-100' : ''}`}>
              <span className="font-bold">{t.display}</span>
              <span className="text-zinc-600">{t.instagram ? '@' + t.instagram : 'no Instagram handle yet'}</span>
              {t.facebook_name && <span className="ml-auto text-[11px] text-zinc-500">Facebook: {t.facebook_name}</span>}
            </button>
          ))}
          {!adding && !matches.length && !mention.query.trim() && !tagsMissing && <div className="p-3 text-xs text-zinc-500">The tag book is empty. Type a name after the @ to add one.</div>}
          {!adding && mention.query.trim() && !tagsMissing && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setAdding({ handle: '', fb: '' })} onMouseEnter={() => setIndex(matches.length)} className={`w-full text-left px-3 py-2 text-xs font-black uppercase text-blue-700 ${index === matches.length ? 'bg-zinc-100' : ''}`}>
              Add "{mention.query.trim()}" to the tag book
            </button>
          )}
          {adding && (
            <div className="p-3 space-y-2" onMouseDown={(e) => e.stopPropagation()}>
              <div className="text-xs font-black uppercase text-zinc-600">Add "{mention.query.trim()}" to the tag book</div>
              <input autoFocus value={adding.handle} onChange={(e) => setAdding({ ...adding, handle: e.target.value })} placeholder="Instagram handle (no @)" className="w-full p-2 rounded border border-zinc-300 text-sm" />
              <input value={adding.fb} onChange={(e) => setAdding({ ...adding, fb: e.target.value })} placeholder="Facebook Page name (optional)" className="w-full p-2 rounded border border-zinc-300 text-sm" />
              {err && <div className="text-xs font-bold text-red-600">{err}</div>}
              <div className="flex gap-2"><button type="button" onClick={saveNew} className="px-3 py-1.5 rounded-lg bg-black text-white text-[10px] font-black uppercase">Save and use</button><button type="button" onClick={() => setAdding(null)} className="px-3 py-1.5 rounded-lg border border-zinc-300 text-[10px] font-black uppercase">Cancel</button></div>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-4 text-[11px] font-bold mt-1 mb-2">
        {limits && <span className="text-zinc-500">Type @ to pick from the tag book.</span>}
        {warn && <span className="text-red-600">{warn}</span>}
      </div>
      {shownRefs.length > 0 && <div data-tag-chips className="flex flex-wrap gap-2 mb-2">{shownRefs.map((r) => <span key={r.handle} className="px-2 py-1 rounded-full bg-indigo-100 text-indigo-900 text-[11px] font-bold">{r.display || r.handle} → @{r.handle}{r.fb ? ` · Facebook: ${r.fb}` : ''}</span>)}</div>}
      {value.trim() && (shownRefs.length > 0 || alsoFacebook) && <div data-fb-preview className="mb-3 p-2 rounded-lg bg-zinc-50 border border-zinc-200 text-[11px] text-zinc-700 whitespace-pre-wrap"><span className="font-black uppercase text-zinc-500">Preview for Facebook{alsoFacebook ? '' : ' (the box below is not ticked)'}: </span>{fb}</div>}
    </div>
  );
}
