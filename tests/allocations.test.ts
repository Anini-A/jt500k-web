import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyBucketAdjustments,
  computeMonthProposals,
  computeRespLifetime,
  generateMonthCycles,
  pickActiveAllocationMonth,
  pickUpNextCycle,
  projectDebtPayoff,
  round2,
  type AllocationPlanItem,
  type AllocationStream,
  type DebtBalance,
} from '../src/lib/allocations'

const STREAMS: AllocationStream[] = [
  { id: 's1', key: 'jean_living', name: 'Jean Paycheque', owner: 'Jean', cadence: 'semi_monthly', default_amount: 2800, anchor_date: null, monthly_day: null, role: 'living', sort: 1, active: true },
  { id: 's2', key: 'henriette_goals', name: 'Henriette Paycheque', owner: 'Henriette', cadence: 'biweekly', default_amount: 1957.02, anchor_date: '2026-12-24', monthly_day: null, role: 'goals', sort: 2, active: true },
  { id: 's3', key: 'ccb', name: 'CCB (Noah RESP)', owner: 'Noah', cadence: 'monthly', default_amount: 334.67, anchor_date: null, monthly_day: 20, role: 'ccb', sort: 3, active: true },
]

const PLAN: AllocationPlanItem[] = [
  // Bills Hub ($2,895.27/mo — includes Gym, Home Maint moved to HISA)
  { id: 'p1', phase: 'all', stream_key: 'household', name: 'Noah Daycare', category: 'Baby', bucket: 'Bills Hub', monthly_amount: 200, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 10, active: true, notes: null },
  { id: 'p2', phase: 'all', stream_key: 'household', name: 'Property Tax (TIPP)', category: 'Housing', bucket: 'Bills Hub', monthly_amount: 168, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 11, active: true, notes: null },
  { id: 'p4', phase: 'all', stream_key: 'household', name: 'Koodo Mobile', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 39.20, due_day: 2, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 13, active: true, notes: null },
  { id: 'p5', phase: 'all', stream_key: 'household', name: 'Gym Membership', category: 'Health', bucket: 'Bills Hub', monthly_amount: 73, due_day: 3, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 14, active: true, notes: null },
  { id: 'p7', phase: 'all', stream_key: 'household', name: 'Internet (Shaw)', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 56, due_day: 6, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 20, active: true, notes: null },
  { id: 'p8', phase: 'all', stream_key: 'household', name: 'Term Insurance (PolicyMe)', category: 'Health', bucket: 'Bills Hub', monthly_amount: 65.55, due_day: 8, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 21, active: true, notes: null },
  { id: 'p9', phase: 'all', stream_key: 'household', name: 'Manitoba Hydro', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 270, due_day: 8, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 22, active: true, notes: null },
  { id: 'p11', phase: 'all', stream_key: 'household', name: 'Mortgage', category: 'Housing', bucket: 'Bills Hub', monthly_amount: 1340, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 30, active: true, notes: null },
  { id: 'p12', phase: 'all', stream_key: 'household', name: 'Home Insurance', category: 'Housing', bucket: 'Bills Hub', monthly_amount: 123.74, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 31, active: true, notes: null },
  { id: 'p13', phase: 'all', stream_key: 'household', name: 'Water Bill', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 150, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 32, active: true, notes: null },
  { id: 'p14', phase: 'all', stream_key: 'household', name: 'Fido Mobile', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 109.78, due_day: 20, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 33, active: true, notes: null },
  { id: 'p19', phase: 'all', stream_key: 'household', name: 'Noah Expenses', category: 'Baby', bucket: 'Bills Hub', monthly_amount: 300, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 60, active: true, notes: null },
  // Food Account ($1,200/mo)
  { id: 'p16', phase: 'all', stream_key: 'household', name: 'Groceries', category: 'Food', bucket: 'Food Account', monthly_amount: 1000, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 40, active: true, notes: null },
  { id: 'p17', phase: 'all', stream_key: 'household', name: 'Eating Out', category: 'Food', bucket: 'Food Account', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 41, active: true, notes: null },
  // Car Account ($400/mo)
  { id: 'p15', phase: 'all', stream_key: 'household', name: 'MPI Car Insurance', category: 'Transportation', bucket: 'Car Account', monthly_amount: 187.22, due_day: 22, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 34, active: true, notes: null },
  { id: 'p15b', phase: 'all', stream_key: 'household', name: 'Gas & Car Upkeep', category: 'Transportation', bucket: 'Car Account', monthly_amount: 162.78, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 51, active: true, notes: null },
  { id: 'p18', phase: 'all', stream_key: 'household', name: 'Uber', category: 'Transportation', bucket: 'Car Account', monthly_amount: 50, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 52, active: true, notes: null },
  // HF Personal ($460/mo)
  { id: 'p10b', phase: 'all', stream_key: 'household', name: 'RBC Monthly Fee (HF)', category: 'Utilities', bucket: 'HF Personal', monthly_amount: 10, due_day: 9, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 24, active: true, notes: null },
  { id: 'p21', phase: 'all', stream_key: 'household', name: 'Fun Money - Henriette', category: 'Fun Money', bucket: 'HF Personal', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 71, active: true, notes: null },
  { id: 'p22', phase: 'all', stream_key: 'household', name: 'HF Personal Care', category: 'Personal', bucket: 'HF Personal', monthly_amount: 250, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 80, active: true, notes: null },
  // AJ Personal ($210/mo)
  { id: 'p10a', phase: 'all', stream_key: 'household', name: 'RBC Monthly Fee (AJ)', category: 'Utilities', bucket: 'AJ Personal', monthly_amount: 10, due_day: 9, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 23, active: true, notes: null },
  { id: 'p20', phase: 'all', stream_key: 'household', name: 'Fun Money - Jean', category: 'Fun Money', bucket: 'AJ Personal', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 70, active: true, notes: null },
  // Paycheque Hub ($30/mo — stays in joint landing account)
  { id: 'p6', phase: 'all', stream_key: 'household', name: 'Subs (Netflix, Gmail, iCloud)', category: 'Subscriptions', bucket: 'Paycheque Hub', monthly_amount: 30, due_day: 5, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 15, active: true, notes: null },
  // Dedicated HISA ($500/mo — $400 Emergency Buffer + $100 Home Maintenance)
  { id: 'p3', phase: 'all', stream_key: 'household', name: 'Housing / Maintenance', category: 'Housing', bucket: 'HISA', monthly_amount: 100, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-home', linked_registered: null, sort: 12, active: true, notes: null },
  { id: 'p23', phase: 'all', stream_key: 'household', name: 'Emergency Buffer', category: 'Emergency fund', bucket: 'HISA', monthly_amount: 400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-emerg', linked_registered: null, sort: 90, active: true, notes: null },
  // Phase 1 Debt items
  { id: 'p24a', phase: 'phase1', stream_key: 'household', name: 'RBC Loan (1 of 2)', category: 'Debt Repayment', bucket: 'RBC Loan', monthly_amount: 141, due_day: 2, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: 'HF RBC Loan - Dad support', linked_fund_id: null, linked_registered: null, sort: 100, active: true, notes: null },
  { id: 'p24b', phase: 'phase1', stream_key: 'household', name: 'RBC Loan (2 of 2)', category: 'Debt Repayment', bucket: 'RBC Loan', monthly_amount: 141, due_day: 17, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: 'HF RBC Loan - Dad support', linked_fund_id: null, linked_registered: null, sort: 101, active: true, notes: null },
  { id: 'p25', phase: 'phase1', stream_key: 'household', name: 'Land Jacqueville 🇨🇮', category: 'Debt Repayment', bucket: 'Land Jacqueville 🇨🇮', monthly_amount: 600, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: 'JH Margin - Land purchase Jacqueville 🇨🇮', linked_fund_id: null, linked_registered: null, sort: 102, active: true, notes: null },
  { id: 'p25b', phase: 'phase1', stream_key: 'household', name: 'Debt Snowball', category: 'Debt Repayment', bucket: 'JH Margin', monthly_amount: 2936.77, due_day: null, split_rule: 'debt_snowball', cycle_1_amount: null, linked_debt_name: '*snowball*', linked_fund_id: null, linked_registered: null, sort: 103, active: true, notes: null },
  // Phase 2 Wealth items
  { id: 'p27', phase: 'phase2', stream_key: 'household', name: 'HF TFSA', category: 'HF Saving', bucket: 'TFSA', monthly_amount: 1400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 110, active: true, notes: null },
  { id: 'p28', phase: 'phase2', stream_key: 'household', name: 'JL TFSA', category: 'JA Saving', bucket: 'TFSA', monthly_amount: 1400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 111, active: true, notes: null },
  { id: 'p29', phase: 'phase2', stream_key: 'household', name: 'Travel Saving', category: 'Vacation Saving', bucket: 'Travel Saving', monthly_amount: 400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 112, active: true, notes: null },
  { id: 'p30', phase: 'phase2', stream_key: 'household', name: 'HISA Surge', category: 'Emergency fund', bucket: 'HISA', monthly_amount: 736.77, due_day: null, split_rule: 'flex_remainder', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-emerg', linked_registered: null, sort: 113, active: true, notes: null },
  // CCB
  { id: 'p26', phase: 'all', stream_key: 'ccb', name: 'Noah RESP (CCB)', category: 'AN Saving', bucket: 'Noah RESP', monthly_amount: 334.67, due_day: 20, split_rule: 'monthly', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: 'Noah:RESP', sort: 120, active: true, notes: null },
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
    assert.equal(c1.coverage_label, 'Covers Jan 1–6 bills, living & goals')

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

  it('pickActiveAllocationMonth stays on open Jan, advances early once Jan is fully funded, and rolls over on Feb 1', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const partialKeys = new Set(jan.slice(0, 4).map((c) => `2027-01:${c.cycle_key}`))
    const allJanKeys = new Set(jan.map((c) => `2027-01:${c.cycle_key}`))

    // Pre-launch Dec 2026 & open Jan 2027 stay on Jan 2027
    assert.equal(pickActiveAllocationMonth({ todayMonth: '2026-12', streams: STREAMS, fundedKeys: new Set() }), '2027-01')
    assert.equal(pickActiveAllocationMonth({ todayMonth: '2027-01', streams: STREAMS, fundedKeys: partialKeys }), '2027-01')

    // All 5 Jan cycles funded while still in Jan (e.g. Jan 22 ahead of Jan 29 payday) -> jumps to Feb 2027!
    assert.equal(pickActiveAllocationMonth({ todayMonth: '2027-01', streams: STREAMS, fundedKeys: allJanKeys }), '2027-02')

    // Calendar reaches Feb 2027 -> opens Feb 2027 even if Jan only had 4 of 5 funded
    assert.equal(pickActiveAllocationMonth({ todayMonth: '2027-02', streams: STREAMS, fundedKeys: partialKeys }), '2027-02')
  })
})

describe('allocations.computeMonthProposals (unified 4-account engine)', () => {
  it('funds all Jan 2027 bills on time, balances every payday with $0 shortfall, and wipes Marcelle on Dec 31', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const map = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })

    const sumBucket = (bucket: string) =>
      round2(jan.filter((c) => c.role !== 'ccb').reduce((s, c) => s + (map[c.cycle_key].buckets.find((b) => b.bucket === bucket)?.amount || 0), 0))

    assert.equal(sumBucket('Bills Hub'), 2895.27)
    assert.equal(sumBucket('Food Account'), 1200)
    assert.equal(sumBucket('Car Account'), 400)
    assert.equal(sumBucket('HF Personal'), 460)
    assert.equal(sumBucket('AJ Personal'), 210)
    assert.equal(sumBucket('Paycheque Hub'), 30)
    assert.equal(sumBucket('HISA'), 500)
    assert.equal(sumBucket('RBC Loan'), 282)
    assert.equal(sumBucket('Land Jacqueville 🇨🇮'), 600)
    assert.equal(sumBucket('JH Margin'), 2936.77)

    // Zero shortfalls across all 5 Jan events
    for (const c of jan) {
      assert.equal(map[c.cycle_key].shortfall, 0, `${c.short_label} should have $0 shortfall`)
    }

    // Dec 31 (AJ Pay) has the highest free surplus, so it carries the $600 Land Jacqueville remittance,
    // wipes out Marcelle computer right away, and rolls excess to Landscaping — while tight Jan 15 Mortgage day stays clear!
    const dec31 = map['jean_c1']
    const landRow = dec31.buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮')!
    assert.equal(landRow.amount, 600)
    assert.equal(landRow.items[0].rule, 'Cash-available placement')
    const marcelle = dec31.transfers.find((t) => t.debt_name === 'JH Margin - Marcelle computer')!
    assert.equal(marcelle.amount, 442.76)
    assert.equal(marcelle.wipes_out_debt, true)
    assert.ok(dec31.transfers.some((t) => t.debt_name === 'JH Margin - Landscaping'))
    assert.equal(dec31.buckets.find((b) => b.bucket === 'Paycheque Hub')?.is_keep_in_hub, true)

    const jan15 = map['jean_c2']
    assert.equal(jan15.buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮'), undefined)

    // Every dated bill is assigned on or before its due day
    for (const c of jan.filter((x) => x.role !== 'ccb')) {
      for (const t of map[c.cycle_key].transfers) {
        if (!t.due_day) continue
        const dueISO = `2027-01-${String(t.due_day).padStart(2, '0')}`
        assert.ok(c.pay_date <= dueISO, `${t.name} (due ${dueISO}) funded late on ${c.pay_date}`)
      }
    }
  })

  it('handles April 3-paycheque bonus month and May 2027 cleanly in both Phase 1 and Phase 2', () => {
    for (const ym of ['2027-04', '2027-05']) {
      const cycs = generateMonthCycles(ym, STREAMS)
      for (const phase of ['phase1', 'phase2'] as const) {
        const map = computeMonthProposals({ month: ym, cycles: cycs, planItems: PLAN, phase, debts: LIVE_DEBTS })
        for (const c of cycs) {
          assert.equal(map[c.cycle_key].shortfall, 0, `${ym} ${phase} ${c.short_label} shortfall`)
        }
        if (phase === 'phase2') {
          const tfsaTotal = round2(cycs.filter((c) => c.role !== 'ccb').reduce((s, c) => s + (map[c.cycle_key].buckets.find((b) => b.bucket === 'TFSA')?.amount || 0), 0))
          assert.equal(tfsaTotal, 2800)
        }
      }
    }
  })
})

