// Pure allocation-first scheduling, payday split, snowball waterfall,
// debt-free trajectory, and RESP lifetime cushion math. Zero DB deps.

export const ALLOCATION_START_MONTH = '2027-01'
export const HISTORY_CUTOVER_DATE = '2026-12-31'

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
  is_flex?: boolean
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
  min_due_day: number | null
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
  const cycles: PaydayCycle[] = []

  for (const s of active) {
    if (s.cadence === 'semi_monthly') {
      // Cycle 1: funded by last weekday of PRIOR month (e.g. 2026-12-31 funds Jan 1–14, 2027)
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
        coverage_label: `Covers ${monthShortLabel(month)} 1–14 living & bills`,
        pay_date: c1Date,
        default_amount: Number(s.default_amount),
        is_bonus_paycheque: false,
        cycle_index: 1,
      })

      // Cycle 2: funded by 15th (or prior Friday)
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
        coverage_label: `Covers ${monthShortLabel(month)} 15–${dim} living & bills`,
        pay_date: c2Date,
        default_amount: Number(s.default_amount),
        is_bonus_paycheque: false,
        cycle_index: 2,
      })
    } else if (s.cadence === 'biweekly') {
      const anchor = s.anchor_date || '2026-12-24'
      let cursor = anchor
      // Step cursor safely backward before startOfMonth if needed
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
          coverage_label: isBonus
            ? '3rd paycheque bonus · 100% accelerates goal'
            : 'Debt paydown (smallest balance first)',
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

  return cycles.sort((a, b) => (a.pay_date < b.pay_date ? -1 : a.pay_date > b.pay_date ? 1 : a.cycle_index - b.cycle_index))
}

/** Find the earliest unfunded cycle across target months, starting at 2027-01. */
export function pickUpNextCycle(
  todayISO: string,
  cycles: PaydayCycle[],
  fundedKeys: Set<string>,
): PaydayCycle | null {
  const ordered = [...cycles].sort((a, b) => (a.pay_date < b.pay_date ? -1 : a.pay_date > b.pay_date ? 1 : a.cycle_index - b.cycle_index))
  if (todayISO <= HISTORY_CUTOVER_DATE) {
    const firstJan = ordered.find((c) => c.month === ALLOCATION_START_MONTH && !fundedKeys.has(`${c.month}:${c.cycle_key}`))
    if (firstJan) return firstJan
  }
  const unfunded = ordered.filter((c) => !fundedKeys.has(`${c.month}:${c.cycle_key}`))
  return unfunded[0] ?? ordered[0] ?? null
}

