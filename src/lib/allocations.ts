// Pure unified household allocation engine, payday scheduling,
// on-time dated bill assignment, backward pre-funding guard,
// every-payday debt snowball waterfall, Leftover Top-Up/Roll-Over,
// debt-free trajectory, and RESP lifetime cushion math. Zero DB deps.

export const ALLOCATION_START_MONTH = '2027-01'
export const HISTORY_CUTOVER_DATE = '2026-12-31'

export const SPENDING_HUBS = [
  'Bills Hub',
  'Food Account',
  'Car Account',
  'HF Personal',
  'AJ Personal',
  'Paycheque Hub',
] as const
export type SpendingHub = (typeof SPENDING_HUBS)[number]
export type LeftoverMode = 'top_up' | 'roll_over'

export const DEFAULT_LEFTOVER_MODE: Record<string, LeftoverMode> = {
  'Food Account': 'top_up',
  'Paycheque Hub': 'top_up',
  'Car Account': 'roll_over',
  'Bills Hub': 'roll_over',
  'HF Personal': 'roll_over',
  'AJ Personal': 'roll_over',
}

export const ALL_PLAN_BUCKETS = [
  'Bills Hub',
  'Food Account',
  'Car Account',
  'HF Personal',
  'AJ Personal',
  'Paycheque Hub',
  'HISA',
  'RBC Loan',
  'Land Jacqueville 🇨🇮',
  'JH Margin',
  'TFSA',
  'Travel Saving',
  'Noah RESP',
] as const

export type StreamCadence = 'semi_monthly' | 'biweekly' | 'monthly'
export type StreamRole = 'living' | 'goals' | 'ccb'
export type AllocationPhase = 'phase1' | 'phase2'
export type SplitRule =
  | 'auto'
  | '50_50'
  | 'cycle_1'
  | 'cycle_2'
  | 'custom_c1'
  | 'flex_remainder'
  | 'debt_snowball'
  | 'monthly'

export interface AllocationStream {
  id: string
  key: string
  name: string
  owner: string
  cadence: StreamCadence
  default_amount: number
  anchor_date: string | null
  monthly_day: number | null
  role: StreamRole
  sort: number
  active: boolean
}

export interface AllocationPlanItem {
  id: string
  phase: 'all' | 'phase1' | 'phase2'
  stream_key: string
  name: string
  category: string
  bucket: string
  monthly_amount: number
  due_day: number | null
  split_rule: SplitRule
  cycle_1_amount: number | null
  linked_debt_name: string | null
  linked_fund_id: string | null
  linked_registered: string | null
  sort: number
  active: boolean
  notes: string | null
}

export interface TransferLine {
  item_id: string | null
  name: string
  category: string
  bucket: string
  amount: number
  due_day: number | null
  rule: string
  debt_name: string | null
  fund_id: string | null
  registered_slot: string | null
  completed?: boolean
  is_flex?: boolean
  is_sweep?: boolean
  wipes_out_debt?: boolean
  is_overflow?: boolean
}

export interface BucketSummary {
  bucket: string
  amount: number
  items: TransferLine[]
  debt_name: string | null
  fund_id: string | null
  registered_slot: string | null
  is_flex: boolean
  is_sweep?: boolean
  is_keep_in_hub?: boolean
  all_completed?: boolean
  some_completed?: boolean
  min_due_day: number | null
  planned_amount?: number
  leftover_amount?: number
  leftover_mode?: LeftoverMode
  saved_to_goal?: number
  available_in_account?: number
  sweep_delta?: number
}

export interface BucketLeftoverInput {
  amount: number
  mode: LeftoverMode
}

export interface PaydayCycle {
  month: string
  cycle_key: string
  stream_key: string
  stream_name: string
  role: StreamRole
  owner: string
  label: string
  short_label: string
  coverage_label: string
  pay_date: string // YYYY-MM-DD
  default_amount: number
  is_bonus_paycheque: boolean
  cycle_index: number // 1, 2, or 3
}

export interface PaydayRunRecord {
  id?: string
  month: string
  cycle_key: string
  stream_key: string
  pay_date: string
  actual_income: number
  status: 'draft' | 'funded'
  transfers: TransferLine[]
  notes?: string | null
  confirmed_at?: string
}

export interface DebtBalance {
  name: string
  remaining: number
}

export interface CycleProposal {
  cycle: PaydayCycle
  actual_income: number
  core_subtotal: number
  flex_amount: number
  shortfall: number
  unallocated: number
  transfers: TransferLine[]
  buckets: BucketSummary[]
  phase2_ready: boolean
  headline_note: string
}

export interface DebtPayoffEntry {
  name: string
  starting_remaining: number
  payoff_month: string | null
  payoff_date: string | null
  paid_off_immediately?: boolean
}

export interface DebtProjection {
  total_remaining: number
  debt_free_month: string | null
  debt_free_date: string | null
  months_remaining: number
  debts: DebtPayoffEntry[]
  monthly_unlocked: number
  h2_unlocked_estimate: number
  bonus_months_in_year: string[]
}

export interface RespLifetimeStatus {
  lifetime_limit: number
  career_matched_target: number
  max_unmatched_cushion: number
  lifetime_contributed: number
  lifetime_remaining: number
  eligible_years: number
  matched_room_to_date: number
  unmatched_used: number
  unmatched_remaining: number
  annual_projected_excess: number
  dial_back_year: number | null
  pct_of_lifetime: number
  pct_of_cushion: number
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
export const normKey = (s: string | null | undefined) => (s || '').trim().toLowerCase()

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

export function fmtMonthYM(y: number, m1: number): string {
  return `${y}-${pad2(m1)}`
}

export function parseMonthYM(ym: string): { y: number; m: number } {
  const [y, m] = ym.split('-').map(Number)
  return { y, m }
}

export function addMonthsYM(ym: string, delta: number): string {
  const { y, m } = parseMonthYM(ym)
  const total = y * 12 + (m - 1) + delta
  return fmtMonthYM(Math.floor(total / 12), (total % 12) + 1)
}

export function daysInMonthYM(ym: string): number {
  const { y, m } = parseMonthYM(ym)
  return new Date(y, m, 0).getDate()
}

export function ymdLocal(y: number, m1: number, d: number): string {
  return `${y}-${pad2(m1)}-${pad2(d)}`
}

/** Shift Sat/Sun backward to preceding Friday. */
export function prevWeekday(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const dow = dt.getUTCDay()
  if (dow === 6) dt.setUTCDate(dt.getUTCDate() - 1)
  else if (dow === 0) dt.setUTCDate(dt.getUTCDate() - 2)
  return ymdLocal(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
}

function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + days)
  return ymdLocal(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
}

export function monthShortLabel(ym: string): string {
  const { y, m } = parseMonthYM(ym)
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-CA', {
    month: 'short',
    timeZone: 'UTC',
  })
}

