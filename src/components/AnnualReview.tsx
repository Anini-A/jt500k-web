'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Calendar, Sparkles } from 'lucide-react'
import { getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { useToast } from './Feedback'

interface Txn {
  id: string
  date: string
  type: 'income' | 'expense' | 'savings'
  category: string | null
  description: string | null
  amount: number
}

interface NwHistoryItem {
  month: string
  net: number
  est?: boolean
}

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

const round = (n: number) => Math.round(n * 100) / 100

function summarizeYear(txns: Txn[], year: string) {
  let income = 0
  let living = 0
  let debt = 0
  let savings = 0
  const byCat = new Map<string, { category: string; type: string; total: number }>()
  const paychecksByMonth = new Map<string, number>()

  for (const t of txns) {
    if (!t.date.startsWith(year + '-')) continue
    const amt = Number(t.amount) || 0
    const cat = t.category || 'Uncategorized'
    if (t.type === 'income') {
      income += amt
      if (cat === 'Paycheck') {
        const mo = t.date.slice(0, 7)
        paychecksByMonth.set(mo, (paychecksByMonth.get(mo) || 0) + 1)
      }
    } else if (t.type === 'expense') {
      if (cat === 'Debt Repayment') debt += amt
      else living += amt
      const cur = byCat.get(cat) || { category: cat, type: cat === 'Debt Repayment' ? 'debt' : 'expense', total: 0 }
      cur.total += amt
      byCat.set(cat, cur)
    } else if (t.type === 'savings') {
      savings += amt
      const cur = byCat.get(cat) || { category: cat, type: 'savings', total: 0 }
      cur.total += amt
      byCat.set(cat, cur)
    }
  }

  return {
    income: round(income),
    living: round(living),
    debt: round(debt),
    savings: round(savings),
    wealthBuilt: round(savings + debt),
    wealthRate: income > 0 ? round(((savings + debt) / income) * 100) : 0,
    byCat,
    paychecksByMonth,
  }
}

function projectThreePaycheckMonths(lastPayDateISO: string | null, targetYear: number): string[] {
  if (!lastPayDateISO || !/^\d{4}-\d{2}-\d{2}$/.test(lastPayDateISO)) return []
  const d = new Date(lastPayDateISO + 'T12:00:00')
  if (isNaN(d.getTime())) return []
  // rewind slightly before start of targetYear, then step forward 14 days at a time
  const start = new Date(targetYear, 0, 1, 12)
  const end = new Date(targetYear, 11, 31, 12)
  while (d.getTime() > start.getTime()) d.setDate(d.getDate() - 14)
  while (d.getTime() < start.getTime()) d.setDate(d.getDate() + 14)
  const counts = new Map<number, number>()
  while (d.getTime() <= end.getTime()) {
    counts.set(d.getMonth(), (counts.get(d.getMonth()) || 0) + 1)
    d.setDate(d.getDate() + 14)
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= 3)
    .map(([m]) => new Date(targetYear, m, 1).toLocaleDateString('en-CA', { month: 'long' }))
}

export default function AnnualReview({ txns }: { txns: Txn[] }) {
  const curYearStr = today().slice(0, 4)
  const years = useMemo(() => {
    const s = new Set<string>()
    for (const t of txns) {
      const y = t.date.slice(0, 4)
      if (/^\d{4}$/.test(y)) s.add(y)
    }
    return [...s].sort().reverse()
  }, [txns])

  const [year, setYear] = useState(() => years.find((y) => y === curYearStr) || years[0] || curYearStr)
  const [completeOnly, setCompleteOnly] = useState(true)
  const [budgetByCat, setBudgetByCat] = useState<Record<string, number>>({})
  const [history, setHistory] = useState<NwHistoryItem[]>([])
  const [busyCat, setBusyCat] = useState<string | null>(null)
  const { toast, toastNode } = useToast()

  const loadMeta = useCallback(async () => {
    const [b, nw] = await Promise.all([
      getJSON('/api/budgets').catch(() => null),
      getJSON('/api/networth').catch(() => null),
    ])
    if (b && Array.isArray(b.envelopes)) {
      const map: Record<string, number> = {}
      for (const e of b.envelopes) map[e.category] = Number(e.budgeted) || 0
      setBudgetByCat(map)
    }
    if (nw && Array.isArray(nw.history)) setHistory(nw.history)
  }, [])

  useEffect(() => {
    loadMeta()
    window.addEventListener('transaction-added', loadMeta)
    return () => window.removeEventListener('transaction-added', loadMeta)
  }, [loadMeta])

  const isCurrentYear = year === curYearStr
  const curMonthNum = Number(today().slice(5, 7)) // 1..12
  const divisor = isCurrentYear && completeOnly ? Math.max(1, curMonthNum - 1) : 12

  const scopedTxns = useMemo(() => {
    if (!(isCurrentYear && completeOnly && curMonthNum > 1)) return txns
    const cutoff = `${year}-${String(curMonthNum).padStart(2, '0')}-01`
    return txns.filter((t) => !t.date.startsWith(year + '-') || t.date < cutoff)
  }, [txns, year, isCurrentYear, completeOnly, curMonthNum])

  const cur = useMemo(() => summarizeYear(txns, year), [txns, year])
  const curAvgSource = useMemo(() => summarizeYear(scopedTxns, year), [scopedTxns, year])
  const prevYear = String(Number(year) - 1)
  const prev = useMemo(() => summarizeYear(txns, prevYear), [txns, prevYear])
  const hasPrev = prev.income > 0 || prev.living > 0 || prev.savings > 0

  // Net worth change during the selected year
  const nwChange = useMemo(() => {
    const startSnap = history.filter((h) => h.month < `${year}-01`).slice(-1)[0]
    const endSnap = history.filter((h) => h.month.startsWith(`${year}-`)).slice(-1)[0]
    if (!startSnap || !endSnap) return null
    return {
      start: startSnap.net,
      end: endSnap.net,
      delta: endSnap.net - startSnap.net,
      pct: startSnap.net > 0 ? round(((endSnap.net - startSnap.net) / startSnap.net) * 100) : null,
    }
  }, [history, year])

  // Reality vs Budget rows (expense categories only, biggest over-budget variance first)
  const comparisonRows = useMemo(() => {
    const cats = new Set<string>()
    for (const [c, v] of curAvgSource.byCat) if (v.type === 'expense') cats.add(c)
    for (const [c] of Object.entries(budgetByCat)) {
      if (c !== 'Debt Repayment' && c !== 'Paycheck' && c !== 'Gov Benefits' && c !== 'Side Hustle' && c !== 'Refund' && !/saving|fund/i.test(c)) {
        cats.add(c)
      }
    }
    return [...cats]
      .map((cat) => {
        const ytd = curAvgSource.byCat.get(cat)?.total || 0
        const avg = round(ytd / divisor)
        const bud = round(budgetByCat[cat] || 0)
        const diff = round(avg - bud)
        return { category: cat, avg, bud, diff, unbudgeted: bud === 0 && avg > 0 }
      })
      .filter((r) => r.avg > 0 || r.bud > 0)
      .sort((a, b) => b.diff - a.diff)
  }, [curAvgSource, budgetByCat, divisor])

  // 3-paycheck detector + next year projection
  const bonusMonthsActual = useMemo(() => {
    return [...cur.paychecksByMonth.entries()]
      .filter(([, count]) => count >= 3)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([mo, count]) => ({
        label: new Date(mo + '-15T12:00:00').toLocaleDateString('en-CA', { month: 'long' }),
        count,
      }))
  }, [cur])

  const lastPayDate = useMemo(() => {
    const pays = txns.filter((t) => t.type === 'income' && t.category === 'Paycheck').sort((a, b) => a.date.localeCompare(b.date))
    return pays.length ? pays[pays.length - 1].date : null
  }, [txns])

  const nextYear = Number(year) + 1
  const projectedBonusMonths = useMemo(() => projectThreePaycheckMonths(lastPayDate, nextYear), [lastPayDate, nextYear])

  const setCategoryBudget = async (category: string, avg: number) => {
    const target = Math.max(25, Math.ceil(avg / 25) * 25)
    setBusyCat(category)
    try {
      const res = await fetch('/api/budgets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, amount: target }),
      })
      if (!res.ok) {
        toast((await res.json().catch(() => ({}))).error || 'Could not update budget.')
        return
      }
      toast(`Set ${category} budget to ${money(target)}/mo`)
      await loadMeta()
      window.dispatchEvent(new CustomEvent('transaction-added'))
    } finally {
      setBusyCat(null)
    }
  }

  const deltaLabel = (nowVal: number, prevVal: number, goodUp: boolean) => {
    if (!hasPrev || prevVal <= 0) return null
    const pct = Math.round(((nowVal - prevVal) / prevVal) * 100)
    if (pct === 0) return <span style={{ color: 'var(--text-muted)' }}>flat vs {prevYear}</span>
    const positive = pct > 0
    const color = positive === goodUp ? 'var(--income)' : 'var(--expense)'
    return <span style={{ color }}>{positive ? '+' : ''}{pct}% vs {prevYear}</span>
  }

  if (!years.length) {
    return <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>No transactions yet.</div>
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {toastNode}

      {/* Year selector */}
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div className="chip-scroll">
          {years.map((y) => (
            <button key={y} className={`chip ${year === y ? 'chip-active' : ''}`} onClick={() => setYear(y)}>{y}</button>
          ))}
        </div>
        {isCurrentYear && curMonthNum > 1 && (
          <div style={{ display: 'inline-flex', gap: 2, background: 'var(--kpi-bg)', borderRadius: 'var(--radius-pill)', padding: 3, border: '1px solid var(--border)' }}>
            <button onClick={() => setCompleteOnly(true)}
              style={{ padding: '4px 10px', borderRadius: 'var(--radius-pill)', border: 'none', cursor: 'pointer', fontSize: 'var(--fs-xs)', fontWeight: 600, fontFamily: 'inherit', background: completeOnly ? 'var(--surface-1)' : 'transparent', color: completeOnly ? 'var(--text-primary)' : 'var(--text-muted)' }}>
              {curMonthNum - 1} full mos
            </button>
            <button onClick={() => setCompleteOnly(false)}
              style={{ padding: '4px 10px', borderRadius: 'var(--radius-pill)', border: 'none', cursor: 'pointer', fontSize: 'var(--fs-xs)', fontWeight: 600, fontFamily: 'inherit', background: !completeOnly ? 'var(--surface-1)' : 'transparent', color: !completeOnly ? 'var(--text-primary)' : 'var(--text-muted)' }}>
              12 mos
            </button>
          </div>
        )}
      </div>

      {/* Annual Scoreboard */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 14 }}>
          <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Calendar size={14} /> {year} Scoreboard
          </span>
          {nwChange && (
            <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: nwChange.delta >= 0 ? 'var(--income)' : 'var(--expense)', fontVariantNumeric: 'tabular-nums' }}>
              NW {nwChange.delta >= 0 ? '+' : '−'}{money(Math.abs(nwChange.delta))}{nwChange.pct != null ? ` (${nwChange.pct > 0 ? '+' : ''}${nwChange.pct}%)` : ''}
            </span>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
          <div style={{ background: 'var(--kpi-bg)', borderRadius: 'var(--radius-md)', padding: '12px 13px', border: '1px solid var(--border)' }}>
            <div className="stat-label">Income</div>
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-title)', color: 'var(--income)', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>{money(cur.income)}</div>
            <div style={{ fontSize: 'var(--fs-2xs)', marginTop: 3 }}>{deltaLabel(cur.income, prev.income, true)}</div>
          </div>
          <div style={{ background: 'var(--kpi-bg)', borderRadius: 'var(--radius-md)', padding: '12px 13px', border: '1px solid var(--border)' }}>
            <div className="stat-label">Living Spend</div>
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-title)', color: 'var(--expense)', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>{money(cur.living)}</div>
            <div style={{ fontSize: 'var(--fs-2xs)', marginTop: 3 }}>{deltaLabel(cur.living, prev.living, false)}</div>
          </div>
          <div style={{ background: 'var(--kpi-bg)', borderRadius: 'var(--radius-md)', padding: '12px 13px', border: '1px solid var(--border)' }}>
            <div className="stat-label">Saved</div>
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-title)', color: 'var(--savings)', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>{money(cur.savings)}</div>
            <div style={{ fontSize: 'var(--fs-2xs)', marginTop: 3 }}>{deltaLabel(cur.savings, prev.savings, true)}</div>
          </div>
          <div style={{ background: 'var(--kpi-bg)', borderRadius: 'var(--radius-md)', padding: '12px 13px', border: '1px solid var(--border)' }}>
            <div className="stat-label">Debt Paid</div>
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-title)', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>{money(cur.debt)}</div>
            <div style={{ fontSize: 'var(--fs-2xs)', marginTop: 3 }}>{deltaLabel(cur.debt, prev.debt, true)}</div>
          </div>
        </div>

        <div style={{ marginTop: 12, padding: '8px 11px', borderRadius: 'var(--radius-sm)', background: 'var(--income-soft)', fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
          Total wealth built (Savings + Debt repaid): <b style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>{money(cur.wealthBuilt)}</b> · <b style={{ color: 'var(--income)' }}>{cur.wealthRate}%</b> of {year} income
        </div>
      </div>

      {/* Reality vs Budget */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <span className="hdr-label">Reality vs. Current Budget</span>
          <span className="stat-label" style={{ textTransform: 'none', letterSpacing: 0 }}>
            Avg / mo over {divisor} mo{divisor !== 1 ? 's' : ''}
          </span>
        </div>

        <div style={{ display: 'grid', gap: 2 }}>
          {comparisonRows.map((r) => {
            const over = r.diff > 10
            const suggested = Math.max(25, Math.ceil(r.avg / 25) * 25)
            return (
              <div key={r.category} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '9px 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--fs-base)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    {r.category}
                    {r.unbudgeted && (
                      <span style={{ fontSize: 'var(--fs-2xs)', padding: '1px 6px', borderRadius: 'var(--radius-pill)', background: 'var(--expense-soft)', color: 'var(--expense)', fontWeight: 700 }}>
                        Unbudgeted
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', marginTop: 1 }}>
                    Actual {money(r.avg)}/mo · Budget {money(r.bud)}/mo
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: over ? 'var(--expense)' : 'var(--income)' }}>
                    {r.diff >= 0 ? '+' : '−'}{money(Math.abs(r.diff))}/mo
                  </span>
                  {over && (
                    <button className="btn btn-secondary" disabled={busyCat === r.category} onClick={() => setCategoryBudget(r.category, r.avg)}
                      style={{ padding: '4px 9px', fontSize: 'var(--fs-2xs)' }}>
                      Set {money(suggested)}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 3-Paycheck Bonus Months */}
      <div className="card">
        <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Sparkles size={14} /> 3-Paycheck Bonus Months
        </span>
        <div style={{ display: 'grid', gap: 8, marginTop: 12, fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>
          <div>
            <b style={{ color: 'var(--text-primary)' }}>{year} observed:</b>{' '}
            {bonusMonthsActual.length
              ? bonusMonthsActual.map((m) => `${m.label} (${m.count} paychecks)`).join(', ')
              : 'None logged with 3+ paychecks.'}
          </div>
          <div>
            <b style={{ color: 'var(--text-primary)' }}>{nextYear} projected (biweekly):</b>{' '}
            {projectedBonusMonths.length
              ? projectedBonusMonths.join(', ')
              : 'Add a Paycheck transaction to project biweekly cycles.'}
          </div>
          <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
            Tip: base monthly bills on 2 paychecks and pre-assign 3-paycheck surpluses to debt payoff, sinking funds, or TFSA/RESP.
          </div>
        </div>
      </div>
    </div>
  )
}
