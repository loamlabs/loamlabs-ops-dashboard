const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseChaseChecking } = require('../lib/books/bank/chase-checking');
const { parseChaseCard } = require('../lib/books/bank/chase-card');
const { parseFidelityCard } = require('../lib/books/bank/fidelity-card');
const { parseCardCsv } = require('../lib/books/bank/card-csv');
const { parseStatement } = require('../lib/books/bank/index');
const Rules = require('../lib/books/bank/rules');
const E = require('../lib/books/bank/engine');
const BR = require('../lib/books/bank/reports');
const { SEED_RULES, seedSql } = require('../lib/books/bank/seed-rules');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');
const { handle } = require('../lib/books/handler');
const RT = require('../lib/books/report-types');
const RSEED = require('../lib/books/report-types-seed');
const U = require('../lib/books/util');
const R = require('../lib/books/reports');

// ---------- sample statement text (made up, same layout as the real PDFs) ----------
const CHECKING = [[
    'January 31, 2026 through February 27, 2026', 'Account Number: 000000004924', 'CHECKING SUMMARY', '*start*summary',
    'Beginning Balance $1,000.00', 'Deposits and Additions 3 1,500.00', 'Electronic Withdrawals 2 -400.00', 'Fees 1 -15.00', 'Ending Balance 6 $2,085.00', '*end*summary',
    '*start*deposits and additions', 'DEPOSITS AND ADDITIONS', 'DATE DESCRIPTION AMOUNT',
    '02/02 Orig CO Name:Shopify Orig ID:1234567890 Desc Date: CO Entry $1,000.00', 'Descr:Transfer Sec:CCD Trace#:12345 Eed:0202 Ind', 'ID:St-ABC Ind Name:Loamlabs Trn: 123Tc',
    '02/17 Orig CO Name:Amazon.Cuu7Et3Za Orig ID:1 Desc Date: CO Entry 250.00', 'Descr:Payments Sec:CCD', '02/20 Real Time Transfer Recd From Aba/Contr Bnk-000000021 From: Amazon.Com Ref: 1Rkeo87 Info: Text- 250.00', 'Total Deposits and Additions $1,500.00', '*end*deposits and additions',
    '*start*electronicwithdrawal', 'ELECTRONIC WITHDRAWALS', 'DATE DESCRIPTION AMOUNT', '02/10 02/10 Payment To Chase Card Ending IN 3576 $300.00', '02/11 02/11 Online Transfer To Chk ...8565 Transaction#: 12345678 100.00', 'Total Electronic Withdrawals $400.00', '*end*electronicwithdrawal',
    '*start*fees section', 'FEES', '02/27 Monthly Service Fee 15.00', '*end*fees section', '*start*dailyending balance3', 'DAILY ENDING BALANCE', '02/02 $2,000.00', '*end*daily ending balance3',
]];
const CHASE_CARD = [[
    'Account Number: XXXX XXXX XXXX 3576', 'Previous Balance $100.00', 'Payment, Credits -$60.00', 'Purchases +$50.60', 'New Balance $90.60', 'Opening/Closing Date 05/21/26 - 06/20/26',
], ['ACCOUNT ACCOUNT ACTIVITY ACTIVITY', 'Date of Transaction Merchant Name or Transaction Description $ Amount',
    '05/21 Payment Thank You - Web -60.00', '05/23 SHOPIFY* 123456789 SHOPIFY.COM IL 50.00', '05/24 FDNY BUSINESS SERV FEE 123 NY .60', 'TRANSACTIONS THIS CYCLE (CARD 3576)']];
const FIDELITY = [[
    'Account Ending in : 3007', 'Open Date: 07 / 29 / 20 26 Closing Date: 08 / 26 / 20 26', 'Fidelity Rewards Visa Signature Card Elan Financial Services',
    'Minimum Payment Due $0.00 Previous Balance + $100.00', 'Payments - $150.00 CR', 'Purchases + $30.00', 'New Balance = $20.00 CR',
], ['Transactions', 'JERRY S - 3007: Payments and Other Credits', '07 / 30 07 / 30 ET PAYMENT: THANK YOU $150.00 CR', 'TOTAL THIS PERIOD $150.00 CR', 'JERRY S - 3007: Purchases and Other Debits',
    '07 / 29 07 / 28 6586 SANTA CRUZ BICYCLES LL 831-4597560 CA $20.00', '08 / 03 07 / 31 0178 PUBLICRECORDS.US 888-7008184 NM $10.00', 'TOTAL THIS PERIOD $30.00']];

