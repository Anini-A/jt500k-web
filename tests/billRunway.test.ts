import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { monthTotal, nextOccurrences, projectCycle } from '../src/lib/billRunway'

describe('billRunway.projectCycle', () => {
  it('marks every bill covered when balance stays at or above buffer', () => {
    const bills = [
      { name: 'Tax', day: 5, amount: 200 },
      { name: 'Hydro', day: 20, amount: 300 },
    ]
    const cycle = projectCycle(bills, { current_balance: 600, balance_as_of: '2026-03-01', buffer: 100 }, '2026-03-01')
    assert.equal(cycle.coveredCount, 2)
    assert.equal(cycle.coveredThroughISO, '2026-03-20')
    assert.equal(cycle.firstShort, null)
    assert.equal(cycle.remainingCount, 0)
    assert.equal(cycle.remainingTotal, 0)
    assert.equal(cycle.short, 0)
    assert.equal(cycle.horizonISO, '2026-03-20')
  })

  it('flags shortfall from the first bill when starting balance cannot clear buffer', () => {
    const bills = [
      { name: 'Rent', day: 1, amount: 1000 },
      { name: 'Phone', day: 10, amount: 50 },
    ]
    const cycle = projectCycle(bills, { current_balance: 400, balance_as_of: '2026-03-01', buffer: 0 }, '2026-03-01')
    assert.equal(cycle.coveredCount, 0)
    assert.equal(cycle.coveredThroughISO, null)
    assert.equal(cycle.firstShort?.name, 'Rent')
    assert.equal(cycle.remainingCount, 2)
    assert.equal(cycle.remainingTotal, 1050)
    assert.equal(cycle.short, 650)
  })

  it('reports cash shortfall including buffer mid-cycle', () => {
    const bills = [
      { name: 'Tax', day: 5, amount: 200 },
      { name: 'Mortgage', day: 15, amount: 500 },
      { name: 'Phone', day: 25, amount: 60 },
    ]
    const cycle = projectCycle(bills, { current_balance: 600, balance_as_of: '2026-03-01', buffer: 100 }, '2026-03-01')
    // After Tax: 400 (>= 100 covered). After Mortgage: -100 (< 100 short). After Phone: -160.
    // Needed to finish at buffer (100): 100 - (-160) = 260.
    assert.equal(cycle.coveredCount, 1)
    assert.equal(cycle.coveredThroughISO, '2026-03-05')
    assert.equal(cycle.firstShort?.name, 'Mortgage')
    assert.equal(cycle.remainingCount, 2)
    assert.equal(cycle.remainingTotal, 560)
    assert.equal(cycle.short, 260)
  })

  it('ignores inactive bills', () => {
    const bills = [
      { name: 'Active', day: 10, amount: 100, active: true },
      { name: 'Paused', day: 12, amount: 500, active: false },
    ]
    const cycle = projectCycle(bills, { current_balance: 150, balance_as_of: '2026-03-01', buffer: 0 }, '2026-03-01')
    assert.equal(cycle.timeline.length, 1)
    assert.equal(cycle.coveredCount, 1)
    assert.equal(cycle.short, 0)
  })
})

describe('billRunway.nextOccurrences', () => {
  it('advances quarterly bills in 3-month increments and skips quarterly bills missing next_due', () => {
    const occ = nextOccurrences([
      { name: 'Water', day: 15, amount: 400, quarterly: true, next_due: '2026-02-15' },
      { name: 'Unscheduled', day: 15, amount: 100, quarterly: true, next_due: null },
    ], new Date(2026, 2, 1))
    assert.equal(occ.length, 1)
    assert.equal(occ[0].b.name, 'Water')
    assert.equal(occ[0].date.getFullYear(), 2026)
    assert.equal(occ[0].date.getMonth(), 4) // May (0-indexed)
    assert.equal(occ[0].date.getDate(), 15)
  })

  it('clamps day 31 to February 28 in non-leap years and 29 in leap years', () => {
    const nonLeap = nextOccurrences([{ name: 'EndOfMonth', day: 31, amount: 50 }], new Date(2026, 1, 1))
    assert.equal(nonLeap[0].date.getMonth(), 1)
    assert.equal(nonLeap[0].date.getDate(), 28)

    const leap = nextOccurrences([{ name: 'EndOfMonth', day: 31, amount: 50 }], new Date(2028, 1, 1))
    assert.equal(leap[0].date.getMonth(), 1)
    assert.equal(leap[0].date.getDate(), 29)
  })
})

describe('billRunway.monthTotal', () => {
  it('counts quarterly bills at full face value only in months they fall', () => {
    const bills = [
      { name: 'Hydro', day: 8, amount: 200 },
      { name: 'Water', day: 15, amount: 400, quarterly: true, next_due: '2026-02-15' },
      { name: 'Inactive', day: 1, amount: 999, active: false },
    ]
    assert.equal(monthTotal(bills, new Date(2026, 4, 1)), 600) // May: Hydro + Water
    assert.equal(monthTotal(bills, new Date(2026, 3, 1)), 200) // April: Hydro only
    assert.equal(monthTotal(bills, new Date(2026, 7, 1)), 600) // August: Hydro + Water
  })
})
