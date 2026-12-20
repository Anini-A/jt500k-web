import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { serverMonth } from '@/lib/date'
import { HISTORY_CUTOVER_DATE } from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } }
const round = (n: number) => Math.round(n * 100) / 100

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

// GET /api/sinking-funds — funds with computed saved/spent/balance since since_date
export async function GET() {
  const { data: funds, error } = await supabaseAdmin
    .from('sinking_funds')
    .select('*')
    .order('created_at', { ascending: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const [txns, entriesRes] = await Promise.all([
    fetchAllRows<{ date: string; type: string; category: string | null; amount: number }>(
      'transactions',
      'date, type, category, amount',
      (q) => q.lte('date', HISTORY_CUTOVER_DATE),
    ),
    supabaseAdmin
      .from('reserve_entries')
      .select('id, fund_id, entry_date, kind, amount, note, payday_run_id, created_at')
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .then((r) => r, () => ({ data: [] as any[] })),
  ])
  const entriesByFund = new Map<string, any[]>()
  for (const e of entriesRes.data ?? []) {
    const arr = entriesByFund.get(e.fund_id) || []
    arr.push(e)
    entriesByFund.set(e.fund_id, arr)
  }
  const curMonth = serverMonth()

  const rows = (funds ?? []).map((f: any) => {
    const since = String(f.since_date || '2026-01-01')
    const start = Number(f.starting_balance) || 0
    const target = Number(f.target_amount) || 0
    let saved = 0
    let spent = 0
    let savedThisMonth = 0
    let spentThisMonth = 0

    // Legacy category-linked movements (<= 2026-12-31)
    if (f.save_category || f.spend_category) {
      for (const t of txns) {
        if (t.date < since) continue
        const amt = Number(t.amount) || 0
        const inMonth = t.date.slice(0, 7) === curMonth
        if (f.save_category && t.type === 'savings' && t.category === f.save_category) {
          saved += amt
          if (inMonth) savedThisMonth += amt
        }
        if (f.spend_category && t.type === 'expense' && t.category === f.spend_category) {
          spent += amt
          if (inMonth) spentThisMonth += amt
        }
      }
    }

    // Allocation-first reserve entries (2027+ payday deposits & manual draws)
    const fundEntries = entriesByFund.get(f.id) || []
    for (const e of fundEntries) {
      const amt = Number(e.amount) || 0
      const inMonth = String(e.entry_date || '').slice(0, 7) === curMonth
      if (e.kind === 'spend') {
        spent += amt
        if (inMonth) spentThisMonth += amt
      } else {
        saved += amt
        if (inMonth) savedThisMonth += amt
      }
    }

    return {
      id: f.id as string,
      name: f.name as string,
      target_amount: round(target),
      starting_balance: round(start),
      save_category: (f.save_category as string) || null,
      spend_category: (f.spend_category as string) || null,
      since_date: since,
      saved: round(saved),
      spent: round(spent),
      savedThisMonth: round(savedThisMonth),
      spentThisMonth: round(spentThisMonth),
      balance: round(start + saved - spent),
      entries: fundEntries.slice(0, 20).map((e) => ({
        id: e.id as string,
        entry_date: e.entry_date as string,
        kind: e.kind as 'add' | 'spend',
        amount: round(Number(e.amount) || 0),
        note: (e.note as string) || null,
        from_payday: !!e.payday_run_id,
      })),
    }
  })

  return NextResponse.json({
    funds: rows,
    totalBalance: round(rows.reduce((s, r) => s + r.balance, 0)),
    month: curMonth,
  }, noStore)
}

// POST /api/sinking-funds — create a sinking fund
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}))
  const name = String(b.name || '').trim()
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 })
  const hh = await household()
  if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })

  const { data, error } = await supabaseAdmin
    .from('sinking_funds')
    .insert({
      household_id: hh,
      name,
      target_amount: Math.max(0, Number(b.target_amount) || 0),
      starting_balance: Number(b.starting_balance) || 0,
      save_category: b.save_category || null,
      spend_category: b.spend_category || null,
      since_date: /^\d{4}-\d{2}-\d{2}$/.test(String(b.since_date)) ? b.since_date : '2026-01-01',
    })
    .select('id')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}

// PATCH /api/sinking-funds — update fields by id
export async function PATCH(req: NextRequest) {
  const b = await req.json().catch(() => ({}))
  if (!b.id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const patch: Record<string, unknown> = {}
  if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim()
  if (b.target_amount != null && !isNaN(Number(b.target_amount))) patch.target_amount = Math.max(0, Number(b.target_amount))
  if (b.starting_balance != null && !isNaN(Number(b.starting_balance))) patch.starting_balance = Number(b.starting_balance)
  if (b.save_category !== undefined) patch.save_category = b.save_category || null
  if (b.spend_category !== undefined) patch.spend_category = b.spend_category || null
  if (typeof b.since_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.since_date)) patch.since_date = b.since_date
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { error } = await supabaseAdmin.from('sinking_funds').update(patch).eq('id', b.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// DELETE /api/sinking-funds?id=uuid
export async function DELETE(req: NextRequest) {
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { error } = await supabaseAdmin.from('sinking_funds').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