export function monthLongLabel(ym: string): string {
  const { y, m } = parseMonthYM(ym)
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-CA', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

export function shortDateLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

/** Generate all payday cycles belonging to a target month YYYY-MM. */
export function generateMonthCycles(month: string, streams: AllocationStream[]): PaydayCycle[] {
  const active = [...streams].filter((s) => s.active).sort((a, b) => a.sort - b.sort)
  const { y, m } = parseMonthYM(month)
  const dim = daysInMonthYM(month)
  const startOfMonth = ymdLocal(y, m, 1)
  const endOfMonth = ymdLocal(y, m, dim)
  const mShort = monthShortLabel(month)
  const cycles: PaydayCycle[] = []

  for (const s of active) {
    if (s.cadence === 'semi_monthly') {
      const prevYM = addMonthsYM(month, -1)
      const prevDim = daysInMonthYM(prevYM)
      const { y: py, m: pm } = parseMonthYM(prevYM)
      const c1Date = prevWeekday(ymdLocal(py, pm, prevDim))
      const c1Short = shortDateLabel(c1Date)
      cycles.push({
        month,
        cycle_key: 'jean_c1',
        stream_key: s.key,
        stream_name: s.name,
        role: s.role,
        owner: s.owner,
        label: `AJ Pay · ${c1Short}`,
        short_label: `AJ Pay · ${c1Short}`,
        coverage_label: '',
        pay_date: c1Date,
        default_amount: Number(s.default_amount),
        is_bonus_paycheque: false,
        cycle_index: 1,
      })

      const c2Date = prevWeekday(ymdLocal(y, m, 15))
      const c2Short = shortDateLabel(c2Date)
      cycles.push({
        month,
        cycle_key: 'jean_c2',
        stream_key: s.key,
        stream_name: s.name,
        role: s.role,
        owner: s.owner,
        label: `AJ Pay · ${c2Short}`,
        short_label: `AJ Pay · ${c2Short}`,
        coverage_label: '',
        pay_date: c2Date,
        default_amount: Number(s.default_amount),
        is_bonus_paycheque: false,
        cycle_index: 2,
      })
    } else if (s.cadence === 'biweekly') {
      const anchor = s.anchor_date || '2026-12-24'
      let cursor = anchor
      while (cursor > startOfMonth) cursor = addDaysISO(cursor, -14)
      while (cursor < startOfMonth) cursor = addDaysISO(cursor, 14)

      let idx = 0
      while (cursor <= endOfMonth) {
        idx += 1
        const isBonus = idx >= 3
        const dShort = shortDateLabel(cursor)
        cycles.push({
          month,
          cycle_key: `henriette_${idx}`,
          stream_key: s.key,
          stream_name: s.name,
          role: s.role,
          owner: s.owner,
          label: `HF Pay · ${dShort}`,
          short_label: isBonus ? `HF Pay · ${dShort} ✨` : `HF Pay · ${dShort}`,
          coverage_label: isBonus ? '3rd paycheque bonus · 100% accelerates goal' : '',
          pay_date: cursor,
          default_amount: Number(s.default_amount),
          is_bonus_paycheque: isBonus,
          cycle_index: idx,
        })
        cursor = addDaysISO(cursor, 14)
      }
    } else if (s.cadence === 'monthly') {
      const day = Math.min(dim, Math.max(1, Number(s.monthly_day) || 20))
      const payDate = prevWeekday(ymdLocal(y, m, day))
      const pShort = shortDateLabel(payDate)
      cycles.push({
        month,
        cycle_key: s.key,
        stream_key: s.key,
        stream_name: s.name,
        role: s.role,
        owner: s.owner,
        label: `CCB · ${pShort}`,
        short_label: `CCB · ${pShort}`,
        coverage_label: 'Full benefit → Noah’s RESP',
        pay_date: payDate,
        default_amount: Number(s.default_amount),
        is_bonus_paycheque: false,
        cycle_index: 1,
      })
    }
  }

  // Chronological order; same-day non-CCB paydays put larger deposit first (e.g. Apr 15 AJ $2,800 before HF $1,957.02)
  cycles.sort((a, b) => {
    if (a.pay_date !== b.pay_date) return a.pay_date < b.pay_date ? -1 : 1
    if ((a.role === 'ccb') !== (b.role === 'ccb')) return a.role === 'ccb' ? 1 : -1
    if (b.default_amount !== a.default_amount) return b.default_amount - a.default_amount
    return a.cycle_index - b.cycle_index
  })

  // Natural chronological coverage window labels for regular non-CCB paydays
  const regular = cycles.filter((c) => c.role !== 'ccb' && !c.is_bonus_paycheque)
  regular.forEach((c, idx) => {
    const winStart = idx === 0 || c.pay_date < startOfMonth ? 1 : Math.max(1, Number(c.pay_date.slice(8, 10)))
    let winEnd = dim
    const nextDifferent = regular.slice(idx + 1).find((n) => n.pay_date > c.pay_date)
    if (nextDifferent) {
      winEnd = Math.max(winStart, Number(nextDifferent.pay_date.slice(8, 10)) - 1)
    }
    const span = winStart === winEnd ? `${mShort} ${winStart}` : `${mShort} ${winStart}–${winEnd}`
    c.coverage_label = `Covers ${span} bills, living & goals`
  })

  return cycles
}

/** Find the earliest unfunded cycle across target months, starting at 2027-01. */
export function pickUpNextCycle(
  todayISO: string,
  cycles: PaydayCycle[],
  fundedKeys: Set<string>,
): PaydayCycle | null {
  const ordered = [...cycles].sort((a, b) => {
    if (a.pay_date !== b.pay_date) return a.pay_date < b.pay_date ? -1 : 1
    if ((a.role === 'ccb') !== (b.role === 'ccb')) return a.role === 'ccb' ? 1 : -1
    if (b.default_amount !== a.default_amount) return b.default_amount - a.default_amount
    return a.cycle_index - b.cycle_index
  })
  if (todayISO <= HISTORY_CUTOVER_DATE) {
    const firstJan = ordered.find((c) => c.month === ALLOCATION_START_MONTH && !fundedKeys.has(`${c.month}:${c.cycle_key}`))
    if (firstJan) return firstJan
  }
  const unfunded = ordered.filter((c) => !fundedKeys.has(`${c.month}:${c.cycle_key}`))
  return unfunded[0] ?? ordered[0] ?? null
}

/**
 * Pick the smart default month to open in Allocate:
 * - Starts at max(todayMonth, startMonth) so once the calendar enters Feb 2027,
 *   Feb 2027 opens automatically even if an old Jan cycle was skipped.
 * - If every payday in that month is already funded (e.g. Jan 21 finished early,
 *   ahead of Feb's first payday on Jan 29), automatically advances to the next
 *   month that still has an open payday.
 */
export function pickActiveAllocationMonth(opts: {
  todayMonth: string
  streams: AllocationStream[]
  fundedKeys: Set<string>
  startMonth?: string
}): string {
  const floor = opts.startMonth || ALLOCATION_START_MONTH
  let m = opts.todayMonth < floor ? floor : opts.todayMonth
  for (let i = 0; i < 12; i++) {
    const cycs = generateMonthCycles(m, opts.streams)
    if (cycs.length === 0 || cycs.some((c) => !opts.fundedKeys.has(`${m}:${c.cycle_key}`))) {
      return m
    }
    m = addMonthsYM(m, 1)
  }
  return m
}

function isSweepTransfer(t: TransferLine): boolean {
  return !!(t.is_sweep || t.is_overflow || t.rule === 'Debt snowball' || t.rule === 'Snowball target' || t.rule === 'Snowball payoff!' || t.rule === 'Final debt wiped out!' || t.rule === 'Debt rollover' || t.rule === 'Debt-free surplus' || t.rule === 'Goal sweep' || t.rule === 'Bonus 3rd paycheque surge')
}

function bucketSortRank(b: BucketSummary): number {
  if (b.is_sweep) return 40
  if (b.bucket === 'Bills Hub') return 10
  if (b.bucket === 'Food Account') return 11
  if (b.bucket === 'Car Account') return 12
  if (b.bucket === 'HF Personal') return 13
  if (b.bucket === 'AJ Personal') return 14
  if (b.bucket === 'Paycheque Hub') return 20
  if (b.bucket === 'HISA') return 30
  if (b.bucket === 'RBC Loan') return 31
  if (b.bucket === 'Land Jacqueville 🇨🇮') return 31.5
  if (b.bucket === 'TFSA') return 32
  if (b.bucket === 'Travel Saving') return 33
  if (b.bucket === 'Noah RESP') return 34
  return 15
}

/** Aggregate transfer lines into bank destination buckets in natural payday order. */
export function aggregateBuckets(transfers: TransferLine[]): BucketSummary[] {
  const map = new Map<string, BucketSummary>()
  for (const t of transfers) {
    if (t.amount <= 0) continue
    const key = t.bucket.trim()
    const existing = map.get(key)
    const sweep = isSweepTransfer(t)
    if (!existing) {
      map.set(key, {
        bucket: key,
        amount: round2(t.amount),
        items: [t],
        debt_name: t.debt_name,
        fund_id: t.fund_id,
        registered_slot: t.registered_slot,
        is_flex: !!t.is_flex,
        is_sweep: sweep,
        is_keep_in_hub: key === 'Paycheque Hub',
        min_due_day: t.due_day,
      })
    } else {
      existing.amount = round2(existing.amount + t.amount)
      existing.items.push(t)
      if (!existing.debt_name && t.debt_name) existing.debt_name = t.debt_name
      if (!existing.fund_id && t.fund_id) existing.fund_id = t.fund_id
      if (!existing.registered_slot && t.registered_slot) existing.registered_slot = t.registered_slot
      if (t.is_flex) existing.is_flex = true
      if (sweep) existing.is_sweep = true
      if (t.due_day != null && (existing.min_due_day == null || t.due_day < existing.min_due_day)) {
        existing.min_due_day = t.due_day
      }
    }
  }
  return [...map.values()]
    .map((b) => ({
      ...b,
      all_completed: b.items.every((t) => t.completed !== false),
      some_completed: b.items.some((t) => t.completed !== false),
    }))
    .sort((a, b) => {
      const ra = bucketSortRank(a)
      const rb = bucketSortRank(b)
      if (ra !== rb) return ra - rb
      return b.amount - a.amount
    })
}

/** Split an amount into `count` shares summing to `total` to the exact cent. */
function splitEvenly(total: number, count: number): number[] {
  if (count <= 0) return []
  const cents = Math.round(total * 100)
  const base = Math.floor(cents / count)
  const rem = cents - base * count
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? base + rem : base) / 100)
}

