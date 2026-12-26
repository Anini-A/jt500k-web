import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildLookAhead, comparePlanToActual, suggestMoves, type SpendTx } from '../src/lib/foresight'
import { checkEngine } from '../src/lib/engineCheck'
import type { PaydayRunRecord } from '../src/lib/allocations'
import { LIVE_DEBTS, PLAN, STREAMS } from './fixtures'

const base = { startMonth: '2027-01', streams: STREAMS, planItems: PLAN, phase: 'phase1' as const, debts: LIVE_DEBTS }
const cents = (n: number) => Math.round(n * 100)

describe('foresight.buildLookAhead', () => {
  const a = buildLookAhead({ ...base, today: '2026-12-26', count: 8 })

  it('lists the next paydays in order, starting with AJ Pay on Dec 31', () => {
    assert.equal(a.paydays.length, 8)
    assert.equal(a.paydays[0].label, 'AJ Pay · Dec 31')
    assert.equal(a.paydays[0].days_away, 5)
    assert.deepEqual(a.paydays.map((p) => p.pay_date), [...a.paydays.map((p) => p.pay_date)].sort())
  })

  it('splits every payday into bills, living, saving and debt — to the cent', () => {
    for (const p of a.paydays) assert.equal(cents(p.bills + p.living + p.saving + p.to_debt), cents(p.income), p.label)
  })

  it('carries debt forward: Marcelle clears Dec 31, Landscaping on Feb 18', () => {
    assert.deepEqual(a.paydays[0].wipes, ['Marcelle computer'])
    assert.equal(a.paydays.find((p) => p.wipes.includes('Landscaping'))?.label, 'HF Pay · Feb 18')
  })

  it('lists bills due in the next two weeks with the payday that covers them', () => {
    const daycare = a.bills_soon.find((b) => b.name === 'Noah Daycare')
    assert.equal(daycare?.due_date, '2027-01-01')
    assert.equal(daycare?.funded_by, 'AJ Pay · Dec 31')
    assert.ok(a.bills_soon.every((b) => b.days_away >= 0 && b.days_away <= 14))
  })

  it('skips paydays already allocated', () => {
    const run: PaydayRunRecord = { month: '2027-01', cycle_key: 'jean_c1', stream_key: 'jean_living', pay_date: '2026-12-31', actual_income: 2800, status: 'funded', transfers: [{ item_id: 'x', name: 'x', category: 'x', bucket: 'x', amount: 2800, due_day: null, rule: '', debt_name: null, fund_id: null, registered_slot: null }] }
    const b = buildLookAhead({ ...base, today: '2026-12-26', runs: [run] })
    assert.equal(b.paydays[0].label, 'HF Pay · Jan 7')
  })

  it('flags a tight payday before it happens', () => {
    const heavy = PLAN.map((p) => (p.name === 'Mortgage' ? { ...p, monthly_amount: 2600 } : p))
    const b = buildLookAhead({ ...base, planItems: heavy, today: '2026-12-26' })
    const jan15 = b.paydays.find((p) => p.label === 'AJ Pay · Jan 15')!
    assert.ok(jan15.tight)
    assert.ok(!b.paydays[0].tight)
  })
})

describe('foresight.comparePlanToActual', () => {
  const tx = (date: string, category: string, amount: number, type = 'expense'): SpendTx => ({ date, category, amount, type })
  const spend = [
    tx('2027-01-03', 'Food', 300), tx('2027-01-09', 'Food', 380), // $680 by the 15th of $1,200 → on pace for ~$1,405
    tx('2027-01-12', 'Gifts', 120), // no line
    tx('2027-01-15', 'Housing', 1340 + 123.74), // mortgage + insurance, on plan
    tx('2027-01-10', 'Debt Repayment', 500), // not spending
    tx('2027-01-11', 'Paycheck', 2800, 'income'),
    tx('2026-12-30', 'Food', 999), // other month
  ]
  const pva = comparePlanToActual({ month: '2027-01', today: '2027-01-15', planItems: PLAN, phase: 'phase1', transactions: spend })
  const row = (c: string) => pva.rows.find((r) => r.category === c)!

  it('plans by category from the lines, leaving out debt, reserves and the RESP', () => {
    assert.equal(row('Food').planned, 1200)
    assert.equal(row('Housing').planned, 168 + 1340 + 123.74) // Housing / Maintenance goes to a reserve: excluded
    assert.ok(!pva.rows.some((r) => r.category === 'Debt Repayment' || r.category === 'AN Saving'))
  })

  it('counts only this month’s spending', () => {
    assert.equal(row('Food').actual, 680)
    assert.equal(pva.day, 15)
  })

  it('projects everyday spending at its pace, and bills at face value', () => {
    assert.equal(row('Food').status, 'watch')
    assert.ok(row('Food').projected > 1300 && row('Food').projected < 1500, String(row('Food').projected))
    assert.equal(row('Housing').status, 'ok')
  })

  it('calls out spending with no line', () => {
    assert.equal(row('Gifts').status, 'unplanned')
    assert.equal(pva.unplanned, 120)
  })

  it('is quiet before the month has data', () => {
    const empty = comparePlanToActual({ month: '2027-01', today: '2026-12-26', planItems: PLAN, phase: 'phase1', transactions: [] })
    assert.equal(empty.has_data, false)
    assert.equal(empty.day, 0)
    assert.ok(empty.rows.every((r) => r.status === 'ok'))
  })
})