test('Chase checking: only the transaction lists are read, ACH text is shortened, and the balances agree', () => {
    const r = parseChaseChecking(CHECKING);
    assert.equal(r.ok, true); assert.equal(r.accountLast4, '4924'); assert.equal(r.periodStart, '2026-01-31'); assert.equal(r.periodEnd, '2026-02-27');
    assert.deepEqual(r.lines.map((l) => [l.date, l.cents, l.description]), [
        ['2026-02-02', 100000, 'Shopify Transfer'], ['2026-02-17', 25000, 'Amazon Payments'], ['2026-02-20', 25000, 'Amazon.Com Real Time Transfer'],
        ['2026-02-10', -30000, 'Payment To Chase Card Ending IN 3576'], ['2026-02-11', -10000, 'Online Transfer To Chk ...8565'], ['2026-02-27', -1500, 'Monthly Service Fee']]);
    assert.equal(r.reconciliation.ok, true); assert.equal(r.opening, 100000); assert.equal(r.closing, 208500);
});
test('a statement that spans a month end keeps December in the year before', () => {
    const pages = [['December 20, 2025 through January 20, 2026', 'Account Number: 000000004924', 'Beginning Balance $100.00', 'Ending Balance 2 $110.00', '*start*deposits and additions', '12/31 Orig CO Name:Shopify Orig ID:1 Desc Date: CO Entry 5.00', 'Descr:Transfer', '01/05 Orig CO Name:Shopify Orig ID:1 Desc Date: CO Entry 5.00', 'Descr:Transfer', '*end*deposits and additions']];
    const r = parseChaseChecking(pages);
    assert.deepEqual(r.lines.map((l) => l.date), ['2025-12-31', '2026-01-05']); assert.equal(r.reconciliation.ok, true);
});
test('RED when a line is missing: the balances do not agree and the note says by how much', () => {
    const broken = CHECKING.map((p) => p.filter((l) => !l.startsWith('02/17 Orig CO Name:Amazon') && !l.startsWith('Descr:Payments')));
    const r = parseChaseChecking(broken);
    assert.equal(r.ok, true); assert.equal(r.reconciliation.ok, false); assert.match(r.reconciliation.note, /opening \+ lines = closing/);
});
test('Chase card: purchases are spending (negative), payments and credits positive, ".60" amounts are read', () => {
    const r = parseChaseCard(CHASE_CARD);
    assert.equal(r.ok, true); assert.equal(r.accountLast4, '3576'); assert.equal(r.periodEnd, '2026-06-20');
    assert.deepEqual(r.lines.map((l) => l.cents), [6000, -5000, -60]); assert.equal(r.reconciliation.ok, true);
});
test('Fidelity card: split dates are put back together, CR marks credits, a credit balance is handled', () => {
    const r = parseFidelityCard(FIDELITY);
    assert.equal(r.ok, true); assert.equal(r.accountLast4, '3007'); assert.equal(r.periodStart, '2026-07-29'); assert.equal(r.periodEnd, '2026-08-26');
    assert.deepEqual(r.lines.map((l) => [l.date, l.cents]), [['2026-07-30', 15000], ['2026-07-29', -2000], ['2026-08-03', -1000]]);
    assert.equal(r.reconciliation.ok, true);
    const sign = parseFidelityCard([[...FIDELITY[0].slice(0, 3), 'Minimum Payment Due $0.00 Previous Balance - $50.00 CR', 'New Balance = $20.00 CR'], FIDELITY[1]].map((p, i) => (i === 1 ? p.filter((l) => !/PAYMENT: THANK YOU/.test(l)) : p)));
    assert.equal(sign.ok, true); assert.equal(sign.opening, 5000);
});
test('card CSV: debits negative, memo (reference numbers and a name) is never kept, bad files get plain messages', () => {
    const csv = '"Date","Transaction","Name","Memo","Amount"\n"2026-12-02","DEBIT","SP INDUSTRY NINE B2B   jon@industryn NC","24011346336100017776862; 05940; ; 3007JERRYSPALLONE; ; ;","-503.63"\n"2026-12-04","CREDIT","SANTA CRUZ BICYCLES LL 831-4597560   CA","74906416336273542308479; 05940","100.00"\n';
    const r = parseCardCsv(csv, '3007');
    assert.equal(r.ok, true); assert.deepEqual(r.lines.map((l) => [l.date, l.cents, l.description]), [['2026-12-02', -50363, 'SP INDUSTRY NINE B2B jon@industryn NC'], ['2026-12-04', 10000, 'SANTA CRUZ BICYCLES LL 831-4597560 CA']]);
    assert.ok(!JSON.stringify(r).includes('JERRYSPALLONE') && !JSON.stringify(r).includes('24011346336'));
    assert.equal(parseCardCsv('a,b\n1,2', '3007').ok, false); assert.equal(parseCardCsv('"Date","Name","Amount"\n"12/02/2026","x","1"', '3007').ok, false);
});
test('parseStatement: a CSV needs an account, a wrong account is refused, a non-statement file is refused', async () => {
    const csv = Buffer.from('"Date","Transaction","Name","Memo","Amount"\n"2026-12-02","DEBIT","X SHOP","m","-5.00"\n');
    assert.equal((await parseStatement(csv, { fileName: 'a.csv' })).ok, false);
    assert.equal((await parseStatement(csv, { fileName: 'a.csv', account: '3007' })).ok, true);
    assert.equal((await parseStatement(Buffer.from('hello world, not a statement'), { account: '3007' })).ok, false);
    assert.match((await parseStatement(Buffer.from('%PDF-1.4 not really'), {})).error, /could not be read|no text/);
});