/** Run Debt Snowball waterfall (smallest balance first) across live debts. */
function runSnowballWaterfall(opts: {
  pool: number
  snowballItem: AllocationPlanItem | null
  liveDebts: DebtBalance[]
  reservedDebtNames: Set<string>
  planItems: AllocationPlanItem[]
}): { transfers: TransferLine[]; poolLeft: number; phase2Ready: boolean } {
  let poolLeft = round2(Math.max(0, opts.pool))
  const transfers: TransferLine[] = []
  const item = opts.snowballItem
  if (!item || poolLeft <= 0) {
    const anyLeft = opts.liveDebts.some((d) => d.remaining > 0.009)
    return { transfers, poolLeft, phase2Ready: !anyLeft }
  }

  const candidates = opts.liveDebts
    .filter((d) => d.remaining > 0.009 && !opts.reservedDebtNames.has(normKey(d.name)))
    .sort((a, b) => a.remaining - b.remaining)

  for (const d of candidates) {
    if (poolLeft <= 0) break
    const pay = round2(Math.min(poolLeft, d.remaining))
    const wipes = pay >= d.remaining - 0.009
    d.remaining = round2(Math.max(0, d.remaining - pay))
    poolLeft = round2(poolLeft - pay)
    transfers.push({
      item_id: item.id,
      name: d.name,
      category: item.category,
      bucket: item.bucket,
      amount: pay,
      due_day: null,
      rule: wipes ? 'Snowball payoff!' : 'Snowball target',
      debt_name: d.name,
      fund_id: null,
      registered_slot: null,
      is_sweep: true,
      wipes_out_debt: wipes,
    })
  }

  if (poolLeft > 0) {
    const leftoverReserved = opts.liveDebts
      .filter((d) => d.remaining > 0.009)
      .sort((a, b) => a.remaining - b.remaining)
    for (const d of leftoverReserved) {
      if (poolLeft <= 0) break
      const pay = round2(Math.min(poolLeft, d.remaining))
      const wipes = pay >= d.remaining - 0.009
      d.remaining = round2(Math.max(0, d.remaining - pay))
      poolLeft = round2(poolLeft - pay)
      const linkedPlanBucket = opts.planItems.find(
        (p) => p.active && p.linked_debt_name && normKey(p.linked_debt_name) === normKey(d.name),
      )?.bucket
      transfers.push({
        item_id: item.id,
        name: d.name,
        category: item.category,
        bucket: linkedPlanBucket || (d.name.toLowerCase().includes('jacqueville') ? 'Land Jacqueville 🇨🇮' : item.bucket),
        amount: pay,
        due_day: null,
        rule: wipes ? 'Final debt wiped out!' : 'Debt rollover',
        debt_name: d.name,
        fund_id: null,
        registered_slot: null,
        is_sweep: true,
        wipes_out_debt: wipes,
      })
    }
  }

  const anyDebtLeft = opts.liveDebts.some((d) => d.remaining > 0.009)
  const phase2Ready = !anyDebtLeft

  if (poolLeft > 0) {
    const emergencyFund = opts.planItems.find((p) => p.linked_fund_id && /emergency/i.test(p.name))?.linked_fund_id ?? null
    transfers.push({
      item_id: null,
      name: 'Debt-Free Overflow → HISA',
      category: 'Emergency fund',
      bucket: 'HISA',
      amount: poolLeft,
      due_day: null,
      rule: 'Debt-free surplus',
      debt_name: null,
      fund_id: emergencyFund,
      registered_slot: null,
      is_flex: true,
      is_sweep: true,
      is_overflow: true,
    })
    poolLeft = 0
  }

  return { transfers, poolLeft, phase2Ready }
}

interface SlotAssignment {
  item: AllocationPlanItem
  amount: number
  isDated: boolean
  isPhase2Goal: boolean
  rule: string
}

/**
 * Unified chronological household allocation engine for a full month.
 * Assigns every dated bill to the latest regular payday on or before its due date,
 * divides steady living + buffer evenly across regular paydays, backward pre-funds
 * any overloaded payday, and sweeps remaining dollars on every payday (plus 100% of
 * bonus 3rd paycheques) to Debt Snowball (Phase 1) or Emergency HISA Surge (Phase 2).
 */
