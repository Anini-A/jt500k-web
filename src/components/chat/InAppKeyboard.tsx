'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowBigUp, ChevronDown, Delete } from 'lucide-react'
import {
  applyKeyInput,
  applyWordCompletion,
  predictFinanceWords,
  shouldAutoCapitalize,
  type KeyboardState,
} from '@/lib/keyboardLogic'
import { hapticTap } from '@/lib/haptics'

const ABC_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
]

const NUM_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['-', '/', ':', ';', '(', ')', '$', '&', '@', '"'],
  ['.', ',', '?', '!', "'"],
]

const SYM_ROWS = [
  ['[', ']', '{', '}', '#', '%', '^', '*', '+', '='],
  ['_', '\\', '|', '~', '<', '>', '€', '£', '¥', '•'],
  ['.', ',', '?', '!', "'"],
]

export default function InAppKeyboard({
  state,
  onChange,
  onSend,
  onCollapse,
  onPasteText,
  canSend,
  busy,
}: {
  state: KeyboardState
  onChange: (next: KeyboardState | ((prev: KeyboardState) => KeyboardState)) => void
  onSend: () => void
  onCollapse: () => void
  onPasteText: (t: string) => void
  canSend: boolean
  busy: boolean
}) {
  const [pressed, setPressed] = useState<string | null>(null)
  const lastShiftTap = useRef(0)
  const delDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const delRepeatRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const delStartAtRef = useRef(0)

  const stopDeleteRepeat = () => {
    if (delDelayRef.current) { clearTimeout(delDelayRef.current); delDelayRef.current = null }
    if (delRepeatRef.current) { clearInterval(delRepeatRef.current); delRepeatRef.current = null }
    setPressed((p) => (p === 'BACKSPACE' ? null : p))
  }

  useEffect(() => () => stopDeleteRepeat(), [])

  const pressChar = (key: string) => {
    hapticTap()
    setPressed(key)
    onChange((prev) => applyKeyInput(prev, key))
    setTimeout(() => setPressed((p) => (p === key ? null : p)), 90)
  }

  const pressShift = () => {
    hapticTap()
    const now = Date.now()
    const isDouble = now - lastShiftTap.current < 320
    lastShiftTap.current = now
    onChange((prev) => {
      if (isDouble) return { ...prev, shift: prev.shift === 'caps' ? 'off' : 'caps' }
      return { ...prev, shift: prev.shift === 'off' ? 'once' : 'off' }
    })
  }

  const startBackspace = (e: React.PointerEvent) => {
    e.preventDefault()
    stopDeleteRepeat()
    hapticTap()
    setPressed('BACKSPACE')
    delStartAtRef.current = Date.now()
    onChange((prev) => applyKeyInput(prev, 'BACKSPACE'))
    delDelayRef.current = setTimeout(() => {
      delRepeatRef.current = setInterval(() => {
        const heldMs = Date.now() - delStartAtRef.current
        onChange((prev) => applyKeyInput(prev, heldMs > 1200 ? 'BACKSPACE_WORD' : 'BACKSPACE'))
      }, 55)
    }, 380)
  }

  const handlePaste = async (e: React.PointerEvent) => {
    e.preventDefault()
    hapticTap()
    try {
      const txt = await navigator.clipboard?.readText()
      if (txt) onPasteText(txt)
    } catch { /* clipboard denied */ }
  }

  const upperActive = state.shift !== 'off' || shouldAutoCapitalize(state.text)
  const suggestions = predictFinanceWords(state.text)
  const rows = state.layer === 'abc' ? ABC_ROWS : state.layer === '123' ? NUM_ROWS : SYM_ROWS

  return (
    <div className="gkb-wrap" role="group" aria-label="In-app keyboard" onContextMenu={(e) => e.preventDefault()}>
      {/* QuickType bar */}
      <div className="gkb-quickbar">
        <button
          type="button"
          className="gkb-chip"
          onPointerDown={handlePaste}
        >
          Paste
        </button>
        <button
          type="button"
          className="gkb-chip gkb-chip--sym"
          onPointerDown={(e) => { e.preventDefault(); pressChar('$') }}
        >
          $
        </button>
        <div className="gkb-suggest">
          {suggestions.map((word) => (
            <button
              key={word}
              type="button"
              className="gkb-chip gkb-chip--word"
              onPointerDown={(e) => {
                e.preventDefault()
                hapticTap()
                onChange((prev) => ({
                  ...prev,
                  text: applyWordCompletion(prev.text, word),
                  layer: 'abc',
                  lastSpaceAt: 0,
                }))
              }}
            >
              {word}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="gkb-chip gkb-chip--hide"
          aria-label="Hide keyboard"
          onPointerDown={(e) => { e.preventDefault(); hapticTap(); onCollapse() }}
        >
          <ChevronDown size={16} />
        </button>
      </div>

      {/* Row 1 */}
      <div className="gkb-row">
        {rows[0].map((k) => {
          const shown = state.layer === 'abc' ? (upperActive ? k.toUpperCase() : k) : k
          return (
            <button
              key={k}
              type="button"
              className={`gkb-key${pressed === k ? ' is-pressed' : ''}`}
              onPointerDown={(e) => { e.preventDefault(); pressChar(k) }}
            >
              {shown}
            </button>
          )
        })}
      </div>

      {/* Row 2 */}
      <div className={`gkb-row${state.layer === 'abc' ? ' gkb-row--inset' : ''}`}>
        {rows[1].map((k) => {
          const shown = state.layer === 'abc' ? (upperActive ? k.toUpperCase() : k) : k
          return (
            <button
              key={k}
              type="button"
              className={`gkb-key${pressed === k ? ' is-pressed' : ''}`}
              onPointerDown={(e) => { e.preventDefault(); pressChar(k) }}
            >
              {shown}
            </button>
          )
        })}
      </div>

      {/* Row 3 */}
      <div className="gkb-row">
        {state.layer === 'abc' ? (
          <button
            type="button"
            className={`gkb-key is-fn is-wide${state.shift !== 'off' ? ' is-shift-on' : ''}`}
            aria-label={state.shift === 'caps' ? 'Caps lock on' : 'Shift'}
            onPointerDown={(e) => { e.preventDefault(); pressShift() }}
          >
            <ArrowBigUp size={19} fill={state.shift !== 'off' ? 'currentColor' : 'none'} />
            {state.shift === 'caps' && <span className="gkb-caps-dot" />}
          </button>
        ) : (
          <button
            type="button"
            className="gkb-key is-fn is-wide"
            onPointerDown={(e) => {
              e.preventDefault()
              hapticTap()
              onChange((prev) => ({ ...prev, layer: prev.layer === '123' ? 'sym' : '123' }))
            }}
          >
            {state.layer === '123' ? '#+=' : '123'}
          </button>
        )}

        {rows[2].map((k) => {
          const shown = state.layer === 'abc' ? (upperActive ? k.toUpperCase() : k) : k
          return (
            <button
              key={k}
              type="button"
              className={`gkb-key${pressed === k ? ' is-pressed' : ''}`}
              onPointerDown={(e) => { e.preventDefault(); pressChar(k) }}
            >
              {shown}
            </button>
          )
        })}

        <button
          type="button"
          className={`gkb-key is-fn is-wide${pressed === 'BACKSPACE' ? ' is-pressed' : ''}`}
          aria-label="Backspace"
          onPointerDown={startBackspace}
          onPointerUp={stopDeleteRepeat}
          onPointerCancel={stopDeleteRepeat}
          onPointerLeave={stopDeleteRepeat}
        >
          <Delete size={18} />
        </button>
      </div>

      {/* Row 4 */}
      <div className="gkb-row">
        <button
          type="button"
          className="gkb-key is-fn is-layer"
          onPointerDown={(e) => {
            e.preventDefault()
            hapticTap()
            onChange((prev) => ({ ...prev, layer: prev.layer === 'abc' ? '123' : 'abc' }))
          }}
        >
          {state.layer === 'abc' ? '123' : 'ABC'}
        </button>

        <button
          type="button"
          className="gkb-key is-fn is-punct"
          onPointerDown={(e) => { e.preventDefault(); pressChar(state.layer === 'abc' ? ',' : '.') }}
        >
          {state.layer === 'abc' ? ',' : '.'}
        </button>

        <button
          type="button"
          className={`gkb-key is-space${pressed === 'SPACE' ? ' is-pressed' : ''}`}
          onPointerDown={(e) => { e.preventDefault(); pressChar('SPACE') }}
        >
          space
        </button>

        <button
          type="button"
          className="gkb-key is-fn is-punct"
          onPointerDown={(e) => { e.preventDefault(); pressChar(state.layer === 'abc' ? '?' : '?') }}
        >
          ?
        </button>

        <button
          type="button"
          className={`gkb-key is-send${canSend && !busy ? ' is-ready' : ''}`}
          disabled={!canSend || busy}
          aria-label="Send message"
          onPointerDown={(e) => {
            e.preventDefault()
            if (!canSend || busy) return
            hapticTap()
            onSend()
          }}
        >
          <ArrowUp size={18} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  )
}
