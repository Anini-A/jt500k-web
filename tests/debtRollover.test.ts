import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { findStaleDebtLinks } from '../src/lib/debtRollover'

describe('debtRollover.findStaleDebtLinks', () => {
  it('flags budget lines and bills pointed at paid-off debts and suggests smallest open debt', () => {
    const stale = findStaleDebtLinks(
      [
        { name: 'JH Margin - Fight ticket', remaining: 0 },
        { name: 'JH Margin - Landscaping', remaining: 5200.85 },
        { name: 'JH Margin - Marcelle computer', remaining: 442.76 },
      ],
      [
        { id: 'b1', name: 'JH Margin', amount: 1000, source: 'budget', debt_name: 'JH Margin - Fight ticket' },
        { id: 'b2', name: 'Old bill', amount: 100, source: 'bill', debt_name: '  jh margin - fight ticket ' },
        { id: 'b3', name: 'Current', amount: 200, source: 'budget', debt_name: 'JH Margin - Landscaping' },
        { id: 'b4', name: 'Unlinked', amount: 50, source: 'budget', debt_name: null },
      ],
    )
    assert.equal(stale.length, 2)
    assert.equal(stale[0].id, 'b1')
    assert.equal(stale[0].source, 'budget')
    assert.equal(stale[0].suggestedDebt, 'JH Margin - Marcelle computer')
    assert.equal(stale[0].suggestedRemaining, 442.76)
    assert.equal(stale[1].id, 'b2')
    assert.equal(stale[1].source, 'bill')
  })

  it('returns null suggestion when all debts are paid off', () => {
    const stale = findStaleDebtLinks(
      [{ name: 'Loan A', remaining: 0 }],
      [{ id: '1', name: 'Loan line', amount: 141, source: 'budget', debt_name: 'Loan A' }],
    )
    assert.equal(stale.length, 1)
    assert.equal(stale[0].suggestedDebt, null)
    assert.equal(stale[0].suggestedRemaining, null)
  })
})
