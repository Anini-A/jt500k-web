import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { serverMonth } from '@/lib/date'
import { findStaleDebtLinks } from '@/lib/debtRollover'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } }

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

// GET /api/budgets — line items rolled into per-category envelopes vs
// this month's actual spending in each category.
export async function GET(req: NextRequest) {
  const { data: lines, error } = await supabaseAdmin.from('budgets').select('*').order('amount', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // An envelope can carry its own budget (category_budgets) instead of taking the sum of
  // its plan lines. Where one is set it wins — the lines are left alone because they're
  // what gets ticked in Add > Recurring to log payments.
  const { data: overrides } = await supabaseAdmin.from('category_budgets').select('category, amount')
    .then((r) => r, () => ({ data: [] as { category: string; amount: number }[] }))
  const budgetByCat = new Map((overrides ?? []).map((o) => [o.category as string, Number(o.amount)]))

  // category types (for status semantics: expense over = bad, savings/debt over = good)
  const { data: cats } = await supabaseAdmin.from('categories').select('name, type')
  const typeByCat = new Map((cats ?? []).map((c) => [c.name, c.type]))

  const allTx = await fetchAllRows<any>('transactions', 'date, category, amount, description')
  const tx = allTx ?? []
  // tracking month = requested ?month=YYYY-MM, else the CURRENT calendar month
  // (not the latest month in data — future-dated entries must not hijack it)
  const current = serverMonth()
  const monthParam = new URL(req.url).searchParams.get('month')
  const month = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : current
  const availableMonths = [...new Set([current, ...tx.map((t) => (t.date as string).slice(0, 7))])].sort().reverse()
  const spentByCat = new Map<string, number>()
  for (const t of tx) {
    if ((t.date as string).slice(0, 7) !== month) continue
    if (!t.category) continue
    spentByCat.set(t.category, (spentByCat.get(t.category) || 0) + Number(t.amount))
  }

  // group budget lines by category
  const envMap = new Map<string, { category: string; type: string; budgeted: number; items: any[] }>()
  for (const l of lines ?? []) {
    if (!envMap.has(l.category)) {
      envMap.set(l.category, { category: l.category, type: typeByCat.get(l.category) || 'expense', budgeted: 0, items: [] })
    }
    const e = envMap.get(l.category)!
    e.budgeted += Number(l.amount)
    e.items.push({ id: l.id, name: l.name, amount: Number(l.amount), debt_name: l.debt_name ?? null })
  }

  // Optional sinking funds: let expense envelopes know when a drawdown is covered by a reserve.
  const { data: fundRows } = await supabaseAdmin
    .from('sinking_funds')
    .select('name, starting_balance, save_category, spend_category, since_date')
    .then((r) => r, () => ({ data: [] as any[] }))
  const sinkingByCategory: Record<string, { name: string; balance: number }> = {}
  for (const f of fundRows ?? []) {
    if (!f.spend_category) continue
    const since = String(f.since_date || '2026-01-01')
    let saved = 0
    let spent = 0
    for (const t of tx) {
      if ((t.date as string) < since) continue
      const amt = Number(t.amount) || 0
      const tType = typeByCat.get(t.category as string) || 'expense'
      if (f.save_category && tType === 'savings' && t.category === f.save_category) saved += amt
      if (tType === 'expense' && t.category === f.spend_category) spent += amt
    }
    const bal = Math.round(((Number(f.starting_balance) || 0) + saved - spent) * 100) / 100
    sinkingByCategory[f.spend_category as string] = { name: f.name as string, balance: bal }
  }

  const envelopes = [...envMap.values()].map((e) => {
    const lineTotal = Math.round(e.budgeted * 100) / 100
    const set = budgetByCat.get(e.category)
    return {
      ...e,
      budgeted: set != null ? Math.round(set * 100) / 100 : lineTotal,
      lineTotal,               // what the plan lines add up to, for the drift hint
      budgetSet: set != null,  // true when this envelope carries its own budget
      spent: Math.round((spentByCat.get(e.category) || 0) * 100) / 100,
      sinkingFund: sinkingByCategory[e.category] || null,
    }
  })
  // Order: envelopes in trouble first, then the rest by size.
  //
  // Sorting purely by budgeted amount answered "which envelope is biggest" — which
  // barely changes month to month and you already know. It buried the one thing that
  // needed attention: Utilities at 146% of its budget rendered below Paycheck, Housing,
  // Food and Debt Repayment simply because they carry larger figures.
  //
  // "Trouble" is overspending only where overspending is bad — the same rule envStatus
  // paints red. Beating a savings or debt-repayment target is good news, and earning
  // above an income forecast certainly is, so neither floats up as a problem.
  const overBy = (e: { type: string; category: string; budgeted: number; spent: number }) => {
    const goodToExceed = e.type === 'savings' || e.type === 'income' || e.category === 'Debt Repayment'
    if (goodToExceed || e.budgeted <= 0 || e.spent <= e.budgeted) return 0
    return e.spent / e.budgeted
  }
  envelopes.sort((a, b) => {
    const oa = overBy(a), ob = overBy(b)
    if (oa !== ob) return ob - oa          // worst overspend first
    return b.budgeted - a.budgeted          // then the old order, unchanged
  })

  // ── The month as it actually happened ──────────────────────────────────────
  // Envelopes only exist for categories that carry a budget line, so summing them misses
  // real money: August's Misc, Clothing, Side Hustle and Refund had no line and vanished
  // from the headline. These totals come from every transaction in the month instead.
  let actualIncome = 0
  let actualOutflow = 0
  for (const t of tx) {
    if ((t.date as string).slice(0, 7) !== month) continue
    const amt = Number(t.amount)
    if ((typeByCat.get(t.category as string) || 'expense') === 'income') actualIncome += amt
    else actualOutflow += amt
  }
  const monthActuals = { income: Math.round(actualIncome * 100) / 100, outflow: Math.round(actualOutflow * 100) / 100 }

  // ── Debt Repayment breakdown ────────────────────────────────────────────────
  // The envelope keeps ONE budgeted figure and one bar. These rows only attribute the
  // month's actual payments across the debts, so they always sum to what the envelope
  // already shows and can never inflate what's budgeted. Balances live on the Debts page.
  const { data: debtRows } = await supabaseAdmin.from('debts').select('name, amount')
  const norm = (v: string | null | undefined) => (v || '').trim().toLowerCase()
  const paidAllTime = new Map<string, number>()
  const paidThisMonth = new Map<string, number>()
  let debtSpentThisMonth = 0
  for (const t of tx) {
    if (t.category !== 'Debt Repayment') continue
    const k = norm(t.description as string)
    paidAllTime.set(k, (paidAllTime.get(k) || 0) + Number(t.amount))
    if ((t.date as string).slice(0, 7) === month) {
      paidThisMonth.set(k, (paidThisMonth.get(k) || 0) + Number(t.amount))
      debtSpentThisMonth += Number(t.amount)
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100
  const scored = (debtRows ?? []).map((d) => ({
    name: d.name as string,
    remaining: round(Number(d.amount) - (paidAllTime.get(norm(d.name as string)) || 0)),
    paid: round(paidThisMonth.get(norm(d.name as string)) || 0),
  }))
  // A settled debt drops off the list — it will never be paid again — UNLESS it was paid
  // in this month, in which case dropping it would hide where the month's money actually
  // went and leave the rows summing to less than the envelope. Anything paid toward a
  // description that matches no debt is money that landed nowhere, so it is named.
  // Snowball order, matching the Debt panel: nearest payoff first.
  const active = scored.filter((d) => d.remaining > 0).sort((a, b) => a.remaining - b.remaining)
  const settledThisMonth = scored.filter((d) => d.remaining <= 0 && d.paid > 0).sort((a, b) => b.paid - a.paid)
  const namedThisMonth = scored.reduce((s2, d) => s2 + d.paid, 0)
  const { data: billRows } = await supabaseAdmin
    .from('bills')
    .select('id, name, amount, debt_name, active')
    .then((r) => r, () => ({ data: [] as any[] }))
  const staleLinks = findStaleDebtLinks(
    scored.map((d) => ({ name: d.name, remaining: d.remaining })),
    [
      ...(lines ?? []).map((l) => ({
        id: l.id as string,
        name: l.name as string,
        amount: Number(l.amount),
        source: 'budget' as const,
        debt_name: (l.debt_name as string) ?? null,
      })),
      ...(billRows ?? []).filter((b: any) => b.active !== false).map((b: any) => ({
        id: b.id as string,
        name: b.name as string,
        amount: Number(b.amount),
        source: 'bill' as const,
        debt_name: (b.debt_name as string) ?? null,
      })),
    ],
  )

  const debtSummary = {
    rows: [
      ...active.map(({ name, paid }) => ({ name, paid, done: false })),
      ...settledThisMonth.map(({ name, paid }) => ({ name, paid, done: true })),
    ],
    unassigned: round(debtSpentThisMonth - namedThisMonth),
    paidOff: scored.length - active.length - settledThisMonth.length,
    // planned money on Debt Repayment lines not yet pointed at a debt
    unlinkedPlanned: round((lines ?? [])
      .filter((l) => l.category === 'Debt Repayment' && !l.debt_name)
      .reduce((s2, l) => s2 + Number(l.amount), 0)),
    staleLinks,
  }

  const [y, mo] = month.split('-')
  const label = new Date(Number(y), Number(mo) - 1).toLocaleString('en', { month: 'long', year: 'numeric' })

  return NextResponse.json({
    month,
    label,
    availableMonths,
    envelopes,
    sinkingByCategory,
    monthActuals,
    debtSummary,
    totalBudgeted: Math.round(envelopes.reduce((s, e) => s + e.budgeted, 0) * 100) / 100,
    totalSpent: Math.round(envelopes.reduce((s, e) => s + e.spent, 0) * 100) / 100,
  }, noStore)
}

// POST /api/budgets  { name, category, amount, debt_name? }
export async function POST(req: NextRequest) {
  const { name, category, amount, debt_name } = await req.json().catch(() => ({}))
  if (!name?.trim() || !category?.trim() || amount == null || isNaN(Number(amount)) || Number(amount) <= 0) {
    return NextResponse.json({ error: 'name, category and a positive amount are required' }, { status: 400 })
  }
  const hh = await household()
  if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })
  const { error } = await supabaseAdmin.from('budgets')
    .insert({ household_id: hh, name: name.trim(), category, amount: Number(amount), debt_name: debt_name || null })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true }, { status: 201 })
}

