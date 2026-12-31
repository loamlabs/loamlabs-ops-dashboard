import React, { useState, useEffect, useCallback } from 'react';

// /approve?t=<signed token>   The page an "Approve all" email button opens (a new tab).
// Opening it approves NOTHING: it asks the server what the link covers (preview), lists every item, and approves only when
// "Confirm approve all" is pressed (a POST). Sign-in is the dashboard's own password, kept in the same place the dashboard keeps it.
const AUTH_KEY = 'loam_ops_auth';
const card = 'max-w-2xl mx-auto mt-10 p-6 bg-white rounded-2xl border border-zinc-200 shadow-sm';
const btn = 'px-5 py-3 rounded-xl font-black uppercase text-xs border transition-all disabled:opacity-40';

export default function ApprovePage() {
  const [token, setToken] = useState(null);
  const [auth, setAuth] = useState('');
  const [typed, setTyped] = useState('');
  const [data, setData] = useState(null);          // answer of preview
  const [done, setDone] = useState(null);          // answer of confirm
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const call = useCallback(async (a, body) => {
    const res = await fetch('/api/approvals', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': a }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({ error: 'The server sent no readable answer.' }));
    return { status: res.status, json };
  }, []);

  const loadPreview = useCallback(async (a, t) => {
    setErr('');
    const { status, json } = await call(a, { action: 'preview', token: t });
    if (status === 401) { setAuth(''); try { localStorage.removeItem(AUTH_KEY); } catch (e) { /* ignore */ } setErr('That password was not accepted.'); return; }
    if (!json.ok) { setErr(json.error || 'Could not read this link.'); return; }
    setData(json);
  }, [call]);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('t') || '';
    setToken(t);
    let a = ''; try { a = localStorage.getItem(AUTH_KEY) || ''; } catch (e) { /* ignore */ }
    if (a) { setAuth(a); if (t) loadPreview(a, t); }
  }, [loadPreview]);

  const [testMode, setTestMode] = useState(false);
  useEffect(() => { if (!auth || token) return; fetch('/api/approvals', { headers: { 'x-dashboard-auth': auth } }).then((r) => r.json()).then((j) => setTestMode(!!j.testMode)).catch(() => {}); }, [auth, token]);
  const makeTest = async () => { const { json } = await call(auth, { action: 'make-test' }); if (json.url) window.location.href = json.url; else setErr(json.error || 'Could not make a test link.'); };
  const signIn = async () => { try { localStorage.setItem(AUTH_KEY, typed); } catch (e) { /* ignore */ } setAuth(typed); await loadPreview(typed, token); };
  const confirm = async () => { setBusy(true); setErr(''); try { const { json } = await call(auth, { action: 'confirm', token }); if (!json.ok) setErr(json.error || 'That did not work.'); else setDone(json); } finally { setBusy(false); } };

  const list = (items) => <ul className="mt-2 text-sm text-zinc-800">{items.map((i) => <li key={i.id} className="py-1 border-t border-zinc-100"><b>{i.title}</b>{i.reason ? <span className="text-amber-700"> ({i.reason})</span> : null}{(i.lines || []).map((l, k) => <div key={k} className="text-xs text-zinc-500 ml-2">{l}</div>)}</li>)}</ul>;
  const dashLink = <a className="text-blue-700 underline" href="/">Open the dashboard approvals</a>;
  const note = (t, bad) => <div className={`mt-3 p-3 rounded-xl text-sm font-bold ${bad ? 'bg-red-100 text-red-800' : 'bg-zinc-100 text-zinc-700'}`}>{t}</div>;

  let body;
  if (!token) body = (<div>This page needs the link from the email.{testMode && <div className="mt-4"><div className="text-xs text-zinc-500 mb-2">Test mode is on here: this makes three fake items. Approving them writes nothing anywhere.</div><button onClick={makeTest} className={`${btn} bg-zinc-800 text-white border-zinc-800`}>Make a test link</button>{err && note(err, true)}</div>}</div>);
  else if (!auth) body = (
    <div><div className="font-black text-lg mb-2">Sign in first</div>
      <input type="password" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Dashboard password" className="w-full p-3 rounded-xl border border-zinc-300 text-sm" />
      {err && note(err, true)}
      <button disabled={!typed} onClick={signIn} className={`${btn} mt-3 bg-blue-600 text-white border-blue-600`}>Sign in</button></div>
  );
  else if (done) {
    body = (<div>
      {done.status === 'applied' && done.kind === 'currency-ignore' && <><div className="font-black text-lg">Ignored: {done.applied.length} product{done.applied.length === 1 ? '' : 's'}{done.skipped.length ? `, ${done.skipped.length} changed, not ignored` : ''}</div><div className="text-sm text-zinc-600 mt-1">The store prices were not changed. No new proposal for these for 30 days. Undo it on the Currency Pricing tab.</div>{done.applied.length > 0 && list(done.applied)}</>}
      {done.status === 'applied' && done.kind !== 'currency-ignore' && <><div className="font-black text-lg">Approved: {done.applied.length} applied{done.skipped.length ? `, ${done.skipped.length} changed, not applied` : ''}</div>{done.applied.length > 0 && list(done.applied)}</>}
      {done.status === 'queued' && <><div className="font-black text-lg">Queued: {done.queued.length} approved, will apply at {done.applyAt}</div><div className="text-sm text-zinc-600 mt-1">A store-write window is on ({done.window}). Each item is checked again when it applies. You can cancel a queued item in the dashboard until then.</div>{list(done.queued)}</>}
      {done.status === 'used' && note('This link was already used.', true)}
      {(done.status === 'expired' || done.status === 'bad') && note(done.status === 'expired' ? 'This link has expired (links last 72 hours).' : 'This link is not valid.', true)}
      {done.status === 'error' && note('Something went wrong: ' + done.error, true)}
      {done.skipped && done.skipped.length > 0 && <><div className="mt-4 font-bold text-sm text-amber-800">Changed, not applied</div>{list(done.skipped.map((s) => ({ id: s.id, title: s.title, reason: s.reason })))}</>}
      <div className="mt-4 text-sm">{dashLink}</div></div>);
  } else if (!data) body = <div>{err ? note(err, true) : 'Reading the link...'}</div>;
  else if (data.status === 'expired') body = <div><div className="font-black text-lg">This link has expired</div><div className="text-sm mt-2">Links last 72 hours. {dashLink}</div></div>;
  else if (data.status === 'bad') body = <div><div className="font-black text-lg">This link is not valid</div><div className="text-sm mt-2">{dashLink}</div></div>;
  else if (data.status === 'used') body = <div><div className="font-black text-lg">This link was already used</div><div className="text-sm mt-2">Nothing was done a second time. {dashLink}</div>{data.result && data.result.status && note('What happened: ' + data.result.status + (data.result.applied ? `, ${data.result.applied.length} applied` : '') + (data.result.queued ? `, ${data.result.queued.length} queued` : ''))}</div>;
  else {
    const ok = data.items.filter((i) => i.ok), bad = data.items.filter((i) => !i.ok), isIgnore = data.kind === 'currency-ignore';
    body = (<div>
      <div className="font-black text-lg">{isIgnore ? 'Ignore all' : 'Approve all'} ({data.items.length})</div>
      <div className="text-xs text-zinc-500">{isIgnore ? 'Nothing is ignored until you press the button below. The store prices stay as they are and these products get no new proposal for 30 days.' : 'Nothing is approved until you press the button below.'}</div>
      {data.blocked && note(`A store-write window is on (${data.blocked.label}). If you confirm, this is queued and applied at ${data.blocked.endsLabel}, after a fresh check of each item.`)}
      {ok.length > 0 && <><div className="mt-4 font-bold text-sm">{isIgnore ? 'Will be ignored' : 'Will be approved'} ({ok.length})</div>{list(ok)}</>}
      {bad.length > 0 && <><div className="mt-4 font-bold text-sm text-amber-800">Changed since the email, will be skipped ({bad.length})</div>{list(bad)}</>}
      {err && note(err, true)}
      <button disabled={busy || ok.length === 0} onClick={confirm} className={`${btn} mt-5 ${isIgnore ? 'bg-zinc-700 text-white border-zinc-700' : 'bg-green-600 text-white border-green-600'}`}>{isIgnore ? 'Confirm ignore all' : 'Confirm approve all'} ({ok.length})</button>
      <div className="mt-4 text-sm">{dashLink}</div></div>);
  }
  return <div className="min-h-screen bg-zinc-50 p-4"><div className={card}><h1 className="text-xs font-black uppercase tracking-widest text-zinc-400 mb-4">LoamLabs approvals</h1>{body}</div></div>;
}