describe('foresight.suggestMoves', () => {
  const ahead = buildLookAhead({ ...base, today: '2026-12-26' })
  const pva = comparePlanToActual({ month: '2027-01', today: '2026-12-26', planItems: PLAN, phase: 'phase1', transactions: [] })
  const common = { month: '2027-01', phase: 'phase1' as const, debts: LIVE_DEBTS, planItems: PLAN, funds: [], ahead, pva }

  it('suggests Stage 2 once debt is gone', () => {
    const m = suggestMoves({ ...common, debts: [] })
    assert.deepEqual(m.find((x) => x.id === 'stage-2')?.action, { kind: 'set_phase', phase: 'phase2' })
  })

  it('only suggests decisions — every move comes with something to do', () => {
    const m = suggestMoves({ ...common, debts: [], benchmarks: { Gifts: 133 }, funds: [{ id: 'f-emerg', name: 'Emergency', target_amount: 1, balance: 2 }] })
    assert.ok(m.length >= 3)
    assert.ok(m.every((x) => x.action && x.cta), JSON.stringify(m.filter((x) => !x.action)))
  })

  it('offers to pause a line feeding a reserve that is already full', () => {
    const m = suggestMoves({ ...common, funds: [{ id: 'f-emerg', name: 'Emergency', target_amount: 5000, balance: 5200 }] })
    const pause = m.find((x) => x.id.startsWith('full-f-emerg'))
    assert.deepEqual(pause?.action, { kind: 'update_line', item_id: 'p23', patch: { active: false } })
    assert.match(pause!.detail, /\$400 a month goes to what’s left for debt/)
  })

  it('suggests raising a line only after two months over', () => {
    const tx = (date: string, amount: number): SpendTx => ({ date, category: 'Food', amount, type: 'expense' })
    const dec = comparePlanToActual({ month: '2026-12', today: '2027-01-20', planItems: PLAN, phase: 'phase1', transactions: [tx('2026-12-10', 1400)] })
    const jan = comparePlanToActual({ month: '2027-01', today: '2027-01-20', planItems: PLAN, phase: 'phase1', transactions: [tx('2027-01-10', 1300)] })
    const once = suggestMoves({ ...common, pva: jan })
    assert.ok(!once.some((x) => x.id.startsWith('raise-')))
    const twice = suggestMoves({ ...common, pva: jan, lastPva: dec })
    const raise = twice.find((x) => x.id.startsWith('raise-'))
    assert.deepEqual(raise?.action, { kind: 'update_line', item_id: 'p16', patch: { monthly_amount: 1150 } }) // Groceries 1000 + avg(200, 100)
  })

  it('suggests a line for regular spending that has none', () => {
    const m = suggestMoves({ ...common, benchmarks: { Gifts: 133, Food: 1100, 'Debt Repayment': 900, Misc: 80 } })
    const add = m.filter((x) => x.action?.kind === 'add_line')
    assert.equal(add.length, 1)
    assert.deepEqual(add[0].action, { kind: 'add_line', draft: { name: 'Gifts', category: 'Gifts', monthly_amount: 140, split_rule: 'auto', phase: 'all', stream_key: 'household' } })
  })

  it('raises the engine check and short paydays first', () => {
    const heavy = PLAN.map((p) => (p.name === 'Mortgage' ? { ...p, monthly_amount: 4000 } : p))
    const check = checkEngine({ ...base, planItems: heavy })
    const a2 = buildLookAhead({ ...base, planItems: heavy, today: '2026-12-26' })
    const m = suggestMoves({ ...common, planItems: heavy, ahead: a2, check })
    assert.equal(m[0].tone, 'warn')
    assert.ok(m.some((x) => x.id.startsWith('short-')))
    assert.ok(m.some((x) => x.id.startsWith('check-')))
  })
})
