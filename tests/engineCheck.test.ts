import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { checkEngine, type EngineIssue } from '../src/lib/engineCheck'
import type { AllocationPlanItem, AllocationStream, DebtBalance, SplitRule } from '../src/lib/allocations'
import { LIVE_DEBTS, PLAN, STREAMS } from './fixtures'

/** Deterministic PRNG so a failing seed can be replayed. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Broken rules — never allowed, however the plan or the pay looks. */
const NEVER = new Set(['leak', 'bad_amount', 'late_bill', 'wrong_payday', 'wrong_stage', 'overpaid_debt', 'ccb', 'overfunded', 'idle_cash'])

const show = (xs: EngineIssue[]) => xs.slice(0, 5).map((i) => `${i.kind} ${i.month} ${i.message}`).join('\n')

function randomHousehold(seed: number) {
  const r = rng(seed)
  const scale = 0.6 + r() * 0.8 // pay from 60% to 140% of today
  const people = STREAMS.filter((s) => s.role !== 'ccb').map((s) => s.key)
  const rules: SplitRule[] = ['auto', 'auto', 'auto', '50_50', 'cycle_1', 'cycle_2', 'custom_c1']
  const plan: AllocationPlanItem[] = PLAN.map((p) => {
    if (p.stream_key === 'ccb' || p.split_rule === 'debt_snowball' || p.split_rule === 'flex_remainder') return p
    const q = { ...p, monthly_amount: Math.round(p.monthly_amount * (0.5 + r()) * 100) / 100 }
    const roll = r()
    if (roll < 0.15) q.stream_key = people[Math.floor(r() * people.length)]
    if (roll > 0.1 && roll < 0.3) q.due_day = 1 + Math.floor(r() * 31)
    else if (roll < 0.4 && q.due_day == null) {
      q.split_rule = rules[Math.floor(r() * rules.length)]
      if (q.split_rule === 'custom_c1') q.cycle_1_amount = Math.round(q.monthly_amount * r())
    }
    return q
  })
  const debts: DebtBalance[] = LIVE_DEBTS.map((d) => ({ ...d, remaining: Math.round(d.remaining * r() * 2 * 100) / 100 }))
  const streams: AllocationStream[] = STREAMS.map((s) => ({ ...s, default_amount: Math.round(s.default_amount * scale * 100) / 100 }))
  return { plan, debts, streams }
}

describe('engineCheck · the 2027 plan, every payday of the year', () => {
  const year = checkEngine({ startMonth: '2027-01', streams: STREAMS, planItems: PLAN, debts: LIVE_DEBTS, phase: 'phase1' })

  it('breaks no rule on any of the 62 paydays', () => {
    assert.equal(year.paydays, 62)
    assert.deepEqual(year.issues, [], show(year.issues))
  })

  it('clears every debt in May and runs Stage 2 from June', () => {
    assert.equal(year.debt_free_month, '2027-05')
    assert.equal(year.stage2_month, '2027-06')
    assert.equal(year.summary[4].debt_left, 0)
    assert.ok(year.summary.slice(5).every((m) => m.phase === 'phase2'))
  })

  it('accounts for every dollar that comes in, every month', () => {
    for (const m of year.summary) {
      assert.equal(Math.round((m.to_lines + m.to_debt + m.swept) * 100), Math.round(m.income * 100), m.month)
    }
    const income = year.summary.reduce((s, m) => s + m.income, 0)
    assert.equal(Math.round(income * 100) / 100, 122098.56) // 10 × $9,848.71 + 2 bonus months × $11,805.73
  })

  it('also holds when starting in Stage 2', () => {
    const r = checkEngine({ startMonth: '2027-01', streams: STREAMS, planItems: PLAN, debts: LIVE_DEBTS, phase: 'phase2' })
    assert.deepEqual(r.issues, [], show(r.issues))
  })

  it('holds for a lighter month: one HF pay 25% short', () => {
    const r = checkEngine({
      startMonth: '2027-01', streams: STREAMS, planItems: PLAN, debts: LIVE_DEBTS, phase: 'phase1',
      incomeFor: (month, key, amt) => (month === '2027-03' && key === 'henriette_c1' ? amt * 0.75 : amt),
    })
    assert.deepEqual(r.issues.filter((i) => NEVER.has(i.kind)), [], show(r.issues))
  })
})

describe('engineCheck · stress: 300 random households × both stages × 12 months', () => {
  it('never breaks a hard rule — whatever the pay, plan or debt', () => {
    const broken: string[] = []
    for (let seed = 1; seed <= 300; seed++) {
      const { plan, debts, streams } = randomHousehold(seed)
      for (const phase of ['phase1', 'phase2'] as const) {
        const res = checkEngine({ startMonth: '2027-01', streams, planItems: plan, debts, phase })
        for (const i of res.issues) if (NEVER.has(i.kind)) broken.push(`seed ${seed} ${phase}: ${i.kind} ${i.month} ${i.message}`)
      }
    }
    assert.deepEqual(broken.slice(0, 5), [])
  })

  it('only comes up short when the plan really is more than the pay', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { plan, debts, streams } = randomHousehold(seed)
      const res = checkEngine({ startMonth: '2027-01', streams, planItems: plan, debts, phase: 'phase1' })
      for (const m of res.summary) {
        const short = res.issues.filter((i) => i.month === m.month && i.kind === 'underfunded')
        if (short.length === 0) continue
        // A line misses money only in a tight month: a payday came up short, or it's a "when there's room" line.
        const tight = m.shortfall > 0 || short.every((i) => plan.some((p) => i.line?.includes(p.name) && p.linked_debt_name && p.due_day == null))
        assert.ok(tight, `seed ${seed} ${m.month}: ${show(short)}`)
      }
    }
  })
})

describe('engineCheck · catches a broken plan (so a green check means something)', () => {
  it('flags a payday asked for more than it brings in', () => {
    const big = PLAN.map((p) => (p.name === 'Mortgage' ? { ...p, monthly_amount: 6000 } : p))
    const r = checkEngine({ startMonth: '2027-01', months: 1, streams: STREAMS, planItems: big, debts: LIVE_DEBTS, phase: 'phase1' })
    assert.ok(r.issues.some((i) => i.kind === 'shortfall'))
  })

  it("flags a bill tied to HF's pay that's due before HF's first payday", () => {
    const early = PLAN.map((p) => (p.name === 'Koodo Mobile' ? { ...p, stream_key: 'henriette_goals' } : p))
    const r = checkEngine({ startMonth: '2027-01', months: 1, streams: STREAMS, planItems: early, debts: LIVE_DEBTS, phase: 'phase1' })
    assert.ok(r.issues.some((i) => i.kind === 'unreachable_due' && i.line === 'Koodo Mobile'), show(r.issues))
  })

  it("keeps a per-person line on that person's paydays, even when a payday is tight", () => {
    const tight = PLAN.map((p) => (p.name === 'Fun Money - Jean' ? { ...p, stream_key: 'jean_living', monthly_amount: 2400 } : p))
    const r = checkEngine({ startMonth: '2027-01', months: 3, streams: STREAMS, planItems: tight, debts: LIVE_DEBTS, phase: 'phase1' })
    assert.ok(!r.issues.some((i) => i.kind === 'wrong_payday'), show(r.issues))
  })
})
