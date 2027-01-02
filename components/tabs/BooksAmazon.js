import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Download, Upload } from 'lucide-react';

// Books tab: Amazon invoices (and the Berd order e-mail), the equipment register, and "paid outside the business".
// Only order number, date, item titles, prices, tax, totals, the last 4 digits of a card and a "paid by" label are kept. The PDF is read in memory and thrown away.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const num = (s) => cents(Math.round(Number(s || 0) * 100));
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const tdWrap = 'px-1.5 py-1.5 text-xs text-left align-top';
const field = 'p-1.5 rounded-lg border border-zinc-300 text-xs';
const PAID = { card_3007: 'Card 3007', card_3576: 'Old card 3576', checking: 'Checking 4924', family_card: "Family card (wife's)", other: 'Other' };
const CLS = { review: 'Review (not decided)', business_expense: 'Business expense', cost_of_goods: 'Cost of goods', equipment: 'Equipment', personal: 'Personal (not business)' };
const TREAT = { accountant_decides: 'Accountant decides', expense: 'Expense it', depreciate: 'Depreciate' };
const readB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('Could not read the file.')); r.readAsDataURL(file); });
const DownloadBtn = ({ onClick, label = 'CSV' }) => <button onClick={onClick} className={`${btn} bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1`}><Download size={11} /> {label}</button>;
const Recon = ({ r }) => (r.ok ? <span className="font-black text-green-700">GREEN{r.computed ? ' (computed)' : ''}</span> : <span className="font-black text-red-700">RED</span>);

