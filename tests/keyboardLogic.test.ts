import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_KEYBOARD_STATE,
  applyKeyInput,
  applyWordCompletion,
  deleteBackward,
  predictFinanceWords,
  shouldAutoCapitalize,
  type KeyboardState,
} from '../src/lib/keyboardLogic'

describe('keyboardLogic', () => {
  it('auto-capitalizes start of message, after newline, and after sentence punctuation', () => {
    assert.equal(shouldAutoCapitalize(''), true)
    assert.equal(shouldAutoCapitalize('hello\n'), true)
    assert.equal(shouldAutoCapitalize('Done. '), true)
    assert.equal(shouldAutoCapitalize('Ready? '), true)
    assert.equal(shouldAutoCapitalize('hello '), false)

    let s = INITIAL_KEYBOARD_STATE()
    s = applyKeyInput(s, 'h', 100)
    s = applyKeyInput(s, 'i', 150)
    assert.equal(s.text, 'Hi')
  })

  it('supports one-shot shift vs caps lock', () => {
    let s: KeyboardState = { ...INITIAL_KEYBOARD_STATE('hi '), shift: 'once' }
    s = applyKeyInput(s, 'a', 100)
    assert.equal(s.shift, 'off')
    s = applyKeyInput(s, 'b', 150)
    assert.equal(s.text, 'hi Ab')

    let c: KeyboardState = { ...INITIAL_KEYBOARD_STATE('hi '), shift: 'caps' }
    c = applyKeyInput(c, 'a', 100)
    c = applyKeyInput(c, 'b', 150)
    assert.equal(c.shift, 'caps')
    assert.equal(c.text, 'hi AB')
  })

  it('converts rapid double-space to period-space and auto-returns from 123 to abc on space', () => {
    let s = INITIAL_KEYBOARD_STATE('payday')
    s = applyKeyInput(s, 'SPACE', 1000)
    assert.equal(s.text, 'payday ')
    s = applyKeyInput(s, 'SPACE', 1200)
    assert.equal(s.text, 'payday. ')

    let num: KeyboardState = { ...INITIAL_KEYBOARD_STATE('add '), layer: '123' }
    num = applyKeyInput(num, '5', 2000)
    num = applyKeyInput(num, 'SPACE', 2100)
    assert.equal(num.text, 'add 5 ')
    assert.equal(num.layer, 'abc')
  })

  it('deletes emoji safely and removes whole words in word mode', () => {
    assert.equal(deleteBackward('hi 🇨🇮', false), 'hi 🇨')
    assert.equal(deleteBackward('hi 😀', false), 'hi ')
    assert.equal(deleteBackward('spent on Costco   ', true), 'spent on ')
    assert.equal(deleteBackward('Costco', true), '')
  })

  it('predicts household finance words and applies completions cleanly', () => {
    assert.deepEqual(predictFinanceWords(''), ['How much', 'When', 'Add'])
    assert.ok(predictFinanceWords('pay').includes('payday'))
    assert.ok(predictFinanceWords('ma').includes('Mastercard'))
    assert.equal(applyWordCompletion('how is my sn', 'snowball'), 'how is my snowball ')
    assert.equal(applyWordCompletion('ja', 'January'), 'January ')
  })
})