export function computeMonthProposals(opts: {
  month: string
  cycles: PaydayCycle[]
  incomesByCycleKey?: Record<string, number>
  fundedRunsByCycleKey?: Record<string, PaydayRunRecord | null>
  planItems: AllocationPlanItem[]
  phase: AllocationPhase
  debts: DebtBalance[]
}): Record<string, CycleProposal> {
  const { month, planItems, phase } = opts
  const { y, m } = parseMonthYM(month)
  const dim = daysInMonthYM(month)
  const results: Record<string, CycleProposal> = {}

  const ordered = [...opts.cycles].sort((a, b) => {
    if (a.pay_date !== b.pay_date) return a.pay_date < b.pay_date ? -1 : 1
    if ((a.role === 'ccb') !== (b.role === 'ccb')) return a.role === 'ccb' ? 1 : -1
    if (b.default_amount !== a.default_amount) return b.default_amount - a.default_amount
    return a.cycle_index - b.cycle_index
  })

  // 1. Handle CCB cycles independently (100% -> Noah RESP)
  const ccbItems = planItems.filter((i) => i.active && i.stream_key === 'ccb' && (i.phase === 'all' || i.phase === phase))
  for (const c of ordered.filter((x) => x.role === 'ccb')) {
    const run = opts.fundedRunsByCycleKey?.[c.cycle_key] ?? null
    const income = Math.max(0, round2(
      opts.incomesByCycleKey?.[c.cycle_key] ?? (run ? run.actual_income : c.default_amount),
    ))
    const transfers: TransferLine[] = run && run.transfers.length > 0
      ? run.transfers
      : ccbItems.length > 0 && income > 0
        ? [{
            item_id: ccbItems[0].id,
            name: ccbItems[0].name,
            category: ccbItems[0].category,
            bucket: ccbItems[0].bucket,
            amount: income,
            due_day: ccbItems[0].due_day,
            rule: 'Option B · Full CCB → RESP',
            debt_name: null,
            fund_id: ccbItems[0].linked_fund_id,
            registered_slot: ccbItems[0].linked_registered,
          }]
        : []
    results[c.cycle_key] = {
      cycle: c,
      actual_income: income,
      core_subtotal: income,
      flex_amount: 0,
      shortfall: 0,
      unallocated: 0,
      transfers,
      buckets: aggregateBuckets(transfers),
      phase2_ready: false,
      headline_note: 'Full CCB deposit routed to Noah’s RESP.',
    }
  }

  // 2. Partition all active non-CCB household items
  const nonCcbCycles = ordered.filter((x) => x.role !== 'ccb')
  if (nonCcbCycles.length === 0) return results

  const regular = nonCcbCycles.filter((x) => !x.is_bonus_paycheque)
  const R = regular.length
  const householdItems = planItems
    .filter((i) => i.active && i.stream_key !== 'ccb' && (i.phase === 'all' || i.phase === phase))
    .sort((a, b) => a.sort - b.sort)

  const snowballItem = householdItems.find((i) => i.split_rule === 'debt_snowball' || i.linked_debt_name === '*snowball*') ?? null
  const flexSweepItem = householdItems.find((i) => i.split_rule === 'flex_remainder') ?? null
  const reservedDebtNames = new Set(
    householdItems.filter((i) => i.linked_debt_name && i.linked_debt_name !== '*snowball*').map((i) => normKey(i.linked_debt_name)),
  )

  const datedItems: AllocationPlanItem[] = []
  const flexDebtItems: AllocationPlanItem[] = []
  const steadyItems: AllocationPlanItem[] = []
  const phase2GoalItems: AllocationPlanItem[] = []

  for (const it of householdItems) {
    if (it.id === snowballItem?.id || it.id === flexSweepItem?.id) continue
    if (it.phase === 'phase2' && !it.linked_debt_name && it.due_day == null) {
      phase2GoalItems.push(it)
    } else if (it.due_day != null) {
      datedItems.push(it)
    } else if (it.linked_debt_name && it.linked_debt_name !== '*snowball*' && it.split_rule === 'auto') {
      flexDebtItems.push(it)
    } else {
      steadyItems.push(it)
    }
  }

  // 3. Assign steady + dated items to regular paydays (indices 0..R-1)
  const slotAssignments: SlotAssignment[][] = Array.from({ length: R }, () => [])
  const regularIncome = regular.map((c) => {
    const run = opts.fundedRunsByCycleKey?.[c.cycle_key] ?? null
    return Math.max(0, round2(opts.incomesByCycleKey?.[c.cycle_key] ?? (run ? run.actual_income : c.default_amount)))
  })

  // A line tied to one person's paycheque may only ever sit on that person's paydays.
  const ownSlots = (it: AllocationPlanItem): number[] | null => {
    if (!it.stream_key || it.stream_key === 'household' || it.stream_key === 'ccb') return null
    const idx = regular.map((c, k) => (c.stream_key === it.stream_key ? k : -1)).filter((k) => k >= 0)
    return idx.length > 0 ? idx : null
  }

  if (R > 0) {
    for (const it of steadyItems) {
      const amt = round2(it.monthly_amount)
      if (amt <= 0) continue
      // Every rule works within the paydays the line may use: one person's for a per-person
      // line ("$100 from each AJ pay"), everyone's for a household line.
      const own = ownSlots(it)
      const slots = own ?? regular.map((_, k) => k)
      const who = own ? regular[own[0]].stream_name : null
      const n = slots.length
      const push = (k: number, amount: number, rule: string) => {
        if (amount > 0) slotAssignments[k].push({ item: it, amount, isDated: false, isPhase2Goal: false, rule })
      }
      if (it.split_rule === 'cycle_1') {
        push(slots[0], amt, who ? `First ${who}` : 'Start of month')
      } else if (it.split_rule === 'cycle_2') {
        const midISO = ymdLocal(y, m, 15)
        let bestIdx = slots[0]
        let bestDiff = Infinity
        for (const k of slots) {
          const diff = Math.abs(Date.parse(regular[k].pay_date + 'T00:00:00Z') - Date.parse(midISO + 'T00:00:00Z'))
          if (diff < bestDiff) { bestDiff = diff; bestIdx = k }
        }
        push(bestIdx, amt, 'Mid-month')
      } else if (it.split_rule === 'custom_c1' && it.cycle_1_amount != null && n > 1) {
        const c1 = round2(Math.min(amt, Math.max(0, it.cycle_1_amount)))
        push(slots[0], c1, 'Custom start share')
        splitEvenly(round2(amt - c1), n - 1).forEach((share, j) => push(slots[j + 1], share, `Even share (÷${n - 1})`))
      } else {
        splitEvenly(amt, n).forEach((share, j) => push(
          slots[j],
          share,
          who ? (n === 1 ? `${who} payday` : `Each ${who} (÷${n})`) : (n === 1 ? 'Monthly' : `Even split (÷${n})`),
        ))
      }
    }

    // Dated bills -> latest regular payday with pay_date <= due_date
    for (const it of datedItems) {
      const amt = round2(it.monthly_amount)
      if (amt <= 0) continue
      const clampedDay = Math.min(dim, Math.max(1, it.due_day!))
      const dueISO = ymdLocal(y, m, clampedDay)
      const allowed = ownSlots(it)
      // No payday on or before the due day (e.g. their first pay lands after it): use their earliest one.
      let targetIdx = allowed ? allowed[0] : 0
      let chosenDate = ''
      regular.forEach((c, idx) => {
        if (allowed && !allowed.includes(idx)) return
        if (c.pay_date <= dueISO) {
          if (c.pay_date > chosenDate) {
            chosenDate = c.pay_date
            targetIdx = idx
          }
        }
      })
      slotAssignments[targetIdx].push({
        item: it,
        amount: amt,
        isDated: true,
        isPhase2Goal: false,
        rule: `Due day ${it.due_day} · funded on time`,
      })
    }

    // 4. Capacity-aware backward pre-funding guard (k = R-1 down to 1)
    for (let k = R - 1; k >= 1; k--) {
      const total = round2(slotAssignments[k].reduce((s, a) => s + a.amount, 0))
      let excess = round2(total - regularIncome[k])
      if (excess <= 0.009) continue

      // Shift steady items first, then dated items — both move earlier so bills stay 100% on-time!
      const moveOrder = [
        ...slotAssignments[k].filter((a) => !a.isDated),
        ...slotAssignments[k].filter((a) => a.isDated).sort((a, b) => b.amount - a.amount),
      ]
      for (const entry of moveOrder) {
        if (excess <= 0.009) break
        // Move to the payday just before — for a per-person line, that person's previous payday.
        const allowed = ownSlots(entry.item)
        const prevIdx = allowed ? Math.max(-1, ...allowed.filter((j) => j < k)) : k - 1
        if (prevIdx < 0) continue
        const shift = round2(Math.min(excess, entry.amount))
        if (shift <= 0) continue
        entry.amount = round2(entry.amount - shift)
        const existingPrev = slotAssignments[prevIdx].find((x) => x.item.id === entry.item.id)
        if (existingPrev) {
          existingPrev.amount = round2(existingPrev.amount + shift)
          existingPrev.rule = entry.isDated
            ? `Due day ${entry.item.due_day} · pre-funded early`
            : 'Includes pre-funded share'
        } else {
          slotAssignments[prevIdx].push({
            item: entry.item,
            amount: shift,
            isDated: entry.isDated,
            isPhase2Goal: false,
            rule: entry.isDated
              ? `Due day ${entry.item.due_day} · pre-funded early`
              : 'Pre-funded early',
          })
        }
        excess = round2(excess - shift)
      }
      slotAssignments[k] = slotAssignments[k].filter((a) => a.amount > 0.009)
    }

    // 4b. Place undated auto fixed-target debt items (e.g. Land Jacqueville) on whichever
    // open regular payday(s) have the highest free cash after dated bills & steady living.
    if (flexDebtItems.length > 0) {
      const freeBySlot = regular.map((c, k) => {
        const existing = opts.fundedRunsByCycleKey?.[c.cycle_key] ?? null
        if (existing && existing.transfers.length > 0) return 0
        const used = round2(slotAssignments[k].reduce((s, a) => s + a.amount, 0))
        return Math.max(0, round2(regularIncome[k] - used))
      })

      for (const it of flexDebtItems) {
        const target = round2(it.monthly_amount)
        if (target <= 0) continue

        let alreadyScheduled = 0
        for (const c of nonCcbCycles) {
          const existing = opts.fundedRunsByCycleKey?.[c.cycle_key] ?? null
          if (!existing || existing.transfers.length === 0) continue
          for (const t of existing.transfers) {
            const matchesItem = t.item_id === it.id
              || (!!t.debt_name && !!it.linked_debt_name && normKey(t.debt_name) === normKey(it.linked_debt_name))
            if (!matchesItem) continue
            if (existing.status === 'funded' && t.completed === false) continue
            alreadyScheduled = round2(alreadyScheduled + t.amount)
          }
        }

        // FX fulfillment guard: >= 80% already paid/scheduled satisfies this month's target
        const remainingTarget = alreadyScheduled >= round2(target * 0.8)
          ? 0
          : Math.max(0, round2(target - alreadyScheduled))
        if (remainingTarget <= 0.009) continue

        const openIndices = regular
          .map((c, k) => {
            const existing = opts.fundedRunsByCycleKey?.[c.cycle_key] ?? null
            return !existing || existing.transfers.length === 0 ? k : -1
          })
          .filter((k) => k >= 0)
          .filter((k) => { const own = ownSlots(it); return !own || own.includes(k) })
        if (openIndices.length === 0) continue

        let bestIdx = openIndices[0]
        for (const k of openIndices) {
          if (freeBySlot[k] > freeBySlot[bestIdx]) bestIdx = k
        }

        if (freeBySlot[bestIdx] >= remainingTarget) {
          slotAssignments[bestIdx].push({
            item: it,
            amount: remainingTarget,
            isDated: false,
            isPhase2Goal: false,
            rule: 'Cash-available placement',
          })
          freeBySlot[bestIdx] = round2(Math.max(0, freeBySlot[bestIdx] - remainingTarget))
        } else {
          let left = remainingTarget
          const bySurplus = [...openIndices].sort((a, b) => freeBySlot[b] - freeBySlot[a])
          for (const k of bySurplus) {
            if (left <= 0.009) break
            const take = round2(Math.min(left, freeBySlot[k]))
            if (take <= 0.009) continue
            slotAssignments[k].push({
              item: it,
              amount: take,
              isDated: false,
              isPhase2Goal: false,
              rule: 'Cash-available split',
            })
            freeBySlot[k] = round2(Math.max(0, freeBySlot[k] - take))
            left = round2(left - take)
          }
        }
      }
    }

    // 5. Phase 2 fixed wealth (TFSA / Travel) distributed proportionally to free surplus on regular paydays
    if (phase === 'phase2' && phase2GoalItems.length > 0) {
      const capacities = regular.map((_, k) => {
        const used = round2(slotAssignments[k].reduce((s, a) => s + a.amount, 0))
        return Math.max(0, round2(regularIncome[k] - used))
      })
      for (const it of phase2GoalItems) {
        const monthlyTarget = round2(it.monthly_amount)
        if (monthlyTarget <= 0) continue
        // Share out by free room, only over the paydays this line may use.
        const slots = ownSlots(it) ?? regular.map((_, k) => k)
        const totalCap = round2(slots.reduce((s, k) => s + capacities[k], 0))
        const weights = slots.map((k) => (totalCap > 0 ? capacities[k] / totalCap : 1 / slots.length))
        const rawShares = weights.map((w) => Math.floor(monthlyTarget * w * 100) / 100)
        const assigned = round2(rawShares.reduce((s, x) => s + x, 0))
        // Push penny remainder to the slot with the most room left
        let maxJ = 0
        for (let j = 1; j < slots.length; j++) {
          if (capacities[slots[j]] - rawShares[j] > capacities[slots[maxJ]] - rawShares[maxJ]) maxJ = j
        }
        rawShares[maxJ] = round2(rawShares[maxJ] + round2(monthlyTarget - assigned))

        rawShares.forEach((share, j) => {
          const k = slots[j]
          if (share > 0) {
            capacities[k] = Math.max(0, round2(capacities[k] - share))
            slotAssignments[k].push({
              item: it,
              amount: share,
              isDated: false,
              isPhase2Goal: true,
              rule: 'Phase 2 wealth target',
            })
          }
        })
      }
    }
  }

  // 6. Step chronologically through all non-CCB cycles (regular + bonus) and apply live debt snowball / sweep
  const workingDebts: DebtBalance[] = opts.debts.map((d) => ({ name: d.name, remaining: Math.max(0, round2(d.remaining)) }))
  const regularIndexByKey = new Map(regular.map((c, idx) => [c.cycle_key, idx]))

  for (const c of nonCcbCycles) {
    const existingRun = opts.fundedRunsByCycleKey?.[c.cycle_key] ?? null
    const income = Math.max(0, round2(
      opts.incomesByCycleKey?.[c.cycle_key] ?? (existingRun ? existingRun.actual_income : c.default_amount),
    ))

    // For already-saved runs (funded or draft), preserve saved transfers snapshot.
    // On draft partial runs, advance workingDebts ONLY by uncompleted transfers (since completed ones are already deducted in DB).
    if (existingRun && existingRun.transfers.length > 0) {
      const transfers = existingRun.transfers
      if (existingRun.status === 'draft') {
        for (const t of transfers) {
          if (t.completed === false && t.debt_name) {
            const d = workingDebts.find((x) => normKey(x.name) === normKey(t.debt_name))
            if (d) d.remaining = round2(Math.max(0, d.remaining - t.amount))
          }
        }
      }
      const coreSubtotal = round2(transfers.filter((t) => !isSweepTransfer(t)).reduce((s, t) => s + t.amount, 0))
      const flexAmt = round2(transfers.filter((t) => t.is_flex).reduce((s, t) => s + t.amount, 0))
      const allDone = existingRun.status === 'funded'
      const completedCount = aggregateBuckets(transfers).filter((b) => b.all_completed).length
      const totalBuckets = aggregateBuckets(transfers).length
      results[c.cycle_key] = {
        cycle: c,
        actual_income: income,
        core_subtotal: coreSubtotal,
        flex_amount: flexAmt,
        shortfall: 0,
        unallocated: 0,
        transfers,
        buckets: aggregateBuckets(transfers),
        phase2_ready: false,
        headline_note: allDone ? 'Allocated and saved.' : `Partial · ${completedCount} of ${totalBuckets} allocated.`,
      }
      continue
    }

    const regIdx = regularIndexByKey.get(c.cycle_key)
    const assigned = regIdx != null ? slotAssignments[regIdx] : []
    const transfers: TransferLine[] = []

    for (const a of assigned) {
      if (a.item.linked_debt_name && a.item.linked_debt_name !== '*snowball*') {
        const d = workingDebts.find((x) => normKey(x.name) === normKey(a.item.linked_debt_name))
        if (!d || d.remaining <= 0.009) continue
        const pay = round2(Math.min(a.amount, d.remaining))
        const wipes = pay >= d.remaining - 0.009
        d.remaining = round2(Math.max(0, d.remaining - pay))
        transfers.push({
          item_id: a.item.id,
          name: a.item.name,
          category: a.item.category,
          bucket: a.item.bucket,
          amount: pay,
          due_day: a.item.due_day,
          rule: wipes ? 'Final payoff!' : a.rule,
          debt_name: d.name,
          fund_id: a.item.linked_fund_id,
          registered_slot: a.item.linked_registered,
          wipes_out_debt: wipes,
        })
      } else {
        transfers.push({
          item_id: a.item.id,
          name: a.item.name,
          category: a.item.category,
          bucket: a.item.bucket,
          amount: a.amount,
          due_day: a.item.due_day,
          rule: a.rule,
          debt_name: null,
          fund_id: a.item.linked_fund_id,
          registered_slot: a.item.linked_registered,
        })
      }
    }

    const coreSubtotal = round2(transfers.reduce((s, t) => s + t.amount, 0))
    let poolLeft = round2(income - coreSubtotal)
    const shortfall = poolLeft < 0 ? Math.abs(poolLeft) : 0
    if (poolLeft < 0) poolLeft = 0

    let phase2Ready = false
    if (phase === 'phase1' && snowballItem && poolLeft > 0) {
      const sw = runSnowballWaterfall({
        pool: poolLeft,
        snowballItem,
        liveDebts: workingDebts,
        reservedDebtNames,
        planItems,
      })
      transfers.push(...sw.transfers)
      poolLeft = sw.poolLeft
      phase2Ready = sw.phase2Ready
    } else if (flexSweepItem && poolLeft > 0) {
      transfers.push({
        item_id: flexSweepItem.id,
        name: flexSweepItem.name,
        category: flexSweepItem.category,
        bucket: flexSweepItem.bucket,
        amount: poolLeft,
        due_day: null,
        rule: c.is_bonus_paycheque ? 'Bonus 3rd paycheque surge' : 'Goal sweep',
        debt_name: null,
        fund_id: flexSweepItem.linked_fund_id,
        registered_slot: flexSweepItem.linked_registered,
        is_flex: true,
        is_sweep: true,
      })
      poolLeft = 0
    } else if (phase === 'phase1' && workingDebts.every((d) => d.remaining <= 0.009)) {
      phase2Ready = true
    }

    const wipedNames = transfers.filter((t) => t.wipes_out_debt).map((t) => t.name.replace(/^JH Margin - /i, ''))
    const headlineNote = shortfall > 0
      ? `Short by $${shortfall.toFixed(2)} — enter leftover balances or trim a flexible bucket.`
      : phase2Ready
        ? 'Debt-free milestone reached! Remaining surplus routes to Emergency HISA.'
        : wipedNames.length > 0
          ? `Wipes out ${wipedNames.join(' + ')} on this payday!`
          : c.is_bonus_paycheque
            ? 'Bonus 3rd paycheque — 100% accelerates your goal!'
            : 'Bills funded on time · remainder sweeps straight to your goal.'

    results[c.cycle_key] = {
      cycle: c,
      actual_income: income,
      core_subtotal: coreSubtotal,
      flex_amount: round2(transfers.filter((t) => t.is_flex).reduce((s, t) => s + t.amount, 0)),
      shortfall,
      unallocated: poolLeft,
      transfers,
      buckets: aggregateBuckets(transfers),
      phase2_ready: phase2Ready,
      headline_note: headlineNote,
    }
  }

  return results
}

