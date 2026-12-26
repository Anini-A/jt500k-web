import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { serverToday, ymd } from '@/lib/date'
import { loadUnifiedDebts } from '@/lib/debtMath'
import {
  ALLOCATION_START_MONTH,
  HISTORY_CUTOVER_DATE,
  addMonthsYM,
  computeMonthProposals,
  computeRespLifetime,
  generateMonthCycles,
  monthLongLabel,
  monthShortLabel,
  pickUpNextCycle,
  projectDebtPayoff,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type PaydayRunRecord,
  type TransferLine,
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
const cleanDebt = (name: string) => name.replace(/^JH Margin - /i, '').replace(/^HF RBC Loan - /i, 'RBC Loan · ')

async function household() {
  const { data } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  return data?.id as string | undefined
}

interface Notif {
  id: string
  icon: string
  title: string
  detail: string
  severity: 'info' | 'warn'
  kind: 'action' | 'info'
  dismissible: boolean
}

// GET /api/notifications — powered directly by the 2027 Unified Allocation Engine.
//   Needs action ('action'): partial drafts, imminent paydays, debt-free phase switch, RESP dial-back, CSV refresh.
//   Good to know ('info'): next payday preview, debt-free trajectory, 3-paycheque bonus months, RESP lifetime cap.
export async function GET() {
  const [dismRes, unifiedDebts, streamsRes, itemsRes, runsRes, hhRes, holdsRes, respTx] = await Promise.all([
    supabaseAdmin.from('dismissed_notifs').select('notif_id').then((r) => r, () => ({ data: null })),
    loadUnifiedDebts().catch(() => []),
    supabaseAdmin.from('allocation_streams').select('*').eq('active', true).order('sort').then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('allocation_plan_items').select('*').eq('active', true).order('sort').then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('payday_runs').select('*').in('status', ['draft', 'funded']).gte('month', ALLOCATION_START_MONTH).order('pay_date').then((r) => r, () => ({ data: [] as any[] })),
    supabaseAdmin.from('households').select('allocation_phase').order('created_at').limit(1).maybeSingle(),
    supabaseAdmin.from('holdings').select('as_of').then((r) => r, () => ({ data: [] as any[] })),
    fetchAllRows<{ amount: number; date: string }>(
      'transactions',
      'amount, date',
      (q) => q.eq('category', 'AN Saving').eq('type', 'savings').lte('date', HISTORY_CUTOVER_DATE),
    ).catch(() => []),
  ])

  const out: Notif[] = []
  const todayISO = serverToday()
  const curMonth = todayISO.slice(0, 7)
  const startM = curMonth < ALLOCATION_START_MONTH ? ALLOCATION_START_MONTH : curMonth
  const phase: AllocationPhase = hhRes?.data?.allocation_phase === 'phase2' ? 'phase2' : 'phase1'
  const now = new Date(todayISO + 'T12:00:00')

  const streams: AllocationStream[] = (streamsRes?.data ?? []).map((s: any) => ({
    id: s.id,
    key: s.key,
    name: s.name,
    owner: s.owner,
    cadence: s.cadence,
    default_amount: Number(s.default_amount) || 0,
    anchor_date: s.anchor_date || null,
    monthly_day: s.monthly_day != null ? Number(s.monthly_day) : null,
    role: s.role,
    sort: Number(s.sort) || 0,
    active: s.active !== false,
  }))

  const planItems: AllocationPlanItem[] = (itemsRes?.data ?? []).map((p: any) => ({
    id: p.id,
    phase: p.phase || 'all',
    stream_key: p.stream_key || 'household',
    name: p.name,
    category: p.category,
    bucket: p.bucket,
    monthly_amount: Number(p.monthly_amount) || 0,
    due_day: p.due_day != null ? Number(p.due_day) : null,
    split_rule: p.split_rule || 'auto',
    cycle_1_amount: p.cycle_1_amount != null ? Number(p.cycle_1_amount) : null,
    linked_debt_name: p.linked_debt_name || null,
    linked_fund_id: p.linked_fund_id || null,
    linked_registered: p.linked_registered || null,
    sort: Number(p.sort) || 0,
    active: p.active !== false,
    notes: p.notes || null,
  }))

  const allRuns: PaydayRunRecord[] = (runsRes?.data ?? []).map((r: any) => ({
    id: r.id,
    month: r.month,
    cycle_key: r.cycle_key,
    stream_key: r.stream_key,
    pay_date: r.pay_date,
    actual_income: Number(r.actual_income) || 0,
    status: r.status || 'funded',
    transfers: Array.isArray(r.transfers) ? r.transfers : [],
    notes: r.notes || null,
    confirmed_at: r.confirmed_at,
  }))

  const fundedKeys = new Set(allRuns.filter((r) => r.status === 'funded').map((r) => `${r.month}:${r.cycle_key}`))
  const runsByKey = new Map(allRuns.map((r) => [`${r.month}:${r.cycle_key}`, r]))
  const activeDebts = unifiedDebts
    .map((d) => ({ name: d.name, remaining: d.remaining }))
    .filter((d) => d.remaining > 0.009)
  const totalDebtLeft = activeDebts.reduce((s, d) => s + d.remaining, 0)

  // ---- Needs action: 1) Any unfinished partial payday draft ----
  for (const r of allRuns.filter((x) => x.status === 'draft')) {
    const doneCount = r.transfers.filter((t) => t.completed !== false).length
    const totalCount = r.transfers.length
    out.push({
      id: `draft-run-${r.month}-${r.cycle_key}`,
      icon: '◐',
      severity: 'warn',
      kind: 'action',
      dismissible: false,
      title: `Finish partial payday (${monthShortLabel(r.month)} ${r.month.slice(0, 4)})`,
      detail: `${doneCount} of ${totalCount} transfers recorded for ${fmtDay(r.pay_date)}. Open Allocate to check off the rest or close this payday.`,
    })
  }

  // ---- Allocation engine computations ----
  if (streams.length) {
    const lookMonths = [startM, addMonthsYM(startM, 1)]
    const allCycs = lookMonths.flatMap((m) => generateMonthCycles(m, streams))
    const upNext = pickUpNextCycle(todayISO, allCycs, fundedKeys)
    const proj = projectDebtPayoff({ startMonth: startM, streams, planItems, debts: activeDebts, fundedRuns: allRuns })

    let upNextProposal = null
    if (upNext) {
      const mCycs = generateMonthCycles(upNext.month, streams)
      const fundedRunsByCycleKey: Record<string, PaydayRunRecord | null> = {}
      for (const c of mCycs) fundedRunsByCycleKey[c.cycle_key] = runsByKey.get(`${upNext.month}:${c.cycle_key}`) ?? null
      const propMap = computeMonthProposals({
        month: upNext.month,
        cycles: mCycs,
        fundedRunsByCycleKey,
        planItems,
        phase,
        debts: activeDebts,
      })
      upNextProposal = propMap[upNext.cycle_key] ?? null
    }

    // 2) Up Next payday alert (action if <= 3 days away; preview in Good to know if further out)
    if (upNext && !fundedKeys.has(`${upNext.month}:${upNext.cycle_key}`)) {
      const daysAway = Math.round(
        (Date.parse(upNext.pay_date + 'T00:00:00Z') - Date.parse(todayISO + 'T00:00:00Z')) / 86400000,
      )
      const topBuckets = upNextProposal
        ? upNextProposal.buckets.filter((b) => b.amount > 0).slice(0, 4).map((b) => `${b.bucket} ${money(b.amount)}`).join(' · ')
        : ''
      const wipedNames = upNextProposal
        ? upNextProposal.transfers.filter((t) => t.wipes_out_debt && t.debt_name).map((t) => cleanDebt(t.debt_name!))
        : []

      if (daysAway <= 3) {
        out.push({
          id: `payday-ready-${upNext.month}-${upNext.cycle_key}`,
          icon: '💸',
          severity: daysAway <= 0 ? 'warn' : 'info',
          kind: 'action',
          dismissible: daysAway > 0,
          title: daysAway <= 0
            ? `Allocate ${upNext.short_label}`
            : `Payday in ${daysAway}d: ${upNext.short_label} (${fmtDay(upNext.pay_date)})`,
          detail: topBuckets
            ? `Default ${money(upNext.default_amount)} → ${topBuckets}. Open Allocate to confirm.`
            : `${upNext.label} — enter actual pay in Allocate to get your exact transfer split.`,
        })
      } else {
        out.push({
          id: `upnext-preview-${upNext.month}-${upNext.cycle_key}`,
          icon: '📅',
          severity: 'info',
          kind: 'info',
          dismissible: true,
          title: `Up next: ${upNext.short_label}`,
          detail: `${money(upNext.default_amount)} planned · ${upNext.coverage_label.toLowerCase()}${wipedNames.length ? ` and wipes out ${wipedNames.join(' + ')}!` : '.'}`,
        })
      }
    }

    // 3) Debt-free milestone action / Debt trajectory insight
    if (totalDebtLeft <= 0.009 && phase === 'phase1') {
      out.push({
        id: 'phase2-milestone-ready',
        icon: '🎉',
        severity: 'info',
        kind: 'action',
        dismissible: false,
        title: 'Debt-free! Move to Stage 2 · Build wealth',
        detail: `All non-mortgage debt is $0 — unlock ${money(Math.round(proj.monthly_unlocked))}/mo for TFSAs, Travel & HISA in the 2027 Plan.`,
      })
    } else if (phase === 'phase1' && totalDebtLeft > 0.009 && proj.debt_free_month) {
      const nextDebt = proj.debts
        .filter((d) => d.starting_remaining > 0.009 && d.payoff_month)
        .sort((a, b) => (a.payoff_month! < b.payoff_month! ? -1 : 1))[0]
      out.push({
        id: `debt-eta-${curMonth}`,
        icon: '🎯',
        severity: 'info',
        kind: 'info',
        dismissible: true,
        title: `Debt-free trajectory: ${monthLongLabel(proj.debt_free_month)}`,
        detail: `${money(Math.round(totalDebtLeft))} remaining across ${activeDebts.length} debt${activeDebts.length === 1 ? '' : 's'}${nextDebt ? ` · next payoff: ${cleanDebt(nextDebt.name)} (${monthShortLabel(nextDebt.payoff_month!)})` : ''} · frees ${money(Math.round(proj.monthly_unlocked))}/mo.`,
      })
    }

    // 4) 3-paycheque bonus months (near-term or annual summary)
    let emittedBonus = false
    for (const m of lookMonths) {
      const bonus = generateMonthCycles(m, streams).find((c) => c.is_bonus_paycheque)
      if (bonus) {
        emittedBonus = true
        out.push({
          id: `bonus-pay-${m}`,
          icon: '✨',
          severity: 'info',
          kind: 'info',
          dismissible: true,
          title: `3-Paycheque bonus month: ${fmtDay(bonus.pay_date)}`,
          detail: `${bonus.owner} has an extra ~${money(bonus.default_amount)} paycheque in ${monthLongLabel(m)} — 100% accelerates your goal.`,
        })
      }
    }
    if (!emittedBonus && proj.bonus_months_in_year.length > 0) {
      const hfStream = streams.find((s) => s.role === 'goals')
      const monthNames = proj.bonus_months_in_year.map((m) => monthShortLabel(m)).join(' & ')
      const yr = proj.bonus_months_in_year[0].slice(0, 4)
      out.push({
        id: `bonus-year-${yr}`,
        icon: '✨',
        severity: 'info',
        kind: 'info',
        dismissible: true,
        title: `Bonus 3-paycheque months: ${monthNames} ${yr}`,
        detail: `${hfStream ? `Extra ~${money(hfStream.default_amount)} paycheques` : 'Extra paycheques'} go 100% straight to your active ${phase === 'phase1' ? 'debt snowball' : 'wealth surge'}.`,
      })
    }

    // 5) Noah RESP lifetime cap & dial-back check
    const respHistTotal = respTx.reduce((s, t) => s + (Number(t.amount) || 0), 0)
    const respAllocTotal = allRuns.reduce((s, r) => {
      const completed = (r.transfers || []).filter((t: TransferLine) => t.completed !== false && t.registered_slot === 'Noah:RESP')
      return s + completed.reduce((a, t) => a + (Number(t.amount) || 0), 0)
    }, 0)
    const curYearNum = Number(todayISO.slice(0, 4))
    const respLife = computeRespLifetime({
      lifetimeContributed: respHistTotal + respAllocTotal,
      currentYear: Math.max(curYearNum, 2026),
      startYear: 2024,
      monthlyContribution: 334.67,
    })

    if (respLife.dial_back_year != null && curYearNum >= respLife.dial_back_year) {
      out.push({
        id: `resp-dial-back-${curYearNum}`,
        icon: '🎓',
        severity: 'warn',
        kind: 'action',
        dismissible: true,
        title: 'Dial Noah RESP back to $208.33/mo',
        detail: 'Keeps lifetime contributions under $50K while capturing every future $500/yr CESG grant.',
      })
    } else {
      out.push({
        id: `resp-cap-${startM.slice(0, 4)}`,
        icon: '🎓',
        severity: 'info',
        kind: 'info',
        dismissible: true,
        title: `Noah RESP: ${Math.round(respLife.pct_of_lifetime)}% of $50K lifetime cap`,
        detail: `${money(Math.round(respLife.lifetime_contributed))} contributed so far${respLife.dial_back_year ? ` · full CCB safe until ${respLife.dial_back_year} dial-back` : ''}.`,
      })
    }
  }

  // ---- Bi-monthly Wealthsimple CSV refresh nudge ----
  const holds = holdsRes?.data || []
  if (holds.length) {
    const latest = holds.reduce((mx: string, h: any) => (h.as_of && h.as_of > mx ? (h.as_of as string) : mx), '')
    if (latest) {
      const period = Math.floor(now.getMonth() / 2)
      const periodStartISO = ymd(new Date(now.getFullYear(), period * 2, 1))
      if (latest < periodStartISO) {
        out.push({
          id: `holdings-refresh-${now.getFullYear()}P${period}`,
          icon: '📈',
          severity: 'info',
          kind: 'action',
          dismissible: true,
          title: 'Update Wealthsimple holdings',
          detail: `Last CSV was ${latest}. Upload latest CSVs in Balances → Investments & Assets.`,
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
