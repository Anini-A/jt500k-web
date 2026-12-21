import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  generateMonthCycles,
  computeCycleProposal,
  projectDebtPayoff,
  computeRespLifetime,
  pickUpNextCycle,
  type AllocationStream,
  type AllocationPlanItem,
  type DebtBalance,
} from '../src/lib/allocations'

const STREAMS: AllocationStream[] = [
  { id: 's1', key: 'jean_living', name: 'Jean Paycheque', owner: 'Jean', cadence: 'semi_monthly', default_amount: 2800, anchor_date: null, monthly_day: null, role: 'living', sort: 1, active: true },
  { id: 's2', key: 'henriette_goals', name: 'Henriette Paycheque', owner: 'Henriette', cadence: 'biweekly', default_amount: 1957.02, anchor_date: '2026-12-24', monthly_day: null, role: 'goals', sort: 2, active: true },
  { id: 's3', key: 'ccb', name: 'CCB (Noah RESP)', owner: 'Noah', cadence: 'monthly', default_amount: 334.67, anchor_date: null, monthly_day: 20, role: 'ccb', sort: 3, active: true },
]

const PLAN: AllocationPlanItem[] = [
  { id: 'p1', phase: 'all', stream_key: 'jean_living', name: 'Noah Daycare', category: 'Baby', bucket: 'Joint Chequing', monthly_amount: 200, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 10, active: true, notes: null },
  { id: 'p2', phase: 'all', stream_key: 'jean_living', name: 'Property Tax (TIPP)', category: 'Housing', bucket: 'Joint Chequing', monthly_amount: 168, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 11, active: true, notes: null },
  { id: 'p3', phase: 'all', stream_key: 'jean_living', name: 'Housing / Maintenance', category: 'Housing', bucket: 'Joint Chequing', monthly_amount: 100, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-home', linked_registered: null, sort: 12, active: true, notes: null },
  { id: 'p4', phase: 'all', stream_key: 'jean_living', name: 'Koodo Mobile', category: 'Utilities', bucket: 'Joint Chequing', monthly_amount: 39.20, due_day: 2, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 13, active: true, notes: null },
  { id: 'p5', phase: 'all', stream_key: 'jean_living', name: 'Gym', category: 'Health', bucket: 'Personal & Fun', monthly_amount: 73, due_day: 3, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 14, active: true, notes: null },
  { id: 'p6', phase: 'all', stream_key: 'jean_living', name: 'Subs', category: 'Subscriptions', bucket: 'Perso Chequing', monthly_amount: 30, due_day: 5, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 15, active: true, notes: null },
  { id: 'p7', phase: 'all', stream_key: 'jean_living', name: 'Internet', category: 'Utilities', bucket: 'Joint Chequing', monthly_amount: 56, due_day: 6, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 20, active: true, notes: null },
  { id: 'p8', phase: 'all', stream_key: 'jean_living', name: 'Term Insurance', category: 'Health', bucket: 'Joint Chequing', monthly_amount: 65.55, due_day: 8, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 21, active: true, notes: null },
  { id: 'p9', phase: 'all', stream_key: 'jean_living', name: 'Hydro', category: 'Utilities', bucket: 'Joint Chequing', monthly_amount: 270, due_day: 8, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 22, active: true, notes: null },
  { id: 'p10', phase: 'all', stream_key: 'jean_living', name: 'RBC fee', category: 'Utilities', bucket: 'Perso Chequing', monthly_amount: 20, due_day: 9, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 23, active: true, notes: null },
  { id: 'p11', phase: 'all', stream_key: 'jean_living', name: 'Mortgage', category: 'Housing', bucket: 'Joint Chequing', monthly_amount: 1340, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 30, active: true, notes: null },
  { id: 'p12', phase: 'all', stream_key: 'jean_living', name: 'Home Insurance', category: 'Housing', bucket: 'Joint Chequing', monthly_amount: 123.74, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 31, active: true, notes: null },
  { id: 'p13', phase: 'all', stream_key: 'jean_living', name: 'Water', category: 'Utilities', bucket: 'Joint Chequing', monthly_amount: 150, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 32, active: true, notes: null },
  { id: 'p14', phase: 'all', stream_key: 'jean_living', name: 'Fido', category: 'Utilities', bucket: 'Joint Chequing', monthly_amount: 109.78, due_day: 20, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 33, active: true, notes: null },
  { id: 'p15', phase: 'all', stream_key: 'jean_living', name: 'Car (MPI, gas, maint)', category: 'Transportation', bucket: 'Transpo', monthly_amount: 350, due_day: 22, split_rule: 'custom_c1', cycle_1_amount: 162.78, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 34, active: true, notes: null },
  { id: 'p16', phase: 'all', stream_key: 'jean_living', name: 'Groceries', category: 'Food', bucket: 'Food', monthly_amount: 1000, due_day: null, split_rule: 'custom_c1', cycle_1_amount: 600, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 40, active: true, notes: null },
  { id: 'p17', phase: 'all', stream_key: 'jean_living', name: 'Eating Out', category: 'Food', bucket: 'Food', monthly_amount: 200, due_day: null, split_rule: '50_50', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 41, active: true, notes: null },
  { id: 'p18', phase: 'all', stream_key: 'jean_living', name: 'Uber', category: 'Transportation', bucket: 'Transpo', monthly_amount: 50, due_day: null, split_rule: '50_50', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 50, active: true, notes: null },
  { id: 'p19', phase: 'all', stream_key: 'jean_living', name: 'Noah Expenses', category: 'Baby', bucket: 'Joint Chequing', monthly_amount: 300, due_day: null, split_rule: '50_50', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 60, active: true, notes: null },
  { id: 'p20', phase: 'all', stream_key: 'jean_living', name: 'Fun Jean', category: 'Fun Money', bucket: 'Personal & Fun', monthly_amount: 200, due_day: null, split_rule: '50_50', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 70, active: true, notes: null },
  { id: 'p21', phase: 'all', stream_key: 'jean_living', name: 'Fun Henriette', category: 'Fun Money', bucket: 'Personal & Fun', monthly_amount: 200, due_day: null, split_rule: '50_50', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 71, active: true, notes: null },
  { id: 'p22', phase: 'all', stream_key: 'jean_living', name: 'HF Personal Care', category: 'Personal', bucket: 'Personal & Fun', monthly_amount: 250, due_day: null, split_rule: 'cycle_1', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 80, active: true, notes: null },
  { id: 'p23', phase: 'all', stream_key: 'jean_living', name: 'Emergency Buffer', category: 'Emergency fund', bucket: 'Emergency HISA', monthly_amount: 400, due_day: null, split_rule: 'flex_remainder', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-emerg', linked_registered: null, sort: 90, active: true, notes: null },
  { id: 'p24', phase: 'phase1', stream_key: 'henriette_goals', name: 'RBC Loan (Dad support)', category: 'Debt Repayment', bucket: 'RBC Loan', monthly_amount: 282, due_day: 2, split_rule: '50_50', cycle_1_amount: null, linked_debt_name: 'HF RBC Loan - Dad support', linked_fund_id: null, linked_registered: null, sort: 100, active: true, notes: null },
  { id: 'p25', phase: 'phase1', stream_key: 'henriette_goals', name: 'JH Margin Snowball', category: 'Debt Repayment', bucket: 'JH Margin', monthly_amount: 3632.04, due_day: null, split_rule: 'debt_snowball', cycle_1_amount: null, linked_debt_name: '*snowball*', linked_fund_id: null, linked_registered: null, sort: 25, active: true, notes: null },
  { id: 'p26', phase: 'all', stream_key: 'ccb', name: 'Noah RESP (CCB)', category: 'AN Saving', bucket: 'Noah RESP', monthly_amount: 334.67, due_day: 20, split_rule: 'monthly', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: 'Noah:RESP', sort: 26, active: true, notes: null },
]

const LIVE_DEBTS: DebtBalance[] = [
  { name: 'HF RBC Loan - Dad support', remaining: 789.34 },
  { name: 'JH Margin - Marcelle computer', remaining: 442.76 },
  { name: 'JH Margin - Land purchase Jacqueville 🇨🇮', remaining: 3722.00 },
  { name: 'JH Margin - Landscaping', remaining: 5200.85 },
  { name: 'JH Margin - HF dad support', remaining: 7800.00 },
]

describe('allocations.generateMonthCycles', () => {
  it('stages Jan 2027 Cycle 1 on Dec 31, 2026 and finds April & September 2027 bonus months', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const c1 = jan.find((c) => c.cycle_key === 'jean_c1')!
    assert.equal(c1.pay_date, '2026-12-31')
    assert.equal(c1.short_label, 'AJ Pay · Dec 31')
    const h = jan.filter((c) => c.role === 'goals')
    assert.deepEqual(h.map((x) => x.pay_date), ['2027-01-07', '2027-01-21'])
    assert.equal(h[0].short_label, 'HF Pay · Jan 7')
    const ccb = jan.find((c) => c.role === 'ccb')!
    assert.equal(ccb.short_label, 'CCB · Jan 20')

    const apr = generateMonthCycles('2027-04', STREAMS).filter((c) => c.role === 'goals')
    assert.equal(apr.length, 3)
    assert.equal(apr[2].is_bonus_paycheque, true)
    assert.deepEqual(apr.map((x) => x.pay_date), ['2027-04-01', '2027-04-15', '2027-04-29'])

    const sep = generateMonthCycles('2027-09', STREAMS).filter((c) => c.role === 'goals')
    assert.equal(sep.length, 3)
    assert.deepEqual(sep.map((x) => x.pay_date), ['2027-09-02', '2027-09-16', '2027-09-30'])

    const upNext = pickUpNextCycle('2026-12-20', jan, new Set())
    assert.equal(upNext?.cycle_key, 'jean_c1')
  })
})

describe('allocations.computeCycleProposal', () => {
  it('balances both Jan 2027 living cycles under $2,800 and flexes Emergency Buffer automatically', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const c1 = computeCycleProposal({ cycle: jan.find((c) => c.cycle_key === 'jean_c1')!, actualIncome: 2800, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })
    assert.equal(c1.core_subtotal, 2509.53)
    assert.equal(c1.flex_amount, 290.47)
    assert.equal(c1.shortfall, 0)

    const c2 = computeCycleProposal({ cycle: jan.find((c) => c.cycle_key === 'jean_c2')!, actualIncome: 2800, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })
    assert.equal(c2.core_subtotal, 2785.74)
    assert.equal(c2.flex_amount, 14.26)
    assert.equal(c2.shortfall, 0)

    // Lower Jan CPP/EI reset paycheque surfaces shortfall cleanly on Cycle 2
    const c2Low = computeCycleProposal({ cycle: jan.find((c) => c.cycle_key === 'jean_c2')!, actualIncome: 2769.66, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })
    assert.equal(c2Low.shortfall, 16.08)
    assert.equal(c2Low.flex_amount, 0)
  })

  it('spills mid-paycheque snowball overflow from Marcelle computer to Land Jacqueville on Jan 7', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const h1 = jan.find((c) => c.cycle_key === 'henriette_1')!
    const prop = computeCycleProposal({ cycle: h1, actualIncome: 1957.02, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })
    const rbc = prop.transfers.find((t) => t.debt_name === 'HF RBC Loan - Dad support')!
    const marcelle = prop.transfers.find((t) => t.debt_name === 'JH Margin - Marcelle computer')!
    const land = prop.transfers.find((t) => t.debt_name?.includes('Land purchase'))!
    assert.equal(rbc.amount, 141)
    assert.equal(marcelle.amount, 442.76)
    assert.equal(marcelle.wipes_out_debt, true)
    assert.equal(land.amount, 1373.26)
    assert.equal(land.wipes_out_debt, false)
  })
})

describe('allocations.projectDebtPayoff & computeRespLifetime', () => {
  it('projects non-mortgage debt-free in May 2027 and surfaces April & September bonus months', () => {
    const proj = projectDebtPayoff({ startMonth: '2027-01', streams: STREAMS, planItems: PLAN, debts: LIVE_DEBTS })
    assert.equal(proj.debt_free_month, '2027-05')
    assert.deepEqual(proj.bonus_months_in_year, ['2027-04', '2027-09'])
    const rbc = proj.debts.find((d) => d.name === 'HF RBC Loan - Dad support')!
    assert.equal(rbc.payoff_month, '2027-03')
  })

  it('computes Noah RESP $50K lifetime cap and $14K unmatched cushion accurately', () => {
    const status = computeRespLifetime({ lifetimeContributed: 15137.34, currentYear: 2026, startYear: 2024, monthlyContribution: 334.67 })
    assert.equal(status.eligible_years, 3)
    assert.equal(status.matched_room_to_date, 7500)
    assert.equal(status.unmatched_used, 7637.34)
    assert.equal(status.unmatched_remaining, 6362.66)
    assert.equal(status.dial_back_year, 2031)
  })
})