/**
 * Convenience wrapper for single-cycle callers. When `monthCycles` is supplied,
 * computes the full chronological month first and returns the target cycle.
 */
export function computeCycleProposal(opts: {
  cycle: PaydayCycle
  actualIncome: number
  planItems: AllocationPlanItem[]
  phase: AllocationPhase
  debts: DebtBalance[]
  monthCycles?: PaydayCycle[]
  incomesByCycleKey?: Record<string, number>
  fundedRunsByCycleKey?: Record<string, PaydayRunRecord | null>
}): CycleProposal {
  const cycles = opts.monthCycles ?? [opts.cycle]
  const incomesByCycleKey: Record<string, number> = {
    ...(opts.incomesByCycleKey ?? {}),
    [opts.cycle.cycle_key]: opts.actualIncome,
  }
  const map = computeMonthProposals({
    month: opts.cycle.month,
    cycles,
    incomesByCycleKey,
    fundedRunsByCycleKey: opts.fundedRunsByCycleKey,
    planItems: opts.planItems,
    phase: opts.phase,
    debts: opts.debts,
  })
  return map[opts.cycle.cycle_key]
}

/**
 * Apply optional per-account leftover balances (`Top up less` vs `Roll over`)
 * and manual amount overrides (`Top up more` / custom) to a single payday proposal,
 * live-rebalancing the Goal Sweep bucket (`JH Margin` / `Emergency HISA`) so every
 * dollar of the deposit stays accounted for.
 */
