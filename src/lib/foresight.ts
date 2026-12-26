/**
 * Foresight — the engine looking forward instead of back.
 *
 *   buildLookAhead      the next paydays: what comes in, where it goes, which are tight
 *   comparePlanToActual this month's plan per category vs what History shows was spent
 *   suggestMoves        the next sensible change to the plan, ready to approve
 *
 * All pure: the API feeds them real data, the tests feed them fixtures.
 */
import {
  addMonthsYM,
  computeMonthProposals,
  daysInMonthYM,
  generateMonthCycles,
  normKey,
  round2,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type DebtBalance,
  type PaydayRunRecord,
  type TransferLine,
} from './allocations'
import type { EngineCheckResult } from './engineCheck'

/* ───────────────────────────── ② Look ahead ───────────────────────────── */

export interface AheadPayday {
  month: string
  cycle_key: string
  label: string
  owner: string
  pay_date: string
  days_away: number
  income: number
  bills: number // dated lines
  living: number // steady spending lines
  saving: number // reserves, RESP, TFSA, travel — and the Stage 2 sweep
  to_debt: number // fixed debt lines + snowball
  shortfall: number
  /** What's left after everything that isn't the automatic sweep. */
  room: number
  tight: boolean
  bonus: boolean
  wipes: string[]
}

export interface AheadBill {
  name: string
  amount: number
  due_date: string
  days_away: number
  funded_by: string | null
}

export interface LookAhead {
  today: string
  paydays: AheadPayday[]
  bills_soon: AheadBill[]
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
const debtLabel = (name: string) => name.replace(/^(JH|HF|AJ) (Margin|RBC Loan) - /i, '').trim()

function classify(t: TransferLine, byId: Map<string, AllocationPlanItem>): 'bills' | 'living' | 'saving' | 'to_debt' {
  if (t.debt_name) return 'to_debt'
  const it = byId.get(t.item_id ?? '')
  if (t.is_sweep || t.fund_id || t.registered_slot || it?.phase === 'phase2') return 'saving'
  if (t.due_day != null) return 'bills'
  return 'living'
}

export function buildLookAhead(opts: {
  today: string
  startMonth: string
  streams: AllocationStream[]
  planItems: AllocationPlanItem[]
  phase: AllocationPhase
  debts: DebtBalance[]
  runs?: PaydayRunRecord[]
  count?: number
}): LookAhead {
  const count = opts.count ?? 6
  const byId = new Map(opts.planItems.map((p) => [p.id, p]))
  const runsByKey = new Map((opts.runs ?? []).map((r) => [`${r.month}:${r.cycle_key}`, r]))
  let debts = opts.debts.map((d) => ({ ...d }))
  const paydays: AheadPayday[] = []
  const bills: AheadBill[] = []
  // Funded runs are already reflected in live balances; a month starts where the last left off.
  const firstMonth = opts.today.slice(0, 7) > opts.startMonth ? opts.today.slice(0, 7) : opts.startMonth

  for (let i = 0; i < 4 && paydays.length < count; i++) {
    const month = addMonthsYM(firstMonth, i)
    const cycles = generateMonthCycles(month, opts.streams)
    const funded: Record<string, PaydayRunRecord | null> = {}
    for (const c of cycles) funded[c.cycle_key] = runsByKey.get(`${month}:${c.cycle_key}`) ?? null
    const props = computeMonthProposals({ month, cycles, fundedRunsByCycleKey: funded, planItems: opts.planItems, phase: opts.phase, debts })

    const ordered = cycles.filter((c) => c.role !== 'ccb').sort((a, b) => (a.pay_date < b.pay_date ? -1 : a.pay_date > b.pay_date ? 1 : 0))
    for (const c of ordered) {
      const p = props[c.cycle_key]
      if (!p) continue
      const run = funded[c.cycle_key]
      const done = run?.status === 'funded'
      // Carry debts forward for everything not already in the live balances.
      // Past paydays never allocated here are already in the live balances too.
      if (!done && c.pay_date >= opts.today) {
        for (const t of p.transfers) {
          if (!t.debt_name || (run && t.completed !== false)) continue
          const d = debts.find((x) => normKey(x.name) === normKey(t.debt_name))
          if (d) d.remaining = round2(Math.max(0, d.remaining - t.amount))
        }
      }
      if (done || c.pay_date < opts.today || paydays.length >= count) continue

      const parts = { bills: 0, living: 0, saving: 0, to_debt: 0 }
      for (const t of p.transfers) parts[classify(t, byId)] = round2(parts[classify(t, byId)] + t.amount)
      // Room = what the automatic sweep gets (snowball in Stage 1, HISA in Stage 2) after every line.
      const room = round2(p.transfers.filter((t) => t.is_sweep).reduce((s, t) => s + t.amount, 0) + p.unallocated)
      paydays.push({
        month,
        cycle_key: c.cycle_key,
        label: c.short_label,
        owner: c.owner,
        pay_date: c.pay_date,
        days_away: daysBetween(opts.today, c.pay_date),
        income: p.actual_income,
        ...parts,
        shortfall: p.shortfall,
        room,
        tight: p.shortfall > 0.009 || (!c.is_bonus_paycheque && room < Math.max(100, p.actual_income * 0.05)),
        bonus: c.is_bonus_paycheque,
        wipes: p.transfers.filter((t) => t.wipes_out_debt && t.debt_name).map((t) => debtLabel(t.debt_name!)),
      })

      // Bills this payday covers that fall due in the next two weeks.
      for (const t of p.transfers) {
        const it = byId.get(t.item_id ?? '')
        if (!it || it.due_day == null || t.debt_name) continue
        const dim = daysInMonthYM(month)
        const due = `${month}-${String(Math.min(dim, it.due_day)).padStart(2, '0')}`
        const away = daysBetween(opts.today, due)
        if (away < 0 || away > 14) continue
        const prev = bills.find((b) => b.name === it.name && b.due_date === due)
        if (prev) { prev.amount = round2(prev.amount + t.amount); continue }
        bills.push({ name: it.name, amount: t.amount, due_date: due, days_away: away, funded_by: c.short_label })
      }
    }
  }
  bills.sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : b.amount - a.amount))
  return { today: opts.today, paydays, bills_soon: bills }
}

