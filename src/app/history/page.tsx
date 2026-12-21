'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Pencil, Search, Trash2 } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import EditTransactionModal from '@/components/EditTransactionModal'
import { useConfirm, useToast } from '@/components/Feedback'
import { getJSON, cachedValue } from '@/lib/fresh'
import { useLockScroll } from '@/lib/lockScroll'
import { hapticTap } from '@/lib/haptics'

interface Txn {
  id: string
  date: string
  type: 'income' | 'expense' | 'savings'
  category: string | null
  description: string | null
  amount: number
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

export default function HistoryPage() {
  const [txns, setTxns] = useState<Txn[]>(() => cachedValue<Txn[]>('/api/data') ?? [])
  const [nwHist, setNwHist] = useState<NwSnap[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedYearSheet, setSelectedYearSheet] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [yearFilter, setYearFilter] = useState<'all' | '2026' | '2025' | '2024'>('all')
  const [showAllResults, setShowAllResults] = useState(false)
  const [editTx, setEditTx] = useState<Txn | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  useLockScroll(!!selectedYearSheet)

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
    return () => window.removeEventListener('transaction-added', load)
  }, [load])

  const annualRows = useMemo(() => {
    const years = ['2026', '2025', '2024']
    return years.map((y) => {
      const rows = txns.filter((t) => t.date.startsWith(`${y}-`))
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
      const startSnap = nwHist.filter((h) => h.month < `${y}-01`).slice(-1)[0]
      const endSnap = nwHist.filter((h) => h.month.startsWith(`${y}-`)).slice(-1)[0]
      const nwDelta = startSnap && endSnap ? endSnap.net - startSnap.net : null
      const topCats = [...catTotals.entries()]
        .map(([name, total]) => ({ name, avg: Math.round(total / divisor) }))
        .sort((a, b) => b.avg - a.avg)
        .slice(0, 8)
      return {
        year: y,
        tag: y === '2024' ? 'Aug – Dec' : 'Full year',
        income,
        living,
        savedAndDebt: saved + debt,
        nwDelta,
        topCats,
      }
    }).filter((r) => r.income > 0 || r.living > 0 || r.savedAndDebt > 0)
  }, [txns, nwHist])

  const activeYearRow = useMemo(
    () => annualRows.find((r) => r.year === selectedYearSheet) ?? null,
    [annualRows, selectedYearSheet],
  )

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
    setSelectedYearSheet(null)
    if (y === '2026' || y === '2025' || y === '2024') setYearFilter(y)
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

        <div style={{ display: 'grid', gap: 12 }}>
          {/* 1. Compact Per-Year Tap-In Summary Cards */}
          {loading ? (
            <div className="vision-card" style={{ padding: '15px 18px' }}>
              <div className="skel skel-row" />
            </div>
          ) : (
            annualRows.map((r) => (
              <button
                key={r.year}
                type="button"
                className="vision-card vision-tap-card"
                onClick={() => { hapticTap(); setSelectedYearSheet(r.year) }}
                style={{ padding: '15px 18px', gap: 6 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, letterSpacing: '-0.02em' }}>{r.year}</span>
                    <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)', background: 'var(--kpi-bg)', padding: '2px 8px', borderRadius: 999 }}>
                      {r.tag}
                    </span>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span style={{ fontSize: 'var(--fs-base)', fontWeight: 700, color: 'var(--accent)' }}>
                      {r.nwDelta != null ? `${r.nwDelta >= 0 ? '+' : '−'}${money0(Math.abs(r.nwDelta))}` : money0(r.savedAndDebt)}
                    </span>
                    <ChevronRight size={15} style={{ color: 'var(--text-muted)' }} />
                  </div>
                </div>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                  Saved + Debt {money0(r.savedAndDebt)} · Living {money0(r.living)}
                </div>
              </button>
            ))
          )}

          {/* 2. Search Past Bills & Receipts */}
          <div className="vision-card" style={{ gap: 12, marginTop: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Search Past Bills &amp; Receipts</span>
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
              {(['all', '2026', '2025', '2024'] as const).map((y) => (
                <button key={y} className={yearFilter === y ? 'active' : ''} onClick={() => setYearFilter(y)}>
                  {y === 'all' ? 'All' : y}
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              {shownEntries.map((t) => (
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
                      {t.type === 'income' ? '+' : ''}{money(t.amount)}
                    </b>
                    <button onClick={() => setEditTx(t)} aria-label="Edit entry" style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)' }}>
                      <Pencil size={13} />
                    </button>
                    <button onClick={() => deleteTxn(t)} aria-label="Delete entry" style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)' }}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}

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

        {/* Slide-Up Year Summary Detail Sheet */}
        {activeYearRow && createPortal(
          <div className="modal-backdrop" onClick={() => setSelectedYearSheet(null)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>{activeYearRow.year} Summary</h2>
                <button className="modal-x" onClick={() => setSelectedYearSheet(null)}>Done</button>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', display: 'grid', gap: 12, alignContent: 'start', paddingBottom: 10 }}>
                {activeYearRow.nwDelta != null && (
                  <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Net worth Δ</span>
                    <span style={{ fontSize: 'var(--fs-card)', fontWeight: 700, color: 'var(--accent)', letterSpacing: '-0.02em' }}>
                      {activeYearRow.nwDelta >= 0 ? '+' : '−'}{money0(Math.abs(activeYearRow.nwDelta))}
                    </span>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                  <div className="vision-row" style={{ textAlign: 'center', padding: '12px 8px' }}>
                    <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 2 }}>Income</div>
                    <b style={{ fontSize: 'var(--fs-sm)' }}>{money0(activeYearRow.income)}</b>
                  </div>
                  <div className="vision-row" style={{ textAlign: 'center', padding: '12px 8px' }}>
                    <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 2 }}>Saved + Debt</div>
                    <b style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent)' }}>{money0(activeYearRow.savedAndDebt)}</b>
                  </div>
                  <div className="vision-row" style={{ textAlign: 'center', padding: '12px 8px' }}>
                    <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 2 }}>Living</div>
                    <b style={{ fontSize: 'var(--fs-sm)' }}>{money0(activeYearRow.living)}</b>
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 6 }}>
                  <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', padding: '2px 4px' }}>
                    Monthly Category Averages
                  </div>
                  <div className="vision-row" style={{ display: 'grid', gap: 7 }}>
                    {activeYearRow.topCats.map((c) => (
                      <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>
                        <span>{c.name}</span>
                        <b style={{ color: 'var(--text-primary)' }}>{money0(c.avg)}/mo</b>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  className="vision-pill"
                  onClick={() => jumpToYearSearch(activeYearRow.year)}
                  style={{ justifySelf: 'center', fontSize: 'var(--fs-xs)', marginTop: 4 }}
                >
                  Search {activeYearRow.year} Bills &amp; Receipts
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