export function applyBucketAdjustments(opts: {
  proposal: CycleProposal
  leftovers?: Record<string, BucketLeftoverInput>
  manualOverrides?: Record<string, number>
  planItems: AllocationPlanItem[]
  phase: AllocationPhase
  debts: DebtBalance[]
}): CycleProposal {
  const { proposal, planItems, phase } = opts
  const leftovers = opts.leftovers ?? {}
  const manualOverrides = opts.manualOverrides ?? {}

  const nonSweepTransfers = proposal.transfers.filter((t) => !isSweepTransfer(t))
  const baseSweepTotal = round2(proposal.transfers.filter((t) => isSweepTransfer(t)).reduce((s, t) => s + t.amount, 0))

  // Group non-sweep transfers by bucket to apply leftover / override cleanly per real account
  const bucketGroups = new Map<string, TransferLine[]>()
  for (const t of nonSweepTransfers) {
    const k = t.bucket.trim()
    if (!bucketGroups.has(k)) bucketGroups.set(k, [])
    bucketGroups.get(k)!.push(t)
  }

  const adjustedNonSweep: TransferLine[] = []
  const metaByBucket = new Map<string, {
    planned_amount: number
    leftover_amount: number
    leftover_mode?: LeftoverMode
    saved_to_goal: number
    available_in_account: number
  }>()

  for (const [bucket, items] of bucketGroups.entries()) {
    const planned = round2(items.reduce((s, t) => s + t.amount, 0))
    const lo = leftovers[bucket]
    const leftoverAmt = round2(Math.max(0, lo?.amount || 0))
    const leftoverMode: LeftoverMode = lo?.mode ?? DEFAULT_LEFTOVER_MODE[bucket] ?? 'roll_over'
    const hasManual = manualOverrides[bucket] !== undefined && Number.isFinite(manualOverrides[bucket])

    let target = planned
    let savedToGoal = 0

    if (hasManual) {
      target = round2(Math.max(0, manualOverrides[bucket]))
      if (target < planned) savedToGoal = round2(planned - target)
    } else if (leftoverAmt > 0 && leftoverMode === 'top_up') {
      savedToGoal = round2(Math.min(planned, leftoverAmt))
      target = round2(Math.max(0, planned - savedToGoal))
    }

    const availableInAccount = round2(target + leftoverAmt)
    metaByBucket.set(bucket, {
      planned_amount: planned,
      leftover_amount: leftoverAmt,
      leftover_mode: leftoverAmt > 0 ? leftoverMode : lo?.mode,
      saved_to_goal: savedToGoal,
      available_in_account: availableInAccount,
    })

    if (target === planned) {
      adjustedNonSweep.push(...items)
    } else if (target > 0) {
      const fixedDebt = items.filter((x) => !!x.debt_name)
      const nonDebt = items.filter((x) => !x.debt_name)
      const debtSum = round2(fixedDebt.reduce((s, x) => s + x.amount, 0))
      const nonDebtSum = round2(nonDebt.reduce((s, x) => s + x.amount, 0))

      if (fixedDebt.length > 0 && nonDebt.length > 0 && target >= debtSum) {
        adjustedNonSweep.push(...fixedDebt)
        const remTarget = round2(target - debtSum)
        if (remTarget > 0) {
          const ratio = nonDebtSum > 0 ? remTarget / nonDebtSum : 1
          let assigned = 0
          nonDebt.forEach((it, idx) => {
            const isLast = idx === nonDebt.length - 1
            const amt = isLast ? round2(Math.max(0, remTarget - assigned)) : round2(it.amount * ratio)
            assigned = round2(assigned + amt)
            if (amt > 0) adjustedNonSweep.push({ ...it, amount: amt })
          })
        }
      } else {
        const ratio = planned > 0 ? target / planned : 1
        let assigned = 0
        items.forEach((it, idx) => {
          const isLast = idx === items.length - 1
          const amt = isLast ? round2(Math.max(0, target - assigned)) : round2(it.amount * ratio)
          assigned = round2(assigned + amt)
          if (amt > 0) adjustedNonSweep.push({ ...it, amount: amt })
        })
      }
    }
  }

  // Recompute pool for goal sweep (preserve CCB with no sweep)
  if (proposal.cycle.role === 'ccb') {
    const buckets = aggregateBuckets(adjustedNonSweep).map((b) => ({
      ...b,
      planned_amount: metaByBucket.get(b.bucket)?.planned_amount ?? b.amount,
    }))
    return { ...proposal, transfers: adjustedNonSweep, buckets }
  }

  const adjustedNonSweepTotal = round2(adjustedNonSweep.reduce((s, t) => s + t.amount, 0))
  let newPool = round2(proposal.actual_income - adjustedNonSweepTotal)
  const shortfall = newPool < 0 ? Math.abs(newPool) : 0
  if (newPool < 0) newPool = 0

  const householdItems = planItems.filter((i) => i.active && i.stream_key !== 'ccb' && (i.phase === 'all' || i.phase === phase))
  const snowballItem = householdItems.find((i) => i.split_rule === 'debt_snowball' || i.linked_debt_name === '*snowball*') ?? null
  const flexSweepItem = householdItems.find((i) => i.split_rule === 'flex_remainder') ?? null
  const reservedDebtNames = new Set(
    householdItems.filter((i) => i.linked_debt_name && i.linked_debt_name !== '*snowball*').map((i) => normKey(i.linked_debt_name)),
  )

  const liveDebts = opts.debts.map((d) => ({ name: d.name, remaining: Math.max(0, round2(d.remaining)) }))
  // Subtract this cycle's fixed debt payments first so snowball uses exact post-fixed balances
  for (const t of adjustedNonSweep) {
    if (!t.debt_name) continue
    const d = liveDebts.find((x) => normKey(x.name) === normKey(t.debt_name))
    if (d) d.remaining = round2(Math.max(0, d.remaining - t.amount))
  }

  const sweepTransfers: TransferLine[] = []
  let phase2Ready = false
  let unallocated = newPool

  if (phase === 'phase1' && snowballItem && newPool > 0) {
    const sw = runSnowballWaterfall({
      pool: newPool,
      snowballItem,
      liveDebts,
      reservedDebtNames,
      planItems,
    })
    sweepTransfers.push(...sw.transfers)
    unallocated = sw.poolLeft
    phase2Ready = sw.phase2Ready
  } else if (flexSweepItem && newPool > 0) {
    sweepTransfers.push({
      item_id: flexSweepItem.id,
      name: flexSweepItem.name,
      category: flexSweepItem.category,
      bucket: flexSweepItem.bucket,
      amount: newPool,
      due_day: null,
      rule: proposal.cycle.is_bonus_paycheque ? 'Bonus 3rd paycheque surge' : 'Goal sweep',
      debt_name: null,
      fund_id: flexSweepItem.linked_fund_id,
      registered_slot: flexSweepItem.linked_registered,
      is_flex: true,
      is_sweep: true,
    })
    unallocated = 0
  }

  const newSweepTotal = round2(sweepTransfers.reduce((s, t) => s + t.amount, 0))
  const sweepDelta = round2(newSweepTotal - baseSweepTotal)
  const finalTransfers = [...adjustedNonSweep, ...sweepTransfers]
  const rawBuckets = aggregateBuckets(finalTransfers)

  // Keep a bucket row visible at $0 if user explicitly zeroed it via Top up less / override
  const seen = new Set(rawBuckets.map((b) => b.bucket))
  for (const [bucket, items] of bucketGroups.entries()) {
    if (!seen.has(bucket)) {
      const m = metaByBucket.get(bucket)
      rawBuckets.push({
        bucket,
        amount: 0,
        items,
        debt_name: items[0]?.debt_name ?? null,
        fund_id: items[0]?.fund_id ?? null,
        registered_slot: items[0]?.registered_slot ?? null,
        is_flex: false,
        is_keep_in_hub: bucket === 'Paycheque Hub',
        min_due_day: null,
        planned_amount: m?.planned_amount ?? 0,
        leftover_amount: m?.leftover_amount ?? 0,
        leftover_mode: m?.leftover_mode,
        saved_to_goal: m?.saved_to_goal ?? 0,
        available_in_account: m?.available_in_account ?? 0,
      })
    }
  }

  const buckets = rawBuckets
    .map((b) => {
      const m = metaByBucket.get(b.bucket)
      return {
        ...b,
        planned_amount: m?.planned_amount ?? b.amount,
        leftover_amount: m?.leftover_amount ?? 0,
        leftover_mode: m?.leftover_mode,
        saved_to_goal: m?.saved_to_goal ?? 0,
        available_in_account: m?.available_in_account ?? b.amount,
        sweep_delta: b.is_sweep ? sweepDelta : 0,
      }
    })
    .sort((a, b) => {
      const ra = bucketSortRank(a)
      const rb = bucketSortRank(b)
      if (ra !== rb) return ra - rb
      return b.amount - a.amount
    })

  return {
    ...proposal,
    core_subtotal: adjustedNonSweepTotal,
    flex_amount: round2(finalTransfers.filter((t) => t.is_flex).reduce((s, t) => s + t.amount, 0)),
    shortfall,
    unallocated,
    transfers: finalTransfers,
    buckets,
    phase2_ready: phase2Ready,
  }
}