/* ─────────────────────────── ③ Planned vs actual ─────────────────────────── */

/** Categories that aren't spending: income, savings and debt are tracked by the engine itself. */
export const NOT_SPENDING = new Set(
  ['Paycheck', 'Gov Benefits', 'Refund', 'Side Hustle', 'Debt Repayment', 'AN Saving', 'HF Saving', 'JA Saving', 'Vacation Saving', 'Emergency fund'].map(normKey),
)

export type PvaStatus = 'ok' | 'watch' | 'over' | 'unplanned' | 'under'

export interface PvaRow {
  category: string
  bucket: string | null
  planned: number
  actual: number
  projected: number
  status: PvaStatus
  /** Over: by how much. Watch: projected overshoot. Under: left over at month end. */
  diff: number
  lines: string[]
}

export interface PlanVsActual {
  month: string
  day: number
  days: number
  progress: number // 0..1 through the month
  rows: PvaRow[]
  planned: number
  actual: number
  unplanned: number
  has_data: boolean
}

export interface SpendTx {
  date: string
  type: string
  category: string | null
  amount: number
}

export function comparePlanToActual(opts: {
  month: string
  today: string
  planItems: AllocationPlanItem[]
  phase: AllocationPhase
  transactions: SpendTx[]
}): PlanVsActual {
  const days = daysInMonthYM(opts.month)
  const start = `${opts.month}-01`
  const end = `${opts.month}-${String(days).padStart(2, '0')}`
  const day = opts.today < start ? 0 : opts.today > end ? days : Number(opts.today.slice(8, 10))
  const progress = day / days

  const lines = opts.planItems.filter((it) =>
    it.active && it.stream_key !== 'ccb' && (it.phase === 'all' || it.phase === opts.phase)
    && it.split_rule !== 'debt_snowball' && it.split_rule !== 'flex_remainder'
    && !it.linked_debt_name && !it.linked_fund_id && !it.linked_registered
    && !NOT_SPENDING.has(normKey(it.category)) && round2(it.monthly_amount) > 0)

  type Acc = { category: string; planned: number; dated: number; datedDue: number; actual: number; lines: AllocationPlanItem[] }
  const byCat = new Map<string, Acc>()
  const get = (cat: string) => {
    const k = normKey(cat)
    let a = byCat.get(k)
    if (!a) { a = { category: cat, planned: 0, dated: 0, datedDue: 0, actual: 0, lines: [] }; byCat.set(k, a) }
    return a
  }
  for (const it of lines) {
    const a = get(it.category)
    const amt = round2(it.monthly_amount)
    a.planned = round2(a.planned + amt)
    a.lines.push(it)
    if (it.due_day != null) {
      a.dated = round2(a.dated + amt)
      if (Math.min(days, it.due_day) <= day) a.datedDue = round2(a.datedDue + amt)
    }
  }
  for (const t of opts.transactions) {
    if (t.type !== 'expense' || !t.category || t.date < start || t.date > end) continue
    if (NOT_SPENDING.has(normKey(t.category))) continue
    const a = get(t.category)
    a.actual = round2(a.actual + (Number(t.amount) || 0))
  }

  const rows: PvaRow[] = [...byCat.values()].map((a) => {
    // Bills land whole on their due day; everyday spending runs at a pace.
    const flexSpent = Math.max(0, a.actual - a.datedDue)
    const projected = progress >= 1 ? a.actual
      : progress < 0.25 ? Math.max(a.actual, a.planned)
      : round2(Math.max(a.actual, a.dated + flexSpent / progress))
    let status: PvaStatus = 'ok'
    let diff = 0
    if (a.planned <= 0.009) { status = 'unplanned'; diff = a.actual }
    else if (a.actual > a.planned + 0.5) { status = 'over'; diff = round2(a.actual - a.planned) }
    else if (progress < 1 && projected > a.planned * 1.1 + 20) { status = 'watch'; diff = round2(projected - a.planned) }
    else if (progress >= 1 && a.actual < a.planned * 0.9) { status = 'under'; diff = round2(a.planned - a.actual) }
    const biggest = [...a.lines].sort((x, y) => y.monthly_amount - x.monthly_amount)[0]
    return {
      category: a.category,
      bucket: biggest?.bucket ?? null,
      planned: a.planned,
      actual: a.actual,
      projected: round2(projected),
      status,
      diff,
      lines: a.lines.map((l) => l.name),
    }
  }).filter((r) => r.planned > 0 || r.actual > 0)

  const rank: Record<PvaStatus, number> = { over: 0, watch: 1, unplanned: 2, under: 3, ok: 4 }
  rows.sort((a, b) => rank[a.status] - rank[b.status] || b.diff - a.diff || b.planned - a.planned)
  const planned = round2(rows.reduce((s, r) => s + r.planned, 0))
  const actual = round2(rows.reduce((s, r) => s + r.actual, 0))
  return {
    month: opts.month,
    day,
    days,
    progress,
    rows,
    planned,
    actual,
    unplanned: round2(rows.filter((r) => r.status === 'unplanned').reduce((s, r) => s + r.actual, 0)),
    has_data: actual > 0,
  }
}

