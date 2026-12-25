import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, Plus, X, Trash2, RefreshCcw, AlertTriangle } from 'lucide-react';
import { TYPES, LIMITS, analyzeCaption, scheduleProblems, mediaReady, changeKey, easternParts, easternToIso, easternLabel } from '../../lib/social';
import { withTone, editKey } from '../../lib/social-edit';
import { NAS_QUIET_MINUTES, RHYTHM } from '../../lib/social-rhythm';
import SocialPhotoEditor, { saveEditedUpload, nasEditPatch } from './SocialPhotoEditor';
import SocialLeaveDialog from './SocialLeaveDialog';
import SocialCaptionBox from './SocialCaptionBox';
import SocialTagBook from './SocialTagBook';
import SocialHashtags from './SocialHashtags';
import { defaultCaption } from '../../lib/social-tags';
import { matchTags } from '../../lib/social-tags';

// Social tab: a calendar of scheduled posts (Instagram first). Stage 1: the publisher is a MOCK, nothing is sent to Instagram.
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
const STATUS_STYLE = {
  draft: 'bg-zinc-100 text-zinc-600 border-zinc-300', scheduled: 'bg-blue-100 text-blue-800 border-blue-300', publishing: 'bg-amber-100 text-amber-800 border-amber-300', confirming: 'bg-amber-100 text-amber-800 border-amber-300',
  posted: 'bg-green-100 text-green-800 border-green-300', failed: 'bg-red-600 text-white border-red-700', missed: 'bg-red-100 text-red-800 border-red-400',
};
const STATUS_LABEL = { draft: 'Draft', scheduled: 'Scheduled', publishing: 'Going out', confirming: 'Going out', posted: 'Posted', failed: 'Failed', missed: 'Missed' };
const pad = (n) => String(n).padStart(2, '0');
const dayStr = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return dayStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
const weekdayOf = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const time12 = (iso) => { const l = easternLabel(iso); return l ? l.split(', ').pop() : ''; };
const dayTitle = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); };
const blank = (date, caption = '') => ({ id: null, status: 'draft', platform: 'instagram', date, time: '18:30', data: { type: 'photo', caption, firstComment: '', alsoFacebook: true, tagRefs: [], media: [] }, result: null });

