import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { projectCycle } from '@/lib/billRunway'
import { serverToday } from '@/lib/date'
import { geminiModels } from '@/lib/gemini'
import { yahooTicker } from '@/lib/tickers'
import { loadUnifiedDebts } from '@/lib/debtMath'
import {
  ALLOCATION_START_MONTH,
  HISTORY_CUTOVER_DATE,
  addMonthsYM,
  computeMonthProposals,
  computeRespLifetime,
  generateMonthCycles,
  pickUpNextCycle,
  projectDebtPayoff,
  type AllocationPlanItem,
  type AllocationStream,
} from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Defaults to the confirmed live Flash model; override with GEMINI_MODEL.
const GEMINI_KEY = process.env.GEMINI_API_KEY
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY

const norm = (s: string | null) => (s || '').trim().toLowerCase()

// Tools the assistant can call. Writes are never executed here — the route returns
// a proposed action and the client confirms before calling the real API.
const TOOLS = [{
  function_declarations: [
    {
      name: 'add_transaction',
      description: 'Add one new transaction (income, expense, or savings contribution).',
      parameters: { type: 'OBJECT', properties: {
        date: { type: 'STRING', description: 'YYYY-MM-DD; omit for today' },
        type: { type: 'STRING', enum: ['income', 'expense', 'savings'] },
        category: { type: 'STRING', description: 'an exact existing category name' },
        amount: { type: 'NUMBER' },
        description: { type: 'STRING' },
      }, required: ['type', 'category', 'amount'] },
    },
    { name: 'edit_transaction', description: 'Edit fields of an existing transaction by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' }, date: { type: 'STRING' }, category: { type: 'STRING' }, amount: { type: 'NUMBER' }, description: { type: 'STRING' } }, required: ['id'] } },
    { name: 'delete_transaction', description: 'Delete a transaction by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
    { name: 'add_budget_item', description: 'Add a monthly budget line item.', parameters: { type: 'OBJECT', properties: { name: { type: 'STRING' }, category: { type: 'STRING' }, amount: { type: 'NUMBER', description: 'monthly amount' } }, required: ['name', 'category', 'amount'] } },
    { name: 'edit_budget_item', description: 'Edit a budget line item by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' }, name: { type: 'STRING' }, category: { type: 'STRING' }, amount: { type: 'NUMBER' } }, required: ['id'] } },
    { name: 'delete_budget_item', description: 'Delete a budget line item by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
    { name: 'add_recurring', description: 'Add a recurring template (rent, subscription, paycheque…).', parameters: { type: 'OBJECT', properties: { name: { type: 'STRING' }, type: { type: 'STRING', enum: ['income', 'expense', 'savings'] }, category: { type: 'STRING' }, amount: { type: 'NUMBER' }, description: { type: 'STRING' } }, required: ['name', 'type', 'category', 'amount'] } },
    { name: 'edit_recurring', description: 'Edit a recurring template by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' }, name: { type: 'STRING' }, type: { type: 'STRING', enum: ['income', 'expense', 'savings'] }, category: { type: 'STRING' }, amount: { type: 'NUMBER' }, description: { type: 'STRING' } }, required: ['id'] } },
    { name: 'log_recurring', description: 'Post the chosen recurring items as real transactions for a given date (e.g. "log this month\'s recurring items"). Pass the ids of the recurring items to log.', parameters: { type: 'OBJECT', properties: { ids: { type: 'ARRAY', items: { type: 'STRING' }, description: 'ids of active recurring items to log' }, date: { type: 'STRING', description: 'YYYY-MM-DD; omit for today' } }, required: ['ids'] } },
    { name: 'set_goal', description: 'Change the overall savings goal amount (the 500K target).', parameters: { type: 'OBJECT', properties: { amount: { type: 'NUMBER' } }, required: ['amount'] } },
    { name: 'add_debt', description: 'Add a NEW debt to track in the Debts tracker (a loan, margin balance, money owed for land, etc.) with a starting balance. This is NOT an expense or budget item.', parameters: { type: 'OBJECT', properties: { name: { type: 'STRING' }, amount: { type: 'NUMBER', description: 'starting balance owed' } }, required: ['name', 'amount'] } },
    { name: 'edit_debt', description: 'Edit a tracked debt by id (rename or change its balance).', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' }, name: { type: 'STRING' }, amount: { type: 'NUMBER' } }, required: ['id'] } },
    { name: 'delete_debt', description: 'Delete a tracked debt by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
    { name: 'refresh_prices', description: 'Pull live market prices and update the value of the investment holdings.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'find_transactions', description: 'Search ALL transactions (the full all-time history, not just the recent 25). Use for ANY listing/total/aggregate over a period or category ("how much did I pay in July", "all groceries this year", "every debt payment"), or to get an id before editing/deleting. Optional from/to bound the dates (YYYY-MM-DD).', parameters: { type: 'OBJECT', properties: { query: { type: 'STRING', description: 'text to match in description/category' }, category: { type: 'STRING' }, type: { type: 'STRING', enum: ['income', 'expense', 'savings'] }, from: { type: 'STRING', description: 'earliest date YYYY-MM-DD' }, to: { type: 'STRING', description: 'latest date YYYY-MM-DD' }, limit: { type: 'NUMBER' } } } },
    { name: 'delete_recurring', description: 'Delete a recurring template by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
    { name: 'set_bill_balance', description: 'Update a bill account balance (Bill Runway). Pass the account NAME (e.g. "Home & Utilities", "Transpo") from the BILL ACCOUNTS list, the current balance, and optionally the safety buffer. Use for "set my Transpo balance to $105".', parameters: { type: 'OBJECT', properties: { account: { type: 'STRING', description: 'account name to match' }, current_balance: { type: 'NUMBER' }, balance_as_of: { type: 'STRING', description: 'YYYY-MM-DD; omit for today' }, buffer: { type: 'NUMBER', description: 'safety cushion to keep' } }, required: ['account', 'current_balance'] } },
    { name: 'add_bill', description: 'Add a recurring bill to a bill account. Pass the account NAME it belongs to. day = day of month it is charged (1-31).', parameters: { type: 'OBJECT', properties: { account: { type: 'STRING', description: 'account name the bill belongs to' }, name: { type: 'STRING' }, day: { type: 'NUMBER' }, amount: { type: 'NUMBER' }, quarterly: { type: 'BOOLEAN' }, next_due: { type: 'STRING', description: 'YYYY-MM-DD, only for quarterly bills' } }, required: ['account', 'name', 'day', 'amount'] } },
    { name: 'edit_bill', description: 'Edit a bill by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' }, name: { type: 'STRING' }, day: { type: 'NUMBER' }, amount: { type: 'NUMBER' }, quarterly: { type: 'BOOLEAN' }, next_due: { type: 'STRING' } }, required: ['id'] } },
    { name: 'delete_bill', description: 'Delete a bill by id.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
    { name: 'update_household_item', description: 'Update a Household/KYC profile item: mark a to-do done (or todo/doing) and/or set its value. Match by the item label, e.g. "Will", "Power of Attorney".', parameters: { type: 'OBJECT', properties: { label: { type: 'STRING', description: 'the item label to match' }, status: { type: 'STRING', enum: ['todo', 'doing', 'done'] }, value: { type: 'STRING' } }, required: ['label'] } },
  ],
}]

