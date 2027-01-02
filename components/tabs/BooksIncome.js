import React from 'react';
import { Download } from 'lucide-react';

// Under Sales and margin: income summary, Shopify Payments fees and their reconciliation, and service income. Everything comes from v.income (server).
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const btn = 'px-3 py-1.5 rounded-xl font-black uppercase italic text-[10px] border transition-all bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const box = 'overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-4';
const h3 = 'text-sm font-black uppercase text-zinc-700 mb-2';

export default function Income({ income, year, download }) {
  if (!income) return null;
  if (income.error) return <div className="mb-4 p-3 rounded-xl text-xs bg-amber-50 text-amber-900 border border-amber-300">Income and fees could not be read: {income.error}</div>;
  const S = income.summary, F = income.fees, V = income.service;
  const DL = (csv) => <button className={btn} onClick={() => download(`view=sales&year=${year}&csv=${csv}`)}><Download size={11} /> CSV</button>;
  const anyDetail = F.totals.detailMonths > 0;
  return (
    <div className="mb-6">
      <div className="flex items-center gap-2"><h3 className={h3}>Income summary {year}</h3>{DL('income')}</div>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Shopify net sales</th><th className={th}>Amazon gross sales</th><th className={th}>Service income</th><th className={th}>Total gross receipts</th><th className={th}>Shopify returns</th><th className={th}>Amazon refunds</th><th className={th}>Shopify Payments fees</th><th className={th}>Amazon fees + ads</th></tr></thead><tbody>
        {S.rows.map((r) => <tr key={r.month} className="border-t border-zinc-100"><td className={td + ' text-left'}>{r.month}</td><td className={td}>{cents(r.shopifyNet)}</td><td className={td}>{r.amazonGross ? cents(r.amazonGross) : ''}</td><td className={td}>{r.service ? cents(r.service) : ''}</td><td className={td + ' font-bold'}>{cents(r.total)}</td><td className={td}>{cents(r.shopifyReturns)}</td><td className={td}>{r.amazonRefunds ? cents(r.amazonRefunds) : ''}</td><td className={td}>{r.shopifyFees ? cents(r.shopifyFees) : ''}</td><td className={td}>{r.amazonFees ? cents(r.amazonFees) : ''}</td></tr>)}
        <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={td + ' text-left'}>{year} total</td><td className={td}>{cents(S.total.shopifyNet)}</td><td className={td}>{cents(S.total.amazonGross)}</td><td className={td}>{cents(S.total.service)}</td><td className={td}>{cents(S.total.total)}</td><td className={td}>{cents(S.total.shopifyReturns)}</td><td className={td}>{cents(S.total.amazonRefunds)}</td><td className={td}>{cents(S.total.shopifyFees)}</td><td className={td}>{cents(S.total.amazonFees)}</td></tr></tbody></table></div>
      <div className="text-[11px] text-zinc-500 mb-4">Shopify net sales = gross sales minus discounts minus returns (shipping charged is on the table above). Amazon counts only months whose Seller Central reports are loaded. Returns and fees are shown apart; they are not taken out of the total gross receipts. Tax collected is never income.</div>

      <div className="flex items-center gap-2"><h3 className={h3}>Shopify Payments processing fees (an expense: Commissions and fees) {cents(F.totals.fee)}</h3>{DL('fees')}</div>
      {!anyDetail && <div className="mb-2 p-2 rounded-xl text-[11px] bg-amber-50 text-amber-900 border border-amber-300">Fees are the totals Shopify reported for each payout. The gross of each payout is not loaded yet (run books_008 in Supabase and press Sync now once), so "gross minus fees equals net" cannot be checked yet; "net payout equals checking deposits" is checked.</div>}
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month (payout date)</th><th className={th}>Payouts</th><th className={th}>Gross of payouts</th><th className={th}>Fees</th><th className={th}>Net payout</th><th className={th}>Deposits in checking</th><th className={th}>Net minus deposits</th><th className={th + ' text-left'}>Check</th></tr></thead><tbody>
        {F.months.filter((r) => r.status !== 'empty').map((r) => <tr key={r.month} className="border-t border-zinc-100"><td className={td + ' text-left'}>{r.month}</td><td className={td}>{r.payouts}</td><td className={td}>{r.hasDetail ? cents(r.gross) : ''}</td><td className={td}>{cents(r.fee)}</td><td className={td}>{cents(r.net)}</td><td className={td}>{cents(r.deposits)}</td><td className={td + (Math.abs(r.diffNetDeposit) > 1 ? ' text-red-700 font-bold' : '')}>{cents(r.diffNetDeposit)}</td><td className={td + ' text-left whitespace-normal ' + (r.status === 'adds up' ? 'text-green-700' : 'text-amber-800 font-bold')}>{r.status}</td></tr>)}
        <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={td + ' text-left'}>{year} total</td><td className={td}>{F.totals.payouts}</td><td className={td}>{anyDetail ? cents(F.totals.gross) : ''}</td><td className={td}>{cents(F.totals.fee)}</td><td className={td}>{cents(F.totals.net)}</td><td className={td}>{cents(F.totals.deposits)}</td><td className={td}>{cents(F.totals.diffNetDeposit)}</td><td className={td}></td></tr></tbody></table></div>
      {F.otherDeductions.length > 0 && <div className="mb-4 p-3 rounded-xl text-xs bg-amber-50 text-amber-900 border border-amber-300"><b>Other amounts inside payouts (not sales, not counted as fees, listed for you):</b>{F.otherDeductions.map((o, i) => <div key={i}>{o.date}: adjustments {cents(o.adjustments)} (their fee {cents(o.adjustmentsFee)}), advances {cents(o.advance)}, reserves {cents(o.reserved)}, retried payouts {cents(o.retried)}</div>)}</div>}
      <div className="text-[11px] text-zinc-500 mb-4">The fee belongs to the month of the payout date. The deposits in checking stay "Shopify payouts" (moves); the fee is a separate expense and is not a line in checking. A payout issued near a month end can reach checking the next month.</div>

      <div className="flex items-center gap-2"><h3 className={h3}>Service income {cents(V.total)} (not Shopify or Amazon sales)</h3>{DL('service')}</div>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th + ' text-left'}>Account</th><th className={th + ' text-left'}>Payer</th><th className={th + ' text-left'}>Description</th><th className={th}>Amount</th></tr></thead><tbody>
        {V.lines.length === 0 && <tr><td colSpan={5} className="p-3 text-xs text-zinc-400 font-bold">None yet. File money in as "Service income" in Review, Filing check, All filed lines or Bank lines.</td></tr>}
        {V.lines.map((l) => <tr key={l.id} className="border-t border-zinc-100"><td className={td + ' text-left'}>{l.date}</td><td className={td + ' text-left'}>{l.account}</td><td className={td + ' text-left'}>{l.payer}</td><td className={td + ' text-left'}>{l.description}</td><td className={td}>{cents(l.cents)}</td></tr>)}</tbody></table></div>
    </div>
  );
}
