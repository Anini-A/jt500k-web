import { checkEngine } from '@/lib/engineCheck'
import { buildLookAhead, comparePlanToActual, suggestMoves, type SpendTx } from '@/lib/foresight'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { serverMonth, serverToday } from '@/lib/date'
import { loadUnifiedDebts } from '@/lib/debtMath'
import {
  ALLOCATION_START_MONTH,
  HISTORY_CUTOVER_DATE,
  addMonthsYM,
  computeMonthProposals,
  generateMonthCycles,
  pickActiveAllocationMonth,
  pickUpNextCycle,
  projectDebtPayoff,
  round2,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type PaydayRunRecord,
  type TransferLine,
} from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } }

async function getHousehold() {
  const { data } = await supabaseAdmin
    .from('households')
    .select('id, goal_amount, allocation_phase, allocation_start_month')
    .order('created_at')
    .limit(1)
    .maybeSingle()
  return data
}

function normalizeStream(s: any): AllocationStream {
  return {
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
  }
}

function normalizeItem(p: any): AllocationPlanItem {
  return {
    id: p.id,
    phase: p.phase || 'all',
    stream_key: p.stream_key || 'jean_living',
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
  }
}

function normalizeRun(r: any): PaydayRunRecord {
  return {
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
  }
}

export async function GET(req: NextRequest) {
  try {
    const hh = await getHousehold()
    if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })

    const todayISO = serverToday()
    const curMonth = serverMonth()
    const monthParam = new URL(req.url).searchParams.get('month')
    const phase: AllocationPhase = hh.allocation_phase === 'phase2' ? 'phase2' : 'phase1'

    const [streamsRes, itemsRes, runsRes, fundsRes, entriesRes, debts, tx2026] = await Promise.all([
      supabaseAdmin.from('allocation_streams').select('*').eq('household_id', hh.id).order('sort'),
      supabaseAdmin.from('allocation_plan_items').select('*').eq('household_id', hh.id).order('sort'),
      supabaseAdmin.from('payday_runs').select('*').eq('household_id', hh.id).gte('month', ALLOCATION_START_MONTH).order('pay_date'),
      supabaseAdmin.from('sinking_funds').select('*').eq('household_id', hh.id).order('created_at'),
      supabaseAdmin.from('reserve_entries').select('*').eq('household_id', hh.id).order('entry_date', { ascending: false }),
      loadUnifiedDebts(),
      fetchAllRows<{ date: string; type: string; category: string | null; amount: number }>(
        'transactions',
        'date, type, category, amount',
        (q) => q.gte('date', '2026-01-01').lte('date', HISTORY_CUTOVER_DATE),
      ),
    ])

    const streams = (streamsRes.data ?? []).map(normalizeStream)
    const planItems = (itemsRes.data ?? []).map(normalizeItem)
    const allRuns = (runsRes.data ?? []).map(normalizeRun)
    const runsByKey = new Map(allRuns.map((r) => [`${r.month}:${r.cycle_key}`, r]))
    const fundedKeys = new Set(allRuns.filter((r) => r.status === 'funded').map((r) => `${r.month}:${r.cycle_key}`))
    const defaultMonth = pickActiveAllocationMonth({
      todayMonth: curMonth,
      streams,
      fundedKeys,
      startMonth: ALLOCATION_START_MONTH,
    })
    const month = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : defaultMonth
    const year = month.slice(0, 4)

    // Build 2026 monthly category averages for quiet reality-check badges
    const catTotals2026 = new Map<string, number>()
    const catMonths2026 = new Set<string>()
    const monthlySpendByCalMonth = new Map<number, number>()
    for (const t of tx2026) {
      const mKey = t.date.slice(0, 7)
      catMonths2026.add(mKey)
      const amt = Number(t.amount) || 0
      if (t.type === 'expense' && t.category) {
        catTotals2026.set(t.category, (catTotals2026.get(t.category) || 0) + amt)
        const moNum = Number(t.date.slice(5, 7))
        if (t.category !== 'Debt Repayment') {
          monthlySpendByCalMonth.set(moNum, (monthlySpendByCalMonth.get(moNum) || 0) + amt)
        }
      }
    }
    const avgDenom = Math.max(1, catMonths2026.size)
    const benchmarksByCategory: Record<string, number> = {}
    for (const [cat, total] of catTotals2026) {
      benchmarksByCategory[cat] = Math.round(total / avgDenom)
    }

    // Reserve balances
    const entryByFund = new Map<string, number>()
    for (const e of entriesRes.data ?? []) {
      const delta = e.kind === 'spend' ? -Number(e.amount) : Number(e.amount)
      entryByFund.set(e.fund_id, (entryByFund.get(e.fund_id) || 0) + delta)
    }
    const funds = (fundsRes.data ?? []).map((f: any) => ({
      id: f.id as string,
      name: f.name as string,
      target_amount: round2(Number(f.target_amount) || 0),
      starting_balance: round2(Number(f.starting_balance) || 0),
      balance: round2((Number(f.starting_balance) || 0) + (entryByFund.get(f.id) || 0)),
    }))

    // Live remaining debts
    const debtBalances = debts
      .map((d) => ({ name: d.name, remaining: d.remaining }))
      .filter((d) => d.remaining > 0.009)

    // Unified chronological proposals across ALL regular paydays + bonus paycheques in the month
    const monthCycles = generateMonthCycles(month, streams)
    const fundedRunsByCycleKey: Record<string, PaydayRunRecord | null> = {}
    for (const c of monthCycles) {
      fundedRunsByCycleKey[c.cycle_key] = runsByKey.get(`${month}:${c.cycle_key}`) ?? null
    }
    const proposalMap = computeMonthProposals({
      month,
      cycles: monthCycles,
      fundedRunsByCycleKey,
      planItems,
      phase,
      debts: debtBalances,
    })
    const cycleViews = monthCycles.map((cycle) => ({
      cycle,
      run: fundedRunsByCycleKey[cycle.cycle_key] ?? null,
      proposal: proposalMap[cycle.cycle_key],
    }))

    // Up Next cycle across current + next month
    const nextMonth = addMonthsYM(month, 1)
    const nextMonthCycles = generateMonthCycles(nextMonth, streams)
    const candidateCycles = [...monthCycles, ...nextMonthCycles]
    const upNextCycle = pickUpNextCycle(todayISO, candidateCycles, fundedKeys)
    const upNextProposal = upNextCycle
      ? (cycleViews.find((cv) => cv.cycle.month === upNextCycle.month && cv.cycle.cycle_key === upNextCycle.cycle_key)?.proposal
        ?? (() => {
          const nmFunded: Record<string, PaydayRunRecord | null> = {}
          for (const c of nextMonthCycles) nmFunded[c.cycle_key] = runsByKey.get(`${nextMonth}:${c.cycle_key}`) ?? null
          return computeMonthProposals({
            month: nextMonth,
            cycles: nextMonthCycles,
            fundedRunsByCycleKey: nmFunded,
            planItems,
            phase,
            debts: debtBalances,
          })[upNextCycle.cycle_key]
        })())
      : null

    // 12-month completion matrix for selected year
    const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
    const yearCompletion = yearMonths.map((ym) => {
      const cycs = generateMonthCycles(ym, streams)
      const funded = cycs.filter((c) => fundedKeys.has(`${ym}:${c.cycle_key}`)).length
      const hasBonus = cycs.some((c) => c.is_bonus_paycheque)
      const monthTotalIncome = round2(allRuns.filter((r) => r.month === ym && r.status === 'funded').reduce((s, r) => s + r.actual_income, 0))
      return {
        month: ym,
        funded_count: funded,
        total_cycles: cycs.length,
        has_bonus: hasBonus,
        actual_income: monthTotalIncome,
        cycles: cycs.map((c) => ({
          cycle_key: c.cycle_key,
          short_label: c.short_label,
          role: c.role,
          funded: fundedKeys.has(`${ym}:${c.cycle_key}`),
          is_bonus: c.is_bonus_paycheque,
          pay_date: c.pay_date,
        })),
      }
    })

    // Debt payoff projection from start of active period
    const projectionStart = curMonth < ALLOCATION_START_MONTH ? ALLOCATION_START_MONTH : curMonth
    const debtProjection = projectDebtPayoff({
      startMonth: projectionStart,
      streams,
      planItems,
      debts: debtBalances,
      fundedRuns: allRuns,
    })

    // 30-day radar hints (3-paycheque months + seasonal reminders from 2026 actuals)
    const radar: { id: string; tone: 'good' | 'info' | 'warn'; title: string; detail: string }[] = []
    if (debtProjection.total_remaining <= 0.009 && phase === 'phase1') {
      radar.push({
        id: 'phase2-ready',
        tone: 'good',
        title: 'All non-mortgage debt is paid off!',
        detail: `Switch to Phase 2 to redirect $${debtProjection.monthly_unlocked.toLocaleString('en-CA')}/mo into TFSAs, Travel & Emergency HISA.`,
      })
    }
    const lookAhead = [month, addMonthsYM(month, 1)]
    for (const ym of lookAhead) {
      const bonus = generateMonthCycles(ym, streams).find((c) => c.is_bonus_paycheque)
      if (bonus) {
        radar.push({
          id: `bonus-${ym}`,
          tone: 'good',
          title: `3-Paycheque Bonus Month (${bonus.pay_date})`,
          detail: `${bonus.owner}'s extra $${bonus.default_amount.toLocaleString('en-CA')} paycheque lands ${ym === month ? 'this month' : 'next month'} — 100% accelerates your goal.`,
        })
      }
    }
    const nextMoNum = Number(addMonthsYM(month, 1).slice(5, 7))
    const avgAllMos = monthlySpendByCalMonth.size
      ? [...monthlySpendByCalMonth.values()].reduce((a, b) => a + b, 0) / monthlySpendByCalMonth.size
      : 0
    const nextMoSpend = monthlySpendByCalMonth.get(nextMoNum) || 0
    if (avgAllMos > 0 && nextMoSpend > avgAllMos * 1.15) {
      const pct = Math.round(((nextMoSpend - avgAllMos) / avgAllMos) * 100)
      const label = new Date(Date.UTC(2027, nextMoNum - 1, 15)).toLocaleDateString('en-CA', { month: 'long', timeZone: 'UTC' })
      radar.push({
        id: `seasonal-${nextMoNum}`,
        tone: 'info',
        title: `${label} runs ${pct}% higher historically`,
        detail: `In 2026, non-debt spending in ${label} was $${Math.round(nextMoSpend).toLocaleString('en-CA')} vs $${Math.round(avgAllMos).toLocaleString('en-CA')} monthly avg.`,
      })
    }

    // Monthly completed summary totals for selected month (includes completed items from partial draft runs)
    const monthSavedRuns = allRuns.filter((r) => r.month === month && (r.status === 'funded' || r.status === 'draft'))
    const monthFundedRuns = allRuns.filter((r) => r.month === month && r.status === 'funded')
    let fundedLiving = 0, fundedDebt = 0, fundedWealth = 0
    for (const r of monthSavedRuns) {
      for (const t of r.transfers) {
        if (t.completed === false) continue
        const amt = Number(t.amount) || 0
        if (t.debt_name) fundedDebt += amt
        else if (t.registered_slot || t.fund_id) fundedWealth += amt
        else fundedLiving += amt
      }
    }

    // Play the plan forward 12 months from this month and prove every rule holds.
    const check = checkEngine({ startMonth: month, months: 12, streams, planItems, debts: debtBalances, phase })
    const engineCheck = {
      ok: check.ok,
      from: month,
      to: addMonthsYM(month, 11),
      paydays: check.paydays,
      debt_free_month: check.debt_free_month,
      stage2_month: check.stage2_month,
      issues: check.issues.slice(0, 30),
      issue_count: check.issues.length,
    }

    // Foresight: the next paydays, this month against the plan, and the next sensible move.
    const prevMonth = addMonthsYM(month, -1)
    const spendTx = await fetchAllRows<SpendTx>(
      'transactions',
      'date, type, category, amount',
      (q) => q.eq('type', 'expense').gte('date', `${prevMonth}-01`).lt('date', `${addMonthsYM(month, 1)}-01`),
    ).catch(() => [] as SpendTx[])
    const ahead = buildLookAhead({ today: todayISO, startMonth: ALLOCATION_START_MONTH, streams, planItems, phase, debts: debtBalances, runs: allRuns })
    const planVsActual = comparePlanToActual({ month, today: todayISO, planItems, phase, transactions: spendTx })
    const lastPva = prevMonth >= ALLOCATION_START_MONTH
      ? comparePlanToActual({ month: prevMonth, today: todayISO, planItems, phase, transactions: spendTx })
      : null
    const moves = suggestMoves({ month, phase, debts: debtBalances, planItems, funds, ahead, pva: planVsActual, lastPva, benchmarks: benchmarksByCategory, check })

    return NextResponse.json({
      today: todayISO,
      month,
      engineCheck,
      ahead,
      planVsActual,
      moves,
      year,
      phase,
      allocation_start_month: hh.allocation_start_month || ALLOCATION_START_MONTH,
      is_pre_launch: todayISO <= HISTORY_CUTOVER_DATE,
      streams,
      planItems,
      funds,
      debts: debtBalances,
      cycles: cycleViews,
      upNext: upNextCycle && upNextProposal ? { cycle: upNextCycle, proposal: upNextProposal } : null,
      yearCompletion,
      debtProjection,
      benchmarksByCategory,
      radar,
      monthSummary: {
        funded_cycles: monthFundedRuns.length,
        total_cycles: monthCycles.length,
        funded_living: round2(fundedLiving),
        funded_debt: round2(fundedDebt),
        funded_wealth: round2(fundedWealth),
        funded_income: round2(monthFundedRuns.reduce((s, r) => s + r.actual_income, 0)),
      },
    }, noStore)
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Failed to load allocations' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const hh = await getHousehold()
    if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })
    const b = await req.json().catch(() => ({}))
    const action = String(b.action || '')

    if (action === 'confirm_cycle') {
      const month = String(b.month || '')
      const cycleKey = String(b.cycle_key || '')
      const streamKey = String(b.stream_key || '')
      const payDate = String(b.pay_date || serverToday())
      const actualIncome = round2(Number(b.actual_income) || 0)
      const status = b.status === 'draft' ? 'draft' : 'funded'
      const transfers: TransferLine[] = Array.isArray(b.transfers) ? b.transfers : []
      if (!/^\d{4}-\d{2}$/.test(month) || !cycleKey || !streamKey || actualIncome < 0) {
        return NextResponse.json({ error: 'Invalid cycle payload' }, { status: 400 })
      }
      const cleanTransfers = transfers
        .map((t) => ({
          ...t,
          amount: round2(Number(t.amount) || 0),
          completed: t.completed !== false,
        }))
        .filter((t) => t.amount > 0)

      const { data: run, error } = await supabaseAdmin
        .from('payday_runs')
        .upsert(
          {
            household_id: hh.id,
            month,
            cycle_key: cycleKey,
            stream_key: streamKey,
            pay_date: /^\d{4}-\d{2}-\d{2}$/.test(payDate) ? payDate : serverToday(),
            actual_income: actualIncome,
            status,
            transfers: cleanTransfers,
            notes: b.notes ? String(b.notes).trim() : null,
            confirmed_at: new Date().toISOString(),
          },
          { onConflict: 'household_id,month,cycle_key' },
        )
        .select('*')
        .single()
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })

      // Replace linked reserve_entries cleanly — only completed transfers credit Reserves!
      await supabaseAdmin.from('reserve_entries').delete().eq('payday_run_id', run.id)
      const reserveRows = cleanTransfers
        .filter((t) => t.completed !== false && t.fund_id && t.amount > 0)
        .map((t) => ({
          household_id: hh.id,
          fund_id: t.fund_id!,
          entry_date: run.pay_date,
          kind: 'add',
          amount: t.amount,
          note: `${t.name} (${month} ${cycleKey})`,
          payday_run_id: run.id,
        }))
      if (reserveRows.length > 0) {
        const { error: rErr } = await supabaseAdmin.from('reserve_entries').insert(reserveRows)
        if (rErr) return NextResponse.json({ error: rErr.message }, { status: 500 })
      }
      return NextResponse.json({ ok: true, run })
    }

    if (action === 'undo_cycle') {
      const id = String(b.id || '')
      if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
      const { error } = await supabaseAdmin.from('payday_runs').delete().eq('id', id).eq('household_id', hh.id)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_phase') {
      const phase = b.phase === 'phase2' ? 'phase2' : 'phase1'
      const { error } = await supabaseAdmin.from('households').update({ allocation_phase: phase }).eq('id', hh.id)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true, phase })
    }

    if (action === 'upsert_item') {
      const item = b.item || {}
      const name = String(item.name || '').trim()
      const category = String(item.category || '').trim()
      const bucket = String(item.bucket || '').trim()
      if (!name || !category || !bucket) {
        return NextResponse.json({ error: 'name, category, and bucket are required' }, { status: 400 })
      }
      const row = {
        household_id: hh.id,
        phase: ['all', 'phase1', 'phase2'].includes(item.phase) ? item.phase : 'all',
        stream_key: String(item.stream_key || 'jean_living'),
        name,
        category,
        bucket,
        monthly_amount: Math.max(0, round2(Number(item.monthly_amount) || 0)),
        due_day: item.due_day === '' || item.due_day == null ? null : Math.min(31, Math.max(1, Number(item.due_day))),
        split_rule: ['auto', '50_50', 'cycle_1', 'cycle_2', 'custom_c1', 'flex_remainder', 'debt_snowball', 'monthly'].includes(item.split_rule)
          ? item.split_rule
          : 'auto',
        cycle_1_amount: item.cycle_1_amount === '' || item.cycle_1_amount == null ? null : Math.max(0, round2(Number(item.cycle_1_amount))),
        linked_debt_name: item.linked_debt_name || null,
        linked_fund_id: item.linked_fund_id || null,
        linked_registered: item.linked_registered || null,
        sort: Number(item.sort) || 50,
        active: item.active !== false,
        notes: item.notes ? String(item.notes).trim() : null,
      }
      if (item.id) {
        const { error } = await supabaseAdmin.from('allocation_plan_items').update(row).eq('id', item.id).eq('household_id', hh.id)
        if (error) return NextResponse.json({ error: error.message }, { status: 500 })
        return NextResponse.json({ ok: true, id: item.id })
      }
      const { data, error } = await supabaseAdmin.from('allocation_plan_items').insert(row).select('id').single()
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
    }

    if (action === 'delete_item') {
      const id = String(b.id || '')
      if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
      const { error } = await supabaseAdmin.from('allocation_plan_items').delete().eq('id', id).eq('household_id', hh.id)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true })
    }

    if (action === 'update_stream') {
      const key = String(b.key || '')
      const defaultAmount = round2(Number(b.default_amount) || 0)
      if (!key || defaultAmount < 0) return NextResponse.json({ error: 'key and valid default_amount required' }, { status: 400 })
      const patch: Record<string, unknown> = { default_amount: defaultAmount }
      if (typeof b.anchor_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.anchor_date)) patch.anchor_date = b.anchor_date
      const { error } = await supabaseAdmin.from('allocation_streams').update(patch).eq('household_id', hh.id).eq('key', key)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true })
    }

    if (action === 'add_reserve_entry') {
      const fundId = String(b.fund_id || '')
      const kind = b.kind === 'spend' ? 'spend' : 'add'
      const amount = round2(Number(b.amount) || 0)
      const entryDate = typeof b.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.entry_date) ? b.entry_date : serverToday()
      if (!fundId || amount <= 0) return NextResponse.json({ error: 'fund_id and positive amount required' }, { status: 400 })
      const { data, error } = await supabaseAdmin
        .from('reserve_entries')
        .insert({
          household_id: hh.id,
          fund_id: fundId,
          entry_date: entryDate,
          kind,
          amount,
          note: b.note ? String(b.note).trim() : null,
        })
        .select('id')
        .single()
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
    }

    if (action === 'delete_reserve_entry') {
      const id = String(b.id || '')
      if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
      const { error } = await supabaseAdmin.from('reserve_entries').delete().eq('id', id).eq('household_id', hh.id)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Action failed' }, { status: 500 })
  }
}
