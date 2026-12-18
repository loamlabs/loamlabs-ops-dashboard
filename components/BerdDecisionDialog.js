import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

// The Berd decision of one hub (custom.berd_compatible + custom.berd_note in Shopify). Opened from the "Berd compatible" cell of the Hubs tab.
// Shopify is written FIRST by /api/hub-berd, then that hub's rows in hubs.json get the decision only (the reason and the note stay in Shopify: hubs.json is public).
const authHeader = () => ({ 'x-dashboard-auth': (typeof localStorage !== 'undefined' && localStorage.getItem('loam_ops_auth')) || '', 'Content-Type': 'application/json' });
const btn = 'px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest';
const DECISION_HELP = { '': 'Blank: no decision (nothing changes for customers)', ok: 'ok: fits Berd', inserts: 'inserts: fits with Berd inserts', no: 'no: Berd is NOT offered for this hub', check: 'check: Berd is offered, the order email asks to check it with Berd first' };

/** the cell in the grid: the value, and a button; library-only rows (no Shopify variant) are read-only */
export function BerdCell({ value, linked, onEdit }) {
  if (!linked) return <div className="px-3 py-2 text-[10px] font-bold text-zinc-300 italic" title="This row is not a store product, so the builder and the order cannot see a Berd decision for it.">not in the store</div>;
  const v = String(value || '').trim();
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(); }} title="Set the Berd decision (writes Shopify first)"
      className={`w-full text-left px-3 py-2 text-[11px] font-black uppercase tracking-wider hover:bg-zinc-100 ${v === 'no' ? 'text-red-600' : v === 'check' ? 'text-amber-600' : v ? 'text-green-700' : 'text-zinc-300'}`}>
      {v || 'set...'}
    </button>
  );
}

