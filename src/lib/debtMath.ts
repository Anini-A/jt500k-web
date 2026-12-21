import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { ALLOCATION_START_MONTH, normKey, round2, type TransferLine } from '@/lib/allocations'

export interface UnifiedDebtPayment {
  id: string
  date: string
  amount: number
  type: string
  description: string | null
  source: 'transaction' | 'allocation'
  run_id?: string
}

export interface UnifiedDebtRow {
  id: string
  name: string
  amount: number
  paid: number
  remaining: number
  payments: number
  lastPayment: string | null
  history: UnifiedDebtPayment[]
}

/**
 * Load all debts with repayment totals spanning:
 *   - Historical & manual debt repayment transactions (category = 'Debt Repayment')
 *   - Completed transfers from allocation-first payday runs (status in ['draft', 'funded'], completed !== false)
 */
export async function loadUnifiedDebts(): Promise<UnifiedDebtRow[]> {
  const [{ data: debts, error }, txPays, runsRes] = await Promise.all([
    supabaseAdmin.from('debts').select('*').order('created_at'),
    fetchAllRows<any>('transactions', 'id, description, amount, date, type', (q) =>
      q.eq('category', 'Debt Repayment')),
    supabaseAdmin.from('payday_runs').select('id, month, pay_date, status, transfers')
      .in('status', ['draft', 'funded'])
      .gte('month', ALLOCATION_START_MONTH)
      .then((r) => r, () => ({ data: [] as any[] })),
  ])
  if (error) throw new Error(error.message)

  const byDesc = new Map<string, { paid: number; count: number; last: string; items: UnifiedDebtPayment[] }>()
  const push = (desc: string | null, item: UnifiedDebtPayment) => {
    const k = normKey(desc)
    const cur = byDesc.get(k) || { paid: 0, count: 0, last: '', items: [] }
    cur.paid += item.amount
    cur.count += 1
    if (item.date > cur.last) cur.last = item.date
    cur.items.push(item)
    byDesc.set(k, cur)
  }

  for (const p of txPays ?? []) {
    push(p.description, {
      id: p.id as string,
      date: p.date as string,
      amount: round2(Number(p.amount) || 0),
      type: (p.type as string) || 'expense',
      description: (p.description as string) ?? null,
      source: 'transaction',
    })
  }

  for (const run of runsRes.data ?? []) {
    const transfers: TransferLine[] = Array.isArray(run.transfers) ? run.transfers : []
    for (let idx = 0; idx < transfers.length; idx++) {
      const t = transfers[idx]
      if (t.completed === false) continue
      const amt = round2(Number(t.amount) || 0)
      if (!t.debt_name || amt <= 0) continue
      push(t.debt_name, {
        id: `alloc-${run.id}-${idx}`,
        date: String(run.pay_date),
        amount: amt,
        type: 'expense',
        description: `Payday allocation (${run.month})`,
        source: 'allocation',
        run_id: run.id as string,
      })
    }
  }

  return (debts ?? []).map((d) => {
    const m = byDesc.get(normKey(d.name)) || { paid: 0, count: 0, last: '', items: [] }
    return {
      id: d.id as string,
      name: d.name as string,
      amount: round2(Number(d.amount)),
      paid: round2(m.paid),
      remaining: Math.max(0, round2(Number(d.amount) - m.paid)),
      payments: m.count,
      lastPayment: m.last || null,
      history: m.items.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    }
  })
}
