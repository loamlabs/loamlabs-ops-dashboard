import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCcw, AlertTriangle, Plus, ChevronDown, ChevronRight, Trash2, History } from 'lucide-react';

// Currency Pricing: products bought in a foreign currency. The page watches the exchange rate, proposes dollar prices, and writes a price
// only when Approve is pressed. Vendor costs are kept in the dashboard's private storage and are never sent to Shopify.
const money = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '-' : '$' + Number(n).toFixed(2));
const pct = (n) => (n === null || n === undefined ? '-' : `${n}%`);
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).replace(' AM', ' am').replace(' PM', ' pm');
const SETTINGS = [
  ['multiplier', 'Import-cost multiplier', 0.01],
  ['bufferPct', 'Rate buffer %', 0.1],
  ['marginPct', 'Target net margin %', 0.5],
  ['discountPct', 'Build discount %', 0.5],
  ['feePct', 'Card fee %', 0.1],
  ['feeFixed', 'Card fee fixed $', 0.01],
  ['minStep', 'Minimum price step $', 1],
  ['holdDays', 'Hold days before lowering', 1],
  ['flagMarginPct', 'Red flag below margin %', 0.5],
];
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';

export default function CurrencyPricing({ getAuth }) {
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(null);            // { kind: 'ok' | 'bad', text }
  const [input, setInput] = useState('');
  const [open, setOpen] = useState({});
  const [drafts, setDrafts] = useState({});          // productId -> { settings: {}, costs: {}, costAll: '' } not saved yet

  const call = useCallback(async (body) => {
    const res = await fetch('/api/currency-pricing', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': getAuth() }, body: JSON.stringify(body) }
      : { headers: { 'x-dashboard-auth': getAuth() } });
    const data = await res.json().catch(() => ({ error: 'The server sent no readable answer.' }));
    return { okHttp: res.ok, data };
  }, [getAuth]);

  const load = useCallback(async () => {
    const { okHttp, data } = await call(null);
    if (okHttp) setView(data); else setNote({ kind: 'bad', text: data.error || 'Could not load the page.' });
  }, [call]);
  useEffect(() => { load(); }, [load]);

  const act = async (label, body, okText) => {
    setBusy(label); setNote(null);
    try {
      const { data } = await call(body);
      if (data.view) setView(data.view);
      if (data.ok) { setNote({ kind: 'ok', text: typeof okText === 'function' ? okText(data) : okText }); return data; }
      setNote({ kind: 'bad', text: data.error || 'That did not work.' });
    } catch (e) { setNote({ kind: 'bad', text: 'That did not work: ' + e.message }); }
    finally { setBusy(''); }
    return null;
  };

  const draftOf = (pid) => drafts[pid] || { settings: {}, costs: {}, costAll: '' };
  const setDraft = (pid, patch) => setDrafts((d) => ({ ...d, [pid]: { ...draftOf(pid), ...patch } }));
  const dirty = (pid) => { const d = drafts[pid]; return !!d && (Object.keys(d.settings).length > 0 || Object.keys(d.costs).length > 0 || d.costAll !== ''); };
  const save = async (pid) => {
    const d = draftOf(pid);
    const patch = {};
    if (Object.keys(d.settings).length) patch.settings = d.settings;
    if (Object.keys(d.costs).length) patch.costs = d.costs;
    if (d.costAll !== '') patch.costAll = d.costAll;
    const out = await act('save' + pid, { action: 'save', productId: pid, patch }, 'Saved. Press Check now to see the new numbers.');
    if (out) setDrafts((x) => { const y = { ...x }; delete y[pid]; return y; });
  };

  if (!view) return <div className="text-zinc-400 font-bold text-sm">{note ? note.text : 'Loading Currency Pricing...'}</div>;
  const products = Object.entries(view.products);
  const paused = products.filter(([, p]) => !p.active && Object.keys(p.costs || {}).length > 0);
  const rateBad = !view.rate.date || !view.rate.fresh || view.rateProblem;

  return (
    <>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-4xl font-black tracking-tight text-zinc-900 uppercase italic">Currency Pricing</h1>
          <div className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mt-1">Dollar prices for parts bought in another currency. Nothing is written until you press Approve.</div>
        </div>
        <button onClick={() => act('check', { action: 'check' }, (d) => `Checked. ${d.summary.proposals} product(s) with a proposal, ${d.summary.flags} variant(s) under the margin floor. Nothing was written to the store.`)} disabled={!!busy} className={`${btn} bg-black text-white border-black flex items-center gap-2`}>
          <RefreshCcw size={14} className={busy === 'check' ? 'animate-spin' : ''} /> Check now
        </button>
      </div>

      {view.missingTable && <div className="mb-4 p-4 rounded-xl bg-red-600 text-white font-bold text-sm">The storage table does not exist yet. Run CURRENCY_PRICING_TABLE.sql once in Supabase (SQL Editor), then reload this page.</div>}
      {rateBad && <div className="mb-4 p-4 rounded-xl bg-red-600 text-white font-bold text-sm flex items-center gap-2"><AlertTriangle size={16} /> {view.rateProblem || (view.rate.date ? `The newest exchange rate is from ${view.rate.date}, more than ${view.rate.maxAgeDays} days old.` : 'No exchange rate has been read yet. Press Check now.')} No proposals are made until a fresh rate is read.</div>}
      {view.window.blocked && <div className="mb-4 p-3 rounded-xl bg-amber-100 text-amber-900 font-bold text-xs">Store writes are blocked right now ({view.window.label} Eastern). Approve is queued and applies when the window ends; Undo refuses until then.</div>}
      {note && <div className={`mb-4 p-3 rounded-xl font-bold text-sm ${note.kind === 'ok' ? 'bg-green-100 text-green-900' : 'bg-red-100 text-red-800'}`}>{note.text}</div>}

      <div className="mb-6 p-4 bg-white rounded-2xl border border-zinc-200 text-xs text-zinc-600 flex flex-wrap gap-x-8 gap-y-1">
        <span><b>Official rate</b> (European Central Bank reference rate){view.rate.date ? ` of ${view.rate.date}` : ''}:</span>
        {Object.entries(view.rate.perCurrency).map(([c, r]) => <span key={c}>1 {c} = <b>{r ? '$' + r.toFixed(4) : 'no rate'}</b></span>)}
        <span>Last check: {view.lastCheck ? when(view.lastCheck) + ' Eastern' : 'never'}</span>
      </div>

      <div className="mb-8 flex items-center gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Add a product: paste its Shopify ID, gid or admin link" className="flex-grow p-3 rounded-xl border border-zinc-300 text-sm" />
        <button disabled={!!busy || !input.trim()} onClick={async () => { const out = await act('add', { action: 'add', input }, (d) => `Added "${d.title}" (${d.variants} variants), paused. Enter the vendor cost, save, then Activate.`); if (out) { setInput(''); setOpen((o) => ({ ...o, [out.productId]: true })); } }} className={`${btn} bg-blue-600 text-white border-blue-600 flex items-center gap-1`}><Plus size={14} /> Add product</button>
        {paused.length > 1 && <button disabled={!!busy} onClick={async () => { if (!window.confirm(`Activate all ${paused.length} paused products that have a cost? From then on the daily check makes proposals for them. No price is written until you press Approve.`)) return; for (const [pid] of paused) await call({ action: 'save', productId: pid, patch: { active: true } }); await act('check', { action: 'check' }, `Activated ${paused.length} products and checked. Nothing was written to the store.`); }} className={`${btn} bg-green-600 text-white border-green-600`}>Activate all {paused.length} paused</button>}
      </div>

      {Object.keys(view.held || {}).length > 0 && (
        <div className="mb-6 p-4 rounded-2xl border-2 border-zinc-300 bg-zinc-50">
          <div className="text-[10px] font-black uppercase text-zinc-600 mb-1">Waiting period (not in the approvals list, no email yet)</div>
          <div className="text-[11px] text-zinc-500 mb-2">A lower price waits {Math.max(...Object.values(view.held).map((h) => h.holdDays))} days. If the number still holds when the wait ends, it is proposed and emailed. If it stops being lower, the clock resets and nothing is sent.</div>
          {Object.entries(view.held).map(([pid, h]) => {
            const groups = Object.values(h.items.reduce((g, i) => { const k = `${i.old}|${i.new}|${i.day}`; g[k] = g[k] || { ...i, n: 0 }; g[k].n++; return g; }, {}));
            return <div key={pid} className="py-1 text-sm text-zinc-900 border-t border-zinc-200"><b>{h.title}</b>{groups.map((g, i) => <div key={i} className="ml-3 text-xs"><b>Day {g.day} of {h.holdDays}</b>: {g.n} variant{g.n === 1 ? '' : 's'} {money(g.old)} → {money(g.new)} <span className="text-zinc-500">(waiting since {g.since})</span></div>)}</div>;
          })}
        </div>
      )}

      {Object.keys(view.ignores || {}).length > 0 && (
        <div className="mb-6 p-4 rounded-2xl border-2 border-zinc-300 bg-zinc-50">
          <div className="text-[10px] font-black uppercase text-zinc-600 mb-1">Ignored (no proposals, no email, store price unchanged)</div>
          <div className="text-[11px] text-zinc-500 mb-2">Ignore snoozes one product for 30 days; a raise that would leave the margin under the red-flag line still comes through. It is not the Paused switch: Paused stops a product for good until you switch it on again.</div>
          {Object.entries(view.ignores).map(([pid, ig]) => (
            <div key={pid} className="py-2 text-sm text-zinc-900 border-t border-zinc-200 flex flex-wrap items-center gap-3">
              <div className="flex-grow"><b>{ig.title}</b><div className="text-xs text-zinc-500">{ig.count} variant{ig.count === 1 ? '' : 's'}, ignored {when(ig.at)}, proposes again after {ig.until}{ig.items && ig.items[0] ? `, ignored price ${money(ig.items[0].new)} (margin ${pct(ig.items[0].marginOld)} → ${pct(ig.items[0].marginNew)})` : ''}</div></div>
              <button disabled={!!busy} onClick={() => act('unignore' + pid, { action: 'unignore', productId: pid }, 'Ignore removed. Press Check now to see its proposal again.')} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Undo ignore</button>
            </div>
          ))}
        </div>
      )}

      {products.length === 0 && <div className="text-zinc-400 text-sm font-bold">No products yet. Paste a product ID above.</div>}

      {products.map(([pid, p]) => {
        const info = view.rows[pid] || {}, rows = info.rows || [], pr = view.proposals[pid], flags = view.flags[pid] || [], undoable = view.undoable[pid];
        const d = draftOf(pid), s = { ...p.settings, ...d.settings };
        const prices = [...new Set(rows.map((r) => r.current))].filter((x) => x !== null), needs = [...new Set(rows.map((r) => r.needed))].filter((x) => x !== null);
        const isOpen = !!open[pid];
        const groups = pr ? Object.values(pr.items.reduce((g, i) => { const k = `${i.old}|${i.new}`; g[k] = g[k] || { ...i, n: 0 }; g[k].n++; return g; }, {})) : [];
        return (
          <div key={pid} className={`mb-4 bg-white rounded-2xl border-2 ${flags.length ? 'border-red-400' : pr ? 'border-amber-300' : 'border-zinc-200'}`}>
            <div className="p-4 flex flex-wrap items-center gap-3">
              <button onClick={() => setOpen((o) => ({ ...o, [pid]: !isOpen }))} className="text-zinc-500">{isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</button>
              <div className="flex-grow min-w-[240px]">
                <div className="font-black text-sm text-zinc-900">{p.title} <span className="text-zinc-400 font-bold text-[10px] uppercase ml-1">{p.vendor}{info.status && info.status !== 'ACTIVE' ? ` · ${info.status}` : ''}</span></div>
                <div className="text-[11px] text-zinc-500">
                  {rows.length} variants · store price {prices.length ? prices.map(money).join(', ') : '-'} · needed {needs.length ? needs.map(money).join(', ') : 'press Check now'} · {p.settings.currency}
                  {info.problem ? <span className="text-red-600 font-bold"> · {info.problem}</span> : null}
                </div>
              </div>
              <button disabled={!!busy} onClick={() => act('toggle' + pid, { action: 'save', productId: pid, patch: { active: !p.active } }, p.active ? 'Paused. No proposals are made for it.' : 'Activated. Press Check now for its first proposal.')} className={`${btn} ${p.active ? 'bg-green-100 text-green-800 border-green-300' : 'bg-zinc-100 text-zinc-500 border-zinc-300'}`}>{p.active ? 'Active' : 'Paused (click to activate)'}</button>
            </div>

            {flags.length > 0 && <div className="mx-4 mb-3 p-3 rounded-xl bg-red-600 text-white text-xs font-bold flex items-center gap-2"><AlertTriangle size={14} /> {flags.length} variant{flags.length === 1 ? '' : 's'} under {p.settings.flagMarginPct}% margin at the store price (lowest {Math.min(...flags.map((f) => f.margin))}%).</div>}
            {(info.compareAt || []).length > 0 && <div className="mx-4 mb-3 p-2 rounded-xl bg-amber-50 text-amber-900 text-[11px] font-bold">Compare-at price is filled on {info.compareAt.length} variant{info.compareAt.length === 1 ? '' : 's'} ({[...new Set(info.compareAt.map((c) => money(c.compareAt)))].join(', ')}). This page never changes compare-at; clear it in Shopify if it should be empty.</div>}
            {!p.active && info.wouldPropose > 0 && <div className="mx-4 mb-3 p-2 rounded-xl bg-zinc-100 text-zinc-600 text-[11px] font-bold">Paused: if active, {info.wouldPropose} variant{info.wouldPropose === 1 ? '' : 's'} would get a price proposal today.</div>}

            {pr && (
              <div className="mx-4 mb-3 p-4 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-[10px] font-black uppercase text-amber-800 mb-2">Proposal · 1 {pr.currency} = ${pr.rate} (rate of {pr.rateDate})</div>
                {groups.map((g, i) => <div key={i} className="text-sm text-zinc-900"><b>{g.n}</b> variant{g.n === 1 ? '' : 's'}: {money(g.old)} → <b>{money(g.new)}</b> <span className={g.direction === 'lower' ? 'text-blue-700 font-bold' : 'text-zinc-500'}>({g.direction === 'lower' ? 'LOWER' : 'raise'}; margin {pct(g.marginOld)} → {pct(g.marginNew)})</span></div>)}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button disabled={!!busy} onClick={() => { if (window.confirm(`Write the new price to ${pr.items.length} variant(s) of "${p.title}" in Shopify now?`)) act('approve' + pid, { action: 'approve', productId: pid }, (o) => o.queued ? `Queued: store writes are blocked right now, so this approval will apply at ${o.applyAt} after a fresh check${o.alreadyQueued ? ' (it was already queued)' : ''}. Cancel it from the Queued approvals box above.` : `Approved: ${o.written} price(s) written to Shopify and read back.${o.compareAtLeftAlone ? ` Compare-at left alone on ${o.compareAtLeftAlone}.` : ''}`); }} className={`${btn} bg-green-600 text-white border-green-600`}>Approve ({pr.items.length})</button>
                  <button disabled={!!busy} onClick={() => { if (window.confirm(`Ignore this proposal for "${p.title}"? The store price stays as it is and no new proposal comes for 30 days (a raise that leaves the margin under the red-flag line still comes through). Nothing is written to Shopify.`)) act('ignore' + pid, { action: 'ignore', productId: pid }, (o) => `Ignored until ${o.until}. The store price was not changed. Undo it in the Ignored box below.`); }} className={`${btn} bg-zinc-700 text-white border-zinc-700`}>Ignore</button>
                  <button disabled={!!busy} onClick={() => act('dry' + pid, { action: 'approve', productId: pid, dryRun: true }, (o) => `Test only, nothing written: Approve would set ${o.count} variant(s), for example "${o.changes[0].title}" ${money(o.changes[0].old)} to ${money(o.changes[0].new)}.${o.wouldBeBlocked ? ` Right now it would refuse: store writes are blocked (${o.wouldBeBlocked}).` : ''}`)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Test approve (writes nothing)</button>
                </div>
              </div>
            )}
            {undoable && <div className="mx-4 mb-3 flex items-center gap-3 text-[11px] text-zinc-600"><History size={14} /> Last approved change: {undoable.count} variant(s), {money(undoable.to)} → {money(undoable.from)}.
              <button disabled={!!busy} onClick={() => { if (window.confirm(`Put the previous price back on ${undoable.count} variant(s) of "${p.title}" in Shopify now?`)) act('undo' + pid, { action: 'undo', productId: pid }, (o) => `Undone: ${o.restored} price(s) put back.${o.skipped ? ` ${o.skipped} skipped because their price was changed since.` : ''}`); }} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Undo</button></div>}

            {isOpen && (
              <div className="px-4 pb-4 border-t border-zinc-100 pt-4">
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
                  <label className="text-[10px] font-black uppercase text-zinc-500">Pricing rule
                    <select value={s.rule} onChange={(e) => setDraft(pid, { settings: { ...d.settings, rule: e.target.value } })} className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal normal-case text-zinc-900">{Object.entries(view.rules).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
                  <label className="text-[10px] font-black uppercase text-zinc-500">Vendor currency
                    <select value={s.currency} onChange={(e) => setDraft(pid, { settings: { ...d.settings, currency: e.target.value } })} className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal text-zinc-900">{[...new Set([s.currency, ...view.currencies])].map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
                  {SETTINGS.map(([k, label, step]) => (
                    <label key={k} className="text-[10px] font-black uppercase text-zinc-500">{label}
                      <input type="number" step={step} value={s[k]} onChange={(e) => setDraft(pid, { settings: { ...d.settings, [k]: e.target.value } })} className="mt-1 w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal text-zinc-900" /></label>
                  ))}
                </div>
                <div className="flex flex-wrap items-end gap-3 mb-4">
                  <label className="text-[10px] font-black uppercase text-zinc-500">One vendor cost for all variants ({s.currency})
                    <input type="number" step="0.01" value={d.costAll} onChange={(e) => setDraft(pid, { costAll: e.target.value })} placeholder="e.g. 100.00" className="mt-1 block w-48 p-2 rounded-lg border border-zinc-300 text-sm font-normal text-zinc-900" /></label>
                  <button disabled={!!busy || !dirty(pid)} onClick={() => save(pid)} className={`${btn} bg-blue-600 text-white border-blue-600`}>Save settings and costs</button>
                  <button disabled={!!busy} onClick={() => { if (window.confirm(`Take "${p.title}" off this page? Its settings and costs here are removed. Nothing changes in Shopify.`)) act('remove' + pid, { action: 'remove', productId: pid }, 'Removed from this page. Nothing changed in Shopify.'); }} className={`${btn} bg-white text-red-600 border-red-200 flex items-center gap-1`}><Trash2 size={12} /> Remove from page</button>
                </div>
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-[10px] uppercase text-zinc-400"><th className="py-1">Variant</th><th>Vendor cost ({s.currency})</th><th>Store price</th><th>Margin now</th><th>Needed price</th><th>Margin then</th><th>Status</th></tr></thead>
                  <tbody>
                    {rows.length === 0 && <tr><td colSpan={7} className="py-2 text-zinc-400">Press Check now to load the variants.</td></tr>}
                    {rows.map((r) => (
                      <tr key={r.variantId} className="border-t border-zinc-100">
                        <td className="py-1 pr-2">{r.title}</td>
                        <td><input type="number" step="0.01" value={d.costs[r.variantId] !== undefined ? d.costs[r.variantId] : (p.costs[r.variantId] ?? '')} onChange={(e) => setDraft(pid, { costs: { ...d.costs, [r.variantId]: e.target.value } })} className="w-24 p-1 rounded border border-zinc-300" /></td>
                        <td>{money(r.current)}</td>
                        <td className={r.marginNow !== null && r.marginNow < p.settings.flagMarginPct ? 'text-red-600 font-black' : ''}>{pct(r.marginNow)}</td>
                        <td className="font-bold">{money(r.needed)}</td>
                        <td>{pct(r.marginNew)}</td>
                        <td>{r.action === 'raise' ? 'raise' : r.action === 'lower' ? 'lower' : r.action === 'waiting' ? `lower after ${p.settings.holdDays} checks (${r.lowCount} so far)` : r.needed === null ? 'no cost entered' : 'in line'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      <h2 className="mt-10 mb-3 text-[10px] font-black uppercase text-zinc-400 tracking-[0.2em] italic">Change log (newest first)</h2>
      <div className="bg-white rounded-2xl border border-zinc-200 p-4 overflow-auto">
        {view.log.length === 0 ? <div className="text-zinc-400 text-xs font-bold">No price has been changed from this page yet.</div> : (
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[10px] uppercase text-zinc-400"><th className="py-1">When (Eastern)</th><th>What</th><th>Product</th><th>Variant</th><th>Old</th><th>New</th><th>Rate</th><th>Margin</th></tr></thead>
            <tbody>{view.log.map((l, i) => (
              <tr key={i} className="border-t border-zinc-100"><td className="py-1 pr-2 whitespace-nowrap">{when(l.at)}</td><td className="font-bold">{l.action}</td><td>{l.title}</td><td>{l.variant}</td><td>{money(l.old)}</td><td>{money(l.new)}</td><td>1 {l.currency} = ${l.rate} ({l.rateDate})</td><td>{pct(l.marginOld)} → {pct(l.marginNew)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
