'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Pencil, Search, Trash2 } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import EditTransactionModal from '@/components/EditTransactionModal'
import { useConfirm, useToast } from '@/components/Feedback'
import { getJSON, cachedValue } from '@/lib/fresh'
import { useLockScroll } from '@/lib/lockScroll'
import { usePrivacy } from '@/lib/privacy'
import { hapticSelect, hapticTap } from '@/lib/haptics'

interface Txn {
  id: string
  date: string
  type: 'income' | 'expense' | 'savings'
  category: string | null
  description: string | null
  amount: number
  source?: 'transaction' | 'allocation'
  run_month?: string
}

interface NwSnap { month: string; net: number }

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })
const money0 = (n: number) =>
  Math.round(n).toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 })

// No-op on the server, runs before paint in the browser (avoids the SSR useLayoutEffect warning).
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export default function HistoryPage() {
  const { m } = usePrivacy()
  // First render must match the server (empty); the cached list is applied right after hydration.
  const [txns, setTxns] = useState<Txn[]>([])
  useIsoLayoutEffect(() => {
    const cached = cachedValue<Txn[]>('/api/data')
    if (Array.isArray(cached) && cached.length) setTxns(cached)
  }, [])
  const [nwHist, setNwHist] = useState<NwSnap[]>([])
  const [loading, setLoading] = useState(true)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [summaryYear, setSummaryYear] = useState<string>('all')
  const [q, setQ] = useState('')
  const [yearFilter, setYearFilter] = useState<string>('all')
  const [showAllResults, setShowAllResults] = useState(false)
  const [editTx, setEditTx] = useState<Txn | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  useLockScroll(summaryOpen)

  const load = useCallback(async () => {
    const [d, nw] = await Promise.all([
      getJSON('/api/data').catch(() => []),
      getJSON('/api/networth').catch(() => null),
    ])
    if (Array.isArray(d)) setTxns(d.map((t: any) => ({ ...t, amount: Number(t.amount) })))
    if (nw && Array.isArray(nw.history)) setNwHist(nw.history)
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('transaction-added', load)
    window.addEventListener('allocation-updated', load)
    window.addEventListener('app-refresh', load)
    return () => {
      window.removeEventListener('transaction-added', load)
      window.removeEventListener('allocation-updated', load)
      window.removeEventListener('app-refresh', load)
    }
  }, [load])

  // Derive active years dynamically (automatically picks up 2027 once payday runs exist)
  const years = useMemo(() => {
    const s = new Set<string>()
    for (const t of txns) {
      if (t.date && t.date.length >= 4) s.add(t.date.slice(0, 4))
    }
    return [...s].sort((a, b) => (a < b ? 1 : -1))
  }, [txns])

  const buildSummary = useCallback((scope: string) => {
    const rows = scope === 'all' ? txns : txns.filter((t) => t.date.startsWith(`${scope}-`))
    const months = new Set(rows.map((t) => t.date.slice(0, 7)))
    const divisor = Math.max(1, months.size)
    let income = 0, living = 0, saved = 0, debt = 0
    const catTotals = new Map<string, number>()
    for (const t of rows) {
      const amt = Number(t.amount) || 0
      if (t.type === 'income') income += amt
      else if (t.type === 'savings') saved += amt
      else if (t.category === 'Debt Repayment') debt += amt
      else {
        living += amt
        const c = t.category || 'Other'
        catTotals.set(c, (catTotals.get(c) || 0) + amt)
      }
    }
    let nwDelta: number | null = null
    if (nwHist.length >= 2) {
      if (scope === 'all') {
        nwDelta = nwHist[nwHist.length - 1].net - nwHist[0].net
      } else {
        const startSnap = nwHist.filter((h) => h.month < `${scope}-01`).slice(-1)[0]
        const endSnap = nwHist.filter((h) => h.month.startsWith(`${scope}-`)).slice(-1)[0]
        nwDelta = startSnap && endSnap ? endSnap.net - startSnap.net : null
      }
    }
    const topCats = [...catTotals.entries()]
      .map(([name, total]) => ({ name, avg: Math.round(total / divisor) }))
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 10)
    return {
      key: scope,
      label: scope === 'all' ? 'All Years' : scope,
      monthsCount: months.size,
      income,
      living,
      saved,
      debt,
      savedAndDebt: saved + debt,
      nwDelta,
      topCats,
    }
  }, [txns, nwHist])

  const allYearsSummary = useMemo(() => buildSummary('all'), [buildSummary])
  const latestYearSummary = useMemo(
    () => (years.length ? buildSummary(years[0]) : allYearsSummary),
    [buildSummary, years, allYearsSummary],
  )
  const activeSummary = useMemo(
    () => buildSummary(summaryYear),
    [buildSummary, summaryYear],
  )

  const yearSpanLabel = years.length >= 2
    ? `${years[years.length - 1]} – ${years[0]}`
    : years[0] || 'History'

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    return txns
      .filter((t) => (yearFilter === 'all' ? true : t.date.startsWith(`${yearFilter}-`)))
      .filter((t) => !term || `${t.description || ''} ${t.category || ''}`.toLowerCase().includes(term))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }, [txns, q, yearFilter])

  const isSearching = q.trim().length > 0
  const displayLimit = isSearching || showAllResults ? 60 : 5
  const shownEntries = filtered.slice(0, displayLimit)

  const jumpToYearSearch = (y: string) => {
    setSummaryOpen(false)
    setYearFilter(y)
    setShowAllResults(true)
    setTimeout(() => {
      searchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      searchRef.current?.focus({ preventScroll: true })
    }, 120)
  }

  const deleteTxn = (t: Txn) => {
    confirm({
      title: 'Delete entry?',
      message: `${t.date} · ${t.description || t.category || ''} (${money(t.amount)})`,
      run: async () => {
        const res = await fetch(`/api/transactions?id=${t.id}`, { method: 'DELETE' })
        if (!res.ok) { toast('Could not delete.'); return }
        await load()
        window.dispatchEvent(new CustomEvent('transaction-added'))
      },
    })
  }

  return (
    <div className="bg-aurora">
      <div className="wrap">
        {confirmNode}{toastNode}
        <header className="top" style={{ marginBottom: 16 }}>
          <NotificationBell />
          <PagePill current="history" />
          <HeaderNav current="history" />
        </header>

        {/* Exactly Two Calm Cards: 1) Full Year Summary, 2) Search Past Bills & Receipts */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
          {/* 1. Full Year Summary */}
          {loading && !txns.length ? (
            <div className="vision-card" style={{ padding: '18px 20px' }}>
              <div className="skel skel-row" />
            </div>
          ) : (
            <button
              type="button"
              className="vision-card vision-tap-card"
              onClick={() => { hapticTap(); setSummaryYear(years[0] ?? 'all'); setSummaryOpen(true) }}
              style={{ padding: '18px 20px', gap: 8 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, letterSpacing: '-0.015em' }}>
                    Full Year Summary
                  </span>
                  <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)', background: 'var(--kpi-bg)', padding: '2px 8px', borderRadius: 999 }}>
                    {yearSpanLabel}
                  </span>
                </div>
                <ChevronRight size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 'var(--fs-card)', fontWeight: 700, color: 'var(--accent)', letterSpacing: '-0.03em' }}>
                  {allYearsSummary.nwDelta != null
                    ? m(`${allYearsSummary.nwDelta >= 0 ? '+' : '−'}${money0(Math.abs(allYearsSummary.nwDelta))}`)
                    : m(money0(allYearsSummary.savedAndDebt))}
                </span>
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 600 }}>
                  {allYearsSummary.nwDelta != null ? 'Net worth growth' : 'Total saved + debt'}
                </span>
              </div>

              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                {latestYearSummary.label}: Saved + Debt {m(money0(latestYearSummary.savedAndDebt))} · Living {m(money0(latestYearSummary.living))}
              </div>
            </button>
          )}

          {/* 2. Search Past Bills & Receipts */}
          <div className="vision-card" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>
                Search Past Bills &amp; Receipts
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="vision-pill"
                  onClick={() => { hapticTap(); window.dispatchEvent(new CustomEvent('open-add-import')) }}
                  style={{ fontSize: 'var(--fs-2xs)', padding: '5px 11px' }}
                >
                  Card Drafts
                </button>
                <button
                  type="button"
                  className="vision-pill"
                  onClick={() => { hapticTap(); window.dispatchEvent(new CustomEvent('open-add-transaction')) }}
                  style={{ fontSize: 'var(--fs-2xs)', padding: '5px 11px' }}
                >
                  + Log
                </button>
              </div>
            </div>

            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', left: 13, top: 12.5, color: 'var(--text-muted)' }} />
              <input
                ref={searchRef}
                className="vision-input"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search MPI, Hydro, PolicyMe, Costco…"
                style={{ paddingLeft: 36, borderRadius: 999 }}
              />
            </div>

            <div className="liquid-seg" style={{ justifySelf: 'start' }}>
              <button className={yearFilter === 'all' ? 'active' : ''} onClick={() => setYearFilter('all')}>
                All
              </button>
              {years.map((y) => (
                <button key={y} className={yearFilter === y ? 'active' : ''} onClick={() => setYearFilter(y)}>
                  {y}
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
              {shownEntries.map((t) => {
                const isAlloc = t.source === 'allocation'
                return (
                  <div key={t.id} className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.description || t.category || 'Entry'}
                      </div>
                      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                        {t.date} · {t.category || t.type}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <b style={{ fontSize: 'var(--fs-sm)', color: t.type === 'income' ? 'var(--accent)' : 'var(--text-primary)' }}>
                        {m(`${t.type === 'income' ? '+' : ''}${money(t.amount)}`)}
                      </b>
                      {isAlloc ? (
                        <span className="liquid-badge neutral" style={{ fontSize: 'var(--fs-2xs)', padding: '2px 8px' }}>
                          Allocated
                        </span>
                      ) : (
                        <>
                          <button onClick={() => setEditTx(t)} aria-label="Edit entry" style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)' }}>
                            <Pencil size={13} />
                          </button>
                          <button onClick={() => deleteTxn(t)} aria-label="Delete entry" style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)' }}>
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}

              {!isSearching && !showAllResults && filtered.length > 5 && (
                <button
                  className="vision-pill"
                  onClick={() => setShowAllResults(true)}
                  style={{ justifySelf: 'center', fontSize: 'var(--fs-xs)', marginTop: 2 }}
                >
                  See all {filtered.length} entries
                </button>
              )}

              {!isSearching && showAllResults && filtered.length > 5 && (
                <button
                  className="vision-pill"
                  onClick={() => setShowAllResults(false)}
                  style={{ justifySelf: 'center', fontSize: 'var(--fs-xs)', marginTop: 2 }}
                >
                  Show fewer
                </button>
              )}

              {(isSearching || showAllResults) && filtered.length > 60 && (
                <div style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                  Showing first 60 of {filtered.length} — narrow with search.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Single Slide-Up Full Year Summary Sheet with All Years + Year Switcher */}
        {summaryOpen && createPortal(
          <div className="modal-backdrop" onClick={() => setSummaryOpen(false)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Full Year Summary</h2>
                <button className="modal-x" onClick={() => setSummaryOpen(false)}>Done</button>
              </div>

              <div className="liquid-seg" style={{ flexShrink: 0, marginBottom: 14 }}>
                <button className={summaryYear === 'all' ? 'active' : ''} onClick={() => { hapticSelect(); setSummaryYear('all') }}>
                  All Years
                </button>
                {years.map((y) => (
                  <button key={y} className={summaryYear === y ? 'active' : ''} onClick={() => { hapticSelect(); setSummaryYear(y) }}>
                    {y}
                  </button>
                ))}
              </div>

              <div className="modal-scroll-body" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
                {activeSummary.nwDelta != null && (
                  <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Net worth Δ ({activeSummary.label})
                    </span>
                    <span style={{ fontSize: 'var(--fs-card)', fontWeight: 700, color: 'var(--accent)', letterSpacing: '-0.02em' }}>
                      {m(`${activeSummary.nwDelta >= 0 ? '+' : '−'}${money0(Math.abs(activeSummary.nwDelta))}`)}
                    </span>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                  <div className="vision-row" style={{ textAlign: 'center', padding: '12px 8px' }}>
                    <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 2 }}>Income</div>
                    <b style={{ fontSize: 'var(--fs-sm)' }}>{m(money0(activeSummary.income))}</b>
                  </div>
                  <div className="vision-row" style={{ textAlign: 'center', padding: '12px 8px' }}>
                    <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 2 }}>Saved + Debt</div>
                    <b style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent)' }}>{m(money0(activeSummary.savedAndDebt))}</b>
                  </div>
                  <div className="vision-row" style={{ textAlign: 'center', padding: '12px 8px' }}>
                    <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 2 }}>Living</div>
                    <b style={{ fontSize: 'var(--fs-sm)' }}>{m(money0(activeSummary.living))}</b>
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 6 }}>
                  <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', padding: '2px 4px' }}>
                    Monthly Category Averages ({activeSummary.monthsCount} {activeSummary.monthsCount === 1 ? 'mo' : 'mos'})
                  </div>
                  <div className="vision-row" style={{ display: 'grid', gap: 7 }}>
                    {activeSummary.topCats.map((c) => (
                      <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>
                        <span>{c.name}</span>
                        <b style={{ color: 'var(--text-primary)' }}>{m(`${money0(c.avg)}/mo`)}</b>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  className="vision-pill"
                  onClick={() => jumpToYearSearch(summaryYear)}
                  style={{ justifySelf: 'center', fontSize: 'var(--fs-xs)', marginTop: 4 }}
                >
                  Search {summaryYear === 'all' ? 'All' : summaryYear} Bills &amp; Receipts
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {editTx && (
          <EditTransactionModal
            tx={editTx}
            onClose={() => setEditTx(null)}
            onSaved={() => { setEditTx(null); load(); window.dispatchEvent(new CustomEvent('transaction-added')) }}
          />
        )}
      </div>
    </div>
  )
}
