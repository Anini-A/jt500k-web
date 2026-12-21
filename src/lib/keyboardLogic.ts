export type KeyboardLayer = 'abc' | '123' | 'sym'
export type ShiftMode = 'off' | 'once' | 'caps'

export interface KeyboardState {
  text: string
  layer: KeyboardLayer
  shift: ShiftMode
  lastSpaceAt: number
}

export const INITIAL_KEYBOARD_STATE = (text = ''): KeyboardState => ({
  text,
  layer: 'abc',
  shift: 'off',
  lastSpaceAt: 0,
})

const FINANCE_LEXICON = [
  'payday',
  'allocate',
  'allocation',
  'debt',
  'snowball',
  'January',
  'February',
  'December',
  'Bills Hub',
  'Food Account',
  'Car Account',
  'Paycheque Hub',
  'Mastercard',
  'credit card',
  'Jacqueville',
  'Landscaping',
  'Marcelle',
  'Mortgage',
  'Hydro',
  'Daycare',
  'RESP',
  'TFSA',
  'HISA',
  'net worth',
  '500K',
  'leftover',
  'summary',
  'Groceries',
  'Costco',
  'add',
  'how much',
  'when',
]

export function shouldAutoCapitalize(text: string): boolean {
  if (text.length === 0) return true
  if (text.endsWith('\n')) return true
  return /[.?!]\s+$/.test(text)
}

export function deleteBackward(text: string, wordMode = false): string {
  if (!text) return ''
  if (!wordMode) {
    const chars = Array.from(text)
    chars.pop()
    return chars.join('')
  }
  // Remove trailing whitespace plus the last word/symbol token
  return text.replace(/\s*$/, '').replace(/(?:\S+|\s+)$/, '')
}

export function applyKeyInput(
  state: KeyboardState,
  key: string,
  nowMs = Date.now(),
): KeyboardState {
  if (key === 'SPACE') {
    if (
      nowMs - state.lastSpaceAt < 340
      && state.text.endsWith(' ')
      && /[a-zA-Z0-9]$/.test(state.text.slice(0, -1))
    ) {
      return {
        ...state,
        text: `${state.text.slice(0, -1)}. `,
        layer: 'abc',
        lastSpaceAt: 0,
      }
    }
    return {
      ...state,
      text: `${state.text} `,
      layer: state.layer !== 'abc' ? 'abc' : state.layer,
      lastSpaceAt: nowMs,
    }
  }

  if (key === 'BACKSPACE') {
    return {
      ...state,
      text: deleteBackward(state.text, false),
      lastSpaceAt: 0,
    }
  }

  if (key === 'BACKSPACE_WORD') {
    return {
      ...state,
      text: deleteBackward(state.text, true),
      lastSpaceAt: 0,
    }
  }

  if (key === 'NEWLINE') {
    return {
      ...state,
      text: `${state.text}\n`,
      lastSpaceAt: 0,
    }
  }

  if (/^[a-z]$/i.test(key)) {
    const upper = state.shift !== 'off' || shouldAutoCapitalize(state.text)
    const ch = upper ? key.toUpperCase() : key.toLowerCase()
    return {
      ...state,
      text: `${state.text}${ch}`,
      shift: state.shift === 'once' ? 'off' : state.shift,
      lastSpaceAt: 0,
    }
  }

  return {
    ...state,
    text: `${state.text}${key}`,
    lastSpaceAt: 0,
  }
}

export function predictFinanceWords(text: string): string[] {
  const m = text.match(/([a-zA-Z0-9']+)$/)
  if (!m) {
    if (text.trim().length === 0) return ['How much', 'When', 'Add']
    return ['payday', 'debt', 'Bills Hub']
  }
  const prefix = m[1].toLowerCase()
  const matches = FINANCE_LEXICON.filter(
    (w) => w.toLowerCase().startsWith(prefix) && w.toLowerCase() !== prefix,
  )
  return matches.slice(0, 3)
}

export function applyWordCompletion(text: string, word: string): string {
  const m = text.match(/([a-zA-Z0-9']+)$/)
  if (!m) {
    const needsSpace = text.length > 0 && !/\s$/.test(text)
    return `${text}${needsSpace ? ' ' : ''}${word} `
  }
  const before = text.slice(0, text.length - m[1].length)
  const cap = shouldAutoCapitalize(before)
  const formatted = cap && /^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word
  return `${before}${formatted} `
}