export function AmazonPage({ call, tick, setNote, onChange }) {
  const [account, setAccount] = useState('family');
  const [paidBy, setPaidBy] = useState('auto');
  const [defClass, setDefClass] = useState('');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState(null);
  const [year, setYear] = useState('');
  const [open, setOpen] = useState({});
  const [manual, setManual] = useState(null);
  const input = useRef(null);
  const load = useCallback(async () => { const { ok, data } = await call(`view=amazon_orders${year ? '&year=' + year : ''}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, year, setNote]);
  useEffect(() => { load(); }, [load, tick]);
  const send = async (it, action, extra = {}) => call('', { action, fileName: it.name, dataBase64: await readB64(it.file), ...extra });
  const choose = async (fl) => {
    const list = [...fl].map((f, i) => ({ id: Date.now() + i, name: f.name, file: f, status: 'reading' }));
    setItems((x) => [...x, ...list]);
    for (const it of list) {
      try { const { ok, data } = await send(it, 'amz_preview'); setItems((x) => x.map((y) => (y.id === it.id ? (ok && data.ok ? { ...y, status: 'ready', preview: data } : { ...y, status: 'error', error: data.error || 'Could not read this file.' }) : y))); }
      catch (e) { setItems((x) => x.map((y) => (y.id === it.id ? { ...y, status: 'error', error: e.message } : y))); }
    }
  };
  const save = async (it, saveAnyway) => {
    setBusy(true);
    try {
      const pb = paidBy === 'auto' ? it.preview.suggestedPaidBy : paidBy;
      const { data } = await send(it, 'amz_save', { accountLabel: account, paidBy: pb, defaultClass: defClass || null, saveAnyway });
      setItems((x) => x.map((y) => (y.id === it.id ? (data.ok ? { ...y, status: 'saved', result: data } : { ...y, status: 'ready', error: data.error }) : y))); if (data.ok) { load(); onChange(); }
    } finally { setBusy(false); }
  };
  const saveAllGreen = async () => { for (const it of items.filter((y) => y.status === 'ready' && y.preview.recon.ok && !y.preview.alreadySaved)) await save(it, false); };
  const classify = async (ids, classification, category_id) => { const { data } = await call('', { action: 'amz_classify', itemIds: ids, classification, category_id: category_id || null }); if (data.ok) { setNote({ kind: 'ok', text: `${data.changed} item${data.changed === 1 ? '' : 's'} changed${data.equipmentMade ? `; ${data.equipmentMade} added to the equipment register` : ''}${data.equipmentRemoved ? `; ${data.equipmentRemoved} removed from it` : ''}.` }); load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); };
  const editOrder = async (id, patch) => { const { data } = await call('', { action: 'amz_order_edit', id, ...patch }); if (data.ok) { load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); };
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const greens = items.filter((y) => y.status === 'ready' && y.preview.recon.ok && !y.preview.alreadySaved).length;
  const cats = v.categories.filter((c) => c.kind !== 'not_pl' && c.kind !== 'income');
  return (
    <div>
      <div className="p-4 bg-white rounded-2xl border-2 border-zinc-200 mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[10px] font-black uppercase text-zinc-500">Whose Amazon account<select value={account} onChange={(e) => setAccount(e.target.value)} className={field + ' block font-normal'}><option value="jerry">Jerry's Amazon</option><option value="family">Family account</option></select></label>
          <label className="text-[10px] font-black uppercase text-zinc-500">Paid by (for the whole upload)<select value={paidBy} onChange={(e) => setPaidBy(e.target.value)} className={field + ' block font-normal'}><option value="auto">From the card on each invoice (3007 or 3576, any other card = family card)</option>{Object.entries(PAID).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-[10px] font-black uppercase text-zinc-500">Every item starts as<select value={defClass} onChange={(e) => setDefClass(e.target.value)} className={field + ' block font-normal'}><option value="">Review (I will decide each one)</option><option value="equipment">Equipment</option><option value="cost_of_goods">Cost of goods</option><option value="personal">Personal (not business)</option></select></label>
          <input ref={input} type="file" multiple accept=".pdf,application/pdf" className="hidden" onChange={(e) => { choose(e.target.files); e.target.value = ''; }} />
          <button onClick={() => input.current && input.current.click()} className={`${btn} bg-zinc-900 text-white border-zinc-900 inline-flex items-center gap-2`}><Upload size={12} /> Choose invoices</button>
          {greens > 0 && <button disabled={busy} onClick={saveAllGreen} className={`${btn} bg-green-700 text-white border-green-700`}>Save all {greens} green</button>}
          <button onClick={() => setManual({ orderNumber: '', orderDate: '', items: [{ title: '', quantity: 1, price: '' }], tax: '', shipping: '', total: '', receiptName: '', note: '' })} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Enter an order by hand</button>
          {items.length > 0 && <button onClick={() => setItems([])} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Clear list</button>}
        </div>
        <div className="mt-2 text-[11px] text-zinc-500">Drop the invoice PDFs (Amazon: Your Orders, View order details, Print) or the Berd order e-mail PDF. Nothing is saved until you press Save. An order already saved is skipped. The customer name and address on an invoice are never read or kept.</div>
      </div>
      {manual && (
        <div className="p-4 bg-white rounded-2xl border-2 border-zinc-900 mb-4">
          <div className="font-black text-sm mb-2">Order without a PDF</div>
          <div className="flex flex-wrap gap-2 mb-2">
            <input value={manual.orderNumber} onChange={(e) => setManual({ ...manual, orderNumber: e.target.value })} placeholder="order number" className={field + ' w-44'} />
            <input type="date" value={manual.orderDate} onChange={(e) => setManual({ ...manual, orderDate: e.target.value })} className={field} />
            <select value={paidBy === 'auto' ? 'other' : paidBy} onChange={(e) => setPaidBy(e.target.value)} className={field}>{Object.entries(PAID).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <input value={manual.receiptName} onChange={(e) => setManual({ ...manual, receiptName: e.target.value })} placeholder="receipt file name (optional)" className={field + ' w-48'} />
          </div>
          {manual.items.map((it, i) => (<div key={i} className="flex gap-2 mb-1"><input value={it.title} onChange={(e) => setManual({ ...manual, items: manual.items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} placeholder="item" className={field + ' flex-grow'} /><input value={it.quantity} onChange={(e) => setManual({ ...manual, items: manual.items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) })} className={field + ' w-14 text-right'} /><input value={it.price} onChange={(e) => setManual({ ...manual, items: manual.items.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)) })} placeholder="price each" className={field + ' w-24 text-right'} /></div>))}
          <div className="flex flex-wrap gap-2 mt-2 items-center">
            <button className={`${btn} bg-white text-zinc-700 border-zinc-300`} onClick={() => setManual({ ...manual, items: [...manual.items, { title: '', quantity: 1, price: '' }] })}>Add item</button>
            <input value={manual.shipping} onChange={(e) => setManual({ ...manual, shipping: e.target.value })} placeholder="shipping" className={field + ' w-20 text-right'} />
            <input value={manual.tax} onChange={(e) => setManual({ ...manual, tax: e.target.value })} placeholder="tax" className={field + ' w-20 text-right'} />
            <input value={manual.total} onChange={(e) => setManual({ ...manual, total: e.target.value })} placeholder="total" className={field + ' w-24 text-right'} />
            <button className={`${btn} bg-zinc-900 text-white border-zinc-900`} onClick={async () => { const { data } = await call('', { action: 'amz_manual', ...manual, accountLabel: account, paidBy: paidBy === 'auto' ? 'other' : paidBy }); if (data.ok) { setNote({ kind: 'ok', text: data.skipped ? data.message : 'Order saved.' }); setManual(null); load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); }}>Save order</button>
            <button className={`${btn} bg-white text-zinc-600 border-zinc-300`} onClick={() => setManual(null)}>Cancel</button>
          </div>
        </div>)}
      {items.map((it) => (
        <div key={it.id} className="mb-3 p-4 bg-white rounded-2xl border-2 border-zinc-200">
          <div className="flex flex-wrap items-center gap-3">
            <div className="font-black text-sm text-zinc-900 flex-grow min-w-[240px]">{it.name}</div>
            {it.status === 'reading' && <span className="text-xs text-zinc-500 font-bold">Reading...</span>}
            {it.status === 'error' && <span className="text-xs text-red-700 font-bold">{it.error}</span>}
            {it.status === 'saved' && <span className="text-xs text-green-700 font-bold">{it.result.skipped ? it.result.message : `Saved: ${it.result.items} item${it.result.items === 1 ? '' : 's'}${it.result.equipment ? `, ${it.result.equipment} in the equipment register` : ''}.`}</span>}
            {it.status === 'ready' && it.preview && (<>
              <span className="text-xs text-zinc-600">order {it.preview.orderNumber} · {it.preview.orderDate} · {it.preview.items.length} item{it.preview.items.length === 1 ? '' : 's'} · items {cents(it.preview.itemsCents)} · tax {cents(it.preview.taxCents)} ({it.preview.taxSource}) · total {cents(it.preview.totalCents)} ({it.preview.totalSource}){it.preview.cardLast4 ? ` · card ${it.preview.cardLast4}` : ''}{it.preview.status !== 'ok' ? ` · ${it.preview.status.replace('_', ' ')}` : ''}</span>
              <span className="text-xs"><Recon r={it.preview.recon} /></span>
              {it.preview.alreadySaved ? <span className="text-xs text-zinc-500">already saved</span> : it.preview.recon.ok ? <button disabled={busy} onClick={() => save(it, false)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Save</button> : <button disabled={busy} onClick={() => { if (window.confirm('The invoice does not add up. Save anyway?')) save(it, true); }} className={`${btn} bg-red-700 text-white border-red-700`}>Save anyway</button>}
            </>)}
          </div>
          {it.error && it.status === 'ready' && <div className="mt-2 text-xs text-red-700 font-bold">{it.error}</div>}
          {it.status === 'ready' && it.preview && !it.preview.recon.ok && <div className="mt-2 p-2 rounded-lg bg-red-50 text-red-900 text-xs font-bold">RED: {it.preview.recon.note}.</div>}
          {it.status === 'ready' && it.preview && (
            <details className="mt-2"><summary className="text-[11px] font-black uppercase text-zinc-600 cursor-pointer">Items ({it.preview.items.length})</summary>
              <table className="w-full mt-2"><tbody>{it.preview.items.map((x, i) => <tr key={i} className="border-t border-zinc-100"><td className={tdWrap}>{x.title}</td><td className={td}>{x.quantity > 1 ? `${x.quantity} x ${cents(x.unitCents)}` : ''}</td><td className={td}>{cents(x.cents)}</td><td className={tdWrap + ' text-zinc-400'}>Suggested: {x.suggested === 'review' ? 'nothing obvious' : CLS[x.suggested]}</td></tr>)}</tbody></table></details>)}
        </div>))}
      <div className="flex flex-wrap items-center gap-3 mt-6 mb-2">
        <h3 className="text-sm font-black uppercase text-zinc-700">Saved orders ({v.totals.orders}) · {v.totals.items} items · {cents(v.totals.totalCents)} · still to decide: {v.counts.review} item{v.counts.review === 1 ? '' : 's'}</h3>
        <select value={year} onChange={(e) => setYear(e.target.value)} className={field}><option value="">All years</option>{[2027, 2026, 2025].map((y) => <option key={y}>{y}</option>)}</select>
      </div>
      {v.orders.length === 0 && <div className="text-zinc-400 text-sm font-bold">No orders saved yet.</div>}
      {v.orders.map((o) => (
        <div key={o.id} className="mb-2 bg-white rounded-2xl border-2 border-zinc-200">
          <div className="p-3 flex flex-wrap items-center gap-3 cursor-pointer" onClick={() => setOpen({ ...open, [o.id]: !open[o.id] })}>
            <div className="font-black text-sm">{o.source === 'berd' ? 'Berd #' : o.source === 'manual' ? 'Order ' : 'Amazon '}{o.order_number}</div>
            <div className="text-xs text-zinc-600">{o.order_date} · {o.account_label === 'jerry' ? "Jerry's account" : 'family account'} · items {num(o.items_subtotal)} · tax {num(o.tax)} · total <b>{num(o.total)}</b>{o.total_source === 'computed' ? ' (computed)' : ''}</div>
            {o.status !== 'ok' && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-900">{o.status.replace('_', ' ')}{o.status === 'refunded' ? ' (left out of every report)' : ''}</span>}
            {!o.recon_ok && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-red-100 text-red-900">RED</span>}
            {o.bank_line_id && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-green-100 text-green-900">linked to statement line #{o.bank_line_id}</span>}
            <span className="text-[11px] text-zinc-500">{o.items.filter((i) => i.classification === 'review').length} to decide</span>
          </div>
          {open[o.id] && <OrderBody o={o} cats={cats} classify={classify} editOrder={editOrder} call={call} setNote={setNote} onChange={() => { load(); onChange(); }} />}
        </div>))}
    </div>
  );
}

function OrderBody({ o, cats, classify, editOrder, call, setNote, onChange }) {
  const [pick, setPick] = useState({});
  const [matches, setMatches] = useState(null);
  const [all, setAll] = useState({ cls: 'equipment', cat: '' });
  const reviewIds = o.items.filter((i) => i.classification === 'review').map((i) => i.id);
  const look = async () => { const { ok, data } = await call(`view=amazon_matches&orderId=${o.id}`); if (ok) setMatches(data.matches); };
  const link = async (id) => { const { data } = await call('', { action: 'amz_link_bank', orderId: o.id, bankLineId: id }); if (data.ok) { setNote({ kind: 'ok', text: id ? 'Linked. The statement line is now counted from the invoice, not twice.' : 'Unlinked.' }); setMatches(null); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); };
  return (
    <div className="px-3 pb-3 border-t border-zinc-100">
      <div className="py-2 flex flex-wrap items-center gap-3 text-[11px] text-zinc-600">
        <label>Paid by <select value={o.paid_by} onChange={(e) => editOrder(o.id, { paid_by: e.target.value })} className={field}>{Object.entries(PAID).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Account <select value={o.account_label} onChange={(e) => editOrder(o.id, { account_label: e.target.value })} className={field}><option value="jerry">Jerry's</option><option value="family">Family</option></select></label>
        <label>Status <select value={o.status} onChange={(e) => editOrder(o.id, { status: e.target.value })} className={field}><option value="ok">ok</option><option value="partly_refunded">partly refunded</option><option value="refunded">refunded (left out)</option></select></label>
        {o.card_last4 && <span>card {o.card_last4}</span>}{o.file_name && <span>file {o.file_name}</span>}
        {!o.bank_line_id ? <button onClick={look} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Find its statement line</button> : <button onClick={() => link(null)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Unlink statement line</button>}
      </div>
      {matches && <div className="mb-2 p-2 rounded-lg bg-zinc-50 text-[11px]">{matches.length === 0 ? 'No statement line with this amount within 6 days.' : matches.map((m) => <div key={m.id} className="flex items-center gap-2">{m.posted_date} · card/acct {m.account_last4} · {m.description} · {num(m.amount)} <button className="underline font-black" onClick={() => link(m.id)}>Link</button></div>)}</div>}
      {reviewIds.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px]">
          <b>All {reviewIds.length} undecided items in this order are:</b>
          <select value={all.cls} onChange={(e) => setAll({ ...all, cls: e.target.value })} className={field}>{Object.entries(CLS).filter(([k]) => k !== 'review').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {all.cls === 'business_expense' && <select value={all.cat} onChange={(e) => setAll({ ...all, cat: e.target.value })} className={field}><option value="">Schedule C category...</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          <button onClick={() => classify(reviewIds, all.cls, all.cat)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Apply to all</button>
        </div>)}
      <table className="w-full"><thead><tr><th className={th + ' text-left'}>Item</th><th className={th}>Qty</th><th className={th}>Line</th><th className={th + ' text-left'}>What it is</th><th className={th}></th></tr></thead>
        <tbody>{o.items.map((i) => { const p = pick[i.id] || { cls: i.classification, cat: i.category_id || '' }; return (
          <tr key={i.id} className="border-t border-zinc-100 align-top"><td className={tdWrap}>{i.title}{i.classification === 'review' && i.suggested && i.suggested !== 'review' && <div className="text-[10px] text-zinc-400">Suggested: {CLS[i.suggested]}</div>}</td><td className={td}>{i.quantity}</td><td className={td}>{num(i.line_total)}</td>
            <td className={tdWrap}><select value={p.cls} onChange={(e) => setPick({ ...pick, [i.id]: { ...p, cls: e.target.value } })} className={field}>{Object.entries(CLS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>{p.cls === 'business_expense' && <select value={p.cat} onChange={(e) => setPick({ ...pick, [i.id]: { ...p, cat: e.target.value } })} className={field + ' ml-1'}><option value="">Schedule C category...</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</td>
            <td className={td}>{(p.cls !== i.classification || String(p.cat) !== String(i.category_id || '')) && <button className="text-[10px] font-black uppercase text-zinc-700" onClick={() => classify([i.id], p.cls, p.cat)}>Save</button>}</td></tr>); })}</tbody></table>
    </div>
  );
}

export function EquipmentPage({ call, download, tick, setNote, onChange }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [all, setAll] = useState(false);
  const [v, setV] = useState(null);
  const [draft, setDraft] = useState({});
  const load = useCallback(async () => { const { ok, data } = await call(`view=equipment&year=${year}${all ? '&all=1' : ''}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, year, all, setNote]);
  useEffect(() => { load(); }, [load, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const d = (e) => ({ business_use_pct: e.business_use_pct, treatment: e.treatment, placed_in_service: e.placed_in_service || '', notes: e.notes || '', ...(draft[e.id] || {}) });
  const set = (e, p) => setDraft((x) => ({ ...x, [e.id]: { ...d(e), ...p } }));
  const save = async (e) => { const { data } = await call('', { action: 'equipment_edit', id: e.id, ...d(e) }); if (data.ok) { setNote({ kind: 'ok', text: 'Saved.' }); setDraft((x) => { const n = { ...x }; delete n[e.id]; return n; }); load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); };
  const T = v.totals;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => { setYear(e.target.value); setAll(false); }} className={field + ' font-bold'}>{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <label className="text-[11px] text-zinc-600 flex items-center gap-1"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> all years</label>
        <DownloadBtn onClick={() => download(`view=equipment&year=${year}${all ? '&all=1' : ''}&csv=1`)} />
      </div>
      <div className="mb-4 p-4 bg-white rounded-2xl border-2 border-zinc-200 grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Items</div><b>{T.count}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Cost before tax</div><b>{cents(T.cost)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Tax</div><b>{cents(T.tax)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Total</div><b>{cents(T.total)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Business part (before tax)</div><b>{cents(T.businessCost)}</b></div>
      </div>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200">
        <table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th + ' text-left'}>Item</th><th className={th + ' text-left'}>From</th><th className={th}>Before tax</th><th className={th}>Tax</th><th className={th}>Total</th><th className={th + ' text-left'}>Paid by</th><th className={th}>Business use %</th><th className={th + ' text-left'}>Treatment</th><th className={th + ' text-left'}>In service</th><th className={th + ' text-left'}>Notes</th><th className={th}></th></tr></thead>
          <tbody>
            {v.equipment.length === 0 && <tr><td colSpan={12} className="p-4 text-sm text-zinc-400 font-bold">No equipment yet. Mark items as Equipment on the Amazon page.</td></tr>}
            {v.equipment.map((e) => { const f = d(e); const dirty = !!draft[e.id]; return (
              <tr key={e.id} className="border-t border-zinc-100 align-top"><td className={tdWrap + ' whitespace-nowrap'}>{e.purchase_date}</td><td className={tdWrap}>{e.name}</td><td className={tdWrap}>{e.source}</td><td className={td}>{num(e.cost_before_tax)}</td><td className={td}>{num(e.tax)}</td><td className={td}>{num(e.total)}</td><td className={tdWrap}>{v.paidLabels[e.paid_by] || e.paid_by || ''}</td>
                <td className={td}><input value={f.business_use_pct} onChange={(x) => set(e, { business_use_pct: x.target.value })} className={field + ' w-14 text-right'} /></td>
                <td className={tdWrap}><select value={f.treatment} onChange={(x) => set(e, { treatment: x.target.value })} className={field}>{Object.entries(TREAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                <td className={tdWrap}><input type="date" value={f.placed_in_service} onChange={(x) => set(e, { placed_in_service: x.target.value })} className={field} /></td>
                <td className={tdWrap}><input value={f.notes} onChange={(x) => set(e, { notes: x.target.value })} className={field + ' w-40'} /></td>
                <td className={td}>{dirty && <button className="text-[10px] font-black uppercase text-zinc-700" onClick={() => save(e)}>Save</button>}</td></tr>); })}
          </tbody></table>
      </div>
      <div className="mt-2 text-[11px] text-zinc-500">For your accountant: whether an item is expensed or depreciated is the accountant's decision; "Accountant decides" is the starting value. Equipment from a refunded order is left out.</div>
    </div>
  );
}

export function PaidOutsidePage({ call, download, tick, setNote }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [v, setV] = useState(null);
  useEffect(() => { let alive = true; setV(null); (async () => { const { ok, data } = await call(`view=paid_outside&year=${year}`); if (!alive) return; if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); })(); return () => { alive = false; }; }, [call, year, tick, setNote]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className={field + ' font-bold'}>{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <DownloadBtn onClick={() => download(`view=paid_outside&year=${year}&csv=1`)} />
      </div>
      <div className="mb-3 p-4 bg-white rounded-2xl border-2 border-zinc-200 text-sm"><b>{cents(v.total)}</b> of business items in {v.orders} order{v.orders === 1 ? '' : 's'} were paid on a family card or another account outside the business. Whether each is an owner contribution or gets reimbursed is for your accountant: the tool only records it.</div>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-6"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Orders</th><th className={th}>Equipment</th><th className={th}>Business expenses</th><th className={th}>Cost of goods</th><th className={th}>Business part of the orders (with tax)</th></tr></thead>
        <tbody>{v.months.length === 0 && <tr><td colSpan={6} className="p-4 text-sm text-zinc-400 font-bold">Nothing paid outside the business for {year}.</td></tr>}
          {v.months.map((m) => <tr key={m.month} className="border-t border-zinc-100"><td className={tdWrap}>{MONTH[Number(m.month.slice(5)) - 1]} {m.month.slice(0, 4)}</td><td className={td}>{m.orders}</td><td className={td}>{cents(m.equipment)}</td><td className={td}>{cents(m.expense)}</td><td className={td}>{cents(m.cogs)}</td><td className={td + ' font-bold'}>{cents(m.cents)}</td></tr>)}</tbody></table></div>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Order</th><th className={th + ' text-left'}>Date</th><th className={th + ' text-left'}>Paid by</th><th className={th}>Business items</th><th className={th}>Business part (with tax)</th></tr></thead>
        <tbody>{v.lines.map((l) => <tr key={l.order} className="border-t border-zinc-100"><td className={tdWrap}>{l.order}</td><td className={tdWrap}>{l.date}</td><td className={tdWrap}>{v.paidLabels[l.paid_by] || l.paid_by}</td><td className={td}>{l.items}</td><td className={td}>{cents(l.businessCents)}</td></tr>)}</tbody></table></div>
    </div>
  );
}
