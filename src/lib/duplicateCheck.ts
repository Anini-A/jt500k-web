export interface CandidateTxn {
  date: string
  type?: string | null
  category?: string | null
  description?: string | null
  amount: number | string
}

export interface LoggedTxn {
  id?: string
  date: string
  type: string
  category?: string | null
  description?: string | null
  amount: number | string
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)

function dayDiff(a: string, b: string): number {
  const ta = Date.parse(a + 'T00:00:00Z')
  const tb = Date.parse(b + 'T00:00:00Z')
  return Math.abs(Math.round((ta - tb) / 86400000))
}

function tokens(s: string | null | undefined): Set<string> {
  const out = new Set<string>()
  for (const w of String(s || '').toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 3) out.add(w)
  }
  return out
}

function sharesToken(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = tokens(a)
  if (ta.size === 0) return false
  for (const w of tokens(b)) {
    if (ta.has(w)) return true
  }
  return false
}

// Detects whether an imported statement row likely duplicates an already-logged transaction
// (same non-zero amount and direction within ±2 days, or ±3 days if category/merchant matches).
export function findDuplicateMatch(row: CandidateTxn, existing: LoggedTxn[]): LoggedTxn | null {
  if (!isDate(row.date)) return null
  const amt = Math.abs(typeof row.amount === 'number' ? row.amount : parseFloat(String(row.amount)))
  if (!(amt > 0) || isNaN(amt)) return null
  const rowType = row.type || 'expense'

  let best: { tx: LoggedTxn; days: number } | null = null
  for (const tx of existing) {
    if (!isDate(tx.date)) continue
    if (tx.type !== rowType) continue
    const txAmt = Math.abs(typeof tx.amount === 'number' ? tx.amount : parseFloat(String(tx.amount)))
    if (isNaN(txAmt) || Math.abs(txAmt - amt) >= 0.005) continue

    const days = dayDiff(row.date, tx.date)
    const sameContext =
      (!!row.category && !!tx.category && row.category.toLowerCase() === tx.category.toLowerCase()) ||
      sharesToken(row.description, tx.description)
    const maxDays = sameContext ? 3 : 2
    if (days > maxDays) continue

    if (!best || days < best.days) best = { tx, days }
  }
  return best ? best.tx : null
}