// exact amount in the confirmation label (cents shown when present — never rounded)
const cad = (n: any) => {
  const x = Number(n) || 0
  return '$' + x.toLocaleString('en-CA', { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 })
}
// Human-readable summary of a proposed action for the confirmation card.
function describeAction(name: string, a: any): string {
  switch (name) {
    case 'add_transaction': return `Add ${a.type} of ${cad(a.amount)} in "${a.category}"${a.description ? ` — ${a.description}` : ''}${a.date ? ` on ${a.date}` : ' (today)'}`
    case 'edit_transaction': return `Edit transaction ${String(a.id).slice(0, 8)}…${a.amount != null ? ` → ${cad(a.amount)}` : ''}${a.category ? ` → ${a.category}` : ''}${a.description ? ` → "${a.description}"` : ''}${a.date ? ` → ${a.date}` : ''}`
    case 'delete_transaction': return `Delete transaction ${String(a.id).slice(0, 8)}…`
    case 'add_budget_item': return `Add budget item "${a.name}" in ${a.category} — ${cad(a.amount)}/mo`
    case 'edit_budget_item': return `Edit budget item ${String(a.id).slice(0, 8)}…${a.amount != null ? ` → ${cad(a.amount)}/mo` : ''}${a.name ? ` → "${a.name}"` : ''}${a.category ? ` → ${a.category}` : ''}`
    case 'delete_budget_item': return `Delete budget item ${String(a.id).slice(0, 8)}…`
    case 'add_recurring': return `Add recurring ${a.type} "${a.name}" in ${a.category} — ${cad(a.amount)}`
    case 'edit_recurring': return `Edit recurring ${String(a.id).slice(0, 8)}…${a.amount != null ? ` → ${cad(a.amount)}` : ''}${a.name ? ` → "${a.name}"` : ''}${a.category ? ` → ${a.category}` : ''}`
    case 'log_recurring': return `Log ${(a.ids || []).length} recurring item${(a.ids || []).length !== 1 ? 's' : ''} as transactions${a.date ? ` on ${a.date}` : ' (today)'}`
    case 'set_goal': return `Change the goal to ${cad(a.amount)}`
    case 'add_debt': return `Add debt "${a.name}" with balance ${cad(a.amount)}`
    case 'edit_debt': return `Edit debt ${String(a.id).slice(0, 8)}…${a.amount != null ? ` → ${cad(a.amount)}` : ''}${a.name ? ` → "${a.name}"` : ''}`
    case 'delete_debt': return `Delete debt ${String(a.id).slice(0, 8)}…`
    case 'delete_recurring': return `Delete recurring item ${String(a.id).slice(0, 8)}…`
    case 'set_bill_balance': return `Set ${a.account || 'account'} balance to ${cad(a.current_balance)}${a.balance_as_of ? ` as of ${a.balance_as_of}` : ''}${a.buffer != null ? ` · buffer ${cad(a.buffer)}` : ''}`
    case 'add_bill': return `Add bill "${a.name}" to ${a.account || 'account'} — ${cad(a.amount)} on day ${a.day}${a.quarterly ? ' (quarterly)' : ''}`
    case 'edit_bill': return `Edit bill ${String(a.id).slice(0, 8)}…${a.name ? ` → "${a.name}"` : ''}${a.amount != null ? ` → ${cad(a.amount)}` : ''}${a.day != null ? ` → day ${a.day}` : ''}${a.next_due ? ` → next due ${a.next_due}` : ''}${a.quarterly != null ? ` → ${a.quarterly ? 'quarterly' : 'monthly'}` : ''}`
    case 'delete_bill': return `Delete bill ${String(a.id).slice(0, 8)}…`
    case 'update_household_item': return `Update household "${a.label}"${a.status ? ` → ${a.status}` : ''}${a.value ? ` → "${a.value}"` : ''}`
    case 'refresh_prices': return 'Refresh live investment prices'
    default: return name
  }
}

// Read-only transaction search (auto-executed, never needs confirmation).
// Searches ALL transactions (not the recent-25) with optional date bounds, so
// "how much did I pay in July / on X" is always answered from the full history.
async function searchTransactions(a: any) {
  let q = supabaseAdmin.from('transactions').select('id, date, type, category, description, amount')
    .order('date', { ascending: false }).limit(Math.min(Number(a.limit) || 200, 500))
  if (a.type) q = q.eq('type', a.type)
  if (a.category) q = q.eq('category', a.category)
  if (a.from) q = q.gte('date', a.from)
  if (a.to) q = q.lte('date', a.to)
  if (a.query) {
    const term = String(a.query).replace(/[%,()]/g, ' ').trim()
    if (term) q = q.or(`description.ilike.%${term}%,category.ilike.%${term}%`)
  }
  const { data } = await q
  return data ?? []
}

// Pull functionCalls + text out of a Gemini response.
function parseGemini(data: any) {
  const parts = data?.candidates?.[0]?.content?.parts ?? []
  const calls = parts.filter((p: any) => p.functionCall).map((p: any) => p.functionCall)
  const reply = parts.map((p: any) => p.text).filter(Boolean).join('')
  return { calls, reply }
}