// PATCH /api/budgets  { id, name?, category?, amount?, debt_name? }
export async function PATCH(req: NextRequest) {
  const { id, name, category, amount, debt_name } = await req.json().catch(() => ({}))
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const patch: Record<string, unknown> = {}
  if (name?.trim()) patch.name = name.trim()
  if (category?.trim()) patch.category = category
  if (amount != null && !isNaN(Number(amount)) && Number(amount) > 0) patch.amount = Number(amount)
  // which debt this line pays down; '' clears the link
  if (debt_name !== undefined) patch.debt_name = debt_name || null
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
  const { error } = await supabaseAdmin.from('budgets').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// PUT /api/budgets  { category, amount }  — set an envelope's own budget.
// amount null (or blank) clears it, so the envelope goes back to summing its lines.
export async function PUT(req: NextRequest) {
  const { category, amount } = await req.json().catch(() => ({}))
  if (!category?.trim()) return NextResponse.json({ error: 'category required' }, { status: 400 })
  const hh = await household()
  if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })

  if (amount == null || amount === '') {
    const { error } = await supabaseAdmin.from('category_budgets').delete().eq('household_id', hh).eq('category', category)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }
  if (isNaN(Number(amount)) || Number(amount) < 0) {
    return NextResponse.json({ error: 'amount must be a positive number' }, { status: 400 })
  }
  const { error } = await supabaseAdmin.from('category_budgets')
    .upsert({ household_id: hh, category, amount: Number(amount) }, { onConflict: 'household_id,category' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// DELETE /api/budgets?id=uuid
export async function DELETE(req: NextRequest) {
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { error } = await supabaseAdmin.from('budgets').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