/** Aggregate transfer lines into bank destination buckets. */
export function aggregateBuckets(transfers: TransferLine[]): BucketSummary[] {
  const map = new Map<string, BucketSummary>()
  for (const t of transfers) {
    if (t.amount <= 0) continue
    const key = t.bucket.trim()
    const existing = map.get(key)
    if (!existing) {
      map.set(key, {
        bucket: key,
        amount: round2(t.amount),
        items: [t],
        debt_name: t.debt_name,
        fund_id: t.fund_id,
        registered_slot: t.registered_slot,
        is_flex: !!t.is_flex,
        min_due_day: t.due_day,
      })
    } else {
      existing.amount = round2(existing.amount + t.amount)
      existing.items.push(t)
      if (!existing.debt_name && t.debt_name) existing.debt_name = t.debt_name
      if (!existing.fund_id && t.fund_id) existing.fund_id = t.fund_id
      if (!existing.registered_slot && t.registered_slot) existing.registered_slot = t.registered_slot
      if (t.is_flex) existing.is_flex = true
      if (t.due_day != null && (existing.min_due_day == null || t.due_day < existing.min_due_day)) {
        existing.min_due_day = t.due_day
      }
    }
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
}

/**
 * Compute proposed transfers for a single payday cycle given actual income,
 * plan items, active phase, and live remaining debt balances.
 */
export function computeCycleProposal(opts: {
  cycle: PaydayCycle
  actualIncome: number
  planItems: AllocationPlanItem[]
  phase: AllocationPhase
  debts: DebtBalance[]
}): CycleProposal {
  const { cycle, planItems, phase } = opts
  const income = Math.max(0, round2(opts.actualIncome))
  const items = [...planItems]
    .filter((i) => i.active && i.stream_key === cycle.stream_key && (i.phase === 'all' || i.phase === phase))
    .sort((a, b) => a.sort - b.sort)

  const liveDebts = opts.debts.map((d) => ({ name: d.name, remaining: Math.max(0, round2(d.remaining)) }))
  const findDebt = (name: string | null) => liveDebts.find((d) => normKey(d.name) === normKey(name))

  const transfers: TransferLine[] = []
  let flexItems: AllocationPlanItem[] = []
  let snowballItem: AllocationPlanItem | null = null
  let phase2Ready = false

  if (cycle.role === 'living') {
    for (const it of items) {
      if (it.split_rule === 'flex_remainder') {
        flexItems.push(it)
        continue
      }
      let amt = 0
      let rule = ''
      if (it.split_rule === 'auto') {
        if (it.due_day != null && it.due_day < 15) {
          amt = cycle.cycle_index === 1 ? it.monthly_amount : 0
          rule = `Due day ${it.due_day} → Cycle 1`
        } else if (it.due_day != null && it.due_day >= 15) {
          amt = cycle.cycle_index === 2 ? it.monthly_amount : 0
          rule = `Due day ${it.due_day} → Cycle 2`
        } else {
          amt = round2(it.monthly_amount / 2)
          rule = '50 / 50 split'
        }
      } else if (it.split_rule === 'cycle_1') {
        amt = cycle.cycle_index === 1 ? it.monthly_amount : 0
        rule = 'Cycle 1 only'
      } else if (it.split_rule === 'cycle_2') {
        amt = cycle.cycle_index === 2 ? it.monthly_amount : 0
        rule = 'Cycle 2 only'
      } else if (it.split_rule === 'custom_c1') {
        const c1 = round2(it.cycle_1_amount ?? it.monthly_amount / 2)
        amt = cycle.cycle_index === 1 ? c1 : round2(Math.max(0, it.monthly_amount - c1))
        rule = cycle.cycle_index === 1 ? 'Weighted C1' : 'Weighted C2'
      } else if (it.split_rule === '50_50') {
        amt = round2(it.monthly_amount / 2)
        rule = '50 / 50 split'
      } else {
        amt = round2(it.monthly_amount / 2)
        rule = it.split_rule
      }
      amt = round2(amt)
      if (amt > 0) {
        transfers.push({
          item_id: it.id,
          name: it.name,
          category: it.category,
          bucket: it.bucket,
          amount: amt,
          due_day: it.due_day,
          rule,
          debt_name: it.linked_debt_name,
          fund_id: it.linked_fund_id,
          registered_slot: it.linked_registered,
        })
      }
    }

    const coreSubtotal = round2(transfers.reduce((s, t) => s + t.amount, 0))
    const remainder = round2(income - coreSubtotal)
    const flexAmount = Math.max(0, remainder)
    const shortfall = remainder < 0 ? Math.abs(remainder) : 0

    if (flexItems.length > 0 && flexAmount > 0) {
      const f = flexItems[0]
      transfers.push({
        item_id: f.id,
        name: f.name,
        category: f.category,
        bucket: f.bucket,
        amount: flexAmount,
        due_day: null,
        rule: 'Auto remainder valve',
        debt_name: null,
        fund_id: f.linked_fund_id,
        registered_slot: null,
        is_flex: true,
      })
    }

    const headlineNote = shortfall > 0
      ? `Short by $${shortfall.toFixed(2)} — cover gap from Emergency HISA or trim flexible buckets.`
      : flexAmount > 0
        ? `All covered · $${flexAmount.toFixed(2)} flows automatically to Emergency HISA.`
        : 'All core bills & buckets exactly covered.'

    return {
      cycle,
      actual_income: income,
      core_subtotal: coreSubtotal,
      flex_amount: flexAmount,
      shortfall,
      unallocated: flexItems.length > 0 ? 0 : flexAmount,
      transfers,
      buckets: aggregateBuckets(transfers),
      phase2_ready: false,
      headline_note: headlineNote,
    }
  }

  if (cycle.role === 'goals') {
    const reservedDebtNames = new Set<string>()
    for (const it of items) {
      if (it.split_rule === 'flex_remainder') {
        flexItems.push(it)
        continue
      }
      if (it.split_rule === 'debt_snowball' || it.linked_debt_name === '*snowball*') {
        snowballItem = it
        continue
      }

      // Fixed debt payment or fixed Phase 2 TFSA/Travel contribution
      let target = 0
      if (it.linked_debt_name) {
        reservedDebtNames.add(normKey(it.linked_debt_name))
        target = cycle.is_bonus_paycheque ? 0 : round2(it.monthly_amount / 2)
        const d = findDebt(it.linked_debt_name)
        if (!d || d.remaining <= 0) {
          target = 0
        } else if (target > d.remaining) {
          target = d.remaining
        }
        if (target > 0 && d) {
          const wipes = target >= d.remaining - 0.009
          d.remaining = round2(Math.max(0, d.remaining - target))
          transfers.push({
            item_id: it.id,
            name: it.name,
            category: it.category,
            bucket: it.bucket,
            amount: target,
            due_day: it.due_day,
            rule: wipes ? 'Final payoff!' : 'Fixed debt payment',
            debt_name: d.name,
            fund_id: it.linked_fund_id,
            registered_slot: it.linked_registered,
            wipes_out_debt: wipes,
          })
        }
      } else {
        // Phase 2 non-debt lines (TFSA / Travel) — bonus 3rd paycheque sends 100% to flex
        target = cycle.is_bonus_paycheque ? 0 : round2(it.monthly_amount / 2)
        if (target > 0) {
          transfers.push({
            item_id: it.id,
            name: it.name,
            category: it.category,
            bucket: it.bucket,
            amount: target,
            due_day: it.due_day,
            rule: '50 / 50 Phase 2',
            debt_name: null,
            fund_id: it.linked_fund_id,
            registered_slot: it.linked_registered,
          })
        }
      }
    }

    const allocatedBeforePool = round2(transfers.reduce((s, t) => s + t.amount, 0))
    let poolLeft = round2(income - allocatedBeforePool)
    const shortfall = poolLeft < 0 ? Math.abs(poolLeft) : 0
    if (poolLeft < 0) poolLeft = 0

    if (snowballItem && poolLeft > 0) {
      // Smallest balance first waterfall (excluding reserved fixed-payment debt like RBC Loan)
      const candidates = liveDebts
        .filter((d) => d.remaining > 0 && !reservedDebtNames.has(normKey(d.name)))
        .sort((a, b) => a.remaining - b.remaining)

      for (const d of candidates) {
        if (poolLeft <= 0) break
        const pay = round2(Math.min(poolLeft, d.remaining))
        const wipes = pay >= d.remaining - 0.009
        d.remaining = round2(Math.max(0, d.remaining - pay))
        poolLeft = round2(poolLeft - pay)
        transfers.push({
          item_id: snowballItem.id,
          name: d.name,
          category: snowballItem.category,
          bucket: snowballItem.bucket,
          amount: pay,
          due_day: null,
          rule: wipes ? 'Snowball payoff!' : 'Snowball target',
          debt_name: d.name,
          fund_id: null,
          registered_slot: null,
          wipes_out_debt: wipes,
        })
      }

      // If every snowball debt is $0, also check any remaining reserved debt (e.g. bonus pay finishes RBC Loan)
      if (poolLeft > 0) {
        const leftoverReserved = liveDebts
          .filter((d) => d.remaining > 0)
          .sort((a, b) => a.remaining - b.remaining)
        for (const d of leftoverReserved) {
          if (poolLeft <= 0) break
          const pay = round2(Math.min(poolLeft, d.remaining))
          const wipes = pay >= d.remaining - 0.009
          d.remaining = round2(Math.max(0, d.remaining - pay))
          poolLeft = round2(poolLeft - pay)
          transfers.push({
            item_id: snowballItem.id,
            name: d.name,
            category: snowballItem.category,
            bucket: d.name.toLowerCase().includes('rbc') ? 'RBC Loan' : snowballItem.bucket,
            amount: pay,
            due_day: null,
            rule: wipes ? 'Final debt wiped out!' : 'Debt rollover',
            debt_name: d.name,
            fund_id: null,
            registered_slot: null,
            wipes_out_debt: wipes,
          })
        }
      }

      const anyDebtLeft = liveDebts.some((d) => d.remaining > 0.009)
      if (!anyDebtLeft) phase2Ready = true

      if (poolLeft > 0) {
        // Overflow after all debts hit $0 routes straight to Emergency HISA (Phase 2 trigger)
        const emergencyFund = planItems.find((p) => p.linked_fund_id && /emergency/i.test(p.name))?.linked_fund_id ?? null
        transfers.push({
          item_id: null,
          name: 'Debt-Free Overflow → Emergency HISA',
          category: 'Emergency fund',
          bucket: 'Emergency HISA',
          amount: poolLeft,
          due_day: null,
          rule: 'Debt-free surplus',
          debt_name: null,
          fund_id: emergencyFund,
          registered_slot: null,
          is_flex: true,
          is_overflow: true,
        })
        poolLeft = 0
      }
    } else if (flexItems.length > 0 && poolLeft > 0) {
      const f = flexItems[0]
      transfers.push({
        item_id: f.id,
        name: f.name,
        category: f.category,
        bucket: f.bucket,
        amount: poolLeft,
        due_day: null,
        rule: cycle.is_bonus_paycheque ? 'Bonus 3rd paycheque surge' : 'Auto remainder valve',
        debt_name: null,
        fund_id: f.linked_fund_id,
        registered_slot: f.linked_registered,
        is_flex: true,
      })
      poolLeft = 0
    }

    const wipedNames = transfers.filter((t) => t.wipes_out_debt).map((t) => t.name.replace(/^JH Margin - /i, ''))
    const headlineNote = shortfall > 0
      ? `Paycheque is $${shortfall.toFixed(2)} below scheduled goal transfers.`
      : phase2Ready
        ? `🎉 Debt-Free milestone reached! Remaining surplus routes to Emergency HISA.`
        : wipedNames.length > 0
          ? `Wipes out ${wipedNames.join(' + ')} in this paycheque!`
          : cycle.is_bonus_paycheque
            ? `✨ Bonus 3rd paycheque month — 100% accelerates your goal!`
            : `Full stream deployed toward ${phase === 'phase1' ? 'debt payoff' : 'TFSAs, Travel & Emergency HISA'}.`

    return {
      cycle,
      actual_income: income,
      core_subtotal: allocatedBeforePool,
      flex_amount: round2(transfers.filter((t) => t.is_flex).reduce((s, t) => s + t.amount, 0)),
      shortfall,
      unallocated: poolLeft,
      transfers,
      buckets: aggregateBuckets(transfers),
      phase2_ready: phase2Ready,
      headline_note: headlineNote,
    }
  }

  // CCB monthly stream (Option B: 100% -> Noah RESP)
  if (items.length > 0 && income > 0) {
    const it = items[0]
    transfers.push({
      item_id: it.id,
      name: it.name,
      category: it.category,
      bucket: it.bucket,
      amount: income,
      due_day: it.due_day,
      rule: 'Option B · Full CCB → RESP',
      debt_name: null,
      fund_id: it.linked_fund_id,
      registered_slot: it.linked_registered,
    })
  }
  return {
    cycle,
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

/**
 * Simulate month-by-month debt payoff from startMonth using real biweekly paydays.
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
  const fundedKeys = new Set((opts.fundedRuns ?? []).filter((r) => r.status === 'funded').map((r) => `${r.month}:${r.cycle_key}`))
  const monthlyUnlocked = round2((Number(goalStream?.default_amount) || 1957.02) * 2)

  // Bonus 3-paycheque months in the start year
  const startYear = opts.startMonth.slice(0, 4)
  const bonusMonthsInYear: string[] = []
  for (let m = 1; m <= 12; m++) {
    const ym = `${startYear}-${pad2(m)}`
    const cycs = generateMonthCycles(ym, opts.streams)
    if (cycs.some((c) => c.role === 'goals' && c.is_bonus_paycheque)) bonusMonthsInYear.push(ym)
  }

  if (!goalStream || totalRemaining <= 0) {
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
    const cycles = generateMonthCycles(ym, [goalStream])
    for (const c of cycles) {
      if (fundedKeys.has(`${ym}:${c.cycle_key}`)) continue
      const prop = computeCycleProposal({
        cycle: c,
        actualIncome: c.default_amount,
        planItems: opts.planItems,
        phase: 'phase1',
        debts: working.map((d) => ({ name: d.name, remaining: d.remaining })),
      })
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

  // Estimate cash flow unlocked for remainder of the calendar year after debtFreeMonth
  let h2Unlocked = 0
  if (debtFreeMonth) {
    const freeYear = Number(debtFreeMonth.slice(0, 4))
    const freeMon = Number(debtFreeMonth.slice(5, 7))
    const monthsLeft = Math.max(0, 12 - freeMon)
    h2Unlocked = round2(monthsLeft * monthlyUnlocked)
    if (freeYear === Number(startYear)) {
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

  // Project forward: which calendar year hits the $14,000 unmatched ceiling?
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