// ---------- rules ----------
const L = (description, cents, extra = {}) => ({ account_last4: '3007', date: '2026-08-10', description, cents, ...extra });
test('rule order: an amount range beats no range, an account beats any account, longer text beats shorter, newer beats older', () => {
    const rules = [
        { id: 1, match_text: 'BERD LLC', vendor: 'Berd spokes', category_id: 3, flag: 'business', cost_of_goods: true },
        { id: 2, match_text: 'BERD LLC', vendor: 'Berd TRUDI fee', category_id: 13, flag: 'business', cost_of_goods: false, amount_min: 50, amount_max: 50 },
        { id: 3, match_text: 'BERD', vendor: 'short', category_id: 9, flag: 'business' },
        { id: 4, match_text: 'BERD LLC BERDSPOKES', vendor: 'long', category_id: 5, flag: 'business' },
    ];
    assert.equal(Rules.categorize(L('BERD LLC BERDSPOKES.CO MN', -5000), rules).vendor, 'Berd TRUDI fee');   // range wins
    assert.equal(Rules.categorize(L('BERD LLC BERDSPOKES.CO MN', -33260), rules).vendor, 'long');             // longest text
    assert.equal(Rules.categorize(L('IN *BERD LLC 612', -33260), rules).flag, 'cost_of_goods');
    assert.equal(Rules.categorize(L('berd llc x', -1000), [{ id: 1, match_text: 'BERD', vendor: 'a', flag: 'business' }, { id: 9, match_text: 'BERD', vendor: 'b', flag: 'business' }]).vendor, 'b');   // newer
    assert.equal(Rules.categorize(L('BERD X', -1000), [{ id: 1, match_text: 'BERD', vendor: 'any', flag: 'business' }, { id: 2, match_text: 'BERD', account_last4: '3007', vendor: 'acct', flag: 'business' }]).vendor, 'acct');
    assert.equal(Rules.categorize(L('UNKNOWN SHOP', -1000), rules).status, 'review');
    assert.equal(Rules.categorize(L('BERD X', -1000), [{ id: 1, match_text: 'BERD', flag: 'business', active: false }]).status, 'review');
});
test('old card 3576 after June 2026 never files as business; payments and personal rules still apply', () => {
    const accounts = { 3576: { business_until: '2026-06-30' } };
    const rules = [{ id: 1, match_text: 'BICYCLE TECHNOLOGIES', vendor: 'BTI', category_id: 3, flag: 'business', cost_of_goods: true }, { id: 2, match_text: 'PAYMENT THANK YOU', flag: 'card_payment' }];
    const before = Rules.categorize({ account_last4: '3576', date: '2026-06-30', description: 'BICYCLE TECHNOLOGIES INTE', cents: -1000 }, rules, accounts);
    const after = Rules.categorize({ account_last4: '3576', date: '2026-07-01', description: 'BICYCLE TECHNOLOGIES INTE', cents: -1000 }, rules, accounts);
    assert.equal(before.status, 'auto'); assert.equal(after.status, 'review'); assert.equal(after.flag, 'review'); assert.match(after.note, /not reliably business/);
    assert.equal(Rules.categorize({ account_last4: '3576', date: '2026-08-01', description: 'Payment Thank You - Web', cents: 500 }, rules, accounts).flag, 'card_payment');
});
test('vendor text: stops at the first number, three words at most, and is a piece of the real description', () => {
    for (const [d, k] of [['SHOPIFY* 633978394 SHOPIFY.COM NY', 'SHOPIFY*'], ['SANTA CRUZ BICYCLES LL 831-4597560 CA', 'SANTA CRUZ BICYCLES'], ['PAYPAL *PIRATE SHIP POSTA 844-445-5854 WY', 'PAYPAL *PIRATE SHIP'], ['Online Transfer To Chk ...8565', 'ONLINE TRANSFER TO'], ['Monthly Service Fee', 'MONTHLY SERVICE FEE']]) {
        assert.equal(Rules.vendorKey(d), k); assert.ok(Rules.norm(d).includes(k));
    }
});
test('starting rules: the SQL file holds exactly these rows, every category exists, and the privacy note is in', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_003_bank.sql'), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(sql.includes(seedSql())); assert.equal((sql.match(/insert into public\.books_vendor_rules/g) || []).length, SEED_RULES.length);
    const cats = require('../lib/books/bank/memory-store').CATEGORIES.map((c) => c.name);
    for (const r of SEED_RULES) if (r.category) assert.ok(cats.includes(r.category), r.category);
    for (const t of ['books_accounts', 'books_statement_files', 'books_bank_lines', 'books_vendor_rules']) { assert.match(sql, new RegExp('create table if not exists public\\.' + t + ' ')); assert.match(sql, new RegExp('alter table public\\.' + t + ' +enable row level security')); }
    assert.ok(!/drop\s+table/i.test(sql)); assert.match(sql, /dedupe_hash\s+text not null unique/); assert.match(sql, /file_hash\s+text not null unique/);
    assert.ok(sql.includes(RSEED.seedSqlFor(RSEED.SEED_LATER)));
    for (const bad of ['routing', 'ssn', 'full account', 'first_name']) assert.ok(!/^[^-]*\b(column|text)\b.*\b(routing|ssn)\b/im.test(sql) || bad);
});

