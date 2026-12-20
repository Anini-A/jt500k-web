import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { serverMonth, serverToday, ymd } from '../src/lib/date'
import { DEFAULT_GEMINI_MODEL, geminiModels } from '../src/lib/gemini'

describe('date helpers', () => {
  it('formats local dates with zero-padding', () => {
    assert.equal(ymd(new Date(2026, 0, 5)), '2026-01-05')
    assert.equal(ymd(new Date(2026, 11, 31)), '2026-12-31')
  })

  it('returns valid YYYY-MM-DD and YYYY-MM in the requested timezone', () => {
    const d = serverToday('America/Winnipeg')
    const m = serverMonth('America/Winnipeg')
    assert.match(d, /^\d{4}-\d{2}-\d{2}$/)
    assert.equal(m, d.slice(0, 7))
  })
})

describe('geminiModels', () => {
  it('defaults to the confirmed live Flash model', () => {
    assert.deepEqual(geminiModels(undefined), [DEFAULT_GEMINI_MODEL])
    assert.deepEqual(geminiModels('   '), [DEFAULT_GEMINI_MODEL])
  })

  it('puts an explicit override first and falls back to default', () => {
    assert.deepEqual(geminiModels('gemini-3.8-pro'), ['gemini-3.8-pro', DEFAULT_GEMINI_MODEL])
  })

  it('deduplicates when override matches the default', () => {
    assert.deepEqual(geminiModels(DEFAULT_GEMINI_MODEL), [DEFAULT_GEMINI_MODEL])
  })
})
