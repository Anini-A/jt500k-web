import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isSpotGold, yahooTicker } from '../src/lib/tickers'

describe('tickers', () => {
  it('maps Wealthsimple CAD GOLD bullion to GC=F instead of GOLD.TO', () => {
    assert.equal(isSpotGold('GOLD', 'CAD'), true)
    assert.equal(yahooTicker('GOLD', 'CAD'), 'GC=F')
  })

  it('keeps USD tickers unchanged (including a USD equity named GOLD)', () => {
    assert.equal(isSpotGold('GOLD', 'USD'), false)
    assert.equal(yahooTicker('GOLD', 'USD'), 'GOLD')
    assert.equal(yahooTicker('AAPL', 'USD'), 'AAPL')
  })

  it('converts share-class dots to dashes and appends .TO for CAD equities', () => {
    assert.equal(yahooTicker('VFV', 'CAD'), 'VFV.TO')
    assert.equal(yahooTicker('ZUAG.F', 'CAD'), 'ZUAG-F.TO')
  })
})