/**
 * Simulate month-by-month debt payoff from startMonth using the unified
 * household chronological cashflow engine across ALL active pay streams.
 */
export function projectDebtPayoff(opts: {
  startMonth: string
  streams: AllocationStream[]
  planItems: AllocationPlanItem[]
  debts: DebtBalance[]
  fundedRuns?: PaydayRunRecord[]
  maxMonths?: number
}): DebtProjection {
  const maxMonths = opts.maxMonths ?? 36
  const goalStream = opts.streams.find((s) => s.role === 'goals' && s.active)
  const working = opts.debts
    .map((d) => ({
      name: d.name,
      starting_remaining: round2(Math.max(0, d.remaining)),
      remaining: round2(Math.max(0, d.remaining)),
      payoff_month: null as string | null,
      payoff_date: null as string | null,
      paid_off_immediately: d.remaining <= 0.009,
    }))
    .filter((d) => d.starting_remaining > 0.009)

  const totalRemaining = round2(working.reduce((s, d) => s + d.remaining, 0))
  const fundedRunsByMonth = new Map<string, Record<string, PaydayRunRecord>>()
  for (const r of opts.fundedRuns ?? []) {
    if (r.status !== 'funded') continue
    if (!fundedRunsByMonth.has(r.month)) fundedRunsByMonth.set(r.month, {})
    fundedRunsByMonth.get(r.month)![r.cycle_key] = r
  }

  // Monthly cashflow unlocked once all debt is $0 (avg monthly income minus non-debt core + buffer)
  const monthlyIncomeEst = round2(
    opts.streams
      .filter((s) => s.active && s.role !== 'ccb')
      .reduce((s, st) => s + (st.cadence === 'semi_monthly' ? Number(st.default_amount) * 2 : Number(st.default_amount) * 2), 0),
  )
  const monthlyLivingAndBuffer = round2(
    opts.planItems
      .filter((p) => p.active && p.stream_key !== 'ccb' && p.phase === 'all')
      .reduce((s, p) => s + Number(p.monthly_amount), 0),
  )
  const monthlyUnlocked = round2(Math.max(0, monthlyIncomeEst - monthlyLivingAndBuffer))

  const startYear = opts.startMonth.slice(0, 4)
  const bonusMonthsInYear: string[] = []
  for (let m = 1; m <= 12; m++) {
    const ym = `${startYear}-${pad2(m)}`
    const cycs = generateMonthCycles(ym, opts.streams)
    if (cycs.some((c) => c.role === 'goals' && c.is_bonus_paycheque)) bonusMonthsInYear.push(ym)
  }

  if (opts.streams.filter((s) => s.active && s.role !== 'ccb').length === 0 || totalRemaining <= 0) {
    return {
      total_remaining: totalRemaining,
      debt_free_month: totalRemaining <= 0 ? opts.startMonth : null,
      debt_free_date: null,
      months_remaining: 0,
      debts: working.map(({ remaining: _r, ...rest }) => rest),
      monthly_unlocked: monthlyUnlocked,
      h2_unlocked_estimate: 0,
      bonus_months_in_year: bonusMonthsInYear,
    }
  }

  let debtFreeMonth: string | null = null
  let debtFreeDate: string | null = null
  let monthsUsed = 0

  for (let i = 0; i < maxMonths; i++) {
    const ym = addMonthsYM(opts.startMonth, i)
    const cycles = generateMonthCycles(ym, opts.streams)
    const fundedMap = fundedRunsByMonth.get(ym) ?? {}
    const proposals = computeMonthProposals({
      month: ym,
      cycles,
      fundedRunsByCycleKey: fundedMap,
      planItems: opts.planItems,
      phase: 'phase1',
      debts: working.map((d) => ({ name: d.name, remaining: d.remaining })),
    })

    for (const c of cycles) {
      if (c.role === 'ccb' || fundedMap[c.cycle_key]) continue
      const prop = proposals[c.cycle_key]
      if (!prop) continue
      for (const t of prop.transfers) {
        if (!t.debt_name) continue
        const target = working.find((d) => normKey(d.name) === normKey(t.debt_name))
        if (!target) continue
        target.remaining = round2(Math.max(0, target.remaining - t.amount))
        if (target.remaining <= 0.009 && !target.payoff_month) {
          target.payoff_month = ym
          target.payoff_date = c.pay_date
        }
      }
      if (!debtFreeMonth && working.every((d) => d.remaining <= 0.009)) {
        debtFreeMonth = ym
        debtFreeDate = c.pay_date
        monthsUsed = i + 1
      }
    }
    if (debtFreeMonth) break
  }

  let h2Unlocked = 0
  if (debtFreeMonth) {
    const freeYear = Number(debtFreeMonth.slice(0, 4))
    const freeMon = Number(debtFreeMonth.slice(5, 7))
    const monthsLeft = Math.max(0, 12 - freeMon)
    h2Unlocked = round2(monthsLeft * monthlyUnlocked)
    if (freeYear === Number(startYear) && goalStream) {
      for (const bm of bonusMonthsInYear) {
        if (bm > debtFreeMonth) h2Unlocked = round2(h2Unlocked + Number(goalStream.default_amount))
      }
    }
  }

  return {
    total_remaining: totalRemaining,
    debt_free_month: debtFreeMonth,
    debt_free_date: debtFreeDate,
    months_remaining: monthsUsed,
    debts: working.map(({ remaining: _r, ...rest }) => rest),
    monthly_unlocked: monthlyUnlocked,
    h2_unlocked_estimate: h2Unlocked,
    bonus_months_in_year: bonusMonthsInYear,
  }
}