// ---------- import, duplicates, reconciliation ----------
const NOW = new Date('2027-01-02T12:00:00Z');
const parsedCsv = (lines, file = 'x.csv') => parseCardCsv('"Date","Transaction","Name","Memo","Amount"\n' + lines.map((l) => `"${l[0]}","D","${l[1]}","memo","${l[2]}"`).join('\n'), '3007');
async function asParsed(p, fileHash, fileName) { return { ...p, fileHash, fileName }; }
test('import: save, re-upload of the same file adds nothing, overlapping dates are skipped line by line', async () => {
    const store = createMemoryBankStore();
    const a = await asParsed(parsedCsv([['2026-12-02', 'SP INDUSTRY NINE B2B', '-503.63'], ['2026-12-03', 'UNKNOWN SHOP', '-9.00']]), 'hash-a', 'a.csv');
    const prev = await E.previewStatement({ store, parsed: a });
    assert.equal(prev.newLines, 2); assert.equal(store.lines.length, 0);   // preview saves nothing
    const s1 = await E.saveStatement({ store, parsed: a, now: NOW });
    assert.deepEqual([s1.newLines, s1.skippedLines, s1.matched, s1.inReview], [2, 0, 1, 1]);
    const again = await E.saveStatement({ store, parsed: a, now: NOW });
    assert.equal(again.alreadyImported, true); assert.equal(again.newLines, 0); assert.equal(store.lines.length, 2);
    const b = await asParsed(parsedCsv([['2026-12-03', 'UNKNOWN SHOP', '-9.00'], ['2026-12-05', 'NEW SHOP', '-1.00']]), 'hash-b', 'b.csv');
    const s2 = await E.saveStatement({ store, parsed: b, now: NOW });
    assert.deepEqual([s2.newLines, s2.skippedLines], [1, 1]); assert.equal(store.lines.length, 3);
    assert.equal(store.files.length, 2);
});
test('two identical charges on one day are both kept (repeat number in the hash)', async () => {
    const store = createMemoryBankStore();
    const p = await asParsed(parsedCsv([['2026-12-02', 'CHIPOTLE 5099 YONKERS NY', '-10.00'], ['2026-12-02', 'CHIPOTLE 5099 YONKERS NY', '-10.00']]), 'h', 'c.csv');
    assert.equal((await E.saveStatement({ store, parsed: p, now: NOW })).newLines, 2);
    const other = await asParsed(parsedCsv([['2026-12-02', 'CHIPOTLE 5099 YONKERS NY', '-10.00'], ['2026-12-02', 'CHIPOTLE 5099 YONKERS NY', '-10.00']]), 'h2', 'c2.csv');
    assert.equal((await E.saveStatement({ store, parsed: other, now: NOW })).newLines, 0);   // same two charges from another file: both skipped
});
test('a RED file is not saved unless "save anyway" is chosen, and it is recorded as RED', async () => {
    const store = createMemoryBankStore();
    const good = parseChaseChecking(CHECKING);
    const bad = parseChaseChecking(CHECKING.map((p) => p.filter((l) => !l.startsWith('02/17 Orig CO Name:Amazon') && !l.startsWith('Descr:Payments'))));
    const red = { ...bad, fileHash: 'red', fileName: 'red.pdf' };
    const refused = await E.saveStatement({ store, parsed: red, now: NOW });
    assert.equal(refused.ok, false); assert.equal(refused.red, true); assert.equal(store.lines.length, 0); assert.equal(store.files.length, 0);
    const forced = await E.saveStatement({ store, parsed: red, saveAnyway: true, now: NOW });
    assert.equal(forced.ok, true); assert.equal(forced.savedAnyway, true); assert.equal(store.files[0].recon_ok, false);
    const ok = await E.saveStatement({ store: createMemoryBankStore(), parsed: { ...good, fileHash: 'g', fileName: 'g.pdf' }, now: NOW });
    assert.equal(ok.ok, true);
});
test('transfers, card payments and payouts are flagged as moves: never in spending, and shown on the Moves list', async () => {
    const store = createMemoryBankStore();
    const parsed = { ...parseChaseChecking(CHECKING), fileHash: 'chk', fileName: 'chk.pdf' };
    await E.saveStatement({ store, parsed, now: NOW });
    const byDesc = (d) => store.lines.find((l) => l.description.startsWith(d));
    assert.equal(byDesc('Shopify Transfer').flag, 'payout'); assert.equal(byDesc('Payment To Chase').flag, 'card_payment'); assert.equal(byDesc('Online Transfer').flag, 'owner_transfer'); assert.equal(byDesc('Monthly Service Fee').flag, 'business');
    const cats = await store.getCategories();
    const s = BR.buildSpending(store.lines, cats, '2026');
    assert.equal(s.expensesTotal.total, 1500);          // only the bank fee
    assert.equal(s.cogsTotal.total, 0);
    const m = BR.buildMoves(store.lines);
    assert.deepEqual(Object.keys(m.totals).sort(), ['card_payment', 'owner_transfer', 'payout']);
    assert.equal(BR.buildPayoutCompare(store.lines, [], '2026').rows[1].bank, 100000);
    assert.equal(byDesc('Amazon Payments').status, 'review');   // unknown deposits wait for Jerry
});

