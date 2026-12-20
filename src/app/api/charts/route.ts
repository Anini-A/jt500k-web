import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { ALLOCATION_START_MONTH, HISTORY_CUTOVER_DATE, type TransferLine } from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

export async function GET() {
  let data: any[]
  try {
    data = await fetchAllRows('transactions', 'type, amount, date, category', (q) => q.lte('date', HISTORY_CUTOVER_DATE))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }

  const [runsRes, itemsRes, hhRes] = await Promise.all([
    supabaseAdmin.from('payday_runs').select('month, status, actual_income, transfers')
      .eq('status', 'funded')
      .gte('month', ALLOCATION_START_MONTH)
      .then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('allocation_plan_items').select('phase, monthly_amount, linked_debt_name, linked_fund_id, linked_registered, active')
      .eq('active', true)
      .then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('households').select('allocation_phase').order('created_at').limit(1).maybeSingle(),
  ])

  const byMonth = new Map<string, { month: string; income: number; expense: number; savings: number; debtRepaid: number }>()
  const byCategory = new Map<string, number>()

  for (const t of data ?? []) {
    const amt = Number(t.amount) || 0
    const month = (t.date as string).slice(0, 7)

    if (!byMonth.has(month)) {
      byMonth.set(month, { month, income: 0, expense: 0, savings: 0, debtRepaid: 0 })
    }
    const m = byMonth.get(month)!
    if (t.type === 'income') m.income += amt
    else if (t.type === 'expense') {
      m.expense += amt
      if (t.category === 'Debt Repayment') m.debtRepaid += amt
    } else if (t.type === 'savings') m.savings += amt

    if (t.type === 'expense' && t.category) {
      byCategory.set(t.category, (byCategory.get(t.category) || 0) + amt)
    }
  }

  // Merge confirmed 2027+ allocation runs
  for (const r of runsRes.data ?? []) {
    const month = String(r.month || '')
    if (!month) continue
    if (!byMonth.has(month)) {
      byMonth.set(month, { month, income: 0, expense: 0, savings: 0, debtRepaid: 0 })
    }
    const m = byMonth.get(month)!
    m.income += Number(r.actual_income) || 0
    const transfers: TransferLine[] = Array.isArray(r.transfers) ? r.transfers : []
    for (const t of transfers) {
      const amt = Number(t.amount) || 0
      if (t.debt_name) m.debtRepaid += amt
      else if (t.registered_slot || t.fund_id) m.savings += amt
      else m.expense += amt
    }
  }

  // Active monthly wealth-building pace (debt + registered + reserve allocations)
  const phase = hhRes.data?.allocation_phase === 'phase2' ? 'phase2' : 'phase1'
  const plannedMonthlyWealthPace = Math.round(
    (itemsRes.data ?? [])
      .filter((i: any) => i.phase === 'all' || i.phase === phase)
      .filter((i: any) => i.linked_debt_name || i.linked_fund_id || i.linked_registered)
      .reduce((s: number, i: any) => s + (Number(i.monthly_amount) || 0), 0),
  )

  const monthly = [...byMonth.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({
      ...m,
      income: Math.round(m.income),
      expense: Math.round(m.expense),
      savings: Math.round(m.savings),
      debtRepaid: Math.round(m.debtRepaid),
      net: Math.round(m.income - m.expense - m.savings - m.debtRepaid),
    }))

  const categories = [...byCategory.entries()]
    .map(([name, total]) => ({ name, total: Math.round(total) }))
    .sort((a, b) => b.total - a.total)

  return NextResponse.json(
    { monthly, categories, plannedMonthlyWealthPace },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  )
}