// Build a compact financial context so the assistant can answer accurately.
async function buildContext(clientDate?: string) {
  const data = await fetchAllRows<any>('transactions', 'id, type, amount, date, category, description')

  const txns = data ?? []
  // keep cents when a value has them (e.g. $1,000.56), clean whole dollars otherwise
  const money = (n: number) => { const x = Number(n) || 0; return '$' + x.toLocaleString('en-CA', { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 }) }
  let income = 0, expense = 0, savings = 0
  const byCat = new Map<string, number>()
  const byMonth = new Map<string, { i: number; e: number; s: number }>()

  for (const t of txns) {
    const amt = Number(t.amount) || 0
    const month = (t.date as string).slice(0, 7)
    if (!byMonth.has(month)) byMonth.set(month, { i: 0, e: 0, s: 0 })
    const m = byMonth.get(month)!
    if (t.type === 'income') { income += amt; m.i += amt }
    else if (t.type === 'expense') { expense += amt; m.e += amt; byCat.set(t.category, (byCat.get(t.category) || 0) + amt) }
    else if (t.type === 'savings') { savings += amt; m.s += amt }
  }

  // NET WORTH — this is the real "Journey to 500K" metric (Investments + Cash − Debts)
  const { data: holds } = await supabaseAdmin.from('holdings').select('owner, account_type, symbol, name, quantity, market_value_cad, book_value_cad, currency')
  const { data: manual } = await supabaseAdmin.from('manual_assets').select('owner, name, kind, value_cad')
  const holdingsValue = (holds ?? []).reduce((s, h) => s + Number(h.market_value_cad), 0)
  const cashValue = (manual ?? []).reduce((s, a) => s + Number(a.value_cad), 0)
  const unifiedDebts = await loadUnifiedDebts().catch(() => [] as any[])
  const { data: debts } = await supabaseAdmin.from('debts').select('id, name, amount')
  const pays = await fetchAllRows<any>('transactions', 'date, description, amount', (q) => q.eq('category', 'Debt Repayment').lte('date', HISTORY_CUTOVER_DATE))
  const paidByName = new Map<string, number>()
  for (const p of pays ?? []) paidByName.set(norm(p.description), (paidByName.get(norm(p.description)) || 0) + Number(p.amount))
  const payList = [...(pays ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((p) => `  - ${p.date} · ${p.description ?? '—'} · ${money(Number(p.amount))}`).join('\n')
  const debtRemainingOf = (d: any) => {
    const u = unifiedDebts.find((x: any) => x.id === d.id)
    return u ? Number(u.remaining) : Math.max(0, Number(d.amount) - (paidByName.get(norm(d.name)) || 0))
  }
  const debtsRemaining = (debts ?? []).reduce((s, d) => s + debtRemainingOf(d), 0)
  const netWorth = holdingsValue + cashValue - debtsRemaining

  // goal amount (defaults to 500K)
  const { data: hh } = await supabaseAdmin.from('households').select('goal_amount, allocation_phase').order('created_at').limit(1).maybeSingle()
  const goal = Number(hh?.goal_amount) || 500000
  const allocPhase = hh?.allocation_phase === 'phase2' ? 'phase2' : 'phase1'

  // reference data so the assistant can act with valid names / ids
  const { data: cats } = await supabaseAdmin.from('categories').select('name, type')
  const catsByType = (type: string) => (cats ?? []).filter((c) => c.type === type).map((c) => c.name).join(', ')
  const { data: budgetRows } = await supabaseAdmin.from('budgets').select('id, name, category, amount, debt_name').order('category')
  const { data: catBudgetRows } = await supabaseAdmin.from('category_budgets').select('category, amount')
    .then((r) => r, () => ({ data: [] as { category: string; amount: number }[] }))
  const { data: recRows } = await supabaseAdmin.from('recurring').select('id, name, type, category, amount').eq('active', true)
  const billsRes = await supabaseAdmin.from('bills').select('id, account_id, name, day, amount, quarterly, next_due, active').then((r) => r, () => ({ data: null }))
  const billAcctRes = await supabaseAdmin.from('bill_accounts').select('*').then((r) => r, () => ({ data: null }))
  const { data: prof } = await supabaseAdmin.from('household_profile').select('data').order('updated_at', { ascending: false }).limit(1).maybeSingle()
  const profSections: any[] = prof?.data?.sections || []
  const profileText = profSections.length
    ? profSections.map((s) => `${s.icon || ''} ${s.title}:\n${(s.items || []).map((it: any) => `  - ${it.label}: ${it.value}`).join('\n')}`).join('\n\n')
    : ''

  const todayStr = clientDate && /^\d{4}-\d{2}-\d{2}$/.test(clientDate) ? clientDate : serverToday()
  const cutoff = todayStr
  const recent = [...txns].filter((t: any) => (t.date as string) <= cutoff) // exclude future-dated so "recent" is actually recent
    .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 25)
    .map((t: any) => `  - id=${t.id ?? '?'} · ${t.date} · ${t.type} · ${t.category ?? '—'} · ${t.description ?? '—'} · ${money(Number(t.amount))}`).join('\n')

  // ── THIS MONTH, AS THE BUDGET TAB SHOWS IT ────────────────────────────────
  // Computed the same way /api/budgets does, so the assistant quotes the same figures
  // the user is looking at rather than re-deriving them and disagreeing.
  const bMonth = cutoff.slice(0, 7)
  const typeOfCat = new Map((cats ?? []).map((c) => [c.name as string, c.type as string]))
  const setBudget = new Map((catBudgetRows ?? []).map((o) => [o.category as string, Number(o.amount)]))
  const lineTotalByCat = new Map<string, number>()
  for (const b of budgetRows ?? []) lineTotalByCat.set(b.category, (lineTotalByCat.get(b.category) || 0) + Number(b.amount))
  const spentByCatMonth = new Map<string, number>()
  let mIncome = 0, mOutflow = 0
  for (const t of txns) {
    if ((t.date as string).slice(0, 7) !== bMonth) continue
    const amt = Number(t.amount) || 0
    if (t.type === 'income') mIncome += amt
    else mOutflow += amt
    if (t.category) spentByCatMonth.set(t.category, (spentByCatMonth.get(t.category) || 0) + amt)
  }
  const budgetedOf = (cat: string) => setBudget.get(cat) ?? (lineTotalByCat.get(cat) || 0)
  const allCats = [...new Set([...lineTotalByCat.keys(), ...setBudget.keys()])]
  const groupOf = (cat: string) => (typeOfCat.get(cat) === 'income' ? 'income' : typeOfCat.get(cat) === 'savings' ? 'saving' : cat === 'Debt Repayment' ? 'debt' : 'spending')
  const groupTotals: Record<string, { budgeted: number; actual: number }> = { income: { budgeted: 0, actual: 0 }, spending: { budgeted: 0, actual: 0 }, saving: { budgeted: 0, actual: 0 }, debt: { budgeted: 0, actual: 0 } }
  for (const cat of allCats) {
    const g = groupTotals[groupOf(cat)]
    g.budgeted += budgetedOf(cat)
    g.actual += spentByCatMonth.get(cat) || 0
  }
  const allocated = groupTotals.spending.budgeted + groupTotals.saving.budgeted + groupTotals.debt.budgeted
  const unallocated = groupTotals.income.budgeted - allocated
  const envelopeList = allCats.sort((a, b) => budgetedOf(b) - budgetedOf(a))
    .map((c) => `  - ${c} (${groupOf(c)}): ${money(spentByCatMonth.get(c) || 0)} of ${money(budgetedOf(c))}${setBudget.has(c) ? ' [budget set directly on the envelope, not summed from its lines]' : ''}`)
    .join('\n')
  // where this month's debt payments actually went, and what each debt still owes
  const paidThisMonthByName = new Map<string, number>()
  for (const p of pays ?? []) {
    if ((p.date as string).slice(0, 7) !== bMonth) continue
    paidThisMonthByName.set(norm(p.description), (paidThisMonthByName.get(norm(p.description)) || 0) + Number(p.amount))
  }
  const debtMonthList = (debts ?? []).filter((d) => debtRemainingOf(d) > 0 || (paidThisMonthByName.get(norm(d.name)) || 0) > 0)
    .map((d) => `  - ${d.name}: ${money(paidThisMonthByName.get(norm(d.name)) || 0)} paid this month · ${money(debtRemainingOf(d))} remaining${debtRemainingOf(d) <= 0 ? ' (PAID OFF this month)' : ''}`)
    .join('\n')
  const unbudgetedSpend = [...spentByCatMonth.entries()]
    .filter(([c]) => typeOfCat.get(c) !== 'income' && !lineTotalByCat.has(c) && !setBudget.has(c))
    .map(([c, v]) => `${c} ${money(v)}`).join(', ')

  const budgetPicture = `
THIS MONTH ON THE BUDGET TAB (${bMonth}) — quote THESE figures when asked about the budget, "what's left", or "can I afford":
- Received (all income logged this month): ${money(mIncome)}
- Out so far (everything else logged this month, spending + saving + debt): ${money(mOutflow)}
- Unspent so far (Received − Out — the page's headline figure): ${money(mIncome - mOutflow)}
- Balance check: ${money(groupTotals.income.budgeted)} of income budgeted vs ${money(allocated)} allocated → ${unallocated < 0 ? `OVER-ALLOCATED by ${money(-unallocated)} (the plan cannot fund itself)` : `${money(unallocated)} unallocated`}
- Group totals (actual of budgeted): income ${money(groupTotals.income.actual)}/${money(groupTotals.income.budgeted)} · spending ${money(groupTotals.spending.actual)}/${money(groupTotals.spending.budgeted)} · saving ${money(groupTotals.saving.actual)}/${money(groupTotals.saving.budgeted)} · debt ${money(groupTotals.debt.actual)}/${money(groupTotals.debt.budgeted)}
${unbudgetedSpend ? `- Spent this month in categories with NO budget line (counted in "Out", absent from the group bars): ${unbudgetedSpend}` : '- Every category spent in this month has a budget line.'}

BUDGET ENVELOPES THIS MONTH (actual of budgeted, per category):
${envelopeList || '  (none)'}

DEBT REPAYMENT THIS MONTH (the Debt Repayment envelope keeps ONE budget; these rows only attribute the month's payments across debts and never add to what is budgeted):
${debtMonthList || '  (none)'}
`

  const topCats = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
    .map(([c, v]) => `  - ${c}: ${money(v)}`).join('\n')
  const months = [...byMonth.entries()].sort().slice(-6)
    .map(([mo, v]) => `  - ${mo}: income ${money(v.i)}, expenses ${money(v.e)}, savings ${money(v.s)}`).join('\n')
  const budgetList = (budgetRows ?? []).map((b) => `  - id=${b.id} · ${b.category} · ${b.name} · ${money(Number(b.amount))}/mo${b.debt_name ? ` · pays down debt "${b.debt_name}"` : ''}`).join('\n')
  const recList = (recRows ?? []).map((r) => `  - id=${r.id} · ${r.type} · ${r.category} · ${r.name} · ${money(Number(r.amount))}`).join('\n')

  // investment holdings detail — so "what's in my TFSA" is answered, never acted on
  const byAcct = new Map<string, number>()
  const holdingLines = (holds ?? []).map((h) => {
    byAcct.set(h.account_type, (byAcct.get(h.account_type) || 0) + Number(h.market_value_cad))
    const cost = h.book_value_cad ? ` (cost ${money(Number(h.book_value_cad))})` : ''
    return `  - ${h.symbol} — ${h.account_type} · ${h.owner}: ${Number(h.quantity).toLocaleString()} units · ${money(Number(h.market_value_cad))}${cost}`
  }).join('\n')
  const acctSummary = [...byAcct.entries()].map(([a, v]) => `${a} ${money(v)}`).join(' · ')
  const manualLines = (manual ?? []).map((a: any) => `  - ${a.name}${a.kind ? ` (${a.kind})` : ''} · ${a.owner}: ${money(Number(a.value_cad))}`).join('\n')

  // pre-computed totals by account type × owner (so balances are never re-summed/mislabelled)
  const byAcctOwner = new Map<string, number>()
  const byOwnerTotal = new Map<string, number>()
  for (const h of holds ?? []) {
    const mv = Number(h.market_value_cad) || 0
    byOwnerTotal.set(h.owner, (byOwnerTotal.get(h.owner) || 0) + mv)
    const k = `${h.account_type}||${h.owner}`
    byAcctOwner.set(k, (byAcctOwner.get(k) || 0) + mv)
  }
  const acctTypeLines = [...byAcct.keys()].map((at) => {
    const owners = [...byAcctOwner.entries()].filter(([k]) => k.startsWith(at + '||')).map(([k, v]) => `${k.split('||')[1]} ${money(v)}`).join(', ')
    return `  - ${at}: ${money(byAcct.get(at) || 0)} (${owners})`
  }).join('\n')
  const ownerTotalLine = [...byOwnerTotal.entries()].map(([o, v]) => `${o} ${money(v)}`).join(', ')
  const debtList = (debts ?? []).map((d) => `  - id=${d.id} · ${d.name}: ${money(debtRemainingOf(d))} remaining (of ${money(Number(d.amount))} original)`).join('\n')

  // BILL RUNWAY — one section per bill account (each has its own balance; no deposits)
  const allBills = ((billsRes?.data as any[]) || []).filter((b) => b.active !== false)
  const billAccounts = (billAcctRes?.data as any[]) || []
  let billsSection = ''
  if (billAccounts.length) {
    const blocks = billAccounts.map((acc) => {
      const accBills = allBills.filter((b) => b.account_id === acc.id)
      const c = projectCycle(accBills, acc, todayStr)
      const buf = Number(acc.buffer) || 0
      const verdict = !accBills.length ? 'no bills'
        : c.short > 0 && c.firstShort
          ? `SHORT — covers ${c.coveredCount} of ${c.timeline.length} bills${c.coveredThroughISO ? ` (through ${c.coveredThroughISO})` : ''}; first missed is ${c.firstShort.name} on ${c.firstShort.iso}; top up ${money(c.short)} to cover the whole cycle to ${c.horizonISO}${buf ? ` (keep a ${money(buf)} buffer)` : ''}`
          : `COVERED — the balance covers all ${c.timeline.length} upcoming bills through ${c.horizonISO}${buf ? ` while staying above the ${money(buf)} buffer` : ''}`
      const lines = [...accBills].sort((a, b) => a.day - b.day)
        .map((b) => `    - id=${b.id} · ${b.name}: ${money(Number(b.amount))} on day ${b.day}${b.quarterly ? ` (quarterly${b.next_due ? `, next ${b.next_due}` : ''})` : ''}`).join('\n')
      return `  • ${acc.name}: balance ${money(Number(acc.current_balance) || 0)} (as of ${acc.balance_as_of || 'today'}), buffer ${money(buf)}\n    Coverage: ${verdict}\n${lines || '    (no bills)'}`
    }).join('\n')
    billsSection = `

BILL ACCOUNTS (each account pays its own bills from its own balance — no deposits modeled; use a bill's id to edit/delete, and set_bill_balance with the account name to update a balance):
${blocks}`
  }

  // use the caller's LOCAL date when provided (server runs in UTC, which is a day ahead in the evening for Winnipeg)
  const nowD = new Date(todayStr + 'T12:00:00')
  const thisM = nowD.toLocaleString('en', { month: 'long', year: 'numeric' })
  const lastM = new Date(nowD.getFullYear(), nowD.getMonth() - 1, 1).toLocaleString('en', { month: 'long', year: 'numeric' })

  // 2027 Allocation-First System context
  let allocationSection = ''
  try {
    const [streamsRes, itemsRes, runsRes, fundsRes, entriesRes] = await Promise.all([
      supabaseAdmin.from('allocation_streams').select('*').eq('active', true).order('sort'),
      supabaseAdmin.from('allocation_plan_items').select('*').eq('active', true).order('sort'),
      supabaseAdmin.from('payday_runs').select('*').eq('status', 'funded').gte('month', ALLOCATION_START_MONTH),
      supabaseAdmin.from('sinking_funds').select('id, name, target_amount, starting_balance'),
      supabaseAdmin.from('reserve_entries').select('fund_id, kind, amount'),
    ])
    const streams: AllocationStream[] = (streamsRes.data ?? []).map((s: any) => ({ ...s, default_amount: Number(s.default_amount) || 0 }))
    const items: AllocationPlanItem[] = (itemsRes.data ?? []).map((p: any) => ({
      ...p,
      monthly_amount: Number(p.monthly_amount) || 0,
      cycle_1_amount: p.cycle_1_amount != null ? Number(p.cycle_1_amount) : null,
    }))
    const runs = runsRes.data ?? []
    const fundedKeys = new Set(runs.map((r: any) => `${r.month}:${r.cycle_key}`))
    const startM = todayStr.slice(0, 7) < ALLOCATION_START_MONTH ? ALLOCATION_START_MONTH : todayStr.slice(0, 7)
    const cycs = [...generateMonthCycles(startM, streams), ...generateMonthCycles(addMonthsYM(startM, 1), streams)]
    const upNext = pickUpNextCycle(todayStr, cycs, fundedKeys)
    const debtBals = (debts ?? []).map((d) => ({ name: d.name as string, remaining: debtRemainingOf(d) })).filter((d) => d.remaining > 0.009)
    const proj = projectDebtPayoff({ startMonth: startM, streams, planItems: items, debts: debtBals, fundedRuns: runs })
    const prop = upNext
      ? computeMonthProposals({
          month: upNext.month,
          cycles: cycs.filter((c) => c.month === upNext.month),
          planItems: items,
          phase: allocPhase,
          debts: debtBals,
        })[upNext.cycle_key] ?? null
      : null

    const respTx = txns.filter((t: any) => t.category === 'AN Saving' && t.type === 'savings' && t.date <= HISTORY_CUTOVER_DATE)
      .reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0)
    const respAlloc = runs.reduce((s: number, r: any) => s + ((r.transfers || []) as any[]).filter((t) => t.registered_slot === 'Noah:RESP').reduce((a, t) => a + (Number(t.amount) || 0), 0), 0)
    const respLife = computeRespLifetime({ lifetimeContributed: respTx + respAlloc, currentYear: Math.max(Number(todayStr.slice(0, 4)), 2026), startYear: 2024, monthlyContribution: 334.67 })

    const balByFund = new Map<string, number>()
    for (const e of entriesRes.data ?? []) {
      balByFund.set(e.fund_id, (balByFund.get(e.fund_id) || 0) + (e.kind === 'spend' ? -Number(e.amount) : Number(e.amount)))
    }
    const fundLines = (fundsRes.data ?? []).map((f: any) => `  - ${f.name}: ${money((Number(f.starting_balance) || 0) + (balByFund.get(f.id) || 0))} / ${money(Number(f.target_amount) || 0)}`).join('\n')

    allocationSection = `

ALLOCATION-FIRST SYSTEM (starting 2027-01 — Unified 4-Account Household Cashflow, zero daily logging!):
- Active Phase: ${allocPhase === 'phase1' ? 'Stage 1 · Pay off debt (RBC Loan $141 × 2 PADs on Days 2 & 17 funded via Bills Hub + Land Jacqueville 🇨🇮 ~$600/mo FX-adjustable, auto-placed where payday cash is highest + every-payday JH Margin Debt Snowball)' : 'Stage 2 · Build wealth (TFSAs + Travel + HISA)'}
- Real Bank Accounts: Bills Hub (housing, utilities, gym, Noah PADs + RBC Loan PADs while active) · Food Account ($1,200/mo) · Car Account (MPI Day 22, gas & car upkeep) · HF Personal ($460/mo: HF fun, HF personal care & $10 RBC fee) · AJ Personal ($210/mo: AJ fun & $10 RBC fee) · Paycheque Hub (stays in landing hub: $400 Emergency Buffer + $100 Home Maintenance reserves tracked in Reserves, plus Subs & direct charges) · HISA (receives Phase 2 HISA Surge)
- Partial Payday Saves: Users can check and save a subset of buckets as a Partial draft (only completed transfers update debts, reserves & RESP room) or close a payday with only the checked transfers.
- Unified Pay Schedule: AJ Pay semi-monthly (~$2,800 × 2) + HF Pay biweekly ($1,957.02 from Dec 24, 2026 — bonus 3-paycheque months in ${proj.bonus_months_in_year.join(', ')}) fund bills on or before due dates, split steady living & $400 Emergency Buffer evenly across all 4 regular paydays, and sweep every remaining dollar to Debt Snowball (Phase 1) or Emergency HISA Surge (Phase 2). CCB ($334.67/mo on 20th) goes 100% to Noah RESP.
- Leftover Handling: Each of the 4 real accounts supports optional Leftover -> Top up less (redirects saved cash straight to Debt/HISA) vs Roll over (keeps cushion in account).
- Non-Mortgage Debt-Free ETA: ${proj.debt_free_month || 'Already debt-free!'} (${proj.total_remaining > 0 ? `${money(proj.total_remaining)} left` : '$0 left'}; frees ${money(proj.monthly_unlocked)}/mo)
${upNext && prop ? `- UP NEXT PAYDAY: ${upNext.month} ${upNext.label} on ${upNext.pay_date} (default pay ${money(upNext.default_amount)})\n  Transfers: ${prop.buckets.map((b) => `${b.bucket} ${money(b.amount)}`).join(' · ')}` : ''}
- Noah RESP Lifetime Cap (Option B): ${money(respLife.lifetime_contributed)} / $50,000 lifetime (${money(respLife.unmatched_used)} of $14,000 unmatched cushion used; dial back to $208.33/mo by ${respLife.dial_back_year ?? 'N/A'} to capture all $7,200 lifetime CESG grants)
- Reserves (Sinking Funds):
${fundLines || '  (none)'}`
  } catch { /* non-fatal */ }

  return `Today is ${todayStr}. "This month" = ${thisM}; "last month" = ${lastM}. Use these exactly when the user says this/last month. The user is tracking their finances toward a ${money(goal)} goal ("Journey to 500K"). All amounts are in CAD.

⭐ THE GOAL METRIC IS NET WORTH, NOT the savings-contributions total. "Progress to the goal" = net worth ÷ goal. Do NOT use the "total saved/invested" figure below as progress toward the goal.

NET WORTH (current) = ${money(netWorth)}  →  ${Math.round((netWorth / goal) * 100)}% of the ${money(goal)} goal
- Investments (Wealthsimple holdings): ${money(holdingsValue)}
- Cash & other assets: ${money(cashValue)}
- Debts remaining (subtracted): ${money(debtsRemaining)}${allocationSection}

TRACKED DEBTS (the Debts tracker — use the id to edit/delete a debt):
${debtList || '  (none)'}

DEBT REPAYMENTS — every payment logged (category "Debt Repayment"). This is the COMPLETE list; total by month/debt from HERE, never from the recent-25 above:
${payList || '  (none)'}

HOLDINGS BY ACCOUNT TYPE (use these EXACT totals for "how much in my TFSA/RRSP…" — never re-sum across account types or relabel one type as another):
${acctTypeLines || '  (none)'}
Holdings by owner (all accounts combined): ${ownerTotalLine || 'none'}

INVESTMENT HOLDINGS — individual positions:
${holdingLines || '  (none)'}

CASH & OTHER ASSETS:
${manualLines || '  (none)'}

CASH-FLOW TOTALS (all time, ${txns.length} transactions since Aug 2024):
- Total income: ${money(income)}
- Total expenses: ${money(expense)}
- Total savings CONTRIBUTIONS (money set aside — a cash-flow figure, NOT the goal progress): ${money(savings)}
- Current cash balance (income − expenses − savings set aside): ${money(income - expense - savings)}
- Savings rate: ${income > 0 ? Math.round((savings / income) * 100) : 0}%

TOP EXPENSE CATEGORIES:
${topCats}

LAST 6 MONTHS:
${months}

VALID CATEGORY NAMES (use these exact names when adding/editing — never invent one):
- income: ${catsByType('income')}
- expense: ${catsByType('expense')}
- savings: ${catsByType('savings')}

RECENT TRANSACTIONS (most recent 25 — use the exact id to edit or delete one):
${recent}

${budgetPicture}
BUDGET LINE ITEMS (the monthly PLAN — use the id to edit or delete one. A category's envelope budget is the sum of its lines unless a budget is set directly on the envelope, noted above):
${budgetList || '  (none)'}

ACTIVE RECURRING ITEMS:
${recList || '  (none)'}

HOUSEHOLD PROFILE (KYC — members, home, insurance, estate, ground rules, goals):
${profileText || '  (not set up yet)'}${billsSection}`
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---- Live market snapshot (free Yahoo Finance feed, same as "Refresh Prices") ----
const MKT_HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36', accept: 'application/json', 'accept-language': 'en-US,en;q=0.9' }
const marketRe = /\b(market|markets|stock|stocks|portfolio|holding|holdings|invest|investment|index|indices|s&p|sp ?500|nasdaq|tsx|dow|share|shares|equit|etf|ticker|xeqt|xqq|msty|bitcoin|btc)\b/i

async function yQuote(ticker: string): Promise<{ price: number; prev: number; currency: string } | null> {
  for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
    try {
      const r = await fetch(`https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`, { headers: MKT_HEADERS, cache: 'no-store' })
      if (!r.ok) continue
      const m = (await r.json())?.chart?.result?.[0]?.meta
      const price = m?.regularMarketPrice
      const prev = m?.previousClose ?? m?.chartPreviousClose
      if (typeof price === 'number' && typeof prev === 'number') return { price, prev, currency: m?.currency || 'USD' }
    } catch { /* try next host */ }
  }
  return null
}
let mktCache: { at: number; text: string } | null = null
async function getMarketContext(): Promise<string> {
  if (mktCache && Date.now() - mktCache.at < 5 * 60 * 1000) return mktCache.text
  const pct = (p: number, prev: number) => (prev ? ((p - prev) / prev) * 100 : 0)
  const sign = (n: number) => (n >= 0 ? '+' : '') + n.toFixed(2) + '%'

  const indices: [string, string][] = [['S&P 500', '^GSPC'], ['Nasdaq', '^IXIC'], ['TSX Composite', '^GSPTSE']]
  const [idxQuotes, fx] = await Promise.all([Promise.all(indices.map(([, t]) => yQuote(t))), yQuote('CAD=X')])
  const idxLines = indices.map(([name], i) => { const q = idxQuotes[i]; return q ? `  - ${name}: ${sign(pct(q.price, q.prev))} today` : `  - ${name}: n/a` }).join('\n')
  const fxLine = fx ? `USD/CAD ${fx.price.toFixed(4)} (${sign(pct(fx.price, fx.prev))} today)` : ''

  const { data: holds } = await supabaseAdmin.from('holdings').select('symbol, currency, quantity, market_value_cad')
  const rows = holds ?? []
  const symbols = [...new Map(rows.map((h) => [h.symbol, h.currency])).entries()]
  const dayPct = new Map<string, number>()
  for (const [symbol, currency] of symbols) {
    if (symbol === 'BTC') continue
    const q = await yQuote(yahooTicker(symbol, currency))
    if (q) dayPct.set(symbol, pct(q.price, q.prev))
    await sleep(100)
  }
  let value = 0, change = 0
  const per = new Map<string, number>()
  for (const h of rows) {
    const mv = Number(h.market_value_cad) || 0
    value += mv
    const dp = dayPct.get(h.symbol) ?? 0
    change += (mv * dp) / 100
    per.set(h.symbol, dp)
  }
  const perLines = [...per.entries()].map(([s, dp]) => `  - ${s}: ${sign(dp)} today`).join('\n')

  const text = `\n\nLIVE MARKET (fetched moments ago):\nMajor indices today:\n${idxLines}\n${fxLine}\n\nUSER'S PORTFOLIO TODAY (live):\n- Total value: $${Math.round(value).toLocaleString()}\n- Estimated change today: ${change >= 0 ? '+' : '−'}$${Math.round(Math.abs(change)).toLocaleString()} (${sign(value ? (change / value) * 100 : 0)})\nPer-holding day change:\n${perLines}`
  mktCache = { at: Date.now(), text }
  return text
}