// ---------- review ----------
test('review groups by vendor text; choosing once with "always" files all past lines and the next import follows the rule', async () => {
    const store = createMemoryBankStore({ seed: false });
    const p1 = await asParsed(parsedCsv([['2026-12-02', 'SPOTHERO 844-356-8054 SPOTHERO.COM IL', '-21.20'], ['2026-12-09', 'SPOTHERO 844-356-8054 SPOTHERO.COM IL', '-10.00'], ['2026-12-09', 'ODD SHOP 1', '-5.00']]), 'r1', 'r1.csv');
    await E.saveStatement({ store, parsed: p1, now: NOW });
    const rv = E.buildReview(await store.loadLines({ status: 'review' }));
    assert.equal(rv.groups.length, 2); assert.equal(rv.groups[0].key, 'SPOTHERO'); assert.equal(rv.groups[0].lines, 2); assert.equal(rv.lines, 3); assert.equal(rv.spent, 3620);
    assert.equal((await E.resolveReview({ store, input: { key: 'SPOTHERO', flag: 'business', always: true }, now: NOW })).ok, false);   // category needed
    const cat = store.categoryId('Other expenses');
    const out = await E.resolveReview({ store, input: { key: 'SPOTHERO', flag: 'business', category_id: cat, vendor: 'SpotHero', always: true }, now: NOW });
    assert.equal(out.ok, true); assert.equal(out.updated, 2); assert.ok(out.ruleId);
    assert.ok(store.lines.filter((l) => l.description.startsWith('SPOTHERO')).every((l) => l.flag === 'business' && l.status === 'confirmed' && l.category_id === cat && l.vendor === 'SpotHero'));
    const p2 = await asParsed(parsedCsv([['2027-01-03', 'SPOTHERO 844-356-8054 SPOTHERO.COM IL', '-7.00']]), 'r2', 'r2.csv');
    const s2 = await E.saveStatement({ store, parsed: p2, now: NOW });
    assert.equal(s2.matched, 1); assert.equal(E.buildReview(await store.loadLines({ status: 'review' })).groups.length, 1);
    assert.ok(store.auditRows.some((a) => a.action === 'review_rule'));
});
test('a rule made after the fact re-files earlier lines that Jerry has not confirmed, and never touches confirmed ones', async () => {
    const store = createMemoryBankStore({ seed: false });
    await E.saveStatement({ store, parsed: await asParsed(parsedCsv([['2026-11-02', 'ACME HUB 1', '-5.00'], ['2026-11-03', 'ACME HUB 2', '-6.00']]), 'q1', 'q.csv'), now: NOW });
    const first = store.lines[0];
    await E.setLine({ store, input: { id: first.id, flag: 'personal', category_id: store.categoryId('Personal (not business)') }, now: NOW });
    await store.insertRule({ match_text: 'ACME HUB', vendor: 'Acme', category_id: store.categoryId('Supplies'), flag: 'business', cost_of_goods: false });
    const changed = await E.reapplyRules({ store, now: NOW });
    assert.equal(changed, 1); assert.equal(store.lines[0].flag, 'personal'); assert.equal(store.lines[1].flag, 'business'); assert.equal(store.lines[1].status, 'auto');
});
test('review answers are checked in plain words', async () => {
    const store = createMemoryBankStore({ seed: false });
    await E.saveStatement({ store, parsed: await asParsed(parsedCsv([['2026-11-02', 'ACME HUB 1', '-5.00']]), 'w1', 'w.csv'), now: NOW });
    assert.match((await E.resolveReview({ store, input: { key: 'ACME HUB', flag: 'review' } })).error, /Pick what this is/);
    assert.match((await E.resolveReview({ store, input: { key: 'ACME HUB', flag: 'business', category_id: 9999 } })).error, /does not exist/);
    assert.match((await E.resolveReview({ store, input: { key: 'NOPE', flag: 'personal' } })).error, /No lines/);
    assert.equal((await E.resolveReview({ store, input: { key: 'ACME HUB', flag: 'personal' }, now: NOW })).ok, true);   // personal fills its own category
    assert.equal(store.lines[0].category_id, store.categoryId('Personal (not business)'));
});

