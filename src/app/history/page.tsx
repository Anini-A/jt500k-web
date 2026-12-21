'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import EditTransactionModal from '@/components/EditTransactionModal'
import { useConfirm, useToast } from '@/components/Feedback'
import { getJSON, cachedValue } from '@/lib/fresh'
import { today } from '@/lib/date'
import { HISTORY_CUTOVER_DATE } from '@/lib/allocations'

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
  const [openYear, setOpenYear] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [yearFilter, setYearFilter] = useState<'all' | '2026' | '2025' | '2024'>('all')
  const [editTx, setEditTx] = useState<Txn | null>(null)
  const [isDecCloseout, setIsDecCloseout] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()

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
    setIsDecCloseout(today() <= HISTORY_CUTOVER_DATE)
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
      return { year: y, label: y === '2024' ? 'Aug – Dec' : 'Saved + Debt paid', income, living, savedAndDebt: saved + debt, nwDelta, topCats }
    }).filter((r) => r.income > 0 || r.living > 0 || r.savedAndDebt > 0)
  }, [txns, nwHist])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    return txns
      .filter((t) => (yearFilter === 'all' ? true : t.date.startsWith(`${yearFilter}-`)))
      .filter((t) => !term || `${t.description || ''} ${t.category || ''}`.toLowerCase().includes(term))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }, [txns, q, yearFilter])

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

        <div style={{ display: 'grid', gap: 16 }}>
          {/* 1. Annual Summary Platter (NO "11 full mos / 12 mos" toggle!) */}
          <div className="vision-card" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Annual Summary</span>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>2024 – 2026</span>
            </div>

            {loading ? (
              <div className="skel skel-row" />
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {annualRows.map((r) => {
                  const open = openYear === r.year
                  return (
                    <div key={r.year} className="vision-row" style={{ display: 'grid', gap: open ? 10 : 0 }}>
                      <button
                        type="button"
                        onClick={() => setOpenYear(open ? null : r.year)}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                      >
                        <div>
                          <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700 }}>{r.year}</div>
                          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{r.label}</div>
                        </div>
                        <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div>
                            <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 700, color: 'var(--accent)' }}>
                              {r.nwDelta != null ? `${r.nwDelta >= 0 ? '+' : '−'}${money0(Math.abs(r.nwDelta))}` : money0(r.savedAndDebt)}
                            </div>
                            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Net worth Δ</div>
                          </div>
                          <ChevronDown size={14} style={{ color: 'var(--text-muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                        </div>
                      </button>

                      {open && (
                        <div style={{ paddingTop: 10, borderTop: '1px solid var(--border)', display: 'grid', gap: 8 }}>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, textAlign: 'center' }}>
                            <div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Income</div><b style={{ fontSize: 'var(--fs-sm)' }}>{money0(r.income)}</b></div>
                            <div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Saved + Debt</div><b style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent)' }}>{money0(r.savedAndDebt)}</b></div>
                            <div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Living</div><b style={{ fontSize: 'var(--fs-sm)' }}>{money0(r.living)}</b></div>
                          </div>
                          <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', marginTop: 4 }}>Monthly averages</div>
                          <div style={{ display: 'grid', gap: 4 }}>
                            {r.topCats.map((c) => (
                              <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
                                <span>{c.name}</span>
                                <b style={{ color: 'var(--text-primary)' }}>{money0(c.avg)}/mo</b>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 2. Search Past Bills & Receipts */}
          <div className="vision-card" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Search Past Bills &amp; Receipts</span>
              {isDecCloseout && (
                <button
                  className="vision-pill"
                  onClick={() => window.dispatchEvent(new CustomEvent('open-add-transaction'))}
                  style={{ fontSize: 'var(--fs-xs)', padding: '5px 11px' }}
                >
                  <Plus size={12} /> Log Dec 2026
                </button>
              )}
            </div>

            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', left: 13, top: 12.5, color: 'var(--text-muted)' }} />
              <input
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
              {filtered.slice(0, 60).map((t) => (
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
              {filtered.length > 60 && (
                <div style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                  Showing first 60 of {filtered.length} — narrow with search.
                </div>
              )}
            </div>
          </div>
        </div>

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