export default function Social({ getAuth }) {
  const today = easternParts(new Date()).date;
  const [view, setView] = useState('month');
  const [anchor, setAnchor] = useState(today);              // a day inside the month / week shown
  const [info, setInfo] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState('');
  const [edit, setEdit] = useState(null);                   // the post being edited
  const [dragOver, setDragOver] = useState('');
  const [picker, setPicker] = useState(null);               // null = closed, otherwise the set of picked file names
  const [photoEdit, setPhotoEdit] = useState(null);         // the id of the photo open in the photo editor
  const [showHashtags, setShowHashtags] = useState(false);   // the default hashtags screen
  const [showTags, setShowTags] = useState(false);       // the tag book screen
  const [asking, setAsking] = useState(false);              // the "changes are not saved" popup
  const fileInput = useRef(null);
  const session = useRef({ start: '', uploads: [], closed: true, kept: '' });   // the open post window: how it looked when opened, and what it uploaded
  const pressedOutside = useRef(false);

  const range = useMemo(() => {
    if (view === 'week') { const start = addDays(anchor, -weekdayOf(anchor)); return { start, days: 7 }; }
    const [y, m] = anchor.split('-').map(Number); const first = dayStr(y, m, 1); const start = addDays(first, -weekdayOf(first));
    return { start, days: view === 'list' ? 62 : 42, month: m, year: y, listStart: first };
  }, [view, anchor]);

  // the page hands a new getAuth on every one of its redraws; kept in a ref, so a redraw does not load the posts again
  const authRef = useRef(getAuth);
  authRef.current = getAuth;
  const api = useCallback(async (body, query) => {
    const res = await fetch('/api/social' + (query || ''), body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': authRef.current() }, body: JSON.stringify(body) }
      : { headers: { 'x-dashboard-auth': authRef.current() } });
    return res.json().catch(() => ({ error: 'The server sent no readable answer.' }));
  }, []);

  // "somebody is using the Social tab": said while it is in front, at most once a minute, so the NAS job looks more often.
  // It goes to Vercel's cache only, not to the database.
  const saidHere = useRef(0);
  useEffect(() => {
    const here = () => {
      if (document.visibilityState !== 'visible' || Date.now() - saidHere.current < RHYTHM.HERE_EVERY_MS - 1000) return;
      saidHere.current = Date.now();
      api({ action: 'here' }).catch(() => {});
    };
    here();
    const timer = setInterval(here, 10 * 1000);
    document.addEventListener('visibilitychange', here);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', here); };
  }, [api]);

  const load = useCallback(async () => {
    const from = easternToIso(addDays(range.start, -1), '00:00'), to = easternToIso(addDays(range.start, range.days + 1), '00:00');
    const d = await api(null, `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    if (d.error) setNote({ kind: 'bad', text: d.error }); else setInfo(d);
  }, [api, range.start, range.days]);
  useEffect(() => { load(); }, [load]);

  const act = async (label, body, okText) => {
    setBusy(label); setNote(null);
    try {
      const d = await api(body);
      if (d.ok) { if (okText) setNote({ kind: 'ok', text: typeof okText === 'function' ? okText(d) : okText }); await load(); return d; }
      setNote({ kind: 'bad', text: d.error || 'That did not work.' });
    } catch (e) { setNote({ kind: 'bad', text: 'That did not work: ' + e.message }); }
    finally { setBusy(''); }
    return null;
  };

  const tags = (info && info.tags) || [];
  const tagsMissing = !!(info && info.tagsMissing);
  const hashtagSetting = (info && info.defaultHashtags) || { on: true, pinned: [], pool: [], slots: 2, next: 0 };
  const newPost = (d) => blank(d, defaultCaption(hashtagSetting));   // a new post starts with Facebook ticked and the default hashtags at the bottom
  const saveHashtags = async (h) => { const d = await api({ action: 'hashtags_save', hashtags: h }); if (d && d.ok) await load(); return d; };
  const addTag = async (tag) => { const d = await api({ action: 'tag_save', tag }); if (d && d.ok) await load(); return d; };
  const posts = (info && info.posts) || [];
  const byDay = useMemo(() => { const m = {}; posts.forEach((p) => { if (!p.scheduled_at) return; const d = easternParts(new Date(p.scheduled_at)).date; (m[d] = m[d] || []).push(p); }); Object.values(m).forEach((l) => l.sort((x, y) => (x.scheduled_at < y.scheduled_at ? -1 : 1))); return m; }, [posts]);
  const unscheduled = posts.filter((p) => !p.scheduled_at);

  const openWindow = (post) => { session.current = { start: changeKey(post), uploads: [], closed: false, kept: '' }; setEdit(post); setPicker(null); setPhotoEdit(null); setAsking(false); setNote(null); };
  const openPost = (p) => { const e = p.scheduled_at ? easternParts(new Date(p.scheduled_at)) : null; openWindow({ id: p.id, status: p.status, platform: p.platform, date: e ? e.date : today, time: e ? e.time : '18:30', data: JSON.parse(JSON.stringify({ firstComment: '', alsoFacebook: false, tagRefs: [], media: [], caption: '', ...p.data })), result: p.result }); };
  // once a window is closed: removes what it uploaded and no saved post uses (also a picture added and then removed, or replaced
  // by a newer edit). `s.kept` is the post as saved, if it was; the server checks every other post too. A NAS file is never touched.
  const discard = useCallback((s) => {
    const unused = s.uploads.filter((u) => !s.kept.includes(u));
    if (unused.length) api({ action: 'discard_uploads', urls: unused }).catch(() => {});
  }, [api]);
  const closeWindow = (savedPost) => {
    const s = session.current;
    s.closed = true; s.kept = savedPost ? JSON.stringify(savedPost.data) : '';
    discard(s);
    setEdit(null); setPicker(null); setPhotoEdit(null); setAsking(false);
  };
  // the same as `api`, and remembers what this window uploaded
  const windowApi = useCallback(async (body, query) => {
    const s = session.current, r = await api(body, query);
    if (body && body.action === 'upload_url' && r && r.ok && r.publicUrl) s.uploads.push(r.publicUrl);
    return r;
  }, [api]);
  const setData = (patch) => setEdit((e) => ({ ...e, data: { ...e.data, ...patch } }));
  const readOnly = edit && !['draft', 'scheduled', 'failed', 'missed'].includes(edit.status);

  const save = async (intent) => {
    const scheduled_at = easternToIso(edit.date, edit.time);
    const d = await act('save', { action: 'save', id: edit.id, intent, post: { platform: edit.platform, scheduled_at, data: edit.data } }, intent === 'schedule' ? `Scheduled for ${easternLabel(scheduled_at)} Eastern.` : 'Saved as a draft. It will not go out.');
    if (d) closeWindow(d.post);
  };

  const addFiles = async (files) => {
    const s = session.current;
    for (const file of files) {
      if (s.closed) break;
      const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : null;
      if (!kind) { setNote({ kind: 'bad', text: `"${file.name}" is not a picture or a video.` }); continue; }
      setBusy('upload');
      try {
        const u = await windowApi({ action: 'upload_url', name: file.name, type: file.type, size: file.size });
        if (!u.ok) { setNote({ kind: 'bad', text: u.error }); continue; }
        const put = await fetch(u.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type, 'x-upsert': 'false' }, body: file });
        if (!put.ok) { setNote({ kind: 'bad', text: `"${file.name}" could not be uploaded (${put.status}).` }); continue; }
        const noteText = kind === 'image' && file.type !== 'image/jpeg' ? 'Not a JPEG: Instagram takes JPEG only. Put the original in the NAS Social folder so it is converted.' : kind === 'image' && file.size > 8 * 1024 * 1024 ? 'Over 8 MB: Instagram refuses it. Put the original in the NAS Social folder so it is resized.' : '';
        if (s.closed) break;
        setEdit((e) => ({ ...e, data: { ...e.data, media: [...e.data.media, { id: 'm' + Math.random().toString(36).slice(2, 10), kind, name: file.name, url: u.publicUrl, thumb: kind === 'image' ? u.publicUrl : '', alt: '', source: 'upload', bytes: file.size, note: noteText }] } }));
      } catch (e) { setNote({ kind: 'bad', text: `"${file.name}" could not be uploaded: ${e.message}` }); }
      finally { setBusy(''); }
    }
    if (s.closed) discard(s);   // an upload that finished after the window was closed
  };
  // the photo editor is done: `patch` goes on the edited photo; `tone` (when "apply to all photos" was ticked) goes on every other photo of the post, each keeping its own crop
  const photoEdited = async (id, patch, tone) => {
    const type = edit.data.type, others = tone ? edit.data.media.filter((m) => m.kind === 'image' && m.id !== id) : [];
    const s = session.current;
    const put = (mid, p) => !s.closed && setEdit((e) => (e ? { ...e, data: { ...e.data, media: e.data.media.map((m) => (m.id === mid ? { ...m, ...p } : m)) } } : e));
    if (patch) put(id, patch);
    setPhotoEdit(null);
    if (!others.length) return;
    setBusy('editall'); setNote(null);
    try {
      for (const m of others) {
        if (s.closed) break;
        const next = withTone(m.edit, tone);
        if (editKey(next) === editKey(m.edit)) continue;
        put(m.id, m.source === 'nas' ? nasEditPatch(m, next, type) : await saveEditedUpload({ media: m, edit: next, postType: type, api: windowApi }));
      }
      if (!s.closed) setNote({ kind: 'ok', text: `The look was applied to all ${others.length + 1} photos. Each photo kept its own crop. Save the post to keep it.` });
    } finally { setBusy(''); if (s.closed) discard(s); }
  };
  const moveMedia = (i, by) => setEdit((e) => { const m = [...e.data.media]; const j = i + by; if (j < 0 || j >= m.length) return e; [m[i], m[j]] = [m[j], m[i]]; return { ...e, data: { ...e.data, media: m } }; });

  const chip = (p) => (
    <div key={p.id} draggable={['draft', 'scheduled', 'failed', 'missed'].includes(p.status)} onDragStart={(ev) => ev.dataTransfer.setData('text/post-id', p.id)} onClick={(ev) => { ev.stopPropagation(); openPost(p); }}
      title={`${STATUS_LABEL[p.status]} · ${TYPES[p.data.type]?.label || ''} · ${easternLabel(p.scheduled_at)}`} className={`mb-1 px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer truncate ${STATUS_STYLE[p.status] || STATUS_STYLE.draft}`}>
      {p.scheduled_at ? time12(p.scheduled_at) + ' ' : ''}{TYPES[p.data.type]?.label || 'Post'}{p.data.caption ? ': ' + p.data.caption.slice(0, 40) : ''}
    </div>
  );
  const dayCell = (d, tall) => {
    const inMonth = view !== 'month' || Number(d.split('-')[1]) === range.month;
    return (
      <div key={d} onClick={() => openWindow(newPost(d))} onDragOver={(ev) => { ev.preventDefault(); setDragOver(d); }} onDragLeave={() => setDragOver('')}
        onDrop={(ev) => { ev.preventDefault(); setDragOver(''); const id = ev.dataTransfer.getData('text/post-id'); if (id) act('move', { action: 'move', id, date: d }, 'Moved. The time of day stayed the same.'); }}
        className={`${tall ? 'min-h-[260px]' : 'min-h-[104px]'} p-2 border border-zinc-200 cursor-pointer ${inMonth ? 'bg-white' : 'bg-zinc-50'} ${dragOver === d ? 'ring-2 ring-blue-400' : ''} ${d === today ? 'outline outline-2 outline-black -outline-offset-2' : ''}`}>
        <div className={`text-[11px] font-black mb-1 ${inMonth ? 'text-zinc-700' : 'text-zinc-300'}`}>{Number(d.split('-')[2])}</div>
        {(byDay[d] || []).map(chip)}
      </div>
    );
  };

  const cap = edit ? analyzeCaption(edit.data.caption) : null;
  const fc = edit ? analyzeCaption(edit.data.firstComment) : null;
  const problems = edit ? scheduleProblems({ platform: edit.platform, scheduled_at: easternToIso(edit.date, edit.time), data: edit.data }, new Date()) : [];
  const typeInfo = edit ? TYPES[edit.data.type] : null;
  const dirty = !!edit && (changeKey(edit) !== session.current.start || busy === 'upload' || busy === 'editall');
  // the X, a click outside and Escape all come here; while a save, duplicate or delete is under way the window closes by itself
  const requestClose = () => { if (['save', 'dup', 'del'].includes(busy)) return; if (dirty) setAsking(true); else closeWindow(); };
  useEffect(() => {
    if (!edit) return undefined;
    const key = (ev) => {
      if (ev.key !== 'Escape' || ev.repeat || ev.isComposing || photoEdit || picker) return;   // the photo editor and the folder list keep their own buttons
      ev.preventDefault();
      if (asking) setAsking(false); else requestClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  // reload, closing the tab and Back (the window has no page address of its own, so Back leaves the dashboard): the browser asks
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (ev) => { ev.preventDefault(); ev.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const days = Array.from({ length: range.days }, (_, i) => addDays(range.start, i));
  const title = view === 'week' ? `Week of ${dayTitle(range.start).replace(/^\w+, /, '')}` : new Date(Date.UTC(range.year, range.month - 1, 1, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const step = (dir) => { if (view === 'week') setAnchor(addDays(anchor, 7 * dir)); else { const [y, m] = anchor.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + dir, 1)); setAnchor(dayStr(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)); } };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-4xl font-black tracking-tight text-zinc-900 uppercase italic">Social</h1>
          <div className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mt-1">Scheduled posts · Instagram · all times Eastern</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {['month', 'week', 'list'].map((v) => <button key={v} onClick={() => setView(v)} className={`${btn} ${view === v ? 'bg-black text-white border-black' : 'bg-white text-zinc-500 border-zinc-300'}`}>{v}</button>)}
          <button onClick={() => setShowTags(true)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Tag book</button>
          <button onClick={() => setShowHashtags(true)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Default hashtags</button>
          <button onClick={() => openWindow(newPost(today))} className={`${btn} bg-blue-600 text-white border-blue-600 flex items-center gap-1`}><Plus size={14} /> New post</button>
        </div>
      </div>

      {info && info.missingTable && <div className="mb-4 p-4 rounded-xl bg-red-600 text-white font-bold text-sm">The storage tables do not exist yet. Run SOCIAL_TABLES.sql once in Supabase (SQL Editor), then reload this page.</div>}
      {info && info.meta && (
        <div className="mb-4 p-3 rounded-xl bg-white border border-zinc-200 text-xs text-zinc-700 flex flex-wrap items-center gap-3">
          <b>Instagram:</b>
          {info.meta.connected ? <span>connected as <b>@{info.meta.igUsername || info.meta.igUserId}</b> (Page: {info.meta.pageName}){info.meta.lastCheckOk === false ? <span className="text-red-600 font-bold"> · connection problem: {info.meta.lastCheckError}</span> : ''}{info.meta.dataAccessExpiresAt ? ` · Meta asks for a fresh login by ${easternLabel(info.meta.dataAccessExpiresAt).split(', ').slice(0, 2).join(', ')}` : ''}{!info.meta.canFacebook ? ' · no Page posting permission' : ''}{!info.meta.canComment ? ' · no comment permission' : ''}</span>
            : <span>{info.tokenInVercel ? 'not connected yet. The token is in Vercel: press Connect.' : 'not connected. Add META_USER_TOKEN in Vercel first (see the Stage 3 walk-through), redeploy, then press Connect.'}</span>}
          <button disabled={!!busy || !info.tokenInVercel} onClick={() => act('connect', { action: 'meta_connect' }, (d) => `Connected to @${d.meta.igUsername || d.meta.igUserId} (Page: ${d.meta.pageName}). Still in test mode: nothing is published until you switch to live.`)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>{info.meta.connected ? 'Connect again' : 'Connect'}</button>
          {info.meta.connected && <button disabled={!!busy} onClick={() => act('dry', { action: 'meta_dry' }, (d) => `Dry test OK, NOTHING was published. Instagram accepted "${d.picture}" as an unpublished container (${d.dry.containerStatus}). Posts used in the last 24 hours: ${d.dry.limit.used} of ${d.dry.limit.total}.`)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Dry test (publishes nothing)</button>}
          {info.meta.connected && (info.meta.live
            ? <button disabled={!!busy} onClick={() => act('live', { action: 'meta_live', on: false }, 'Back in test mode: nothing is sent to Instagram.')} className={`${btn} bg-green-600 text-white border-green-600`}>LIVE: posts really go out (click for test mode)</button>
            : <button disabled={!!busy} onClick={() => { if (window.confirm('Switch to LIVE? From now on every Scheduled post is really published to Instagram at its time.')) act('live', { action: 'meta_live', on: true }, 'LIVE: scheduled posts are now really published to Instagram.'); }} className={`${btn} bg-white text-red-600 border-red-300`}>Go live</button>)}
        </div>
      )}
      {info && info.publisher === 'mock' && <div className="mb-4 p-3 rounded-xl bg-amber-100 text-amber-900 font-bold text-xs flex flex-wrap items-center gap-3"><AlertTriangle size={14} /> TEST MODE: nothing is sent to Instagram or Facebook yet. {info.meta && info.meta.connected ? 'Instagram is connected but not live.' : ''} A scheduled post is only marked Posted here.{info.nas && info.nas.seen ? (info.nas.ageMinutes > NAS_QUIET_MINUTES ? ` The NAS job last reported ${info.nas.ageMinutes} minutes ago: the clock may be stopped.` : ' The NAS job is running (posts go out at their time).') : ' The NAS job is not installed yet, so nothing goes out by itself.'}
        <button disabled={!!busy} onClick={() => act('tick', { action: 'tick' }, (d) => `Clock step done: ${d.posted} posted (test), ${d.failed} failed, ${d.missed} missed, ${d.waiting} still going out.${d.emailed ? ' An email was sent.' : ''}`)} className={`${btn} bg-white text-amber-900 border-amber-300 flex items-center gap-1`}><RefreshCcw size={12} className={busy === 'tick' ? 'animate-spin' : ''} /> Run due posts now</button></div>}
      {note && !edit && <div className={`mb-4 p-3 rounded-xl font-bold text-sm ${note.kind === 'ok' ? 'bg-green-100 text-green-900' : 'bg-red-100 text-red-800'}`}>{note.text}</div>}

      <div className="flex items-center gap-3 mb-3">
        <button onClick={() => step(-1)} className={`${btn} bg-white border-zinc-300`}><ChevronLeft size={14} /></button>
        <div className="font-black text-lg text-zinc-900 min-w-[220px] text-center">{title}</div>
        <button onClick={() => step(1)} className={`${btn} bg-white border-zinc-300`}><ChevronRight size={14} /></button>
        <button onClick={() => setAnchor(today)} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Today</button>
        <div className="flex flex-wrap gap-2 ml-auto">{Object.keys(STATUS_LABEL).filter((s) => s !== 'publishing' && s !== 'confirming').map((s) => <span key={s} className={`px-2 py-0.5 rounded border text-[9px] font-black uppercase ${STATUS_STYLE[s]}`}>{STATUS_LABEL[s]}</span>)}</div>
      </div>

      {view !== 'list' ? (
        <div className="rounded-2xl overflow-hidden border border-zinc-200 bg-white">
          <div className="grid grid-cols-7 bg-zinc-900 text-white text-[10px] font-black uppercase">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="p-2">{d}</div>)}</div>
          <div className="grid grid-cols-7">{days.map((d) => dayCell(d, view === 'week'))}</div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          {posts.filter((p) => p.scheduled_at).length === 0 && <div className="text-zinc-400 text-sm font-bold">No posts in these weeks.</div>}
          {posts.filter((p) => p.scheduled_at).map((p) => (
            <div key={p.id} onClick={() => openPost(p)} className="flex items-center gap-3 py-2 border-b border-zinc-100 cursor-pointer hover:bg-zinc-50">
              <span className={`px-2 py-0.5 rounded border text-[9px] font-black uppercase w-24 text-center ${STATUS_STYLE[p.status]}`}>{STATUS_LABEL[p.status]}</span>
              <span className="text-xs font-bold w-48">{easternLabel(p.scheduled_at)}</span>
              <span className="text-xs w-20">{TYPES[p.data.type]?.label}</span>
              <span className="text-xs text-zinc-600 truncate flex-grow">{p.data.caption || '(no caption)'}</span>
              <span className="text-[10px] text-zinc-400">{(p.data.media || []).length} file(s)</span>
            </div>
          ))}
        </div>
      )}

      {unscheduled.length > 0 && <div className="mt-4 p-3 bg-white rounded-2xl border border-zinc-200"><div className="text-[10px] font-black uppercase text-zinc-400 mb-2">Drafts without a day (drag one onto a day)</div><div className="flex flex-wrap gap-2">{unscheduled.map((p) => <div key={p.id} className="w-56">{chip(p)}</div>)}</div></div>}

      {edit && picker && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center overflow-auto p-6" onClick={() => setPicker(null)}>
          <div className="bg-white rounded-2xl w-full max-w-4xl p-6" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-center justify-between mb-3"><div className="font-black text-xl text-zinc-900">NAS Social folder</div><button onClick={() => setPicker(null)} className="text-zinc-400"><X size={20} /></button></div>
            {(() => { const nas = (info && info.nas) || { seen: false, files: [] }; const taken = new Set(edit.data.media.filter((m) => m.source === 'nas').map((m) => m.nasFile)); const files = nas.files.filter((f) => !taken.has(f.name)); return (<>
              {!nas.seen && <div className="p-3 rounded-xl bg-red-100 text-red-800 text-xs font-bold">The NAS job has not reported yet. Install it first (docs/SOCIAL_NAS_SETUP.md).</div>}
              {nas.seen && nas.ageMinutes > NAS_QUIET_MINUTES && <div className="mb-3 p-3 rounded-xl bg-red-100 text-red-800 text-xs font-bold">The NAS job last reported {nas.ageMinutes} minutes ago. It may be stopped: this list can be out of date, and posts will not go out.</div>}
              {nas.seen && <div className="text-[11px] text-zinc-500 mb-3">{files.length} file(s) to pick from · {nas.used} in Used{nas.raw ? ` · ${nas.raw} raw camera file(s) not shown (export a JPEG)` : ''}{nas.ffmpeg ? '' : ' · the video tool is missing on the NAS, videos cannot be prepared'}</div>}
              <div className="grid grid-cols-3 md:grid-cols-5 gap-3 max-h-[60vh] overflow-auto">
                {files.map((f) => { const on = picker.has(f.name); return (
                  <div key={f.name} onClick={() => setPicker((p) => { const n = new Set(p); if (n.has(f.name)) n.delete(f.name); else n.add(f.name); return n; })} className={`cursor-pointer rounded-xl border-2 p-1 ${on ? 'border-blue-600 bg-blue-50' : 'border-zinc-200'}`}>
                    {f.thumb ? <img src={f.thumb} alt="" className="w-full h-28 object-cover rounded-lg" /> : <div className="w-full h-28 rounded-lg bg-zinc-900 text-white text-[10px] font-black flex items-center justify-center">{f.kind === 'video' ? 'VIDEO' : 'NO PREVIEW YET'}</div>}
                    <div className="text-[10px] font-bold text-zinc-700 truncate mt-1" title={f.name}>{f.kind === 'video' ? '▶ ' : ''}{f.name}</div>
                    <div className="text-[9px] text-zinc-400">{(f.bytes / 1048576).toFixed(1)} MB</div>
                  </div>); })}
              </div>
              <div className="mt-4 flex gap-2">
                <button disabled={picker.size === 0} onClick={() => { const add = nas.files.filter((f) => picker.has(f.name)).map((f) => ({ id: 'm' + Math.random().toString(36).slice(2, 10), kind: f.kind, name: f.name, url: '', thumb: f.thumb, alt: '', source: 'nas', nasFile: f.name, bytes: f.bytes, prepared: false, note: '' })); setData({ media: [...edit.data.media, ...add] }); setPicker(null); const pics = add.filter((a) => a.kind === 'image').map((a) => a.nasFile); if (pics.length) api({ action: 'nas_want', files: pics }).catch(() => {}); }} className={`${btn} bg-blue-600 text-white border-blue-600`}>Add {picker.size || ''} to the post</button>
                <button onClick={() => setPicker(null)} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Cancel</button>
              </div></>); })()}
          </div>
        </div>
      )}

      {edit && photoEdit && edit.data.media.some((m) => m.id === photoEdit) && (
        <SocialPhotoEditor key={photoEdit} media={edit.data.media.find((m) => m.id === photoEdit)} postType={edit.data.type} photoCount={edit.data.media.filter((m) => m.kind === 'image').length} api={windowApi}
          looks={(info && info.looks) || []} onLooks={(l) => setInfo((x) => ({ ...x, looks: l }))} nasJobVersion={info && info.nas && info.nas.seen ? info.nas.jobVersion : 2}
          onDone={(patch, tone) => photoEdited(photoEdit, patch, tone)} onClose={() => setPhotoEdit(null)} />
      )}

      {edit && (
        <div className="fixed inset-0 bg-black/50 z-40 flex items-start justify-center overflow-auto p-6" data-post-window="1"
          onMouseDown={(ev) => { pressedOutside.current = ev.target === ev.currentTarget; }} onClick={(ev) => { if (ev.target === ev.currentTarget && pressedOutside.current) requestClose(); }}>
          <div className="bg-white rounded-2xl w-full max-w-3xl p-6" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <div><div className="font-black text-xl text-zinc-900">{edit.id ? 'Post' : 'New post'} · {dayTitle(edit.date)}</div>
                <span className={`inline-block mt-1 px-2 py-0.5 rounded border text-[9px] font-black uppercase ${STATUS_STYLE[edit.status]}`}>{STATUS_LABEL[edit.status]}</span></div>
              <button onClick={requestClose} aria-label="Close" data-close-post="1" className="text-zinc-400"><X size={20} /></button>
            </div>
            {note && <div className={`mb-3 p-3 rounded-xl font-bold text-sm ${note.kind === 'ok' ? 'bg-green-100 text-green-900' : 'bg-red-100 text-red-800'}`}>{note.text}</div>}
            {edit.result && edit.result.error && <div className="mb-3 p-3 rounded-xl bg-red-600 text-white text-xs font-bold">{STATUS_LABEL[edit.status]}: {edit.result.error}</div>}
            {readOnly && <div className="mb-3 p-3 rounded-xl bg-zinc-100 text-zinc-600 text-xs font-bold">This post is {STATUS_LABEL[edit.status].toLowerCase()} and cannot be changed. Use Duplicate to make a new draft from it.</div>}

            <div className="grid grid-cols-3 gap-3 mb-4">
              <label className="text-[10px] font-black uppercase text-zinc-500">Type
                <select disabled={readOnly} value={edit.data.type} onChange={(e) => setData({ type: e.target.value })} className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal normal-case text-zinc-900">{Object.entries(TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></label>
              <label className="text-[10px] font-black uppercase text-zinc-500">Day
                <input disabled={readOnly} type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal text-zinc-900" /></label>
              <label className="text-[10px] font-black uppercase text-zinc-500">Time (Eastern)
                <input disabled={readOnly} type="time" value={edit.time} onChange={(e) => setEdit({ ...edit, time: e.target.value })} className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal text-zinc-900" /></label>
            </div>

            <div className="mb-4">
              <div className="flex items-center justify-between"><span className="text-[10px] font-black uppercase text-zinc-500">Photos and video ({edit.data.media.length} of {typeInfo.max})</span>
                <span className="flex gap-2">
                  <button disabled={readOnly || !!busy} onClick={() => { setPicker(new Set()); load(); }} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Select from folder</button>
                  <button disabled={readOnly || !!busy} onClick={() => fileInput.current && fileInput.current.click()} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Add from this PC</button>
                  <input ref={fileInput} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
                </span></div>
              <div onDragOver={(ev) => ev.preventDefault()} onDrop={(ev) => { ev.preventDefault(); if (!readOnly) addFiles([...ev.dataTransfer.files]); }} className="mt-2 p-3 rounded-xl border-2 border-dashed border-zinc-300 min-h-[84px]">
                {edit.data.media.length === 0 && <div className="text-zinc-400 text-xs font-bold text-center py-4">{busy === 'upload' ? 'Uploading...' : busy === 'editall' ? 'Applying the look to all photos...' : 'Drag pictures or a video here from this PC (up to 50 MB each)'}</div>}
                {edit.data.media.map((m, i) => (
                  <div key={m.id} className="flex items-start gap-3 py-2 border-b border-zinc-100 last:border-0">
                    <div className="relative shrink-0">
                      {m.thumb ? <img src={m.thumb} alt="" className="w-16 h-16 object-cover rounded-lg border border-zinc-200" /> : <div className="w-16 h-16 rounded-lg bg-zinc-900 text-white text-[9px] font-black flex items-center justify-center">{m.kind === 'video' ? 'VIDEO' : 'FILE'}</div>}
                      {m.edit && <span data-edited-mark="1" title="This photo has edits from the photo editor. The original file is unchanged." className="absolute -bottom-1 -right-1 px-1 rounded bg-amber-400 text-black text-[8px] font-black uppercase border border-white">edited</span>}
                    </div>
                    <div className="flex-grow">
                      <div className="text-xs font-bold text-zinc-800">{m.name} <span className="text-zinc-400 font-normal">{m.bytes ? (m.bytes / 1048576).toFixed(1) + ' MB' : ''}</span></div>
                      {m.source === 'nas' && !mediaReady(m) && !(m.note || '').startsWith('PREP FAILED') && <div className="text-[11px] text-amber-700 font-bold">{m.edit ? 'From the NAS folder, edited. The NAS job makes the post-ready copy from the original with your edits within a minute or two of saving.' : 'From the NAS folder. The NAS job moves it to Used and makes the post-ready copy within a minute or two of saving.'}{m.edit && info && info.nas && info.nas.seen && info.nas.jobVersion < 2 ? <span className="text-red-600"> The NAS job must be restarted once first (Docker app, Project, social, Stop, then Start).</span> : null}</div>}
                      {m.source === 'nas' && mediaReady(m) && <div className="text-[11px] text-green-700 font-bold">Post-ready copy made{m.edit ? ' with your edits' : ''}{m.width ? ` (${m.width} x ${m.height})` : ''}.</div>}
                      {m.source !== 'nas' && m.edit && mediaReady(m) && <div className="text-[11px] text-green-700 font-bold">Post-ready picture made with your edits{m.width ? ` (${m.width} x ${m.height})` : ''}.</div>}
                      {m.note && <div className="text-[11px] text-red-600 font-bold">{m.note}</div>}
                      {m.kind === 'image' && !readOnly && (m.source === 'nas' || m.url || m.original) && <button data-edit-photo={m.id} disabled={!!busy} onClick={() => setPhotoEdit(m.id)} className="mt-1 mr-2 px-2 py-1 rounded-lg border border-zinc-300 text-[10px] font-black uppercase text-zinc-700 hover:bg-zinc-100">Edit photo</button>}
                      {m.kind === 'image' && edit.data.type !== 'story' && <input disabled={readOnly} value={m.alt} maxLength={LIMITS.altChars} onChange={(e) => setData({ media: edit.data.media.map((x) => (x.id === m.id ? { ...x, alt: e.target.value } : x)) })} placeholder="Alt text (describes the picture for people who cannot see it)" className="mt-1 w-full p-1.5 rounded border border-zinc-300 text-xs" />}
                    </div>
                    {!readOnly && <div className="flex flex-col gap-1 text-[10px]">
                      <button onClick={() => moveMedia(i, -1)} disabled={i === 0} className="px-2 border border-zinc-300 rounded disabled:opacity-30">up</button>
                      <button onClick={() => moveMedia(i, 1)} disabled={i === edit.data.media.length - 1} className="px-2 border border-zinc-300 rounded disabled:opacity-30">down</button>
                      <button onClick={() => setData({ media: edit.data.media.filter((x) => x.id !== m.id) })} className="px-2 border border-red-200 text-red-600 rounded">remove</button>
                    </div>}
                  </div>
                ))}
              </div>
            </div>

            <label className="block text-[10px] font-black uppercase text-zinc-500 mb-1">Caption {typeInfo.noCaption && <span className="text-red-600 normal-case">(Instagram does not take a caption on a Story; this text is kept only as your note)</span>}</label>
            <SocialCaptionBox value={edit.data.caption} refs={edit.data.tagRefs} onChange={setData} tags={tags} tagsMissing={tagsMissing} disabled={readOnly} alsoFacebook={!!edit.data.alsoFacebook} onAddTag={addTag} limits={LIMITS} placeholder="Write the caption. Type @ to pick a saved account from the tag book; #word is a hashtag." />
            <div className="flex flex-wrap gap-4 text-[11px] font-bold mt-1 mb-3">
              <span className={cap.chars > LIMITS.captionChars ? 'text-red-600' : 'text-zinc-500'}>{cap.chars} / {LIMITS.captionChars} characters</span>
              <span className={cap.hashtags + fc.hashtags > LIMITS.hashtags ? 'text-red-600' : 'text-zinc-500'}>{cap.hashtags + fc.hashtags} / {LIMITS.hashtags} hashtags</span>
              <span className={cap.mentions > LIMITS.mentions ? 'text-red-600' : 'text-zinc-500'}>{cap.mentions} / {LIMITS.mentions} @mentions {cap.names.length ? '(' + cap.names.join(' ') + ')' : ''}</span>
            </div>
            {!readOnly && info && (info.snippets || []).length > 0 && <div className="flex flex-wrap gap-2 mb-3">{info.snippets.map((s, i) => <button key={i} onClick={() => setData({ caption: (edit.data.caption ? edit.data.caption.replace(/\s*$/, '\n\n') : '') + s.text })} title={s.text} className="px-2 py-1 rounded-lg border border-zinc-300 text-[10px] font-bold text-zinc-600">+ {s.name}</button>)}</div>}
            {!readOnly && <div className="mb-3"><button disabled={!edit.data.caption.trim() || !!busy} onClick={async () => { const name = window.prompt('Name for this snippet (for example: MTB hashtags). The whole caption text is saved under it.'); if (!name) return; const d = await api({ action: 'snippets', snippets: [...((info && info.snippets) || []).filter((s) => s.name !== name), { name, text: edit.data.caption }] }); if (d.ok) setInfo((x) => ({ ...x, snippets: d.snippets })); }} className="text-[10px] font-bold text-blue-700 underline">Save this caption text as a snippet</button></div>}

            <label className="block text-[10px] font-black uppercase text-zinc-500 mb-1">First comment (optional, for hashtags; posted right after the post once Instagram is connected)</label>
            <textarea disabled={readOnly} value={edit.data.firstComment} onChange={(e) => setData({ firstComment: e.target.value })} spellCheck lang="en-US" rows={2} className="w-full p-3 rounded-xl border border-zinc-300 text-sm mb-3" />

            <div className="grid grid-cols-2 gap-3 mb-3">
              <label className="text-[10px] font-black uppercase text-zinc-500">Collaborators (up to 3 Instagram names; they must accept the invite)
                <input disabled={readOnly || edit.data.type === 'story'} value={Array.isArray(edit.data.collaborators) ? edit.data.collaborators.join(' ') : (edit.data.collaborators || '')} onChange={(e) => setData({ collaborators: e.target.value })} placeholder="@brand @shop" className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal normal-case text-zinc-900" />
                {!readOnly && edit.data.type !== 'story' && (() => { const cv = Array.isArray(edit.data.collaborators) ? edit.data.collaborators.join(' ') : (edit.data.collaborators || ''); const word = cv.split(/\s+/).pop().replace(/^@/, ''); const sug = word ? matchTags(tags, word, 4).filter((t) => t.instagram) : []; return sug.length > 0 && <span data-collab-suggest className="mt-1 flex flex-wrap gap-1">{sug.map((t) => <button key={t.id} type="button" onClick={() => setData({ collaborators: cv.split(/\s+/).slice(0, -1).concat('@' + t.instagram).join(' ') + ' ' })} className="px-2 py-1 rounded-full bg-indigo-100 text-indigo-900 text-[11px] font-bold normal-case">{t.display} → @{t.instagram}</button>)}</span>; })()}
              </label>
              <label className="text-[11px] font-bold text-zinc-700 flex items-center gap-2 mt-4"><input type="checkbox" disabled={readOnly || edit.data.type === 'story'} checked={!!edit.data.alsoFacebook} onChange={(e) => setData({ alsoFacebook: e.target.checked })} /> Also post to my Facebook Page{info && info.meta && info.meta.connected && !info.meta.canFacebook ? ' (the token has no Page posting permission)' : ''}</label>
            </div>

            {problems.length > 0 && !readOnly && <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">Before it can be scheduled: {problems.join(' ')}</div>}

            <div className="flex flex-wrap gap-2">
              {!readOnly && <button disabled={!!busy || problems.length > 0} onClick={() => save('schedule')} className={`${btn} bg-green-600 text-white border-green-600`}>Schedule for {easternLabel(easternToIso(edit.date, edit.time)) || '...'}</button>}
              {!readOnly && <button disabled={!!busy} onClick={() => save('draft')} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Save as draft</button>}
              {edit.id && <button disabled={!!busy} onClick={async () => { const d = await act('dup', { action: 'duplicate', id: edit.id }, 'Duplicated as a draft without a day. Drag it onto a day.'); if (d) closeWindow(); }} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Duplicate</button>}
              {edit.id && edit.status !== 'publishing' && <button disabled={!!busy} onClick={async () => { if (!window.confirm(edit.status === 'posted' ? 'Remove this post from the calendar? It stays on Instagram; only this record is removed.' : 'Delete this post?')) return; const d = await act('del', { action: 'delete', id: edit.id }, 'Deleted.'); if (d) closeWindow(); }} className={`${btn} bg-white text-red-600 border-red-200 flex items-center gap-1 ml-auto`}><Trash2 size={12} /> Delete</button>}
            </div>
          </div>
        </div>
      )}

      {showHashtags && <SocialHashtags setting={hashtagSetting} onSave={saveHashtags} onClose={() => setShowHashtags(false)} />}
      {showTags && <SocialTagBook tags={tags} tagsMissing={tagsMissing} api={api} onChanged={load} onClose={() => setShowTags(false)} />}

      {edit && asking && <SocialLeaveDialog title="You have changes that are not saved."
        note={busy === 'upload' ? 'A file is still uploading.' : busy === 'editall' ? 'The look is still being applied to the photos.' : edit.status === 'scheduled' && problems.length > 0 ? `It cannot stay scheduled yet: ${problems.join(' ')}` : ''}
        actions={[
          { label: 'Keep editing', kind: 'keep', onClick: () => setAsking(false) },
          ...(edit.status === 'scheduled' ? [{ label: 'Save and keep scheduled', kind: 'primary', disabled: !!busy || problems.length > 0, onClick: () => { setAsking(false); save('schedule'); } }] : []),
          { label: 'Save as draft', kind: 'plain', disabled: !!busy, onClick: () => { setAsking(false); save('draft'); } },
          { label: 'Leave without saving', kind: 'danger', onClick: () => closeWindow() },
        ]} />}
    </>
  );
}