export default function BerdDecisionDialog({ row, onClose, onApplied }) {
  const productId = String(row && (row.shopify_product_id || '')).replace(/\D/g, '');
  const title = String((row && (row.Title || row.title || row.Name)) || 'this hub');
  const [state, setState] = useState({ loading: true });
  const [decision, setDecision] = useState('');
  const [code, setCode] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  // The dialog is drawn at the end of the page (a portal), not inside the Component library: the grid's sticky header (z-[100]) and frozen columns sit above anything
  // that is drawn inside it, so a dialog there ended up behind them. z-[1000] is above every other layer of the dashboard.
  const [host, setHost] = useState(null);
  useEffect(() => { setHost(document.body); }, []);

  const call = async (url, opts = {}) => { const r = await fetch(url, { headers: authHeader(), ...opts }); const d = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, data: d }; };
  const load = async () => {
    setState({ loading: true });
    const r = await call(`/api/hub-berd?productId=${productId}`);
    if (!r.ok) { setState({ loading: false, error: (r.data && r.data.error) || `HTTP ${r.status}` }); return; }
    setState({ loading: false, ...r.data }); setDecision(r.data.decision || ''); setCode(r.data.code || ''); setText(r.data.text || '');
  };
  useEffect(() => { if (productId) load(); else setState({ loading: false, error: 'This row has no Shopify product id.' }); }, [productId]);

  const send = async (body, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setMessage(null);
    const r = await call('/api/hub-berd', { method: 'POST', body: JSON.stringify({ productId, ...body }) });
    setBusy(false);
    const d = r.data || {};
    if (d.switchedOff) { setMessage({ kind: 'error', text: d.error }); return; }
    if (!r.ok || !d.ok) { setMessage({ kind: 'error', text: d.error || `HTTP ${r.status}` }); return; }
    const lib = d.library || {};
    setMessage({ kind: lib.saved || lib.skipped ? 'ok' : 'warn', text: d.unchanged ? 'Nothing to change: Shopify already has these values.' : 'Saved in Shopify.' + (lib.saved ? ' The library copy of the decision is saved too.' : ` The library copy was NOT saved (${lib.error || 'unknown reason'}). Shopify is right; press Sync Selected from Shopify on this hub's rows to bring the library in line.`) });
    onApplied && onApplied({ productId, decision: body.action === 'undo' ? null : decision, library: lib, undo: body.action === 'undo' });
    load();
  };
  const apply = () => send({ action: 'apply', decision, code, text }, decision === 'no' ? `Customers will no longer be offered Berd spokes with ${title}. Continue?` : null);
  const undo = () => send({ action: 'undo' }, `Put the previous Berd values back on ${title}?`);

  if (!host) return null;
  return createPortal(
    <div className="fixed inset-0 z-[1000] bg-black/40 flex items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 max-h-[calc(100vh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Berd decision</div>
        <div className="text-lg font-black text-zinc-900 mb-1">{title}</div>
        <p className="text-[11px] text-zinc-500 mb-4">Applies to the whole hub (all its variants). The builder reads it from Shopify; <b>no</b> hides Berd spokes for this hub. The reason and note stay in Shopify only; the library keeps just the decision.</p>
        {state.loading && <div className="text-xs font-bold text-zinc-400">Reading Shopify...</div>}
        {state.error && <div className="p-3 rounded-xl bg-red-100 text-red-800 text-xs font-bold">{state.error}</div>}
        {!state.loading && !state.error && (
          <>
            {!state.enabled && <div className="mb-3 p-3 rounded-xl bg-amber-100 text-amber-900 text-xs font-bold">Writing is switched off on the server (BERD_WRITE_ENABLED), so Apply only previews. Nothing will be written.</div>}
            {state.overrides > 0 && <div className="mb-3 p-3 rounded-xl bg-red-100 text-red-800 text-xs font-bold">{state.overrides} variant(s) of this hub carry their own Berd value, which the builder reads first. Clear those in Shopify before using this dialog.</div>}
            <label className="block text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-1">Decision</label>
            <select value={decision} onChange={(e) => setDecision(e.target.value)} className="w-full p-3 rounded-xl border border-zinc-300 text-sm mb-1">
              {['', ...(state.decisions || [])].map((d) => <option key={d} value={d}>{DECISION_HELP[d] || d}</option>)}
            </select>
            <label className="block text-[10px] font-black uppercase tracking-widest text-zinc-500 mt-3 mb-1">Reason</label>
            <select value={code} onChange={(e) => setCode(e.target.value)} disabled={decision === ''} className="w-full p-3 rounded-xl border border-zinc-300 text-sm mb-1">
              <option value="">(no reason)</option>
              {(state.codes || []).map((c) => <option key={c.code} value={c.code}>{c.code}: {c.label}</option>)}
            </select>
            <label className="block text-[10px] font-black uppercase tracking-widest text-zinc-500 mt-3 mb-1">Note (only you see it)</label>
            <input value={text} onChange={(e) => setText(e.target.value)} disabled={decision === ''} maxLength={200} placeholder="free text, saved as  reason: text" className="w-full p-3 rounded-xl border border-zinc-300 text-sm" />
          </>
        )}
        {message && <div className={`mt-4 p-3 rounded-xl text-xs font-bold ${message.kind === 'ok' ? 'bg-green-100 text-green-900' : message.kind === 'warn' ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800'}`}>{message.text}</div>}
        <div className="mt-5 flex items-center gap-2">
          <button type="button" onClick={apply} disabled={busy || state.loading || !!state.error || state.overrides > 0} className={`${btn} bg-black text-white hover:bg-zinc-800 disabled:opacity-40`}>{busy ? 'Working...' : 'Apply'}</button>
          {state.canUndo && <button type="button" onClick={undo} disabled={busy} className={`${btn} bg-zinc-100 text-zinc-700 hover:bg-zinc-200 disabled:opacity-40`}>Undo last change</button>}
          <button type="button" onClick={onClose} className={`${btn} bg-zinc-100 text-zinc-700 hover:bg-zinc-200 ml-auto`}>Close</button>
        </div>
      </div>
    </div>,
    host
  );
}