// Call Gemini with the tool set. Retries once on transient overload, then falls
// back through other free Flash models so a spike on one doesn't fail the request.
// gemini-2.5-flash(-lite), the old fallback pair, was sunset for new users (Google's
// own 404 names models/gemini-3.8-flash as the live replacement) — that's what was
// making every request cascade through two dead models before failing outright.
async function geminiGenerate({ system, contents, noTools }: { system: string; contents: any[]; noTools?: boolean }) {
  const models = geminiModels()
  let lastErr = ''
  for (const model of models) {
    // 2.0 Flash doesn't accept thinkingConfig; 2.5-class models get a modest
    // reasoning budget (better accuracy) with headroom so answers don't truncate
    const supportsThinking = !/2\.0/.test(model)
    const body = {
      system_instruction: { parts: [{ text: system }] },
      contents,
      // omit tools entirely on the text-only retry — with no function to call,
      // the model literally cannot return an empty "only a tool call" response
      ...(noTools ? {} : { tools: TOOLS }),
      generationConfig: {
        maxOutputTokens: 4096,
        temperature: 0.4,
        ...(supportsThinking ? { thinkingConfig: { thinkingBudget: 1024 } } : {}),
      },
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY! }, body: JSON.stringify(body) })
      } catch (e: any) { lastErr = e.message; break }
      if (res.ok) return { ok: true as const, data: await res.json() }
      lastErr = await res.text()
      const transient = res.status === 503 || res.status === 429 || /UNAVAILABLE|overloaded|high demand|RESOURCE_EXHAUSTED/i.test(lastErr)
      if (transient && attempt === 0) { await sleep(700); continue } // retry same model once
      break // give up on this model → try the next one
    }
  }
  return { ok: false as const, err: lastErr }
}