/* ───────────────────────────── ④ Next moves ───────────────────────────── */

export type MoveAction =
  | { kind: 'set_phase'; phase: AllocationPhase }
  | { kind: 'update_line'; item_id: string; patch: Partial<AllocationPlanItem> }
  | { kind: 'add_line'; draft: Partial<AllocationPlanItem> }
  | { kind: 'open_plan' }

export interface Move {
  id: string
  tone: 'good' | 'info' | 'warn'
  title: string
  detail: string
  cta?: string
  action?: MoveAction
}

const money0 = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`
const roundUp = (n: number, to = 10) => Math.ceil(n / to) * to

export function suggestMoves(opts: {
  month: string
  phase: AllocationPhase
  debts: DebtBalance[]
  planItems: AllocationPlanItem[]
  funds: { id: string; name: string; target_amount: number; balance: number }[]
  ahead: LookAhead
  pva: PlanVsActual
  /** Last month, finished — a category over plan two months running is a pattern, not a blip. */
  lastPva?: PlanVsActual | null
  benchmarks?: Record<string, number>
  check?: EngineCheckResult | null
}): Move[] {
  const moves: Move[] = []
  const stageLeft = opts.phase === 'phase1' ? 'what’s left for debt' : 'what’s left to invest'
  const debtLeft = round2(opts.debts.reduce((s, d) => s + Math.max(0, d.remaining), 0))

  // Stage changes
  if (opts.phase === 'phase1' && debtLeft <= 0.009) {
    moves.push({ id: 'stage-2', tone: 'good', title: 'Debt is cleared — move to Stage 2', detail: 'What’s left each payday starts growing TFSAs, travel and the HISA.', cta: 'Move to Stage 2', action: { kind: 'set_phase', phase: 'phase2' } })
  }
  if (opts.phase === 'phase2' && debtLeft > 0.009) {
    moves.push({ id: `stage-1-${Math.round(debtLeft)}`, tone: 'warn', title: `There’s ${money0(debtLeft)} of debt again`, detail: 'Stage 1 sends what’s left each payday at it, smallest balance first.', cta: 'Back to Stage 1', action: { kind: 'set_phase', phase: 'phase1' } })
  }

  // The engine check
  if (opts.check && !opts.check.ok) {
    const n = new Set(opts.check.issues.map((i) => `${i.kind}|${i.line ?? ''}`)).size
    moves.push({ id: `check-${opts.month}-${n}`, tone: 'warn', title: `The plan has ${n} problem${n === 1 ? '' : 's'} ahead`, detail: opts.check.issues[0]?.message ?? '', cta: 'Open plan', action: { kind: 'open_plan' } })
  }

  // Paydays coming up
  for (const p of opts.ahead.paydays.slice(0, 4)) {
    if (p.shortfall > 0.009) {
      moves.push({ id: `short-${p.month}-${p.cycle_key}`, tone: 'warn', title: `${p.label} comes up ${money0(p.shortfall)} short`, detail: 'Trim a flexible line or move a bill to another payday.', cta: 'Open plan', action: { kind: 'open_plan' } })
    }
    // Debts cleared and extra paycheques show on the Ahead card itself: moves are for decisions.
  }

  // Reserves that are full but still being fed
  for (const f of opts.funds) {
    if (f.target_amount <= 0 || f.balance < f.target_amount) continue
    const feeding = opts.planItems.filter((it) => it.active && it.linked_fund_id === f.id && it.monthly_amount > 0 && it.split_rule !== 'flex_remainder')
    for (const it of feeding) {
      moves.push({
        id: `full-${f.id}-${it.id}`,
        tone: 'good',
        title: `${f.name} is full`,
        detail: `${money0(f.balance)} of ${money0(f.target_amount)}. Pause “${it.name}” and its ${money0(it.monthly_amount)} a month goes to ${stageLeft}.`,
        cta: `Pause ${money0(it.monthly_amount)}/mo`,
        action: { kind: 'update_line', item_id: it.id, patch: { active: false } },
      })
    }
  }

  // Spending running over plan, two months in a row
  const last = new Map((opts.lastPva?.rows ?? []).map((r) => [normKey(r.category), r]))
  for (const r of opts.pva.rows) {
    if (r.planned <= 0) continue
    const nowOver = r.status === 'over' || (r.status === 'watch' && opts.pva.progress >= 0.5)
    const prev = last.get(normKey(r.category))
    if (!nowOver || !prev || prev.status !== 'over') continue
    const lineItems = opts.planItems.filter((it) => it.active && r.lines.includes(it.name) && it.due_day == null)
    const line = lineItems.sort((a, b) => b.monthly_amount - a.monthly_amount)[0]
    if (!line) continue
    const avgOver = (prev.diff + Math.max(r.diff, 0)) / 2
    const next = roundUp(line.monthly_amount + avgOver, 10)
    moves.push({
      id: `raise-${opts.month}-${line.id}`,
      tone: 'info',
      title: `${r.category} has run over two months running`,
      detail: `Over by ${money0(prev.diff)} last month and ${money0(r.diff)} so far. Raise “${line.name}” to ${money0(next)}? The difference comes out of ${stageLeft}.`,
      cta: `Raise to ${money0(next)}`,
      action: { kind: 'update_line', item_id: line.id, patch: { monthly_amount: next } },
    })
  }

  // Regular spending with no line at all (from last year's history)
  const planned = new Set(opts.planItems.filter((it) => it.active).map((it) => normKey(it.category)))
  const unplanned = Object.entries(opts.benchmarks ?? {})
    .filter(([cat, avg]) => avg >= 50 && !planned.has(normKey(cat)) && !NOT_SPENDING.has(normKey(cat)) && normKey(cat) !== 'misc')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
  for (const [cat, avg] of unplanned) {
    const amt = roundUp(avg, 10)
    moves.push({
      id: `noline-${normKey(cat)}`,
      tone: 'info',
      title: `${cat} has no line`,
      detail: `It averaged ${money0(avg)} a month last year. Without a line it comes out of ${stageLeft} whenever it happens.`,
      cta: `Add ${money0(amt)}/mo`,
      action: { kind: 'add_line', draft: { name: cat, category: cat, monthly_amount: amt, split_rule: 'auto', phase: 'all', stream_key: 'household' } },
    })
  }

  const rank = { warn: 0, good: 1, info: 2 }
  return moves.sort((a, b) => rank[a.tone] - rank[b.tone])
}

