/**
 * Engine check — plays the allocation engine forward payday by payday and proves,
 * against the plan itself, that every rule holds:
 *
 *   - every dollar of every paycheque goes somewhere (nothing created, nothing lost)
 *   - no payday is asked to send more than it brings in
 *   - every dated bill is funded on a payday on or before its due day
 *   - every planned line gets exactly its monthly amount (debt lines: up to what's owed)
 *   - a per-person line only comes out of that person's paydays
 *   - Stage 1 lines never run in Stage 2 and vice versa
 *   - no debt is ever paid past $0
 *   - the CCB goes in full to its own line
 *
 * Debts carry from month to month, and the plan moves to Stage 2 the month after the
 * last debt clears — the way the household will actually live through the year.
 */
import {
  addMonthsYM,
  computeMonthProposals,
  daysInMonthYM,
  generateMonthCycles,
  normKey,
  parseMonthYM,
  round2,
  ymdLocal,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type CycleProposal,
  type DebtBalance,
} from './allocations'

export type EngineIssueKind =
  | 'leak' // transfers + unallocated don't add up to the paycheque
  | 'shortfall' // a payday is asked for more than it brings in
  | 'idle_cash' // money left unassigned on a payday although a sweep exists
  | 'late_bill' // a dated bill funded after its due day although an earlier payday existed
  | 'unreachable_due' // no payday that may fund the line lands on or before its due day
  | 'underfunded' // a line got less than its monthly amount
  | 'overfunded' // a line got more than its monthly amount
  | 'wrong_payday' // a per-person line came out of someone else's pay
  | 'wrong_stage' // a Stage-only line ran in the other stage
  | 'overpaid_debt' // a debt was paid past $0
  | 'bad_amount' // a zero, negative or non-numeric transfer
  | 'ccb' // the CCB didn't go in full to its line

export interface EngineIssue {
  kind: EngineIssueKind
  month: string
  pay_date?: string
  line?: string
  amount?: number
  message: string
}

export interface EngineMonthSummary {
  month: string
  phase: AllocationPhase
  paydays: number
  income: number
  to_lines: number
  to_debt: number
  swept: number
  shortfall: number
  debt_left: number
}

export interface EngineCheckResult {
  ok: boolean
  months: number
  paydays: number
  issues: EngineIssue[]
  summary: EngineMonthSummary[]
  debt_free_month: string | null
  stage2_month: string | null
}

const EPS = 0.011

function money(n: number) {
  return `$${round2(n).toFixed(2)}`
}

function isAutomatic(it: AllocationPlanItem) {
  return it.split_rule === 'debt_snowball' || it.linked_debt_name === '*snowball*' || it.split_rule === 'flex_remainder'
}

