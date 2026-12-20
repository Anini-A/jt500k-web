import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { safeEqual, tokenFor } from '../src/lib/auth'

describe('auth.safeEqual', () => {
  it('matches identical strings including empty and UTF-8', () => {
    assert.equal(safeEqual('secret-token', 'secret-token'), true)
    assert.equal(safeEqual('', ''), true)
    assert.equal(safeEqual('café-🔐', 'café-🔐'), true)
  })

  it('rejects differing strings of equal and unequal lengths', () => {
    assert.equal(safeEqual('secret-token', 'secret-tokeN'), false)
    assert.equal(safeEqual('short', 'short-longer'), false)
    assert.equal(safeEqual('a', ''), false)
  })
})

describe('auth.tokenFor', () => {
  it('returns a deterministic 64-char hex SHA-256 digest', async () => {
    const t1 = await tokenFor('my-password')
    const t2 = await tokenFor('my-password')
    assert.equal(t1, t2)
    assert.match(t1, /^[0-9a-f]{64}$/)
  })

  it('produces distinct tokens for different passwords', async () => {
    const a = await tokenFor('password-a')
    const b = await tokenFor('password-b')
    assert.notEqual(a, b)
  })
})
