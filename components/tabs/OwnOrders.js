import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCcw, Printer, Mail, FileText } from 'lucide-react';

// Own-component orders: orders where the customer sends a hub or rim. Orders come from the private order API, builds from Jerry's own Bench account.
// Loading this tab only READS. "Add to order note" opens a PREVIEW (nothing is written); the note is saved only by the Save button, and Undo puts the earlier note back. The email goes to Jerry only. Nothing about customers is stored here.
const O = require('../../lib/own-orders');
const btn = 'px-3 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40 disabled:cursor-not-allowed';
const CHIP = { 'Waiting for part': 'bg-amber-100 text-amber-800', Calculated: 'bg-sky-100 text-sky-800', 'On order note': 'bg-emerald-100 text-emerald-800' };

export default function OwnOrders({ getAuth }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);          // order id shown in the detail panel
  const [picked, setPicked] = useState({});        // order id -> build id chosen by hand
  const [pv, setPv] = useState(null);              // the note preview box: { orderId, orderName, customer, view, text, showOriginal, saving, error, stale, fresh, saved }
  const [undoable, setUndoable] = useState({});    // order id -> true after a save in this visit (the service has no way to list backups, so Undo lasts until you leave this page)
  const [restored, setRestored] = useState(null);  // { orderId, note } shown read only after an Undo
  const [msg, setMsg] = useState(null);

  const call = useCallback(async (body) => {
    const r = await fetch('/api/own-orders', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': getAuth() || '' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || ('Request failed (' + r.status + ')')); e.code = j.code || null; throw e; }
    return j;
  }, [getAuth]);
  const load = useCallback(async () => { setBusy(true); setError(''); try { setView(await call({ action: 'load' })); } catch (e) { setError(e.message); } setBusy(false); }, [call]);
  useEffect(() => { load(); }, [load]);

  const buildFor = (row) => { const id = picked[row.id]; if (id && view) { const b = view.unmatched.find((x) => x.id === id) || [row.build, ...(row.older || [])].find((x) => x && x.id === id); if (b) return b; } return row.build; };
  const row = view && view.rows.find((r) => r.id === open);
  const build = row ? buildFor(row) : null;

  const customerOf = (r) => r.customerLabel || r.customerName || '(name not available)';
  const askNote = async () => {
    setMsg(null); setRestored(null);
    try {
      const v = O.previewView(await call({ action: 'preview', orderId: row.id, build: build.data }));
      if (v.kind === 'old') { setMsg({ bad: true, text: O.OLD_SERVICE_TEXT }); return; }
      setPv({ orderId: row.id, orderName: row.name, customer: customerOf(row), view: v, text: v.kind === 'ok' ? v.proposed : '', showOriginal: false, saving: false, error: '', stale: false, fresh: null, saved: null });
    } catch (e) { setMsg({ bad: true, text: O.noteErrorText(e.code, 'save', e.message) }); }
  };
  // after NOTE_CHANGED: read the order again; the text in the box stays as typed until one of the two buttons is pressed
  const previewAgain = async () => {
    try { const v = O.previewView(await call({ action: 'preview', orderId: pv.orderId, build: build.data })); if (v.kind !== 'ok') { setPv((p) => ({ ...p, error: v.kind === 'old' ? O.OLD_SERVICE_TEXT : v.message })); return; } setPv((p) => ({ ...p, fresh: v, error: '' })); }
    catch (e) { setPv((p) => ({ ...p, error: O.noteErrorText(e.code, 'save', e.message) })); }
  };
  const keepMyText = () => setPv((p) => ({ ...p, view: p.fresh, fresh: null, stale: false }));
  const useNewProposal = () => setPv((p) => ({ ...p, view: p.fresh, text: p.fresh.proposed, fresh: null, stale: false }));
  const saveNote = async () => {
    setPv((p) => ({ ...p, saving: true, error: '' }));
    try {
      const ans = await call({ action: 'note', orderId: pv.orderId, note: pv.text, version: pv.view.version, confirm: true });
      const s = O.savedText(ans);
      setPv((p) => ({ ...p, saving: false, saved: s, view: s.version ? { ...p.view, version: s.version } : p.view }));
      setUndoable((u) => ({ ...u, [pv.orderId]: true })); setMsg({ text: s.text }); load();
    } catch (e) {
      const t = O.noteErrorText(e.code, 'save', e.message);
      setPv((p) => ({ ...p, saving: false, error: e.code === 'NOTE_TOO_LONG' ? t + ' (' + O.noteLength(p.text) + ' characters)' : t, stale: e.code === 'NOTE_CHANGED' ? true : p.stale }));
    }
  };
  const undoNote = async (orderId) => {
    try {
      const ans = await call({ action: 'restore', orderId, confirm: true });
      setUndoable((u) => { const n = { ...u }; delete n[orderId]; return n; });
      setRestored({ orderId, note: typeof ans.note === 'string' ? ans.note : '' }); setMsg({ text: 'Put the earlier note back.' });
      setPv((p) => (p && p.orderId === orderId ? { ...p, saved: null, error: '' } : p)); load();
    } catch (e) {
      const t = O.noteErrorText(e.code, 'undo', e.message);
      if (e.code === 'NOTHING_TO_UNDO') setUndoable((u) => { const n = { ...u }; delete n[orderId]; return n; });
      setMsg({ bad: true, text: t }); setPv((p) => (p && p.orderId === orderId ? { ...p, error: t } : p));
    }
  };
  const doEmail = async () => { try { await call({ action: 'email', order: { name: row.name, customerName: row.customerName }, build }); setMsg({ text: 'Report emailed to you.' }); } catch (e) { setMsg({ bad: true, text: e.message }); } };

  if (view && (!view.configured.orders || !view.configured.builds)) return (
    <div className="p-6 max-w-3xl"><h2 className="text-2xl font-black uppercase italic mb-3">Own-component orders</h2>
      <div className="p-4 rounded-2xl bg-zinc-100 text-sm" data-testid="not-set-up">Not set up yet. This tab needs four settings on the dashboard project: OWN_ORDERS_URL, OWN_ORDERS_SECRET, BENCH_ADMIN_URL and BENCH_ADMIN_SECRET.</div></div>);

  const sheet = build ? O.sheetOf(build) : null;
  return (
    <div className="p-6">
      <style>{'@media print { body * { visibility: hidden !important; } .own-print, .own-print * { visibility: visible !important; } .own-print { position: absolute; left: 0; top: 0; width: 100%; page-break-after: always; } }'}</style>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-2xl font-black uppercase italic">Own-component orders</h2>
        <button className={btn + ' bg-white border-zinc-300'} onClick={load} disabled={busy}><RefreshCcw size={12} className="inline mr-1" />{busy ? 'Loading' : 'Refresh'}</button>
      </div>
      {error && <div className="p-3 rounded-xl bg-red-600 text-white text-sm mb-3">{error}</div>}
      <div className="text-xs text-zinc-500 mb-3" data-testid="help">Shows open orders where the customer sends their own hub or rim.</div>
      {restored && <pre className="text-xs bg-zinc-100 rounded-xl p-3 whitespace-pre-wrap max-h-64 overflow-auto mb-3" data-testid="restored-note">{restored.note || '(the earlier note was empty)'}</pre>}
      {msg && <div className={'p-3 rounded-xl text-sm mb-3 ' + (msg.bad ? 'bg-red-600 text-white' : 'bg-emerald-50 text-emerald-800')}>{msg.text}</div>}
      {view && O.summaryLine(view.summary) && <div className="text-xs text-zinc-400 mb-3" data-testid="summary">{O.summaryLine(view.summary)}</div>}
      {view && view.rows.length === 0 && <div className="p-4 rounded-2xl bg-zinc-100 text-sm">No open orders are waiting for a customer's own part.</div>}
      {view && view.rows.length > 0 && (
        <table className="w-full text-sm bg-white rounded-2xl overflow-hidden border border-zinc-200">
          <thead><tr className="text-left text-[10px] uppercase text-zinc-500"><th className="p-3">Order</th><th className="p-3">Customer</th><th className="p-3">Awaited part</th><th className="p-3">Date</th><th className="p-3">Status</th><th className="p-3">Saved build</th></tr></thead>
          <tbody>{view.rows.map((r) => (
            <tr key={r.id} className={'border-t border-zinc-100 cursor-pointer ' + (open === r.id ? 'bg-zinc-50' : '')} onClick={() => { setOpen(r.id); setMsg(null); }}>
              <td className="p-3 font-black">{r.name}{O.paymentTag(r) && <span className="ml-2 px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 text-[9px] font-black uppercase" data-testid="auth-tag">{O.paymentTag(r)}</span>}</td><td className="p-3">{r.customerLabel || r.customerName || '(name not available)'}</td><td className="p-3">{r.awaited}</td><td className="p-3">{String(r.createdAt || '').slice(0, 10)}</td>
              <td className="p-3"><span className={'px-2 py-1 rounded-full text-[10px] font-black uppercase ' + (CHIP[r.status] || '')}>{r.status}</span></td>
              <td className="p-3" onClick={(e) => e.stopPropagation()}>
                <select className="border border-zinc-300 rounded-lg p-1 text-xs max-w-[220px]" value={picked[r.id] || ''} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.value })}>
                  <option value="">{r.build ? 'Matched: ' + (r.build.job || r.build.name || 'build') : 'Pick a saved build'}</option>
                  {view.unmatched.map((b) => <option key={b.id} value={b.id}>{(b.job || b.name || 'build') + ' (' + String(b.createdAt).slice(0, 10) + ')'}</option>)}
                </select>
              </td>
            </tr>))}</tbody>
        </table>)}
      {row && (
        <div className="mt-6 p-5 bg-white rounded-2xl border border-zinc-200">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <div className="font-black text-lg mr-auto">{row.name} {row.customerLabel || row.customerName}</div>
            <button className={btn + ' bg-black text-white border-black'} disabled={!build} onClick={askNote}><FileText size={12} className="inline mr-1" />Add to order note</button>
            {undoable[row.id] && <button className={btn + ' bg-white border-zinc-300'} onClick={() => undoNote(row.id)} data-testid="row-undo">Undo last note save</button>}
            <button className={btn + ' bg-white border-zinc-300'} disabled={!build} onClick={doEmail}><Mail size={12} className="inline mr-1" />Email me the report</button>
            <button className={btn + ' bg-white border-zinc-300'} disabled={!build} onClick={() => window.print()}><Printer size={12} className="inline mr-1" />Print</button>
          </div>
          {!build && <div className="text-sm text-zinc-600">No saved build is matched to this order yet. Pick one in the list above, or save one on your Bench with the job name ending in "Order {O.digitsOf(row.name) ? '#' + O.digitsOf(row.name) : ''}".</div>}
          {sheet && (
            <div className="own-print text-sm" data-testid="sheet">
              <div className="font-black mb-1">{row.name} {row.customerLabel || row.customerName}</div>
              {sheet.job && <div>Job: {sheet.job}</div>}{sheet.savedAt && <div>Saved: {String(sheet.savedAt).slice(0, 10)}</div>}
              {sheet.wheels.map((w) => (<div key={w.title} className="mt-3"><div className="font-black uppercase">{w.title}</div>
                <table><tbody>{w.rows.map(([k, v]) => <tr key={k}><td className="pr-4 text-zinc-500">{k}</td><td>{v}</td></tr>)}</tbody></table></div>))}
            </div>)}
          {row.older && row.older.length > 0 && <div className="mt-3 text-xs text-zinc-500">Older versions: {row.older.map((o) => String(o.createdAt).slice(0, 10) + ' ' + (o.job || o.name || '')).join('; ')}</div>}
        </div>)}
      {pv && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" data-testid="note-preview">
          <div className="bg-white rounded-2xl p-6 max-w-3xl w-full max-h-[92vh] overflow-auto">
            <div className="font-black mb-1">Order note: {pv.orderName}</div>
            <div className="text-sm mb-3">Customer: {pv.customer}</div>
            {pv.view.kind === 'unreadable' ? (
              <div data-testid="note-unreadable">
                <div className="p-3 rounded-xl bg-amber-50 text-amber-900 text-sm font-bold mb-3">{pv.view.message}</div>
                {pv.view.text && <pre className="text-xs bg-zinc-100 rounded-xl p-3 whitespace-pre-wrap max-h-64 overflow-auto">{pv.view.text}</pre>}
                <div className="flex justify-end mt-4"><button className={btn + ' bg-white border-zinc-300'} onClick={() => setPv(null)}>Close</button></div>
              </div>
            ) : (
              <div>
                <div className="text-sm mb-1 font-black">Will be removed:</div>
                {pv.view.removed.length === 0 ? <div className="text-sm text-zinc-500 mb-2" data-testid="nothing-removed">Nothing to remove</div>
                  : <ul className="text-xs bg-red-50 text-red-900 rounded-xl p-3 mb-2 list-disc pl-6" data-testid="removed-list">{pv.view.removed.map((r, i) => <li key={i}>{r.wheel ? r.wheel + ': ' : ''}{r.text}</li>)}</ul>}
                <div className="text-sm mb-3" data-testid="block-line">{pv.view.replacedBlock ? 'An earlier spoke lengths block will be replaced.' : 'A spoke lengths block will be added.'}</div>
                {pv.view.cancelled && <div className="p-3 rounded-xl bg-red-50 text-red-800 text-sm font-bold mb-3">This order is cancelled; nothing can be written.</div>}
                <label className="text-[10px] font-black uppercase text-zinc-500 block mb-1">The note as it will be (you can edit it)</label>
                <textarea className="w-full border-2 border-zinc-200 rounded-xl p-3 font-mono text-xs min-h-[260px]" data-testid="note-text" value={pv.text} disabled={pv.saving || !!pv.saved || !!(restored && restored.orderId === pv.orderId)}
                  onChange={(e) => setPv({ ...pv, text: e.target.value })} />
                <div className={'text-xs mt-1 font-bold ' + (O.overLimit(pv.text) ? 'text-red-600' : 'text-zinc-500')} data-testid="counter">{O.noteLength(pv.text)} / {O.NOTE_LIMIT} characters{O.overLimit(pv.text) ? ' (too long: shorten it before saving)' : ''}</div>
                <div className="text-sm font-bold text-red-700 mt-2">The customer can read the order note.</div>
                <div className="text-[11px] text-zinc-400 mt-2">[email hidden #1] and [phone hidden #1] stand for the customer's real details. Leave them in place; saving puts the real ones back. Deleting one deletes that detail from the note.</div>
                <button className="text-[11px] underline text-zinc-500 mt-2" onClick={() => setPv({ ...pv, showOriginal: !pv.showOriginal })} data-testid="toggle-original">{pv.showOriginal ? 'Hide the note as it is now' : 'Show the note as it is now'}</button>
                {pv.showOriginal && <pre className="text-xs bg-zinc-100 rounded-xl p-3 mt-2 whitespace-pre-wrap max-h-48 overflow-auto" data-testid="original-note">{pv.view.original || '(empty)'}</pre>}
                {pv.error && <div className="p-3 rounded-xl bg-red-600 text-white text-sm mt-3" data-testid="note-error">{pv.error}</div>}
                {pv.stale && (
                  <div className="p-3 rounded-xl bg-amber-50 text-amber-900 text-sm mt-3" data-testid="stale-box">
                    {!pv.fresh ? <button className={btn + ' bg-white border-zinc-300'} onClick={previewAgain}>Preview again</button>
                      : <div>Your edited text is kept. Choose: <button className={btn + ' bg-white border-zinc-300 ml-2'} onClick={keepMyText}>Keep my text</button><button className={btn + ' bg-white border-zinc-300 ml-2'} onClick={useNewProposal}>Use the new proposed note</button></div>}
                  </div>)}
                {pv.saved && (
                  <div className="p-3 rounded-xl bg-emerald-50 text-emerald-800 text-sm mt-3 flex items-center gap-3" data-testid="saved-box">
                    <span className="font-bold">{pv.saved.text}</span>
                    <button className={btn + ' bg-white border-zinc-300'} onClick={() => undoNote(pv.orderId)} data-testid="undo">Undo</button>
                    <span className="text-[11px] text-emerald-700">Undo is available until you leave this page.</span>
                  </div>)}
                {pv.saved && pv.saved.warning && <div className="p-3 rounded-xl bg-amber-100 text-amber-900 text-sm mt-2 font-bold" data-testid="slip-warning">{pv.saved.warning}</div>}
                {restored && restored.orderId === pv.orderId && <div className="mt-3"><div className="text-sm font-bold mb-1">Put the earlier note back.</div><pre className="text-xs bg-zinc-100 rounded-xl p-3 whitespace-pre-wrap max-h-48 overflow-auto">{restored.note || '(the earlier note was empty)'}</pre></div>}
                <div className="flex gap-2 justify-end mt-4">
                  {!pv.saved && !(restored && restored.orderId === pv.orderId) && <button className={btn + ' bg-white border-zinc-300'} onClick={() => setPv(null)} disabled={pv.saving}>Cancel</button>}
                  {!pv.saved && !(restored && restored.orderId === pv.orderId) && <button className={btn + ' bg-black text-white border-black'} data-testid="save-note" disabled={pv.saving || pv.stale || !O.canSave(pv.view, pv.text)} onClick={saveNote}>{pv.saving ? 'Saving' : 'Save note'}</button>}
                  {(pv.saved || (restored && restored.orderId === pv.orderId)) && <button className={btn + ' bg-white border-zinc-300'} onClick={() => setPv(null)}>Close</button>}
                </div>
              </div>)}
          </div>
        </div>)}
    </div>
  );
}
