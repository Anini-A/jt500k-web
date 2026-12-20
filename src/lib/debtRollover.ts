export interface DebtBalance {
  name: string
  remaining: number
}

export interface DebtLinkLine {
  id: string
  name: string
  amount: number
  source: 'budget' | 'bill'
  debt_name?: string | null
}

export interface StaleDebtLink {
  id: string
  name: string
  amount: number
  source: 'budget' | 'bill'
  paidOffDebt: string
  suggestedDebt: string | null
  suggestedRemaining: number | null
}

const norm = (s: string | null | undefined) => (s || '').trim().toLowerCase()

// Finds budget lines or active bills still pointed at a debt whose remaining balance is <= 0,
// and suggests the next smallest open debt (snowball order) to roll that payment into.
export function findStaleDebtLinks(debts: DebtBalance[], lines: DebtLinkLine[]): StaleDebtLink[] {
  const byNorm = new Map<string, DebtBalance>()
  for (const d of debts) byNorm.set(norm(d.name), d)

  const open = debts
    .filter((d) => d.remaining > 0)
    .slice()
    .sort((a, b) => a.remaining - b.remaining)
  const nextDebt = open[0] || null

  const out: StaleDebtLink[] = []
  for (const line of lines) {
    if (!line.debt_name) continue
    const target = byNorm.get(norm(line.debt_name))
    if (!target || target.remaining > 0) continue
    out.push({
      id: line.id,
      name: line.name,
      amount: Number(line.amount) || 0,
      source: line.source,
      paidOffDebt: target.name,
      suggestedDebt: nextDebt ? nextDebt.name : null,
      suggestedRemaining: nextDebt ? Math.round(nextDebt.remaining * 100) / 100 : null,
    })
  }
  return out
}
