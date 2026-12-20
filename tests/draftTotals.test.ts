import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { signedRowAmount } from '../src/lib/draftTotals'

describe('draftTotals.signedRowAmount', () => {
  it('treats expenses and savings as positive amounts owed', () => {
    assert.equal(signedRowAmount({ type: 'expense', amount: 42.5 }), 42.5)
    assert.equal(signedRowAmount({ type: 'savings', amount: '100.25' }), 100.25)
    assert.equal(signedRowAmount({ type: null, amount: '15' }), 15)
  })

  it('treats income rows (card refunds) as negative', () => {
    assert.equal(signedRowAmount({ type: 'income', amount: 25 }), -25)
    assert.equal(signedRowAmount({ type: 'income', amount: '19.99' }), -19.99)
  })

  it('returns 0 for invalid or NaN amounts', () => {
    assert.equal(signedRowAmount({ type: 'expense', amount: 'abc' }), 0)
    assert.equal(signedRowAmount({ type: 'income', amount: '' }), 0)
    assert.equal(signedRowAmount({ type: 'expense', amount: Number.NaN }), 0)
  })

  it('cancels out a matching purchase and refund', () => {
    const total = [
      { type: 'expense', amount: '54.99' },
      { type: 'income', amount: '54.99' },
    ].reduce((sum, r) => sum + signedRowAmount(r), 0)
    assert.equal(total, 0)
  })
})