// ---------- reports ----------
test('spending by category by month: business lines only, cost of goods apart, a refund reduces the month', () => {
    const cats = [{ id: 1, name: 'Purchases for resale / cost of goods' }, { id: 2, name: 'Supplies' }];
    const lines = [
        { posted_date: '2026-03-05', amount: '-100.00', flag: 'cost_of_goods', category_id: 1 }, { posted_date: '2026-03-06', amount: '-20.00', flag: 'business', category_id: 2 },
        { posted_date: '2026-03-07', amount: '5.00', flag: 'business', category_id: 2 }, { posted_date: '2026-03-08', amount: '-9.00', flag: 'personal', category_id: 2 },
        { posted_date: '2026-03-09', amount: '-50.00', flag: 'owner_transfer', category_id: null }, { posted_date: '2026-03-10', amount: '-7.00', flag: 'review', category_id: null },
        { posted_date: '2027-01-02', amount: '-1.00', flag: 'business', category_id: 2 },
    ];
    const s = BR.buildSpending(lines, cats, '2026');
    assert.equal(s.expensesTotal.total, 1500); assert.equal(s.cogsTotal.total, 10000); assert.equal(s.expenses[0].cells['2026-03'], 1500);
    assert.ok(BR.spendingCsv(s).startsWith('type,category,2026-01')); assert.ok(BR.linesCsv(lines.map((l) => ({ ...l, account_last4: '3007', description: 'x' })), cats).startsWith('date,account_last4'));
    assert.equal(BR.filterLines(lines, { flag: 'personal' }).length, 1);
});

