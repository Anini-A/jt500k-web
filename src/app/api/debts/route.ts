import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } }
const norm = (s: string | null) => (s || '').trim().toLowerCase()

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

// GET /api/debts — debts with computed repayment progress.
// A payment counts toward a debt when its category is "Debt Repayment" and
// its description matches the debt name (case/whitespace-insensitive).
export async function GET() {
  const { data: debts, error } = await supabaseAdmin
    .from('debts').select('*').order('created_at')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const payments = await fetchAllRows<any>('transactions', 'id, description, amount, date, type', (q) =>
    q.eq('category', 'Debt Repayment'))

  interface PayItem { id: string; date: string; amount: number; type: string; description: string | null }
  const byDesc = new Map<string, { paid: number; count: number; last: string; items: PayItem[] }>()
  for (const p of payments ?? []) {
    const k = norm(p.description)
    const cur = byDesc.get(k) || { paid: 0, count: 0, last: '', items: [] }
    cur.paid += Number(p.amount) || 0
    cur.count += 1
    if ((p.date as string) > cur.last) cur.last = p.date as string
    cur.items.push({ id: p.id as string, date: p.date as string, amount: Number(p.amount) || 0, type: (p.type as string) || 'expense', description: (p.description as string) ?? null })
    byDesc.set(k, cur)
  }

  return NextResponse.json((debts ?? []).map((d) => {
    const m = byDesc.get(norm(d.name)) || { paid: 0, count: 0, last: '', items: [] }
    return {
      id: d.id,
      name: d.name,
      amount: Number(d.amount),
      paid: Math.round(m.paid * 100) / 100,
      remaining: Math.max(0, Math.round((Number(d.amount) - m.paid) * 100) / 100),
      payments: m.count,
      lastPayment: m.last || null,
      // newest-first payment history (dates + amounts) for the expandable row
      history: m.items.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    }
  }), noStore)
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

// PATCH /api/debts  { id, name?, amount? }
export async function PATCH(req: NextRequest) {
  const { id, name, amount } = await req.json().catch(() => ({}))
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })

  const patch: Record<string, unknown> = {}
  if (name?.trim()) patch.name = name.trim()
  if (amount != null && !isNaN(Number(amount)) && Number(amount) > 0) patch.amount = Number(amount)
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { data: existing } = await supabaseAdmin.from('debts').select('id, name').eq('id', id).maybeSingle()
  if (!existing) return NextResponse.json({ error: 'Debt not found' }, { status: 404 })

  const { error } = await supabaseAdmin.from('debts').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Cascade rename so past repayments and linked plan/bill rows stay attached.
  if (typeof patch.name === 'string' && patch.name !== existing.name) {
    const newName = patch.name
    const oldNorm = norm(existing.name)
    const pays = await fetchAllRows<{ id: string; description: string | null }>(
      'transactions',
      'id, description',
      (q) => q.eq('category', 'Debt Repayment'),
    )
    const ids = pays.filter((p) => norm(p.description) === oldNorm).map((p) => p.id)
    for (let i = 0; i < ids.length; i += 200) {
      await supabaseAdmin.from('transactions').update({ description: newName }).in('id', ids.slice(i, i + 200))
    }
    await supabaseAdmin.from('budgets').update({ debt_name: newName }).eq('debt_name', existing.name)
    await supabaseAdmin.from('bills').update({ debt_name: newName }).eq('debt_name', existing.name)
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
