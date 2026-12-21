import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { ALLOCATION_START_MONTH, round2, type TransferLine } from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

// Returns all historical/manual transactions PLUS projected entries from completed
// 2027+ payday_runs (source: 'allocation') so History stays complete with zero DB duplication.
export async function GET() {
  const pageSize = 1000
  let from = 0
  const all: any[] = []

  // paginate to be safe if data grows beyond 1000 rows
  for (;;) {
    const { data, error } = await supabaseAdmin
      .from('transactions')
      .select('id, date, type, category, description, amount')
      .order('date', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    for (const row of data ?? []) {
      all.push({ ...row, source: 'transaction' })
    }
    if (!data || data.length < pageSize) break
    from += pageSize
  }

  // Project saved 2027+ payday runs as read-only ledger entries (never duplicated in public.transactions)
  const [runsRes, streamsRes] = await Promise.all([
    supabaseAdmin
      .from('payday_runs')
      .select('id, month, cycle_key, stream_key, pay_date, actual_income, status, transfers')
      .in('status', ['draft', 'funded'])
      .gte('month', ALLOCATION_START_MONTH)
      .order('pay_date', { ascending: true })
      .then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin
      .from('allocation_streams')
      .select('key, name')
      .then((r) => r, () => ({ data: [] as any[] })),
  ])

  const streamNames = new Map<string, string>(
    (streamsRes.data ?? []).map((s: any) => [String(s.key), String(s.name)]),
  )

  for (const run of runsRes.data ?? []) {
    const transfers: TransferLine[] = Array.isArray(run.transfers) ? run.transfers : []
    const completed = transfers.filter((t) => t.completed !== false && (Number(t.amount) || 0) > 0)
    const fundedIncome = run.status === 'funded'
      ? round2(Number(run.actual_income) || 0)
      : round2(completed.reduce((s, t) => s + (Number(t.amount) || 0), 0))

    if (fundedIncome > 0) {
      const sName = streamNames.get(String(run.stream_key)) || 'Payday Deposit'
      all.push({
        id: `alloc-inc-${run.id}`,
        date: String(run.pay_date),
        type: 'income',
        category: run.stream_key === 'ccb' ? 'CCB' : 'Salary',
        description: `${sName} (${run.month})`,
        amount: fundedIncome,
        source: 'allocation',
        run_month: String(run.month),
      })
    }

    transfers.forEach((t, idx) => {
      if (t.completed === false) return
      const amt = round2(Number(t.amount) || 0)
      if (amt <= 0) return
      const isSavings = t.category !== 'Debt Repayment' && (
        !!t.registered_slot
        || !!t.fund_id
        || /saving|emergency|resp|tfsa|hisa/i.test(`${t.category || ''} ${t.bucket || ''}`)
      )
      const desc = t.bucket && t.bucket !== t.name ? `${t.name} · ${t.bucket}` : t.name
      all.push({
        id: `alloc-${run.id}-${idx}`,
        date: String(run.pay_date),
        type: isSavings ? 'savings' : 'expense',
        category: t.category || t.bucket || 'Allocation',
        description: desc,
        amount: amt,
        source: 'allocation',
        run_month: String(run.month),
      })
    })
  }

  return NextResponse.json(all, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
}