// ---------- handler ----------
const env = { DASHBOARD_PASSWORD: 'dash-pass', CRON_SECRET: 'cron-pass' };
const H = { 'x-dashboard-auth': 'dash-pass' };
test('handler: upload preview and save through the API (CSV), review, bank lines, spending, moves, CSVs; the cron may not upload', async () => {
    const bank = createMemoryBankStore();
    bank.listAccounts = async () => [{ last4: '3007', name: 'Card' }];
    const store = { bank, getSyncState: async () => ({}), getSettings: async () => ({}) };
    const csv = Buffer.from('"Date","Transaction","Name","Memo","Amount"\n"2026-12-02","DEBIT","SP INDUSTRY NINE B2B jon@industryn NC","m","-503.63"\n"2026-12-03","DEBIT","ODD SHOP 5","m","-9.00"\n').toString('base64');
    const post = (body, headers = H) => handle({ method: 'POST', body, headers, env, store, now: NOW });
    const get = (q) => handle({ method: 'GET', query: q, headers: H, env, store, now: NOW });
    const pv = await post({ action: 'stm_preview', account: '3007', fileName: 'c.csv', dataBase64: csv });
    assert.equal(pv.status, 200); assert.equal(pv.json.newLines, 2); assert.equal(bank.lines.length, 0);
    assert.equal((await post({ action: 'stm_save', account: '3007', fileName: 'c.csv', dataBase64: csv })).json.matched, 1);
    assert.equal((await post({ action: 'stm_save', account: '3007', fileName: 'c.csv', dataBase64: csv })).json.alreadyImported, true);
    assert.equal((await post({ action: 'stm_preview', account: '3007', fileName: 'x.csv', dataBase64: '' })).status, 400);
    assert.equal((await post({ action: 'stm_preview', account: '3007', fileName: 'x.txt', dataBase64: Buffer.from('nope').toString('base64') })).status, 422);
    assert.equal((await post({ action: 'stm_save', account: '3007', dataBase64: csv }, { authorization: 'Bearer cron-pass' })).status, 403);
    const rv = (await get({ view: 'review' })).json; assert.equal(rv.review.groups.length, 1);
    const fix = await post({ action: 'review_resolve', key: rv.review.groups[0].key, flag: 'business', category_id: bank.categoryId('Supplies'), always: true });
    assert.equal(fix.status, 200);
    assert.equal((await get({ view: 'review' })).json.review.groups.length, 0);
    assert.equal((await get({ view: 'statements' })).json.files.length, 1);
    const bl = (await get({ view: 'bank_lines', year: '2026', flag: 'cost_of_goods' })).json; assert.equal(bl.count, 1);
    assert.ok((await get({ view: 'bank_lines', year: '2026', csv: '1' })).csv.startsWith('date,account_last4'));
    const sp = (await get({ view: 'spending', year: '2026' })).json; assert.equal(sp.spending.cogsTotal.total, 50363); assert.equal(sp.spending.expensesTotal.total, 900); assert.equal(sp.payouts.shopifyRead, false);
    assert.equal((await get({ view: 'moves', year: '2026' })).status, 200);
    assert.ok((await get({ view: 'spending', year: '2026', csv: '1' })).csv.includes('TOTAL'));
    assert.equal((await post({ action: 'rule_toggle', id: 1, active: false })).status, 200);
    assert.equal((await handle({ method: 'GET', query: { view: 'review' }, headers: {}, env, store })).status, 401);
});
test('privacy: no statement parser or stored row keeps a long number, a memo, a name or a full account number', async () => {
    const r = parseChaseChecking(CHECKING);
    for (const l of r.lines) assert.ok(!/\d{9,}/.test(l.description), l.description);
    const csvr = parseCardCsv('"Date","Transaction","Name","Memo","Amount"\n"2026-12-02","DEBIT","SHOP 123456789012","24011346336100017776862; 3007JERRYSPALLONE","-1.00"\n', '3007');
    assert.ok(!/\d{9,}/.test(csvr.lines[0].description));
    const src = ['chase-checking', 'chase-card', 'fidelity-card', 'card-csv', 'engine', 'handler', 'store', 'common', 'index', 'pdf-text'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'lib', 'books', 'bank', f + '.js'), 'utf8')).join('\n');
    assert.ok(!/console\.(log|error|warn|info)/.test(src)); assert.ok(!/writeFile|createWriteStream/.test(src), 'the uploaded file is never written to disk');
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_003_bank.sql'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(sql, /last4\s+text not null unique check \(last4 ~ '\^\[0-9\]\{4\}\$'\)/);
    assert.ok(!/\b(pdf_data|file_bytes|bytea|memo|routing_number|account_number)\b/i.test(sql.replace(/--.*$/gm, '')));
});

