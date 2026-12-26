import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { loadUnifiedDebts } from '@/lib/debtMath'
import { normKey, round2 } from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } }

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

// GET /api/debts — debts with unified repayment progress (<= 2026 txns + >= 2027 allocations)
export async function GET() {
  try {
    const rows = await loadUnifiedDebts()
    return NextResponse.json(rows, noStore)
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Failed to load debts' }, { status: 500 })
  }
}

// POST /api/debts  { name, amount }
export async function POST(req: NextRequest) {
  const { name, amount } = await req.json().catch(() => ({}))
  if (!name?.trim() || amount == null || isNaN(Number(amount)) || Number(amount) <= 0) {
    return NextResponse.json({ error: 'name and a positive amount are required' }, { status: 400 })
  }
  const hh = await household()
  if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })

  const { error } = await supabaseAdmin.from('debts')
    .insert({ household_id: hh, name: name.trim(), amount: Number(amount) })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true }, { status: 201 })
}

// PATCH /api/debts  { id, name?, amount?, reconcile_remaining? }
export async function PATCH(req: NextRequest) {
  const { id, name, amount, reconcile_remaining } = await req.json().catch(() => ({}))
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })

  const { data: existing } = await supabaseAdmin.from('debts').select('id, name, amount').eq('id', id).maybeSingle()
  if (!existing) return NextResponse.json({ error: 'Debt not found' }, { status: 404 })

  const patch: Record<string, unknown> = {}
  if (name?.trim()) patch.name = name.trim()
  if (amount != null && !isNaN(Number(amount)) && Number(amount) > 0) patch.amount = Number(amount)

  // Reconcile actual balance (e.g. Wealthsimple Margin monthly interest drift) without losing history
  if (reconcile_remaining != null && !isNaN(Number(reconcile_remaining)) && Number(reconcile_remaining) >= 0) {
    const unified = await loadUnifiedDebts()
    const row = unified.find((d) => d.id === id)
    const paid = row ? row.paid : 0
    // amount = paid + what's still owed, so remaining lands exactly on the target.
    // No 0.01 floor: reconciling to $0 must close the debt even with no logged payments.
    patch.amount = Math.max(0, round2(paid + Number(reconcile_remaining)))
  }

  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { error } = await supabaseAdmin.from('debts').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Cascade rename across transactions, legacy budgets/bills, and 2027 allocations
  if (typeof patch.name === 'string' && patch.name !== existing.name) {
    const newName = patch.name
    const oldNorm = normKey(existing.name)
    const pays = await fetchAllRows<{ id: string; description: string | null }>(
      'transactions',
      'id, description',
      (q) => q.eq('category', 'Debt Repayment'),
    )
    const ids = pays.filter((p) => normKey(p.description) === oldNorm).map((p) => p.id)
    for (let i = 0; i < ids.length; i += 200) {
      await supabaseAdmin.from('transactions').update({ description: newName }).in('id', ids.slice(i, i + 200))
    }
    await Promise.all([
      supabaseAdmin.from('budgets').update({ debt_name: newName }).eq('debt_name', existing.name),
      supabaseAdmin.from('bills').update({ debt_name: newName }).eq('debt_name', existing.name),
      supabaseAdmin.from('allocation_plan_items').update({ linked_debt_name: newName }).eq('linked_debt_name', existing.name),
    ])
    // Also rename matching transfer rows inside payday_runs JSONB
    const { data: runs } = await supabaseAdmin.from('payday_runs').select('id, transfers')
    for (const r of runs ?? []) {
      if (!Array.isArray(r.transfers)) continue
      let changed = false
      const updated = r.transfers.map((t: any) => {
        if (t?.debt_name && normKey(t.debt_name) === oldNorm) {
          changed = true
          return { ...t, debt_name: newName, name: t.name === existing.name ? newName : t.name }
        }
        return t
      })
      if (changed) {
        await supabaseAdmin.from('payday_runs').update({ transfers: updated }).eq('id', r.id)
      }
    }
  }
  return NextResponse.json({ ok: true })
}

// DELETE /api/debts?id=uuid
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const id = searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })

  const { error } = await supabaseAdmin.from('debts').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