describe('allocations.applyBucketAdjustments (Leftover Top Up Less vs Roll Over)', () => {
  it('routes Top up less savings straight into Debt Snowball and preserves Roll over balance', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const base = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })['jean_c1']
    const baseFood = base.buckets.find((b) => b.bucket === 'Food Account')!.amount
    const baseSweep = base.buckets.find((b) => b.is_sweep)!.amount

    // Top up less with $100 leftover in Food Account -> Food drops $100, Debt Snowball rises $100!
    const topped = applyBucketAdjustments({
      proposal: base,
      leftovers: { 'Food Account': { amount: 100, mode: 'top_up' } },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(topped.buckets.find((b) => b.bucket === 'Food Account')!.amount, round2(baseFood - 100))
    assert.equal(topped.buckets.find((b) => b.bucket === 'Food Account')!.saved_to_goal, 100)
    assert.equal(topped.buckets.find((b) => b.is_sweep)!.amount, round2(baseSweep + 100))
    assert.equal(topped.buckets.find((b) => b.is_sweep)!.sweep_delta, 100)

    // Roll over with $100 leftover in Car Account -> transfer unchanged, available_in_account = transfer + 100
    const baseCar = base.buckets.find((b) => b.bucket === 'Car Account')!.amount
    const rolled = applyBucketAdjustments({
      proposal: base,
      leftovers: { 'Car Account': { amount: 100, mode: 'roll_over' } },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(rolled.buckets.find((b) => b.bucket === 'Car Account')!.amount, baseCar)
    assert.equal(rolled.buckets.find((b) => b.bucket === 'Car Account')!.available_in_account, round2(baseCar + 100))
    assert.equal(rolled.buckets.find((b) => b.is_sweep)!.amount, baseSweep)

    // Manual override topping up MORE (+$80 to Food Account) trims Debt Snowball by $80
    const boostedFood = applyBucketAdjustments({
      proposal: base,
      manualOverrides: { 'Food Account': round2(baseFood + 80) },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(boostedFood.buckets.find((b) => b.bucket === 'Food Account')!.amount, round2(baseFood + 80))
    assert.equal(boostedFood.buckets.find((b) => b.is_sweep)!.amount, round2(baseSweep - 80))
  })

  it('rebalances Land Jacqueville FX edits automatically into JH Margin snowball', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const dec31 = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })['jean_c1']
    const baseSweep = dec31.buckets.find((b) => b.is_sweep)!.amount

    // Lower FX rate ($586 sent instead of $600) -> +$14 flows to JH Margin snowball
    const lowerFx = applyBucketAdjustments({
      proposal: dec31,
      manualOverrides: { 'Land Jacqueville 🇨🇮': 586 },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(lowerFx.buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮')!.amount, 586)
    assert.equal(lowerFx.buckets.find((b) => b.is_sweep)!.amount, round2(baseSweep + 14))

    // Higher FX rate ($615 sent instead of $600) -> -$15 trimmed from JH Margin snowball
    const higherFx = applyBucketAdjustments({
      proposal: dec31,
      manualOverrides: { 'Land Jacqueville 🇨🇮': 615 },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(higherFx.buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮')!.amount, 615)
    assert.equal(higherFx.buckets.find((b) => b.is_sweep)!.amount, round2(baseSweep - 15))
  })

  it('slides Land Jacqueville to next highest-surplus open payday and treats FX-adjusted funded payments as fulfilled', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const baseDec31 = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })['jean_c1']

    // 1. Closing Dec 31 WITHOUT Land Jacqueville slides the full $600 to HF Pay Jan 21 (next highest-surplus open payday), skipping tight Jan 15
    const skippedLandTransfers = baseDec31.transfers.filter((t) => t.bucket !== 'Land Jacqueville 🇨🇮')
    const slidMap = computeMonthProposals({
      month: '2027-01',
      cycles: jan,
      fundedRunsByCycleKey: {
        jean_c1: {
          month: '2027-01',
          cycle_key: 'jean_c1',
          stream_key: 'jean_living',
          pay_date: '2026-12-31',
          actual_income: 2800,
          status: 'funded',
          transfers: skippedLandTransfers,
        },
      },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(slidMap['jean_c2'].buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮'), undefined)
    assert.equal(slidMap['henriette_1'].buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮'), undefined)
    assert.equal(slidMap['henriette_2'].buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮')?.amount, 600)

    // 2. Closing Dec 31 WITH an FX-adjusted $586 Land Jacqueville transfer fulfills the month (no $14 tail spawned later)
    const fxTransfers = baseDec31.transfers.map((t) =>
      t.bucket === 'Land Jacqueville 🇨🇮' ? { ...t, amount: 586, completed: true } : { ...t, completed: true },
    )
    const fulfilledMap = computeMonthProposals({
      month: '2027-01',
      cycles: jan,
      fundedRunsByCycleKey: {
        jean_c1: {
          month: '2027-01',
          cycle_key: 'jean_c1',
          stream_key: 'jean_living',
          pay_date: '2026-12-31',
          actual_income: 2800,
          status: 'funded',
          transfers: fxTransfers,
        },
      },
      planItems: PLAN,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    for (const key of ['henriette_1', 'jean_c2', 'henriette_2']) {
      assert.equal(fulfilledMap[key].buckets.find((b) => b.bucket === 'Land Jacqueville 🇨🇮'), undefined)
    }
  })

  it('handles partial draft runs without double-counting completed debt transfers', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const baseMap = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: PLAN, phase: 'phase1', debts: LIVE_DEBTS })
    const dec31 = baseMap['jean_c1']
    // Simulate Dec 31 saved as partial draft: RBC Loan completed, JH Margin sweep NOT completed yet
    const draftTransfers = dec31.transfers.map((t) => ({ ...t, completed: t.bucket !== 'JH Margin' }))
    const debtsAfterPartial = LIVE_DEBTS.map((d) =>
      d.name === 'HF RBC Loan - Dad support' ? { ...d, remaining: round2(d.remaining - 141) } : { ...d },
    )
    const partialMap = computeMonthProposals({
      month: '2027-01',
      cycles: jan,
      fundedRunsByCycleKey: {
        jean_c1: {
          month: '2027-01',
          cycle_key: 'jean_c1',
          stream_key: 'jean_living',
          pay_date: '2026-12-31',
          actual_income: 2800,
          status: 'draft',
          transfers: draftTransfers,
        },
      },
      planItems: PLAN,
      phase: 'phase1',
      debts: debtsAfterPartial,
    })
    // Dec 31 stays partial and Marcelle is still pending
    assert.equal(partialMap['jean_c1'].buckets.find((b) => b.bucket === 'RBC Loan')?.all_completed, true)
    assert.equal(partialMap['jean_c1'].buckets.find((b) => b.bucket === 'JH Margin')?.all_completed, false)
    // Subsequent payday (Jan 7) reflects Marcelle already scheduled in draft (no double payment)
    assert.equal(partialMap['henriette_1'].transfers.some((t) => t.debt_name === 'JH Margin - Marcelle computer'), false)
  })

  it('keeps fixed RBC Loan PAD face value intact when Bills Hub uses Send less', () => {
    const billsHubPlan = PLAN.map((p) =>
      p.name === 'RBC Loan (1 of 2)' || p.name === 'RBC Loan (2 of 2)'
        ? { ...p, bucket: 'Bills Hub' }
        : p,
    )
    const jan = generateMonthCycles('2027-01', STREAMS)
    const map = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: billsHubPlan, phase: 'phase1', debts: LIVE_DEBTS })
    const dec31 = map['jean_c1']
    const jan15 = map['jean_c2']

    // RBC Loan merges cleanly into Bills Hub on both Dec 31 and Jan 15
    assert.equal(dec31.buckets.find((b) => b.bucket === 'RBC Loan'), undefined)
    assert.equal(jan15.buckets.find((b) => b.bucket === 'RBC Loan'), undefined)
    const dec31Bills = dec31.buckets.find((b) => b.bucket === 'Bills Hub')!
    assert.equal(dec31Bills.items.find((t) => t.name === 'RBC Loan (1 of 2)')?.amount, 141)
    assert.equal(jan15.buckets.find((b) => b.bucket === 'Bills Hub')!.items.find((t) => t.name === 'RBC Loan (2 of 2)')?.amount, 141)

    // Entering $100 cash still in Bills Hub (Send less) drops Bills Hub by $100, boosts JH Margin by +$100,
    // and keeps RBC Loan (1 of 2) at its exact $141 PAD face value!
    const baseSweep = dec31.buckets.find((b) => b.is_sweep)!.amount
    const adjusted = applyBucketAdjustments({
      proposal: dec31,
      leftovers: { 'Bills Hub': { amount: 100, mode: 'top_up' } },
      planItems: billsHubPlan,
      phase: 'phase1',
      debts: LIVE_DEBTS,
    })
    assert.equal(adjusted.buckets.find((b) => b.bucket === 'Bills Hub')!.amount, round2(dec31Bills.amount - 100))
    assert.equal(adjusted.buckets.find((b) => b.is_sweep)!.amount, round2(baseSweep + 100))
    assert.equal(adjusted.transfers.find((t) => t.name === 'RBC Loan (1 of 2)')?.amount, 141)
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
  it('splits a per-person line only across that person\'s paydays (Girl\'s trip $100 × AJ pay)', () => {
    const jan = generateMonthCycles('2027-01', STREAMS)
    const trip: AllocationPlanItem = { id: 'gt', phase: 'all', stream_key: 'jean_living', name: "Girl's trip", category: 'Travel', bucket: 'Travel Saving', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 86, active: true, notes: null }
    const map = computeMonthProposals({ month: '2027-01', cycles: jan, planItems: [...PLAN, trip], phase: 'phase1', debts: LIVE_DEBTS })
    const tripBy = jan.filter((c) => c.role !== 'ccb').map((c) => ({ stream: c.stream_key, amt: map[c.cycle_key].transfers.filter((t) => t.item_id === 'gt').reduce((s, t) => s + t.amount, 0) }))
    for (const r of tripBy) assert.equal(r.amt, r.stream === 'jean_living' ? 100 : 0)
    assert.equal(round2(tripBy.reduce((s, r) => s + r.amt, 0)), 200)
  })
})
