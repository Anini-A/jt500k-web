import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { serverToday, ymd } from '@/lib/date'
import { loadUnifiedDebts } from '@/lib/debtMath'
import {
  ALLOCATION_START_MONTH,
  addMonthsYM,
  generateMonthCycles,
  pickUpNextCycle,
  type AllocationStream,
} from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const fmtDay = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

// kind: 'action' = persists until the underlying condition clears; not dismissible.
//       'info' = purely informational; always dismissible.
interface Notif {
  id: string
  icon: string
  title: string
  detail: string
  severity: 'info' | 'warn'
  kind: 'action' | 'info'
  dismissible: boolean
}

// GET /api/notifications — allocation-era payday alerts, milestones, estate to-dos & holdings refresh nudges.
export async function GET() {
  const [{ data: prof }, dismRes, unifiedDebts, streamsRes, runsRes, hhRes, holdsRes] = await Promise.all([
    supabaseAdmin.from('household_profile').select('data').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from('dismissed_notifs').select('notif_id').then((r) => r, () => ({ data: null })),
    loadUnifiedDebts().catch(() => []),
    supabaseAdmin.from('allocation_streams').select('*').eq('active', true).order('sort').then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('payday_runs').select('month, cycle_key, status').eq('status', 'funded').gte('month', ALLOCATION_START_MONTH).then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('households').select('allocation_phase').order('created_at').limit(1).maybeSingle(),
    supabaseAdmin.from('holdings').select('as_of').then((r) => r, () => ({ data: [] as any[] })),
  ])

  const out: Notif[] = []
  const todayISO = serverToday()
  const curMonth = todayISO.slice(0, 7)
  const phase = hhRes?.data?.allocation_phase === 'phase2' ? 'phase2' : 'phase1'
  const streams: AllocationStream[] = (streamsRes?.data ?? []).map((s: any) => ({
    ...s,
    default_amount: Number(s.default_amount) || 0,
  }))
  const fundedKeys = new Set((runsRes?.data ?? []).map((r: any) => `${r.month}:${r.cycle_key}`))
  const now = new Date(todayISO + 'T12:00:00')

  // ---- 1) Allocation-First Payday Alerts ----
  if (streams.length) {
    const startM = curMonth < ALLOCATION_START_MONTH ? ALLOCATION_START_MONTH : curMonth
    const lookMonths = [startM, addMonthsYM(startM, 1)]
    const allCycs = lookMonths.flatMap((m) => generateMonthCycles(m, streams))
    const upNext = pickUpNextCycle(todayISO, allCycs, fundedKeys)
    if (upNext && !fundedKeys.has(`${upNext.month}:${upNext.cycle_key}`)) {
      const daysAway = Math.round(
        (Date.parse(upNext.pay_date + 'T00:00:00Z') - Date.parse(todayISO + 'T00:00:00Z')) / 86400000,
      )
      if (daysAway <= 5) {
        out.push({
          id: `payday-ready-${upNext.month}-${upNext.cycle_key}`,
          icon: '💸',
          severity: daysAway <= 0 ? 'warn' : 'info',
          kind: 'action',
          dismissible: false,
          title:
            daysAway <= 0
              ? `Payday ready: ${upNext.short_label}`
              : `Upcoming payday: ${upNext.short_label} (${fmtDay(upNext.pay_date)})`,
          detail: `${upNext.label} — enter actual pay in Allocate to get your exact transfer split.`,
        })
      }
    }
    for (const m of lookMonths) {
      const bonus = generateMonthCycles(m, streams).find((c) => c.is_bonus_paycheque)
      if (bonus) {
        out.push({
          id: `bonus-pay-${m}`,
          icon: '✨',
          severity: 'info',
          kind: 'info',
          dismissible: true,
          title: `3-Paycheque bonus month: ${fmtDay(bonus.pay_date)}`,
          detail: `${bonus.owner} has an extra ~${money(bonus.default_amount)} paycheque in ${m} — 100% accelerates your goal.`,
        })
      }
    }
    const totalDebtLeft = unifiedDebts.reduce((s, d) => s + d.remaining, 0)
    if (totalDebtLeft <= 0.009 && phase === 'phase1') {
      out.push({
        id: 'phase2-milestone-ready',
        icon: '🎉',
        severity: 'info',
        kind: 'action',
        dismissible: false,
        title: 'Debt-free! Ready to switch HF Pay',
        detail: 'All non-mortgage debt is $0. Open Edit Plan on Allocate to switch HF Pay to TFSAs & Savings.',
      })
    }
  }

  // ---- 2) Household to-dos (open estate/insurance items from the profile) ----
  const todoRe = /pending|none yet|not (yet|done|set up|submitted|completed)|to (do|submit|update|complete|sign)|missing|no will|no poa|⚠️/i
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  for (const sec of prof?.data?.sections || []) {
    if (!['estate', 'insurance'].includes(sec.id)) continue
    for (const it of sec.items || []) {
      if (/^https?:\/\//i.test(String(it.value || ''))) continue
      const open = it.status !== undefined ? it.status !== 'done' : todoRe.test(String(it.value || ''))
      if (open) {
        out.push({
          id: `todo-${sec.id}-${slug(it.label)}`,
          icon: '📌',
          severity: 'info',
          kind: 'action',
          dismissible: false,
          title: `To-do: ${it.label}`,
          detail: it.value,
        })
      }
    }
  }

  // ---- 3) Bi-monthly nudge: remind to upload holdings on each 2-month boundary ----
  const holds = holdsRes?.data || []
  if (holds.length) {
    const latest = holds.reduce((mx: string, h: any) => (h.as_of && h.as_of > mx ? (h.as_of as string) : mx), '')
    if (latest) {
      const period = Math.floor(now.getMonth() / 2)
      const periodStart = new Date(now.getFullYear(), period * 2, 1)
      const periodStartISO = ymd(periodStart)
      if (latest < periodStartISO) {
        out.push({
          id: `holdings-refresh-${now.getFullYear()}P${period}`,
          icon: '📈',
          severity: 'info',
          kind: 'action',
          dismissible: true,
          title: 'Time to update your investments',
          detail: `Holdings were last updated ${latest}. Upload Jean's and Henriette's latest Wealthsimple CSVs in Balances to keep net worth accurate.`,
        })
      }
    }
  }

  const dismissed = new Set<string>((dismRes?.data || []).map((r: { notif_id: string }) => r.notif_id))
  const visible = out.filter((n) => !dismissed.has(n.id))
  visible.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warn' ? -1 : 1))
  return NextResponse.json({ notifications: visible }, { headers: { 'Cache-Control': 'no-store' } })
}

// POST /api/notifications — dismiss one or more items { id } or { ids: [] }
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const ids: string[] = body.ids || (body.id ? [body.id] : [])
  if (!ids.length) return NextResponse.json({ error: 'id or ids required' }, { status: 400 })
  const hh = await household()
  if (!hh) return NextResponse.json({ error: 'No household' }, { status: 400 })
  const rows = ids.map((notif_id) => ({ household_id: hh, notif_id }))
  const { error } = await supabaseAdmin.from('dismissed_notifs').upsert(rows, { onConflict: 'household_id,notif_id' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