export function checkEngine(opts: {
  startMonth: string
  months?: number
  streams: AllocationStream[]
  planItems: AllocationPlanItem[]
  debts: DebtBalance[]
  phase: AllocationPhase
  /** Move to Stage 2 the month after debt hits $0 (default true). */
  autoStage?: boolean
  /** Scale or override paycheques, e.g. to test a lighter month. */
  incomeFor?: (month: string, cycleKey: string, defaultAmount: number) => number
}): EngineCheckResult {
  const months = opts.months ?? 12
  const autoStage = opts.autoStage ?? true
  const issues: EngineIssue[] = []
  const summary: EngineMonthSummary[] = []
  const byId = new Map(opts.planItems.map((p) => [p.id, p]))
  let debts: DebtBalance[] = opts.debts.map((d) => ({ name: d.name, remaining: round2(Math.max(0, d.remaining)) }))
  let phase = opts.phase
  let paydays = 0
  let debtFreeMonth: string | null = debts.every((d) => d.remaining <= 0.009) ? opts.startMonth : null
  let stage2Month: string | null = phase === 'phase2' ? opts.startMonth : null

  for (let i = 0; i < months; i++) {
    const month = addMonthsYM(opts.startMonth, i)
    const { y, m } = parseMonthYM(month)
    const dim = daysInMonthYM(month)
    const cycles = generateMonthCycles(month, opts.streams)
    const incomes: Record<string, number> = {}
    if (opts.incomeFor) for (const c of cycles) incomes[c.cycle_key] = round2(opts.incomeFor(month, c.cycle_key, c.default_amount))
    const proposals = computeMonthProposals({ month, cycles, incomesByCycleKey: incomes, planItems: opts.planItems, phase, debts })

    const debtAtStart = new Map(debts.map((d) => [normKey(d.name), d.remaining]))
    const paidToDebt = new Map<string, number>()
    const perLine = new Map<string, number>()
    const sum: EngineMonthSummary = { month, phase, paydays: 0, income: 0, to_lines: 0, to_debt: 0, swept: 0, shortfall: 0, debt_left: 0 }

    for (const c of cycles) {
      const p: CycleProposal | undefined = proposals[c.cycle_key]
      if (!p) {
        issues.push({ kind: 'leak', month, pay_date: c.pay_date, message: `${c.label} has no proposal — its pay goes nowhere.` })
        continue
      }
      paydays++
      sum.paydays++
      sum.income = round2(sum.income + p.actual_income)
      const ccb = c.role === 'ccb'

      const total = round2(p.transfers.reduce((s, t) => s + t.amount, 0))
      if (Math.abs(round2(total + p.unallocated - p.shortfall) - p.actual_income) > EPS) {
        issues.push({ kind: 'leak', month, pay_date: c.pay_date, amount: round2(total + p.unallocated - p.shortfall - p.actual_income), message: `${c.label}: ${money(p.actual_income)} in, but ${money(total)} sent + ${money(p.unallocated)} kept.` })
      }
      if (p.shortfall > EPS) {
        sum.shortfall = round2(sum.shortfall + p.shortfall)
        issues.push({ kind: 'shortfall', month, pay_date: c.pay_date, amount: p.shortfall, message: `${c.label} is short ${money(p.shortfall)}.` })
      }
      const hasSweep = opts.planItems.some((it) => it.active && isAutomatic(it) && (it.phase === 'all' || it.phase === phase))
      if (!ccb && hasSweep && p.unallocated > EPS && !(phase === 'phase1' && debts.every((d) => d.remaining <= 0.009))) {
        issues.push({ kind: 'idle_cash', month, pay_date: c.pay_date, amount: p.unallocated, message: `${c.label} leaves ${money(p.unallocated)} with nowhere to go.` })
      }
      if (ccb) {
        const toCcb = round2(p.transfers.filter((t) => byId.get(t.item_id ?? '')?.stream_key === 'ccb').reduce((s, t) => s + t.amount, 0))
        if (Math.abs(toCcb - p.actual_income) > EPS && opts.planItems.some((it) => it.active && it.stream_key === 'ccb')) {
          issues.push({ kind: 'ccb', month, pay_date: c.pay_date, message: `CCB ${money(p.actual_income)} but only ${money(toCcb)} reached its line.` })
        }
      }

      for (const t of p.transfers) {
        if (!Number.isFinite(t.amount) || t.amount < 0.005) {
          issues.push({ kind: 'bad_amount', month, pay_date: c.pay_date, line: t.name, amount: t.amount, message: `${t.name} on ${c.label}: ${t.amount}.` })
        }
        const it = byId.get(t.item_id ?? '')
        if (t.debt_name) {
          const k = normKey(t.debt_name)
          paidToDebt.set(k, round2((paidToDebt.get(k) ?? 0) + t.amount))
          sum.to_debt = round2(sum.to_debt + t.amount)
        } else if (t.is_sweep) {
          sum.swept = round2(sum.swept + t.amount)
        } else {
          sum.to_lines = round2(sum.to_lines + t.amount)
        }
        if (!it) continue
        perLine.set(it.id, round2((perLine.get(it.id) ?? 0) + t.amount))
        if (it.phase !== 'all' && it.phase !== phase) {
          issues.push({ kind: 'wrong_stage', month, pay_date: c.pay_date, line: it.name, message: `${it.name} is a ${it.phase === 'phase1' ? 'Stage 1' : 'Stage 2'} line but ran in ${phase === 'phase1' ? 'Stage 1' : 'Stage 2'}.` })
        }
        if (it.stream_key && it.stream_key !== 'household' && it.stream_key !== 'ccb' && c.stream_key !== it.stream_key) {
          issues.push({ kind: 'wrong_payday', month, pay_date: c.pay_date, line: it.name, message: `${it.name} came out of ${c.label}, not its own pay.` })
        }
        if (it.due_day != null && !isAutomatic(it)) {
          const dueISO = ymdLocal(y, m, Math.min(dim, Math.max(1, it.due_day)))
          if (c.pay_date > dueISO) {
            const perPerson = !!it.stream_key && it.stream_key !== 'household' && it.stream_key !== 'ccb'
            const reachable = cycles.some((x) => x.role !== 'ccb' && !x.is_bonus_paycheque && x.pay_date <= dueISO && (!perPerson || x.stream_key === it.stream_key))
            if (reachable) {
              issues.push({ kind: 'late_bill', month, pay_date: c.pay_date, line: it.name, amount: t.amount, message: `${it.name} (due ${dueISO}) is funded ${c.pay_date} — after it's due.` })
            } else if (!issues.some((x) => x.kind === 'unreachable_due' && x.month === month && x.line === it.name)) {
              issues.push({ kind: 'unreachable_due', month, pay_date: c.pay_date, line: it.name, message: `${it.name} is due the ${it.due_day}th but no payday it can use lands before then.` })
            }
          }
        }
      }
    }

    // Each planned line gets its monthly amount. Debt lines are grouped per debt and capped by what's owed.
    const active = opts.planItems.filter((it) => it.active && it.stream_key !== 'ccb' && !isAutomatic(it) && (it.phase === 'all' || it.phase === phase) && round2(it.monthly_amount) > 0)
    const byDebt = new Map<string, AllocationPlanItem[]>()
    for (const it of active) {
      if (it.linked_debt_name) {
        const k = normKey(it.linked_debt_name)
        byDebt.set(k, [...(byDebt.get(k) ?? []), it])
        continue
      }
      const got = perLine.get(it.id) ?? 0
      const want = round2(it.monthly_amount)
      if (got < want - EPS) issues.push({ kind: 'underfunded', month, line: it.name, amount: round2(want - got), message: `${it.name} got ${money(got)} of ${money(want)}.` })
      if (got > want + EPS) issues.push({ kind: 'overfunded', month, line: it.name, amount: round2(got - want), message: `${it.name} got ${money(got)}, plan says ${money(want)}.` })
    }
    for (const [k, items] of byDebt) {
      const owed = debtAtStart.get(k)
      if (owed == null) continue // debt no longer tracked: nothing to pay
      // The debt may be cleared by the snowball before its own line runs: count every payment to it.
      const got = round2(paidToDebt.get(k) ?? 0)
      const want = round2(Math.min(owed, items.reduce((s, it) => s + round2(it.monthly_amount), 0)))
      const names = items.map((it) => it.name).join(' + ')
      if (got < want - EPS) issues.push({ kind: 'underfunded', month, line: names, amount: round2(want - got), message: `${names} got ${money(got)} of ${money(want)}.` })
    }

    // Debts: never past $0, then carry into next month.
    for (const [k, paid] of paidToDebt) {
      const owed = debtAtStart.get(k) ?? 0
      if (paid > owed + EPS) issues.push({ kind: 'overpaid_debt', month, line: k, amount: round2(paid - owed), message: `Paid ${money(paid)} on a debt that only had ${money(owed)} left.` })
    }
    debts = debts.map((d) => ({ name: d.name, remaining: round2(Math.max(0, d.remaining - (paidToDebt.get(normKey(d.name)) ?? 0))) }))
    sum.debt_left = round2(debts.reduce((s, d) => s + d.remaining, 0))
    summary.push(sum)

    if (!debtFreeMonth && debts.every((d) => d.remaining <= 0.009)) debtFreeMonth = month
    if (autoStage && phase === 'phase1' && debtFreeMonth) {
      phase = 'phase2'
      stage2Month = addMonthsYM(month, 1)
    }
  }

  return { ok: issues.length === 0, months, paydays, issues, summary, debt_free_month: debtFreeMonth, stage2_month: stage2Month }
}
