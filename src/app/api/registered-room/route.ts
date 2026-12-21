import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { serverToday } from '@/lib/date'
import { ALLOCATION_START_MONTH, HISTORY_CUTOVER_DATE, computeRespLifetime, type TransferLine } from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } }
const round = (n: number) => Math.round(n * 100) / 100

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

const DEFAULT_SLOTS: { owner: string; account_type: 'TFSA' | 'RRSP' | 'RESP'; autoCategory: string | null }[] = [
  { owner: 'Henriette', account_type: 'TFSA', autoCategory: 'HF Saving' },
  { owner: 'Jean', account_type: 'TFSA', autoCategory: 'JA Saving' },
  { owner: 'Noah', account_type: 'RESP', autoCategory: 'AN Saving' },
  { owner: 'Henriette', account_type: 'RRSP', autoCategory: null },
  { owner: 'Jean', account_type: 'RRSP', autoCategory: null },
]

// GET /api/registered-room?year=YYYY
export async function GET(req: NextRequest) {
  const curYear = Number(serverToday().slice(0, 4))
  const yearParam = Number(new URL(req.url).searchParams.get('year'))
  const year = yearParam >= 2020 && yearParam <= 2100 ? yearParam : curYear

  const [{ data: roomRows }, { data: holds }, txns, allRespTxns, runsRes] = await Promise.all([
    supabaseAdmin.from('registered_room').select('*').eq('year', year),
    supabaseAdmin.from('holdings').select('owner, account_type'),
    fetchAllRows<{ date: string; type: string; category: string | null; amount: number }>(
      'transactions',
      'date, type, category, amount',
      (q) => q.eq('type', 'savings').gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).lte('date', HISTORY_CUTOVER_DATE),
    ),
    fetchAllRows<{ date: string; amount: number }>(
      'transactions',
      'date, amount',
      (q) => q.eq('type', 'savings').eq('category', 'AN Saving').lte('date', HISTORY_CUTOVER_DATE),
    ),
    supabaseAdmin.from('payday_runs').select('month, status, transfers')
      .in('status', ['draft', 'funded'])
      .gte('month', ALLOCATION_START_MONTH)
      .then((r) => r, () => ({ data: [] as any[] })),
  ])

  const ytdByCat = new Map<string, number>()
  for (const t of txns) {
    if (!t.category) continue
    ytdByCat.set(t.category, (ytdByCat.get(t.category) || 0) + (Number(t.amount) || 0))
  }

  const ytdByRegSlot = new Map<string, number>()
  let allocLifetimeResp = 0
  for (const r of runsRes.data ?? []) {
    const transfers: TransferLine[] = Array.isArray(r.transfers) ? r.transfers : []
    const inYear = String(r.month || '').slice(0, 4) === String(year)
    for (const t of transfers) {
      if (t.completed === false) continue
      if (!t.registered_slot) continue
      const amt = Number(t.amount) || 0
      if (amt <= 0) continue
      if (inYear) {
        ytdByRegSlot.set(t.registered_slot, (ytdByRegSlot.get(t.registered_slot) || 0) + amt)
      }
      if (t.registered_slot === 'Noah:RESP') allocLifetimeResp += amt
    }
  }
  const lifetimeRespContributed = round(
    (allRespTxns ?? []).reduce((s, t) => s + (Number(t.amount) || 0), 0) + allocLifetimeResp,
  )

  const groupTfsaOwners = new Set<string>()
  for (const h of holds ?? []) {
    if (String(h.account_type || '').toLowerCase().includes('group tfsa')) {
      groupTfsaOwners.add(h.owner as string)
    }
  }

  const byKey = new Map<string, any>()
  for (const r of roomRows ?? []) {
    byKey.set(`${r.owner}:${r.account_type}`, r)
  }

  const slots = DEFAULT_SLOTS.map((s) => {
    const saved = byKey.get(`${s.owner}:${s.account_type}`)
    const slotKey = `${s.owner}:${s.account_type}`
    const fromTx = year <= 2026 && s.autoCategory ? round(ytdByCat.get(s.autoCategory) || 0) : 0
    const fromAlloc = round(ytdByRegSlot.get(slotKey) || 0)
    const autoContributed = round(fromTx + fromAlloc)
    const manualContributed = saved?.manual_contributed != null ? Number(saved.manual_contributed) : null
    const contributed = manualContributed != null ? round(manualContributed) : autoContributed
    const availableRoom = Number(saved?.available_room) || 0
    const remaining = round(availableRoom - contributed)
    const pct = availableRoom > 0 ? round((contributed / availableRoom) * 100) : 0

    let cesg: { target: number; maxGrant: number; estimatedGrant: number; toMaxGrant: number } | null = null
    let lifetime = null
    if (s.account_type === 'RESP') {
      const target = availableRoom >= 5000 ? 5000 : 2500
      const maxGrant = round(target * 0.2)
      const estimatedGrant = round(Math.min(maxGrant, contributed * 0.2))
      const toMaxGrant = Math.max(0, round(target - contributed))
      cesg = { target, maxGrant, estimatedGrant, toMaxGrant }
      lifetime = computeRespLifetime({
        lifetimeContributed: lifetimeRespContributed,
        currentYear: Math.max(curYear, 2026),
        startYear: 2024,
        monthlyContribution: 334.67,
      })
    }

    return {
      owner: s.owner,
      account_type: s.account_type,
      autoCategory: s.autoCategory,
      autoContributed,
      manualContributed,
      contributed,
      available_room: round(availableRoom),
      remaining,
      pct,
      hasGroupTfsa: s.account_type === 'TFSA' && groupTfsaOwners.has(s.owner),
      cesg,
      lifetime,
      notes: (saved?.notes as string) || null,
    }
  })

  return NextResponse.json({ year, currentYear: curYear, slots }, noStore)
}

// PUT /api/registered-room — upsert a room entry
export async function PUT(req: NextRequest) {
  const b = await req.json().catch(() => ({}))
  const year = Number(b.year)
  const owner = String(b.owner || '').trim()
  const accountType = String(b.account_type || '').trim()
  if (!(year >= 2020 && year <= 2100) || !owner || !['TFSA', 'RRSP', 'RESP'].includes(accountType)) {
    return NextResponse.json({ error: 'Valid year, owner, and account_type required' }, { status: 400 })
  }
  const hh = await household()
  if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })

  const manualRaw = b.manual_contributed
  const manualContributed =
    manualRaw === '' || manualRaw === null || manualRaw === undefined
      ? null
      : (isNaN(Number(manualRaw)) ? null : Math.max(0, Number(manualRaw)))

  const { error } = await supabaseAdmin.from('registered_room').upsert(
    {
      household_id: hh,
      year,
      owner,
      account_type: accountType,
      available_room: Math.max(0, Number(b.available_room) || 0),
      manual_contributed: manualContributed,
      notes: b.notes ? String(b.notes).trim() : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'household_id,year,owner,account_type' },
  )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