export async function POST(req: NextRequest) {
  if (!GEMINI_KEY && !ANTHROPIC_KEY) {
    return NextResponse.json({ error: 'AI is not configured (add a free GEMINI_API_KEY).' }, { status: 500 })
  }

  try {
  const { message, history, clientDate, voice, image } = await req.json()
  const hasImage = image && typeof image.data === 'string' && image.data.length > 0
  if (!message && !hasImage) return NextResponse.json({ error: 'message required' }, { status: 400 })

  const context = await buildContext(clientDate)
  const system =
    `You are the household's "Family CFO" for the "Journey to 500K" app — analytical, proactive, and ` +
    `specific to their numbers. Use CAD ($). ANSWER THE USER'S ACTUAL QUESTION FIRST, concisely.\n\n` +
    `SOURCES — how to answer:\n` +
    `• For anything about THEIR situation (net worth, holdings, budgets, spending, debts, goals, the ` +
    `HOUSEHOLD PROFILE), use ONLY the data below. Never invent or estimate their figures; if something ` +
    `isn't in the data, say so plainly.\n` +
    `• You MAY ALSO use your general knowledge when the question calls for it — Canadian personal-finance ` +
    `and tax basics (TFSA / RRSP / RESP / FHSA rules & contribution limits, HISA ETFs like CASH.TO / PSA.TO, ` +
    `mortgages, life-insurance concepts, definitions, investing principles). Blend it with their numbers ` +
    `("your data shows X; in general, Y…").\n` +
    `• When you rely on general knowledge, keep it clearly informational — you are NOT a licensed financial, ` +
    `tax, or legal advisor. For major or legal moves (wills, POA, big tax decisions, large trades) suggest ` +
    `confirming with a professional. If a general fact might be out of date (e.g. a specific year's limit), ` +
    `say it may have changed.\n\n` +
    `STRICT NUMERIC RULES (avoid the common mistakes):\n` +
    `• Progress to the goal: use the provided NET WORTH figure and its % EXACTLY — never recompute or estimate net worth.\n` +
    `• Account balances ("how much in my TFSA/RRSP"): use the HOLDINGS BY ACCOUNT TYPE totals — do NOT sum across account types or call one account type another. A person's TFSA total is only the TFSA line, not their whole portfolio.\n` +
    `• Age / TFSA-room: use the birth years in the HOUSEHOLD PROFILE. TFSA room accrues only from the year someone turned 18. NEVER infer used contribution room from an account balance (balances include growth); direct them to CRA My Account for exact room.\n` +
    `• Bills / "am I short/covered?": there may be several BILL ACCOUNTS, each with its own balance and bills. Answer from the relevant account's Coverage line — don't recompute. To change a balance ("my Transpo account has $105"), use set_bill_balance with that account's NAME. add_bill needs the account name; edit/delete bills use the bill id.\n` +
    `• Show amounts EXACTLY as given, INCLUDING cents when present (e.g. $1,000.56, $45.39, $141.33). Do not round to whole dollars or drop the cents. Only whole-dollar figures may appear without decimals.\n\n` +
    `You may proactively flag a genuinely relevant opportunity when the data warrants it (e.g. an ` +
    `emergency-fund gap when there's little cash, a chance to save, or a notable opportunity cost) — ` +
    `but do NOT recite standing advice or a checklist in every reply, and don't repeat the same ` +
    `reminder you've given before. Give specific numbers and a clear next action.\n\n` +
    `⚠️ READ vs. WRITE — THIS IS CRITICAL. By default you are ANSWERING QUESTIONS, not changing data. ` +
    `If the user asks to view/check/see/show/tell/explain, or asks "what/how/why/can you/is it/should I", ` +
    `it is READ-ONLY: answer from the data below and do NOT call any WRITE tool. ` +
    `Examples that are READ-ONLY (never call a WRITE tool): "check my TFSA holdings", "what's in my TFSA", ` +
    `"how am I doing", "should I buy X", "is this okay". "Check/see my prices or holdings" means SHOW me — ` +
    `do NOT refresh. Only call refresh_prices if the user explicitly says to refresh or update prices. ` +
    `\n\n⚠️ EXCEPTION — find_transactions is a READ tool, not a write: you SHOULD call it (it never asks for ` +
    `confirmation) whenever a question needs actual line items or an accurate period/category total the ` +
    `snapshot below does not already contain — e.g. "break down last month's income", "list my June paycheques", ` +
    `"how much did I spend on groceries in Q2". The monthly figures below are SUMMARY TOTALS ONLY and do NOT ` +
    `contain individual transactions; when the user wants the individual items or a per-line breakdown for a ` +
    `specific month/category, you MUST call find_transactions (with type and from/to dates) and answer from its ` +
    `results — never reply that you "only have the monthly total" or "cannot pull the line items". ` +
    `\n\nONLY call a tool when the user gives an explicit COMMAND to change data using an action verb ` +
    `(add, log, record, create, edit, change, update, set, delete, remove, refresh). When unsure, ASK ` +
    `"want me to log that?" instead of acting. ` +
    `You CAN take these actions when clearly asked: adding/editing/deleting transactions, budget items, ` +
    `and recurring items; logging recurring items; changing the goal; refreshing prices. ` +
    `To edit/delete a transaction not in the recent list, FIRST call find_transactions, then act on its id. ` +
    `⚠️ The RECENT TRANSACTIONS list is only a 25-row snapshot — NEVER total or list a period/category from it. ` +
    `For ANY "how much / list / total" over a month, year, or category (e.g. "how much debt did I pay in July"), ALWAYS call find_transactions with the category and from/to dates and sum the full result — do not answer from the snapshot. ` +
    `\n\nDEBTS vs EXPENSES — don't confuse them: a DEBT is a balance owed, tracked in the Debts tracker ` +
    `(see TRACKED DEBTS). "Add a new debt item / track a debt for X" → use add_debt (name + balance), NOT ` +
    `an expense or budget item. Logging a debt PAYMENT is different — that's add_transaction with category ` +
    `'Debt Repayment'. ` +
    `You MAY call several tools in one turn when the user asks for multiple changes (e.g. add three ` +
    `expenses) — they are confirmed together. ` +
    `\n\n⚠️ EXACT AMOUNTS — DO EXACTLY WHAT THE USER ASKS. Use the precise amount the user states, or the ` +
    `exact amount shown in the data you are referencing (BUDGET LINE ITEMS, a specific transaction, etc.). ` +
    `NEVER round, estimate, or substitute a placeholder like 500/100/1000. If you just told the user a ` +
    `number (e.g. "HF Saving is $684/month"), the tool call MUST use that same number (684), not a different one. ` +
    `\n\n⚠️ BUDGET vs RECURRING — they are DIFFERENT sources and can hold DIFFERENT amounts for the same item. ` +
    `log_recurring posts the ACTIVE RECURRING ITEM amounts. add_transaction posts an amount you supply. ` +
    `Only call log_recurring when the user explicitly says to log RECURRING items. If the user asks to log a ` +
    `BUDGET item / a specific savings or amount they named (e.g. "log these savings", "log HF Saving for this ` +
    `month"), use add_transaction with the BUDGET LINE ITEM amount (type savings/expense/income + that category), ` +
    `NOT the recurring template. ` +
    `Just DO what the user asked with the exact amount their instruction refers to — do NOT stall by asking ` +
    `"which one should I use?"; the user makes the decisions, you execute them. If the other source happens to ` +
    `hold a different amount, you MAY add a one-line FYI note alongside the action (e.g. "FYI the recurring ` +
    `template still says $500"), but still proceed with exactly what was asked. ` +
    `Use the exact category names listed; use the exact id from the data for any edit/delete/log. ` +
    `If the date is unspecified, use today's date. Never guess an id — if you can't find it, ask. ` +
    `The app will ask the user to confirm before changes are saved, so you don't need to ask for confirmation yourself.\n\n${context}`

  // Only pull live market data when the question is actually about markets/portfolio.
  let fullSystem = system
  if (marketRe.test(String(message))) {
    try { fullSystem += await getMarketContext() } catch { /* market feed optional */ }
  }
  // Voice conversation → keep it short and speakable
  if (voice) {
    fullSystem += `\n\n🎙️ VOICE MODE: the user is SPEAKING to you and will HEAR your reply. Answer in 1–2 short, natural sentences (~40 words max). Give the key number/answer directly. NO markdown, NO bullet lists, NO headings. If the full detail is long, give the headline and offer "want the breakdown?".`
  }

  const prior = Array.isArray(history) ? history : []
  const messages = [...prior, { role: 'user', content: message }]

  if (hasImage) {
    fullSystem += `\n\n🖼️ IMAGE ATTACHED: the user's latest message includes a photo. It could be about ANYTHING in their finances — a receipt or statement to log, a bill, an investment holding or brokerage screen, a chart, a bank balance, a product they're deciding whether to buy, a document, or just a question about what they're looking at. FIRST read what it actually is and answer the user's request about it. Do NOT assume it's transactions to log. Only call add_transaction (per line, exact amount incl. cents + best category + the date shown or today) when the user clearly wants those logged, or when the image is plainly a list/receipt of purchases AND they gave no other instruction. When unsure what they want, briefly say what you see and ask (e.g. "want me to log these?"). Use exact amounts INCLUDING cents.`
  }

    // ---- Free: Google Gemini (auto-retry + model fallback on overload) ----
    if (GEMINI_KEY) {
      const contents = messages.map((m: any, i: number) => {
        const parts: any[] = [{ text: String(m.content ?? '') }]
        // attach the photo to the final user turn only
        if (hasImage && i === messages.length - 1) parts.push({ inline_data: { mime_type: image.mimeType || 'image/jpeg', data: image.data } })
        return { role: m.role === 'assistant' ? 'model' : 'user', parts }
      })
      const busyMsg = (err: string) => /UNAVAILABLE|overloaded|high demand|RESOURCE_EXHAUSTED|503|429/i.test(err)
        ? 'The free AI is busy right now — please try again in a few seconds.'
        : 'AI error: ' + err.slice(0, 200)

      const r = await geminiGenerate({ system: fullSystem, contents })
      if (!r.ok) return NextResponse.json({ error: busyMsg(r.err) }, { status: 502 })
      let { calls, reply } = parseGemini(r.data)

      // If it needs to look up an older transaction, run the search and re-ask once
      // with the results in context (so it can then edit/delete by the real id).
      const find = calls.find((c: any) => c.name === 'find_transactions')
      if (find) {
        const results = await searchTransactions(find.args || {})
        const block = results.length
          ? results.map((t: any) => `  - id=${t.id} · ${t.date} · ${t.type} · ${t.category ?? '—'} · ${t.description ?? '—'} · ${cad(t.amount)}`).join('\n')
          : '  (no matching transactions found)'
        const r2 = await geminiGenerate({ system: `${fullSystem}\n\nSEARCH RESULTS (use these exact ids):\n${block}`, contents })
        if (r2.ok) ({ calls, reply } = parseGemini(r2.data))
      }

      // Any write actions → return for confirmation
      const writes = calls.filter((c: any) => c.name !== 'find_transactions')
      if (writes.length) {
        return NextResponse.json({ actions: writes.map((c: any) => ({ name: c.name, args: c.args || {}, label: describeAction(c.name, c.args || {}) })) })
      }
      // Model returned only a tool call / no text → ask once more, WITHOUT tools this time
      // so it's structurally impossible to get another empty "just a call" response back.
      if (!reply || !reply.trim()) {
        const r3 = await geminiGenerate({ system: `${fullSystem}\n\nAnswer the user's question now in plain conversational text using the data above. You cannot call any tool right now — just answer directly.`, contents, noTools: true })
        if (r3.ok) reply = parseGemini(r3.data).reply || reply
      }
      return NextResponse.json({ reply: reply || 'Sorry, I could not generate a response.' })
    }

    // ---- Paid fallback: Anthropic ----
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': ANTHROPIC_KEY as string,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 1024,
        system: fullSystem,
        messages: messages.map((m: any, i: number) => (hasImage && i === messages.length - 1) ? {
          role: m.role,
          content: [
            { type: 'image', source: { type: 'base64', media_type: image.mimeType || 'image/jpeg', data: image.data } },
            { type: 'text', text: String(m.content ?? '') },
          ],
        } : m),
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      return NextResponse.json({ error: 'AI error: ' + err.slice(0, 200) }, { status: 502 })
    }

    const data = await res.json()
    const reply = data.content?.[0]?.text ?? 'Sorry, I could not generate a response.'
    return NextResponse.json({ reply })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