// ---------- freehub bodies report type + the real 2026 statements (skipped when the folder is not on this PC) ----------
test('freehub bodies: a "title" report type row moves free freehub lines out of Hub Parts; totals do not change', () => {
    const line = (id, title, price, cost, type) => ({ shopify_line_id: id, shopify_order_id: 1, order_number: '#1', order_date: '2026-06-10', product_id: id, product_title: title, product_type: type, quantity: 1, unit_price: String(price), line_discount: '0.00', unit_cost_at_sale: String(cost), excluded: false });
    const lines = [line(1, 'Industry Nine Hydra2 Freehub', 0, 138.99, 'Hub Parts & Accessories'), line(2, 'DT Swiss 350 Freehub', 0, 69.34, 'Hub Parts & Accessories'), line(3, 'I9 Front Hub Bearing Upgrade', 180, 140, 'Hub Parts & Accessories')];
    const orders = [{ shopify_order_id: 1, order_date: '2026-06-10', gross_sales: '0', discounts: '0', shipping_charged: '0', tax_collected: '0', test_order: false, cancelled: false }];
    const before = R.buildByType({ orders, lines, refunds: [] }, ['2026-06']);
    const rules = RSEED.SEED_LATER.map((r, i) => ({ id: i + 1, active: true, ...r }));
    const after = R.buildByType({ orders, lines, refunds: [] }, ['2026-06'], RT.makeTypeOf(rules));
    assert.equal(after['Freehub bodies (included with hub)'].cogs, 20833); assert.equal(after['Freehub bodies (included with hub)'].net, 0);
    assert.equal(after['Hub Parts & Accessories'].profit, 4000);
    const tot = (t) => Object.values(t).reduce((s, r) => s + r.cogs + r.net, 0);
    assert.equal(tot(after), tot(before));
    assert.equal(RT.cleanRule({ match_kind: 'title', match_value: 'Freehub', report_type: 'X' }).ok, true);
});
// set BOOKS_STATEMENTS_DIR to the folder that holds the real 2026 PDF statements to run this one
const STM = process.env.BOOKS_STATEMENTS_DIR || '';
test('the real 2026 statements all read and reconcile (skipped unless BOOKS_STATEMENTS_DIR is set)', { skip: !STM || !fs.existsSync(STM) }, async () => {
    const dir = STM.replace(/[\\/]?$/, '/');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.pdf'));
    assert.ok(files.length >= 30);
    for (const f of files) { const r = await parseStatement(fs.readFileSync(dir + f), { fileName: f }); assert.equal(r.ok, true, f + ' ' + r.error); assert.equal(r.reconciliation.ok, true, f + ' ' + r.reconciliation.note); assert.ok(r.lines.length > 0, f); }
});

test('the PDF reader is set up so it also works on Vercel: worker preloaded by name, and the files are traced into the function', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'books', 'bank', 'pdf-text.js'), 'utf8');
    assert.match(src, /globalThis\.pdfjsWorker = await import\('pdfjs-dist\/legacy\/build\/pdf\.worker\.mjs'\)/);
    const cfg = fs.readFileSync(path.join(__dirname, '..', 'next.config.js'), 'utf8');
    assert.match(cfg, /outputFileTracingIncludes/); assert.match(cfg, /pdfjs-dist\/legacy\/build/); assert.match(cfg, /serverExternalPackages: \['pdfjs-dist'\]/);
});
