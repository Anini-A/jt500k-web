import type React from 'react'

export interface Category {
  name: string
  type: string
}

export interface Card {
  id: string
  name: string
}

export interface Row {
  date: string
  description: string
  category: string
  type: string
  amount: string
  card?: string
}

export interface Draft {
  id: string
  name: string | null
  rows: Row[]
  updated_at: string
}

export interface DebtOption {
  name: string
  remaining?: number
  history?: { amount: number }[]
}

export interface ConfirmDeleteTarget {
  name?: string
  onConfirm: () => Promise<void>
}

export const inp: React.CSSProperties = {
  height: 44,
  padding: '0 12px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--border)',
  background: 'var(--surface-1)',
  color: 'var(--text-primary)',
  fontSize: 'var(--fs-base)',
  width: '100%',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
}

export const cell: React.CSSProperties = {
  ...inp,
  height: 38,
  padding: '0 8px',
  fontSize: 'var(--fs-sm)',
  minWidth: 0,
}

// bare in-row editable field (recurring): looks like text until focused/hovered
export const recInline: React.CSSProperties = {
  border: '1px solid transparent',
  borderRadius: 'var(--radius-xs)',
  background: 'transparent',
  color: 'var(--text-primary)',
  fontFamily: 'inherit',
  padding: '2px 5px',
  outline: 'none',
  minWidth: 0,
  WebkitAppearance: 'none',
  appearance: 'none',
}

export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)

export const rowValid = (r: Row) =>
  isDate(r.date) && !!r.category && !isNaN(parseFloat(r.amount)) && parseFloat(r.amount) > 0

export const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

// The date a bill actually comes out, in the month being logged. Quarterly bills carry
// their own next_due; everything else is its day-of-month, clamped to the month's length
// so day 31 doesn't roll into the next month in February.
export function dueDateOf(r: any, ref: Date): Date | null {
  if (r.src !== 'bill' || !r.day) return null
  if (r.quarterly && r.next_due) return new Date(r.next_due + 'T00:00:00')
  const y = ref.getFullYear()
  const m = ref.getMonth()
  return new Date(y, m, Math.min(r.day, new Date(y, m + 1, 0).getDate()))
}
