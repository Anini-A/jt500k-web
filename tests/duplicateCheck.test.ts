import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { findDuplicateMatch } from '../src/lib/duplicateCheck'

const existing = [
  { id: '1', date: '2026-11-10', type: 'expense', category: 'Food', description: 'Costco Wholesale #123', amount: 142.55 },
  { id: '2', date: '2026-11-15', type: 'income', category: 'Refund', description: 'Amazon refund', amount: 25.00 },
]

describe('duplicateCheck.findDuplicateMatch', () => {
  it('matches same amount and type within ±2 days even without matching text', () => {
    const m = findDuplicateMatch({ date: '2026-11-12', type: 'expense', category: 'Misc', description: 'Warehouse', amount: '142.55' }, existing)
    assert.equal(m?.id, '1')
  })

  it('allows ±3 days when category or merchant token matches', () => {
    const m = findDuplicateMatch({ date: '2026-11-13', type: 'expense', category: 'Misc', description: 'COSTCO GAS', amount: 142.55 }, existing)
    assert.equal(m?.id, '1')

    const noMatch = findDuplicateMatch({ date: '2026-11-13', type: 'expense', category: 'Misc', description: 'Unknown shop', amount: 142.55 }, existing)
    assert.equal(noMatch, null)
  })

  it('does not match opposite direction, differing amount, or invalid date', () => {
    assert.equal(findDuplicateMatch({ date: '2026-11-15', type: 'expense', description: 'Amazon', amount: 25.00 }, existing), null)
    assert.equal(findDuplicateMatch({ date: '2026-11-10', type: 'expense', description: 'Costco', amount: 142.56 }, existing), null)
    assert.equal(findDuplicateMatch({ date: 'invalid', type: 'expense', amount: 142.55 }, existing), null)
  })
})