/**
 * CRA RESP $50,000 lifetime cap & $14,000 unmatched cushion tracker for Option B
 * (full $334.67/mo CCB -> Noah's RESP).
 */
export function computeRespLifetime(opts: {
  lifetimeContributed: number
  currentYear: number
  startYear?: number
  monthlyContribution?: number
}): RespLifetimeStatus {
  const lifetimeLimit = 50000
  const careerMatchedTarget = 36000 // $36,000 × 20% = $7,200 max lifetime CESG
  const maxUnmatchedCushion = 14000
  const startYear = opts.startYear ?? 2024
  const monthly = opts.monthlyContribution ?? 334.67
  const annualContrib = round2(monthly * 12)
  const annualExcess = Math.max(0, round2(annualContrib - 2500))

  const contrib = round2(Math.max(0, opts.lifetimeContributed))
  const eligibleYears = Math.max(1, Math.min(18, opts.currentYear - startYear + 1))
  const matchedRoomToDate = Math.min(careerMatchedTarget, eligibleYears * 2500)
  const unmatchedUsed = round2(Math.max(0, contrib - matchedRoomToDate))
  const unmatchedRemaining = round2(Math.max(0, maxUnmatchedCushion - unmatchedUsed))

  let dialBackYear: number | null = null
  if (annualExcess > 0) {
    let u = unmatchedUsed
    let y = opts.currentYear
    for (let i = 0; i < 18; i++) {
      y += 1
      u = round2(u + annualExcess)
      if (u >= maxUnmatchedCushion) {
        dialBackYear = y
        break
      }
    }
  }

  return {
    lifetime_limit: lifetimeLimit,
    career_matched_target: careerMatchedTarget,
    max_unmatched_cushion: maxUnmatchedCushion,
    lifetime_contributed: contrib,
    lifetime_remaining: round2(Math.max(0, lifetimeLimit - contrib)),
    eligible_years: eligibleYears,
    matched_room_to_date: matchedRoomToDate,
    unmatched_used: unmatchedUsed,
    unmatched_remaining: unmatchedRemaining,
    annual_projected_excess: annualExcess,
    dial_back_year: dialBackYear,
    pct_of_lifetime: round2(Math.min(100, (contrib / lifetimeLimit) * 100)),
    pct_of_cushion: round2(Math.min(100, (unmatchedUsed / maxUnmatchedCushion) * 100)),
  }
}
